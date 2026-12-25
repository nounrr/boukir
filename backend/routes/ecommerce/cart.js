import { Router } from 'express';
import { applyClientPrix2ToRows, clientPrix2Responses, ecommerceCustomerId } from '../../utils/ecommerceClientProgram.js';
import pool from '../../db/pool.js';
import { unitFromRow, unitSellingPrice } from '../../utils/unitPrice.js';

const router = Router();
// Clients au prix de vente 2 : leurs prix remplacent les prix publics dans les réponses.
router.use(clientPrix2Responses);

let _hasProductSnapshotTableCache = null;
async function hasProductSnapshotTable(db) {
  if (_hasProductSnapshotTableCache !== null) return _hasProductSnapshotTableCache;
  try {
    const [rows] = await db.query(
      `SELECT COUNT(*) AS cnt
       FROM information_schema.tables
       WHERE table_schema = DATABASE()
         AND table_name = 'product_snapshot'`
    );
    _hasProductSnapshotTableCache = Number(rows?.[0]?.cnt || 0) > 0;
  } catch (e) {
    _hasProductSnapshotTableCache = false;
  }
  return _hasProductSnapshotTableCache;
}

// UI-only limit; prevents abuse and keeps UX consistent.
// Real stock is still enforced by stock checks.
// No per-item limit for customers (owner decision, Dec 2026): only a sanity cap against absurd numbers.
const PURCHASE_LIMIT = 100000;

function getUserId(req) {
  const rawUserId = req.user?.id ?? req.user?.user_id ?? req.user?.userId;
  if (rawUserId === undefined || rawUserId === null || rawUserId === '') return null;
  const userId = Number(rawUserId);
  return Number.isFinite(userId) ? userId : null;
}

function toSafeNumber(value, defaultValue = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : defaultValue;
}

function isInStock(stockQty) {
  return toSafeNumber(stockQty) > 0;
}

function isBackofficeRequest(req) {
  const role = req.user?.role != null ? String(req.user.role).trim() : '';
  return role.length > 0;
}

