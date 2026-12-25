import { ecommerceOfferPriceSql, hasProductSnapshotTable } from '../../utils/ecommerceOfferPrice.js';
import { ensureProductCategoriesSchema } from '../../utils/productCategories.js';
import { Router } from 'express';
import { clientPrix2Responses } from '../../utils/ecommerceClientProgram.js';
import pool from '../../db/pool.js';
import { ensureCategoryProductOrderSchema, categoryBrandPriceOrderSql, CATEGORY_PRODUCT_ORDER_SQL, CATEGORY_PRODUCT_ORDER_JOIN } from '../../utils/categoryProductOrder.js';
import { ensureProductRemiseColumns } from '../../utils/ensureRemiseSchema.js';
import { ensureCategoryColumns, CATEGORY_ORDER_SQL } from '../../utils/ensureCategorySchema.js';
import { createProductSitemapRouter } from './productSitemap.js';
import { createCatalogPagesRouter } from './catalogPages.js';
import { DEFAULT_VARIANT_ORDER_SQL, prioritizeDefaultVariant } from '../../utils/ecommerceDefaultVariant.js';
import { unitSellingPrice } from '../../utils/unitPrice.js';

const router = Router();
// Clients au prix de vente 2 : leurs prix remplacent les prix publics dans les réponses.
router.use(clientPrix2Responses);
// Must precede /:id.
router.use('/sitemap', createProductSitemapRouter(pool));
router.use('/catalog-pages', createCatalogPagesRouter(pool));

// UI-only limit to avoid leaking real stock while keeping good UX.
// Real stock is enforced on cart/checkout.
// No per-item limit for customers (owner decision, Dec 2026): only a sanity cap against absurd numbers.
const PURCHASE_LIMIT = 100000;

const UTILITY_TYPES = ['Professionel', 'Maison'];

function normalizeUtilityType(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  // Accept exact DB values.
  if (UTILITY_TYPES.includes(raw)) return raw;

  // Accept common aliases (FR/EN) and normalize to DB enum values.
  const key = raw.toLowerCase();
  if (['professionel', 'professionnel', 'professional', 'pro', 'profession'].includes(key)) return 'Professionel';
  if (['maison', 'home', 'house', 'domestic'].includes(key)) return 'Maison';

  return null;
}

function toSafeNumber(value, defaultValue = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : defaultValue;
}

function isInStock(stockQty) {
  return toSafeNumber(stockQty) > 0;
}

async function firstRequiredVariant(product, snapshotEnabled) {
  if (!product.has_variants || Number(product.is_obligatoire_variant || 0) !== 1) return null;
  const priceExpr = snapshotEnabled ? `COALESCE((
    SELECT NULLIF(ps.prix_vente, 0) FROM product_snapshot ps
    WHERE ps.variant_id = pv.id AND COALESCE(ps.en_validation, 0) <> 0
    ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC LIMIT 1
  ), pv.prix_vente)` : 'pv.prix_vente';
  const stockExpr = snapshotEnabled ? `COALESCE((
    SELECT SUM(ps.quantite) FROM product_snapshot ps
    WHERE ps.variant_id = pv.id AND COALESCE(ps.en_validation, 0) <> 0
  ), pv.stock_quantity)` : 'pv.stock_quantity';
  const [rows] = await pool.query(`
    SELECT * FROM (SELECT pv.id, pv.variant_name, pv.color_name, pv.variant_type,
      ${priceExpr} AS prix_vente, ${stockExpr} AS stock_quantity, pv.image_url
    FROM product_variants pv
    WHERE pv.product_id = ? AND COALESCE(pv.is_deleted, 0) = 0
    ) effective_variants
    ORDER BY ${DEFAULT_VARIANT_ORDER_SQL} LIMIT 1
  `, [product.id]);
  return rows[0] || null;
}

// Make sure remise fields exist so ecommerce endpoints can always return them.
ensureProductRemiseColumns().catch(e => console.error('ensureProductRemiseColumns:', e));

