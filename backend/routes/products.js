import { commercialPrices, ensureCommercialPriceSchema, validateCommercialVariantPrices } from '../utils/commercialPrices.js';
import { normalizeSalePublicationChoices, assertPublicationTargets, applySalePublicationChoices } from '../utils/salePricePublication.js';
import { calculateSalePrice3 } from '../../shared/salePrice3.js';
import { normalizePurchaseCost } from '../../shared/productCost.js';
import { unitCostFactor } from '../../shared/unitCostFactor.js';
import { productPriceRefusal } from '../utils/priceFloor.js';
import { resolveVariantPrices } from '../../shared/variantPrices.js';
import { stockSnapshotEligibilitySql, stockSnapshotPriceEligibilitySql } from '../utils/stockSnapshotEligibility.js';
import { ensureSalePrice3Schema } from '../db/ensureSalePrice3Schema.js';
import { applyBaseUnitConversion } from '../utils/productBaseUnit.js';
import { adjustStockToTarget, ensureStockAdjustmentLog, StockAdjustmentError } from '../utils/stockAdjustment.js';
import { stockNameValidationSql, hasNameCorrectionsTable, loadStockNameValidation } from '../utils/stockNameValidation.js';
import { ensureProductCategoriesSchema, parseCategoryIds, validateProductCategories, loadProductCategories, saveProductCategories } from '../utils/productCategories.js';
import { Router } from 'express';
import { createCategoryProductOrderRouter } from './categoryProductOrder.js';
import pool from '../db/pool.js';
import {
  PURCHASE_HISTORY_PRICE_COLUMN,
  PURCHASE_HISTORY_PRICE_FIELDS,
  canEditPurchaseHistoryPrices,
  ensurePurchaseHistoryPricePermissionSchema,
} from '../utils/purchaseHistoryPricePermissions.js';
import { initializeOnce } from '../utils/initializeOnce.js';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import OpenAI from 'openai';
import { fileURLToPath } from 'url';
import * as XLSX from 'xlsx';
import { createStockPdfStream } from '../utils/stockPdf.js';
import { canViewInternalPrices } from '../utils/internalPricePermissions.js';
import { loadArchivedProductsAccess, requireArchivedProductsAccess } from '../utils/archivedProductPermissions.js';
import { assertUploadedFileKind } from '../utils/uploadValidation.js';
import {
  PRODUCT_IMAGE_TARGETS,
  isMissingImageFilterEnabled,
  parseProductImageTarget,
} from '../utils/productImageTarget.js';
import {
  rankHistoricalPrices,
  resolveCurrentSalePrice,
  salePriceEntityKey,
  salePricesMatch,
} from '../utils/salePriceCorrections.js';
import { loadLastValidatedPurchasePrices, resolvePurchasePrice } from '../utils/salePricePurchasePrice.js';
import { revalidateEcommerceProduct } from '../utils/ecommerceProductRevalidation.js';
import {
  canAccessSalePriceCorrections,
  canValidateSalePriceCorrections,
  requireSalePriceCorrectionAccess,
  requireSalePriceCorrectionValidator,
} from '../utils/salePriceCorrectionPermissions.js';
import { WEB_PRICE_CONTEXT_SIZES, WEB_PRICE_MODELS, canReuseWebPriceResearch, parseWebResearchUsage, summarizeWebPrices, summarizeWebResearchUsage } from '../utils/webSalePriceResearch.js';
import { ensureSalePriceWebResearchSchema } from '../db/ensureSalePriceWebResearchSchema.js';
import { optimizeUploadedFiles } from '../utils/optimizeImage.js';

const router = Router();

const parseFormList = (value) => {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
};

// Sale units against the cost of the product they contain.
const unitPriceEntries = (units, cost, purchaseRaised = false, existingUnits = []) => units.map((unit) => {
  const before = existingUnits.find((row) => Number(row.id) === Number(unit?.id)) || null;
  const factor = unitCostFactor(unit);
  return { name: `unité « ${unit?.unit_name || ''} »`, next: { prix_vente: unit?.prix_vente, prix_vente_2: unit?.prix_vente_2 },
    cost: cost * factor, before, costRaised: purchaseRaised || (before != null && factor > unitCostFactor(before)) };
});
router.use('/category-order', createCategoryProductOrderRouter(pool, (productId, categoryId) => revalidateEcommerceProduct(productId, { categoryId })));

function revalidateProductIds(productIds) {
  for (const productId of new Set(productIds.map(Number).filter(id => Number.isInteger(id) && id > 0))) {
    void revalidateEcommerceProduct(productId);
  }
}

// Every successful mutation of one existing product expires only that product's
// public Next.js cache. The database update remains successful if the frontend
// is temporarily unreachable; its five-minute TTL is the fallback.
router.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const match = req.path.match(/^\/(\d+)(?:\/|$)/);
  if (!match) return next();
  const productId = Number(match[1]);
  res.once('finish', () => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      void revalidateEcommerceProduct(productId);
    }
  });
  next();
});
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const productUploadsDir = path.resolve(__dirname, '..', 'uploads', 'products');

async function deleteProductUploadIfUnreferenced(imageUrl) {
  const normalizedUrl = String(imageUrl || '').replace(/\\/g, '/');
  const prefix = '/uploads/products/';
  if (!normalizedUrl.startsWith(prefix)) return;

  const relativePath = normalizedUrl.slice(prefix.length);
  const absolutePath = path.resolve(productUploadsDir, ...relativePath.split('/'));
  if (absolutePath !== productUploadsDir && !absolutePath.startsWith(`${productUploadsDir}${path.sep}`)) return;

  try {
    const [[references]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM products WHERE image_url = ?) +
         (SELECT COUNT(*) FROM product_variants WHERE image_url = ?) +
         (SELECT COUNT(*) FROM product_images WHERE image_url = ?) +
         (SELECT COUNT(*) FROM variant_images WHERE image_url = ?) AS total`,
      [normalizedUrl, normalizedUrl, normalizedUrl, normalizedUrl]
    );
    if (Number(references?.total || 0) > 0) return;

    // Photo Studio may reference the same physical file after attaching it.
    try {
      const [[studioReferences]] = await pool.query(
        'SELECT COUNT(*) AS total FROM product_photo_images WHERE image_url = ?',
        [normalizedUrl]
      );
      if (Number(studioReferences?.total || 0) > 0) return;
    } catch (error) {
      const code = String(error?.code || '');
      if (code !== 'ER_NO_SUCH_TABLE') throw error;
    }

    if (fs.existsSync(absolutePath)) fs.unlinkSync(absolutePath);
  } catch (error) {
    // Database state is authoritative; a cleanup failure must not undo a valid deletion.
    console.warn('[Products] Impossible de nettoyer le fichier image:', normalizedUrl, error?.message || error);
  }
}

// Configure Multer for product images
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    console.log('Multer destination called for file:', file.originalname);
    // Save to backend/uploads/products
    const dir = path.join(__dirname, '..', 'uploads', 'products');
    console.log('Target directory:', dir);
    if (!fs.existsSync(dir)) {
      console.log('Creating directory...');
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({
  storage,
  fileFilter: (_req, file, cb) => {
    const extension = path.extname(file.originalname).toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype) || !['.jpg', '.jpeg', '.png', '.webp'].includes(extension)) {
      return cb(new Error('Seules les images JPG, PNG et WebP sont autorisées'));
    }
    cb(null, true);
  },
  limits: { fileSize: 10 * 1024 * 1024, files: 11, fields: 80 },
});

async function validateProductUploadFiles(files) {
  const list = Array.isArray(files) ? files : Object.values(files || {}).flat();
  await Promise.all(list.map((file) => assertUploadedFileKind(file, ['jpeg', 'png', 'webp'])));
  // Valid photos are compressed in place (same name and format): lighter pages, same URLs.
  await optimizeUploadedFiles(list);
}

function normalizeSearchText(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeOptionalReference2(value) {
  const normalized = String(value ?? '').trim().slice(0, 255);
  return normalized || null;
}

function normalizeVariantColorName(variant) {
  if (String(variant?.variant_type || '').trim() !== 'Couleur') return null;
  const normalized = String(variant?.color_name ?? '').trim().slice(0, 100);
  return normalized || null;
}

function accentFoldSql(expression) {
  const replacements = [
    ['à', 'a'], ['á', 'a'], ['â', 'a'], ['ã', 'a'], ['ä', 'a'], ['å', 'a'],
    ['ç', 'c'],
    ['è', 'e'], ['é', 'e'], ['ê', 'e'], ['ë', 'e'],
    ['ì', 'i'], ['í', 'i'], ['î', 'i'], ['ï', 'i'],
    ['ñ', 'n'],
    ['ò', 'o'], ['ó', 'o'], ['ô', 'o'], ['õ', 'o'], ['ö', 'o'],
    ['ù', 'u'], ['ú', 'u'], ['û', 'u'], ['ü', 'u'],
    ['ý', 'y'], ['ÿ', 'y'],
    ['æ', 'ae'], ['œ', 'oe'],
  ];

  return replacements.reduce(
    (sql, [from, to]) => `REPLACE(${sql}, '${from}', '${to}')`,
    `LOWER(${expression})`
  );
}

// Optional schema support (product_snapshot)
let cachedHasProductSnapshotTable = null;
async function hasProductSnapshotTable() {
  if (cachedHasProductSnapshotTable !== null) return cachedHasProductSnapshotTable;
  try {
    const [rows] = await pool.query(
      `SELECT TABLE_NAME
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_snapshot'`
    );
    cachedHasProductSnapshotTable = rows?.length > 0;
  } catch {
    cachedHasProductSnapshotTable = false;
  }
  return cachedHasProductSnapshotTable;
}

// Optional column support (product_snapshot.en_validation)
let cachedHasProductSnapshotEnValidationColumn = null;
async function hasProductSnapshotEnValidationColumn() {
  if (cachedHasProductSnapshotEnValidationColumn !== null) return cachedHasProductSnapshotEnValidationColumn;
  try {
    await pool.query('SELECT en_validation FROM product_snapshot LIMIT 1');
    cachedHasProductSnapshotEnValidationColumn = true;
  } catch (e) {
    const msg = String(e?.sqlMessage || e?.message || '').toLowerCase();
    if (msg.includes('unknown column') || msg.includes("doesn't exist") || msg.includes('does not exist')) {
      cachedHasProductSnapshotEnValidationColumn = false;
    } else {
      cachedHasProductSnapshotEnValidationColumn = false;
    }
  }
  return cachedHasProductSnapshotEnValidationColumn;
}

const snapshotCostKey = (productId, variantId) => `${productId}:${variantId || ''}`;

// Shared weights: latest count at its saved average, then subsequent purchases.
async function loadAverageSnapshotCoutRevient(productIds) {
  const ids = [...new Set((productIds || []).map(Number).filter(Number.isFinite))];
  const averages = new Map();
  if (ids.length === 0) return averages;

  const [rows] = await pool.query(
    `SELECT
       ps.product_id,
       ps.variant_id,
       SUM(COALESCE(ci.cout_revient, 0) * ci.quantite) / NULLIF(SUM(ci.quantite), 0) AS cout_revient_moyen
     FROM product_snapshot ps
     JOIN inventory_cost_quantities ci ON ci.product_snapshot_id = ps.id
     WHERE ${stockSnapshotEligibilitySql('ps')} AND ps.product_id IN (?)
       AND ci.quantite IS NOT NULL
       AND ci.quantite <> 0
       AND ps.cout_revient IS NOT NULL
     GROUP BY ps.product_id, ps.variant_id`,
    [ids]
  );

  for (const row of rows) {
    if (row.cout_revient_moyen === null || row.cout_revient_moyen === undefined) continue;
    averages.set(
      snapshotCostKey(row.product_id, row.variant_id),
      Number(row.cout_revient_moyen)
    );
  }
  return averages;
}

// Ensure soft-delete and image_url columns exist
const ensureProductsColumns = initializeOnce(async () => {
  await ensureCommercialPriceSchema();
  const [verifiedColumns] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'is_verified'`
  );
  if (!verifiedColumns.length) {
    await pool.query('ALTER TABLE products ADD COLUMN is_verified TINYINT(1) NOT NULL DEFAULT 0');
  }
  // Produit caché du stock d'un compte commercial (case cochée par le PDG).
  const [hiddenColumns] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'cache_commercial'`
  );
  if (!hiddenColumns.length) {
    try { await pool.query('ALTER TABLE products ADD COLUMN cache_commercial TINYINT(1) NOT NULL DEFAULT 0'); }
    catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
  }

  // Ensure product_units has prix_vente column (nullable override; when NULL => auto compute from factor)
  try {
    const [tbl] = await pool.query(
      `SELECT TABLE_NAME FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_units'`
    );
    if (tbl?.length) {
      const [col] = await pool.query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_units' AND COLUMN_NAME = 'prix_vente'`
      );
      if (!col.length) {
        await pool.query(`ALTER TABLE product_units ADD COLUMN prix_vente DECIMAL(10,2) DEFAULT NULL AFTER conversion_factor`);
      }

      const [pv2Cols] = await pool.query(
        "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_units' AND COLUMN_NAME = 'prix_vente_2'"
      );
      if (!pv2Cols.length) {
        try { await pool.query('ALTER TABLE product_units ADD COLUMN prix_vente_2 DECIMAL(10,2) DEFAULT NULL AFTER prix_vente'); }
        catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
      }

      // Ensure facteur_isNormal column (1 => default/auto price, 0 => manual override)
      const [colFlag] = await pool.query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_units' AND COLUMN_NAME = 'facteur_isNormal'`
      );
      if (!colFlag.length) {
        await pool.query(
          `ALTER TABLE product_units ADD COLUMN facteur_isNormal TINYINT(1) NOT NULL DEFAULT 1 AFTER prix_vente`
        );
        // Best-effort backfill: if a unit has an explicit price, it's not normal/auto
        try {
          await pool.query(`UPDATE product_units SET facteur_isNormal = 0 WHERE prix_vente IS NOT NULL`);
        } catch { }
      }
    }
  } catch (e) {
    console.log('ensureProductsColumns: product_units.prix_vente check skipped', e?.message || e);
  }

  // Check is_deleted
  const [colsDeleted] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'is_deleted'`
  );
  if (!colsDeleted.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN is_deleted TINYINT(1) NOT NULL DEFAULT 0 AFTER est_service`);
  }

  // Check designation multilingual
  const [colsDesAr] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'designation_ar'`
  );
  if (!colsDesAr.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN designation_ar VARCHAR(255) DEFAULT NULL`);
  }
  const [colsDesEn] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'designation_en'`
  );
  if (!colsDesEn.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN designation_en VARCHAR(255) DEFAULT NULL`);
  }
  const [colsDesZh] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'designation_zh'`
  );
  if (!colsDesZh.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN designation_zh VARCHAR(255) DEFAULT NULL`);
  }

  // Ensure product_variants multilingual name columns exist (read by the GET queries below).
  try {
    const [variantsTbl] = await pool.query(
      `SELECT TABLE_NAME FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants'`
    );
    if (variantsTbl?.length) {
      for (const col of ['variant_name_ar', 'variant_name_en', 'variant_name_zh']) {
        const [rows] = await pool.query(
          `SELECT COLUMN_NAME FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = ?`,
          [col]
        );
        if (!rows?.length) {
          await pool.query(`ALTER TABLE product_variants ADD COLUMN ${col} VARCHAR(255) DEFAULT NULL`);
        }
      }
    }
  } catch (e) {
    console.log('ensureProductsColumns: product_variants multilingual check skipped', e?.message || e);
  }

  // Check old_designation (ancienne désignation — kept when a product is renamed, searchable)
  const [colsOldDes] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'old_designation'`
  );
  if (!colsOldDes.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN old_designation VARCHAR(255) DEFAULT NULL`);
  }

  // Check reference_2 (optional secondary product reference)
  const [colsReference2] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'reference_2'`
  );
  if (!colsReference2.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN reference_2 VARCHAR(255) DEFAULT NULL`);
  }

  // Check description multilingual
  const [colsDescAr] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'description_ar'`
  );
  if (!colsDescAr.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN description_ar TEXT DEFAULT NULL`);
  }
  const [colsDescEn] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'description_en'`
  );
  if (!colsDescEn.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN description_en TEXT DEFAULT NULL`);
  }
  const [colsDescZh] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'description_zh'`
  );
  if (!colsDescZh.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN description_zh TEXT DEFAULT NULL`);
  }

  // Check kg
  const [colsKg] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'kg'`
  );
  if (!colsKg.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN kg DECIMAL(10,3) DEFAULT NULL`);
  }

  // Check pricing fields
  const [colsCout] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'cout_revient'`
  );
  if (!colsCout.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN cout_revient DECIMAL(10,2) DEFAULT 0`);
  }
  const [colsCoutPct] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'cout_revient_pourcentage'`
  );
  if (!colsCoutPct.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN cout_revient_pourcentage DECIMAL(5,2) DEFAULT 0`);
  }
  const [colsGros] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'prix_gros'`
  );
  if (!colsGros.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN prix_gros DECIMAL(10,2) DEFAULT 0`);
  }
  const [colsGrosPct] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'prix_gros_pourcentage'`
  );
  if (!colsGrosPct.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN prix_gros_pourcentage DECIMAL(5,2) DEFAULT 0`);
  }
  const [colsVentePct] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'prix_vente_pourcentage'`
  );
  if (!colsVentePct.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN prix_vente_pourcentage DECIMAL(5,2) DEFAULT 0`);
  }
  const [colsVente2] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'prix_vente_2'`
  );
  if (!colsVente2.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN prix_vente_2 DECIMAL(18,6) NOT NULL DEFAULT 0 AFTER prix_vente`);
  }

  // Check remises in products
  const [colsRemiseClientProd] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'remise_client'`
  );
  if (!colsRemiseClientProd.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN remise_client DECIMAL(5,2) NOT NULL DEFAULT 0`);
  }
  const [colsRemiseArtisanProd] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'remise_artisan'`
  );
  if (!colsRemiseArtisanProd.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN remise_artisan DECIMAL(5,2) NOT NULL DEFAULT 0`);
  }
  const [colsRemisePromoteurProd] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'remise_promoteur'`
  );
  if (!colsRemisePromoteurProd.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN remise_promoteur DECIMAL(5,2) NOT NULL DEFAULT 0`);
  }

  // Check est_service
  const [colsService] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'est_service'`
  );
  if (!colsService.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN est_service TINYINT(1) DEFAULT 0`);
  }

  const [colsRappelNonCalcule] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'rappel_non_calcule'`
  );
  if (!colsRappelNonCalcule.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN rappel_non_calcule TINYINT(1) NOT NULL DEFAULT 0 AFTER est_service`);
  }

  const [colsNonStockable] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'non_stockable'`
  );
  if (!colsNonStockable.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN non_stockable TINYINT(1) NOT NULL DEFAULT 0 AFTER est_service`);
  }

  // Check created_by
  const [colsCreatedBy] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'created_by'`
  );
  if (!colsCreatedBy.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN created_by INT DEFAULT NULL`);
  }

  // Check updated_by
  const [colsUpdatedBy] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'updated_by'`
  );
  if (!colsUpdatedBy.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN updated_by INT DEFAULT NULL`);
  }

  // Check image_url
  const [colsImage] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'image_url'`
  );
  if (!colsImage.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN image_url VARCHAR(255) DEFAULT NULL`);
  }

  // Check fiche_technique
  const [colsFiche] = await pool.query(
    `SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'fiche_technique'`
  );
  if (!colsFiche.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN fiche_technique LONGTEXT DEFAULT NULL`);
  } else if (String(colsFiche[0].DATA_TYPE).toLowerCase() !== 'longtext') {
    await pool.query(`ALTER TABLE products MODIFY COLUMN fiche_technique LONGTEXT DEFAULT NULL`);
  }

  // Check fiche_technique multilingual columns
  const [colsFicheAr] = await pool.query(
    `SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'fiche_technique_ar'`
  );
  if (!colsFicheAr.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN fiche_technique_ar LONGTEXT DEFAULT NULL`);
  } else if (String(colsFicheAr[0].DATA_TYPE).toLowerCase() !== 'longtext') {
    await pool.query(`ALTER TABLE products MODIFY COLUMN fiche_technique_ar LONGTEXT DEFAULT NULL`);
  }
  const [colsFicheEn] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'fiche_technique_en'`
  );
  if (!colsFicheEn.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN fiche_technique_en TEXT DEFAULT NULL`);
  }
  const [colsFicheZh] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'fiche_technique_zh'`
  );
  if (!colsFicheZh.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN fiche_technique_zh TEXT DEFAULT NULL`);
  }

  // Check description
  const [colsDesc] = await pool.query(
    `SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'description'`
  );
  if (!colsDesc.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN description LONGTEXT DEFAULT NULL`);
  } else if (String(colsDesc[0].DATA_TYPE).toLowerCase() !== 'longtext') {
    await pool.query(`ALTER TABLE products MODIFY COLUMN description LONGTEXT DEFAULT NULL`);
  }

  // Check pourcentage_promo
  const [colsPromo] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'pourcentage_promo'`
  );
  if (!colsPromo.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN pourcentage_promo DECIMAL(5,2) DEFAULT 0`);
  }

  // Check ecom_published
  const [colsEcomPublished] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'ecom_published'`
  );
  if (!colsEcomPublished.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN ecom_published TINYINT(1) NOT NULL DEFAULT 0`);
  }

  // Check stock_partage_ecom
  const [colsStockPartage] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'stock_partage_ecom'`
  );
  if (!colsStockPartage.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN stock_partage_ecom TINYINT(1) NOT NULL DEFAULT 0`);
  }

  // Check stock_partage_ecom_qty
  const [colsStockPartageQty] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'stock_partage_ecom_qty'`
  );
  if (!colsStockPartageQty.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN stock_partage_ecom_qty INT NOT NULL DEFAULT 0`);
  }

  // Check has_variants
  const [colsHasVariants] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'has_variants'`
  );
  if (!colsHasVariants.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN has_variants TINYINT(1) DEFAULT 0`);
  }

  // Check is_obligatoire_variant
  const [colsObligVar] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'is_obligatoire_variant'`
  );
  if (!colsObligVar.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN is_obligatoire_variant TINYINT(1) NOT NULL DEFAULT 0`);
  }

  // Check base_unit
  const [colsBaseUnit] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'base_unit'`
  );
  if (!colsBaseUnit.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN base_unit VARCHAR(50) DEFAULT 'u'`);
  }

  // Check categorie_base enum
  const [colsCategorieBase] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'categorie_base'`
  );
  if (!colsCategorieBase.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN categorie_base ENUM('Professionel','Maison') DEFAULT 'Maison'`);
  }

  // Check variant_type in product_variants
  const [colsVariantType] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'variant_type'`
  );
  if (!colsVariantType.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN variant_type VARCHAR(50) DEFAULT 'Autre'`);
  }

  // Check optional canonical color name in product_variants
  const [colsVariantColorName] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'color_name'`
  );
  if (!colsVariantColorName.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN color_name VARCHAR(100) NULL`);
  }

  // Check image_url in product_variants
  const [colsVariantImage] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS 
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'image_url'`
  );
  if (!colsVariantImage.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN image_url VARCHAR(255) NULL`);
  }

  // Check soft-delete flag in product_variants
  const [colsVariantDeleted] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'is_deleted'`
  );
  if (!colsVariantDeleted.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN is_deleted TINYINT(1) NOT NULL DEFAULT 0`);
  }

  // Check pricing fields in product_variants
  const [colsVarCout] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS 
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'cout_revient'`
  );
  if (!colsVarCout.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN cout_revient DECIMAL(10,2) DEFAULT 0`);
  }
  const [colsVarCoutPct] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS 
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'cout_revient_pourcentage'`
  );
  if (!colsVarCoutPct.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN cout_revient_pourcentage DECIMAL(5,2) DEFAULT 0`);
  }
  const [colsVarGros] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS 
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'prix_gros'`
  );
  if (!colsVarGros.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN prix_gros DECIMAL(10,2) DEFAULT 0`);
  }
  const [colsVarGrosPct] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS 
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'prix_gros_pourcentage'`
  );
  if (!colsVarGrosPct.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN prix_gros_pourcentage DECIMAL(5,2) DEFAULT 0`);
  }
  const [colsVarVentePct] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS 
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'prix_vente_pourcentage'`
  );
  if (!colsVarVentePct.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN prix_vente_pourcentage DECIMAL(5,2) DEFAULT 0`);
  }
  const [colsVarVente2] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS 
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'prix_vente_2'`
  );
  if (!colsVarVente2.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN prix_vente_2 DECIMAL(18,6) NOT NULL DEFAULT 0 AFTER prix_vente`);
  }

  if (await hasProductSnapshotTable()) {
    const [colsSnapshotVente2] = await pool.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_snapshot' AND COLUMN_NAME = 'prix_vente_2'`
    );
    if (!colsSnapshotVente2.length) {
      await pool.query(`ALTER TABLE product_snapshot ADD COLUMN prix_vente_2 DECIMAL(18,6) NOT NULL DEFAULT 0 AFTER prix_vente`);
      await pool.query(`
        UPDATE product_snapshot ps
        JOIN products p ON p.id = ps.product_id
        LEFT JOIN product_variants pv ON pv.id = ps.variant_id
        SET ps.prix_vente_2 = COALESCE(pv.prix_vente_2, p.prix_vente_2, 0)
      `);
    }
  }

  await ensureSalePrice3Schema(pool);

  // Check remises in product_variants
  const [colsRemiseClientVar] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS 
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'remise_client'`
  );
  if (!colsRemiseClientVar.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN remise_client DECIMAL(5,2) NOT NULL DEFAULT 0`);
  }
  const [colsRemiseArtisanVar] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS 
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'remise_artisan'`
  );
  if (!colsRemiseArtisanVar.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN remise_artisan DECIMAL(5,2) NOT NULL DEFAULT 0`);
  }
  const [colsRemisePromoteurVar] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'remise_promoteur'`
  );
  if (!colsRemisePromoteurVar.length) {
    await pool.query(`ALTER TABLE product_variants ADD COLUMN remise_promoteur DECIMAL(5,2) NOT NULL DEFAULT 0`);
  }

  // Create variant_images table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS variant_images (
      id INT AUTO_INCREMENT PRIMARY KEY,
      variant_id INT NOT NULL,
      image_url VARCHAR(255) NOT NULL,
      position INT DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_variant_images_variant FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  // Ensure brands table exists for FK
  await pool.query(`
    CREATE TABLE IF NOT EXISTS brands (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nom VARCHAR(255) NOT NULL,
      description TEXT,
      image_url VARCHAR(255),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  // Check brand_id
  const [colsBrand] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'brand_id'`
  );
  if (!colsBrand.length) {
    await pool.query(`ALTER TABLE products ADD COLUMN brand_id INT DEFAULT NULL`);
    await pool.query(`ALTER TABLE products ADD CONSTRAINT fk_products_brand FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE SET NULL`);
  }

  await ensureProductCategoriesSchema(pool);

  // Ensure product_images table exists
  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_images (
      id INT AUTO_INCREMENT PRIMARY KEY,
      product_id INT NOT NULL,
      image_url VARCHAR(255) NOT NULL,
      position INT DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    )
  `);

  // Ensure categorie_id is INT (Single Category)
  const [colCatId] = await pool.query(
    `SELECT DATA_TYPE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'categorie_id'`
  );
  if (colCatId.length && (colCatId[0].DATA_TYPE === 'text' || colCatId[0].DATA_TYPE === 'varchar' || colCatId[0].DATA_TYPE === 'json')) {
    console.log('Converting categorie_id from TEXT/JSON to INT...');
    // Try to extract first ID if it's a JSON array string
    // This is a best-effort migration
    try {
      const [rows] = await pool.query(`SELECT id, categorie_id FROM products WHERE categorie_id LIKE '[%'`);
      for (const row of rows) {
        try {
          const parsed = JSON.parse(row.categorie_id);
          if (Array.isArray(parsed) && parsed.length > 0) {
            await pool.query(`UPDATE products SET categorie_id = ? WHERE id = ?`, [parsed[0], row.id]);
          } else {
            await pool.query(`UPDATE products SET categorie_id = NULL WHERE id = ?`, [row.id]);
          }
        } catch (e) {
          await pool.query(`UPDATE products SET categorie_id = NULL WHERE id = ?`, [row.id]);
        }
      }
    } catch (e) { console.error('Migration of categorie_id failed', e); }

    await pool.query(`ALTER TABLE products MODIFY COLUMN categorie_id INT DEFAULT NULL`);
    // Add FK
    try {
      await pool.query(`ALTER TABLE products ADD CONSTRAINT fk_products_category FOREIGN KEY (categorie_id) REFERENCES categories(id) ON DELETE SET NULL`);
    } catch (e) { console.log('FK creation failed', e); }
  }
});