// ==================== GET USER CART ====================
// GET /api/ecommerce/cart - Get current user's cart with all items
router.get('/', async (req, res, next) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: 'Authentification requise' });
    }

    const backoffice = isBackofficeRequest(req);

    const snapshotEnabled = await hasProductSnapshotTable(pool);

    // Get all cart items for this user
    const cartQuery = snapshotEnabled
      ? `
      SELECT 
        ci.id,
        ci.product_id,
        ci.variant_id,
        ci.unit_id,
        ci.quantity,
        ci.created_at,
        ci.updated_at,
        p.designation,
        p.prix_vente as base_price,
        (
          SELECT NULLIF(ps.prix_vente, 0)
          FROM product_snapshot ps
          WHERE ps.product_id = p.id AND ps.variant_id IS NULL
            AND COALESCE(ps.en_validation, 0) <> 0
          ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
          LIMIT 1
        ) as snapshot_base_price,
        p.pourcentage_promo,
        p.remise_client,
        p.remise_artisan,
        p.remise_promoteur,
        p.image_url,
        p.stock_partage_ecom_qty,
        (
          SELECT COALESCE(SUM(ps.quantite), 0)
          FROM product_snapshot ps
          WHERE ps.product_id = p.id AND ps.variant_id IS NULL
            AND COALESCE(ps.en_validation, 0) <> 0
        ) as snapshot_stock,
        p.has_variants,
        p.is_obligatoire_variant,
        pv.variant_name,
        pv.prix_vente as variant_price,
        (
          SELECT NULLIF(ps.prix_vente, 0)
          FROM product_snapshot ps
          WHERE ps.variant_id = pv.id
            AND COALESCE(ps.en_validation, 0) <> 0
          ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
          LIMIT 1
        ) as snapshot_variant_price,
        pv.stock_quantity as variant_stock,
        (
          SELECT COALESCE(SUM(ps.quantite), 0)
          FROM product_snapshot ps
          WHERE ps.variant_id = pv.id
            AND COALESCE(ps.en_validation, 0) <> 0
        ) as snapshot_variant_stock,
        pv.image_url as variant_image_url,
        pv.remise_client as variant_remise_client,
        pv.remise_artisan as variant_remise_artisan,
        pv.remise_promoteur as variant_remise_promoteur,
        COALESCE(NULLIF(pu.unit_name, ''), NULLIF(p.base_unit, ''), 'unité') AS unit_name,
        pu.conversion_factor,
        pu.prix_vente AS unit_prix_vente,
        pu.facteur_isNormal AS unit_facteur_is_normal,
        pu.is_default AS unit_is_default
      FROM cart_items ci
      INNER JOIN products p ON ci.product_id = p.id
      LEFT JOIN product_variants pv ON ci.variant_id = pv.id
      LEFT JOIN product_units pu ON ci.unit_id = pu.id
      WHERE ci.user_id = ?
        AND p.ecom_published = 1
        AND COALESCE(p.is_deleted, 0) = 0
        AND COALESCE(p.est_service, 0) = 0
        AND COALESCE(p.non_stockable, 0) = 0
      ORDER BY ci.created_at DESC
    `
      : `
      SELECT 
        ci.id,
        ci.product_id,
        ci.variant_id,
        ci.unit_id,
        ci.quantity,
        ci.created_at,
        ci.updated_at,
        p.designation,
        p.prix_vente as base_price,
        p.pourcentage_promo,
        p.remise_client,
        p.remise_artisan,
        p.remise_promoteur,
        p.image_url,
        p.stock_partage_ecom_qty,
        p.has_variants,
        p.is_obligatoire_variant,
        pv.variant_name,
        pv.prix_vente as variant_price,
        pv.stock_quantity as variant_stock,
        pv.image_url as variant_image_url,
        pv.remise_client as variant_remise_client,
        pv.remise_artisan as variant_remise_artisan,
        pv.remise_promoteur as variant_remise_promoteur,
        COALESCE(NULLIF(pu.unit_name, ''), NULLIF(p.base_unit, ''), 'unité') AS unit_name,
        pu.conversion_factor,
        pu.prix_vente AS unit_prix_vente,
        pu.facteur_isNormal AS unit_facteur_is_normal,
        pu.is_default AS unit_is_default
      FROM cart_items ci
      INNER JOIN products p ON ci.product_id = p.id
      LEFT JOIN product_variants pv ON ci.variant_id = pv.id
      LEFT JOIN product_units pu ON ci.unit_id = pu.id
      WHERE ci.user_id = ?
        AND p.ecom_published = 1
        AND COALESCE(p.is_deleted, 0) = 0
        AND COALESCE(p.est_service, 0) = 0
        AND COALESCE(p.non_stockable, 0) = 0
      ORDER BY ci.created_at DESC
    `;

    const [cartItems] = await pool.query(cartQuery, [userId]);
    await applyClientPrix2ToRows(pool, ecommerceCustomerId(req.user), cartItems);

    // Process each cart item
    const items = cartItems.map(item => {
      // Determine effective price based on variant/unit
      let effectivePrice = snapshotEnabled
        ? toSafeNumber(item.snapshot_base_price ?? item.base_price)
        : toSafeNumber(item.base_price);
      let effectiveRemiseClient = toSafeNumber(item.remise_client);
      let effectiveRemiseArtisan = toSafeNumber(item.remise_artisan);
      let effectiveRemisePromoteur = toSafeNumber(item.remise_promoteur);
      
      // If variant is selected, use variant price
      if (item.variant_id && item.variant_price !== null) {
        effectivePrice = snapshotEnabled
          ? toSafeNumber(item.snapshot_variant_price ?? item.variant_price)
          : toSafeNumber(item.variant_price);
        effectiveRemiseClient = toSafeNumber(item.variant_remise_client);
        effectiveRemiseArtisan = toSafeNumber(item.variant_remise_artisan);
        effectiveRemisePromoteur = toSafeNumber(item.variant_remise_promoteur);
      }

      // If unit is selected, adjust price by conversion factor
      if (item.unit_id && item.conversion_factor !== null && item.conversion_factor !== undefined) {
        // Prix manuel de l'unité (back-office) ou prix de base × facteur.
        effectivePrice = unitSellingPrice(effectivePrice, unitFromRow(item), { hasVariant: Boolean(item.variant_id && item.variant_price !== null) });
      }

      // Apply promo
      const promoPercentage = toSafeNumber(item.pourcentage_promo);
      const priceAfterPromo = promoPercentage > 0 
        ? effectivePrice * (1 - promoPercentage / 100)
        : effectivePrice;

      // Calculate stock availability
      const availableStock = item.variant_id
        ? (snapshotEnabled
          ? toSafeNumber(item.snapshot_variant_stock ?? item.variant_stock)
          : toSafeNumber(item.variant_stock))
        : (snapshotEnabled
          ? toSafeNumber(item.snapshot_stock ?? item.stock_partage_ecom_qty)
          : toSafeNumber(item.stock_partage_ecom_qty));

      const quantity = toSafeNumber(item.quantity);
      const inStock = availableStock > 0;
      const isAvailable = true;

      // Calculate subtotal
      const subtotal = priceAfterPromo * quantity;

      // Determine primary image
      const primaryImage = item.variant_image_url || item.image_url;

      return {
        id: item.id,
        product_id: item.product_id,
        variant_id: item.variant_id,
        unit_id: item.unit_id,
        quantity: quantity,
        product: {
          designation: item.designation,
          image_url: primaryImage,
          has_variants: !!item.has_variants,
          is_obligatoire_variant: Number(item.is_obligatoire_variant || 0) === 1,
          isObligatoireVariant: Number(item.is_obligatoire_variant || 0) === 1,
        },
        variant: item.variant_id ? {
          id: item.variant_id,
          name: item.variant_name,
          image_url: item.variant_image_url
        } : null,
        unit: item.unit_name ? {
          id: item.unit_id || null,
          name: item.unit_name,
          conversion_factor: toSafeNumber(item.conversion_factor, 1)
        } : null,
        pricing: {
          base_price: snapshotEnabled
            ? Number(item.snapshot_base_price ?? item.base_price)
            : Number(item.base_price),
          effective_price: effectivePrice,
          promo_percentage: promoPercentage,
          price_after_promo: priceAfterPromo,
          old_price: promoPercentage > 0 ? effectivePrice : null,
          remise_client: effectiveRemiseClient,
          remise_artisan: effectiveRemiseArtisan,
          remise_promoteur: effectiveRemisePromoteur,
          has_promo: promoPercentage > 0,
          subtotal: subtotal
        },
        stock: {
          in_stock: inStock,
          is_available: isAvailable,
          purchase_limit: PURCHASE_LIMIT
        },
        created_at: item.created_at,
        updated_at: item.updated_at
      };
    });

    // Calculate cart totals
    const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);
    const subtotal = items.reduce((sum, item) => sum + item.pricing.subtotal, 0);
    
    // Check if all items are available
    const allItemsAvailable = items.every(item => item.stock.is_available);
    const unavailableItems = items.filter(item => !item.stock.is_available);

    res.json({
      items,
      summary: {
        total_items: totalItems,
        unique_items: items.length,
        subtotal: subtotal,
        all_items_available: allItemsAvailable,
        unavailable_count: unavailableItems.length
      }
    });
  } catch (err) {
    next(err);
  }
});