// ==================== GET ALL PUBLISHED PRODUCTS (WITH FILTERS DATA) ====================
// GET /api/ecommerce/products - List all published products with images, variants preview, and filter metadata
router.get('/', async (req, res, next) => {
  try {
    await ensureProductCategoriesSchema(pool);
    const snapshotEnabled = await hasProductSnapshotTable(pool);
    const role = req.user?.role != null ? String(req.user.role).trim() : '';
    const isBackoffice = role.length > 0;
    const priceExpr = snapshotEnabled
      ? `COALESCE((
          SELECT NULLIF(ps.prix_vente, 0)
          FROM product_snapshot ps
          WHERE ps.product_id = p.id AND ps.variant_id IS NULL
            AND COALESCE(ps.en_validation, 0) <> 0
          ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
          LIMIT 1
        ), p.prix_vente)`
      : 'p.prix_vente';
    const variantPriceExpr = snapshotEnabled
      ? `COALESCE((
          SELECT NULLIF(ps.prix_vente, 0) FROM product_snapshot ps
          WHERE ps.variant_id = pv.id AND COALESCE(ps.en_validation, 0) <> 0
          ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
          LIMIT 1
        ), pv.prix_vente)`
      : 'pv.prix_vente';
    const variantStockExpr = snapshotEnabled
      ? `(
          SELECT COALESCE(SUM(ps.quantite), 0) FROM product_snapshot ps
          WHERE ps.variant_id = pv.id AND COALESCE(ps.en_validation, 0) <> 0
        )`
      : 'pv.stock_quantity';
    const offerPriceExpr = ecommerceOfferPriceSql(snapshotEnabled);
    const anyStockExpr = snapshotEnabled
      ? `(
          SELECT COALESCE(SUM(ps.quantite), 0)
          FROM product_snapshot ps
          WHERE ps.product_id = p.id
            AND COALESCE(ps.en_validation, 0) <> 0
        )`
      : 'COALESCE(p.stock_partage_ecom_qty, 0)';
    const anyInStockWhereExpr = snapshotEnabled
      ? `EXISTS (
          SELECT 1
          FROM product_snapshot ps
          WHERE ps.product_id = p.id
            AND COALESCE(ps.en_validation, 0) <> 0
            AND ps.quantite > 0
        )`
      : 'p.stock_partage_ecom_qty > 0';

    const { 
      category_id,  // Single or comma-separated IDs
      brand_id,     // Single or comma-separated IDs
      categorie_base, // Single or comma-separated values (Professionel, Maison)
      utility_type,   // Alias for categorie_base
      search, 
      min_price, 
      max_price,
      color,        // Single or comma-separated colors
      unit,         // Single or comma-separated units
      in_stock_only, // Filter only in-stock products
      sort = 'category', // category, newest, price_asc, price_desc, popular, promo, random
      seed,         // random: same seed = same order (pages never repeat a product); a new seed = a new order
      ids,          // comma-separated product ids (visual search results): only those, in that order
      page = 1,     // Page number (starts from 1)
      limit = 50,   // Items per page
      per_page      // Alternative to limit
    } = req.query;

    const parseBooleanish = (value, defaultValue) => {
      if (value === true || value === false) return value;
      if (value == null) return defaultValue;
      const s = String(value).trim().toLowerCase();
      if (['true', '1', 'yes', 'y'].includes(s)) return true;
      if (['false', '0', 'no', 'n'].includes(s)) return false;
      return defaultValue;
    };

    // Default behavior:
    // - Global feature: include out-of-stock products by default.
    // - Frontend can still force legacy behavior with `in_stock_only=true`.
    const inStockOnly = parseBooleanish(in_stock_only, false);

    // Calculate pagination
    const currentPage = Math.max(1, Number(page));
    const itemsPerPage = Number(per_page || limit);
    const offset = (currentPage - 1) * itemsPerPage;

    let whereConditions = [
      'p.ecom_published = 1',
      'COALESCE(p.is_deleted, 0) = 0',
      'COALESCE(p.est_service, 0) = 0',
      'COALESCE(p.non_stockable, 0) = 0'
    ];
    const params = [];

    // Explicit list of products (visual search): at most 60 ids, kept in the given order.
    const idList = [...new Set(String(ids ?? '').split(',').map((v) => Number.parseInt(v.trim(), 10)).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, 60);
    if (ids != null && ids !== '') {
      if (idList.length === 0) return res.json({ products: [], pagination: { current_page: 1, per_page: 0, total_items: 0, total_pages: 0, has_previous: false, has_next: false, from: 0, to: 0 }, filters: {} });
      whereConditions.push(`p.id IN (${idList.map(() => '?').join(',')})`);
      params.push(...idList);
    }

    // Stock filter
    if (inStockOnly) {
      whereConditions.push(`(${anyInStockWhereExpr})`);
    }

    // Category filter (includes subcategories) - supports multiple categories
    if (category_id) {
      const inputCategories = Array.isArray(category_id) 
        ? category_id 
        : category_id.split(',').map(id => id.trim()).filter(Boolean);
      
      if (inputCategories.length > 0) {
        // Get all categories and their descendants
        const allCategoryIds = [];
        for (const catId of inputCategories) {
          const [categoryTree] = await pool.query(`
            WITH RECURSIVE category_tree AS (
              SELECT id FROM categories WHERE id = ?
              UNION ALL
              SELECT c.id FROM categories c
              INNER JOIN category_tree ct ON c.parent_id = ct.id
            )
            SELECT id FROM category_tree
          `, [Number(catId)]);
          
          allCategoryIds.push(...categoryTree.map(c => c.id));
        }
        
        // Remove duplicates
        const uniqueCategoryIds = [...new Set(allCategoryIds)];
        
        if (uniqueCategoryIds.length > 0) {
          whereConditions.push(`(p.categorie_id IN (${uniqueCategoryIds.map(() => '?').join(',')}) OR EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = p.id AND pc.category_id IN (${uniqueCategoryIds.map(() => '?').join(',')})))`);
          params.push(...uniqueCategoryIds, ...uniqueCategoryIds);
        }
      }
    }

    // Brand filter - supports multiple brands
    if (brand_id) {
      const brandIds = Array.isArray(brand_id)
        ? brand_id.map(id => Number(id))
        : brand_id.split(',').map(id => Number(id.trim())).filter(id => !isNaN(id));
      
      if (brandIds.length > 0) {
        whereConditions.push(`p.brand_id IN (${brandIds.map(() => '?').join(',')})`);
        params.push(...brandIds);
      }
    }

    // Utility type filter (categorie_base) - supports multiple values
    const utilityTypeInput = categorie_base ?? utility_type;
    if (utilityTypeInput) {
      const rawValues = Array.isArray(utilityTypeInput)
        ? utilityTypeInput
        : String(utilityTypeInput).split(',').map(v => v.trim()).filter(Boolean);

      const normalizedUtilityTypes = rawValues
        .map(normalizeUtilityType)
        .filter(Boolean);

      const uniqueUtilityTypes = [...new Set(normalizedUtilityTypes)];
      if (uniqueUtilityTypes.length > 0) {
        whereConditions.push(`p.categorie_base IN (${uniqueUtilityTypes.map(() => '?').join(',')})`);
        params.push(...uniqueUtilityTypes);
      }
    }

    // Color filter - supports multiple colors
    if (color) {
      const colors = Array.isArray(color)
        ? color
        : color.split(',').map(c => c.trim()).filter(Boolean);
      
      if (colors.length > 0) {
        const colorConditions = colors
          .map(() => "COALESCE(NULLIF(TRIM(pv.color_name), ''), pv.variant_name) = ?")
          .join(' OR ');
        whereConditions.push(`EXISTS (
          SELECT 1 FROM product_variants pv
          WHERE pv.product_id = p.id
          AND pv.variant_type = 'Couleur'
          AND COALESCE(pv.is_deleted, 0) = 0
          AND (${colorConditions})
        )`);
        params.push(...colors);
      }
    }

    // Unit filter - supports multiple units
    if (unit) {
      const units = Array.isArray(unit)
        ? unit
        : unit.split(',').map(u => u.trim()).filter(Boolean);
      
      if (units.length > 0) {
        const unitConditions = units.map(() => 'pu.unit_name = ?').join(' OR ');
        whereConditions.push(`EXISTS (
          SELECT 1 FROM product_units pu 
          WHERE pu.product_id = p.id 
          AND (${unitConditions})
        )`);
        params.push(...units);
      }
    }

    // Search filter
    if (search && search.trim()) {
      whereConditions.push('(p.designation LIKE ? OR p.designation_ar LIKE ? OR p.designation_en LIKE ? OR p.description LIKE ?)');
      const searchTerm = `%${search.trim()}%`;
      params.push(searchTerm, searchTerm, searchTerm, searchTerm);
    }

    // Price range filter
    if (min_price) {
      whereConditions.push(`${priceExpr} >= ?`);
      params.push(Number(min_price));
    }
    if (max_price) {
      whereConditions.push(`${priceExpr} <= ?`);
      params.push(Number(max_price));
    }

    // Build ORDER BY clause
    await ensureCategoryProductOrderSchema(pool);
    const categoryOrder = CATEGORY_PRODUCT_ORDER_SQL;
    // A single selected category also owns the order of its secondary members.
    const selectedCategories = String(category_id || '').split(',').map(Number).filter(id => Number.isSafeInteger(id) && id > 0);
    const orderingCategoryId = selectedCategories.length === 1 ? selectedCategories[0] : null;
    const productOrderJoin = orderingCategoryId
      ? `LEFT JOIN category_product_order pco ON pco.product_id = p.id AND pco.category_id = ${orderingCategoryId}`
      : CATEGORY_PRODUCT_ORDER_JOIN;
    const defaultOrder = categoryBrandPriceOrderSql(offerPriceExpr, { groupCategory: !orderingCategoryId });
    // MySQL RAND(n) with a constant seed is repeatable: page 2 continues page 1 without repeats.
    const randomSeed = (Math.abs(Number.parseInt(String(seed ?? ''), 10)) % 2147483647) || 1;
    let orderBy;
    switch (sort) {
      case 'price_asc':
        orderBy = `${offerPriceExpr} ASC, p.id ASC`;
        break;
      case 'price_desc':
        orderBy = `${offerPriceExpr} DESC, p.id ASC`;
        break;
      case 'promo':
        // Promotions first, in a random order (seeded: a new seed per visit, the same across pages),
        // then the rest of the catalogue, also at random.
        orderBy = seed != null && seed !== ''
          ? `(p.pourcentage_promo > 0) DESC, RAND(${randomSeed}), p.id ASC`
          : `p.pourcentage_promo DESC, ${categoryOrder}`;
        break;
      case 'random':
        orderBy = `RAND(${randomSeed}), p.id ASC`;
        break;
      case 'popular':
        // Could be based on sales count or views in the future
        orderBy = 'p.created_at DESC';
        break;
      case 'newest':
      case 'category':
      default:
        orderBy = defaultOrder;
        break;
    }

    // Visual search order (validated integers only, so safe in SQL).
    if (idList.length) orderBy = `FIELD(p.id, ${idList.join(',')})`;

    const whereClause = whereConditions.join(' AND ');

    // Get total count for pagination
    const countQuery = `
      SELECT COUNT(*) as total
      FROM products p
      WHERE ${whereClause}
    `;
    const [countResult] = await pool.query(countQuery, params);
    const total = countResult[0].total;

    // Get products (lightweight - only essential fields)
    const query = `
      SELECT 
        p.id,
        p.designation,
        p.designation_ar,
        p.designation_en,
        p.designation_zh,
        ${priceExpr} as prix_vente,
        p.pourcentage_promo,
        p.remise_client,
        p.remise_artisan,
        p.remise_promoteur,
        p.image_url,
        ${anyStockExpr} as stock_qty,
        p.has_variants,
        p.is_obligatoire_variant,
        p.base_unit,
        p.categorie_base,
        b.id as brand_id,
        b.nom as brand_nom,
        b.image_url as brand_image_url,
        c.id as categorie_id,
        c.nom as categorie_nom,
        c.nom_ar as categorie_nom_ar,
        c.nom_en as categorie_nom_en,
        c.nom_zh as categorie_nom_zh
      FROM products p
      LEFT JOIN brands b ON p.brand_id = b.id
      LEFT JOIN categories c ON p.categorie_id = c.id
      ${productOrderJoin}
      WHERE ${whereClause}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
    `;

    params.push(itemsPerPage, offset);
    const [rows] = await pool.query(query, params);

    // Get wishlist status for authenticated users
    const userId = req.user?.id;
    let wishlistProductIds = new Set();

    console.log('🔍 Products GET / - Auth check:', {
      hasReqUser: !!req.user,
      userId: userId,
      authHeader: req.headers['authorization'] ? 'Present' : 'Missing'
    });

    if (userId) {
      const productIds = rows.map(r => r.id);
      if (productIds.length > 0) {
        const [wishlistItems] = await pool.query(`
          SELECT product_id, variant_id
          FROM wishlist_items
          WHERE user_id = ? AND product_id IN (${productIds.map(() => '?').join(',')})
        `, [userId, ...productIds]);

        console.log('📋 Wishlist items found:', {
          userId: userId,
          productIdsChecked: productIds,
          wishlistItemsCount: wishlistItems.length,
          wishlistItems: wishlistItems
        });

        // Store product_id for quick lookup (variant_id not checked here for simplicity)
        wishlistItems.forEach(item => {
          wishlistProductIds.add(item.product_id);
        });

        console.log('✅ Wishlisted product IDs:', Array.from(wishlistProductIds));
      }
    }

    // Fetch additional data for each product (images, variants preview, units)
    const products = await Promise.all(rows.map(async (r) => {
      // Calculate promo price
      const originalPrice = Number(r.prix_vente);
      const promoPercentage = Number(r.pourcentage_promo || 0);
      const promoPrice = promoPercentage > 0 
        ? originalPrice * (1 - promoPercentage / 100) 
        : null;

      // Get product gallery images (first 3 for preview)
      const [galleryImages] = await pool.query(`
        SELECT id, image_url, position
        FROM product_images
        WHERE product_id = ?
        ORDER BY position ASC
        LIMIT 3
      `, [r.id]);

      // Get variants if product has them
      let variants = [];
      let colors = [];
      let sizes = [];
      let otherVariants = [];

      if (r.has_variants) {
        const variantsQuery = `
            SELECT 
              pv.id,
              pv.variant_name,
              pv.color_name,
              pv.variant_type,
              ${variantPriceExpr} AS prix_vente,
              pv.remise_client,
              pv.remise_artisan,
              pv.remise_promoteur,
              ${variantStockExpr} AS stock_quantity,
              pv.image_url
            FROM product_variants pv
            WHERE pv.product_id = ?
              AND COALESCE(pv.is_deleted, 0) = 0
            ORDER BY pv.variant_type, pv.variant_name, pv.id
          `;

        const [variantsData] = await pool.query(variantsQuery, [r.id]);

        variantsData.forEach(v => {
          const variantObj = {
            id: v.id,
            name: v.variant_name,
            variant_name: v.variant_name,
            color_name: v.color_name,
            type: v.variant_type,
            prix_vente: Number(v.prix_vente),
            remise_client: Number(v.remise_client || 0),
            remise_artisan: Number(v.remise_artisan || 0),
            remise_promoteur: Number(v.remise_promoteur || 0),
            stock_quantity: Number(v.stock_quantity || 0),
            available: isInStock(v.stock_quantity),
            image_url: v.image_url
          };

          variants.push(variantObj);

          // Group by type for easy frontend access
          if (v.variant_type === 'Couleur') {
            colors.push({
              id: v.id,
              name: v.variant_name,
              variant_name: v.variant_name,
              color_name: v.color_name,
              image_url: v.image_url,
              available: isInStock(v.stock_quantity)
            });
          } else if (v.variant_type === 'Taille' || v.variant_type === 'Dimension') {
            sizes.push({
              id: v.id,
              name: v.variant_name,
              available: isInStock(v.stock_quantity)
            });
          } else {
            otherVariants.push({
              id: v.id,
              name: v.variant_name,
              type: v.variant_type,
              available: isInStock(v.stock_quantity)
            });
          }
        });
      }

      // Get product units
      const [unitsData] = await pool.query(`
        SELECT 
          id,
          unit_name,
          conversion_factor,
          prix_vente,
          facteur_isNormal,
          is_default
        FROM product_units
        WHERE product_id = ?
        ORDER BY is_default DESC, unit_name
      `, [r.id]);

      variants = prioritizeDefaultVariant(variants, r.is_obligatoire_variant);
      const displayPrice = Number(r.is_obligatoire_variant || 0) === 1 && variants[0]
        ? variants[0].prix_vente : originalPrice;
      const units = unitsData.map(u => ({
        id: u.id,
        name: u.unit_name,
        conversion_factor: Number(u.conversion_factor),
        // Prix manuel de l'unité (back-office) ou prix affiché × facteur (une variante par défaut est mise à l'échelle).
        prix_vente: unitSellingPrice(displayPrice, u, { hasVariant: Number(r.is_obligatoire_variant || 0) === 1 && Boolean(variants[0]) }),
        is_default: !!u.is_default
      }));

      return {
        id: r.id,
        reference: String(r.id),
        designation: r.designation,
        designation_ar: r.designation_ar,
        designation_en: r.designation_en,
        designation_zh: r.designation_zh,
        prix_vente: displayPrice,
        prix_promo: promoPercentage > 0 ? displayPrice * (1 - promoPercentage / 100) : promoPrice,
        pourcentage_promo: promoPercentage,
        remise_client: Number(r.remise_client || 0),
        remise_artisan: Number(r.remise_artisan || 0),
        remise_promoteur: Number(r.remise_promoteur || 0),
        has_promo: promoPercentage > 0,
        image_url: Number(r.is_obligatoire_variant || 0) === 1 && variants[0]?.image_url ? variants[0].image_url : r.image_url,
        gallery: galleryImages.map(img => ({
          id: img.id,
          image_url: img.image_url,
          position: img.position
        })),
        in_stock: isInStock(Number(r.is_obligatoire_variant || 0) === 1 && variants[0]
          ? variants[0].stock_quantity : r.stock_qty),
        purchase_limit: PURCHASE_LIMIT,
        has_variants: !!r.has_variants,
        is_obligatoire_variant: Number(r.is_obligatoire_variant || 0) === 1,
        isObligatoireVariant: Number(r.is_obligatoire_variant || 0) === 1,
        base_unit: r.base_unit,
        categorie_base: r.categorie_base,
        
        // Variants grouped by type for easy frontend use
        variants: {
          all: variants,
          colors: colors.length > 0 ? colors : null,
          sizes: sizes.length > 0 ? sizes : null,
          other: otherVariants.length > 0 ? otherVariants : null
        },
        
        // Units
        units: units.length > 0 ? units : null,
        
        brand: r.brand_id ? {
          id: r.brand_id,
          nom: r.brand_nom,
          image_url: r.brand_image_url
        } : null,
        categorie: r.categorie_id ? {
          id: r.categorie_id,
          nom: r.categorie_nom,
          nom_ar: r.categorie_nom_ar,
          nom_en: r.categorie_nom_en,
          nom_zh: r.categorie_nom_zh
        } : null,

        // Wishlist status (only if user is authenticated)
        is_wishlisted: userId ? wishlistProductIds.has(r.id) : null
      };
    }));

    // ===== GET FILTER METADATA =====
    // 1. Get ALL categories hierarchy (for header menu + filters)
    await ensureCategoryColumns();
    const [allCategories] = await pool.query(`
      SELECT id, nom, nom_ar, nom_en, nom_zh, parent_id, sort_order
      FROM categories
      ORDER BY ${CATEGORY_ORDER_SQL()}
    `);

    // Build category tree
    const categoryMap = {};
    const rootCategories = [];

    allCategories.forEach(cat => {
      categoryMap[cat.id] = {
        id: cat.id,
        nom: cat.nom,
        nom_ar: cat.nom_ar,
        nom_en: cat.nom_en,
        nom_zh: cat.nom_zh,
        parent_id: cat.parent_id,
        sort_order: cat.sort_order,
        children: []
      };
    });

    allCategories.forEach(cat => {
      if (cat.parent_id === null) {
        rootCategories.push(categoryMap[cat.id]);
      } else if (categoryMap[cat.parent_id]) {
        categoryMap[cat.parent_id].children.push(categoryMap[cat.id]);
      }
    });

    // 2. Get all available colors (from variants)
    const colorsStockClause = inStockOnly
      ? `AND (${snapshotEnabled
        ? `EXISTS (
              SELECT 1
              FROM product_snapshot ps
              WHERE ps.variant_id = pv.id
                AND COALESCE(ps.en_validation, 0) <> 0
                AND ps.quantite > 0
            )`
        : '(p.stock_partage_ecom_qty > 0 OR pv.stock_quantity > 0)'})`
      : '';
    const [allColors] = await pool.query(`
      SELECT DISTINCT COALESCE(NULLIF(TRIM(pv.color_name), ''), pv.variant_name) as color
      FROM product_variants pv
      INNER JOIN products p ON p.id = pv.product_id
      WHERE pv.variant_type = 'Couleur'
        AND COALESCE(pv.is_deleted, 0) = 0
        AND p.ecom_published = 1
        AND COALESCE(p.is_deleted, 0) = 0
        AND COALESCE(p.est_service, 0) = 0
        AND COALESCE(p.non_stockable, 0) = 0
        ${colorsStockClause}
      ORDER BY color
    `);

    // 3. Get all available units
    const unitsStockClause = inStockOnly
      ? `AND (${snapshotEnabled
        ? `EXISTS (
              SELECT 1
              FROM product_snapshot ps
              WHERE ps.product_id = p.id
                AND COALESCE(ps.en_validation, 0) <> 0
                AND ps.quantite > 0
            ) OR p.has_variants = 1`
        : '(p.stock_partage_ecom_qty > 0 OR p.has_variants = 1)'})`
      : '';
    const [allUnits] = await pool.query(`
      SELECT DISTINCT pu.unit_name as unit
      FROM product_units pu
      INNER JOIN products p ON p.id = pu.product_id
      WHERE p.ecom_published = 1
        AND COALESCE(p.is_deleted, 0) = 0
        AND COALESCE(p.est_service, 0) = 0
        AND COALESCE(p.non_stockable, 0) = 0
        ${unitsStockClause}
      ORDER BY pu.unit_name
    `);

    // 4. Get ALL brands (for header nav + filters)
    const [allBrands] = await pool.query(`
      SELECT id, nom, image_url
      FROM brands
      ORDER BY nom
    `);

    // 4b. Get available utility types (categorie_base)
    const utilityTypesStockClause = inStockOnly
      ? `AND (${snapshotEnabled
        ? `EXISTS (
              SELECT 1
              FROM product_snapshot ps
              WHERE ps.product_id = p.id
                AND COALESCE(ps.en_validation, 0) <> 0
                AND ps.quantite > 0
            ) OR p.has_variants = 1`
        : '(p.stock_partage_ecom_qty > 0 OR p.has_variants = 1)'})`
      : '';
    const [allUtilityTypes] = await pool.query(`
      SELECT DISTINCT p.categorie_base as utility_type
      FROM products p
      WHERE p.ecom_published = 1
        AND COALESCE(p.is_deleted, 0) = 0
        AND COALESCE(p.est_service, 0) = 0
        AND COALESCE(p.non_stockable, 0) = 0
        AND p.categorie_base IS NOT NULL
        AND p.categorie_base IN ('Professionel', 'Maison')
        ${utilityTypesStockClause}
      ORDER BY FIELD(p.categorie_base, 'Professionel', 'Maison'), p.categorie_base
    `);

    // 5. Get price range
    const priceRangeStockClause = inStockOnly
      ? `AND (${snapshotEnabled
        ? `EXISTS (
              SELECT 1
              FROM product_snapshot ps
              WHERE ps.product_id = products.id
                AND COALESCE(ps.en_validation, 0) <> 0
                AND ps.quantite > 0
            ) OR has_variants = 1`
        : '(stock_partage_ecom_qty > 0 OR has_variants = 1)'})`
      : '';
    const [priceRange] = await pool.query(`
      SELECT 
        MIN(${snapshotEnabled
        ? `COALESCE((
              SELECT NULLIF(ps.prix_vente, 0)
              FROM product_snapshot ps
              WHERE ps.product_id = products.id AND ps.variant_id IS NULL
                AND COALESCE(ps.en_validation, 0) <> 0
              ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
              LIMIT 1
            ), products.prix_vente)`
        : 'prix_vente'}) as min_price,
        MAX(${snapshotEnabled
        ? `COALESCE((
              SELECT NULLIF(ps.prix_vente, 0)
              FROM product_snapshot ps
              WHERE ps.product_id = products.id AND ps.variant_id IS NULL
                AND COALESCE(ps.en_validation, 0) <> 0
              ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
              LIMIT 1
            ), products.prix_vente)`
        : 'prix_vente'}) as max_price
      FROM products
      WHERE ecom_published = 1
        AND COALESCE(is_deleted, 0) = 0
        AND COALESCE(est_service, 0) = 0
        AND COALESCE(non_stockable, 0) = 0
        ${priceRangeStockClause}
    `);

    // Calculate pagination metadata
    const totalPages = Math.ceil(total / itemsPerPage);
    
    const brands = allBrands.map(b => ({
      id: b.id,
      nom: b.nom,
      image_url: b.image_url
    }));

    res.json({
      products,
      pagination: {
        current_page: currentPage,
        per_page: itemsPerPage,
        total_items: total,
        total_pages: totalPages,
        has_previous: currentPage > 1,
        has_next: currentPage < totalPages,
        from: total > 0 ? offset + 1 : 0,
        to: Math.min(offset + itemsPerPage, total)
      },
      // Alias for frontend convenience
      brands,
      filters: {
        categories: rootCategories,
        colors: allColors.map(c => c.color),
        units: allUnits.map(u => u.unit),
        brands,
        utility_types: allUtilityTypes.map(u => u.utility_type),
        price_range: {
          min: priceRange[0].min_price ? Number(priceRange[0].min_price) : 0,
          max: priceRange[0].max_price ? Number(priceRange[0].max_price) : 0
        }
      }
    });
  } catch (err) {
    next(err);
  }
});

// ==================== GET SINGLE PRODUCT (FULL DETAILS) ====================
// GET /api/ecommerce/products/:id - Get complete product details with similar products
router.get('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    await ensureProductCategoriesSchema(pool);
    const snapshotEnabled = await hasProductSnapshotTable(pool);

    // Get main product with full details
    const [rows] = await pool.query(`
      SELECT 
        p.*,
        b.id as brand_id,
        b.nom as brand_nom,
        b.description as brand_description,
        b.image_url as brand_image_url
      FROM products p
      LEFT JOIN brands b ON p.brand_id = b.id
      WHERE p.id = ?
        AND p.ecom_published = 1
        AND COALESCE(p.is_deleted, 0) = 0
        AND COALESCE(p.est_service, 0) = 0
        AND COALESCE(p.non_stockable, 0) = 0
    `, [id]);

    if (!rows.length) {
      return res.status(404).json({ message: 'Produit introuvable ou non disponible' });
    }

    const r = rows[0];

    let effectiveBasePrice = Number(r.prix_vente);
    let effectiveAnyStockQty = Number(r.stock_partage_ecom_qty || 0);

    if (snapshotEnabled) {
      const [snapRows] = await pool.query(
        `SELECT
          (
            SELECT NULLIF(ps.prix_vente, 0)
            FROM product_snapshot ps
            WHERE ps.product_id = ? AND ps.variant_id IS NULL
              AND COALESCE(ps.en_validation, 0) <> 0
            ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
            LIMIT 1
          ) as snapshot_base_price,
          (
            SELECT COALESCE(SUM(ps.quantite), 0)
            FROM product_snapshot ps
            WHERE ps.product_id = ?
              AND COALESCE(ps.en_validation, 0) <> 0
          ) as snapshot_stock_any`,
        [id, id]
      );

      effectiveBasePrice = Number(snapRows?.[0]?.snapshot_base_price ?? effectiveBasePrice);
      effectiveAnyStockQty = Number(snapRows?.[0]?.snapshot_stock_any ?? effectiveAnyStockQty);
    }

    // Check if product is wishlisted for authenticated users
    const userId = req.user?.id;
    let isWishlisted = null;

    if (userId) {
      const [wishlistItems] = await pool.query(`
        SELECT id
        FROM wishlist_items
        WHERE user_id = ? AND product_id = ? AND variant_id IS NULL
      `, [userId, id]);

      isWishlisted = wishlistItems.length > 0;
    }

    // Get product gallery images
    const [gallery] = await pool.query(`
      SELECT id, image_url, position
      FROM product_images
      WHERE product_id = ?
      ORDER BY position ASC
    `, [id]);

    // Get product category
    const [categories] = await pool.query(`
      SELECT c.id, c.nom, c.nom_ar, c.nom_en, c.nom_zh, c.parent_id
      FROM categories c
      WHERE c.id = ?
    `, [r.categorie_id]);

    // Get product variants (only if has_variants is true)
    let variants = [];
    if (r.has_variants) {
      const variantsQuery = snapshotEnabled
        ? `
          SELECT 
            pv.id,
            pv.variant_name,
            pv.color_name,
            pv.variant_type,
            pv.reference,
            COALESCE((
              SELECT NULLIF(ps.prix_vente, 0)
              FROM product_snapshot ps
              WHERE ps.variant_id = pv.id
                AND COALESCE(ps.en_validation, 0) <> 0
              ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
              LIMIT 1
            ), pv.prix_vente) as prix_vente,
            pv.remise_client,
            pv.remise_artisan,
            pv.remise_promoteur,
            COALESCE((
              SELECT COALESCE(SUM(ps.quantite), 0)
              FROM product_snapshot ps
              WHERE ps.variant_id = pv.id
                AND COALESCE(ps.en_validation, 0) <> 0
            ), pv.stock_quantity) as stock_quantity,
            pv.image_url
          FROM product_variants pv
          WHERE pv.product_id = ?
            AND COALESCE(pv.is_deleted, 0) = 0
          ORDER BY pv.variant_type, pv.variant_name, pv.id
        `
        : `
          SELECT 
            id,
            variant_name,
            color_name,
            variant_type,
            reference,
            prix_vente,
            remise_client,
            remise_artisan,
            remise_promoteur,
            stock_quantity,
            image_url
          FROM product_variants
          WHERE product_id = ?
            AND COALESCE(is_deleted, 0) = 0
          ORDER BY variant_type, variant_name, id
        `;

      const [variantsResult] = await pool.query(variantsQuery, [id]);
      
      // Get variant images for each variant
      for (const v of variantsResult) {
        const [variantImages] = await pool.query(`
          SELECT id, image_url, position
          FROM variant_images
          WHERE variant_id = ?
          ORDER BY position ASC
        `, [v.id]);
        
        variants.push({
          id: v.id,
          variant_name: v.variant_name,
          color_name: v.color_name,
          variant_type: v.variant_type,
          reference: v.reference,
          prix_vente: Number(v.prix_vente),
          remise_client: Number(v.remise_client || 0),
          remise_artisan: Number(v.remise_artisan || 0),
          remise_promoteur: Number(v.remise_promoteur || 0),
          available: isInStock(v.stock_quantity),
          image_url: v.image_url,
          gallery: variantImages.map(img => ({
            id: img.id,
            image_url: img.image_url,
            position: img.position
          }))
        });
      }
    }

    // Calculate promo price
    variants = prioritizeDefaultVariant(variants, r.is_obligatoire_variant);
    const firstVariant = Number(r.is_obligatoire_variant || 0) === 1 ? variants[0] : null;
    const originalPrice = firstVariant ? Number(firstVariant.prix_vente) : Number(effectiveBasePrice);
    const promoPercentage = Number(r.pourcentage_promo || 0);
    const promoPrice = promoPercentage > 0 
      ? originalPrice * (1 - promoPercentage / 100) 
      : null;

    // Get product units
    const [units] = await pool.query(`
      SELECT 
        id,
        unit_name,
        conversion_factor,
        prix_vente,
        facteur_isNormal,
        is_default
      FROM product_units
      WHERE product_id = ?
      ORDER BY is_default DESC, unit_name
    `, [id]);

    const productUnits = units.map(u => ({
      id: u.id,
      unit_name: u.unit_name,
      conversion_factor: Number(u.conversion_factor),
      // Prix manuel de l'unité (back-office) ou prix de base × facteur ; le client met à l'échelle une variante choisie.
      prix_vente: unitSellingPrice(originalPrice, u),
      is_default: !!u.is_default
    }));

    // Get smart product suggestions based on category, brand, and promotions
    let suggestions = [];

    // Build smart suggestions with scoring algorithm
    const categoryId = r.categorie_id;
    const brandId = r.brand_id;

    if (categoryId || brandId) {
      const categoryPlaceholder = categoryId ? '?' : 'NULL';
      const brandPlaceholder = brandId ? '?' : 'NULL';

      const suggestionsQuery = `
        SELECT 
          p.id,
          p.designation,
          p.designation_ar,
          p.designation_en,
          p.designation_zh,
          ${snapshotEnabled
          ? `COALESCE((
                SELECT NULLIF(ps.prix_vente, 0)
                FROM product_snapshot ps
                WHERE ps.product_id = p.id AND ps.variant_id IS NULL
                  AND COALESCE(ps.en_validation, 0) <> 0
                ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
                LIMIT 1
              ), p.prix_vente) as prix_vente,`
          : 'p.prix_vente,'}
          p.pourcentage_promo,
          p.remise_client,
          p.remise_artisan,
          p.remise_promoteur,
          p.image_url,
          ${snapshotEnabled
          ? `(
                SELECT COALESCE(SUM(ps.quantite), 0)
                FROM product_snapshot ps
                WHERE ps.product_id = p.id
                  AND COALESCE(ps.en_validation, 0) <> 0
              ) as stock_qty,`
          : 'p.stock_partage_ecom_qty as stock_qty,'}
          p.has_variants,
          p.is_obligatoire_variant,
          p.categorie_id,
          p.brand_id,
          b.nom as brand_nom,
          c.nom as categorie_nom,
          c.nom_ar as categorie_nom_ar,
          c.nom_en as categorie_nom_en,
          c.nom_zh as categorie_nom_zh,
          (
            CASE WHEN p.categorie_id = ${categoryPlaceholder} THEN 10 ELSE 0 END +
            CASE WHEN p.brand_id = ${brandPlaceholder} THEN 5 ELSE 0 END +
            CASE WHEN p.pourcentage_promo > 0 THEN 3 ELSE 0 END
          ) as relevance_score
        FROM products p
        LEFT JOIN brands b ON p.brand_id = b.id
        LEFT JOIN categories c ON p.categorie_id = c.id
        WHERE p.ecom_published = 1
          AND COALESCE(p.is_deleted, 0) = 0
          AND COALESCE(p.est_service, 0) = 0
          AND COALESCE(p.non_stockable, 0) = 0
          AND ${snapshotEnabled
          ? `EXISTS (
                SELECT 1
                FROM product_snapshot ps
                WHERE ps.product_id = p.id
                  AND COALESCE(ps.en_validation, 0) <> 0
                  AND ps.quantite > 0
              )`
          : 'p.stock_partage_ecom_qty > 0'}
          AND p.id != ?
        ORDER BY relevance_score DESC, p.created_at DESC
        LIMIT 8
      `;

      const queryParams = [];
      if (categoryId) queryParams.push(categoryId);
      if (brandId) queryParams.push(brandId);
      queryParams.push(id); // Exclude current product

      const [suggestedProducts] = await pool.query(suggestionsQuery, queryParams);

      // Get wishlist status for suggestions
      let suggestionsWishlistIds = new Set();
      if (userId && suggestedProducts.length > 0) {
        const suggestionProductIds = suggestedProducts.map(sp => sp.id);
        const [suggestionsWishlistItems] = await pool.query(`
          SELECT product_id
          FROM wishlist_items
          WHERE user_id = ? AND product_id IN (${suggestionProductIds.map(() => '?').join(',')})
        `, [userId, ...suggestionProductIds]);

        suggestionsWishlistItems.forEach(item => {
          suggestionsWishlistIds.add(item.product_id);
        });
      }

      suggestions = await Promise.all(suggestedProducts.map(async (sp) => {
        const spPromoPercentage = Number(sp.pourcentage_promo || 0);
        const firstVariant = await firstRequiredVariant(sp, snapshotEnabled);
        const spOriginalPrice = firstVariant ? Number(firstVariant.prix_vente) : Number(sp.prix_vente);
        const spPromoPrice = spPromoPercentage > 0 
          ? spOriginalPrice * (1 - spPromoPercentage / 100) 
          : null;

        // Get first gallery image
        const [galleryImages] = await pool.query(`
          SELECT id, image_url, position
          FROM product_images
          WHERE product_id = ?
          ORDER BY position ASC
          LIMIT 1
        `, [sp.id]);

        return {
          id: sp.id,
          reference: String(sp.id),
          designation: sp.designation,
          designation_ar: sp.designation_ar,
          designation_en: sp.designation_en,
          designation_zh: sp.designation_zh,
          prix_vente: spOriginalPrice,
          prix_promo: spPromoPrice,
          pourcentage_promo: spPromoPercentage,
          remise_client: Number(sp.remise_client || 0),
          remise_artisan: Number(sp.remise_artisan || 0),
          remise_promoteur: Number(sp.remise_promoteur || 0),
          has_promo: spPromoPercentage > 0,
          image_url: firstVariant?.image_url || sp.image_url,
          gallery: galleryImages.map(img => ({
            id: img.id,
            image_url: img.image_url,
            position: img.position
          })),
          in_stock: isInStock(firstVariant ? firstVariant.stock_quantity : sp.stock_qty),
          purchase_limit: PURCHASE_LIMIT,
          has_variants: !!sp.has_variants,
          is_obligatoire_variant: Number(sp.is_obligatoire_variant || 0) === 1,
          variants: { all: firstVariant ? [{
            id: firstVariant.id, name: firstVariant.variant_name,
            variant_name: firstVariant.variant_name, color_name: firstVariant.color_name,
            type: firstVariant.variant_type, prix_vente: Number(firstVariant.prix_vente),
            available: isInStock(firstVariant.stock_quantity), image_url: firstVariant.image_url
          }] : [] },
          brand: sp.brand_id ? {
            id: sp.brand_id,
            nom: sp.brand_nom
          } : null,
          categorie: sp.categorie_id ? {
            id: sp.categorie_id,
            nom: sp.categorie_nom,
            nom_ar: sp.categorie_nom_ar,
            nom_en: sp.categorie_nom_en,
            nom_zh: sp.categorie_nom_zh
          } : null,
          relevance_score: Number(sp.relevance_score),
          suggestion_reason: sp.relevance_score >= 15 ? 'same_category_and_brand' :
            sp.relevance_score >= 10 ? 'same_category' :
              sp.relevance_score >= 5 ? 'same_brand' :
                sp.relevance_score >= 3 ? 'on_promotion' : 'popular',
          is_wishlisted: userId ? suggestionsWishlistIds.has(sp.id) : null
        };
      }));
    }

    // Build complete product response
    const product = {
      id: r.id,
      reference: String(r.id),
      designation: r.designation,
      designation_ar: r.designation_ar,
      designation_en: r.designation_en,
      designation_zh: r.designation_zh,
      
      // Pricing
      prix_vente: originalPrice,
      prix_promo: promoPrice,
      pourcentage_promo: promoPercentage,
      remise_client: Number(r.remise_client || 0),
      remise_artisan: Number(r.remise_artisan || 0),
      remise_promoteur: Number(r.remise_promoteur || 0),
      has_promo: promoPercentage > 0,
      
      // Stock
      in_stock: firstVariant ? firstVariant.available : isInStock(effectiveAnyStockQty),
      purchase_limit: PURCHASE_LIMIT,
      
      // Images & Media
      image_url: firstVariant?.image_url || r.image_url,
      gallery: gallery.map(img => ({
        id: img.id,
        image_url: img.image_url,
        position: img.position
      })),
      
      // Descriptions
      description: r.description,
      description_ar: r.description_ar,
      description_en: r.description_en,
      description_zh: r.description_zh,
      
      // Technical specifications
      fiche_technique: r.fiche_technique,
      // Backward-compatible alias: French is stored in the base column
      fiche_technique_fr: r.fiche_technique,
      fiche_technique_ar: r.fiche_technique_ar,
      fiche_technique_en: r.fiche_technique_en,
      fiche_technique_zh: r.fiche_technique_zh,
      
      // Product specs
      kg: r.kg !== null && r.kg !== undefined ? Number(r.kg) : null,
      est_service: !!r.est_service,
      base_unit: r.base_unit,
      categorie_base: r.categorie_base,
      
      // Brand
      brand: r.brand_id ? {
        id: r.brand_id,
        nom: r.brand_nom,
        description: r.brand_description,
        image_url: r.brand_image_url
      } : null,
      
      // Category (single)
      categorie: categories.length > 0 ? {
        id: categories[0].id,
        nom: categories[0].nom,
        nom_ar: categories[0].nom_ar,
        nom_en: categories[0].nom_en,
        nom_zh: categories[0].nom_zh,
        parent_id: categories[0].parent_id
      } : null,
      
      // Variants & Units
      has_variants: !!r.has_variants,
      is_obligatoire_variant: Number(r.is_obligatoire_variant || 0) === 1,
      isObligatoireVariant: Number(r.is_obligatoire_variant || 0) === 1,
      variants,
      units: productUnits,
      
      // Product suggestions (smart recommendations based on category, brand, and promotions)
      suggestions: suggestions,
      
      // Wishlist status (only if user is authenticated)
      is_wishlisted: isWishlisted,

      // Metadata
      created_at: r.created_at,
      updated_at: r.updated_at
    };

    res.json(product);
  } catch (err) {
    next(err);
  }
});