// Core product search/filter/paginate logic. Shared by the GET /search endpoint
// and the GET /stock-pdf export so both return identical (snapshot-aware) data.
async function runProductSearch(query) {
    await ensureProductsColumns();

    const page = Math.max(parseInt(query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(query.limit) || 50, 1), 500);
    const offset = (page - 1) * limit;
    const useSnapshot = await hasProductSnapshotTable();

    const { category_id, brand_id, missing_lang, type } = query;
    const sortBy = String(query.sortBy || 'id').trim();
    const sortDir = String(query.sortDir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const unvalidatedNamesOnly = isMissingImageFilterEnabled(query.unvalidated_name);
    const correctionsTableExists = unvalidatedNamesOnly && await hasNameCorrectionsTable(pool);
    const conditions = ['COALESCE(p.is_deleted, 0) = 0'];
    const params = [];
    if (query.__hide_commercial) conditions.push('COALESCE(p.cache_commercial, 0) = 0');

    const publication = String(query.ecom_published ?? '').trim().toLowerCase();
    if (publication === '1' || publication === 'true') {
      conditions.push('COALESCE(p.ecom_published, 0) = ?');
      params.push(1);
    } else if (publication === '0' || publication === 'false') {
      conditions.push('COALESCE(p.ecom_published, 0) = ?');
      params.push(0);
    }

    const normalizedSearchValues = [query.q, query.q2]
      .map((rawSearchValue) => (
        normalizeSearchText(String(rawSearchValue ?? '').trim().slice(0, 100))
      ))
      .filter(Boolean);
    const searchClauses = [];
    for (const normalizedSearchValue of normalizedSearchValues) {
      const terms = normalizedSearchValue.split(/\s+/).filter(Boolean);
      if (terms.length === 0) continue;

      const termConditions = terms.map(() => `(
          ${accentFoldSql("CONCAT_WS(' ', p.id, p.reference_2, p.designation, p.old_designation, p.designation_ar, p.designation_en, p.designation_zh)")} LIKE ?
          OR EXISTS (
            SELECT 1 FROM product_variants pv_search
            WHERE pv_search.product_id = p.id
              AND COALESCE(pv_search.is_deleted, 0) = 0
              AND ${accentFoldSql("CONCAT_WS(' ', pv_search.variant_name, pv_search.reference)")} LIKE ?
          )
        )`);

      searchClauses.push(`(${termConditions.join(' AND ')})`);
      for (const term of terms) {
        const wildcardTerm = `%${term}%`;
        params.push(wildcardTerm, wildcardTerm);
      }
    }
    if (searchClauses.length > 0) {
      conditions.push(`(${searchClauses.join(' OR ')})`);
    }

    const rawPrice = String(query.price ?? '').trim().replace(',', '.');
    if (rawPrice && /^\d+(?:\.\d{1,2})?$/.test(rawPrice)) {
      const price = Number(rawPrice);
      conditions.push(`(
        p.prix_vente = ? OR p.prix_vente_2 = ?
        OR EXISTS (
          SELECT 1 FROM product_variants pv_price
          WHERE pv_price.product_id = p.id
            AND COALESCE(pv_price.is_deleted, 0) = 0
            AND (pv_price.prix_vente = ? OR pv_price.prix_vente_2 = ?)
        )
        ${useSnapshot ? `OR EXISTS (
          SELECT 1 FROM product_snapshot ps_price
          WHERE ${stockSnapshotPriceEligibilitySql('ps_price')} AND ps_price.product_id = p.id
            AND (ps_price.prix_vente = ? OR ps_price.prix_vente_2 = ?)
        )` : ''}
      )`);
      params.push(price, price, price, price);
      if (useSnapshot) params.push(price, price);
    } else if (rawPrice) {
      conditions.push('1 = 0');
    }

    if (category_id) {
      const rootCategoryId = Number(category_id);
      if (Number.isFinite(rootCategoryId)) {
        const [categoryRows] = await pool.query('SELECT id, parent_id FROM categories');
        const childrenByParent = new Map();
        for (const category of categoryRows) {
          const parentId = category.parent_id == null ? null : Number(category.parent_id);
          if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, []);
          childrenByParent.get(parentId).push(Number(category.id));
        }

        const categoryIds = [];
        const collectCategoryIds = (id) => {
          categoryIds.push(id);
          const children = childrenByParent.get(id) || [];
          for (const childId of children) collectCategoryIds(childId);
        };
        collectCategoryIds(rootCategoryId);

        conditions.push('(p.categorie_id IN (?) OR EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = p.id AND pc.category_id IN (?)))');
        params.push(categoryIds, categoryIds);
      }
    }

    if (brand_id) {
      conditions.push('p.brand_id = ?');
      params.push(brand_id);
    }

    if (correctionsTableExists) conditions.push(stockNameValidationSql({ missingImage: isMissingImageFilterEnabled(query.missing_image) }));

    if (isMissingImageFilterEnabled(query.missing_category)) {
      conditions.push('p.categorie_id IS NULL AND NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = p.id)');
    }

    if (isMissingImageFilterEnabled(query.missing_brand)) {
      conditions.push('p.brand_id IS NULL');
    }

    if (missing_lang) {
      if (missing_lang === 'ar') conditions.push("(p.designation_ar IS NULL OR p.designation_ar = '')");
      else if (missing_lang === 'en') conditions.push("(p.designation_en IS NULL OR p.designation_en = '')");
      else if (missing_lang === 'zh') conditions.push("(p.designation_zh IS NULL OR p.designation_zh = '')");
      else if (missing_lang === 'desc') conditions.push("(p.description IS NULL OR p.description = '')");
      else if (missing_lang === 'fiche') conditions.push("(p.fiche_technique IS NULL OR p.fiche_technique = '')");
    }

    if (type === 'service') {
      conditions.push('COALESCE(p.est_service, 0) = 1');
    } else if (type === 'non_stockable') {
      conditions.push('COALESCE(p.est_service, 0) = 0 AND COALESCE(p.non_stockable, 0) = 1');
    } else if (type === 'stockable') {
      conditions.push('COALESCE(p.est_service, 0) = 0 AND COALESCE(p.non_stockable, 0) = 0');
    }

    if (isMissingImageFilterEnabled(query.missing_image)) {
      conditions.push(`(
        NULLIF(TRIM(p.image_url), '') IS NULL
        OR EXISTS (
          SELECT 1
          FROM product_variants pv_missing_image
          WHERE pv_missing_image.product_id = p.id
            AND COALESCE(pv_missing_image.is_deleted, 0) = 0
            AND NULLIF(TRIM(pv_missing_image.image_url), '') IS NULL
        )
      )`);
    }

    const orderParams = [];
    let orderBySql = 'ORDER BY p.id DESC';
    const stockQuantityOrderSql = useSnapshot
      ? `
        CASE
          WHEN COALESCE(p.has_variants, 0) = 1 AND COALESCE(p.is_obligatoire_variant, 0) = 1 THEN COALESCE((
            SELECT SUM(COALESCE((
              SELECT SUM(psv_order.quantite)
                FROM product_snapshot psv_order
               WHERE ${stockSnapshotEligibilitySql('psv_order')} AND psv_order.variant_id = pv_order_qty.id
            ), pv_order_qty.stock_quantity, 0))
              FROM product_variants pv_order_qty
             WHERE pv_order_qty.product_id = p.id
               AND COALESCE(pv_order_qty.is_deleted, 0) = 0
          ), 0)
          ELSE COALESCE((
            SELECT SUM(ps_order.quantite)
              FROM product_snapshot ps_order
             WHERE ${stockSnapshotEligibilitySql('ps_order')} AND ps_order.product_id = p.id
          ), p.quantite, 0)
        END
      `
      : 'COALESCE(p.quantite, 0)';

    // Same quantity as the Stock column: sum of eligible lots, else the catalogue.
    // A variant row below zero also counts, as the Stock page lists variants as rows.
    if (isMissingImageFilterEnabled(query.negative_stock)) {
      const variantNegativeSql = useSnapshot
        ? `COALESCE((SELECT SUM(psv_neg.quantite) FROM product_snapshot psv_neg
             WHERE ${stockSnapshotEligibilitySql('psv_neg')} AND psv_neg.variant_id = pv_neg.id), pv_neg.stock_quantity, 0)`
        : 'COALESCE(pv_neg.stock_quantity, 0)';
      conditions.push(`(${stockQuantityOrderSql} < 0 OR EXISTS (
        SELECT 1 FROM product_variants pv_neg
         WHERE pv_neg.product_id = p.id AND COALESCE(pv_neg.is_deleted, 0) = 0
           AND ${variantNegativeSql} < 0
      ))`);
    }
    const whereSql = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';

    if (sortBy === 'quantite') {
      orderBySql = `ORDER BY ${stockQuantityOrderSql} ${sortDir}, p.id DESC`;
    }

    const rankingSearchValue = normalizedSearchValues[0] || '';
    if (rankingSearchValue && sortBy !== 'quantite') {
      const qPrefix = `${rankingSearchValue}%`;
      const qWild = `%${rankingSearchValue}%`;
      const qNum = Number(rankingSearchValue);
      const hasNumericQ = Number.isFinite(qNum);
      const exactIdSql = hasNumericQ ? 'WHEN p.id = ? THEN 0' : '';
      if (hasNumericQ) orderParams.push(qNum);

      orderBySql = `
        ORDER BY
          CASE
            ${exactIdSql}
            WHEN ${accentFoldSql('p.designation')} = ?
              OR ${accentFoldSql('p.reference_2')} = ? THEN 1
            WHEN ${accentFoldSql('p.designation')} LIKE ?
              OR ${accentFoldSql('p.reference_2')} LIKE ?
              OR EXISTS (
                SELECT 1 FROM product_variants pv_order
                WHERE pv_order.product_id = p.id
                  AND COALESCE(pv_order.is_deleted, 0) = 0
                  AND (
                    ${accentFoldSql('pv_order.variant_name')} LIKE ?
                    OR ${accentFoldSql('pv_order.reference')} LIKE ?
                  )
              ) THEN 2
            WHEN ${accentFoldSql('p.designation')} LIKE ?
              OR ${accentFoldSql('p.reference_2')} LIKE ?
              OR CAST(p.id AS CHAR) LIKE ?
              OR EXISTS (
                SELECT 1 FROM product_variants pv_order
                WHERE pv_order.product_id = p.id
                  AND COALESCE(pv_order.is_deleted, 0) = 0
                  AND (
                    ${accentFoldSql('pv_order.variant_name')} LIKE ?
                    OR ${accentFoldSql('pv_order.reference')} LIKE ?
                  )
              ) THEN 3
            ELSE 4
          END,
          p.id DESC
      `;
      orderParams.push(
        rankingSearchValue,
        rankingSearchValue,
        qPrefix,
        qPrefix,
        qPrefix,
        qPrefix,
        qWild,
        qWild,
        qWild,
        qWild,
        qWild
      );
    }

    const [countRows] = await pool.query(`SELECT COUNT(*) as total FROM products p ${whereSql}`, params);
    const total = countRows[0]?.total || 0;

    const querySql = useSnapshot ? `
      SELECT p.*, b.id as b_id, b.nom as b_nom, b.image_url as b_image_url,
      (SELECT CASE WHEN COUNT(*) > 0 THEN SUM(ps.quantite) ELSE NULL END
         FROM product_snapshot ps
        WHERE ${stockSnapshotEligibilitySql('ps')} AND ps.product_id = p.id) as snapshot_quantite_total,
      (SELECT ps2.prix_achat
         FROM product_snapshot ps2
        WHERE ${stockSnapshotPriceEligibilitySql('ps2')} AND ps2.product_id = p.id
          AND ps2.quantite > 0
          AND COALESCE(ps2.prix_achat, 0) > 0
        ORDER BY ps2.created_at ASC, ps2.id ASC
        LIMIT 1) as snapshot_prix_achat_old,
       (SELECT ps2.prix_vente
          FROM product_snapshot ps2
         WHERE ${stockSnapshotPriceEligibilitySql('ps2')} AND ps2.product_id = p.id
           AND COALESCE(ps2.prix_vente, 0) > 0
         ORDER BY (ps2.quantite > 0) DESC, ps2.created_at ASC, ps2.id ASC
         LIMIT 1) as snapshot_prix_vente_old,
       (SELECT ps2.prix_vente_2
          FROM product_snapshot ps2
         WHERE ${stockSnapshotPriceEligibilitySql('ps2')} AND ps2.product_id = p.id
           AND COALESCE(ps2.prix_vente_2, 0) > 0
         ORDER BY (ps2.quantite > 0) DESC, ps2.created_at ASC, ps2.id ASC
         LIMIT 1) as snapshot_prix_vente_2_old,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pi.id,
        'image_url', pi.image_url,
        'position', pi.position
      )) FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.position ASC) as gallery,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pv.id,
        'variant_name', pv.variant_name,
        'variant_name_ar', pv.variant_name_ar,
        'variant_name_en', pv.variant_name_en,
        'variant_name_zh', pv.variant_name_zh,
        'color_name', pv.color_name,
        'variant_type', pv.variant_type,
        'reference', pv.reference,
        'prix_achat', pv.prix_achat,
        'cout_revient', pv.cout_revient,
        'cout_revient_pourcentage', pv.cout_revient_pourcentage,
        'prix_gros', pv.prix_gros,
        'prix_commercial', pv.prix_commercial,
        'prix_commercial_2', pv.prix_commercial_2,
        'prix_gros_pourcentage', pv.prix_gros_pourcentage,
        'prix_vente_pourcentage', pv.prix_vente_pourcentage,
        'prix_vente', pv.prix_vente,
        'prix_vente_2', pv.prix_vente_2,
        'prix_vente_3', pv.prix_vente_3,
        'image_url', pv.image_url,
        'remise_client', pv.remise_client,
        'remise_artisan', pv.remise_artisan,
        'remise_promoteur', pv.remise_promoteur,
        'stock_quantity', pv.stock_quantity,
        'snapshot_quantite_total', (SELECT CASE WHEN COUNT(*) > 0 THEN SUM(psv.quantite) ELSE NULL END
           FROM product_snapshot psv
          WHERE ${stockSnapshotEligibilitySql('psv')} AND psv.product_id = pv.product_id AND psv.variant_id = pv.id),
        'snapshot_prix_achat_old', (SELECT ps3.prix_achat
           FROM product_snapshot ps3
          WHERE ${stockSnapshotPriceEligibilitySql('ps3')} AND ps3.product_id = pv.product_id AND ps3.variant_id = pv.id
            AND ps3.quantite > 0
            AND COALESCE(ps3.prix_achat, 0) > 0
          ORDER BY ps3.created_at ASC, ps3.id ASC
          LIMIT 1),
         'snapshot_prix_vente_old', (SELECT ps3.prix_vente
            FROM product_snapshot ps3
           WHERE ${stockSnapshotPriceEligibilitySql('ps3')} AND ps3.product_id = pv.product_id AND ps3.variant_id = pv.id
             AND COALESCE(ps3.prix_vente, 0) > 0
           ORDER BY (ps3.quantite > 0) DESC, ps3.created_at ASC, ps3.id ASC
           LIMIT 1),
         'snapshot_prix_vente_2_old', (SELECT ps3.prix_vente_2
            FROM product_snapshot ps3
           WHERE ${stockSnapshotPriceEligibilitySql('ps3')} AND ps3.product_id = pv.product_id AND ps3.variant_id = pv.id
             AND COALESCE(ps3.prix_vente_2, 0) > 0
           ORDER BY (ps3.quantite > 0) DESC, ps3.created_at ASC, ps3.id ASC
           LIMIT 1)
      )) FROM product_variants pv WHERE pv.product_id = p.id AND COALESCE(pv.is_deleted, 0) = 0) as variants,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pu.id,
        'unit_name', pu.unit_name,
        'conversion_factor', pu.conversion_factor,
        'prix_vente', pu.prix_vente,
        'prix_vente_2', pu.prix_vente_2,
        'facteur_isNormal', pu.facteur_isNormal,
        'is_default', pu.is_default
      )) FROM product_units pu WHERE pu.product_id = p.id) as units,
      c.nom as categorie_nom
      FROM products p
      LEFT JOIN brands b ON p.brand_id = b.id
      LEFT JOIN categories c ON p.categorie_id = c.id
      ${whereSql}
      ${orderBySql}
      LIMIT ? OFFSET ?
    ` : `
      SELECT p.*, b.id as b_id, b.nom as b_nom, b.image_url as b_image_url,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pi.id,
        'image_url', pi.image_url,
        'position', pi.position
      )) FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.position ASC) as gallery,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pv.id,
        'variant_name', pv.variant_name,
        'variant_name_ar', pv.variant_name_ar,
        'variant_name_en', pv.variant_name_en,
        'variant_name_zh', pv.variant_name_zh,
        'color_name', pv.color_name,
        'variant_type', pv.variant_type,
        'reference', pv.reference,
        'prix_achat', pv.prix_achat,
        'cout_revient', pv.cout_revient,
        'cout_revient_pourcentage', pv.cout_revient_pourcentage,
        'prix_gros', pv.prix_gros,
        'prix_commercial', pv.prix_commercial,
        'prix_commercial_2', pv.prix_commercial_2,
        'prix_gros_pourcentage', pv.prix_gros_pourcentage,
        'prix_vente_pourcentage', pv.prix_vente_pourcentage,
        'prix_vente', pv.prix_vente,
        'prix_vente_2', pv.prix_vente_2,
        'prix_vente_3', pv.prix_vente_3,
        'image_url', pv.image_url,
        'remise_client', pv.remise_client,
        'remise_artisan', pv.remise_artisan,
        'remise_promoteur', pv.remise_promoteur,
        'stock_quantity', pv.stock_quantity
      )) FROM product_variants pv WHERE pv.product_id = p.id AND COALESCE(pv.is_deleted, 0) = 0) as variants,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pu.id,
        'unit_name', pu.unit_name,
        'conversion_factor', pu.conversion_factor,
        'prix_vente', pu.prix_vente,
        'prix_vente_2', pu.prix_vente_2,
        'facteur_isNormal', pu.facteur_isNormal,
        'is_default', pu.is_default
      )) FROM product_units pu WHERE pu.product_id = p.id) as units,
      c.nom as categorie_nom
      FROM products p
      LEFT JOIN brands b ON p.brand_id = b.id
      LEFT JOIN categories c ON p.categorie_id = c.id
      ${whereSql}
      ${orderBySql}
      LIMIT ? OFFSET ?
    `;

    const [rows] = await pool.query(querySql, [...params, ...orderParams, limit, offset]);

    const categoriesByProduct = await loadProductCategories(pool, rows.map(r => r.id));
    const products = rows.map((r) => {
      const gallery = typeof r.gallery === 'string' ? JSON.parse(r.gallery) : (r.gallery || []);
      const variants = typeof r.variants === 'string' ? JSON.parse(r.variants) : (r.variants || []);
      const variantsWithSnapshot = Array.isArray(variants) ? variants.map((v) => ({
        ...v,
        prix_vente_2: Number(v?.prix_vente_2 ?? 0),
        prix_vente_3: calculateSalePrice3(Number(v?.prix_vente_2 ?? 0)),
        snapshot_quantite_total: v?.snapshot_quantite_total !== null && v?.snapshot_quantite_total !== undefined ? Number(v.snapshot_quantite_total) : null,
         snapshot_prix_achat_old: v?.snapshot_prix_achat_old !== null && v?.snapshot_prix_achat_old !== undefined ? Number(v.snapshot_prix_achat_old) : null,
         snapshot_prix_vente_old: v?.snapshot_prix_vente_old !== null && v?.snapshot_prix_vente_old !== undefined ? Number(v.snapshot_prix_vente_old) : null,
         snapshot_prix_vente_2_old: v?.snapshot_prix_vente_2_old !== null && v?.snapshot_prix_vente_2_old !== undefined ? Number(v.snapshot_prix_vente_2_old) : null,
      })) : [];

      return {
        id: r.id,
        reference: String(r.id),
        reference_2: r.reference_2 ?? null,
        designation: r.designation,
        old_designation: r.old_designation ?? null,
        designation_ar: r.designation_ar,
        designation_en: r.designation_en,
        designation_zh: r.designation_zh,
        categorie_id: r.categorie_id || 0,
        categorie: r.categorie_id ? { id: r.categorie_id, nom: r.categorie_nom } : undefined,
        categories: categoriesByProduct.get(r.id) || [],
        category_ids: (categoriesByProduct.get(r.id) || []).map(c => c.id),
        brand: r.b_id ? { id: r.b_id, nom: r.b_nom, image_url: r.b_image_url } : undefined,
        quantite: Number(r.quantite),
        snapshot_quantite_total: useSnapshot && r.snapshot_quantite_total !== null && r.snapshot_quantite_total !== undefined ? Number(r.snapshot_quantite_total) : null,
        kg: r.kg !== null && r.kg !== undefined ? Number(r.kg) : null,
        prix_achat: Number(r.prix_achat),
        snapshot_prix_achat_old: useSnapshot && r.snapshot_prix_achat_old !== null && r.snapshot_prix_achat_old !== undefined ? Number(r.snapshot_prix_achat_old) : null,
        cout_revient_pourcentage: Number(r.cout_revient_pourcentage),
        cout_revient: Number(r.cout_revient),
        prix_gros_pourcentage: Number(r.prix_gros_pourcentage),
        prix_gros: Number(r.prix_gros),
        ...commercialPrices({}, r, { role: 'PDG' }),
        prix_vente_pourcentage: Number(r.prix_vente_pourcentage),
        prix_vente: Number(r.prix_vente),
         prix_vente_2: Number(r.prix_vente_2 ?? 0),
         prix_vente_3: calculateSalePrice3(Number(r.prix_vente_2 ?? 0)),
         snapshot_prix_vente_old: useSnapshot && r.snapshot_prix_vente_old !== null && r.snapshot_prix_vente_old !== undefined ? Number(r.snapshot_prix_vente_old) : null,
         snapshot_prix_vente_2_old: useSnapshot && r.snapshot_prix_vente_2_old !== null && r.snapshot_prix_vente_2_old !== undefined ? Number(r.snapshot_prix_vente_2_old) : null,
        est_service: !!r.est_service,
        rappel_non_calcule: !!r.rappel_non_calcule,
        non_stockable: !!r.non_stockable,
        image_url: r.image_url,
        remise_client: Number(r.remise_client ?? 0),
        remise_artisan: Number(r.remise_artisan ?? 0),
        remise_promoteur: Number(r.remise_promoteur ?? 0),
        gallery,
        fiche_technique: r.fiche_technique,
        fiche_technique_ar: r.fiche_technique_ar,
        fiche_technique_en: r.fiche_technique_en,
        fiche_technique_zh: r.fiche_technique_zh,
        description: r.description,
        description_ar: r.description_ar || null,
        description_en: r.description_en || null,
        description_zh: r.description_zh || null,
        pourcentage_promo: Number(r.pourcentage_promo ?? 0),
        ecom_published: !!r.ecom_published,
        stock_partage_ecom: !!r.stock_partage_ecom,
        stock_partage_ecom_qty: Number(r.stock_partage_ecom_qty ?? 0),
        created_by: r.created_by,
        updated_by: r.updated_by,
        created_at: r.created_at,
        updated_at: r.updated_at,
        has_variants: !!r.has_variants,
        isObligatoireVariant: !!r.is_obligatoire_variant,
        base_unit: r.base_unit,
        categorie_base: r.categorie_base,
        variants: variantsWithSnapshot,
        units: typeof r.units === 'string' ? JSON.parse(r.units) : (r.units || []),
      };
    });

    if (useSnapshot) {
      const productIds = products.map((product) => product.id);
      if (productIds.length > 0) {
        const averageCostByProductVariant = await loadAverageSnapshotCoutRevient(productIds);
        const [allSnaps] = await pool.query(
          `SELECT ps.id, ps.product_id, ps.variant_id,
                  ps.prix_achat, ps.prix_vente, ps.prix_vente_2, ps.cout_revient, ps.prix_gros,
                  ps.quantite, ps.bon_commande_id, ps.created_at
           FROM product_snapshot ps
           WHERE ${stockSnapshotPriceEligibilitySql('ps')} AND ps.product_id IN (?)
           ORDER BY ps.created_at DESC, ps.id DESC`,
          [productIds]
        );

        const snapGrouped = {};
        for (const snap of allSnaps) {
          const key = `${snap.product_id}:${snap.variant_id || 0}`;
          if (!snapGrouped[key]) snapGrouped[key] = [];
          snapGrouped[key].push({
            id: Number(snap.id),
            prix_achat: snap.prix_achat !== null && snap.prix_achat !== undefined ? Number(snap.prix_achat) : null,
             prix_vente: snap.prix_vente !== null && snap.prix_vente !== undefined ? Number(snap.prix_vente) : null,
             prix_vente_2: snap.prix_vente_2 !== null && snap.prix_vente_2 !== undefined ? Number(snap.prix_vente_2) : null,
             prix_vente_3: calculateSalePrice3(snap.prix_vente_2 !== null && snap.prix_vente_2 !== undefined ? Number(snap.prix_vente_2) : null),
            cout_revient: snap.cout_revient !== null && snap.cout_revient !== undefined ? Number(snap.cout_revient) : null,
            prix_gros: snap.prix_gros !== null && snap.prix_gros !== undefined ? Number(snap.prix_gros) : null,
            quantite: Number(snap.quantite ?? 0),
            bon_commande_id: snap.bon_commande_id ?? null,
            created_at: snap.created_at,
          });
        }

        const computeSnapshotDisplay = (snaps) => {
          if (!snaps || snaps.length === 0) {
            return { mode: 'product', data: null, rows: null, latest: null };
          }
          const positiveSnaps = snaps.filter((snap) => snap.quantite > 0);
          if (positiveSnaps.length === 0) {
            return { mode: 'last_snapshot', data: snaps[0], rows: null, latest: snaps[0] };
          }
          if (positiveSnaps.length === 1) {
            return { mode: 'single_positive', data: positiveSnaps[0], rows: null, latest: snaps[0] };
          }
           const firstPrixAchat = positiveSnaps[0].prix_achat;
           const firstPrixVente = positiveSnaps[0].prix_vente;
           const firstPrixVente2 = positiveSnaps[0].prix_vente_2;
           const allSame = positiveSnaps.every((snap) => (
             snap.prix_achat === firstPrixAchat
             && snap.prix_vente === firstPrixVente
             && snap.prix_vente_2 === firstPrixVente2
           ));
          if (allSame) {
            return { mode: 'uniform_positive', data: positiveSnaps[0], rows: null, latest: snaps[0] };
          }
          return { mode: 'multi_different', data: null, rows: positiveSnaps, latest: snaps[0] };
        };

        for (const product of products) {
          const productAverageKey = snapshotCostKey(product.id, null);
          product.cout_revient_moyen_snapshot = averageCostByProductVariant.has(productAverageKey)
            ? Number(averageCostByProductVariant.get(productAverageKey))
            : null;
          product.snapshot_display = computeSnapshotDisplay(snapGrouped[`${product.id}:0`]);
          if (Array.isArray(product.variants)) {
            for (const variant of product.variants) {
              const variantAverageKey = snapshotCostKey(product.id, variant.id);
              variant.cout_revient_moyen_snapshot = averageCostByProductVariant.has(variantAverageKey)
                ? Number(averageCostByProductVariant.get(variantAverageKey))
                : null;
              variant.snapshot_display = computeSnapshotDisplay(snapGrouped[`${product.id}:${variant.id}`]);
            }
          }
        }
      }
    }

    if (unvalidatedNamesOnly) await loadStockNameValidation(pool, products, correctionsTableExists);

    return {
      data: products,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    };
}

async function fetchAllProductsForExport(query) {
  const baseQuery = { ...query };
  const PAGE_SIZE = 200;
  let page = 1;
  let allProducts = [];
  let totalPages = 1;

  do {
    const { data, meta } = await runProductSearch({ ...baseQuery, page, limit: PAGE_SIZE });
    allProducts = allProducts.concat(data || []);
    totalPages = meta?.totalPages || 1;
    page += 1;
  } while (page <= totalPages && page <= 200);

  return allProducts;
}

function stockExportValues(snapshotQuantity, originalQuantity) {
  const hasSnapshots = snapshotQuantity !== null && snapshotQuantity !== undefined;
  return {
    stock: hasSnapshots ? Number(snapshotQuantity || 0) : Number(originalQuantity || 0),
    hasSnapshots: hasSnapshots ? 'Oui' : 'Non',
  };
}

function stockExportPrice(value) {
  if (value === null || value === undefined || value === '') return '';
  const price = Number(value);
  return Number.isFinite(price) ? price : '';
}

let ensureSalePriceCorrectionColumnsPromise = null;
async function ensureSalePriceCorrectionColumns() {
  if (ensureSalePriceCorrectionColumnsPromise) return ensureSalePriceCorrectionColumnsPromise;

  ensureSalePriceCorrectionColumnsPromise = (async () => {
    const [productColumns] = await pool.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'products'
         AND COLUMN_NAME = 'sale_price_corrected_at'`
    );
    if (!productColumns.length) {
      await pool.query('ALTER TABLE products ADD COLUMN sale_price_corrected_at DATETIME NULL');
    }

    const [variantColumns] = await pool.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'product_variants'
         AND COLUMN_NAME = 'sale_price_corrected_at'`
    );
    if (!variantColumns.length) {
      await pool.query('ALTER TABLE product_variants ADD COLUMN sale_price_corrected_at DATETIME NULL');
    }

    if (await hasProductSnapshotTable()) {
      const [snapshotColumns] = await pool.query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'product_snapshot'
           AND COLUMN_NAME = 'sale_price_corrected_at'`
      );
      if (!snapshotColumns.length) {
        await pool.query('ALTER TABLE product_snapshot ADD COLUMN sale_price_corrected_at DATETIME NULL');
      }
    }

    // Corrections soumises par les rôles non validateurs, en attente du PDG / ManagerPlus autorisé.
    await pool.query(`CREATE TABLE IF NOT EXISTS sale_price_correction_requests (
      id INT AUTO_INCREMENT PRIMARY KEY,
      product_id INT NOT NULL,
      variant_id INT NULL,
      action VARCHAR(10) NOT NULL,
      apply_to_all_variants TINYINT(1) NOT NULL DEFAULT 0,
      prix_vente DECIMAL(15,4) NOT NULL,
      prix_vente_2 DECIMAL(15,4) NOT NULL,
      expected_prix_vente DECIMAL(15,4) NOT NULL,
      expected_prix_vente_2 DECIMAL(15,4) NOT NULL,
      statut VARCHAR(20) NOT NULL DEFAULT 'En attente',
      requested_by INT NULL,
      requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      decided_by INT NULL,
      decided_at DATETIME NULL,
      decision_message VARCHAR(500) NULL,
      INDEX idx_sprc_statut (statut),
      INDEX idx_sprc_entity (product_id, variant_id, statut)
    )`);
  })().catch((error) => {
    ensureSalePriceCorrectionColumnsPromise = null;
    throw error;
  });

  return ensureSalePriceCorrectionColumnsPromise;
}

export function appendStockDesignationRows(rows, product) {
  const productReference = String(product?.reference ?? product?.id ?? '').trim();
  const productStock = stockExportValues(product?.snapshot_quantite_total, product?.quantite);

  if (!product.name_validation_filter || !product.name_validation_correct) rows.push({
    'Designation': product?.designation ?? '',
    'Variante': '',
    'Categorie': product?.categorie?.nom ?? '',
    'Marque': product?.brand?.nom ?? '',
    'Reference': productReference,
    'Ref variant': '',
    'Image': product?.image_url ? 'Oui' : 'Non',
    'Stock': productStock.stock,
    'Prix vente': stockExportPrice(product?.prix_vente),
    'Prix vente 2': stockExportPrice(product?.prix_vente_2),
    'Prix vente 3': stockExportPrice(calculateSalePrice3(product?.prix_vente_2)),
    'Est dans un snapshot': productStock.hasSnapshots,
  });

  if (!Array.isArray(product?.variants)) return;

  for (const variant of product.variants) {
    if (product.name_validation_filter && variant.name_validation_correct) continue;
    const variantStock = stockExportValues(variant?.snapshot_quantite_total, variant?.stock_quantity);
    rows.push({
      'Designation': product?.designation ?? '',
      'Variante': variant?.variant_name ?? '',
      'Categorie': product?.categorie?.nom ?? '',
      'Marque': product?.brand?.nom ?? '',
      'Reference': productReference,
      'Ref variant': String(variant?.reference ?? '').trim(),
      'Image': variant?.image_url ? 'Oui' : 'Non',
      'Stock': variantStock.stock,
      'Prix vente': stockExportPrice(variant?.prix_vente),
      'Prix vente 2': stockExportPrice(variant?.prix_vente_2),
      'Prix vente 3': stockExportPrice(calculateSalePrice3(variant?.prix_vente_2)),
      'Est dans un snapshot': variantStock.hasSnapshots,
    });
  }
}

export function createStockExcelBuffer(products) {
  const wb = XLSX.utils.book_new();
  const headers = [
    'Designation',
    'Variante',
    'Categorie',
    'Marque',
    'Reference',
    'Ref variant',
    'Image',
    'Stock',
    'Prix vente',
    'Prix vente 2',
    'Prix vente 3',
    'Est dans un snapshot',
  ];
  const rows = [];

  for (const product of products) {
    appendStockDesignationRows(rows, product);
  }

  const ws = XLSX.utils.json_to_sheet(rows, { header: headers });
  ws['!cols'] = [
    { wch: 50 },
    { wch: 30 },
    { wch: 28 },
    { wch: 24 },
    { wch: 16 },
    { wch: 24 },
    { wch: 10 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 22 },
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Stock');

  return XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });
}

// Search / Filter / Paginate endpoint
// Tarifs commerciaux, calculés sur le prix d'achat (unité de base) :
// Prix base = prix d'achat + 8 % ; Prix gros commercial = prix base + 10 % du prix d'achat (= + 18 %).
const roundPrice = value => Math.round(value * 100) / 100;
export function commercialTariffs(prixAchat) {
  const pa = Number(prixAchat);
  if (!Number.isFinite(pa) || pa <= 0) return { tarif_base_commercial: null, tarif_gros_commercial: null };
  return { tarif_base_commercial: roundPrice(pa * 1.08), tarif_gros_commercial: roundPrice(pa * 1.18) };
}
function withCommercialTariffs(product) {
  if (!product || typeof product !== 'object') return product;
  const variants = Array.isArray(product.variants)
    ? product.variants.map(variant => ({ ...variant, ...commercialTariffs(variant?.prix_achat ?? product.prix_achat) }))
    : product.variants;
  return { ...product, ...commercialTariffs(product.prix_achat), ...(variants ? { variants } : {}) };
}

router.get('/search', async (req, res, next) => {
  try {
    // Un compte commercial ne voit pas les produits que le PDG lui a cachés.
    const result = await runProductSearch({ ...req.query, __hide_commercial: Boolean(req.user?.is_commercial_account) });
    if (Array.isArray(result?.data)) result.data = result.data.map(withCommercialTariffs);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/cache-commercial', async (req, res, next) => {
  try {
    if (req.user?.role !== 'PDG' || req.user?.type_compte != null) return res.status(403).json({ message: 'Réservé au PDG.' });
    await ensureProductsColumns();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0 || typeof req.body?.hidden !== 'boolean') return res.status(400).json({ message: 'Produit ou valeur invalide' });
    const [result] = await pool.query('UPDATE products SET cache_commercial = ? WHERE id = ? AND COALESCE(is_deleted, 0) = 0', [req.body.hidden ? 1 : 0, id]);
    if (!result.affectedRows) return res.status(404).json({ message: 'Produit introuvable' });
    res.json({ id, cache_commercial: req.body.hidden ? 1 : 0 });
  } catch (error) { next(error); }
});

router.patch('/:id/verification', async (req, res, next) => {
  try {
    await ensureProductsColumns();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0 || typeof req.body?.verified !== 'boolean') {
      return res.status(400).json({ message: 'Produit ou état de vérification invalide' });
    }
    const [result] = await pool.query(
      'UPDATE products SET is_verified = ?, updated_by = ?, updated_at = NOW() WHERE id = ? AND COALESCE(is_deleted, 0) = 0',
      [req.body.verified ? 1 : 0, req.user?.id ?? null, id]
    );
    if (!result.affectedRows) return res.status(404).json({ message: 'Produit introuvable' });
    res.json({ id, is_verified: req.body.verified });
  } catch (error) { next(error); }
});

// GET /products/stock-pdf — server-generated stock listing PDF (snapshot-aware,
// Arabic-capable). Exports ALL products matching the current filters (q,
// category_id, type), not just one page. Accepts the same query params as /search.
router.get('/stock-excel', async (req, res, next) => {
  try {
    const allProducts = await fetchAllProductsForExport(req.query);
    const type = String(req.query.type || 'stockable');
    const fileSuffix = type === 'service'
      ? 'services'
      : type === 'non_stockable'
        ? 'produits-non-stockables'
        : 'produits';
    const fileName = `stock-${fileSuffix}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    const buffer = createStockExcelBuffer(allProducts);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', buffer.length);
    res.end(buffer);
  } catch (err) {
    next(err);
  }
});