// ==================== GET CART SUMMARY ====================
// GET /api/ecommerce/cart/summary - Get quick cart summary (lightweight)
router.get('/summary', async (req, res, next) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: 'Authentification requise' });
    }

    const [result] = await pool.query(`
      SELECT 
        COUNT(*) as unique_items,
        SUM(ci.quantity) as total_items
      FROM cart_items ci
      INNER JOIN products p ON ci.product_id = p.id
      WHERE ci.user_id = ?
        AND p.ecom_published = 1
        AND COALESCE(p.is_deleted, 0) = 0
        AND COALESCE(p.est_service, 0) = 0
        AND COALESCE(p.non_stockable, 0) = 0
    `, [userId]);

    res.json({
      unique_items: Number(result[0].unique_items || 0),
      total_items: Number(result[0].total_items || 0)
    });
  } catch (err) {
    next(err);
  }
});

// ==================== ADD ITEM TO CART ====================
// POST /api/ecommerce/cart/items - Add item to cart or update quantity
router.post('/items', async (req, res, next) => {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return res.status(401).json({
        message: 'Authentification requise',
        debug: {
          userObject: req.user,
          hint: 'JWT token ne contient pas d\'ID utilisateur'
        }
      });
    }

    // Verify user exists in database (contacts table)
    const [userRows] = await pool.query(`
      SELECT id, nom, email FROM contacts WHERE id = ?
    `, [userId]);

    if (!userRows.length) {
      return res.status(401).json({
        message: 'Session invalide. Veuillez vous reconnecter.',
        code: 'USER_NOT_FOUND',
        debug: {
          userId: userId,
          hint: 'Cet utilisateur n\'existe pas dans la table contacts. Vérifiez que l\'utilisateur a été créé correctement.'
        }
      });
    }

    const { product_id, variant_id = null, unit_id = null, quantity = 1 } = req.body;

    // Validate inputs
    if (!product_id) {
      return res.status(400).json({ message: 'product_id est requis' });
    }

    const productId = Number(product_id);
    const variantId = variant_id ? Number(variant_id) : null;
    const unitId = unit_id ? Number(unit_id) : null;
    const qty = Math.max(1, toSafeNumber(quantity, 1));

    const backoffice = isBackofficeRequest(req);

    if (qty > PURCHASE_LIMIT) {
      return res.status(400).json({
        message: `Quantité max par article: ${PURCHASE_LIMIT}`,
        code: 'PURCHASE_LIMIT_EXCEEDED',
        purchase_limit: PURCHASE_LIMIT
      });
    }

    // Check if product exists and is published
    const [productRows] = await pool.query(`
      SELECT 
        id,
        designation,
        ecom_published,
        is_deleted,
        est_service,
        non_stockable,
        stock_partage_ecom_qty,
        has_variants,
        is_obligatoire_variant,
        prix_vente,
        pourcentage_promo
      FROM products
      WHERE id = ?
    `, [productId]);

    if (!productRows.length) {
      return res.status(404).json({ message: 'Produit introuvable' });
    }

    const product = productRows[0];

    const snapshotEnabled = await hasProductSnapshotTable(pool);

    if (!product.ecom_published || product.is_deleted || product.est_service || product.non_stockable) {
      return res.status(400).json({ message: 'Ce produit n\'est pas disponible' });
    }


    const requiresVariant = Number(product.has_variants || 0) === 1 && Number(product.is_obligatoire_variant || 0) === 1;
    if (requiresVariant && !variantId) {
      return res.status(400).json({
        message: 'Variante obligatoire pour ce produit',
        error_type: 'VARIANT_REQUIRED',
        product_id: productId
      });
    }

    // Validate variant if provided
    let availableStock = toSafeNumber(product.stock_partage_ecom_qty);
    if (snapshotEnabled) {
      const [stockRows] = await pool.query(
        `SELECT COALESCE(SUM(quantite), 0) as qty
         FROM product_snapshot
         WHERE product_id = ? AND variant_id IS NULL
           AND COALESCE(en_validation, 0) <> 0`,
        [productId]
      );
      availableStock = toSafeNumber(stockRows?.[0]?.qty);
    }
    if (variantId) {
      const [variantRows] = await pool.query(`
        SELECT stock_quantity
        FROM product_variants
        WHERE id = ? AND product_id = ?
      `, [variantId, productId]);

      if (!variantRows.length) {
        return res.status(400).json({ message: 'Variante invalide' });
      }

      availableStock = toSafeNumber(variantRows[0].stock_quantity);
      if (snapshotEnabled) {
        const [stockRows] = await pool.query(
          `SELECT COALESCE(SUM(quantite), 0) as qty
           FROM product_snapshot
           WHERE variant_id = ?
             AND COALESCE(en_validation, 0) <> 0`,
          [variantId]
        );
        availableStock = toSafeNumber(stockRows?.[0]?.qty);
      }
    }

    // Guard: treat 0/NULL/invalid stock as out of stock (same as products `in_stock`)
    // Global feature: do not block cart actions on stock.

    // Validate unit if provided
    if (unitId) {
      const [unitRows] = await pool.query(`
        SELECT id
        FROM product_units
        WHERE id = ? AND product_id = ?
      `, [unitId, productId]);

      if (!unitRows.length) {
        return res.status(400).json({ message: 'Unité invalide' });
      }
    }

    // Check if item already exists in cart (same product, variant, and unit)
    const [existingItems] = await pool.query(`
      SELECT id, quantity
      FROM cart_items
      WHERE user_id = ?
        AND product_id = ?
        AND (variant_id = ? OR (variant_id IS NULL AND ? IS NULL))
        AND (unit_id = ? OR (unit_id IS NULL AND ? IS NULL))
    `, [userId, productId, variantId, variantId, unitId, unitId]);

    if (existingItems.length > 0) {
      // Update existing cart item
      const existingItem = existingItems[0];
      const newQuantity = Number(existingItem.quantity) + qty;

      if (newQuantity > PURCHASE_LIMIT) {
        return res.status(400).json({
          message: `Quantité max par article: ${PURCHASE_LIMIT}`,
          code: 'PURCHASE_LIMIT_EXCEEDED',
          product_id: productId,
          variant_id: variantId,
          requested_quantity: newQuantity,
          purchase_limit: PURCHASE_LIMIT
        });
      }

      // Global feature: do not block cart actions on stock.

      await pool.query(`
        UPDATE cart_items
        SET quantity = ?, updated_at = NOW()
        WHERE id = ?
      `, [newQuantity, existingItem.id]);

      return res.json({
        message: 'Quantité mise à jour',
        cart_item_id: existingItem.id,
        quantity: newQuantity,
        action: 'updated'
      });
    } else {
      // Add new item to cart
      // Global feature: do not block cart actions on stock.

      const [result] = await pool.query(`
        INSERT INTO cart_items (user_id, product_id, variant_id, unit_id, quantity, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, NOW(), NOW())
      `, [userId, productId, variantId, unitId, qty]);

      return res.status(201).json({
        message: 'Article ajouté au panier',
        cart_item_id: result.insertId,
        quantity: qty,
        action: 'added'
      });
    }
  } catch (err) {
    next(err);
  }
});