// ==================== GET FEATURED/PROMO PRODUCTS ====================
// GET /api/ecommerce/products/featured/promo - Get products with active promotions
router.get('/featured/promo', async (req, res, next) => {
  try {
    const { limit = 12 } = req.query;

    await ensureProductCategoriesSchema(pool);
    const snapshotEnabled = await hasProductSnapshotTable(pool);
    const priceExpr = snapshotEnabled
      ? `COALESCE((
          SELECT NULLIF(ps.prix_vente, 0)
          FROM product_snapshot ps
          WHERE ps.product_id = p.id AND ps.variant_id IS NULL
            AND COALESCE(ps.en_validation, 0) <> 0
          ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
          LIMIT 1
        ), p.prix_vente)`
      : 'p.prix_vente';
    const anyStockExpr = snapshotEnabled
      ? `(
          SELECT COALESCE(SUM(ps.quantite), 0)
          FROM product_snapshot ps
          WHERE ps.product_id = p.id
            AND COALESCE(ps.en_validation, 0) <> 0
        )`
      : 'COALESCE(p.stock_partage_ecom_qty, 0)';

    const [rows] = await pool.query(`
      SELECT 
        p.id,
        p.designation,
        p.designation_ar,
        p.designation_en,
        p.designation_zh,
        ${priceExpr} as prix_vente,
        p.pourcentage_promo,
        p.remise_client,
        p.remise_artisan,
        p.remise_promoteur,
        p.image_url,
        ${anyStockExpr} as stock_qty,
        p.has_variants,
        p.is_obligatoire_variant,
        b.nom as brand_nom
      FROM products p
      LEFT JOIN brands b ON p.brand_id = b.id
      WHERE p.ecom_published = 1
        AND COALESCE(p.is_deleted, 0) = 0
        AND COALESCE(p.est_service, 0) = 0
        AND COALESCE(p.non_stockable, 0) = 0
        AND p.pourcentage_promo > 0
      ORDER BY p.pourcentage_promo DESC, p.created_at DESC
      LIMIT ?
    `, [Number(limit)]);

    // Get wishlist status for authenticated users
    const userId = req.user?.id;
    let wishlistProductIds = new Set();

    if (userId && rows.length > 0) {
      const productIds = rows.map(r => r.id);
      const [wishlistItems] = await pool.query(`
        SELECT product_id
        FROM wishlist_items
        WHERE user_id = ? AND product_id IN (${productIds.map(() => '?').join(',')})
      `, [userId, ...productIds]);

      wishlistItems.forEach(item => {
        wishlistProductIds.add(item.product_id);
      });
    }

    const products = await Promise.all(rows.map(async (r) => {
      const firstVariant = await firstRequiredVariant(r, snapshotEnabled);
      const originalPrice = firstVariant ? Number(firstVariant.prix_vente) : Number(r.prix_vente);
      const promoPercentage = Number(r.pourcentage_promo);
      const promoPrice = originalPrice * (1 - promoPercentage / 100);

      // Get product gallery images (first 2)
      const [galleryImages] = await pool.query(`
        SELECT id, image_url, position
        FROM product_images
        WHERE product_id = ?
        ORDER BY position ASC
        LIMIT 2
      `, [r.id]);

      return {
        id: r.id,
        reference: String(r.id),
        designation: r.designation,
        designation_ar: r.designation_ar,
        designation_en: r.designation_en,
        designation_zh: r.designation_zh,
        prix_vente: originalPrice,
        prix_promo: promoPrice,
        pourcentage_promo: promoPercentage,
        remise_client: Number(r.remise_client || 0),
        remise_artisan: Number(r.remise_artisan || 0),
        remise_promoteur: Number(r.remise_promoteur || 0),
        in_stock: isInStock(firstVariant ? firstVariant.stock_quantity : r.stock_qty),
        purchase_limit: PURCHASE_LIMIT,
        image_url: firstVariant?.image_url || r.image_url,
        gallery: galleryImages.map(img => ({
          id: img.id,
          image_url: img.image_url,
          position: img.position
        })),
        has_variants: !!r.has_variants,
        is_obligatoire_variant: Number(r.is_obligatoire_variant || 0) === 1,
        isObligatoireVariant: Number(r.is_obligatoire_variant || 0) === 1,
        brand_nom: r.brand_nom,
        variants: { all: firstVariant ? [{
          id: firstVariant.id, name: firstVariant.variant_name,
          variant_name: firstVariant.variant_name, color_name: firstVariant.color_name,
          type: firstVariant.variant_type, prix_vente: Number(firstVariant.prix_vente),
          available: isInStock(firstVariant.stock_quantity), image_url: firstVariant.image_url
        }] : [] },
        is_wishlisted: userId ? wishlistProductIds.has(r.id) : null
      };
    }));

    res.json(products);
  } catch (err) {
    next(err);
  }
});