router.get('/stock-pdf', async (req, res, next) => {
  try {
    const allProducts = await fetchAllProductsForExport(req.query);

    const type = String(req.query.type || 'stockable');
    const tabLabel = type === 'service'
      ? 'Services'
      : type === 'non_stockable'
        ? 'Produits non stockables'
        : 'Produits';

    const filterParts = [];
    if (req.query.q) filterParts.push(`Recherche: ${req.query.q}`);
    if (req.query.price) filterParts.push(`Prix vente: ${req.query.price} DH`);
    if (req.query.category_label) filterParts.push(`Categorie: ${req.query.category_label}`);
    filterParts.push(`Elements: ${allProducts.length}`);

    const pdfStream = createStockPdfStream(allProducts, {
      tabLabel,
      filtersText: filterParts.join(' | '),
      showInternalPrices: canViewInternalPrices(req.user),
    });

    const fileSuffix = type === 'service'
      ? 'services'
      : type === 'non_stockable'
        ? 'produits-non-stockables'
        : 'produits';
    const fileName = `stock-${fileSuffix}-${new Date().toISOString().slice(0, 10)}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    pdfStream.on('error', (err) => next(err));
    pdfStream.pipe(res);
    pdfStream.end();
  } catch (err) {
    next(err);
  }
});

// Lightweight lookup for existing bon lines; their saved unit label can be stale.
router.get('/base-units', async (req, res, next) => {
  try {
    await ensureProductsColumns();
    const ids = [...new Set(String(req.query.ids || '').split(',').map(Number)
      .filter(id => Number.isInteger(id) && id > 0))].slice(0, 200);
    if (!ids.length) return res.json([]);
    const [rows] = await pool.query(
      'SELECT id, base_unit FROM products WHERE id IN (?)',
      [ids]
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// GET /products/with-snapshots — returns products with snapshot entries expanded
// Each snapshot becomes a separate selectable entry (including qty <= 0)
// Used by BonFormModal for Sortie/Comptant/Avoir to select snapshot-based stock
router.get('/with-snapshots', async (req, res, next) => {
  try {
    await ensureProductsColumns();
    await ensureSalePriceCorrectionColumns();
    const qRaw = String(req.query.q ?? '').trim();
    const q = qRaw.length > 100 ? qRaw.slice(0, 100) : qRaw;
    const qNormalized = normalizeSearchText(q);
    const qTerms = qNormalized.split(/\s+/).filter(Boolean);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 80, 1), 200);
    const limitSql = qTerms.length ? 'LIMIT ?' : '';
    const limitParams = qTerms.length ? [limit] : [];
    const buildProductSearchSql = (alias = 'p') => {
      if (qTerms.length === 0) return { sql: '', params: [] };
      const termSql = qTerms.map(() => {
        return `(
          ${accentFoldSql(`CONCAT_WS(' ', ${alias}.id, ${alias}.reference_2, ${alias}.designation, ${alias}.old_designation, ${alias}.designation_ar, ${alias}.designation_en, ${alias}.designation_zh)`)} LIKE ?
          OR EXISTS (
            SELECT 1 FROM product_variants pv_search
            WHERE pv_search.product_id = ${alias}.id
              AND COALESCE(pv_search.is_deleted, 0) = 0
              AND ${accentFoldSql("CONCAT_WS(' ', pv_search.variant_name, pv_search.reference)")} LIKE ?
          )
        )`;
      });
      const likeParams = [];
      for (const term of qTerms) {
        const termWild = `%${term}%`;
        likeParams.push(termWild, termWild);
      }
      return { sql: ` AND ${termSql.join(' AND ')}`, params: likeParams };
    };
    const productSearch = buildProductSearchSql('p');
    const useSnapshot = await hasProductSnapshotTable();
    if (!useSnapshot) {
      // Fallback: just return normal product list without snapshot expansion
      const [rows] = await pool.query(
        `SELECT p.id, p.reference_2, p.designation, p.old_designation, p.prix_achat, p.prix_vente, p.prix_vente_2, p.cout_revient,
                p.sale_price_corrected_at AS product_sale_price_corrected_at,
                p.cout_revient_pourcentage, p.prix_gros, p.prix_gros_pourcentage, p.prix_commercial, p.prix_commercial_2,
                p.prix_vente_pourcentage, p.quantite, p.est_service, p.rappel_non_calcule, p.non_stockable, p.image_url,
                p.kg, p.base_unit, p.has_variants, p.is_obligatoire_variant,
                p.remise_client, p.remise_artisan, p.remise_promoteur
         FROM products p WHERE COALESCE(p.is_deleted, 0) = 0${productSearch.sql} ORDER BY p.id DESC ${limitSql}`,
        [...productSearch.params, ...limitParams]
      );
      return res.json(rows.map(r => ({
        ...r,
        reference: String(r.id),
        reference_2: r.reference_2 ?? null,
        ...commercialPrices({}, r, { role: 'PDG' }),
        snapshot_id: null,
        snapshot_quantite: null,
        snapshot_prix_achat: null,
        snapshot_label: null,
        variants: [],
        units: [],
      })));
    }

    const hasEnValidation = await hasProductSnapshotEnValidationColumn();

    const activeSnapshotSql = hasEnValidation ? 'AND COALESCE(ps.en_validation, 0) <> 0' : '';

    // Get all active snapshots (including qty <= 0), joined with product info.
    // Draft/pending commande snapshots must not drive "dernier prix achat" in bon/avoir creation.
    const [snapRows] = await pool.query(`
      SELECT
        ps.id AS snapshot_id,
        ps.product_id,
        ps.variant_id,
        ${hasEnValidation ? 'ps.en_validation' : '1'} AS snapshot_en_validation,
        ps.prix_achat AS snapshot_prix_achat,
        ps.prix_vente AS snapshot_prix_vente,
        ps.prix_vente_2 AS snapshot_prix_vente_2,
        ps.sale_price_corrected_at AS snapshot_sale_price_corrected_at,
        ps.cout_revient AS snapshot_cout_revient,
        ps.cout_revient_pourcentage AS snapshot_cout_revient_pourcentage,
        ps.prix_gros AS snapshot_prix_gros,
        ps.prix_gros_pourcentage AS snapshot_prix_gros_pourcentage,
        ps.prix_vente_pourcentage AS snapshot_prix_vente_pourcentage,
        ps.quantite AS snapshot_quantite,
        (SELECT SUM(net.quantite) FROM product_snapshot net
          WHERE net.product_id = ps.product_id
            AND (ps.variant_id IS NULL OR net.variant_id = ps.variant_id)
            AND ${stockSnapshotEligibilitySql('net')}) AS snapshot_quantite_total,
        COALESCE(
          (SELECT SUM(ci.quantite)
           FROM commande_items ci
           WHERE ci.product_snapshot_id = ps.id),
          (SELECT SUM(ci2.quantite)
           FROM commande_items ci2
           WHERE ci2.bon_commande_id = ps.bon_commande_id
             AND ci2.product_id = ps.product_id
             AND ((ci2.variant_id IS NULL AND ps.variant_id IS NULL) OR ci2.variant_id = ps.variant_id))
        ) AS snapshot_commande_quantite,
        ps.bon_commande_id,
        bc.date_creation AS bon_commande_date_creation,
        ps.created_at AS snapshot_created_at,
        p.reference_2,
        p.designation,
        p.old_designation,
        p.image_url,
        p.est_service,
        p.rappel_non_calcule,
        p.non_stockable,
        p.kg,
        p.base_unit,
        p.has_variants,
        p.is_obligatoire_variant,
        p.remise_client,
        p.remise_artisan,
        p.remise_promoteur,
        COALESCE(pv.prix_commercial, p.prix_commercial) AS prix_commercial,
        COALESCE(pv.prix_commercial_2, p.prix_commercial_2) AS prix_commercial_2,
        p.prix_vente AS product_prix_vente,
        p.prix_vente_2 AS product_prix_vente_2,
        p.sale_price_corrected_at AS product_sale_price_corrected_at,
        p.prix_vente_pourcentage AS product_prix_vente_pourcentage,
        pv.variant_name,
        pv.prix_achat AS variant_prix_achat,
        pv.prix_vente AS variant_prix_vente,
        pv.prix_vente_2 AS variant_prix_vente_2,
        pv.prix_vente_pourcentage AS variant_prix_vente_pourcentage
      FROM product_snapshot ps
      JOIN products p ON p.id = ps.product_id
      LEFT JOIN product_variants pv ON pv.id = ps.variant_id
      LEFT JOIN bons_commande bc ON bc.id = ps.bon_commande_id
      WHERE COALESCE(p.is_deleted, 0) = 0
        AND ${stockSnapshotEligibilitySql('ps')}
        AND (ps.variant_id IS NULL OR (pv.product_id = ps.product_id AND COALESCE(pv.is_deleted, 0) = 0))
        ${activeSnapshotSql}
        ${productSearch.sql}
      ORDER BY p.id ASC, ps.created_at ASC, ps.id ASC
      ${limitSql}
    `, [...productSearch.params, ...limitParams]);

    // Also get all products (for items that don't have snapshots, or services)
    const [allProducts] = await pool.query(`
      SELECT (SELECT SUM(net.quantite) FROM product_snapshot net
              WHERE net.product_id = p.id AND ${stockSnapshotEligibilitySql('net')}) AS snapshot_quantite_total,
             p.id, p.reference_2, p.designation, p.old_designation, p.prix_achat, p.prix_vente, p.prix_vente_2, p.cout_revient,
             p.sale_price_corrected_at AS product_sale_price_corrected_at,
             p.cout_revient_pourcentage, p.prix_gros, p.prix_gros_pourcentage, p.prix_commercial, p.prix_commercial_2,
             p.prix_vente_pourcentage, p.quantite, p.est_service, p.rappel_non_calcule, p.non_stockable, p.image_url,
             p.kg, p.base_unit, p.has_variants, p.is_obligatoire_variant,
             p.remise_client, p.remise_artisan, p.remise_promoteur,
             (SELECT JSON_ARRAYAGG(JSON_OBJECT(
               'id', pv2.id, 'variant_name', pv2.variant_name, 'color_name', pv2.color_name,
               'prix_achat', pv2.prix_achat, 'cout_revient', pv2.cout_revient,
               'prix_commercial', pv2.prix_commercial, 'prix_commercial_2', pv2.prix_commercial_2,
               'prix_vente', pv2.prix_vente, 'prix_vente_2', pv2.prix_vente_2, 'prix_vente_3', pv2.prix_vente_3,
               'stock_quantity', pv2.stock_quantity
             )) FROM product_variants pv2 WHERE pv2.product_id = p.id AND COALESCE(pv2.is_deleted, 0) = 0) AS variants,
             (SELECT JSON_ARRAYAGG(JSON_OBJECT(
               'id', pu.id, 'unit_name', pu.unit_name,
               'conversion_factor', pu.conversion_factor,
               'prix_vente', pu.prix_vente,
        'prix_vente_2', pu.prix_vente_2,
               'facteur_isNormal', pu.facteur_isNormal,
               'is_default', pu.is_default
             )) FROM product_units pu WHERE pu.product_id = p.id) AS units
      FROM products p
      WHERE COALESCE(p.is_deleted, 0) = 0${productSearch.sql}
      ORDER BY p.id DESC
      ${limitSql}
    `, [...productSearch.params, ...limitParams]);

    // Build result: products that have snapshots get one entry per snapshot
    // Products without snapshots (e.g. services) get a single entry
    const productIdsWithSnapshots = new Set(snapRows.map(s => s.product_id));

    const result = [];
    const averageCostByProductVariant = await loadAverageSnapshotCoutRevient(
      snapRows.map((snap) => snap.product_id)
    );

    // FIFO priority counters per product+variant
    const fifoCounts = new Map(); // key "productId:variantId" -> counter

    // Add snapshot entries
    for (const snap of snapRows) {
      const bonLabel = snap.bon_commande_id ? `Bon #${snap.bon_commande_id}` : `Snap #${snap.snapshot_id}`;
      const variantLabel = snap.variant_name ? ` - ${snap.variant_name}` : '';
      const originalPrixVente = snap.snapshot_prix_vente !== null
        ? Number(snap.snapshot_prix_vente)
        : snap.variant_id
          ? Number(snap.variant_prix_vente ?? snap.product_prix_vente ?? 0)
          : Number(snap.product_prix_vente ?? 0);
      const originalPrixVente2 = snap.snapshot_prix_vente_2 !== null
        ? Number(snap.snapshot_prix_vente_2)
        : snap.variant_id
          ? Number(snap.variant_prix_vente_2 ?? snap.product_prix_vente_2 ?? 0)
          : Number(snap.product_prix_vente_2 ?? 0);
      const originalPrixVentePourcentage = snap.variant_id
        ? Number(snap.variant_prix_vente_pourcentage ?? snap.product_prix_vente_pourcentage ?? 0)
        : Number(snap.product_prix_vente_pourcentage ?? 0);

      // Compute FIFO priority: 1 = oldest (should be used first)
      const fifoKey = `${snap.product_id}:${snap.variant_id || 0}`;
      const fifoNum = (fifoCounts.get(fifoKey) || 0) + 1;
      fifoCounts.set(fifoKey, fifoNum);
      const averageCostKey = snapshotCostKey(snap.product_id, snap.variant_id);
      const averageCoutRevient = averageCostByProductVariant.has(averageCostKey)
        ? Number(averageCostByProductVariant.get(averageCostKey))
        : null;

      result.push({
        id: snap.product_id,
        reference: String(snap.product_id),
        reference_2: snap.reference_2 ?? null,
        designation: snap.designation,
        old_designation: snap.old_designation ?? null,
        variant_id: snap.variant_id || null,
        variant_name: snap.variant_name || null,
        snapshot_id: snap.snapshot_id,
        snapshot_en_validation: Number(snap.snapshot_en_validation ?? 1),
        snapshot_quantite: Number(snap.snapshot_quantite),
        snapshot_quantite_total: Number(snap.snapshot_quantite_total),
        snapshot_commande_quantite: Number(snap.snapshot_commande_quantite ?? 0) || 0,
        snapshot_prix_achat: snap.snapshot_prix_achat !== null ? Number(snap.snapshot_prix_achat) : null,
        snapshot_prix_vente: snap.snapshot_prix_vente !== null ? Number(snap.snapshot_prix_vente) : null,
        snapshot_prix_vente_2: snap.snapshot_prix_vente_2 !== null ? Number(snap.snapshot_prix_vente_2) : null,
        snapshot_sale_price_corrected_at: snap.snapshot_sale_price_corrected_at ?? null,
        product_sale_price_corrected_at: snap.product_sale_price_corrected_at ?? null,
        snapshot_cout_revient: snap.snapshot_cout_revient !== null ? Number(snap.snapshot_cout_revient) : null,
        snapshot_cout_revient_pourcentage: snap.snapshot_cout_revient_pourcentage !== null ? Number(snap.snapshot_cout_revient_pourcentage) : null,
        ...commercialPrices({}, snap, { role: 'PDG' }),
        snapshot_prix_gros: snap.snapshot_prix_gros !== null ? Number(snap.snapshot_prix_gros) : null,
        snapshot_prix_gros_pourcentage: snap.snapshot_prix_gros_pourcentage !== null ? Number(snap.snapshot_prix_gros_pourcentage) : null,
        snapshot_prix_vente_pourcentage: snap.snapshot_prix_vente_pourcentage !== null ? Number(snap.snapshot_prix_vente_pourcentage) : null,
        snapshot_label: `${bonLabel}${variantLabel} (Qté: ${Number(snap.snapshot_quantite)})`,
        fifo_priority: fifoNum,
        bon_commande_id: snap.bon_commande_id,
        bon_commande_date_creation: snap.bon_commande_date_creation ?? null,
        snapshot_created_at: snap.snapshot_created_at ?? null,
        prix_achat: snap.snapshot_prix_achat !== null ? Number(snap.snapshot_prix_achat) : Number(snap.variant_prix_achat || 0),
        prix_vente: originalPrixVente,
        prix_vente_2: originalPrixVente2,
        prix_vente_3: calculateSalePrice3(originalPrixVente2),
        cout_revient: snap.snapshot_cout_revient !== null ? Number(snap.snapshot_cout_revient) : 0,
        cout_revient_moyen_snapshot: averageCoutRevient,
        cout_revient_pourcentage: snap.snapshot_cout_revient_pourcentage !== null ? Number(snap.snapshot_cout_revient_pourcentage) : 0,
        prix_gros: snap.snapshot_prix_gros !== null ? Number(snap.snapshot_prix_gros) : 0,
        prix_gros_pourcentage: snap.snapshot_prix_gros_pourcentage !== null ? Number(snap.snapshot_prix_gros_pourcentage) : 0,
        prix_vente_pourcentage: originalPrixVentePourcentage,
        quantite: Number(snap.snapshot_quantite),
        est_service: !!snap.est_service,
        rappel_non_calcule: !!snap.rappel_non_calcule,
        non_stockable: !!snap.non_stockable,
        image_url: snap.image_url,
        kg: snap.kg !== null ? Number(snap.kg) : null,
        base_unit: snap.base_unit,
        has_variants: !!snap.has_variants,
        isObligatoireVariant: !!snap.is_obligatoire_variant,
        remise_client: Number(snap.remise_client ?? 0),
        remise_artisan: Number(snap.remise_artisan ?? 0),
        remise_promoteur: Number(snap.remise_promoteur ?? 0),
        variants: [],
        units: [],
      });
    }

    // Add products without snapshots (services, or products that were never purchased via bon de commande)
    for (const p of allProducts) {
      if (productIdsWithSnapshots.has(p.id)) continue; // Skip: already represented via snapshots
      const variants = typeof p.variants === 'string' ? JSON.parse(p.variants) : (p.variants || []);
      const units = typeof p.units === 'string' ? JSON.parse(p.units) : (p.units || []);
      result.push({
        id: p.id,
        reference: String(p.id),
        reference_2: p.reference_2 ?? null,
        designation: p.designation,
        old_designation: p.old_designation ?? null,
        variant_id: null,
        variant_name: null,
        snapshot_id: null,
        snapshot_quantite: null,
        snapshot_quantite_total: p.snapshot_quantite_total == null ? null : Number(p.snapshot_quantite_total),
        snapshot_prix_achat: null,
        snapshot_prix_vente: null,
        snapshot_prix_vente_2: null,
        snapshot_sale_price_corrected_at: null,
        product_sale_price_corrected_at: p.product_sale_price_corrected_at ?? null,
        snapshot_label: null,
        bon_commande_id: null,
        prix_achat: Number(p.prix_achat || 0),
        prix_vente: Number(p.prix_vente || 0),
        prix_vente_2: Number(p.prix_vente_2 || 0),
        prix_vente_3: calculateSalePrice3(Number(p.prix_vente_2 || 0)),
        cout_revient: Number(p.cout_revient || 0),
        cout_revient_pourcentage: Number(p.cout_revient_pourcentage || 0),
        prix_gros: Number(p.prix_gros || 0),
        ...commercialPrices({}, p, { role: 'PDG' }),
        prix_gros_pourcentage: Number(p.prix_gros_pourcentage || 0),
        prix_vente_pourcentage: Number(p.prix_vente_pourcentage || 0),
        quantite: Number(p.quantite),
        est_service: !!p.est_service,
        rappel_non_calcule: !!p.rappel_non_calcule,
        non_stockable: !!p.non_stockable,
        image_url: p.image_url,
        kg: p.kg !== null ? Number(p.kg) : null,
        base_unit: p.base_unit,
        has_variants: !!p.has_variants,
        isObligatoireVariant: !!p.is_obligatoire_variant,
        remise_client: Number(p.remise_client ?? 0),
        remise_artisan: Number(p.remise_artisan ?? 0),
        remise_promoteur: Number(p.remise_promoteur ?? 0),
        variants: Array.isArray(variants) ? variants : [],
        units: Array.isArray(units) ? units : [],
      });
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    await ensureProductsColumns();

    const useSnapshot = await hasProductSnapshotTable();
    const sql = useSnapshot ? `
      SELECT p.*, b.id as b_id, b.nom as b_nom, b.image_url as b_image_url,
      (SELECT CASE WHEN COUNT(*) > 0 THEN SUM(ps.quantite) ELSE NULL END
         FROM product_snapshot ps
        WHERE ${stockSnapshotEligibilitySql('ps')} AND ps.product_id = p.id) as snapshot_quantite_total,
      (SELECT ps2.prix_achat
         FROM product_snapshot ps2
        WHERE ${stockSnapshotPriceEligibilitySql('ps2')} AND ps2.product_id = p.id
          AND ps2.quantite > 0
          AND COALESCE(ps2.prix_achat, 0) > 0
        ORDER BY ps2.created_at ASC, ps2.id ASC
        LIMIT 1) as snapshot_prix_achat_old,
       (SELECT ps2.prix_vente
          FROM product_snapshot ps2
         WHERE ${stockSnapshotPriceEligibilitySql('ps2')} AND ps2.product_id = p.id
           AND COALESCE(ps2.prix_vente, 0) > 0
         ORDER BY (ps2.quantite > 0) DESC, ps2.created_at ASC, ps2.id ASC
         LIMIT 1) as snapshot_prix_vente_old,
       (SELECT ps2.prix_vente_2
          FROM product_snapshot ps2
         WHERE ${stockSnapshotPriceEligibilitySql('ps2')} AND ps2.product_id = p.id
           AND COALESCE(ps2.prix_vente_2, 0) > 0
         ORDER BY (ps2.quantite > 0) DESC, ps2.created_at ASC, ps2.id ASC
         LIMIT 1) as snapshot_prix_vente_2_old,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pi.id,
        'image_url', pi.image_url,
        'position', pi.position
      )) FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.position ASC) as gallery,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pv.id,
        'variant_name', pv.variant_name,
        'variant_name_ar', pv.variant_name_ar,
        'variant_name_en', pv.variant_name_en,
        'variant_name_zh', pv.variant_name_zh,
        'color_name', pv.color_name,
        'variant_type', pv.variant_type,
        'reference', pv.reference,
        'prix_achat', pv.prix_achat,
        'cout_revient', pv.cout_revient,
        'cout_revient_pourcentage', pv.cout_revient_pourcentage,
        'prix_gros', pv.prix_gros,
        'prix_commercial', pv.prix_commercial,
        'prix_commercial_2', pv.prix_commercial_2,
        'prix_gros_pourcentage', pv.prix_gros_pourcentage,
        'prix_vente_pourcentage', pv.prix_vente_pourcentage,
        'prix_vente', pv.prix_vente,
        'prix_vente_2', pv.prix_vente_2,
        'prix_vente_3', pv.prix_vente_3,
        'image_url', pv.image_url,
        'remise_client', pv.remise_client,
        'remise_artisan', pv.remise_artisan,
        'remise_promoteur', pv.remise_promoteur,
        'stock_quantity', pv.stock_quantity,
        'snapshot_quantite_total', (SELECT CASE WHEN COUNT(*) > 0 THEN SUM(psv.quantite) ELSE NULL END
           FROM product_snapshot psv
          WHERE ${stockSnapshotEligibilitySql('psv')} AND psv.product_id = pv.product_id AND psv.variant_id = pv.id),
        'snapshot_prix_achat_old', (SELECT ps3.prix_achat
           FROM product_snapshot ps3
          WHERE ${stockSnapshotPriceEligibilitySql('ps3')} AND ps3.product_id = pv.product_id AND ps3.variant_id = pv.id
            AND ps3.quantite > 0
            AND COALESCE(ps3.prix_achat, 0) > 0
          ORDER BY ps3.created_at ASC, ps3.id ASC
          LIMIT 1),
         'snapshot_prix_vente_old', (SELECT ps3.prix_vente
            FROM product_snapshot ps3
           WHERE ${stockSnapshotPriceEligibilitySql('ps3')} AND ps3.product_id = pv.product_id AND ps3.variant_id = pv.id
             AND COALESCE(ps3.prix_vente, 0) > 0
           ORDER BY (ps3.quantite > 0) DESC, ps3.created_at ASC, ps3.id ASC
           LIMIT 1),
         'snapshot_prix_vente_2_old', (SELECT ps3.prix_vente_2
            FROM product_snapshot ps3
           WHERE ${stockSnapshotPriceEligibilitySql('ps3')} AND ps3.product_id = pv.product_id AND ps3.variant_id = pv.id
             AND COALESCE(ps3.prix_vente_2, 0) > 0
           ORDER BY (ps3.quantite > 0) DESC, ps3.created_at ASC, ps3.id ASC
           LIMIT 1)
      )) FROM product_variants pv WHERE pv.product_id = p.id AND COALESCE(pv.is_deleted, 0) = 0) as variants,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pu.id,
        'unit_name', pu.unit_name,
        'conversion_factor', pu.conversion_factor,
        'prix_vente', pu.prix_vente,
        'prix_vente_2', pu.prix_vente_2,
        'facteur_isNormal', pu.facteur_isNormal,
        'is_default', pu.is_default
      )) FROM product_units pu WHERE pu.product_id = p.id) as units,
      c.nom as categorie_nom
      FROM products p
      LEFT JOIN brands b ON p.brand_id = b.id
      LEFT JOIN categories c ON p.categorie_id = c.id
      WHERE COALESCE(p.is_deleted, 0) = 0
      ORDER BY p.id DESC
    ` : `
      SELECT p.*, b.id as b_id, b.nom as b_nom, b.image_url as b_image_url,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pi.id,
        'image_url', pi.image_url,
        'position', pi.position
      )) FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.position ASC) as gallery,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pv.id,
        'variant_name', pv.variant_name,
        'variant_name_ar', pv.variant_name_ar,
        'variant_name_en', pv.variant_name_en,
        'variant_name_zh', pv.variant_name_zh,
        'color_name', pv.color_name,
        'variant_type', pv.variant_type,
        'reference', pv.reference,
        'prix_achat', pv.prix_achat,
        'cout_revient', pv.cout_revient,
        'cout_revient_pourcentage', pv.cout_revient_pourcentage,
        'prix_gros', pv.prix_gros,
        'prix_commercial', pv.prix_commercial,
        'prix_commercial_2', pv.prix_commercial_2,
        'prix_gros_pourcentage', pv.prix_gros_pourcentage,
        'prix_vente_pourcentage', pv.prix_vente_pourcentage,
        'prix_vente', pv.prix_vente,
        'prix_vente_2', pv.prix_vente_2,
        'prix_vente_3', pv.prix_vente_3,
        'image_url', pv.image_url,
        'remise_client', pv.remise_client,
        'remise_artisan', pv.remise_artisan,
        'remise_promoteur', pv.remise_promoteur,
        'stock_quantity', pv.stock_quantity
      )) FROM product_variants pv WHERE pv.product_id = p.id AND COALESCE(pv.is_deleted, 0) = 0) as variants,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pu.id,
        'unit_name', pu.unit_name,
        'conversion_factor', pu.conversion_factor,
        'prix_vente', pu.prix_vente,
        'prix_vente_2', pu.prix_vente_2,
        'facteur_isNormal', pu.facteur_isNormal,
        'is_default', pu.is_default
      )) FROM product_units pu WHERE pu.product_id = p.id) as units,
      c.nom as categorie_nom
      FROM products p
      LEFT JOIN brands b ON p.brand_id = b.id
      LEFT JOIN categories c ON p.categorie_id = c.id
      WHERE COALESCE(p.is_deleted, 0) = 0
      ORDER BY p.id DESC
    `;

    const [rows] = await pool.query(sql);
    const categoriesByProduct = await loadProductCategories(pool, rows.map(r => r.id));
    const data = rows.map((r) => {
      const gallery = typeof r.gallery === 'string' ? JSON.parse(r.gallery) : (r.gallery || []);
      const variants = typeof r.variants === 'string' ? JSON.parse(r.variants) : (r.variants || []);
      const variantsWithSnapshot = Array.isArray(variants) ? variants.map((v) => ({
        ...v,
        prix_vente_2: Number(v?.prix_vente_2 ?? 0),
        prix_vente_3: calculateSalePrice3(Number(v?.prix_vente_2 ?? 0)),
        snapshot_quantite_total: v?.snapshot_quantite_total !== null && v?.snapshot_quantite_total !== undefined ? Number(v.snapshot_quantite_total) : null,
         snapshot_prix_achat_old: v?.snapshot_prix_achat_old !== null && v?.snapshot_prix_achat_old !== undefined ? Number(v.snapshot_prix_achat_old) : null,
         snapshot_prix_vente_old: v?.snapshot_prix_vente_old !== null && v?.snapshot_prix_vente_old !== undefined ? Number(v.snapshot_prix_vente_old) : null,
         snapshot_prix_vente_2_old: v?.snapshot_prix_vente_2_old !== null && v?.snapshot_prix_vente_2_old !== undefined ? Number(v.snapshot_prix_vente_2_old) : null,
      })) : [];
      return {
        id: r.id,
        // reference is now derived from id for compatibility with frontend displays
        reference: String(r.id),
        reference_2: r.reference_2 ?? null,
        designation: r.designation,
        designation_ar: r.designation_ar,
        designation_en: r.designation_en,
        designation_zh: r.designation_zh,
        categorie_id: r.categorie_id || 0,
        categorie: r.categorie_id ? { id: r.categorie_id, nom: r.categorie_nom } : undefined,
        categories: categoriesByProduct.get(r.id) || [],
        category_ids: (categoriesByProduct.get(r.id) || []).map(c => c.id),
        brand: r.b_id ? { id: r.b_id, nom: r.b_nom, image_url: r.b_image_url } : undefined,
        quantite: Number(r.quantite),
        snapshot_quantite_total: useSnapshot && r.snapshot_quantite_total !== null && r.snapshot_quantite_total !== undefined ? Number(r.snapshot_quantite_total) : null,
        kg: r.kg !== null && r.kg !== undefined ? Number(r.kg) : null,
        prix_achat: Number(r.prix_achat),
        snapshot_prix_achat_old: useSnapshot && r.snapshot_prix_achat_old !== null && r.snapshot_prix_achat_old !== undefined ? Number(r.snapshot_prix_achat_old) : null,
        cout_revient_pourcentage: Number(r.cout_revient_pourcentage),
        cout_revient: Number(r.cout_revient),
        prix_gros_pourcentage: Number(r.prix_gros_pourcentage),
        prix_gros: Number(r.prix_gros),
        ...commercialPrices({}, r, { role: 'PDG' }),
        prix_vente_pourcentage: Number(r.prix_vente_pourcentage),
        prix_vente: Number(r.prix_vente),
         prix_vente_2: Number(r.prix_vente_2 ?? 0),
         prix_vente_3: calculateSalePrice3(Number(r.prix_vente_2 ?? 0)),
         snapshot_prix_vente_old: useSnapshot && r.snapshot_prix_vente_old !== null && r.snapshot_prix_vente_old !== undefined ? Number(r.snapshot_prix_vente_old) : null,
         snapshot_prix_vente_2_old: useSnapshot && r.snapshot_prix_vente_2_old !== null && r.snapshot_prix_vente_2_old !== undefined ? Number(r.snapshot_prix_vente_2_old) : null,
        est_service: !!r.est_service,
        rappel_non_calcule: !!r.rappel_non_calcule,
        non_stockable: !!r.non_stockable,
        image_url: r.image_url,
        remise_client: Number(r.remise_client ?? 0),
        remise_artisan: Number(r.remise_artisan ?? 0),
        remise_promoteur: Number(r.remise_promoteur ?? 0),
        gallery: gallery,
        fiche_technique: r.fiche_technique,
        fiche_technique_ar: r.fiche_technique_ar,
        fiche_technique_en: r.fiche_technique_en,
        fiche_technique_zh: r.fiche_technique_zh,
        description: r.description,
        pourcentage_promo: Number(r.pourcentage_promo ?? 0),
        ecom_published: !!r.ecom_published,
        stock_partage_ecom: !!r.stock_partage_ecom,
        stock_partage_ecom_qty: Number(r.stock_partage_ecom_qty ?? 0),
        created_by: r.created_by,
        updated_by: r.updated_by,
        created_at: r.created_at,
        updated_at: r.updated_at,
        has_variants: !!r.has_variants,
        isObligatoireVariant: !!r.is_obligatoire_variant,
        base_unit: r.base_unit,
        categorie_base: r.categorie_base,
        variants: variantsWithSnapshot,
        units: typeof r.units === 'string' ? JSON.parse(r.units) : (r.units || []),
      };
    });

    // ── Compute snapshot_display for each product & variant ──
    if (useSnapshot) {
      const allProductIds = data.map(d => d.id);
      if (allProductIds.length > 0) {
        const averageCostByProductVariant = await loadAverageSnapshotCoutRevient(allProductIds);
        const [allSnaps] = await pool.query(
          `SELECT ps.id, ps.product_id, ps.variant_id,
                  ps.prix_achat, ps.prix_vente, ps.prix_vente_2, ps.cout_revient, ps.prix_gros,
                  ps.quantite, ps.bon_commande_id, ps.created_at
           FROM product_snapshot ps
           WHERE ${stockSnapshotPriceEligibilitySql('ps')} AND ps.product_id IN (?)
           ORDER BY ps.created_at DESC, ps.id DESC`,
          [allProductIds]
        );

        // Group snapshots by "productId:variantId"
        const snapGrouped = {};
        for (const snap of allSnaps) {
          const key = `${snap.product_id}:${snap.variant_id || 0}`;
          if (!snapGrouped[key]) snapGrouped[key] = [];
          snapGrouped[key].push({
            id: Number(snap.id),
            prix_achat: snap.prix_achat !== null && snap.prix_achat !== undefined ? Number(snap.prix_achat) : null,
             prix_vente: snap.prix_vente !== null && snap.prix_vente !== undefined ? Number(snap.prix_vente) : null,
             prix_vente_2: snap.prix_vente_2 !== null && snap.prix_vente_2 !== undefined ? Number(snap.prix_vente_2) : null,
             prix_vente_3: calculateSalePrice3(snap.prix_vente_2 !== null && snap.prix_vente_2 !== undefined ? Number(snap.prix_vente_2) : null),
            cout_revient: snap.cout_revient !== null && snap.cout_revient !== undefined ? Number(snap.cout_revient) : null,
            prix_gros: snap.prix_gros !== null && snap.prix_gros !== undefined ? Number(snap.prix_gros) : null,
            quantite: Number(snap.quantite ?? 0),
            bon_commande_id: snap.bon_commande_id ?? null,
            created_at: snap.created_at,
          });
        }

        /**
         * Determine display mode:
         *   'product'          – no snapshots → use product table data
         *   'last_snapshot'    – all snapshots qty ≤ 0 → use newest snapshot
         *   'single_positive'  – exactly one snapshot qty > 0 → use it
         *   'uniform_positive' – multiple positive, same prix_achat+prix_vente → use first
         *   'multi_different'  – multiple positive, different prices → hover icon
         */
        const computeSnapshotDisplay = (snaps) => {
          if (!snaps || snaps.length === 0) {
            return { mode: 'product', data: null, rows: null, latest: null };
          }
          const positiveSnaps = snaps.filter(s => s.quantite > 0);
          if (positiveSnaps.length === 0) {
            // All qty ≤ 0 → newest snapshot (index 0, sorted DESC)
            return { mode: 'last_snapshot', data: snaps[0], rows: null, latest: snaps[0] };
          }
          if (positiveSnaps.length === 1) {
            return { mode: 'single_positive', data: positiveSnaps[0], rows: null, latest: snaps[0] };
          }
          // Multiple positive → check price uniformity
           const fPA = positiveSnaps[0].prix_achat;
           const fPV = positiveSnaps[0].prix_vente;
           const fPV2 = positiveSnaps[0].prix_vente_2;
           const allSame = positiveSnaps.every(s => (
             s.prix_achat === fPA && s.prix_vente === fPV && s.prix_vente_2 === fPV2
           ));
          if (allSame) {
            return { mode: 'uniform_positive', data: positiveSnaps[0], rows: null, latest: snaps[0] };
          }
          return { mode: 'multi_different', data: null, rows: positiveSnaps, latest: snaps[0] };
        };

        for (const product of data) {
          const mainKey = `${product.id}:0`;
          const productAverageKey = snapshotCostKey(product.id, null);
          product.cout_revient_moyen_snapshot = averageCostByProductVariant.has(productAverageKey)
            ? Number(averageCostByProductVariant.get(productAverageKey))
            : null;
          product.snapshot_display = computeSnapshotDisplay(snapGrouped[mainKey]);
          if (product.variants && Array.isArray(product.variants)) {
            for (const variant of product.variants) {
              const varKey = `${product.id}:${variant.id}`;
              const variantAverageKey = snapshotCostKey(product.id, variant.id);
              variant.cout_revient_moyen_snapshot = averageCostByProductVariant.has(variantAverageKey)
                ? Number(averageCostByProductVariant.get(variantAverageKey))
                : null;
              variant.snapshot_display = computeSnapshotDisplay(snapGrouped[varKey]);
            }
          }
        }
      }
    }

    res.json(data);
  } catch (err) { next(err); }
});