// ==================== UPDATE CART ITEM QUANTITY ====================
// PUT /api/ecommerce/cart/items/:id - Update cart item quantity
router.put('/items/:id', async (req, res, next) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: 'Authentification requise' });
    }

    const backoffice = isBackofficeRequest(req);

    const cartItemId = Number(req.params.id);
    const { quantity } = req.body;

    if (!quantity || quantity < 1) {
      return res.status(400).json({ message: 'Quantité invalide' });
    }

    const qty = Number(quantity);

    if (!Number.isFinite(qty) || qty > PURCHASE_LIMIT) {
      return res.status(400).json({
        message: `Quantité max par article: ${PURCHASE_LIMIT}`,
        code: 'PURCHASE_LIMIT_EXCEEDED',
        purchase_limit: PURCHASE_LIMIT
      });
    }

    // First check if cart item exists at all
    const [allItems] = await pool.query(`
      SELECT id, user_id FROM cart_items WHERE id = ?
    `, [cartItemId]);

    if (!allItems.length) {
      return res.status(404).json({
        message: 'Article non trouvé dans le panier',
        debug: {
          cart_item_id: cartItemId,
          reason: 'Item does not exist in database'
        }
      });
    }

    // Check if item belongs to current user
    if (allItems[0].user_id !== userId) {
      return res.status(403).json({
        message: 'Cet article ne vous appartient pas',
        debug: {
          cart_item_id: cartItemId,
          item_user_id: allItems[0].user_id,
          current_user_id: userId,
          reason: 'Item belongs to different user'
        }
      });
    }

    // Get cart item with product/variant info
    const [cartItems] = await pool.query(`
      SELECT 
        ci.id,
        ci.product_id,
        ci.variant_id,
        ci.quantity as current_quantity,
        p.stock_partage_ecom_qty,
        pv.stock_quantity as variant_stock
      FROM cart_items ci
      INNER JOIN products p ON ci.product_id = p.id
      LEFT JOIN product_variants pv ON ci.variant_id = pv.id
      WHERE ci.id = ? AND ci.user_id = ?
    `, [cartItemId, userId]);

    if (!cartItems.length) {
      return res.status(404).json({
        message: 'Article non trouvé dans le panier',
        debug: {
          cart_item_id: cartItemId,
          user_id: userId,
          reason: 'Item or product not found'
        }
      });
    }

    const cartItem = cartItems[0];

    // Determine available stock
    const snapshotEnabled = await hasProductSnapshotTable(pool);

    let availableStock = cartItem.variant_id
      ? toSafeNumber(cartItem.variant_stock)
      : toSafeNumber(cartItem.stock_partage_ecom_qty);

    if (snapshotEnabled) {
      if (cartItem.variant_id) {
        const [stockRows] = await pool.query(
          `SELECT COALESCE(SUM(quantite), 0) as qty
           FROM product_snapshot
           WHERE variant_id = ?
             AND COALESCE(en_validation, 0) <> 0`,
          [cartItem.variant_id]
        );
        availableStock = toSafeNumber(stockRows?.[0]?.qty);
      } else {
        const [stockRows] = await pool.query(
          `SELECT COALESCE(SUM(quantite), 0) as qty
           FROM product_snapshot
           WHERE product_id = ? AND variant_id IS NULL
             AND COALESCE(en_validation, 0) <> 0`,
          [cartItem.product_id]
        );
        availableStock = toSafeNumber(stockRows?.[0]?.qty);
      }
    }

    // Global feature: do not block cart actions on stock.

    // Update quantity
    await pool.query(`
      UPDATE cart_items
      SET quantity = ?, updated_at = NOW()
      WHERE id = ?
    `, [qty, cartItemId]);

    res.json({
      message: 'Quantité mise à jour',
      cart_item_id: cartItemId,
      old_quantity: Number(cartItem.current_quantity),
      new_quantity: qty
    });
  } catch (err) {
    next(err);
  }
});