// ==================== GET NEW ARRIVALS ====================
// GET /api/ecommerce/products/featured/new - Get newest products
router.get('/featured/new', async (req, res, next) => {
  try {
    const { limit = 12 } = req.query;

    await ensureProductCategoriesSchema(pool);
    const snapshotEnabled = await hasProductSnapshotTable(pool);
    const priceExpr = snapshotEnabled
      ? `COALESCE((
          SELECT NULLIF(ps.prix_vente, 0)
          FROM product_snapshot ps
          WHERE ps.product_id = p.id AND ps.variant_id IS NULL
            AND COALESCE(ps.en_validation, 0) <> 0
          ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
          LIMIT 1
        ), p.prix_vente)`
      : 'p.prix_vente';
    const anyStockExpr = snapshotEnabled
      ? `(
          SELECT COALESCE(SUM(ps.quantite), 0)
          FROM product_snapshot ps
          WHERE ps.product_id = p.id
            AND COALESCE(ps.en_validation, 0) <> 0
        )`
      : 'COALESCE(p.stock_partage_ecom_qty, 0)';

    const [rows] = await pool.query(`
      SELECT 
        p.id,
        p.designation,
        p.designation_ar,
        p.designation_en,
        p.designation_zh,
        ${priceExpr} as prix_vente,
        p.pourcentage_promo,
        p.remise_client,
        p.remise_artisan,
        p.remise_promoteur,
        p.image_url,
        ${anyStockExpr} as stock_qty,
        p.has_variants,
        p.is_obligatoire_variant,
        b.nom as brand_nom
      FROM products p
      LEFT JOIN brands b ON p.brand_id = b.id
      WHERE p.ecom_published = 1
        AND COALESCE(p.is_deleted, 0) = 0
        AND COALESCE(p.est_service, 0) = 0
        AND COALESCE(p.non_stockable, 0) = 0
      ORDER BY p.created_at DESC
      LIMIT ?
    `, [Number(limit)]);

    // Get wishlist status for authenticated users
    const userId = req.user?.id;
    let wishlistProductIds = new Set();

    if (userId && rows.length > 0) {
      const productIds = rows.map(r => r.id);
      const [wishlistItems] = await pool.query(`
        SELECT product_id
        FROM wishlist_items
        WHERE user_id = ? AND product_id IN (${productIds.map(() => '?').join(',')})
      `, [userId, ...productIds]);

      wishlistItems.forEach(item => {
        wishlistProductIds.add(item.product_id);
      });
    }

    const products = await Promise.all(rows.map(async (r) => {
      const firstVariant = await firstRequiredVariant(r, snapshotEnabled);
      const originalPrice = firstVariant ? Number(firstVariant.prix_vente) : Number(r.prix_vente);
      const promoPercentage = Number(r.pourcentage_promo || 0);
      const promoPrice = promoPercentage > 0 
        ? originalPrice * (1 - promoPercentage / 100) 
        : null;

      // Get product gallery images (first 2)
      const [galleryImages] = await pool.query(`
        SELECT id, image_url, position
        FROM product_images
        WHERE product_id = ?
        ORDER BY position ASC
        LIMIT 2
      `, [r.id]);

      return {
        id: r.id,
        reference: String(r.id),
        designation: r.designation,
        designation_ar: r.designation_ar,
        designation_en: r.designation_en,
        designation_zh: r.designation_zh,
        prix_vente: originalPrice,
        prix_promo: promoPrice,
        pourcentage_promo: promoPercentage,
        remise_client: Number(r.remise_client || 0),
        remise_artisan: Number(r.remise_artisan || 0),
        remise_promoteur: Number(r.remise_promoteur || 0),
        has_promo: promoPercentage > 0,
        in_stock: isInStock(firstVariant ? firstVariant.stock_quantity : r.stock_qty),
        purchase_limit: PURCHASE_LIMIT,
        image_url: firstVariant?.image_url || r.image_url,
        gallery: galleryImages.map(img => ({
          id: img.id,
          image_url: img.image_url,
          position: img.position
        })),
        has_variants: !!r.has_variants,
        is_obligatoire_variant: Number(r.is_obligatoire_variant || 0) === 1,
        isObligatoireVariant: Number(r.is_obligatoire_variant || 0) === 1,
        brand_nom: r.brand_nom,
        variants: { all: firstVariant ? [{
          id: firstVariant.id, name: firstVariant.variant_name,
          variant_name: firstVariant.variant_name, color_name: firstVariant.color_name,
          type: firstVariant.variant_type, prix_vente: Number(firstVariant.prix_vente),
          available: isInStock(firstVariant.stock_quantity), image_url: firstVariant.image_url
        }] : [] },
        is_wishlisted: userId ? wishlistProductIds.has(r.id) : null
      };
    }));

    res.json(products);
  } catch (err) {
    next(err);
  }
});

export default router;