router.get('/archived/access', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ allowed: await loadArchivedProductsAccess(req.user) });
  } catch (err) { next(err); }
});

// List soft-deleted products
router.get('/archived/list', requireArchivedProductsAccess, async (_req, res, next) => {
  try {
    await ensureProductsColumns();
    const [rows] = await pool.query(
      `SELECT p.*
       FROM products p
       WHERE COALESCE(p.is_deleted, 0) = 1
       ORDER BY p.updated_at DESC`
    );
    res.json(rows.map((r) => ({
      id: r.id,
      reference: String(r.id),
      reference_2: r.reference_2 ?? null,
      designation: r.designation,
      categorie_id: 0, // Archived list simplified
      categorie: undefined,
      updated_at: r.updated_at,
    })));
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------
// Products Translations (server-side search + pagination)
// GET /api/products/translations?q=&page=&limit=
// GET /api/products/translations/:id
// ---------------------------------------------------------------------
const clampInt = (v, fallback, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  const i = Math.floor(n);
  return Math.max(min, Math.min(max, i));
};

router.get('/translations', async (req, res, next) => {
  try {
    await ensureProductsColumns();

    const qRaw = String(req.query.q ?? '').trim();
    const q = qRaw.length > 100 ? qRaw.slice(0, 100) : qRaw;
    const page = clampInt(req.query.page, 1, 1, 1000000);
    const limit = clampInt(req.query.limit, 30, 5, 200);
    const offset = (page - 1) * limit;

    const qLike = `%${q}%`;
    const qNum = Number(q);
    const hasNumeric = q !== '' && Number.isFinite(qNum);

    const where = [
      'COALESCE(p.is_deleted, 0) = 0',
      'COALESCE(p.est_service, 0) = 0',
    ];
    const params = [];

    if (q) {
      where.push(
        `(
          ${hasNumeric ? 'p.id = ? OR' : ''}
          p.designation LIKE ? OR p.designation_en LIKE ? OR p.designation_ar LIKE ? OR p.designation_zh LIKE ?
        )`
      );
      if (hasNumeric) params.push(qNum);
      params.push(qLike, qLike, qLike, qLike);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const [countRows] = await pool.query(
      `SELECT COUNT(*) as total FROM products p ${whereSql}`,
      params
    );
    const total = Number(countRows?.[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const [rows] = await pool.query(
      `
        SELECT p.id, p.designation, p.designation_en, p.designation_ar, p.designation_zh
        FROM products p
        ${whereSql}
        ORDER BY p.id DESC
        LIMIT ? OFFSET ?
      `,
      [...params, limit, offset]
    );

    res.json({
      page,
      limit,
      total,
      totalPages,
      items: rows,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/translations/:id', async (req, res, next) => {
  try {
    await ensureProductsColumns();
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ message: 'ID invalide' });

    const [rows] = await pool.query(
      `
        SELECT
          p.id,
          p.designation, p.designation_en, p.designation_ar, p.designation_zh,
          p.description, p.description_en, p.description_ar, p.description_zh,
          p.fiche_technique, p.fiche_technique_en, p.fiche_technique_ar, p.fiche_technique_zh,
          p.est_service, p.rappel_non_calcule, COALESCE(p.is_deleted,0) as is_deleted
        FROM products p
        WHERE p.id = ?
        LIMIT 1
      `,
      [id]
    );

    const r = rows?.[0];
    if (!r || Number(r.is_deleted) === 1) return res.status(404).json({ message: 'Produit introuvable' });

    res.json({
      ...r,
      est_service: !!r.est_service,
      rappel_non_calcule: !!r.rappel_non_calcule,
    });
  } catch (err) {
    next(err);
  }
});

// Convert active standalone products into variants of another active product.
// The source products are archived instead of being deleted so existing bons,
// snapshots and other historical records keep pointing at their original rows.
router.post('/convert-to-variants', async (req, res, next) => {
  let connection;
  try {
    await ensureProductsColumns();

    const sourceIds = [...new Set(
      (Array.isArray(req.body?.productIds) ? req.body.productIds : [])
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0)
    )];
    const originalReference = String(req.body?.originalReference ?? '').trim().slice(0, 255);

    if (sourceIds.length === 0) {
      return res.status(400).json({ message: 'Sélectionnez au moins un produit à convertir.' });
    }
    if (sourceIds.length > 100) {
      return res.status(400).json({ message: 'Vous pouvez convertir au maximum 100 produits à la fois.' });
    }
    if (!originalReference) {
      return res.status(400).json({ message: 'La référence du produit original est obligatoire.' });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    const numericOriginalId = /^\d+$/.test(originalReference) ? Number(originalReference) : null;
    const [originalCandidates] = await connection.query(
      `SELECT *
       FROM products
       WHERE COALESCE(is_deleted, 0) = 0
         AND (CAST(id AS CHAR) = ? OR reference_2 = ?)
       FOR UPDATE`,
      [originalReference, originalReference]
    );

    const originalProduct = (
      numericOriginalId !== null
        ? originalCandidates.find((row) => Number(row.id) === numericOriginalId)
        : null
    ) || (originalCandidates.length === 1 ? originalCandidates[0] : null);

    if (!originalProduct) {
      if (originalCandidates.length > 1) {
        await connection.rollback();
        return res.status(409).json({
          message: 'Cette Réf 2 correspond à plusieurs produits. Utilisez l’ID exact du produit original.',
        });
      }
      await connection.rollback();
      return res.status(404).json({
        message: `Aucun produit actif trouvé avec la référence « ${originalReference} ».`,
      });
    }

    if (sourceIds.includes(Number(originalProduct.id))) {
      await connection.rollback();
      return res.status(400).json({
        message: 'Le produit original ne peut pas faire partie des produits à convertir.',
      });
    }
    if (Number(originalProduct.est_service) === 1) {
      await connection.rollback();
      return res.status(400).json({
        message: 'Un service ne peut pas être utilisé comme produit original.',
      });
    }

    const [sourceProducts] = await connection.query(
      `SELECT *
       FROM products
       WHERE id IN (?) AND COALESCE(is_deleted, 0) = 0
       ORDER BY id
       FOR UPDATE`,
      [sourceIds]
    );

    if (sourceProducts.length !== sourceIds.length) {
      const foundIds = new Set(sourceProducts.map((row) => Number(row.id)));
      const missingIds = sourceIds.filter((id) => !foundIds.has(id));
      await connection.rollback();
      return res.status(404).json({
        message: `Produit(s) actif(s) introuvable(s) : ${missingIds.join(', ')}.`,
      });
    }

    const invalidServiceIds = sourceProducts
      .filter((product) => Number(product.est_service) === 1)
      .map((product) => product.id);
    if (invalidServiceIds.length > 0) {
      await connection.rollback();
      return res.status(400).json({
        message: `Les services ne peuvent pas être convertis en variantes : ${invalidServiceIds.join(', ')}.`,
      });
    }

    const originalIsNonStockable = Number(originalProduct.non_stockable) === 1;
    const incompatibleTypeIds = sourceProducts
      .filter((product) => (Number(product.non_stockable) === 1) !== originalIsNonStockable)
      .map((product) => product.id);
    if (incompatibleTypeIds.length > 0) {
      await connection.rollback();
      return res.status(400).json({
        message: `Le produit original et les produits sélectionnés doivent être du même type de stock : ${incompatibleTypeIds.join(', ')}.`,
      });
    }

    const productsWithVariants = sourceProducts
      .filter((product) => Number(product.has_variants) === 1)
      .map((product) => product.id);
    if (productsWithVariants.length > 0) {
      await connection.rollback();
      return res.status(400).json({
        message: `Ces produits possèdent déjà des variantes et ne peuvent pas être convertis : ${productsWithVariants.join(', ')}.`,
      });
    }

    const sourceReferences = sourceProducts.map((product) => String(product.id));
    const [duplicateReferences] = await connection.query(
      `SELECT reference
       FROM product_variants
       WHERE product_id = ?
         AND COALESCE(is_deleted, 0) = 0
         AND reference IN (?)`,
      [originalProduct.id, sourceReferences]
    );
    if (duplicateReferences.length > 0) {
      await connection.rollback();
      return res.status(409).json({
        message: `Une variante du produit original utilise déjà la référence : ${duplicateReferences.map((row) => row.reference).join(', ')}.`,
      });
    }

    const snapshotStockByProductId = new Map();
    if (await hasProductSnapshotTable()) {
      const [snapshotStocks] = await connection.query(
        `SELECT product_id, SUM(quantite) AS stock_quantity
         FROM product_snapshot
         WHERE product_id IN (?)
         GROUP BY product_id`,
        [sourceIds]
      );
      for (const row of snapshotStocks) {
        snapshotStockByProductId.set(Number(row.product_id), Number(row.stock_quantity || 0));
      }
    }

    const now = new Date();
    const updatedBy = req.user?.id || null;
    const createdVariants = [];

    for (const source of sourceProducts) {
      // The product's primary reference is its ID throughout the stock UI.
      // Keep that reference on the new variant; reference_2 belongs to the parent product.
      const reference = String(source.id);
      const [insertResult] = await connection.query(
        `INSERT INTO product_variants (
           product_id,
           variant_name, variant_name_ar, variant_name_en, variant_name_zh,
           variant_type, reference,
           prix_achat, cout_revient, cout_revient_pourcentage,
           prix_gros, prix_gros_pourcentage,
           prix_vente_pourcentage, prix_vente, prix_vente_2,
           remise_client, remise_artisan, remise_promoteur, stock_quantity,
           image_url, is_deleted, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, 'Autre', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [
          originalProduct.id,
          source.designation,
          source.designation_ar,
          source.designation_en,
          source.designation_zh,
          reference,
          source.prix_achat,
          source.cout_revient,
          source.cout_revient_pourcentage,
          source.prix_gros,
          source.prix_gros_pourcentage,
          source.prix_vente_pourcentage,
          source.prix_vente,
          source.prix_vente_2,
          source.remise_client,
          source.remise_artisan,
          source.remise_promoteur,
          snapshotStockByProductId.has(Number(source.id))
            ? snapshotStockByProductId.get(Number(source.id))
            : source.quantite,
          source.image_url,
          now,
          now,
        ]
      );

      const variantId = Number(insertResult.insertId);
      await connection.query(
        `INSERT INTO variant_images (variant_id, image_url, position, created_at, updated_at)
         SELECT ?, image_url, position, ?, ?
         FROM product_images
         WHERE product_id = ?`,
        [variantId, now, now, source.id]
      );

      createdVariants.push({
        id: variantId,
        source_product_id: Number(source.id),
        variant_name: source.designation,
        reference,
      });
    }

    await connection.query(
      `UPDATE products
       SET has_variants = 1, updated_by = ?, updated_at = ?
       WHERE id = ?`,
      [updatedBy, now, originalProduct.id]
    );
    await connection.query(
      `UPDATE products
       SET is_deleted = 1,
           ecom_published = 0,
           stock_partage_ecom = 0,
           stock_partage_ecom_qty = 0,
           updated_by = ?,
           updated_at = ?
       WHERE id IN (?)`,
      [updatedBy, now, sourceIds]
    );

    await connection.commit();
    res.json({
      success: true,
      originalProduct: {
        id: Number(originalProduct.id),
        reference: String(originalProduct.id),
        reference_2: originalProduct.reference_2 ?? null,
        designation: originalProduct.designation,
      },
      converted: createdVariants,
    });
  } catch (err) {
    if (connection) {
      try { await connection.rollback(); } catch { }
    }
    next(err);
  } finally {
    connection?.release();
  }
});

// Replace the main image and gallery of active products and/or variants with
// the photos of one active source product. Database references are cloned; the
// physical files remain shared and are deleted only when no row references them.
router.post('/clone-photos', async (req, res, next) => {
  let connection;
  let oldImageUrls = [];
  try {
    await ensureProductsColumns();

    const targetProductIds = [...new Set(
      (Array.isArray(req.body?.productIds) ? req.body.productIds : [])
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0)
    )];
    const targetVariantIds = [...new Set(
      (Array.isArray(req.body?.variantIds) ? req.body.variantIds : [])
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0)
    )];
    const sourceReference = String(req.body?.sourceReference ?? '').trim().slice(0, 255);
    const targetCount = targetProductIds.length + targetVariantIds.length;

    if (targetCount === 0) {
      return res.status(400).json({ message: 'Sélectionnez au moins un produit ou une variante cible.' });
    }
    if (targetCount > 100) {
      return res.status(400).json({ message: 'Vous pouvez cloner les photos vers 100 produits ou variantes au maximum.' });
    }
    if (!sourceReference) {
      return res.status(400).json({ message: 'La référence du produit source est obligatoire.' });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    const numericSourceId = /^\d+$/.test(sourceReference) ? Number(sourceReference) : null;
    const [sourceCandidates] = await connection.query(
      `SELECT id, reference_2, designation, image_url
       FROM products
       WHERE COALESCE(is_deleted, 0) = 0
         AND (CAST(id AS CHAR) = ? OR reference_2 = ?)
       FOR UPDATE`,
      [sourceReference, sourceReference]
    );
    const sourceProduct = (
      numericSourceId !== null
        ? sourceCandidates.find((row) => Number(row.id) === numericSourceId)
        : null
    ) || (sourceCandidates.length === 1 ? sourceCandidates[0] : null);

    if (!sourceProduct) {
      if (sourceCandidates.length > 1) {
        await connection.rollback();
        return res.status(409).json({
          message: 'Cette Réf 2 correspond à plusieurs produits. Utilisez l’ID exact du produit source.',
        });
      }
      await connection.rollback();
      return res.status(404).json({
        message: `Aucun produit actif trouvé avec la référence « ${sourceReference} ».`,
      });
    }

    if (targetProductIds.includes(Number(sourceProduct.id))) {
      await connection.rollback();
      return res.status(400).json({
        message: 'Le produit source ne doit pas faire partie des produits cibles sélectionnés.',
      });
    }

    let targetProducts = [];
    if (targetProductIds.length > 0) {
      [targetProducts] = await connection.query(
        `SELECT id, image_url
         FROM products
         WHERE id IN (?) AND COALESCE(is_deleted, 0) = 0
         ORDER BY id
         FOR UPDATE`,
        [targetProductIds]
      );
    }
    if (targetProducts.length !== targetProductIds.length) {
      const foundIds = new Set(targetProducts.map((row) => Number(row.id)));
      const missingIds = targetProductIds.filter((id) => !foundIds.has(id));
      await connection.rollback();
      return res.status(404).json({
        message: `Produit(s) cible(s) actif(s) introuvable(s) : ${missingIds.join(', ')}.`,
      });
    }

    let targetVariants = [];
    if (targetVariantIds.length > 0) {
      [targetVariants] = await connection.query(
        `SELECT pv.id, pv.image_url
         FROM product_variants pv
         INNER JOIN products p ON p.id = pv.product_id
         WHERE pv.id IN (?)
           AND COALESCE(pv.is_deleted, 0) = 0
           AND COALESCE(p.is_deleted, 0) = 0
         ORDER BY pv.id
         FOR UPDATE`,
        [targetVariantIds]
      );
    }
    if (targetVariants.length !== targetVariantIds.length) {
      const foundIds = new Set(targetVariants.map((row) => Number(row.id)));
      const missingIds = targetVariantIds.filter((id) => !foundIds.has(id));
      await connection.rollback();
      return res.status(404).json({
        message: `Variante(s) cible(s) active(s) introuvable(s) : ${missingIds.join(', ')}.`,
      });
    }

    const [sourceGallery] = await connection.query(
      `SELECT image_url, position
       FROM product_images
       WHERE product_id = ?
       ORDER BY position ASC, id ASC`,
      [sourceProduct.id]
    );
    if (!sourceProduct.image_url && sourceGallery.length === 0) {
      await connection.rollback();
      return res.status(400).json({
        message: `Le produit source « ${sourceProduct.designation} » ne possède aucune photo à cloner.`,
      });
    }

    let oldProductGallery = [];
    if (targetProductIds.length > 0) {
      [oldProductGallery] = await connection.query(
        'SELECT image_url FROM product_images WHERE product_id IN (?)',
        [targetProductIds]
      );
    }
    let oldVariantGallery = [];
    if (targetVariantIds.length > 0) {
      [oldVariantGallery] = await connection.query(
        'SELECT image_url FROM variant_images WHERE variant_id IN (?)',
        [targetVariantIds]
      );
    }
    oldImageUrls = [
      ...targetProducts.map((product) => product.image_url),
      ...targetVariants.map((variant) => variant.image_url),
      ...oldProductGallery.map((image) => image.image_url),
      ...oldVariantGallery.map((image) => image.image_url),
    ].filter(Boolean);

    const now = new Date();
    const updatedBy = req.user?.id || null;
    if (targetProductIds.length > 0) {
      await connection.query(
        `UPDATE products
         SET image_url = ?, updated_by = ?, updated_at = ?
         WHERE id IN (?)`,
        [sourceProduct.image_url || null, updatedBy, now, targetProductIds]
      );
      await connection.query(
        'DELETE FROM product_images WHERE product_id IN (?)',
        [targetProductIds]
      );
    }
    if (targetVariantIds.length > 0) {
      await connection.query(
        `UPDATE product_variants
         SET image_url = ?, updated_at = ?
         WHERE id IN (?)`,
        [sourceProduct.image_url || null, now, targetVariantIds]
      );
      await connection.query(
        'DELETE FROM variant_images WHERE variant_id IN (?)',
        [targetVariantIds]
      );
    }

    if (sourceGallery.length > 0) {
      for (const targetId of targetProductIds) {
        await connection.query(
          `INSERT INTO product_images (product_id, image_url, position, created_at, updated_at)
           SELECT ?, image_url, position, ?, ?
           FROM product_images
           WHERE product_id = ?
           ORDER BY position ASC, id ASC`,
          [targetId, now, now, sourceProduct.id]
        );
      }
      for (const targetVariantId of targetVariantIds) {
        await connection.query(
          `INSERT INTO variant_images (variant_id, image_url, position, created_at, updated_at)
           SELECT ?, image_url, position, ?, ?
           FROM product_images
           WHERE product_id = ?
           ORDER BY position ASC, id ASC`,
          [targetVariantId, now, now, sourceProduct.id]
        );
      }
    }

    await connection.commit();
    connection.release();
    connection = null;

    // Clean only files that became unreferenced. Shared source files remain intact.
    for (const imageUrl of [...new Set(oldImageUrls)]) {
      await deleteProductUploadIfUnreferenced(imageUrl);
    }

    res.json({
      success: true,
      sourceProduct: {
        id: Number(sourceProduct.id),
        reference: String(sourceProduct.id),
        reference_2: sourceProduct.reference_2 ?? null,
        designation: sourceProduct.designation,
      },
      updatedProductIds: targetProductIds,
      updatedVariantIds: targetVariantIds,
      mainImageCloned: Boolean(sourceProduct.image_url),
      galleryImagesCloned: sourceGallery.length,
    });
  } catch (err) {
    if (connection) {
      try { await connection.rollback(); } catch { }
    }
    next(err);
  } finally {
    connection?.release();
  }
});

// Add or replace categories on active parent products, or replace their brand.
// Keep this static route before all /:id routes so Express cannot intercept it.
router.patch('/bulk-attachment', async (req, res, next) => {
  try {
    await ensureProductsColumns();

    const productIds = [...new Set(
      (Array.isArray(req.body?.productIds) ? req.body.productIds : [])
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0)
    )];
    const targetType = req.body?.targetType;
    const targetId = Number(req.body?.targetId);
    const keepExistingCategories = req.body?.keepExistingCategories ?? true;

    if (targetType === 'category' && typeof keepExistingCategories !== 'boolean') {
      return res.status(400).json({ message: 'Le choix de conservation des catégories doit être un booléen.' });
    }

    if (productIds.length === 0) {
      return res.status(400).json({ message: 'Sélectionnez au moins un produit à rattacher.' });
    }
    if (productIds.length > 500) {
      return res.status(400).json({ message: 'Vous pouvez rattacher au maximum 500 produits à la fois.' });
    }
    if (targetType !== 'category' && targetType !== 'brand') {
      return res.status(400).json({ message: 'Le type de rattachement doit être « category » ou « brand ».' });
    }
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ message: 'La cible sélectionnée est invalide.' });
    }

    if (targetType === 'category') {
      const [[category]] = await pool.query(
        `SELECT c.id,
                EXISTS(SELECT 1 FROM categories child WHERE child.parent_id = c.id) AS has_children
         FROM categories c
         WHERE c.id = ?
         LIMIT 1`,
        [targetId]
      );
      if (!category) {
        return res.status(404).json({ message: 'Catégorie introuvable.' });
      }
      if (Number(category.has_children) === 1) {
        return res.status(400).json({ message: 'Seules les catégories feuilles peuvent recevoir des produits.' });
      }
    } else {
      const [[brand]] = await pool.query('SELECT id FROM brands WHERE id = ? LIMIT 1', [targetId]);
      if (!brand) {
        return res.status(404).json({ message: 'Marque introuvable.' });
      }
    }

    const placeholders = productIds.map(() => '?').join(', ');
    const [matchedProducts] = await pool.query(
      `SELECT id FROM products
       WHERE id IN (${placeholders}) AND COALESCE(is_deleted, 0) = 0`,
      productIds
    );
    const matchedIds = matchedProducts.map((product) => Number(product.id));

    if (matchedIds.length === 0) {
      return res.status(404).json({ message: 'Aucun produit actif correspondant à la sélection.' });
    }

    const matchedPlaceholders = matchedIds.map(() => '?').join(', ');
    let result;
    if (targetType === 'category') {
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        for (const id of [...matchedIds].sort((a, b) => a - b)) {
          await saveProductCategories(pool, id, [targetId], { append: keepExistingCategories, connection });
        }
        [result] = await connection.query(`UPDATE products SET updated_by = ?, updated_at = NOW() WHERE id IN (${matchedPlaceholders})`, [req.user?.id || null, ...matchedIds]);
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally { connection.release(); }
    } else {
      [result] = await pool.query(`UPDATE products SET brand_id = ?, updated_by = ?, updated_at = NOW()
        WHERE id IN (${matchedPlaceholders}) AND COALESCE(is_deleted, 0) = 0`, [targetId, req.user?.id || null, ...matchedIds]);
    }
    revalidateProductIds(matchedIds);

    res.json({
      success: true,
      matched: matchedIds.length,
      updated: Number(result.affectedRows || 0),
      productIds: matchedIds,
    });
  } catch (err) {
    next(err);
  }
});

// Restore a soft-deleted product
router.post('/:id/restore', requireArchivedProductsAccess, async (req, res, next) => {
  try {
    await ensureProductsColumns();
    const id = Number(req.params.id);
    const now = new Date();
    const [exists] = await pool.query('SELECT id FROM products WHERE id = ? AND COALESCE(is_deleted,0) = 1', [id]);
    if (!exists.length) return res.status(404).json({ message: 'Produit archivé introuvable' });
    await pool.query('UPDATE products SET is_deleted = 0, updated_at = ? WHERE id = ?', [now, id]);
    const [rows] = await pool.query('SELECT * FROM products WHERE id = ?', [id]);
    const r = rows[0];
    res.json({ ...r, reference: String(r.id) });
  } catch (err) { next(err); }
});

// Soft-delete a product
// DELETE /api/products/:id
router.delete('/:id', async (req, res, next) => {
  try {
    await ensureProductsColumns();
    const id = Number(req.params.id);

    if (isNaN(id)) {
      return res.status(400).json({ message: 'ID invalide' });
    }

    const [exists] = await pool.query(
      'SELECT id FROM products WHERE id = ? AND COALESCE(is_deleted,0) = 0',
      [id]
    );
    if (!exists.length) {
      return res.status(404).json({ message: 'Produit introuvable' });
    }

    const now = new Date();
    const updatedBy = req.user?.id || null;

    // updated_by column is ensured in ensureProductsColumns()
    await pool.query(
      'UPDATE products SET is_deleted = 1, updated_at = ?, updated_by = ? WHERE id = ?',
      [now, updatedBy, id]
    );

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.get('/:id(\\d+)', async (req, res, next) => {
  try {
    await ensureProductsColumns();
    const id = Number(req.params.id);

    if (isNaN(id)) {
      return res.status(400).json({ message: 'ID invalide' });
    }

    const [rows] = await pool.query(`
      SELECT p.*, b.id as b_id, b.nom as b_nom, b.image_url as b_image_url,
      c.id as c_id, c.nom as c_nom
      FROM products p 
      LEFT JOIN brands b ON p.brand_id = b.id
      LEFT JOIN categories c ON p.categorie_id = c.id
      WHERE p.id = ?
    `, [id]);
    const r = rows[0];
    if (!r) return res.status(404).json({ message: 'Produit introuvable' });

    const useSnapshot = await hasProductSnapshotTable();

    // Fetch variants and units
    const [variants] = await pool.query('SELECT * FROM product_variants WHERE product_id = ? AND COALESCE(is_deleted, 0) = 0', [id]);
    const variantIds = variants.map(v => v.id);
    let variantGalleriesById = {};
    if (variantIds.length > 0) {
      const [vimgs] = await pool.query(
        `SELECT * FROM variant_images WHERE variant_id IN (?) ORDER BY position ASC`,
        [variantIds]
      );
      for (const img of vimgs) {
        if (!variantGalleriesById[img.variant_id]) variantGalleriesById[img.variant_id] = [];
        variantGalleriesById[img.variant_id].push(img);
      }
    }
    const [units] = await pool.query('SELECT * FROM product_units WHERE product_id = ?', [id]);
    const [gallery] = await pool.query('SELECT * FROM product_images WHERE product_id = ? ORDER BY position ASC', [id]);

    // Snapshot finance (optional)
    let snapshot_finance = null;
    let snapshot_quantite_total = null;
    let snapshot_rows = null;
    let variantSnapshotFinanceById = {};
    let variantSnapshotTotalById = {};
    let variantSnapshotRowsById = {};
    if (useSnapshot) {
      try {
        const [totRows] = await pool.query(
          `SELECT COUNT(*) AS cnt, SUM(ps.quantite) AS total
           FROM product_snapshot ps
           WHERE ${stockSnapshotEligibilitySql('ps')} AND ps.product_id = ?`,
          [id]
        );
        const hasProdSnapshots = Number(totRows?.[0]?.cnt ?? 0) > 0;
        snapshot_quantite_total = hasProdSnapshots ? Number(totRows?.[0]?.total ?? 0) : null;

        const [pSnaps] = await pool.query(
          `SELECT ps.id, ps.prix_achat, ps.prix_vente, ps.prix_vente_2, ps.prix_vente_3,
                  ps.cout_revient, ps.cout_revient_pourcentage,
                  ps.prix_gros, ps.prix_gros_pourcentage,
                  ps.prix_vente_pourcentage,
                  ps.quantite, ps.bon_commande_id, ps.created_at
           FROM product_snapshot ps
           WHERE ${stockSnapshotPriceEligibilitySql('ps')} AND ps.product_id = ?
             AND ps.variant_id IS NULL
           ORDER BY ps.created_at DESC, ps.id DESC`,
          [id]
        );
        snapshot_rows = (pSnaps || []).map((s) => ({
          id: Number(s.id),
          prix_achat: s.prix_achat === null || s.prix_achat === undefined ? null : Number(s.prix_achat),
          prix_vente: s.prix_vente === null || s.prix_vente === undefined ? null : Number(s.prix_vente),
          prix_vente_2: Number(s.prix_vente_2 ?? 0),
          prix_vente_3: Number(s.prix_vente_3 ?? calculateSalePrice3(s.prix_vente_2)),
          cout_revient: s.cout_revient === null || s.cout_revient === undefined ? null : Number(s.cout_revient),
          cout_revient_pourcentage: s.cout_revient_pourcentage === null || s.cout_revient_pourcentage === undefined ? null : Number(s.cout_revient_pourcentage),
          prix_gros: s.prix_gros === null || s.prix_gros === undefined ? null : Number(s.prix_gros),
          prix_gros_pourcentage: s.prix_gros_pourcentage === null || s.prix_gros_pourcentage === undefined ? null : Number(s.prix_gros_pourcentage),
          prix_vente_pourcentage: s.prix_vente_pourcentage === null || s.prix_vente_pourcentage === undefined ? null : Number(s.prix_vente_pourcentage),
          quantite: Number(s.quantite ?? 0),
          bon_commande_id: s.bon_commande_id ?? null,
          created_at: s.created_at,
        }));

        const [oldRows] = await pool.query(
          `SELECT ps.id, ps.prix_achat, ps.prix_vente, ps.quantite, ps.bon_commande_id, ps.created_at
           FROM product_snapshot ps
           WHERE ${stockSnapshotPriceEligibilitySql('ps')} AND ps.product_id = ?
             AND ps.variant_id IS NULL
             AND ps.quantite > 0
           ORDER BY ps.created_at ASC, ps.id ASC
           LIMIT 1`,
          [id]
        );
        const [newRows] = await pool.query(
          `SELECT ps.id, ps.prix_achat, ps.prix_vente, ps.quantite, ps.bon_commande_id, ps.created_at
           FROM product_snapshot ps
           WHERE ${stockSnapshotPriceEligibilitySql('ps')} AND ps.product_id = ?
             AND ps.variant_id IS NULL
             AND ps.quantite > 0
           ORDER BY ps.created_at DESC, ps.id DESC
           LIMIT 1`,
          [id]
        );

        const oldest = oldRows?.[0] || null;
        const newest = newRows?.[0] || null;
        snapshot_finance = {
          oldest: oldest
            ? {
                id: Number(oldest.id),
                prix_achat: oldest.prix_achat === null || oldest.prix_achat === undefined ? null : Number(oldest.prix_achat),
                prix_vente: oldest.prix_vente === null || oldest.prix_vente === undefined ? null : Number(oldest.prix_vente),
                quantite: Number(oldest.quantite ?? 0),
                bon_commande_id: oldest.bon_commande_id ?? null,
                created_at: oldest.created_at,
              }
            : null,
          newest: newest
            ? {
                id: Number(newest.id),
                prix_achat: newest.prix_achat === null || newest.prix_achat === undefined ? null : Number(newest.prix_achat),
                prix_vente: newest.prix_vente === null || newest.prix_vente === undefined ? null : Number(newest.prix_vente),
                quantite: Number(newest.quantite ?? 0),
                bon_commande_id: newest.bon_commande_id ?? null,
                created_at: newest.created_at,
              }
            : null,
        };

        if (variantIds.length > 0) {
          const [vtot] = await pool.query(
            `SELECT ps.variant_id, COALESCE(SUM(ps.quantite), 0) AS total
             FROM product_snapshot ps
             WHERE ${stockSnapshotEligibilitySql('ps')} AND ps.variant_id IN (?)
             GROUP BY ps.variant_id`,
            [variantIds]
          );
          for (const row of vtot) {
            variantSnapshotTotalById[row.variant_id] = Number(row.total ?? 0);
          }

          const [vsnapsAsc] = await pool.query(
            `SELECT ps.id, ps.variant_id, ps.prix_achat, ps.prix_vente, ps.prix_vente_2, ps.prix_vente_3,
                    ps.cout_revient, ps.cout_revient_pourcentage,
                    ps.prix_gros, ps.prix_gros_pourcentage,
                    ps.prix_vente_pourcentage,
                    ps.quantite, ps.bon_commande_id, ps.created_at
             FROM product_snapshot ps
             WHERE ${stockSnapshotPriceEligibilitySql('ps')} AND ps.variant_id IN (?)
             ORDER BY ps.variant_id ASC, ps.created_at ASC, ps.id ASC`,
            [variantIds]
          );

          // oldest/newest + collect list
          for (const row of vsnapsAsc) {
            const vid = row.variant_id;
            if (!variantSnapshotRowsById[vid]) variantSnapshotRowsById[vid] = [];
            // push later in DESC order; we collect then reverse per-variant after loop
            variantSnapshotRowsById[vid].push({
              id: Number(row.id),
              prix_achat: row.prix_achat === null || row.prix_achat === undefined ? null : Number(row.prix_achat),
              prix_vente: row.prix_vente === null || row.prix_vente === undefined ? null : Number(row.prix_vente),
          prix_vente_2: Number(row.prix_vente_2 ?? 0),
          prix_vente_3: Number(row.prix_vente_3 ?? calculateSalePrice3(row.prix_vente_2)),
              cout_revient: row.cout_revient === null || row.cout_revient === undefined ? null : Number(row.cout_revient),
              cout_revient_pourcentage: row.cout_revient_pourcentage === null || row.cout_revient_pourcentage === undefined ? null : Number(row.cout_revient_pourcentage),
              prix_gros: row.prix_gros === null || row.prix_gros === undefined ? null : Number(row.prix_gros),
              prix_gros_pourcentage: row.prix_gros_pourcentage === null || row.prix_gros_pourcentage === undefined ? null : Number(row.prix_gros_pourcentage),
              prix_vente_pourcentage: row.prix_vente_pourcentage === null || row.prix_vente_pourcentage === undefined ? null : Number(row.prix_vente_pourcentage),
              quantite: Number(row.quantite ?? 0),
              bon_commande_id: row.bon_commande_id ?? null,
              created_at: row.created_at,
            });

            if (!variantSnapshotFinanceById[vid]) {
              variantSnapshotFinanceById[vid] = { oldest: null, newest: null };
              variantSnapshotFinanceById[vid].oldest = {
                id: Number(row.id),
                prix_achat: row.prix_achat === null || row.prix_achat === undefined ? null : Number(row.prix_achat),
                prix_vente: row.prix_vente === null || row.prix_vente === undefined ? null : Number(row.prix_vente),
          prix_vente_2: Number(row.prix_vente_2 ?? 0),
          prix_vente_3: Number(row.prix_vente_3 ?? calculateSalePrice3(row.prix_vente_2)),
                quantite: Number(row.quantite ?? 0),
                bon_commande_id: row.bon_commande_id ?? null,
                created_at: row.created_at,
              };
            }
            variantSnapshotFinanceById[vid].newest = {
              id: Number(row.id),
              prix_achat: row.prix_achat === null || row.prix_achat === undefined ? null : Number(row.prix_achat),
              prix_vente: row.prix_vente === null || row.prix_vente === undefined ? null : Number(row.prix_vente),
          prix_vente_2: Number(row.prix_vente_2 ?? 0),
          prix_vente_3: Number(row.prix_vente_3 ?? calculateSalePrice3(row.prix_vente_2)),
              quantite: Number(row.quantite ?? 0),
              bon_commande_id: row.bon_commande_id ?? null,
              created_at: row.created_at,
            };
          }

          // convert variant rows to DESC per variant for UI
          for (const vid of Object.keys(variantSnapshotRowsById)) {
            variantSnapshotRowsById[vid] = (variantSnapshotRowsById[vid] || []).slice().sort((a, b) => {
              const da = new Date(a.created_at).getTime();
              const db = new Date(b.created_at).getTime();
              if (da !== db) return db - da;
              return Number(b.id) - Number(a.id);
            });
          }
        }
      } catch {
        snapshot_finance = null;
        snapshot_quantite_total = null;
        snapshot_rows = null;
        variantSnapshotFinanceById = {};
        variantSnapshotTotalById = {};
        variantSnapshotRowsById = {};
      }
    }

    const finalCategories = (await loadProductCategories(pool, [id])).get(id) || [];

    res.json({
      id: r.id,
      reference: String(r.id),
      reference_2: r.reference_2 ?? null,
      designation: r.designation,
      designation_ar: r.designation_ar,
      designation_en: r.designation_en,
      designation_zh: r.designation_zh,
      categorie_id: r.categorie_id || 0,
      category_ids: finalCategories.map(c => c.id),
      categorie: r.c_id ? { id: r.c_id, nom: r.c_nom } : undefined,
      categories: finalCategories,
      brand_id: r.brand_id ?? null,
      brand: r.b_id ? { id: r.b_id, nom: r.b_nom, image_url: r.b_image_url } : undefined,
      quantite: Number(r.quantite),
      snapshot_quantite_total,
      snapshot_finance,
      snapshot_rows,
      kg: r.kg !== null && r.kg !== undefined ? Number(r.kg) : null,
      prix_achat: Number(r.prix_achat),
      cout_revient_pourcentage: Number(r.cout_revient_pourcentage),
      cout_revient: Number(r.cout_revient),
      prix_gros_pourcentage: Number(r.prix_gros_pourcentage),
      prix_gros: Number(r.prix_gros),
        ...commercialPrices({}, r, { role: 'PDG' }),
      prix_vente_pourcentage: Number(r.prix_vente_pourcentage),
      prix_vente: Number(r.prix_vente),
      prix_vente_2: Number(r.prix_vente_2 ?? 0),
      prix_vente_3: calculateSalePrice3(Number(r.prix_vente_2 ?? 0)),
      est_service: !!r.est_service,
      rappel_non_calcule: !!r.rappel_non_calcule,
      non_stockable: !!r.non_stockable,
      image_url: r.image_url,
      gallery: gallery,
      remise_client: Number(r.remise_client ?? 0),
      remise_artisan: Number(r.remise_artisan ?? 0),
      remise_promoteur: Number(r.remise_promoteur ?? 0),
      fiche_technique: r.fiche_technique,
      fiche_technique_ar: r.fiche_technique_ar,
      fiche_technique_en: r.fiche_technique_en,
      fiche_technique_zh: r.fiche_technique_zh,
      description: r.description,
      pourcentage_promo: Number(r.pourcentage_promo ?? 0),
      ecom_published: !!r.ecom_published,
      stock_partage_ecom: !!r.stock_partage_ecom,
      stock_partage_ecom_qty: Number(r.stock_partage_ecom_qty ?? 0),
      created_by: r.created_by,
      updated_by: r.updated_by,
      created_at: r.created_at,
      updated_at: r.updated_at,
      has_variants: !!r.has_variants,
      isObligatoireVariant: !!r.is_obligatoire_variant,
      base_unit: r.base_unit,
      categorie_base: r.categorie_base,
      variants: variants.map(v => ({
        ...v,
        prix_achat: Number(v.prix_achat),
        cout_revient: Number(v.cout_revient),
        cout_revient_pourcentage: Number(v.cout_revient_pourcentage),
        prix_gros: Number(v.prix_gros),
        ...commercialPrices({}, v, { role: 'PDG' }),
        prix_gros_pourcentage: Number(v.prix_gros_pourcentage),
        prix_vente_pourcentage: Number(v.prix_vente_pourcentage),
        prix_vente: Number(v.prix_vente),
        prix_vente_2: Number(v.prix_vente_2 ?? 0),
        prix_vente_3: calculateSalePrice3(Number(v.prix_vente_2 ?? 0)),
        stock_quantity: Number(v.stock_quantity),
        image_url: v.image_url,
        remise_client: Number(v.remise_client ?? 0),
        remise_artisan: Number(v.remise_artisan ?? 0),
        remise_promoteur: Number(v.remise_promoteur ?? 0),
        snapshot_quantite_total: useSnapshot && variantSnapshotTotalById[v.id] !== null && variantSnapshotTotalById[v.id] !== undefined ? Number(variantSnapshotTotalById[v.id]) : null,
        snapshot_finance: useSnapshot ? (variantSnapshotFinanceById[v.id] || null) : null,
        snapshot_rows: useSnapshot ? (variantSnapshotRowsById[v.id] || []) : null,
        gallery: variantGalleriesById[v.id] || []
      })),
      units: units.map(u => ({
        ...u,
        conversion_factor: Number(u.conversion_factor),
        prix_vente: u.prix_vente === null || u.prix_vente === undefined ? null : Number(u.prix_vente),
        prix_vente_2: u.prix_vente_2 == null ? null : Number(u.prix_vente_2),
        facteur_isNormal: u.facteur_isNormal === null || u.facteur_isNormal === undefined ? 1 : Number(u.facteur_isNormal) ? 1 : 0,
        is_default: !!u.is_default
      }))
    });
  } catch (err) { next(err); }
});

router.post('/', upload.fields([
  { name: 'image', maxCount: 1 },
  { name: 'gallery', maxCount: 10 }
]), async (req, res, next) => {
  try {
    await validateProductUploadFiles(req.files);
    await ensureProductsColumns();
    const newCommercialPrices = commercialPrices(req.body, {}, req.user);
    validateCommercialVariantPrices(req.body?.variants, req.user);
    const {
      designation,
      reference_2,
      designation_ar,
      designation_en,
      designation_zh,
      categorie_id,
      brand_id,
      quantite,
      kg,
      prix_achat,
      cout_revient_pourcentage,
      prix_gros_pourcentage,
      prix_vente_pourcentage,
      prix_vente,
      prix_vente_2,
      remise_client,
      remise_artisan,
      remise_promoteur,
      est_service,
      rappel_non_calcule,
      non_stockable,
      description,
      description_ar,
      description_en,
      description_zh,
      pourcentage_promo,
      ecom_published,
      stock_partage_ecom,
      created_by,
      has_variants,
      base_unit,
      categorie_base,
      variants,
      units,
    } = req.body;

    const image_url = req.files?.['image']?.[0] ? `/uploads/products/${req.files['image'][0].filename}` : null;
    const normalizedReference2 = normalizeOptionalReference2(reference_2);
    const fiche_technique = req.body?.fiche_technique ?? null;
    const fiche_technique_ar = req.body?.fiche_technique_ar ?? null;
    const fiche_technique_en = req.body?.fiche_technique_en ?? null;
    const fiche_technique_zh = req.body?.fiche_technique_zh ?? null;

    const requestedPrixAchat = Number(prix_achat ?? 0);
    const pgp = req.user?.role === 'PDG' ? Number(prix_gros_pourcentage ?? 15) : 15;
    const pvp = Number(prix_vente_pourcentage ?? 0);

    const isService = est_service === 'true' || est_service === true || est_service === '1' || est_service === 1;
    const isNonStockable = non_stockable === 'true' || non_stockable === true || non_stockable === '1' || non_stockable === 1;
    const isRappelNonCalcule = (isService || isNonStockable) && (
      rappel_non_calcule === 'true'
      || rappel_non_calcule === true
      || rappel_non_calcule === '1'
      || rappel_non_calcule === 1
    );
    const isEcomPublished = ecom_published === 'true' || ecom_published === true || ecom_published === '1' || ecom_published === 1;
    const isStockPartage = stock_partage_ecom === 'true' || stock_partage_ecom === true || stock_partage_ecom === '1' || stock_partage_ecom === 1;
    const isHasVariants = has_variants === 'true' || has_variants === true || has_variants === '1' || has_variants === 1;
    const pa = isService ? 0 : requestedPrixAchat;
    const crp = isService ? 0 : Number(cout_revient_pourcentage ?? 2);

    const obligVarRaw = req.body?.isObligatoireVariant ?? req.body?.is_obligatoire_variant;
    const isObligatoireVariant = obligVarRaw === 'true' || obligVarRaw === true || obligVarRaw === '1' || obligVarRaw === 1;
    const isObligatoireVariantEffective = isHasVariants ? isObligatoireVariant : false;

    const totalQuantite = Number((isService || isNonStockable) ? 0 : (quantite ?? 0));
    const shareQty = Number(req.body?.stock_partage_ecom_qty ?? 0);
    if (shareQty > 0 && shareQty > totalQuantite) {
      return res.status(400).json({ message: 'La quantité partagée ne peut pas dépasser la quantité totale' });
    }

    const cr = isService ? 0 : pa * (1 + crp / 100);
    const pg = pa * (1 + pgp / 100);
    const pvExplicit = prix_vente !== undefined && prix_vente !== null && prix_vente !== '' ? Number(prix_vente) : null;
    const pv = pvExplicit !== null && Number.isFinite(pvExplicit) ? pvExplicit : pa * (1 + pvp / 100);
    const pv2 = prix_vente_2 !== undefined && prix_vente_2 !== null && prix_vente_2 !== '' ? Number(prix_vente_2) : 0;

    // Variant pricing rule:
    // If product has exactly one unit and that unit is manual (facteur_isNormal=0),
    // force variants to have the same selling price as the product's effective unit price.
    let parsedUnitsForInsert = null;
    if (units) {
      try {
        const parsed = typeof units === 'string' ? JSON.parse(units) : units;
        if (Array.isArray(parsed)) parsedUnitsForInsert = parsed;
      } catch { }
    }

    const lockVariantPrixVente =
      Array.isArray(parsedUnitsForInsert) &&
      parsedUnitsForInsert.length === 1 &&
      Number(parsedUnitsForInsert?.[0]?.facteur_isNormal ?? 1) === 0;

    let lockedVariantPrixVente = null;
    if (lockVariantPrixVente) {
      const u0 = parsedUnitsForInsert?.[0] || {};
      const pvRaw = u0?.prix_vente;
      const pvNum = pvRaw === '' || pvRaw === null || pvRaw === undefined ? null : Number(pvRaw);
      const pvVal = pvNum !== null && Number.isFinite(pvNum) ? pvNum : null;
      const conv = Number(u0?.conversion_factor ?? 1);
      const convVal = Number.isFinite(conv) && conv > 0 ? conv : 1;
      lockedVariantPrixVente = pvVal !== null ? pvVal : (pv * convVal);
    }

    const now = new Date();
    const categoryIds = req.body.category_ids !== undefined
      ? parseCategoryIds(req.body.category_ids)
      : (categorie_id && Number(categorie_id) !== 0 ? parseCategoryIds([categorie_id]) : []);
    await validateProductCategories(pool, categoryIds);
    const catId = categoryIds[0] || null;

    const refusal = productPriceRefusal([
      { name: 'produit', next: { prix_vente: pv, prix_vente_2: pv2, prix_gros: pg }, cost: cr },
      ...parseFormList(variants).map((v) => {
        const next = { prix_vente: lockVariantPrixVente ? lockedVariantPrixVente : v?.prix_vente, prix_vente_2: v?.prix_vente_2 };
        const prices = resolveVariantPrices({ ...v, ...next }, {
          prix_achat: pa, cout_revient_pourcentage: crp, prix_gros_pourcentage: pgp,
        }, { isService, canEditWholesale: req.user?.role === 'PDG' });
        return { name: `variante « ${v?.variant_name || ''} »`, next: { ...next, prix_gros: prices.prix_gros }, cost: prices.cout_revient };
      }),
      ...unitPriceEntries(parsedUnitsForInsert || [], cr),
    ], req.user);
    if (refusal) return res.status(400).json(refusal);

    const [result] = await pool.query(
      `INSERT INTO products
      (prix_commercial, prix_commercial_2, designation, reference_2, designation_ar, designation_en, designation_zh, categorie_id, brand_id, quantite, kg, prix_achat, cout_revient_pourcentage, cout_revient, prix_gros_pourcentage, prix_gros, prix_vente_pourcentage, prix_vente, prix_vente_2, remise_client, remise_artisan, remise_promoteur, est_service, rappel_non_calcule, non_stockable, image_url, fiche_technique, fiche_technique_ar, fiche_technique_en, fiche_technique_zh, description, description_ar, description_en, description_zh, pourcentage_promo, ecom_published, stock_partage_ecom, stock_partage_ecom_qty, has_variants, is_obligatoire_variant, base_unit, categorie_base, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newCommercialPrices.prix_commercial,
        newCommercialPrices.prix_commercial_2,
        (designation && String(designation).trim()) || 'Sans désignation',
        normalizedReference2,
        designation_ar || null,
        designation_en || null,
        designation_zh || null,
        catId,
        brand_id ? Number(brand_id) : null,
        Number((isService || isNonStockable) ? 0 : (quantite ?? 0)),
        kg === undefined || kg === null ? null : Number(kg),
        pa,
        crp,
        cr,
        pgp,
        pg,
        pvp,
        pv,
        Number.isFinite(pv2) ? pv2 : 0,
        Number(remise_client ?? 0),
        Number(remise_artisan ?? 0),
        Number(remise_promoteur ?? 0),
        isService ? 1 : 0,
        isRappelNonCalcule ? 1 : 0,
        isNonStockable ? 1 : 0,
        image_url,
        fiche_technique,
        fiche_technique_ar,
        fiche_technique_en,
        fiche_technique_zh,
        description ?? null,
        description_ar ?? null,
        description_en ?? null,
        description_zh ?? null,
        Number(pourcentage_promo ?? 0),
        isEcomPublished ? 1 : 0,
        isStockPartage ? 1 : 0,
        shareQty,
        isHasVariants ? 1 : 0,
        isObligatoireVariantEffective ? 1 : 0,
        base_unit || 'u',
        (categorie_base === 'Professionel' || categorie_base === 'Maison') ? categorie_base : 'Maison',
        created_by ?? null,
        now,
        now,
      ]
    );

    const id = result.insertId;
    await saveProductCategories(pool, id, categoryIds);

    // Gallery
    const newGallery = req.files?.['gallery'] || [];
    if (newGallery.length > 0) {
      let pos = 0;
      for (const file of newGallery) {
        const url = `/uploads/products/${file.filename}`;
        await pool.query(
          `INSERT INTO product_images (product_id, image_url, position) VALUES (?, ?, ?)`,
          [id, url, pos++]
        );
      }
    }

    // Variants
    if (variants) {
      let parsed = [];
      try { parsed = typeof variants === 'string' ? JSON.parse(variants) : variants; } catch { }
      if (Array.isArray(parsed)) {
        // Ensure multilingual columns exist (created lazily).
        {
          const cols = ['variant_name_ar', 'variant_name_en', 'variant_name_zh'];
          for (const col of cols) {
            const [rows] = await pool.query(
              `SELECT COLUMN_NAME FROM information_schema.COLUMNS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = ?`,
              [col]
            );
            if (!rows?.length) {
              await pool.query(`ALTER TABLE product_variants ADD COLUMN ${col} VARCHAR(255) NULL`);
            }
          }
        }

        for (const v of parsed) {
          const commercial = commercialPrices(v, {}, req.user);
          const variantPrixVentePourcentage = lockVariantPrixVente ? 0 : Number(v.prix_vente_pourcentage ?? 0);
          const variantPrixVente = lockVariantPrixVente
            ? Number(lockedVariantPrixVente ?? 0)
            : Number(v.prix_vente ?? 0);
          const variantPrixVente2 = Number(v.prix_vente_2 ?? 0);
          const variantPrices = resolveVariantPrices({ ...v, prix_vente: variantPrixVente, prix_vente_2: variantPrixVente2 }, {
            prix_achat: pa, cout_revient_pourcentage: crp, prix_gros_pourcentage: pgp,
          }, { isService, canEditWholesale: req.user?.role === 'PDG' });
          await pool.query(
            `INSERT INTO product_variants (
                  product_id,
                  variant_name, variant_name_ar, variant_name_en, variant_name_zh, color_name,
                  variant_type, reference,
                  prix_achat, cout_revient, cout_revient_pourcentage,
                  prix_gros, prix_gros_pourcentage, prix_commercial, prix_commercial_2,
                  prix_vente_pourcentage, prix_vente, prix_vente_2,
                  remise_client, remise_artisan, remise_promoteur, stock_quantity,
                  created_at, updated_at
                )
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)` ,
            [
              id,
              v.variant_name,
              v.variant_name_ar || null,
              v.variant_name_en || null,
              v.variant_name_zh || null,
              normalizeVariantColorName(v),
              v.variant_type || 'Autre',
              v.reference,
              variantPrices.prix_achat,
              variantPrices.cout_revient,
              variantPrices.cout_revient_pourcentage,
              variantPrices.prix_gros,
              variantPrices.prix_gros_pourcentage,
              commercial.prix_commercial,
              commercial.prix_commercial_2,
              variantPrixVentePourcentage,
              variantPrixVente,
              variantPrixVente2,
              Number(v.remise_client ?? 0),
              Number(v.remise_artisan ?? 0),
              Number(v.remise_promoteur ?? 0),
              Number(v.stock_quantity ?? 0),
              now,
              now,
            ]
          );
        }
      }
    }

    // Units
    if (Array.isArray(parsedUnitsForInsert)) {
      for (const u of parsedUnitsForInsert) {
        const pvRaw = u?.prix_vente;
        const pvNum = pvRaw === '' || pvRaw === null || pvRaw === undefined ? null : Number(pvRaw);
        const pvVal = pvNum !== null && Number.isFinite(pvNum) ? pvNum : null;
        // Normalize flag: presence of an explicit unit selling price => manual override (0), otherwise auto (1).
        const pv2Raw = u?.prix_vente_2;
        const pv2Val = pv2Raw == null || pv2Raw === '' ? null : Number(pv2Raw);
        const facteur_isNormal = pvVal === null ? 1 : 0;
        await pool.query(
          `INSERT INTO product_units (product_id, unit_name, conversion_factor, prix_vente, prix_vente_2, facteur_isNormal, is_default, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, u.unit_name, Number(u.conversion_factor), pvVal, pv2Val, facteur_isNormal, u.is_default ? 1 : 0, now, now]
        );
      }
    }

    // Return created product (basic payload)
    const [row] = await pool.query(
      `SELECT p.*, c.nom as categorie_nom, b.id as b_id, b.nom as b_nom, b.image_url as b_image_url
       FROM products p
       LEFT JOIN categories c ON p.categorie_id = c.id
       LEFT JOIN brands b ON p.brand_id = b.id
       WHERE p.id = ?`,
      [id]
    );
    const r = row[0];
    const [gallery] = await pool.query('SELECT * FROM product_images WHERE product_id = ? ORDER BY position ASC', [id]);
    const [vars] = await pool.query('SELECT * FROM product_variants WHERE product_id = ? AND COALESCE(is_deleted, 0) = 0', [id]);
    const [unts] = await pool.query('SELECT * FROM product_units WHERE product_id = ?', [id]);

    return res.json({
      id: r.id,
      reference: String(r.id),
      reference_2: r.reference_2 ?? null,
      designation: r.designation,
      categorie_id: r.categorie_id || 0,
      category_ids: ((await loadProductCategories(pool, [id])).get(id) || []).map(c => c.id),
      categorie: r.categorie_id ? { id: r.categorie_id, nom: r.categorie_nom } : undefined,
      brand: r.b_id ? { id: r.b_id, nom: r.b_nom, image_url: r.b_image_url } : undefined,
      quantite: Number(r.quantite),
      kg: r.kg !== null && r.kg !== undefined ? Number(r.kg) : null,
      prix_achat: Number(r.prix_achat),
      cout_revient_pourcentage: Number(r.cout_revient_pourcentage),
      cout_revient: Number(r.cout_revient),
      prix_gros_pourcentage: Number(r.prix_gros_pourcentage),
      prix_gros: Number(r.prix_gros),
        ...commercialPrices({}, r, { role: 'PDG' }),
      prix_vente_pourcentage: Number(r.prix_vente_pourcentage),
      prix_vente: Number(r.prix_vente),
      prix_vente_2: Number(r.prix_vente_2 ?? 0),
      prix_vente_3: calculateSalePrice3(Number(r.prix_vente_2 ?? 0)),
      est_service: !!r.est_service,
      rappel_non_calcule: !!r.rappel_non_calcule,
      non_stockable: !!r.non_stockable,
      image_url: r.image_url,
      gallery,
      remise_client: Number(r.remise_client ?? 0),
      remise_artisan: Number(r.remise_artisan ?? 0),
      remise_promoteur: Number(r.remise_promoteur ?? 0),
      fiche_technique: r.fiche_technique,
      fiche_technique_ar: r.fiche_technique_ar,
      fiche_technique_en: r.fiche_technique_en,
      fiche_technique_zh: r.fiche_technique_zh,
      description: r.description,
      pourcentage_promo: Number(r.pourcentage_promo ?? 0),
      ecom_published: !!r.ecom_published,
      stock_partage_ecom: !!r.stock_partage_ecom,
      stock_partage_ecom_qty: Number(r.stock_partage_ecom_qty ?? 0),
      created_by: r.created_by,
      updated_by: r.updated_by,
      created_at: r.created_at,
      updated_at: r.updated_at,
      has_variants: !!r.has_variants,
      base_unit: r.base_unit,
      categorie_base: r.categorie_base,
      variants: vars.map(v => ({
        ...v,
        prix_achat: Number(v.prix_achat),
        cout_revient: Number(v.cout_revient),
        cout_revient_pourcentage: Number(v.cout_revient_pourcentage),
        prix_gros: Number(v.prix_gros),
        ...commercialPrices({}, v, { role: 'PDG' }),
        prix_gros_pourcentage: Number(v.prix_gros_pourcentage),
        prix_vente_pourcentage: Number(v.prix_vente_pourcentage),
        prix_vente: Number(v.prix_vente),
        prix_vente_2: Number(v.prix_vente_2 ?? 0),
        prix_vente_3: calculateSalePrice3(Number(v.prix_vente_2 ?? 0)),
        stock_quantity: Number(v.stock_quantity),
        remise_client: Number(v.remise_client ?? 0),
        remise_artisan: Number(v.remise_artisan ?? 0),
        remise_promoteur: Number(v.remise_promoteur ?? 0),
      })),
      units: unts.map(u => ({
        ...u,
        conversion_factor: Number(u.conversion_factor),
        prix_vente: u.prix_vente === null || u.prix_vente === undefined ? null : Number(u.prix_vente),
        prix_vente_2: u.prix_vente_2 == null ? null : Number(u.prix_vente_2),
        facteur_isNormal: u.facteur_isNormal === null || u.facteur_isNormal === undefined ? 1 : Number(u.facteur_isNormal) ? 1 : 0,
        is_default: !!u.is_default,
      })),
    });
  } catch (err) { next(err); }
});

// Quantity changes from legacy forms share the Stock page's atomic lot correction.
async function correctFormStock(productId, variantId, target, before, user) {
  if (Math.abs(Number(target) - Number(before)) < 1e-10) return;
  if (!['PDG', 'ManagerPlus'].includes(user?.role)) {
    throw new StockAdjustmentError(403, 'Seuls le PDG et ManagerPlus peuvent corriger le stock');
  }
  const connection = await pool.getConnection();
  try {
    await ensureStockAdjustmentLog(connection);
    await connection.beginTransaction();
    const [[row]] = variantId
      ? await connection.query('SELECT stock_quantity quantity FROM product_variants WHERE id=? AND product_id=? FOR UPDATE', [variantId, productId])
      : await connection.query('SELECT quantite quantity FROM products WHERE id=? FOR UPDATE', [productId]);
    if (!row || Math.abs(Number(row.quantity) - Number(before)) > 1e-9) {
      throw new StockAdjustmentError(409, 'Le stock a changé. Rechargez le produit avant de corriger sa quantité.');
    }
    await adjustStockToTarget(connection, { productId, variantId, quantite: target,
      motif: 'Correction depuis la fiche produit', employeeId: user?.id ?? null });
    await connection.commit();
  } catch (error) { await connection.rollback(); throw error; }
  finally { connection.release(); }
}

// Update a product (basic fields + optional image/gallery). Variants/units are synced if provided.
router.put('/:id', upload.fields([
  { name: 'image', maxCount: 1 },
  { name: 'gallery', maxCount: 10 }
]), async (req, res, next) => {
  try {
    await validateProductUploadFiles(req.files);
    await ensureProductsColumns();
    const id = Number(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({ message: 'ID invalide' });
    }

    const [existRows] = await pool.query('SELECT * FROM products WHERE id = ?', [id]);
    if (!existRows.length) return res.status(404).json({ message: 'Produit introuvable' });
    const existing = existRows[0];
    const newCommercialPrices = commercialPrices(req.body, existing, req.user);
    validateCommercialVariantPrices(req.body?.variants, req.user);
    const canEditCoutRevient = req.user?.role === 'PDG';

    const {
      designation,
      reference_2,
      designation_ar,
      designation_en,
      designation_zh,
      categorie_id,
      brand_id,
      quantite,
      kg,
      prix_achat,
      cout_revient_pourcentage,
      prix_gros_pourcentage,
      prix_vente_pourcentage,
      prix_vente,
      prix_vente_2,
      remise_client,
      remise_artisan,
      remise_promoteur,
      est_service,
      rappel_non_calcule,
      non_stockable,
      description,
      description_ar,
      description_en,
      description_zh,
      pourcentage_promo,
      ecom_published,
      stock_partage_ecom,
      stock_partage_ecom_qty,
      updated_by,
      has_variants,
      is_obligatoire_variant,
      base_unit,
      categorie_base,
      fiche_technique,
      fiche_technique_ar,
      fiche_technique_en,
      fiche_technique_zh,
      delete_main_image,
      deleted_gallery_ids: deletedGalleryIdsRaw,
      variants: variantsJson,
      units: unitsJson,
    } = req.body;

    const now = new Date();
    let deletedGalleryIds = [];
    if (deletedGalleryIdsRaw !== undefined && deletedGalleryIdsRaw !== null && deletedGalleryIdsRaw !== '') {
      try {
        const parsed = typeof deletedGalleryIdsRaw === 'string'
          ? JSON.parse(deletedGalleryIdsRaw)
          : deletedGalleryIdsRaw;
        if (!Array.isArray(parsed)) throw new Error('not an array');
        deletedGalleryIds = parsed
          .map((value) => Number(value))
          .filter((value) => Number.isFinite(value) && value > 0);
      } catch {
        return res.status(400).json({ message: 'deleted_gallery_ids invalide' });
      }
    }

    // Determine booleans
    const isService = (est_service !== undefined)
      ? (est_service === 'true' || est_service === true || est_service === '1' || est_service === 1)
      : !!existing.est_service;
    const isNonStockable = (non_stockable !== undefined)
      ? (non_stockable === 'true' || non_stockable === true || non_stockable === '1' || non_stockable === 1)
      : !!existing.non_stockable;
    const isRappelNonCalcule = (isService || isNonStockable) && (
      rappel_non_calcule !== undefined
        ? (
          rappel_non_calcule === 'true'
          || rappel_non_calcule === true
          || rappel_non_calcule === '1'
          || rappel_non_calcule === 1
        )
        : !!existing.rappel_non_calcule
    );
    const isEcomPublished = (ecom_published !== undefined)
      ? (ecom_published === 'true' || ecom_published === true || ecom_published === '1' || ecom_published === 1)
      : !!existing.ecom_published;
    const isStockPartage = (stock_partage_ecom !== undefined)
      ? (stock_partage_ecom === 'true' || stock_partage_ecom === true || stock_partage_ecom === '1' || stock_partage_ecom === 1)
      : !!existing.stock_partage_ecom;
    const isHasVariants = (has_variants !== undefined)
      ? (has_variants === 'true' || has_variants === true || has_variants === '1' || has_variants === 1)
      : !!existing.has_variants;

    const obligVarRaw = req.body?.isObligatoireVariant ?? is_obligatoire_variant;
    const isObligatoireVariant = (obligVarRaw !== undefined)
      ? (obligVarRaw === 'true' || obligVarRaw === true || obligVarRaw === '1' || obligVarRaw === 1)
      : !!existing.is_obligatoire_variant;

    // Quantity, share
    const newQuantite = (quantite !== undefined && quantite !== null && quantite !== '')
      ? Number((isService || isNonStockable) ? 0 : quantite)
      : Number((isService || isNonStockable) ? 0 : existing.quantite);
    const shareQty = (stock_partage_ecom_qty !== undefined && stock_partage_ecom_qty !== null && stock_partage_ecom_qty !== '')
      ? Number(stock_partage_ecom_qty)
      : Number(existing.stock_partage_ecom_qty ?? 0);
    // Only a real share is checked (0 shared is always fine, even when the stock is
    // negative), against the stock the Stock page shows: the sum of active lots, or
    // the catalogue quantity when there is none.
    if (shareQty > 0) {
      const [[lots]] = await pool.query(
        `SELECT COUNT(*) n, SUM(ps.quantite) total FROM product_snapshot ps
          WHERE ps.product_id = ? AND ps.variant_id IS NULL AND ${stockSnapshotEligibilitySql('ps')}`,
        [id]
      );
      const shownStock = Number(lots?.n) > 0 ? Number(lots.total) : newQuantite;
      if (shareQty > Math.max(newQuantite, shownStock)) {
        return res.status(400).json({
          message: `La quantité partagée sur l'e-commerce (${shareQty}) ne peut pas dépasser le stock (${Math.max(newQuantite, shownStock)}). Baissez la quantité partagée ou corrigez le stock d'abord.`,
        });
      }
    }

    // Pricing
    const pa = isService ? 0 : ((prix_achat !== undefined && prix_achat !== null && prix_achat !== '') ? Number(prix_achat) : Number(existing.prix_achat ?? 0));
    const crp = isService ? 0 : (canEditCoutRevient && cout_revient_pourcentage !== undefined && cout_revient_pourcentage !== null && cout_revient_pourcentage !== ''
      ? Math.max(0,Number(cout_revient_pourcentage))
      : Math.max(0,Number(existing.cout_revient_pourcentage ?? 0)));
    const pgp = (req.user?.role === 'PDG' && prix_gros_pourcentage !== undefined && prix_gros_pourcentage !== null && prix_gros_pourcentage !== '') ? Number(prix_gros_pourcentage) : Number(existing.prix_gros_pourcentage ?? 0);
    const pvp = (prix_vente_pourcentage !== undefined && prix_vente_pourcentage !== null && prix_vente_pourcentage !== '') ? Number(prix_vente_pourcentage) : Number(existing.prix_vente_pourcentage ?? 0);
    const cr = isService ? 0 : (canEditCoutRevient || !(Number(existing.cout_revient) > 0))
      ? pa * (1 + crp / 100)
      : normalizePurchaseCost(pa,existing.cout_revient,crp).cost;
    const pg = req.user?.role === 'PDG' ? pa * (1 + pgp / 100) : Number(existing.prix_gros ?? 0);
    const pvExplicit = (prix_vente !== undefined && prix_vente !== null && prix_vente !== '') ? Number(prix_vente) : null;
    const pv = (pvExplicit !== null && Number.isFinite(pvExplicit)) ? pvExplicit : pa * (1 + pvp / 100);
    const pv2 = (prix_vente_2 !== undefined && prix_vente_2 !== null && prix_vente_2 !== '') ? Number(prix_vente_2) : Number(existing.prix_vente_2 ?? 0);

    // Variant pricing rule:
    // If (desired OR current) units are exactly 1 and it's manual (facteur_isNormal=0),
    // force variants prix_vente to the product effective unit price.
    const computeVariantPriceLock = (unitsArr) => {
      if (!Array.isArray(unitsArr) || unitsArr.length !== 1) return { lock: false, forcedPrixVente: null };
      const u0 = unitsArr[0] || {};
      const flag = Number(u0?.facteur_isNormal ?? 1);
      const pvRaw = u0?.prix_vente;
      const pvNum = pvRaw === '' || pvRaw === null || pvRaw === undefined ? null : Number(pvRaw);
      const pvVal = pvNum !== null && Number.isFinite(pvNum) ? pvNum : null;
      const isManual = flag === 0;
      if (!isManual) return { lock: false, forcedPrixVente: null };
      const conv = Number(u0?.conversion_factor ?? 1);
      const convVal = Number.isFinite(conv) && conv > 0 ? conv : 1;
      const forced = pvVal !== null ? pvVal : (pv * convVal);
      return { lock: true, forcedPrixVente: forced };
    };

    let lockVariantPrixVente = false;
    let lockedVariantPrixVente = null;
    if (unitsJson !== undefined) {
      let parsedUnits = [];
      try { parsedUnits = typeof unitsJson === 'string' ? JSON.parse(unitsJson) : unitsJson; } catch { }
      const r = computeVariantPriceLock(parsedUnits);
      lockVariantPrixVente = r.lock;
      lockedVariantPrixVente = r.forcedPrixVente;
    } else {
      // No new units sent => decide based on current DB units
      const [dbUnits] = await pool.query(
        'SELECT prix_vente, facteur_isNormal, conversion_factor FROM product_units WHERE product_id = ? ORDER BY id ASC',
        [id]
      );
      const r = computeVariantPriceLock(dbUnits);
      lockVariantPrixVente = r.lock;
      lockedVariantPrixVente = r.forcedPrixVente;
    }

    const categoryIds = req.body.category_ids !== undefined
      ? parseCategoryIds(req.body.category_ids)
      : categorie_id !== undefined && Number(categorie_id) !== Number(existing.categorie_id)
        ? (Number(categorie_id) === 0 || categorie_id === null || categorie_id === '' ? [] : parseCategoryIds([categorie_id]))
        : undefined;
    if (categoryIds !== undefined) await validateProductCategories(pool, categoryIds);

    // Checked before the first write, so a refusal changes nothing.
    if (req.user?.role !== 'PDG') {
      const purchaseRaised = pa > Number(existing.prix_achat ?? 0);
      const [variantRows] = variantsJson === undefined ? [[]] : await pool.query(
        'SELECT id, prix_achat, cout_revient, cout_revient_pourcentage, prix_vente, prix_vente_2, prix_gros, prix_gros_pourcentage FROM product_variants WHERE product_id = ?', [id]
      );
      const [unitRows] = await pool.query(
        'SELECT id, unit_name, conversion_factor, is_default, prix_vente, prix_vente_2 FROM product_units WHERE product_id = ?', [id]
      );
      const refusal = productPriceRefusal([
        { name: 'produit', next: { prix_vente: pv, prix_vente_2: pv2, prix_gros: pg }, cost: cr, before: existing, costRaised: purchaseRaised },
        ...parseFormList(variantsJson).map((v) => {
          const before = variantRows.find((row) => Number(row.id) === Number(v?.id)) || null;
          const next = { prix_vente: lockVariantPrixVente ? lockedVariantPrixVente : v?.prix_vente, prix_vente_2: v?.prix_vente_2 };
          const prices = resolveVariantPrices({ ...v, ...next }, {
            prix_achat: pa, cout_revient_pourcentage: crp, prix_gros_pourcentage: pgp,
          }, { isService, existing: before, canEditCost: canEditCoutRevient, canEditWholesale: false });
          return { name: `variante « ${v?.variant_name || ''} »`, next: { ...next, prix_gros: prices.prix_gros }, cost: prices.cout_revient,
            before, costRaised: before != null && prices.prix_achat > Number(before.prix_achat ?? 0) };
        }),
        ...unitPriceEntries(unitsJson === undefined ? unitRows : parseFormList(unitsJson), cr, purchaseRaised, unitRows),
      ], req.user);
      if (refusal) return res.status(400).json(refusal);
    }

    // Image handling
    const newImage = req.files?.['image']?.[0];
    const shouldDeleteMainImage = delete_main_image === 'true' || delete_main_image === true || delete_main_image === '1' || delete_main_image === 1;
    const image_url_val = newImage
      ? `/uploads/products/${newImage.filename}`
      : shouldDeleteMainImage
        ? null
        : existing.image_url;

    // Compute other fields
    const payload = {
      ...newCommercialPrices,
      designation: (designation !== undefined) ? ((String(designation).trim()) || 'Sans désignation') : existing.designation,
      reference_2: reference_2 !== undefined ? normalizeOptionalReference2(reference_2) : existing.reference_2,
      designation_ar: (designation_ar !== undefined) ? designation_ar : existing.designation_ar,
      designation_en: (designation_en !== undefined) ? designation_en : existing.designation_en,
      designation_zh: (designation_zh !== undefined) ? designation_zh : existing.designation_zh,
      brand_id: (brand_id !== undefined && brand_id !== null && brand_id !== '') ? Number(brand_id) : existing.brand_id,
      ...(isService || isNonStockable ? { quantite: newQuantite } : {}),
      kg: (kg === undefined || kg === null || kg === '') ? existing.kg : Number(kg),
      prix_achat: pa,
      cout_revient_pourcentage: crp,
      cout_revient: cr,
      prix_gros_pourcentage: pgp,
      prix_gros: pg,
      prix_vente_pourcentage: pvp,
      prix_vente: pv,
      prix_vente_2: Number.isFinite(pv2) ? pv2 : 0,
      remise_client: (remise_client !== undefined && remise_client !== null && remise_client !== '') ? Number(remise_client) : Number(existing.remise_client ?? 0),
      remise_artisan: (remise_artisan !== undefined && remise_artisan !== null && remise_artisan !== '') ? Number(remise_artisan) : Number(existing.remise_artisan ?? 0),
      remise_promoteur: (remise_promoteur !== undefined && remise_promoteur !== null && remise_promoteur !== '') ? Number(remise_promoteur) : Number(existing.remise_promoteur ?? 0),
      est_service: isService ? 1 : 0,
      rappel_non_calcule: isRappelNonCalcule ? 1 : 0,
      non_stockable: isNonStockable ? 1 : 0,
      image_url: image_url_val,
      fiche_technique: (fiche_technique !== undefined) ? fiche_technique : existing.fiche_technique,
      fiche_technique_ar: (fiche_technique_ar !== undefined) ? fiche_technique_ar : existing.fiche_technique_ar,
      fiche_technique_en: (fiche_technique_en !== undefined) ? fiche_technique_en : existing.fiche_technique_en,
      fiche_technique_zh: (fiche_technique_zh !== undefined) ? fiche_technique_zh : existing.fiche_technique_zh,
      description: (description !== undefined) ? description : existing.description,
      description_ar: (description_ar !== undefined) ? description_ar : existing.description_ar,
      description_en: (description_en !== undefined) ? description_en : existing.description_en,
      description_zh: (description_zh !== undefined) ? description_zh : existing.description_zh,
      pourcentage_promo: (pourcentage_promo !== undefined && pourcentage_promo !== null && pourcentage_promo !== '') ? Number(pourcentage_promo) : Number(existing.pourcentage_promo ?? 0),
      ecom_published: isEcomPublished ? 1 : 0,
      stock_partage_ecom: isStockPartage ? 1 : 0,
      stock_partage_ecom_qty: shareQty,
      has_variants: isHasVariants ? 1 : 0,
      is_obligatoire_variant: (isHasVariants && isObligatoireVariant) ? 1 : 0,
      base_unit: (base_unit !== undefined && base_unit !== null && base_unit !== '') ? base_unit : (existing.base_unit || 'u'),
      categorie_base: (categorie_base === 'Professionel' || categorie_base === 'Maison') ? categorie_base : (existing.categorie_base || 'Maison'),
      updated_by: updated_by ?? existing.updated_by,
      updated_at: now,
    };

    // Build SQL dynamically to avoid overriding unspecified fields
    const fields = Object.keys(payload);
    const setClause = fields.map(f => `${f} = ?`).join(', ');
    const values = fields.map(f => payload[f]);
    values.push(id);
    await pool.query(`UPDATE products SET ${setClause} WHERE id = ?`, values);
    if (categoryIds !== undefined) await saveProductCategories(pool, id, categoryIds);
    if (!isService && !isNonStockable && !isHasVariants && quantite !== undefined && quantite !== null && quantite !== '') {
      await correctFormStock(id, null, newQuantite, existing.quantite, req.user);
    }

    // A product can be converted to a service without resending its variants.
    // Clear every historical cost source immediately so later calculations
    // cannot recover a stale value from a variant or snapshot.
    if (isService) {
      await pool.query(
        'UPDATE product_variants SET prix_achat = 0, cout_revient = 0, cout_revient_pourcentage = 0 WHERE product_id = ?',
        [id]
      );
      if (await hasProductSnapshotTable()) {
        await pool.query(
          'UPDATE product_snapshot SET prix_achat = 0, cout_revient = 0, cout_revient_pourcentage = 0 WHERE product_id = ?',
          [id]
        );
      }
    }

    if (existing.image_url && existing.image_url !== image_url_val) {
      await deleteProductUploadIfUnreferenced(existing.image_url);
    }

    // Variants + Units (optional sync) 
    // If the client sends these fields, treat them as the desired state and sync DB accordingly.
    if (variantsJson !== undefined) {
      let parsed = [];
      try { parsed = typeof variantsJson === 'string' ? JSON.parse(variantsJson) : variantsJson; } catch { }
      if (Array.isArray(parsed)) {
        const [existingVariantRows] = await pool.query(
          'SELECT id, stock_quantity, prix_achat, cout_revient, cout_revient_pourcentage, prix_gros, prix_gros_pourcentage, prix_commercial, prix_commercial_2 FROM product_variants WHERE product_id = ?',
          [id]
        );
        const existingVariantsById = new Map(
          existingVariantRows.map((row) => [Number(row.id), row])
        );
        // Ensure multilingual columns exist (created lazily).
        {
          const cols = ['variant_name_ar', 'variant_name_en', 'variant_name_zh'];
          for (const col of cols) {
            const [rows] = await pool.query(
              `SELECT COLUMN_NAME FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = ?`,
              [col]
            );
            if (!rows?.length) {
              await pool.query(`ALTER TABLE product_variants ADD COLUMN ${col} VARCHAR(255) NULL`);
            }
          }
        }

        const desiredIds = parsed
          .map(v => Number(v?.id ?? 0))
          .filter(n => Number.isFinite(n) && n > 0);

        if (parsed.length === 0) {
          await pool.query(
            'UPDATE product_variants SET is_deleted = 1, updated_at = ? WHERE product_id = ?',
            [now, id]
          );
        } else {
          if (desiredIds.length > 0) {
            await pool.query(
              'UPDATE product_variants SET is_deleted = 1, updated_at = ? WHERE product_id = ? AND id NOT IN (?)',
              [now, id, desiredIds]
            );
          } else {
            // All variants are new (no IDs) => soft-delete any existing variants.
            await pool.query(
              'UPDATE product_variants SET is_deleted = 1, updated_at = ? WHERE product_id = ?',
              [now, id]
            );
          }

          for (const v of parsed) {
            const variantId = Number(v?.id ?? 0);
            const existingVariant = existingVariantsById.get(variantId);
            const variantPrixVentePourcentage = lockVariantPrixVente ? 0 : Number(v?.prix_vente_pourcentage ?? 0);
            const variantPrixVente = lockVariantPrixVente
              ? Number(lockedVariantPrixVente ?? 0)
              : Number(v?.prix_vente ?? 0);
            const variantPrixVente2 = Number(v?.prix_vente_2 ?? 0);
            const variantPrices = resolveVariantPrices({ ...v, prix_vente: variantPrixVente, prix_vente_2: variantPrixVente2 }, {
              prix_achat: pa, cout_revient_pourcentage: crp, prix_gros_pourcentage: pgp,
            }, { isService, existing: existingVariant, canEditCost: canEditCoutRevient, canEditWholesale: req.user?.role === 'PDG' });
            const commercial = commercialPrices(v, existingVariant, req.user);
            const payloadVals = [
              v?.variant_name,
              v?.variant_name_ar || null,
              v?.variant_name_en || null,
              v?.variant_name_zh || null,
              normalizeVariantColorName(v),
              v?.variant_type || 'Autre',
              v?.reference,
              variantPrices.prix_achat,
              variantPrices.cout_revient,
              variantPrices.cout_revient_pourcentage,
              variantPrices.prix_gros,
              variantPrices.prix_gros_pourcentage,
              commercial.prix_commercial,
              commercial.prix_commercial_2,
              variantPrixVentePourcentage,
              variantPrixVente,
              variantPrixVente2,
              Number(v?.remise_client ?? 0),
              Number(v?.remise_artisan ?? 0),
              Number(v?.remise_promoteur ?? 0),
              existingVariant ? Number(existingVariant.stock_quantity) : Number(v?.stock_quantity ?? 0),
            ];

            if (variantId && Number.isFinite(variantId)) {
              const [updated] = await pool.query(
                `UPDATE product_variants
                 SET variant_name = ?, variant_name_ar = ?, variant_name_en = ?, variant_name_zh = ?, color_name = ?,
                     variant_type = ?, reference = ?,
                     prix_achat = ?, cout_revient = ?, cout_revient_pourcentage = ?,
                     prix_gros = ?, prix_gros_pourcentage = ?, prix_commercial = ?, prix_commercial_2 = ?,
                     prix_vente_pourcentage = ?, prix_vente = ?, prix_vente_2 = ?,
                     remise_client = ?, remise_artisan = ?, remise_promoteur = ?,
                     is_deleted = 0,
                     updated_at = ?
                 WHERE id = ? AND product_id = ?`,
                [...payloadVals.slice(0, -1), now, variantId, id]
              );

              if (updated?.affectedRows > 0 && existingVariant && !isService && !isNonStockable && v?.stock_quantity !== undefined) {
                await correctFormStock(id, variantId, v.stock_quantity, existingVariant.stock_quantity, req.user);
              }

              // If the provided ID doesn't belong to this product, fall back to insert.
              if (!(updated && updated.affectedRows > 0)) {
                await pool.query(
                  `INSERT INTO product_variants (
                    product_id,
                    variant_name, variant_name_ar, variant_name_en, variant_name_zh, color_name,
                    variant_type, reference,
                    prix_achat, cout_revient, cout_revient_pourcentage,
                    prix_gros, prix_gros_pourcentage, prix_commercial, prix_commercial_2,
                    prix_vente_pourcentage, prix_vente, prix_vente_2,
                    remise_client, remise_artisan, remise_promoteur, stock_quantity,
                    is_deleted, created_at, updated_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)` ,
                  [id, ...payloadVals, now, now]
                );
              }
            } else {
              await pool.query(
                `INSERT INTO product_variants (
                  product_id,
                  variant_name, variant_name_ar, variant_name_en, variant_name_zh, color_name,
                  variant_type, reference,
                  prix_achat, cout_revient, cout_revient_pourcentage,
                  prix_gros, prix_gros_pourcentage, prix_commercial, prix_commercial_2,
                  prix_vente_pourcentage, prix_vente, prix_vente_2,
                  remise_client, remise_artisan, remise_promoteur, stock_quantity,
                  is_deleted, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)` ,
                [id, ...payloadVals, now, now]
              );
            }
          }
        }
      }
    }

    if (unitsJson !== undefined) {
      let parsed = [];
      try { parsed = typeof unitsJson === 'string' ? JSON.parse(unitsJson) : unitsJson; } catch { }
      if (Array.isArray(parsed)) {
        const desiredIds = parsed
          .map(u => Number(u?.id ?? 0))
          .filter(n => Number.isFinite(n) && n > 0);

        if (parsed.length === 0) {
          await pool.query('DELETE FROM product_units WHERE product_id = ?', [id]);
        } else {
          if (desiredIds.length > 0) {
            await pool.query(
              'DELETE FROM product_units WHERE product_id = ? AND id NOT IN (?)',
              [id, desiredIds]
            );
          } else {
            await pool.query('DELETE FROM product_units WHERE product_id = ?', [id]);
          }

          for (const u of parsed) {
            const unitId = Number(u?.id ?? 0);
            const pvRaw = u?.prix_vente;
            const pvNum = pvRaw === '' || pvRaw === null || pvRaw === undefined ? null : Number(pvRaw);
            const pvVal = pvNum !== null && Number.isFinite(pvNum) ? pvNum : null;
            // Normalize flag: presence of an explicit unit selling price => manual override (0), otherwise auto (1).
            const pv2Raw = u?.prix_vente_2;
            const pv2Val = pv2Raw == null || pv2Raw === '' ? null : Number(pv2Raw);
            const facteur_isNormal = pvVal === null ? 1 : 0;
            const unitVals = [
              u?.unit_name,
              Number(u?.conversion_factor ?? 0),
              pvVal,
              pv2Val,
              facteur_isNormal,
              u?.is_default ? 1 : 0,
            ];

            if (unitId && Number.isFinite(unitId)) {
              const [updated] = await pool.query(
                `UPDATE product_units
                 SET unit_name = ?, conversion_factor = ?, prix_vente = ?, prix_vente_2 = ?, facteur_isNormal = ?, is_default = ?, updated_at = ?
                 WHERE id = ? AND product_id = ?`,
                [...unitVals, now, unitId, id]
              );
              if (!(updated && updated.affectedRows > 0)) {
                await pool.query(
                  `INSERT INTO product_units (product_id, unit_name, conversion_factor, prix_vente, prix_vente_2, facteur_isNormal, is_default, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                  [id, ...unitVals, now, now]
                );
              }
            } else {
              await pool.query(
                `INSERT INTO product_units (product_id, unit_name, conversion_factor, prix_vente, prix_vente_2, facteur_isNormal, is_default, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [id, ...unitVals, now, now]
              );
            }
          }
        }
      }
    }

    // Delete selected existing gallery images, scoped to this product.
    if (deletedGalleryIds.length > 0) {
      const [imagesToDelete] = await pool.query(
        'SELECT id, image_url FROM product_images WHERE product_id = ? AND id IN (?)',
        [id, deletedGalleryIds]
      );
      if (imagesToDelete.length > 0) {
        await pool.query(
          'DELETE FROM product_images WHERE product_id = ? AND id IN (?)',
          [id, imagesToDelete.map((image) => image.id)]
        );
        for (const image of imagesToDelete) {
          await deleteProductUploadIfUnreferenced(image.image_url);
        }
      }
    }

    // Append any new gallery images with incremental positions
    const newGallery = req.files?.['gallery'] || [];
    if (newGallery.length > 0) {
      const [posRow] = await pool.query('SELECT COALESCE(MAX(position), -1) as maxpos FROM product_images WHERE product_id = ?', [id]);
      let pos = Number(posRow[0]?.maxpos ?? -1) + 1;
      for (const file of newGallery) {
        const url = `/uploads/products/${file.filename}`;
        await pool.query(
          `INSERT INTO product_images (product_id, image_url, position) VALUES (?, ?, ?)`,
          [id, url, pos++]
        );
      }
    }

    // Return the updated product in the same shape as GET /:id
    const [rows] = await pool.query(`
      SELECT p.*, b.id as b_id, b.nom as b_nom, b.image_url as b_image_url,
      c.id as c_id, c.nom as c_nom
      FROM products p 
      LEFT JOIN brands b ON p.brand_id = b.id
      LEFT JOIN categories c ON p.categorie_id = c.id
      WHERE p.id = ?
    `, [id]);
    const r = rows[0];
    if (!r) return res.status(404).json({ message: 'Produit introuvable' });

    const [variants] = await pool.query('SELECT * FROM product_variants WHERE product_id = ? AND COALESCE(is_deleted, 0) = 0', [id]);
    const variantIds = variants.map(v => v.id);
    let variantGalleriesById = {};
    if (variantIds.length > 0) {
      const [vimgs] = await pool.query(
        `SELECT * FROM variant_images WHERE variant_id IN (?) ORDER BY position ASC`,
        [variantIds]
      );
      for (const img of vimgs) {
        if (!variantGalleriesById[img.variant_id]) variantGalleriesById[img.variant_id] = [];
        variantGalleriesById[img.variant_id].push(img);
      }
    }
    const [units] = await pool.query('SELECT * FROM product_units WHERE product_id = ?', [id]);
    const [gallery] = await pool.query('SELECT * FROM product_images WHERE product_id = ? ORDER BY position ASC', [id]);

    res.json({
      id: r.id,
      reference: String(r.id),
      reference_2: r.reference_2 ?? null,
      designation: r.designation,
      categorie_id: r.categorie_id || 0,
      category_ids: ((await loadProductCategories(pool, [id])).get(id) || []).map(c => c.id),
      categorie: r.c_id ? { id: r.c_id, nom: r.c_nom } : undefined,
      cout_revient_pourcentage: Number(r.cout_revient_pourcentage),
      cout_revient: Number(r.cout_revient),
      prix_gros_pourcentage: Number(r.prix_gros_pourcentage),
      prix_gros: Number(r.prix_gros),
        ...commercialPrices({}, r, { role: 'PDG' }),
      prix_vente_pourcentage: Number(r.prix_vente_pourcentage),
      prix_vente: Number(r.prix_vente),
      prix_vente_2: Number(r.prix_vente_2 ?? 0),
      prix_vente_3: calculateSalePrice3(Number(r.prix_vente_2 ?? 0)),
      est_service: !!r.est_service,
      rappel_non_calcule: !!r.rappel_non_calcule,
      image_url: r.image_url,
      gallery: gallery,
      remise_client: Number(r.remise_client ?? 0),
      remise_artisan: Number(r.remise_artisan ?? 0),
      remise_promoteur: Number(r.remise_promoteur ?? 0),
      fiche_technique: r.fiche_technique,
      fiche_technique_ar: r.fiche_technique_ar,
      fiche_technique_en: r.fiche_technique_en,
      fiche_technique_zh: r.fiche_technique_zh,
      description: r.description,
      pourcentage_promo: Number(r.pourcentage_promo ?? 0),
      ecom_published: !!r.ecom_published,
      stock_partage_ecom: !!r.stock_partage_ecom,
      created_by: r.created_by,
      updated_by: r.updated_by,
      created_at: r.created_at,
      updated_at: r.updated_at,
      has_variants: !!r.has_variants,
      base_unit: r.base_unit,
      categorie_base: r.categorie_base,
      variants: variants.map(v => ({
        ...v,
        prix_achat: Number(v.prix_achat),
        cout_revient: Number(v.cout_revient),
        cout_revient_pourcentage: Number(v.cout_revient_pourcentage),
        prix_gros: Number(v.prix_gros),
        ...commercialPrices({}, v, { role: 'PDG' }),
        prix_gros_pourcentage: Number(v.prix_gros_pourcentage),
        prix_vente_pourcentage: Number(v.prix_vente_pourcentage),
        prix_vente: Number(v.prix_vente),
        stock_quantity: Number(v.stock_quantity),
        image_url: v.image_url,
        remise_client: Number(v.remise_client ?? 0),
        remise_artisan: Number(v.remise_artisan ?? 0),
        remise_promoteur: Number(v.remise_promoteur ?? 0),
        gallery: variantGalleriesById[v.id] || []
      })),
      units: units.map(u => ({
        ...u,
        conversion_factor: Number(u.conversion_factor),
        prix_vente: u.prix_vente ? Number(u.prix_vente) : null,
        prix_vente_2: u.prix_vente_2 == null ? null : Number(u.prix_vente_2),
        facteur_isNormal: u.facteur_isNormal === null || u.facteur_isNormal === undefined ? 1 : Number(u.facteur_isNormal) ? 1 : 0,
        is_default: !!u.is_default
      }))
    });
  } catch (err) { if (err instanceof StockAdjustmentError) return res.status(err.status).json({ message: err.message }); next(err); }
});

// Specific stock update endpoint
router.patch('/:id/stock', async (req, res, next) => {
  let connection;
  if (!['PDG', 'ManagerPlus'].includes(req.user?.role)) return res.status(403).json({ message: 'Seuls le PDG et ManagerPlus peuvent corriger le stock' });
  try {
    const id = Number(req.params.id);
    const { quantite, updated_by } = req.body;
    const [exists] = await pool.query('SELECT id FROM products WHERE id = ?', [id]);
    if (exists.length === 0) return res.status(404).json({ message: 'Produit introuvable' });
    connection = await pool.getConnection();
    await ensureStockAdjustmentLog(connection);
    await connection.beginTransaction();
    await adjustStockToTarget(connection, { productId: id, quantite,
      motif: req.body?.motif || 'Correction depuis la fiche produit', employeeId: req.user?.id ?? null,
      expectedCurrent: req.body?.expected_current });
    await connection.commit();
    revalidateProductIds([id]);
    const [rows] = await pool.query(`
      SELECT p.*, 
      (SELECT JSON_ARRAYAGG(JSON_OBJECT(
        'id', pi.id, 
        'image_url', pi.image_url, 
        'position', pi.position
      )) FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.position ASC) as gallery,
      c.nom as categorie_nom
      FROM products p 
      LEFT JOIN categories c ON p.categorie_id = c.id
      WHERE p.id = ?
    `, [id]);
    const r = rows[0];
    const gallery = typeof r.gallery === 'string' ? JSON.parse(r.gallery) : (r.gallery || []);
    const categories = (await loadProductCategories(pool, [id])).get(id) || [];
    res.json({ ...r, categories, gallery, reference: String(r.id) });
  } catch (err) {
    if (connection) await connection.rollback().catch(() => {});
    if (err instanceof StockAdjustmentError) return res.status(err.status).json({ message: err.message });
    next(err);
  } finally { connection?.release(); }
});

// Manual stock correction from the Stock page (PDG / ManagerPlus). The body says
// the new stock in a unit of the product; lots, catalogue and journal move together.
router.post('/:id/stock-adjustment', async (req, res, next) => {
  const role = req.user?.role;
  if (role !== 'PDG' && role !== 'ManagerPlus') {
    return res.status(403).json({ message: 'Seuls le PDG et ManagerPlus peuvent corriger le stock' });
  }
  let connection;
  try {
    const productId = Number(req.params.id);
    const variantId = req.body?.variant_id ? Number(req.body.variant_id) : null;
    const unitId = req.body?.unit_id ? Number(req.body.unit_id) : null;
    if (!Number.isInteger(productId) || productId <= 0) return res.status(400).json({ message: 'Produit invalide' });
    connection = await pool.getConnection();
    await ensureStockAdjustmentLog(connection);
    await connection.beginTransaction();
    const result = await adjustStockToTarget(connection, {
      productId,
      variantId,
      unitId,
      quantite: req.body?.quantite,
      motif: req.body?.motif,
      expectedCurrent: req.body?.expected_current,
      employeeId: req.user?.id ?? null,
    });
    await connection.commit();
    revalidateProductIds([productId]);
    res.json({ success: true, ...result });
  } catch (err) {
    if (connection) await connection.rollback().catch(() => {});
    if (err instanceof StockAdjustmentError) {
      return res.status(err.status).json({ message: err.message, ...(err.current !== undefined ? { current: err.current } : {}) });
    }
    next(err);
  } finally {
    connection?.release();
  }
});

// Change a product's base unit. A plain label change requires no conversion
// unit. Promoting an existing additional unit rebases stock, prices, snapshots,
// variants and every remaining conversion factor in one transaction.
router.patch('/:id/base-unit', async (req, res, next) => {
  let connection;
  try {
    await ensureProductsColumns();

    const id = Number(req.params.id);
    let baseUnit = String(req.body?.base_unit ?? '').replace(/\s+/g, ' ').trim();
    let sourceUnitId = req.body?.source_unit_id == null || req.body?.source_unit_id === ''
      ? null
      : Number(req.body.source_unit_id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID produit invalide.' });
    }
    if (!baseUnit || baseUnit.length > 50) {
      return res.status(400).json({ message: "L’unité de base doit contenir entre 1 et 50 caractères." });
    }
    if (sourceUnitId !== null && (!Number.isInteger(sourceUnitId) || sourceUnitId <= 0)) {
      return res.status(400).json({ message: 'Unité de conversion invalide.' });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [products] = await connection.query(
      `SELECT id, base_unit
       FROM products
       WHERE id = ? AND COALESCE(is_deleted, 0) = 0
       FOR UPDATE`,
      [id]
    );
    if (products.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Produit actif introuvable.' });
    }

    const oldBaseUnit = String(products[0].base_unit || 'u').trim() || 'u';
    const now = new Date();
    const updatedBy = req.user?.id || null;

    // A standard/custom label matching an existing unit is also a conversion.
    if (sourceUnitId === null && oldBaseUnit.toLocaleLowerCase('fr') !== baseUnit.toLocaleLowerCase('fr')) {
      const [matching] = await connection.query(
        'SELECT id FROM product_units WHERE product_id = ? AND LOWER(TRIM(unit_name)) = LOWER(?) FOR UPDATE',
        [id, baseUnit]
      );
      if (matching.length > 1) {
        await connection.rollback();
        return res.status(400).json({ message: 'Plusieurs unités portent ce nom. Sélectionnez l’unité existante à convertir.' });
      }
      if (matching.length === 1) sourceUnitId = Number(matching[0].id);
    }
    if (sourceUnitId === null) {
      await connection.query(
        'UPDATE products SET base_unit = ?, updated_by = ?, updated_at = ? WHERE id = ?',
        [baseUnit, updatedBy, now, id]
      );
      await connection.query(
        'UPDATE product_units SET is_default = 0, updated_at = ? WHERE product_id = ?',
        [now, id]
      );
      await connection.commit();
      return res.json({
        success: true,
        mode: 'label',
        base_unit: baseUnit,
        conversion_factor: 1,
      });
    }

    const [sourceUnits] = await connection.query(
      `SELECT id, unit_name, conversion_factor
       FROM product_units
       WHERE id = ? AND product_id = ?
       FOR UPDATE`,
      [sourceUnitId, id]
    );
    if (sourceUnits.length === 0) {
      await connection.rollback();
      return res.status(400).json({ message: 'Cette unité n’appartient pas au produit.' });
    }

    baseUnit = String(sourceUnits[0].unit_name).trim();
    const factor = await applyBaseUnitConversion(connection, {
      id, oldBaseUnit, baseUnit, sourceUnitId,
      sourceFactor: sourceUnits[0].conversion_factor, updatedBy, now,
    });

    await connection.commit();
    res.json({
      success: true,
      mode: 'conversion',
      base_unit: baseUnit,
      conversion_factor: factor,
    });
  } catch (err) {
    if (connection) {
      try { await connection.rollback(); } catch { }
    }
    next(err);
  } finally {
    connection?.release();
  }
});

// Drag-and-drop upload from the stock table. The uploaded file is always added
// to the gallery and can optionally replace the product's main image.
router.post('/:id/image-main-gallery', upload.single('image'), async (req, res, next) => {
  let connection;
  let newImageUrl = req.file ? `/uploads/products/${req.file.filename}` : null;
  try {
    await validateProductUploadFiles(req.file ? [req.file] : []);
    await ensureProductsColumns();

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      if (newImageUrl) await deleteProductUploadIfUnreferenced(newImageUrl);
      newImageUrl = null;
      return res.status(400).json({ message: 'ID produit invalide.' });
    }
    if (!req.file || !newImageUrl) {
      return res.status(400).json({ message: 'Sélectionnez une image JPG, PNG ou WebP.' });
    }
    const target = parseProductImageTarget(req.body?.target);
    if (!target) {
      await deleteProductUploadIfUnreferenced(newImageUrl);
      newImageUrl = null;
      return res.status(400).json({
        message: 'Destination invalide. Utilisez main_and_gallery ou gallery.',
      });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [products] = await connection.query(
      `SELECT id, designation, image_url
       FROM products
       WHERE id = ? AND COALESCE(is_deleted, 0) = 0
       FOR UPDATE`,
      [id]
    );
    if (products.length === 0) {
      await connection.rollback();
      connection.release();
      connection = null;
      await deleteProductUploadIfUnreferenced(newImageUrl);
      newImageUrl = null;
      return res.status(404).json({ message: 'Produit actif introuvable.' });
    }

    const product = products[0];
    const [[positionRow]] = await connection.query(
      'SELECT COALESCE(MAX(position), -1) + 1 AS next_position FROM product_images WHERE product_id = ?',
      [id]
    );
    const nextPosition = Number(positionRow?.next_position || 0);
    const now = new Date();
    const updatedBy = req.user?.id || null;

    if (target === PRODUCT_IMAGE_TARGETS.MAIN_AND_GALLERY) {
      await connection.query(
        'UPDATE products SET image_url = ?, updated_by = ?, updated_at = ? WHERE id = ?',
        [newImageUrl, updatedBy, now, id]
      );
    }
    const [galleryInsert] = await connection.query(
      `INSERT INTO product_images (product_id, image_url, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
      [id, newImageUrl, nextPosition, now, now]
    );

    await connection.commit();
    connection.release();
    connection = null;

    if (
      target === PRODUCT_IMAGE_TARGETS.MAIN_AND_GALLERY
      && product.image_url
      && product.image_url !== newImageUrl
    ) {
      await deleteProductUploadIfUnreferenced(product.image_url);
    }

    res.json({
      success: true,
      target,
      product: {
        id,
        designation: product.designation,
        image_url: target === PRODUCT_IMAGE_TARGETS.MAIN_AND_GALLERY
          ? newImageUrl
          : product.image_url,
      },
      galleryImage: {
        id: Number(galleryInsert.insertId),
        image_url: newImageUrl,
        position: nextPosition,
      },
    });
  } catch (err) {
    if (connection) {
      try { await connection.rollback(); } catch { }
    }
    if (newImageUrl) {
      await deleteProductUploadIfUnreferenced(newImageUrl);
    }
    next(err);
  } finally {
    connection?.release();
  }
});

// Same drag-and-drop behavior for a product variant: the file always enters the
// variant gallery and can optionally replace its main image.
router.post('/:id/variants/:variantId/image-main-gallery', upload.single('image'), async (req, res, next) => {
  let connection;
  let newImageUrl = req.file ? `/uploads/products/${req.file.filename}` : null;
  try {
    await validateProductUploadFiles(req.file ? [req.file] : []);
    await ensureProductsColumns();

    const productId = Number(req.params.id);
    const variantId = Number(req.params.variantId);
    if (
      !Number.isInteger(productId) || productId <= 0
      || !Number.isInteger(variantId) || variantId <= 0
    ) {
      if (newImageUrl) await deleteProductUploadIfUnreferenced(newImageUrl);
      newImageUrl = null;
      return res.status(400).json({ message: 'ID produit ou variante invalide.' });
    }
    if (!req.file || !newImageUrl) {
      return res.status(400).json({ message: 'Sélectionnez une image JPG, PNG ou WebP.' });
    }
    const target = parseProductImageTarget(req.body?.target);
    if (!target) {
      await deleteProductUploadIfUnreferenced(newImageUrl);
      newImageUrl = null;
      return res.status(400).json({
        message: 'Destination invalide. Utilisez main_and_gallery ou gallery.',
      });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [variants] = await connection.query(
      `SELECT
         pv.id,
         pv.variant_name,
         pv.image_url,
         p.designation AS product_designation
       FROM product_variants pv
       JOIN products p ON p.id = pv.product_id
       WHERE pv.id = ?
         AND pv.product_id = ?
         AND COALESCE(pv.is_deleted, 0) = 0
         AND COALESCE(p.is_deleted, 0) = 0
       FOR UPDATE`,
      [variantId, productId]
    );
    if (variants.length === 0) {
      await connection.rollback();
      connection.release();
      connection = null;
      await deleteProductUploadIfUnreferenced(newImageUrl);
      newImageUrl = null;
      return res.status(404).json({ message: 'Variante active introuvable.' });
    }

    const variant = variants[0];
    const [[positionRow]] = await connection.query(
      'SELECT COALESCE(MAX(position), -1) + 1 AS next_position FROM variant_images WHERE variant_id = ?',
      [variantId]
    );
    const nextPosition = Number(positionRow?.next_position || 0);
    const now = new Date();

    if (target === PRODUCT_IMAGE_TARGETS.MAIN_AND_GALLERY) {
      await connection.query(
        'UPDATE product_variants SET image_url = ?, updated_at = ? WHERE id = ? AND product_id = ?',
        [newImageUrl, now, variantId, productId]
      );
    }
    const [galleryInsert] = await connection.query(
      `INSERT INTO variant_images (variant_id, image_url, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
      [variantId, newImageUrl, nextPosition, now, now]
    );

    await connection.commit();
    connection.release();
    connection = null;

    if (
      target === PRODUCT_IMAGE_TARGETS.MAIN_AND_GALLERY
      && variant.image_url
      && variant.image_url !== newImageUrl
    ) {
      await deleteProductUploadIfUnreferenced(variant.image_url);
    }

    res.json({
      success: true,
      target,
      product: {
        id: productId,
        variant_id: variantId,
        designation: `${variant.product_designation} - ${variant.variant_name}`,
        image_url: target === PRODUCT_IMAGE_TARGETS.MAIN_AND_GALLERY
          ? newImageUrl
          : variant.image_url,
      },
      galleryImage: {
        id: Number(galleryInsert.insertId),
        image_url: newImageUrl,
        position: nextPosition,
      },
    });
  } catch (err) {
    if (connection) {
      try { await connection.rollback(); } catch { }
    }
    if (newImageUrl) {
      await deleteProductUploadIfUnreferenced(newImageUrl);
    }
    next(err);
  } finally {
    connection?.release();
  }
});

// Toggle ecom stock (checkbox from stock page)
// When enabled: ecom_published = 1, stock_partage_ecom = 1, stock_partage_ecom_qty = quantite (max stock)
// When disabled: ecom_published = 0, stock_partage_ecom = 0, stock_partage_ecom_qty = 0
router.patch('/:id/ecom-stock', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { enabled } = req.body;
    const [exists] = await pool.query('SELECT id, quantite FROM products WHERE id = ? AND is_deleted = 0', [id]);
    if (exists.length === 0) return res.status(404).json({ message: 'Produit introuvable' });

    const product = exists[0];
    const isEnabled = enabled === true || enabled === 'true' || enabled === 1 || enabled === '1';
    const shareQty = isEnabled ? Number(product.quantite || 0) : 0;
    const now = new Date();

    await pool.query(
      'UPDATE products SET ecom_published = ?, stock_partage_ecom = ?, stock_partage_ecom_qty = ?, updated_at = ? WHERE id = ?',
      [isEnabled ? 1 : 0, isEnabled ? 1 : 0, shareQty, now, id]
    );

    res.json({ id, ecom_published: isEnabled, stock_partage_ecom: isEnabled, stock_partage_ecom_qty: shareQty });
  } catch (err) { next(err); }
});

// PATCH /products/snapshots - Bulk update snapshot rows
router.patch('/snapshots', async (req, res, next) => {
  try {
    const { snapshots } = req.body || {};
    if (!Array.isArray(snapshots) || snapshots.length === 0) {
      return res.status(400).json({ message: 'snapshots array requis' });
    }
    if (req.user?.role !== 'PDG' && snapshots.some(snapshot => snapshot?.prix_gros !== undefined || snapshot?.prix_gros_pourcentage !== undefined)) {
      return res.status(403).json({ message: 'La modification des prix gros est réservée au PDG.' });
    }
    await ensurePurchaseHistoryPricePermissionSchema();
    const [permissionRows] = await pool.query(
      `SELECT role, acces_prix_internes, ${PURCHASE_HISTORY_PRICE_COLUMN} FROM employees WHERE id = ? AND deleted_at IS NULL LIMIT 1`,
      [req.user?.id]
    );
    const canEditCostWholesale = canEditPurchaseHistoryPrices(
      permissionRows[0] ? { ...permissionRows[0], type_compte: req.user?.type_compte } : null
    );
    if (!canEditCostWholesale && snapshots.some((snapshot) => (
      PURCHASE_HISTORY_PRICE_FIELDS.some((field) => snapshot?.[field] !== undefined)
    ))) {
      return res.status(403).json({ message: 'Autorisation requise pour modifier le coût de revient et le prix gros' });
    }

    const hasTable = await hasProductSnapshotTable();
    if (!hasTable) {
      return res.status(400).json({ message: 'Table product_snapshot introuvable' });
    }

    const snapshotIds = snapshots.map(snapshot => Number(snapshot?.id)).filter(Number.isInteger);
    const [snapshotProducts] = snapshotIds.length
      ? await pool.query(
        'SELECT DISTINCT product_id FROM product_snapshot WHERE id IN (?)',
        [snapshotIds]
      )
      : [[]];
    if (req.user?.role !== 'PDG' && snapshotIds.length) {
      const [lots] = await pool.query(
        `SELECT ps.id, ps.prix_vente, ps.prix_vente_2, ps.prix_gros, ps.prix_gros_pourcentage, ps.cout_revient, ps.cout_revient_pourcentage,
           COALESCE(p.est_service, 0) est_service
         FROM product_snapshot ps JOIN products p ON p.id = ps.product_id WHERE ps.id IN (?)`, [snapshotIds]
      );
      const refusal = productPriceRefusal(snapshots.flatMap((s) => {
        const before = lots.find((lot) => Number(lot.id) === Number(s?.id));
        if (!before || Number(before.est_service) === 1) return [];
        // Same rule as the update below: without its own amount or rate, a price follows the purchase price.
        const follows = (field) => s[field] ?? (s.prix_achat != null && s[`${field}_pourcentage`] == null
          ? Math.round(Number(s.prix_achat) * (100 + Number(before[`${field}_pourcentage`] ?? 0))) / 100
          : before[field]);
        const cost = Number(follows('cout_revient') ?? 0);
        return [{ name: `lot n° ${before.id}`, cost, before, costRaised: cost > Number(before.cout_revient ?? 0) + 0.0051,
          next: { prix_vente: s.prix_vente ?? before.prix_vente, prix_vente_2: s.prix_vente_2 ?? before.prix_vente_2, prix_gros: follows('prix_gros') } }];
      }), req.user);
      if (refusal) return res.status(400).json(refusal);
    }
    let updated = 0;
    for (const s of snapshots) {
      const id = Number(s.id);
      if (!Number.isFinite(id)) continue;

      const sets = [];
      const params = [];

      const fields = [
        'prix_achat', 'prix_vente', 'prix_vente_2',
        'cout_revient', 'cout_revient_pourcentage',
        'prix_gros', 'prix_gros_pourcentage',
        'prix_vente_pourcentage',
        'quantite',
      ];

      for (const f of fields) {
        if (s[f] !== undefined && s[f] !== null) {
          const isCostField = f.includes('prix_achat') || f.includes('cout_revient');
          sets.push(`ps.${f} = ${isCostField ? 'CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE ? END' : '?'}`);
          params.push(Number(s[f]));
        }
      }

      // Prix d'achat modifié sans coût de revient / prix gros explicites :
      // ils gardent leur pourcentage et suivent le nouveau prix d'achat.
      if (s.prix_achat !== undefined && s.prix_achat !== null) {
        const newPurchasePrice = Number(s.prix_achat);
        if ((s.cout_revient === undefined || s.cout_revient === null)
          && (s.cout_revient_pourcentage === undefined || s.cout_revient_pourcentage === null)) {
          sets.push('ps.cout_revient = CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE ROUND(? * (1 + COALESCE(ps.cout_revient_pourcentage, 0) / 100), 2) END');
          params.push(newPurchasePrice);
        }
        if ((s.prix_gros === undefined || s.prix_gros === null)
          && (s.prix_gros_pourcentage === undefined || s.prix_gros_pourcentage === null)) {
          sets.push('ps.prix_gros = ROUND(? * (1 + COALESCE(ps.prix_gros_pourcentage, 0) / 100), 2)');
          params.push(newPurchasePrice);
        }
      }

      if (sets.length === 0) continue;

      params.push(id);
      await pool.query(
        `UPDATE product_snapshot ps
         JOIN products p ON p.id = ps.product_id
         SET ${sets.join(', ')}
         WHERE ps.id = ?`,
        params
      );
      updated++;
    }

    revalidateProductIds(snapshotProducts.map(row => row.product_id));
    res.json({ success: true, updated });
  } catch (err) { next(err); }
});

// `products` and `product_variants` can carry different utf8mb4 collations, so any expression
// mixing them (COALESCE, UNION, LIKE) must be pinned to one collation first.
const SALE_PRICE_COLLATION = 'utf8mb4_unicode_ci';
const salePriceText = (expr) => `CONVERT((${expr}) USING utf8mb4) COLLATE ${SALE_PRICE_COLLATION}`;
const SALE_PRICE_NULL_TEXT = `CAST(NULL AS CHAR) COLLATE ${SALE_PRICE_COLLATION}`;

// Les corrections de prix de vente ne concernent que les articles reellement vendus au
// catalogue : ni services, ni articles non stockables, ni produits supprimes.
const SALE_PRICE_SELLABLE_SQL = `COALESCE(p.is_deleted, 0) = 0
        AND COALESCE(p.est_service, 0) = 0
        AND COALESCE(p.non_stockable, 0) = 0`;

// Le menu et la page vérifient ce droit ; les opérations restent protégées ici.
router.get('/sale-price-corrections/access', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    allowed: canAccessSalePriceCorrections(req.user),
    can_validate: canValidateSalePriceCorrections(req.user),
  });
});

// Research only: no catalogue price is written by this endpoint.
router.post('/sale-price-corrections/web-research', requireSalePriceCorrectionAccess, async (req, res, next) => {
  try {
    const entities = req.body?.entities;
    const model = String(req.body?.model || 'gpt-5-mini');
    const contextSize = req.body?.search_context_size ?? 'low';
    const refresh = req.body?.refresh === true;
    if (!Array.isArray(entities) || entities.length < 1 || entities.length > 10 || !WEB_PRICE_MODELS.includes(model) || !WEB_PRICE_CONTEXT_SIZES.includes(contextSize)) {
      return res.status(400).json({ message: 'Sélectionnez de 1 à 10 produits, un modèle et une profondeur web valides.' });
    }
    if (!process.env.OPENAI_API_KEY?.trim()) return res.status(503).json({ message: 'OPENAI_API_KEY non configurée côté serveur.' });
    await ensureSalePriceWebResearchSchema();
    const targets = [];
    const seen = new Set();
    for (const entity of entities) {
      const productId = Number(entity?.product_id);
      const variantId = entity?.variant_id == null ? null : Number(entity.variant_id);
      if (!Number.isSafeInteger(productId) || productId <= 0 || (variantId !== null && (!Number.isSafeInteger(variantId) || variantId <= 0))) {
        return res.status(400).json({ message: 'Identifiant produit invalide.' });
      }
      const key = salePriceEntityKey(productId, variantId);
      if (seen.has(key)) return res.status(400).json({ message: 'Produit sélectionné en double.' });
      seen.add(key);
      const [[product]] = await pool.query(
        `SELECT p.id AS product_id, p.designation, p.reference_2 AS reference, p.is_obligatoire_variant,
                pv.id AS variant_id, pv.variant_name, pv.reference AS variant_reference
         FROM products p LEFT JOIN product_variants pv ON pv.id = ? AND pv.product_id = p.id AND COALESCE(pv.is_deleted, 0) = 0
         WHERE p.id = ? AND ${SALE_PRICE_SELLABLE_SQL}`, [variantId, productId]
      );
      if (!product || (variantId !== null && Number(product.variant_id) !== variantId)) {
        return res.status(404).json({ message: `Produit ${productId} introuvable ou non vendable.` });
      }
      targets.push(product);
    }
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY.trim(), maxRetries: 0, timeout: 90000 });
    const results = [];
    for (const product of targets) {
      const key = salePriceEntityKey(product.product_id, product.variant_id);
      if (!refresh) {
        const [[saved]] = await pool.query(
          'SELECT model, search_context_size, market_json, ingco_json, offers_count, error_text, usage_json, searched_at FROM sale_price_web_research WHERE entity_key = ? LIMIT 1',
          [key]
        );
        if (canReuseWebPriceResearch(saved, model, contextSize)) {
          const parseGroups = (value) => {
            try { return Array.isArray(value) ? value : JSON.parse(String(value || '[]')); }
            catch { return []; }
          };
          results.push({
            product_id: Number(product.product_id),
            variant_id: product.variant_id == null ? null : Number(product.variant_id),
            market: parseGroups(saved.market_json),
            ingco: parseGroups(saved.ingco_json),
            offersCount: Number(saved.offers_count) || 0,
            model, search_context_size: contextSize, searched_at: saved.searched_at, cached: true,
            usage: parseWebResearchUsage(saved.usage_json),
          });
          continue;
        }
      }
      let result;
      let response;
      try {
        response = await client.responses.create({
          model,
          tools: [{ type: 'web_search', search_context_size: contextSize, user_location: { type: 'approximate', country: 'MA' } }],
          tool_choice: 'required',
          include: ['web_search_call.action.sources'],
          store: false,
          max_tool_calls: 2,
          max_output_tokens: 5000,
          input: `Cherche les prix de vente actuels au Maroc (MAD) pour ce produit exact : ${JSON.stringify({ designation: product.designation, reference: product.reference, variante: product.variant_name, reference_variante: product.variant_reference })}. Compare plusieurs sites marchands et cherche séparément le site officiel INGCO. N'inclus que les offres dont la référence, la variante et l'unité correspondent. Ne convertis pas une autre devise et n'invente aucun prix. Réponds uniquement en JSON : {"offers":[{"price":123.45,"currency":"MAD","url":"https://page-produit-exacte","title":"nom exact"}]}. Chaque URL doit être la page produit consultée, pas une page de recherche. Si aucune offre vérifiable, renvoie {"offers":[]}.`,
        });
        const sourceUrls = response.output.flatMap((entry) => {
          if (entry.type === 'web_search_call') return (entry.action?.sources || []).map((source) => source.url);
          if (entry.type === 'message') return (entry.content || []).flatMap((content) => (content.annotations || []).map((annotation) => annotation.url));
          return [];
        });
        const rawText = String(response.output_text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        const parsed = JSON.parse(rawText);
        result = { product_id: Number(product.product_id), variant_id: product.variant_id == null ? null : Number(product.variant_id), ...summarizeWebPrices(parsed, sourceUrls), usage: summarizeWebResearchUsage(response, model) };
      } catch (error) {
        if ([400, 401, 402, 403, 429].includes(Number(error?.status))) {
          return res.status(Number(error.status)).json({
            message: String(error?.message || 'Recherche interrompue par OpenAI.').slice(0, 500),
            code: error?.code || null,
          });
        }
        result = { product_id: Number(product.product_id), variant_id: product.variant_id == null ? null : Number(product.variant_id), market: [], ingco: [], offersCount: 0, error: String(error?.message || 'Recherche impossible.').slice(0, 500), usage: response ? summarizeWebResearchUsage(response, model) : undefined };
      }
      await pool.query(
        `INSERT INTO sale_price_web_research
          (entity_key, product_id, variant_id, model, search_context_size, market_json, ingco_json, offers_count, error_text, usage_json, searched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE model = VALUES(model), search_context_size = VALUES(search_context_size), market_json = VALUES(market_json),
           ingco_json = VALUES(ingco_json), offers_count = VALUES(offers_count),
           error_text = VALUES(error_text), usage_json = VALUES(usage_json), searched_at = VALUES(searched_at)`,
        [key, result.product_id, result.variant_id, model, contextSize, JSON.stringify(result.market), JSON.stringify(result.ingco), result.offersCount, result.error || null, result.usage ? JSON.stringify(result.usage) : null]
      );
      results.push({ ...result, model, search_context_size: contextSize, searched_at: new Date().toISOString() });
    }
    res.json({ model, search_context_size: contextSize, searched_at: new Date().toISOString(), results });
  } catch (error) { next(error); }
});

// GET /products/sale-price-corrections
// One row per sellable entity, paginated before its sale history is aggregated.
router.get('/sale-price-corrections', requireSalePriceCorrectionAccess, async (req, res, next) => {
  try {
    await ensureProductsColumns();
    await ensureSalePriceCorrectionColumns();
    await ensureSalePriceWebResearchSchema();

    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const offset = (page - 1) * limit;
    const q = String(req.query.q || '').trim().slice(0, 100);
    const status = ['processed', 'typos'].includes(String(req.query.status)) ? String(req.query.status) : 'pending';
    const hasTypoSnapshotValidation = status === 'typos' && await hasProductSnapshotEnValidationColumn();
    const effectivePriceSql = (field) => `COALESCE((
      SELECT ps.${field} FROM product_snapshot ps
      WHERE ps.product_id = entity.product_id AND ps.variant_id <=> entity.variant_id
        AND ps.${field} > 0 ${hasTypoSnapshotValidation ? 'AND COALESCE(ps.en_validation, 1) <> 0' : ''}
      ORDER BY (ps.quantite > 0) DESC, ps.created_at ASC, ps.id ASC LIMIT 1
    ), CASE WHEN entity.variant_${field} > 0 THEN entity.variant_${field} END, entity.product_${field}, 0)`;
    const categoryId = Number.parseInt(req.query.category_id, 10);
    const hasCategory = Number.isSafeInteger(categoryId) && categoryId > 0;
    const like = `%${q}%`;
    const statusSql = status === 'typos'
      ? `entity.corrected_at IS NOT NULL AND ${effectivePriceSql('prix_vente_2')} > ${effectivePriceSql('prix_vente')}`
      : status === 'processed'
      ? 'entity.corrected_at IS NOT NULL'
      : `entity.corrected_at IS NULL AND NOT EXISTS (
          SELECT 1 FROM sale_price_correction_requests r
          WHERE r.statut = 'En attente' AND r.product_id = entity.product_id
            AND (r.variant_id <=> entity.variant_id OR r.apply_to_all_variants = 1)
        )`;
    const searchSql = q
      ? `AND (CAST(entity.product_id AS CHAR) LIKE ? OR COALESCE(entity.product_reference, '') LIKE ?
              OR COALESCE(entity.designation, '') LIKE ? OR COALESCE(entity.variant_name, '') LIKE ?
              OR COALESCE(entity.variant_reference, '') LIKE ?)`
      : '';
    const searchParams = q ? [like, like, like, like, like] : [];
    // Les deux branches de l'UNION portent le meme filtre : les parametres de categorie
    // sont donc fournis deux fois, avant ceux de la recherche.
    const categorySql = hasCategory ? 'AND p.categorie_id = ?' : '';
    const categoryParams = hasCategory ? [categoryId] : [];
    const entityParams = [...categoryParams, ...categoryParams, ...searchParams];
    const entitySql = `SELECT * FROM (
      SELECT p.id AS product_id, NULL AS variant_id, ${salePriceText('p.reference_2')} AS product_reference,
             ${salePriceText('p.designation')} AS designation,
             ${SALE_PRICE_NULL_TEXT} AS variant_name, ${SALE_PRICE_NULL_TEXT} AS variant_reference,
             ${salePriceText('p.image_url')} AS image_url,
             p.prix_vente AS product_prix_vente, p.prix_vente_2 AS product_prix_vente_2,
             p.prix_achat AS product_prix_achat, p.cout_revient AS product_cout_revient,
             NULL AS variant_prix_achat, NULL AS variant_cout_revient,
             NULL AS variant_prix_vente, NULL AS variant_prix_vente_2, p.sale_price_corrected_at AS corrected_at, p.ecom_published,
             (SELECT COUNT(*) FROM product_variants pv0 WHERE pv0.product_id = p.id AND COALESCE(pv0.is_deleted, 0) = 0) AS active_variant_count
      FROM products p
      WHERE ${SALE_PRICE_SELLABLE_SQL}
        ${categorySql}
      UNION ALL
      SELECT p.id, pv.id, ${salePriceText('p.reference_2')}, ${salePriceText('p.designation')},
             ${salePriceText('pv.variant_name')}, ${salePriceText('pv.reference')},
             COALESCE(${salePriceText('pv.image_url')}, ${salePriceText('p.image_url')}),
             p.prix_vente, p.prix_vente_2, p.prix_achat, p.cout_revient,
             pv.prix_achat, pv.cout_revient,
             pv.prix_vente, pv.prix_vente_2, pv.sale_price_corrected_at, p.ecom_published, 0 AS active_variant_count
      FROM products p
      JOIN product_variants pv ON pv.product_id = p.id AND COALESCE(pv.is_deleted, 0) = 0
      WHERE ${SALE_PRICE_SELLABLE_SQL}
        ${categorySql}
    ) entity WHERE ${statusSql} ${searchSql}`;

    const [[countRow]] = await pool.query(`SELECT COUNT(*) AS total FROM (${entitySql}) counted`, entityParams);
    const [entities] = await pool.query(
      `${entitySql} ORDER BY entity.product_id DESC, entity.variant_id ASC LIMIT ? OFFSET ?`,
      [...entityParams, limit, offset]
    );
    const total = Number(countRow?.total || 0);
    if (!entities.length) {
      return res.json({ data: [], meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });
    }

    const entityKeys = entities.map((entity) => salePriceEntityKey(entity.product_id, entity.variant_id));
    const [savedResearch] = await pool.query(
      `SELECT entity_key, product_id, variant_id, model, search_context_size, market_json, ingco_json, offers_count, error_text, usage_json, searched_at
       FROM sale_price_web_research WHERE entity_key IN (${entityKeys.map(() => '?').join(', ')})`,
      entityKeys
    );
    const parseGroups = (value) => {
      try { return Array.isArray(value) ? value : JSON.parse(String(value || '[]')); }
      catch { return []; }
    };
    const researchByEntity = new Map(savedResearch.map((saved) => [saved.entity_key, {
      product_id: Number(saved.product_id), variant_id: saved.variant_id == null ? null : Number(saved.variant_id),
      market: parseGroups(saved.market_json), ingco: parseGroups(saved.ingco_json),
      offersCount: Number(saved.offers_count), error: saved.error_text || undefined,
      model: saved.model, search_context_size: saved.search_context_size, searched_at: saved.searched_at,
      usage: parseWebResearchUsage(saved.usage_json),
    }]));

    const productIds = [...new Set(entities.map((entity) => Number(entity.product_id)))];
    const placeholders = productIds.map(() => '?').join(', ');
    const hasEnValidation = await hasProductSnapshotEnValidationColumn();
    const [snapshots] = await pool.query(
      `SELECT ps.id AS snapshot_id, ps.product_id, ps.variant_id, ps.quantite,
              ps.prix_vente, ps.prix_vente_2, ps.created_at AS snapshot_created_at,
              ${hasEnValidation ? 'ps.en_validation' : '1 AS en_validation'}
       FROM product_snapshot ps WHERE ps.product_id IN (${placeholders})
       ORDER BY ps.product_id, ps.variant_id, ps.created_at, ps.id`, productIds
    );
    const snapshotsByEntity = new Map();
    for (const snapshot of snapshots) {
      const key = salePriceEntityKey(snapshot.product_id, snapshot.variant_id);
      const list = snapshotsByEntity.get(key) || [];
      list.push(snapshot);
      snapshotsByEntity.set(key, list);
    }

    const [historyRows] = await pool.query(`SELECT history.* FROM (
      SELECT si.product_id, COALESCE(si.variant_id, ps.variant_id) AS variant_id,
             si.prix_unitaire, si.quantite, si.is_indisponible, bs.date_creation,
             pu.conversion_factor, pu.facteur_isNormal
      FROM sortie_items si
      JOIN bons_sortie bs ON bs.id = si.bon_sortie_id
      LEFT JOIN product_snapshot ps ON ps.id = si.product_snapshot_id
      LEFT JOIN product_units pu ON pu.id = si.unit_id
      WHERE si.product_id IN (${placeholders}) AND COALESCE(bs.vendre_au_fournisseur, 0) = 0
        AND LOWER(COALESCE(bs.statut, '')) NOT LIKE 'annul%' AND LOWER(COALESCE(bs.statut, '')) <> 'avoir'
        AND COALESCE(si.is_indisponible, 0) = 0 AND si.prix_unitaire > 0
        AND (si.unit_id IS NULL OR COALESCE(pu.facteur_isNormal, 1) <> 0)
      UNION ALL
      SELECT ci.product_id, COALESCE(ci.variant_id, ps.variant_id),
             ci.prix_unitaire, ci.quantite, ci.is_indisponible, bc.date_creation,
             pu.conversion_factor, pu.facteur_isNormal
      FROM comptant_items ci
      JOIN bons_comptant bc ON bc.id = ci.bon_comptant_id
      LEFT JOIN product_snapshot ps ON ps.id = ci.product_snapshot_id
      LEFT JOIN product_units pu ON pu.id = ci.unit_id
      WHERE ci.product_id IN (${placeholders})
        AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%' AND LOWER(COALESCE(bc.statut, '')) <> 'avoir'
        AND COALESCE(ci.is_indisponible, 0) = 0 AND ci.prix_unitaire > 0
        AND (ci.unit_id IS NULL OR COALESCE(pu.facteur_isNormal, 1) <> 0)
    ) history`, [...productIds, ...productIds]);
    const historyByEntity = new Map();
    for (const line of historyRows) {
      const key = salePriceEntityKey(line.product_id, line.variant_id);
      const list = historyByEntity.get(key) || [];
      list.push(line);
      historyByEntity.set(key, list);
    }

    const lastPurchaseByEntity = await loadLastValidatedPurchasePrices(pool, productIds);

    const data = entities.map((entity) => {
      const key = salePriceEntityKey(entity.product_id, entity.variant_id);
      const entitySnapshots = snapshotsByEntity.get(key) || [];
      const pv1 = resolveCurrentSalePrice({ snapshots: entitySnapshots, field: 'prix_vente', variantPrice: entity.variant_prix_vente, productPrice: entity.product_prix_vente });
      const pv2 = resolveCurrentSalePrice({ snapshots: entitySnapshots, field: 'prix_vente_2', variantPrice: entity.variant_prix_vente_2, productPrice: entity.product_prix_vente_2 });
      const history = historyByEntity.get(key) || [];
      const lastPurchase = lastPurchaseByEntity.get(key) || null;
      return {
        product_id: Number(entity.product_id), variant_id: entity.variant_id == null ? null : Number(entity.variant_id),
        active_variant_count: Number(entity.active_variant_count || 0),
        ecom_published: Boolean(Number(entity.ecom_published)),
        reference: entity.product_reference ?? null, designation: entity.designation,
        variant_name: entity.variant_name ?? null, variant_reference: entity.variant_reference ?? null,
        image_url: entity.image_url ?? null,
        current_prix_vente: pv1.value, current_prix_vente_source: pv1.source,
        current_prix_vente_2: pv2.value, current_prix_vente_2_source: pv2.source,
        high_prices: rankHistoricalPrices(history, 'desc', 3), low_prices: rankHistoricalPrices(history, 'asc', 3),
        last_purchase_price: lastPurchase ? Number(lastPurchase.prix_achat) : null,
        cost_price: (entity.variant_id == null ? entity.product_cout_revient : entity.variant_cout_revient) == null ? null : Number(entity.variant_id == null ? entity.product_cout_revient : entity.variant_cout_revient),
        purchase_price: resolvePurchasePrice(entity.variant_id == null ? entity.product_prix_achat : entity.variant_prix_achat, lastPurchase),
        last_purchase_at: lastPurchase?.date_creation ?? null,
        web_research: researchByEntity.get(key) ?? null,
        is_corrected: Boolean(entity.corrected_at), corrected_at: entity.corrected_at ?? null,
      };
    });
    res.json({ data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) { next(err); }
});

const salePriceHttpError = (status, message) => Object.assign(new Error(message), { httpStatus: status });

// Validates a PATCH payload; returns { normalized } or { error }.
export function normalizeSalePriceCorrections(body) {
  const corrections = body?.corrections;
  if (!Array.isArray(corrections) || corrections.length === 0) {
    return { error: 'corrections array requis' };
  }
  if (corrections.length > 100) {
    return { error: 'Maximum 100 corrections par requête' };
  }

  const normalized = [];
  const targetedEntities = new Set();

  for (const correction of corrections) {
    const productId = Number(correction?.product_id);
    const variantId = correction?.variant_id == null ? null : Number(correction.variant_id);
    const action = correction?.action === 'confirm' ? 'confirm' : correction?.action === 'apply' ? 'apply' : null;
    const applyToAllVariants = correction?.apply_to_all_variants === true;
    const prixVente = Number(correction?.prix_vente);
    const prixVente2 = Number(correction?.prix_vente_2);
    const expectedPrixVente = Number(correction?.expected_prix_vente);
    const expectedPrixVente2 = Number(correction?.expected_prix_vente_2);

    if (
      !Number.isInteger(productId) || productId <= 0 ||
      (variantId !== null && (!Number.isInteger(variantId) || variantId <= 0)) || !action ||
      !Number.isFinite(prixVente) || prixVente < 0 ||
      !Number.isFinite(prixVente2) || prixVente2 < 0 ||
      !Number.isFinite(expectedPrixVente) || expectedPrixVente < 0 ||
      !Number.isFinite(expectedPrixVente2) || expectedPrixVente2 < 0 ||
      (applyToAllVariants && (variantId !== null || action !== 'apply'))
    ) {
      return { error: 'Correction de prix de vente invalide' };
    }
    const entityKey = salePriceEntityKey(productId, variantId);
    if (targetedEntities.has(entityKey)) {
      return { error: `L'entité ${entityKey} est présente plusieurs fois` };
    }
    targetedEntities.add(entityKey);
    normalized.push({ productId, variantId, action, applyToAllVariants, prixVente, prixVente2, expectedPrixVente, expectedPrixVente2 });
  }

  for (const correction of normalized) {
    if (correction.applyToAllVariants && normalized.some((other) => other !== correction && other.productId === correction.productId)) {
      return { error: `Le produit ${correction.productId} ne peut pas être corrigé à la fois en groupe et par variante` };
    }
  }

  return { normalized };
}

// Applies validated corrections inside an open transaction. Throws salePriceHttpError on conflict.
export async function applySalePriceCorrections(connection, normalized, userId, hasEnValidation) {
  let updatedProducts = 0;
  let updatedVariants = 0;
  let updatedSnapshots = 0;
  let processedEntities = normalized.length;

  for (const correction of normalized) {
    const [[product]] = await connection.query(
      `SELECT id, prix_vente, prix_vente_2 FROM products
       WHERE id = ? AND COALESCE(is_deleted, 0) = 0 FOR UPDATE`,
      [correction.productId]
    );
    if (!product) {
      throw salePriceHttpError(404, `Produit ${correction.productId} introuvable`);
    }
    let variant = null;
    if (correction.variantId !== null) {
      [[variant]] = await connection.query(
        `SELECT id, prix_vente, prix_vente_2 FROM product_variants
         WHERE id = ? AND product_id = ? AND COALESCE(is_deleted, 0) = 0 FOR UPDATE`,
        [correction.variantId, correction.productId]
      );
      if (!variant) {
        throw salePriceHttpError(404, `Variante ${correction.variantId} introuvable`);
      }
    }

    const [snapshots] = await connection.query(
      `SELECT id AS snapshot_id, quantite, prix_vente, prix_vente_2, created_at AS snapshot_created_at,
              ${hasEnValidation ? 'en_validation' : '1 AS en_validation'}
       FROM product_snapshot WHERE product_id = ? AND variant_id <=> ? ORDER BY created_at, id FOR UPDATE`,
      [correction.productId, correction.variantId]
    );
    const pv1 = resolveCurrentSalePrice({ snapshots, field: 'prix_vente', variantPrice: variant?.prix_vente, productPrice: product.prix_vente });
    const pv2 = resolveCurrentSalePrice({ snapshots, field: 'prix_vente_2', variantPrice: variant?.prix_vente_2, productPrice: product.prix_vente_2 });
    if (!salePricesMatch(pv1.value, correction.expectedPrixVente) || !salePricesMatch(pv2.value, correction.expectedPrixVente2)) {
      throw salePriceHttpError(409, `Les prix de ${correction.productId}${correction.variantId ? ` / variante ${correction.variantId}` : ''} ont changé. Actualisez la page.`);
    }

    if (correction.variantId === null) {
      const [result] = await connection.query(
        correction.action === 'apply'
          ? 'UPDATE products SET prix_vente = ?, prix_vente_2 = ?, sale_price_corrected_at = NOW(), updated_by = ?, updated_at = NOW() WHERE id = ?'
          : 'UPDATE products SET sale_price_corrected_at = NOW(), updated_by = ?, updated_at = NOW() WHERE id = ?',
        correction.action === 'apply'
          ? [correction.prixVente, correction.prixVente2, userId, correction.productId]
          : [userId, correction.productId]
      );
      updatedProducts += result.affectedRows;
    } else {
      const [result] = await connection.query(
        correction.action === 'apply'
          ? 'UPDATE product_variants SET prix_vente = ?, prix_vente_2 = ?, sale_price_corrected_at = NOW(), updated_at = NOW() WHERE id = ? AND product_id = ?'
          : 'UPDATE product_variants SET sale_price_corrected_at = NOW(), updated_at = NOW() WHERE id = ? AND product_id = ?',
        correction.action === 'apply'
          ? [correction.prixVente, correction.prixVente2, correction.variantId, correction.productId]
          : [correction.variantId, correction.productId]
      );
      updatedVariants += result.affectedRows;
    }
    const [snapshotResult] = await connection.query(
      correction.action === 'apply'
        ? 'UPDATE product_snapshot SET prix_vente = ?, prix_vente_2 = ?, sale_price_corrected_at = NOW() WHERE product_id = ? AND variant_id <=> ?'
        : 'UPDATE product_snapshot SET sale_price_corrected_at = NOW() WHERE product_id = ? AND variant_id <=> ?',
      correction.action === 'apply'
        ? [correction.prixVente, correction.prixVente2, correction.productId, correction.variantId]
        : [correction.productId, correction.variantId]
    );
    updatedSnapshots += snapshotResult.affectedRows;

    if (correction.applyToAllVariants) {
      const [variantRows] = await connection.query(
        'SELECT id FROM product_variants WHERE product_id = ? AND COALESCE(is_deleted, 0) = 0 FOR UPDATE',
        [correction.productId]
      );
      const variantIds = variantRows.map((row) => Number(row.id));
      processedEntities += variantIds.length;
      if (variantIds.length) {
        const [variantResult] = await connection.query(
          `UPDATE product_variants SET prix_vente = ?, prix_vente_2 = ?, sale_price_corrected_at = NOW(), updated_at = NOW()
           WHERE product_id = ? AND id IN (${variantIds.map(() => '?').join(', ')})`,
          [correction.prixVente, correction.prixVente2, correction.productId, ...variantIds]
        );
        updatedVariants += variantResult.affectedRows;
        const [variantSnapshotResult] = await connection.query(
          `UPDATE product_snapshot SET prix_vente = ?, prix_vente_2 = ?, sale_price_corrected_at = NOW()
           WHERE product_id = ? AND variant_id IN (${variantIds.map(() => '?').join(', ')})`,
          [correction.prixVente, correction.prixVente2, correction.productId, ...variantIds]
        );
        updatedSnapshots += variantSnapshotResult.affectedRows;
      }
    }
  }

  return { processed: processedEntities, updatedProducts, updatedVariants, updatedSnapshots };
}

// PATCH /products/sale-price-corrections
// PDG / authorized ManagerPlus: applied immediately. Other authorized roles: queued "En attente" for validation.
router.patch('/sale-price-corrections', requireSalePriceCorrectionAccess, async (req, res, next) => {
  let connection;
  try {
    const { normalized, error } = normalizeSalePriceCorrections(req.body);
    if (error) return res.status(400).json({ message: error });
    const publication=normalizeSalePublicationChoices(req.body?.publication);
    assertPublicationTargets(publication,normalized.map(row=>row.productId));
    if(publication.length&&!canValidateSalePriceCorrections(req.user)) return res.status(403).json({message:'La publication e-commerce doit être décidée lors de la validation par un responsable autorisé.'});

    await ensureProductsColumns();
    await ensureSalePriceCorrectionColumns();

    connection = await pool.getConnection();
    await connection.beginTransaction();

    if (!canValidateSalePriceCorrections(req.user)) {
      for (const correction of normalized) {
        // Une nouvelle demande remplace la précédente encore en attente pour la même entité.
        await connection.query(
          `UPDATE sale_price_correction_requests
              SET statut = 'Remplacé', decided_at = NOW()
            WHERE statut = 'En attente' AND product_id = ? AND variant_id <=> ?`,
          [correction.productId, correction.variantId]
        );
        await connection.query(
          `INSERT INTO sale_price_correction_requests
             (product_id, variant_id, action, apply_to_all_variants, prix_vente, prix_vente_2,
              expected_prix_vente, expected_prix_vente_2, requested_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            correction.productId, correction.variantId, correction.action, correction.applyToAllVariants ? 1 : 0,
            correction.prixVente, correction.prixVente2, correction.expectedPrixVente, correction.expectedPrixVente2,
            req.user?.id || null,
          ]
        );
      }
      await connection.commit();
      return res.json({ success: true, pending_validation: true, queued: normalized.length, processed: 0 });
    }

    const hasEnValidation = await hasProductSnapshotEnValidationColumn();
    const result = await applySalePriceCorrections(connection, normalized, req.user?.id || null, hasEnValidation);
    await applySalePublicationChoices(connection,publication,req.user?.id||null);
    await connection.commit();
    revalidateProductIds(normalized.map(correction => correction.productId));
    res.json({ success: true, ...result });
  } catch (err) {
    if (connection) {
      try { await connection.rollback(); } catch { }
    }
    if (err?.httpStatus) return res.status(err.httpStatus).json({ message: err.message });
    next(err);
  } finally {
    connection?.release();
  }
});

// GET /products/sale-price-corrections/requests?status=pending|history
// Validators see every request; other roles only their own.
router.get('/sale-price-corrections/requests', requireSalePriceCorrectionAccess, async (req, res, next) => {
  try {
    await ensureSalePriceCorrectionColumns();
    const history = String(req.query.status || 'pending') === 'history';
    const isValidator = canValidateSalePriceCorrections(req.user);
    const params = [];
    let where = history ? "r.statut <> 'En attente'" : "r.statut = 'En attente'";
    if (!isValidator) {
      where += ' AND r.requested_by = ?';
      params.push(req.user?.id || 0);
    }
    const [rows] = await pool.query(
      `SELECT r.*, p.ecom_published, p.designation, p.reference_2 AS reference, pv.variant_name,
              CASE WHEN r.variant_id IS NULL THEN p.prix_achat ELSE pv.prix_achat END AS purchase_price,
              COALESCE(pv.image_url, p.image_url) AS image_url,
              req_e.nom_complet AS requested_by_name, dec_e.nom_complet AS decided_by_name
         FROM sale_price_correction_requests r
         JOIN products p ON p.id = r.product_id
         LEFT JOIN product_variants pv ON pv.id = r.variant_id
         LEFT JOIN employees req_e ON req_e.id = r.requested_by
         LEFT JOIN employees dec_e ON dec_e.id = r.decided_by
        WHERE ${where}
        ORDER BY ${history ? 'r.decided_at DESC,' : ''} r.id DESC
        LIMIT 300`,
      params
    );
    const lastPurchaseByEntity = await loadLastValidatedPurchasePrices(pool, rows.map(row => row.product_id));
    res.json({
      can_validate: isValidator,
      data: rows.map((row) => ({
        id: Number(row.id),
        product_id: Number(row.product_id),
        variant_id: row.variant_id == null ? null : Number(row.variant_id),
        designation: row.designation,
        ecom_published: Boolean(Number(row.ecom_published)),
        reference: row.reference ?? null,
        variant_name: row.variant_name ?? null,
        image_url: row.image_url ?? null,
        purchase_price: resolvePurchasePrice(row.purchase_price, lastPurchaseByEntity.get(salePriceEntityKey(row.product_id, row.variant_id))),
        action: row.action,
        apply_to_all_variants: Number(row.apply_to_all_variants) === 1,
        prix_vente: Number(row.prix_vente),
        prix_vente_2: Number(row.prix_vente_2),
        prix_vente_3: calculateSalePrice3(Number(row.prix_vente_2)),
        expected_prix_vente: Number(row.expected_prix_vente),
        expected_prix_vente_2: Number(row.expected_prix_vente_2),
        statut: row.statut,
        requested_by_name: row.requested_by_name ?? null,
        requested_at: row.requested_at,
        decided_by_name: row.decided_by_name ?? null,
        decided_at: row.decided_at ?? null,
        decision_message: row.decision_message ?? null,
      })),
    });
  } catch (err) { next(err); }
});

// POST /products/sale-price-corrections/requests/decide { ids, decision: 'approve' | 'reject' }
// Each approval runs in its own transaction so one stale request does not block the others.
router.post('/sale-price-corrections/requests/decide', requireSalePriceCorrectionValidator, async (req, res, next) => {
  try {
    const decision = req.body?.decision === 'approve' ? 'approve' : req.body?.decision === 'reject' ? 'reject' : null;
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number))]
      .filter((id) => Number.isInteger(id) && id > 0);
    if (!decision || !ids.length) return res.status(400).json({ message: 'ids et decision requis' });
    if (ids.length > 100) return res.status(400).json({ message: 'Maximum 100 demandes par requête' });

    const publication=normalizeSalePublicationChoices(req.body?.publication);
    if(decision!=='approve'&&publication.length) return res.status(400).json({message:'La publication accompagne uniquement une validation.'});
    if(publication.length){
      const [targets]=await pool.query('SELECT DISTINCT product_id FROM sale_price_correction_requests WHERE id IN (?)',[ids]);
      assertPublicationTargets(publication,targets.map(row=>row.product_id));
    }
    const publicationDone=new Set();
    await ensureProductsColumns();
    await ensureSalePriceCorrectionColumns();
    const hasEnValidation = await hasProductSnapshotEnValidationColumn();
    const userId = req.user?.id || null;
    const done = [];
    const failed = [];

    for (const id of ids) {
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [[request]] = await connection.query(
          "SELECT * FROM sale_price_correction_requests WHERE id = ? AND statut = 'En attente' FOR UPDATE",
          [id]
        );
        if (!request) {
          await connection.rollback();
          failed.push({ id, message: 'Demande introuvable ou déjà traitée' });
          continue;
        }
        if (decision === 'approve') {
          await applySalePriceCorrections(connection, [{
            productId: Number(request.product_id),
            variantId: request.variant_id == null ? null : Number(request.variant_id),
            action: request.action === 'confirm' ? 'confirm' : 'apply',
            applyToAllVariants: Number(request.apply_to_all_variants) === 1,
            prixVente: Number(request.prix_vente),
            prixVente2: Number(request.prix_vente_2),
            expectedPrixVente: Number(request.expected_prix_vente),
            expectedPrixVente2: Number(request.expected_prix_vente_2),
          }], userId, hasEnValidation);
          if(!publicationDone.has(Number(request.product_id))){
            await applySalePublicationChoices(connection,publication.filter(choice=>choice.product_id===Number(request.product_id)),userId);
          }
        }
        await connection.query(
          'UPDATE sale_price_correction_requests SET statut = ?, decided_by = ?, decided_at = NOW() WHERE id = ?',
          [decision === 'approve' ? 'Validé' : 'Refusé', userId, id]
        );
        await connection.commit();
        if(decision==='approve') publicationDone.add(Number(request.product_id));
        done.push({ id, product_id: Number(request.product_id) });
      } catch (err) {
        try { await connection.rollback(); } catch { }
        if (!err?.httpStatus) throw err;
        failed.push({ id, message: err.message });
      } finally {
        connection.release();
      }
    }

    if (decision === 'approve' && done.length) revalidateProductIds(done.map((row) => row.product_id));
    res.json({ success: true, decision, processed: done.length, failed });
  } catch (err) { if(err?.httpStatus) return res.status(err.httpStatus).json({message:err.message}); next(err); }
});

// POST /products/sale-price-corrections/reset
// PDG or authorized staff: return processed entities to the pending queue without changing prices.
router.post('/sale-price-corrections/reset', requireSalePriceCorrectionAccess, async (req, res, next) => {
  let connection;
  try {
    const entities = req.body?.entities;
    if (!Array.isArray(entities) || entities.length === 0) {
      return res.status(400).json({ message: 'entities array requis' });
    }
    if (entities.length > 100) {
      return res.status(400).json({ message: 'Maximum 100 entités par requête' });
    }

    const normalized = [];
    const targetedEntities = new Set();
    for (const entity of entities) {
      const productId = Number(entity?.product_id);
      const variantId = entity?.variant_id == null ? null : Number(entity.variant_id);
      if (
        !Number.isInteger(productId) || productId <= 0 ||
        (variantId !== null && (!Number.isInteger(variantId) || variantId <= 0))
      ) {
        return res.status(400).json({ message: 'Entité de prix de vente invalide' });
      }
      const entityKey = salePriceEntityKey(productId, variantId);
      if (targetedEntities.has(entityKey)) {
        return res.status(400).json({ message: `L'entité ${entityKey} est présente plusieurs fois` });
      }
      targetedEntities.add(entityKey);
      normalized.push({ productId, variantId });
    }

    await ensureSalePriceCorrectionColumns();

    connection = await pool.getConnection();
    await connection.beginTransaction();

    let resetProducts = 0;
    let resetVariants = 0;
    let resetSnapshots = 0;

    for (const entity of normalized) {
      if (entity.variantId === null) {
        const [result] = await connection.query(
          'UPDATE products SET sale_price_corrected_at = NULL, updated_by = ?, updated_at = NOW() WHERE id = ? AND COALESCE(is_deleted, 0) = 0',
          [req.user?.id || null, entity.productId]
        );
        resetProducts += result.affectedRows;
      } else {
        const [result] = await connection.query(
          'UPDATE product_variants SET sale_price_corrected_at = NULL, updated_at = NOW() WHERE id = ? AND product_id = ? AND COALESCE(is_deleted, 0) = 0',
          [entity.variantId, entity.productId]
        );
        resetVariants += result.affectedRows;
      }
      const [snapshotResult] = await connection.query(
        'UPDATE product_snapshot SET sale_price_corrected_at = NULL WHERE product_id = ? AND variant_id <=> ?',
        [entity.productId, entity.variantId]
      );
      resetSnapshots += snapshotResult.affectedRows;
    }

    await connection.commit();
    res.json({ success: true, processed: normalized.length, resetProducts, resetVariants, resetSnapshots });
  } catch (err) {
    if (connection) {
      try { await connection.rollback(); } catch { }
    }
    next(err);
  } finally {
    connection?.release();
  }
});

// PATCH /products/bon-price-corrections
// PDG-only catalogue price correction from Bon create/edit forms.
// These values are deliberately independent from the bon item's prix_unitaire.
router.patch('/bon-price-corrections', async (req, res, next) => {
  let connection;
  try {
    if (req.user?.role !== 'PDG') {
      return res.status(403).json({ message: 'Seul le rôle PDG peut corriger les prix de vente produit depuis un bon' });
    }

    await ensureProductsColumns();
    await ensureSalePriceCorrectionColumns();
    const corrections = req.body?.corrections;
    if (!Array.isArray(corrections) || corrections.length === 0) {
      return res.status(400).json({ message: 'corrections array requis' });
    }
    if (corrections.length > 200) {
      return res.status(400).json({ message: 'Maximum 200 corrections par requête' });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    let updatedProducts = 0;
    let updatedVariants = 0;
    let updatedSnapshots = 0;
    const preparedCorrections = [];

    for (const correction of corrections) {
      const productId = Number(correction?.product_id);
      const variantId = correction?.variant_id ? Number(correction.variant_id) : null;
      const prixVente = Number(correction?.prix_vente);
      const prixVente2 = Number(correction?.prix_vente_2);
      const previousPrixVente = Number(correction?.previous_prix_vente);
      const previousPrixVente2 = Number(correction?.previous_prix_vente_2);
      const snapshotIds = [...new Set(
        (Array.isArray(correction?.snapshot_ids) ? correction.snapshot_ids : [])
          .map(Number)
          .filter((id) => Number.isInteger(id) && id > 0)
      )];
      if (
        !Number.isInteger(productId) || productId <= 0 ||
        !Number.isFinite(prixVente) || prixVente < 0 ||
        !Number.isFinite(prixVente2) || prixVente2 < 0
      ) {
        await connection.rollback();
        return res.status(400).json({ message: 'Correction de prix produit invalide' });
      }
      if (snapshotIds.length > 1000) {
        await connection.rollback();
        return res.status(400).json({ message: `Trop de snapshots pour le produit ${productId}` });
      }

      preparedCorrections.push({
        productId,
        variantId,
        prixVente,
        prixVente2,
        previousPrixVente,
        previousPrixVente2,
        snapshotIds,
      });
    }

    const useSnapshot = await hasProductSnapshotTable();
    const snapshotTargetsByCorrection = new Map();

    // Resolve and lock every original price group before changing any price.
    // This prevents one correction's new price from becoming another
    // correction's source price during the same request.
    if (useSnapshot) {
      for (const [correctionIndex, correction] of preparedCorrections.entries()) {
        const sourcePriceGroups = new Map();

        if (correction.snapshotIds.length) {
          const placeholders = correction.snapshotIds.map(() => '?').join(', ');
          const [ownedSnapshots] = await connection.query(
            `SELECT id, variant_id, prix_vente, prix_vente_2
             FROM product_snapshot
             WHERE product_id = ? AND id IN (${placeholders})
             FOR UPDATE`,
            [correction.productId, ...correction.snapshotIds]
          );
          if (ownedSnapshots.length !== correction.snapshotIds.length) {
            await connection.rollback();
            return res.status(400).json({
              message: `Un ou plusieurs snapshots ne correspondent pas au produit ${correction.productId}`,
            });
          }
          for (const snapshot of ownedSnapshots) {
            const snapshotVariantId = snapshot.variant_id == null ? null : Number(snapshot.variant_id);
            sourcePriceGroups.set(
              `${snapshotVariantId ?? 'base'}:${Number(snapshot.prix_vente)}:${Number(snapshot.prix_vente_2)}`,
              {
                variantId: snapshotVariantId,
                prixVente: Number(snapshot.prix_vente),
                prixVente2: Number(snapshot.prix_vente_2),
              }
            );
          }
        } else if (Number.isFinite(correction.previousPrixVente) && Number.isFinite(correction.previousPrixVente2)) {
          sourcePriceGroups.set(
            `${correction.variantId ?? 'base'}:${correction.previousPrixVente}:${correction.previousPrixVente2}`,
            {
              variantId: correction.variantId,
              prixVente: correction.previousPrixVente,
              prixVente2: correction.previousPrixVente2,
            }
          );
        }

        const targetIds = new Set();
        for (const source of sourcePriceGroups.values()) {
          const [matchingSnapshots] = await connection.query(
            `SELECT id
             FROM product_snapshot
             WHERE product_id = ?
               AND variant_id <=> ?
               AND prix_vente <=> ?
               AND prix_vente_2 <=> ?
             FOR UPDATE`,
            [correction.productId, source.variantId, source.prixVente, source.prixVente2]
          );
          matchingSnapshots.forEach((snapshot) => targetIds.add(Number(snapshot.id)));
        }
        snapshotTargetsByCorrection.set(correctionIndex, [...targetIds]);
      }
    }

    for (const [correctionIndex, correction] of preparedCorrections.entries()) {

      const [productResult] = await connection.query(
        `UPDATE products
         SET prix_vente = ?, prix_vente_2 = ?, sale_price_corrected_at = NOW(), updated_by = ?, updated_at = NOW()
         WHERE id = ? AND COALESCE(is_deleted, 0) = 0`,
        [correction.prixVente, correction.prixVente2, req.user?.id || null, correction.productId]
      );
      if (!productResult.affectedRows) {
        const [[product]] = await connection.query(
          'SELECT id FROM products WHERE id = ? AND COALESCE(is_deleted, 0) = 0 LIMIT 1',
          [correction.productId]
        );
        if (!product) {
          await connection.rollback();
          return res.status(404).json({ message: `Produit ${correction.productId} introuvable` });
        }
      }
      updatedProducts += productResult.affectedRows;

      if (Number.isInteger(correction.variantId) && correction.variantId > 0) {
        const [variantResult] = await connection.query(
          `UPDATE product_variants
           SET prix_vente = ?, prix_vente_2 = ?, sale_price_corrected_at = NOW(), updated_at = NOW()
           WHERE id = ? AND product_id = ? AND COALESCE(is_deleted, 0) = 0`,
          [correction.prixVente, correction.prixVente2, correction.variantId, correction.productId]
        );
        updatedVariants += variantResult.affectedRows;
      }

      const targetSnapshotIds = snapshotTargetsByCorrection.get(correctionIndex) || [];
      if (targetSnapshotIds.length) {
        for (let offset = 0; offset < targetSnapshotIds.length; offset += 1000) {
          const idChunk = targetSnapshotIds.slice(offset, offset + 1000);
          const placeholders = idChunk.map(() => '?').join(', ');
          const [snapshotResult] = await connection.query(
            `UPDATE product_snapshot
             SET prix_vente = ?, prix_vente_2 = ?, sale_price_corrected_at = NOW()
             WHERE product_id = ? AND id IN (${placeholders})`,
            [correction.prixVente, correction.prixVente2, correction.productId, ...idChunk]
          );
          updatedSnapshots += snapshotResult.affectedRows;
        }
      }
    }

    await connection.commit();
    revalidateProductIds(preparedCorrections.map(correction => correction.productId));
    res.json({ success: true, updatedProducts, updatedVariants, updatedSnapshots });
  } catch (err) {
    if (connection) {
      try { await connection.rollback(); } catch { }
    }
    next(err);
  } finally {
    connection?.release();
  }
});

// ==================== VARIANT IMAGE ROUTES ====================

// POST /products/:id/variants/:variantId/image — Upload / replace variant main image
router.post('/:id/variants/:variantId/image', upload.single('image'), async (req, res, next) => {
  try {
    await validateProductUploadFiles(req.file ? [req.file] : []);
    await ensureProductsColumns();
    const productId = Number(req.params.id);
    const variantId = Number(req.params.variantId);
    if (isNaN(productId) || isNaN(variantId)) {
      return res.status(400).json({ message: 'IDs invalides' });
    }

    // Verify the variant belongs to the product
    const [rows] = await pool.query(
      'SELECT * FROM product_variants WHERE id = ? AND product_id = ?',
      [variantId, productId]
    );
    if (!rows.length) {
      return res.status(404).json({ message: 'Variante introuvable pour ce produit' });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'Aucune image fournie' });
    }

    const imageUrl = `/uploads/products/${req.file.filename}`;

    const oldImageUrl = rows[0].image_url;
    await pool.query('UPDATE product_variants SET image_url = ? WHERE id = ?', [imageUrl, variantId]);
    if (oldImageUrl && oldImageUrl !== imageUrl) {
      await deleteProductUploadIfUnreferenced(oldImageUrl);
    }

    res.json({ success: true, image_url: imageUrl });
  } catch (err) { next(err); }
});

// DELETE /products/:id/variants/:variantId/image — Remove variant main image
router.delete('/:id/variants/:variantId/image', async (req, res, next) => {
  try {
    await ensureProductsColumns();
    const productId = Number(req.params.id);
    const variantId = Number(req.params.variantId);
    if (isNaN(productId) || isNaN(variantId)) {
      return res.status(400).json({ message: 'IDs invalides' });
    }

    const [rows] = await pool.query(
      'SELECT id, image_url FROM product_variants WHERE id = ? AND product_id = ?',
      [variantId, productId]
    );
    if (!rows.length) {
      return res.status(404).json({ message: 'Variante introuvable pour ce produit' });
    }

    const oldImageUrl = rows[0].image_url;
    await pool.query('UPDATE product_variants SET image_url = NULL WHERE id = ? AND product_id = ?', [variantId, productId]);
    if (oldImageUrl) await deleteProductUploadIfUnreferenced(oldImageUrl);

    res.json({ success: true, image_url: null });
  } catch (err) { next(err); }
});

// PUT /products/:id/variants/:variantId/gallery — Upload new gallery images & delete specified ones
router.put('/:id/variants/:variantId/gallery', upload.array('gallery', 10), async (req, res, next) => {
  try {
    await validateProductUploadFiles(req.files);
    await ensureProductsColumns();
    const productId = Number(req.params.id);
    const variantId = Number(req.params.variantId);
    if (isNaN(productId) || isNaN(variantId)) {
      return res.status(400).json({ message: 'IDs invalides' });
    }

    // Verify the variant belongs to the product
    const [rows] = await pool.query(
      'SELECT * FROM product_variants WHERE id = ? AND product_id = ?',
      [variantId, productId]
    );
    if (!rows.length) {
      return res.status(404).json({ message: 'Variante introuvable pour ce produit' });
    }

    // Handle deletions
    const deletedIdsRaw = req.body?.deleted_gallery_ids;
    if (deletedIdsRaw) {
      let deletedIds;
      try { deletedIds = JSON.parse(deletedIdsRaw); } catch { deletedIds = []; }
      if (Array.isArray(deletedIds) && deletedIds.length > 0) {
        const [oldImages] = await pool.query(
          'SELECT id, image_url FROM variant_images WHERE id IN (?) AND variant_id = ?',
          [deletedIds, variantId]
        );
        await pool.query('DELETE FROM variant_images WHERE id IN (?) AND variant_id = ?', [deletedIds, variantId]);
        for (const img of oldImages) {
          await deleteProductUploadIfUnreferenced(img.image_url);
        }
      }
    }

    // Handle new gallery uploads
    const files = req.files || [];
    const [maxPos] = await pool.query(
      'SELECT COALESCE(MAX(position), 0) AS maxPos FROM variant_images WHERE variant_id = ?',
      [variantId]
    );
    let pos = (maxPos[0]?.maxPos || 0) + 1;

    const inserted = [];
    for (const f of files) {
      const imageUrl = `/uploads/products/${f.filename}`;
      const [result] = await pool.query(
        'INSERT INTO variant_images (variant_id, image_url, position) VALUES (?, ?, ?)',
        [variantId, imageUrl, pos++]
      );
      inserted.push({ id: result.insertId, image_url: imageUrl });
    }

    // Return updated gallery
    const [gallery] = await pool.query(
      'SELECT * FROM variant_images WHERE variant_id = ? ORDER BY position ASC',
      [variantId]
    );

    res.json({ success: true, gallery, inserted });
  } catch (err) { next(err); }
});

// GET /products/last-commandes
// Retourne pour chaque product/variant le dernier bon de commande associé
router.get('/last-commandes', async (_req, res, next) => {
  try {
    const sql = `
      -- For each product + variant (variant NULL treated separately), find the latest bons_commande
      SELECT
        t.product_id,
        NULLIF(t.variant_key, 0) AS variant_id,
        b.id AS bon_id,
        b.numero,
        b.date_creation,
        ci.quantite AS item_quantite,
        ci.prix_unitaire AS item_prix_unitaire
      FROM (
        SELECT
          ci.product_id,
          COALESCE(ci.variant_id, 0) AS variant_key,
          MAX(CONCAT(b.date_creation, ' ', LPAD(b.id, 10, '0'))) AS max_key
        FROM commande_items ci
        JOIN bons_commande b ON ci.bon_commande_id = b.id
        WHERE LOWER(TRIM(COALESCE(b.statut, ''))) IN ('validé','valide','livré','livre','facturé','facture')
        GROUP BY ci.product_id, COALESCE(ci.variant_id, 0)
      ) t
      JOIN commande_items ci ON ci.product_id = t.product_id AND COALESCE(ci.variant_id, 0) = t.variant_key
      JOIN bons_commande b ON ci.bon_commande_id = b.id AND CONCAT(b.date_creation, ' ', LPAD(b.id, 10, '0')) = t.max_key
      ORDER BY t.product_id, t.variant_key;
    `;

    const [rows] = await pool.query(sql);
    res.json(rows.map(r => ({
      product_id: r.product_id,
      variant_id: r.variant_id,
      bon_id: r.bon_id,
      numero: r.numero,
      date_creation: r.date_creation,
      quantite: Number(r.item_quantite || 0),
      prix_unitaire: Number(r.item_prix_unitaire || 0)
    })));
  } catch (err) { next(err); }
});
export default router;