// ==================== REMOVE ITEM FROM CART ====================
// DELETE /api/ecommerce/cart/items/:id - Remove item from cart
router.delete('/items/:id', async (req, res, next) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: 'Authentification requise' });
    }

    const cartItemId = Number(req.params.id);

    // Check if item belongs to user
    const [cartItems] = await pool.query(`
      SELECT id
      FROM cart_items
      WHERE id = ? AND user_id = ?
    `, [cartItemId, userId]);

    if (!cartItems.length) {
      return res.status(404).json({ message: 'Article non trouvé dans le panier' });
    }

    // Delete item
    await pool.query(`
      DELETE FROM cart_items
      WHERE id = ?
    `, [cartItemId]);

    res.json({
      message: 'Article retiré du panier',
      cart_item_id: cartItemId
    });
  } catch (err) {
    next(err);
  }
});

// ==================== CLEAR CART ====================
// DELETE /api/ecommerce/cart - Clear all items from cart
router.delete('/', async (req, res, next) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: 'Authentification requise' });
    }

    const [result] = await pool.query(`
      DELETE FROM cart_items
      WHERE user_id = ?
    `, [userId]);

    res.json({
      message: 'Panier vidé',
      items_removed: result.affectedRows
    });
  } catch (err) {
    next(err);
  }
});

// ==================== GET CART SUGGESTIONS ====================
// GET /api/ecommerce/cart/suggestions - Get personalized product suggestions based on cart
router.get('/suggestions', async (req, res, next) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: 'Authentification requise' });
    }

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
    const inStockWhereExpr = snapshotEnabled
      ? `EXISTS (
          SELECT 1
          FROM product_snapshot ps
          WHERE ps.product_id = p.id
            AND COALESCE(ps.en_validation, 0) <> 0
            AND ps.quantite > 0
        )`
      : 'p.stock_partage_ecom_qty > 0';

    const limit = Math.min(Number(req.query.limit) || 4, 12); // Max 12 suggestions

    // Get user's cart items
    const [cartItems] = await pool.query(`
      SELECT ci.product_id
      FROM cart_items ci
      INNER JOIN products p ON ci.product_id = p.id
      WHERE ci.user_id = ?
        AND p.ecom_published = 1
        AND COALESCE(p.is_deleted, 0) = 0
        AND COALESCE(p.est_service, 0) = 0
        AND COALESCE(p.non_stockable, 0) = 0
    `, [userId]);

    const cartProductIds = cartItems.map(item => item.product_id);
    let suggestions = [];

    if (cartItems.length > 0) {
      // ===== PERSONALIZED SUGGESTIONS BASED ON CART =====

      // Analyze cart patterns - top categories
      const [categoryAnalysis] = await pool.query(`
        SELECT 
          p.categorie_id,
          COUNT(*) as count
        FROM cart_items ci
        INNER JOIN products p ON ci.product_id = p.id
        WHERE ci.user_id = ? AND p.categorie_id IS NOT NULL
          AND COALESCE(p.est_service, 0) = 0 AND COALESCE(p.non_stockable, 0) = 0
        GROUP BY p.categorie_id
        ORDER BY count DESC
        LIMIT 3
      `, [userId]);

      // Analyze cart patterns - top brands
      const [brandAnalysis] = await pool.query(`
        SELECT 
          p.brand_id,
          COUNT(*) as count
        FROM cart_items ci
        INNER JOIN products p ON ci.product_id = p.id
        WHERE ci.user_id = ? AND p.brand_id IS NOT NULL
          AND COALESCE(p.est_service, 0) = 0 AND COALESCE(p.non_stockable, 0) = 0
        GROUP BY p.brand_id
        ORDER BY count DESC
        LIMIT 3
      `, [userId]);

      const topCategoryIds = categoryAnalysis.map(c => c.categorie_id);
      const topBrandIds = brandAnalysis.map(b => b.brand_id);

      // Build smart suggestions query with scoring
      const categoryPlaceholders = topCategoryIds.length > 0 ? topCategoryIds.map(() => '?').join(',') : 'NULL';
      const brandPlaceholders = topBrandIds.length > 0 ? topBrandIds.map(() => '?').join(',') : 'NULL';
      const cartPlaceholders = cartProductIds.length > 0 ? cartProductIds.map(() => '?').join(',') : 'NULL';

      const suggestionsQuery = `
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
          p.categorie_id,
          p.brand_id,
          b.nom as brand_nom,
          c.nom as categorie_nom,
          (
            CASE WHEN p.categorie_id IN (${categoryPlaceholders}) THEN 10 ELSE 0 END +
            CASE WHEN p.brand_id IN (${brandPlaceholders}) THEN 5 ELSE 0 END +
            CASE WHEN p.pourcentage_promo > 0 THEN 3 ELSE 0 END
          ) as relevance_score
        FROM products p
        LEFT JOIN brands b ON p.brand_id = b.id
        LEFT JOIN categories c ON p.categorie_id = c.id
        WHERE p.ecom_published = 1
          AND COALESCE(p.is_deleted, 0) = 0
          AND COALESCE(p.est_service, 0) = 0
          AND COALESCE(p.non_stockable, 0) = 0
          AND ${inStockWhereExpr}
          ${cartProductIds.length > 0 ? `AND p.id NOT IN (${cartPlaceholders})` : ''}
        ORDER BY relevance_score DESC, p.created_at DESC
        LIMIT ?
      `;

      const queryParams = [
        ...topCategoryIds,
        ...topBrandIds,
        ...(cartProductIds.length > 0 ? cartProductIds : []),
        limit
      ];

      const [suggestedProducts] = await pool.query(suggestionsQuery, queryParams);

      suggestions = await Promise.all(suggestedProducts.map(async (p) => {
        const originalPrice = Number(p.prix_vente);
        const promoPercentage = Number(p.pourcentage_promo || 0);
        const promoPrice = promoPercentage > 0
          ? originalPrice * (1 - promoPercentage / 100)
          : null;

        // Get first gallery image
        const [galleryImages] = await pool.query(`
          SELECT id, image_url, position
          FROM product_images
          WHERE product_id = ?
          ORDER BY position ASC
          LIMIT 1
        `, [p.id]);

        return {
          id: p.id,
          designation: p.designation,
          designation_ar: p.designation_ar,
          designation_en: p.designation_en,
          designation_zh: p.designation_zh,
          prix_vente: originalPrice,
          prix_promo: promoPrice,
          pourcentage_promo: promoPercentage,
          remise_client: Number(p.remise_client || 0),
          remise_artisan: Number(p.remise_artisan || 0),
          remise_promoteur: Number(p.remise_promoteur || 0),
          has_promo: promoPercentage > 0,
          image_url: p.image_url,
          gallery: galleryImages.map(img => ({
            id: img.id,
            image_url: img.image_url,
            position: img.position
          })),
          in_stock: toSafeNumber(p.stock_qty) > 0,
          purchase_limit: PURCHASE_LIMIT,
          has_variants: !!p.has_variants,
          brand: p.brand_id ? {
            id: p.brand_id,
            nom: p.brand_nom
          } : null,
          categorie: p.categorie_id ? {
            id: p.categorie_id,
            nom: p.categorie_nom
          } : null,
          relevance_score: Number(p.relevance_score),
          suggestion_reason: p.relevance_score >= 15 ? 'same_category_and_brand' :
            p.relevance_score >= 10 ? 'same_category' :
              p.relevance_score >= 5 ? 'same_brand' :
                p.relevance_score >= 3 ? 'on_promotion' : 'popular'
        };
      }));
    } else {
      // ===== GENERAL SUGGESTIONS (EMPTY CART) =====

      const [popularProducts] = await pool.query(`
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
          b.id as brand_id,
          b.nom as brand_nom,
          c.id as categorie_id,
          c.nom as categorie_nom
        FROM products p
        LEFT JOIN brands b ON p.brand_id = b.id
        LEFT JOIN categories c ON p.categorie_id = c.id
        WHERE p.ecom_published = 1
          AND COALESCE(p.is_deleted, 0) = 0
          AND COALESCE(p.est_service, 0) = 0
          AND COALESCE(p.non_stockable, 0) = 0
          AND ${inStockWhereExpr}
        ORDER BY 
          CASE WHEN p.pourcentage_promo > 0 THEN 1 ELSE 2 END,
          p.pourcentage_promo DESC,
          p.created_at DESC
        LIMIT ?
      `, [limit]);

      suggestions = await Promise.all(popularProducts.map(async (p) => {
        const originalPrice = Number(p.prix_vente);
        const promoPercentage = Number(p.pourcentage_promo || 0);
        const promoPrice = promoPercentage > 0
          ? originalPrice * (1 - promoPercentage / 100)
          : null;

        const [galleryImages] = await pool.query(`
          SELECT id, image_url, position
          FROM product_images
          WHERE product_id = ?
          ORDER BY position ASC
          LIMIT 1
        `, [p.id]);

        return {
          id: p.id,
          designation: p.designation,
          designation_ar: p.designation_ar,
          designation_en: p.designation_en,
          designation_zh: p.designation_zh,
          prix_vente: originalPrice,
          prix_promo: promoPrice,
          pourcentage_promo: promoPercentage,
          remise_client: Number(p.remise_client || 0),
          remise_artisan: Number(p.remise_artisan || 0),
          remise_promoteur: Number(p.remise_promoteur || 0),
          has_promo: promoPercentage > 0,
          image_url: p.image_url,
          gallery: galleryImages.map(img => ({
            id: img.id,
            image_url: img.image_url,
            position: img.position
          })),
          in_stock: toSafeNumber(p.stock_qty) > 0,
          purchase_limit: PURCHASE_LIMIT,
          has_variants: !!p.has_variants,
          brand: p.brand_id ? {
            id: p.brand_id,
            nom: p.brand_nom
          } : null,
          categorie: p.categorie_id ? {
            id: p.categorie_id,
            nom: p.categorie_nom
          } : null,
          suggestion_reason: promoPercentage > 0 ? 'on_promotion' : 'popular'
        };
      }));
    }

    res.json({
      suggestions,
      suggestion_type: cartItems.length > 0 ? 'personalized' : 'popular',
      based_on_cart_items: cartItems.length,
      total_suggestions: suggestions.length
    });
  } catch (err) {
    next(err);
  }
});

// ==================== VALIDATE CART ====================
// POST /api/ecommerce/cart/validate - Validate cart before checkout
router.post('/validate', async (req, res, next) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: 'Authentification requise' });
    }

    const backoffice = isBackofficeRequest(req);

    const snapshotEnabled = await hasProductSnapshotTable(pool);

    // Get all cart items with stock info
    const [cartItems] = await pool.query(`
      SELECT 
        ci.id,
        ci.product_id,
        ci.variant_id,
        ci.quantity,
        p.designation,
        p.ecom_published,
        p.is_deleted,
        p.est_service,
        p.non_stockable,
        p.stock_partage_ecom_qty,
        p.has_variants,
        p.is_obligatoire_variant,
        pv.stock_quantity as variant_stock,
        pv.variant_name
      FROM cart_items ci
      INNER JOIN products p ON ci.product_id = p.id
      LEFT JOIN product_variants pv ON ci.variant_id = pv.id
      WHERE ci.user_id = ?
        AND COALESCE(p.est_service, 0) = 0
        AND COALESCE(p.non_stockable, 0) = 0
    `, [userId]);

    if (cartItems.length === 0) {
      return res.status(400).json({ 
        valid: false,
        message: 'Panier vide'
      });
    }

    const issues = [];

    for (const item of cartItems) {
      const requiresVariant = Number(item.has_variants || 0) === 1 && Number(item.is_obligatoire_variant || 0) === 1;
      if (requiresVariant && !item.variant_id) {
        issues.push({
          cart_item_id: item.id,
          product_id: item.product_id,
          issue: 'variant_required',
          message: `${item.designation}: variante obligatoire`
        });
        continue;
      }

      if (item.variant_id && item.variant_name == null) {
        issues.push({
          cart_item_id: item.id,
          product_id: item.product_id,
          variant_id: item.variant_id,
          issue: 'variant_invalid',
          message: `${item.designation}: variante invalide`
        });
        continue;
      }

      // Check if product is still published
      if (!item.ecom_published || item.is_deleted || item.est_service || item.non_stockable) {
        issues.push({
          cart_item_id: item.id,
          product_id: item.product_id,
          issue: 'product_unavailable',
          message: `${item.designation} n'est plus disponible`
        });
        continue;
      }

      // Check stock availability
      let availableStock = item.variant_id
        ? toSafeNumber(item.variant_stock)
        : toSafeNumber(item.stock_partage_ecom_qty);

      if (snapshotEnabled) {
        if (item.variant_id) {
          const [stockRows] = await pool.query(
            `SELECT COALESCE(SUM(quantite), 0) as qty
             FROM product_snapshot
             WHERE variant_id = ?
               AND COALESCE(en_validation, 0) <> 0`,
            [item.variant_id]
          );
          availableStock = toSafeNumber(stockRows?.[0]?.qty);
        } else {
          const [stockRows] = await pool.query(
            `SELECT COALESCE(SUM(quantite), 0) as qty
             FROM product_snapshot
             WHERE product_id = ? AND variant_id IS NULL
               AND COALESCE(en_validation, 0) <> 0`,
            [item.product_id]
          );
          availableStock = toSafeNumber(stockRows?.[0]?.qty);
        }
      }

      // Global feature: never fail validation due to stock.
    }

    // Backoffice/staff can proceed even if stock is insufficient.
    const blockingIssues = backoffice
      ? issues.filter((i) => i.issue !== 'out_of_stock' && i.issue !== 'insufficient_stock')
      : issues;
    const isValid = blockingIssues.length === 0;

    res.json({
      valid: isValid,
      total_items: cartItems.length,
      issues: issues,
      message: isValid
        ? 'Panier valide'
        : `${blockingIssues.length} problème(s) détecté(s)`
    });
  } catch (err) {
    next(err);
  }
});

export default router;
