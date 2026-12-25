import { ensureEcommerceOrderNotificationSchema, recordEcommerceOrderNotification, emitEcommerceOrderCreated } from '../../utils/ecommerceOrderNotifications.js';
import { validateOrderTransition, ORDER_STATUS_LABELS } from '../../utils/ecommerceOrderWorkflow.js';
import { createEcommerceOrderEditHandler, ecommerceOrderEditVersion } from '../../utils/ecommerceOrderEdit.js';
import { Router } from 'express';
import pool from '../../db/pool.js';
import { awardEcommerceOrderRemise } from '../../utils/ecommerceOrderRemise.js';
import {
  ensureContactsCheckoutColumns,
  ensureContactsRemiseBalance,
  ensureEcommerceOrderItemsRemiseColumns,
  ensureEcommerceOrdersRemiseColumns,
  ensureProductRemiseColumns
} from '../../utils/ensureRemiseSchema.js';
import { phone9Sql } from '../../utils/soldeCumule.js';
import { getEcommerceCredit, projectEcommerceCredit } from '../../utils/ecommerceCredit.js';
import { calculateEcommerceShipping, getDistanceRatePerKm } from '../../utils/ecommerceShipping.js';
import { getStoreLocation, haversineDistanceKm, readShippingLocation } from '../../utils/geo.js';
import { isCmiConfigured } from '../../utils/cmiPayment.js';
import { cmiOrderToken, createCmiPaymentForOrder } from './cmiPayments.js';
import { unitFromRow, unitSellingPrice } from '../../utils/unitPrice.js';
import { contactLocale, notifyCustomer, orderStatusMessage, remiseCreditedMessage } from '../../utils/customerNotify.js';
import { loadStatementLines } from '../../utils/statementLines.js';
import { sanitizeReturnUrl } from '../../utils/paymentReturn.js';
import { STATEMENT_UNION_SQL } from '../../utils/statementBalance.js';
import { orderTracking } from '../../utils/orderTracking.js';
import { loadEcommerceBonsAccess, loadEcommerceBonsFullAccess } from '../../utils/ecommerceBonPermissions.js';
import { applyClientPrix2ToRows, ensureEcommerceProgramSchema } from '../../utils/ecommerceClientProgram.js';
import { createInStoreOrderHandler, searchEcommerceClientsHandler } from '../../utils/ecommerceInStoreOrder.js';

async function ensureRemiseSchema() {
  try {
    await ensureProductRemiseColumns(pool);
    await ensureContactsRemiseBalance(pool);
    await ensureContactsCheckoutColumns(pool);
    await ensureEcommerceOrdersRemiseColumns(pool);
    await ensureEcommerceOrderItemsRemiseColumns(pool);
  } catch (e) {
    console.error('ensureRemiseSchema:', e);
  }
}
ensureRemiseSchema();
ensureEcommerceProgramSchema().catch((e) => console.error('ensureEcommerceProgramSchema:', e));

const router = Router();

const MAX_ORDER_ITEMS = 50;
// No per-item limit for customers (owner decision, Dec 2026): only a sanity cap against absurd numbers.
const MAX_ITEM_QUANTITY = 100000;

function createIpRateLimiter({ windowMs, max, errorType }) {
  const buckets = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const current = buckets.get(key);
    const bucket = !current || current.resetAt <= now
      ? { count: 0, resetAt: now + windowMs }
      : current;

    bucket.count += 1;
    buckets.set(key, bucket);

    if (buckets.size > 10000) {
      for (const [bucketKey, value] of buckets) {
        if (value.resetAt <= now) buckets.delete(bucketKey);
      }
      while (buckets.size > 10000) {
        const oldestKey = buckets.keys().next().value;
        buckets.delete(oldestKey);
      }
    }

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
    res.setHeader('RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));
    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      return res.status(429).json({
        message: 'Trop de requêtes, veuillez réessayer plus tard',
        error_type: errorType,
      });
    }
    return next();
  };
}

const quoteRateLimit = createIpRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 60,
  errorType: 'QUOTE_RATE_LIMITED',
});
const checkoutRateLimit = createIpRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 10,
  errorType: 'CHECKOUT_RATE_LIMITED',
});

function validateRequestedItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return { message: 'Aucun article fourni', error_type: 'ITEMS_REQUIRED' };
  }
  if (items.length > MAX_ORDER_ITEMS) {
    return {
      message: `Une commande ne peut pas contenir plus de ${MAX_ORDER_ITEMS} articles`,
      error_type: 'TOO_MANY_ITEMS',
    };
  }
  for (const item of items) {
    const quantity = Number(item?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
      return {
        message: `La quantité doit être un entier entre 1 et ${MAX_ITEM_QUANTITY}`,
        error_type: 'QUANTITY_INVALID',
        product_id: item?.product_id ?? null,
      };
    }
  }
  return null;
}

function validateCalculatedPrice(price, item) {
  if (!Number.isFinite(price) || price <= 0) {
    return {
      message: `Prix de vente invalide pour ${item.designation}`,
      error_type: 'PRICE_INVALID',
      product_id: item.product_id,
    };
  }
  return null;
}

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

let _hasEcommerceOrderItemsIsIndisponibleColumnCache = null;
async function hasEcommerceOrderItemsIsIndisponibleColumn(db) {
  if (_hasEcommerceOrderItemsIsIndisponibleColumnCache !== null) {
    return _hasEcommerceOrderItemsIsIndisponibleColumnCache;
  }
  try {
    const [rows] = await db.query(
      `SELECT COUNT(*) AS cnt
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'ecommerce_order_items'
         AND COLUMN_NAME = 'is_indisponible'`
    );
    _hasEcommerceOrderItemsIsIndisponibleColumnCache = Number(rows?.[0]?.cnt || 0) > 0;
  } catch (e) {
    _hasEcommerceOrderItemsIsIndisponibleColumnCache = false;
  }
  return _hasEcommerceOrderItemsIsIndisponibleColumnCache;
}

export async function ensureEcommerceSnapshotAllocationsTable(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS ecommerce_order_item_snapshot_allocations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      order_id INT NOT NULL,
      order_item_id INT NOT NULL,
      product_id INT NOT NULL,
      variant_id INT NULL,
      snapshot_id INT NOT NULL,
      quantity DECIMAL(12,3) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_order_id (order_id),
      INDEX idx_order_item_id (order_item_id),
      INDEX idx_snapshot_id (snapshot_id)
    ) ENGINE=InnoDB
  `);
}

async function consumeSnapshotStockFIFO(connection, { productId, variantId, quantity, allowPartial = false }) {
  const qtyRequested = Number(quantity);
  if (!Number.isFinite(qtyRequested) || qtyRequested <= 0) return [];

  const [snapshotRows] = await connection.query(
    `SELECT id, quantite
     FROM product_snapshot
     WHERE product_id = ?
       AND ((variant_id = ?) OR (variant_id IS NULL AND ? IS NULL))
       AND COALESCE(en_validation, 0) <> 0
       AND quantite > 0
     ORDER BY created_at ASC, id ASC
     FOR UPDATE`,
    [productId, variantId, variantId]
  );

  const available = snapshotRows.reduce((sum, r) => sum + Number(r.quantite || 0), 0);
  if (available < qtyRequested && !allowPartial) {
    const err = new Error('INSUFFICIENT_SNAPSHOT_STOCK');
    err.code = 'INSUFFICIENT_SNAPSHOT_STOCK';
    err.available = available;
    err.requested = qtyRequested;
    throw err;
  }

  const allocations = [];
  const qtyToConsume = allowPartial ? Math.min(qtyRequested, available) : qtyRequested;
  if (!(qtyToConsume > 0)) return [];

  let remaining = qtyToConsume;

  for (const row of snapshotRows) {
    if (remaining <= 0) break;
    const rowQty = Number(row.quantite || 0);
    if (!(rowQty > 0)) continue;
    const take = Math.min(remaining, rowQty);
    await connection.query(
      `UPDATE product_snapshot
       SET quantite = quantite - ?
       WHERE id = ?`,
      [take, row.id]
    );
    allocations.push({ snapshot_id: row.id, quantity: take });
    remaining -= take;
  }

  return allocations;
}

async function restoreQuantityToActiveSnapshot(connection, { productId, variantId, quantity }) {
  const [rows] = await connection.query(
    `SELECT id
     FROM product_snapshot
     WHERE product_id = ?
       AND ((variant_id = ?) OR (variant_id IS NULL AND ? IS NULL))
       AND COALESCE(en_validation, 0) <> 0
     ORDER BY created_at DESC, id DESC
     LIMIT 1
     FOR UPDATE`,
    [productId, variantId, variantId]
  );
  if (rows.length > 0) {
    await connection.query('UPDATE product_snapshot SET quantite = quantite + ? WHERE id = ?', [quantity, rows[0].id]);
    return rows[0].id;
  }

  const [priceRows] = await connection.query(
    variantId
      ? `SELECT COALESCE(pv.prix_vente, p.prix_vente, 0) AS prix_vente
         FROM product_variants pv JOIN products p ON p.id = pv.product_id
         WHERE pv.id = ? AND pv.product_id = ?`
      : 'SELECT COALESCE(prix_vente, 0) AS prix_vente FROM products WHERE id = ?',
    variantId ? [variantId, productId] : [productId]
  );
  const [insertResult] = await connection.query(
    `INSERT INTO product_snapshot (product_id, variant_id, prix_vente, quantite, en_validation, created_at)
     VALUES (?, ?, ?, ?, 1, NOW())`,
    [productId, variantId, Number(priceRows?.[0]?.prix_vente || 0), quantity]
  );
  return insertResult.insertId;
}

async function restoreEcommerceOrderStock(connection, orderId, { allocationsReady = false } = {}) {
  const snapshotEnabled = await hasProductSnapshotTable(connection);
  const [items] = await connection.query(
    `SELECT oi.id, oi.product_id, oi.variant_id, oi.quantity,
            oi.quantity * COALESCE(NULLIF(pu.conversion_factor, 0), 1) AS quantity_base,
            COALESCE(oi.is_indisponible, 0) AS is_indisponible
     FROM ecommerce_order_items oi
     LEFT JOIN product_units pu ON pu.id = oi.unit_id AND pu.product_id = oi.product_id
     WHERE oi.order_id = ?`,
    [orderId]
  );

  if (!snapshotEnabled) {
    for (const item of items) {
      if (Number(item.is_indisponible) === 1) continue;
      const quantity = Number(item.quantity_base || 0);
      if (item.variant_id) {
        await connection.query('UPDATE product_variants SET stock_quantity = stock_quantity + ? WHERE id = ?', [quantity, item.variant_id]);
      } else {
        await connection.query('UPDATE products SET stock_partage_ecom_qty = stock_partage_ecom_qty + ? WHERE id = ?', [quantity, item.product_id]);
      }
    }
    return;
  }

  if (!allocationsReady) await ensureEcommerceSnapshotAllocationsTable(connection);
  const [allocs] = await connection.query(
    `SELECT snapshot_id, quantity, product_id, variant_id
     FROM ecommerce_order_item_snapshot_allocations
     WHERE order_id = ?`,
    [orderId]
  );

  if (allocs.length > 0) {
    for (const alloc of allocs) {
      const [result] = await connection.query(
        `UPDATE product_snapshot SET quantite = quantite + ?
         WHERE id = ? AND COALESCE(en_validation, 0) <> 0`,
        [alloc.quantity, alloc.snapshot_id]
      );
      if (Number(result?.affectedRows || 0) === 0) {
        await restoreQuantityToActiveSnapshot(connection, {
          productId: alloc.product_id,
          variantId: alloc.variant_id || null,
          quantity: Number(alloc.quantity),
        });
      }
    }
    return;
  }

  // Legacy orders may predate the allocation table. Do not restore lines that
  // were never fulfilled (is_indisponible = 1).
  for (const item of items) {
    if (Number(item.is_indisponible) === 1) continue;
    await restoreQuantityToActiveSnapshot(connection, {
      productId: item.product_id,
      variantId: item.variant_id || null,
      quantity: Number(item.quantity_base || 0),
    });
  }
}

// ==================== QUOTE (NO ORDER CREATION) ====================
// POST /api/ecommerce/orders/quote
// Purpose: compute totals + shipping for checkout step 1/summary UI.
// Notes:
// - Uses the same pricing/validation rules as checkout.
// - Does NOT create an order and does NOT decrement stock.
router.post('/quote', quoteRateLimit, async (req, res, next) => {
  try { await ensureEcommerceProgramSchema(); }
  catch (error) { return next(error); }
  const connection = await pool.getConnection();

  try {
    const snapshotEnabled = await hasProductSnapshotTable(connection);
    const {
      delivery_method = 'delivery', // 'delivery' | 'pickup'
      promo_code,
      use_cart = true,
      items = [],
      // The delivery point (shipping_location, shipping_lat/lng, shipping_latitude/longitude) is read by readShippingLocation.
    } = req.body || {};

    const rawUserId = req.user?.id || null;
    const role = req.user?.role != null ? String(req.user.role).trim() : '';
    const isEmployeeToken = role.length > 0 && req.user?.cin != null && req.user?.type_compte == null;
    const userId = isEmployeeToken ? null : rawUserId;

    const normalizedDeliveryMethod = String(delivery_method || 'delivery').trim();
    const allowedDeliveryMethods = new Set(['delivery', 'pickup']);
    if (!allowedDeliveryMethods.has(normalizedDeliveryMethod)) {
      return res.status(400).json({
        message: 'Mode de livraison invalide',
        field: 'delivery_method',
        allowed: Array.from(allowedDeliveryMethods),
      });
    }

    let orderItems = [];

    // Optional: compute store<->customer distance for delivery quotes.
    // Frontend can send one of:
    // - shipping_location: { lat, lng }
    // - customer_location: { lat, lng }
    // - shipping_lat + shipping_lng
    const storeLocation = getStoreLocation();
    // (the website's checkout also sends shipping_latitude + shipping_longitude)
    const customerLocation = readShippingLocation(req.body);
    const distanceKmRaw = normalizedDeliveryMethod === 'delivery'
      ? haversineDistanceKm(storeLocation, customerLocation)
      : null;
    const distanceKm = distanceKmRaw == null ? null : Math.round(Number(distanceKmRaw) * 1000) / 1000;

    if (use_cart) {
      if (!userId) {
        return res.status(401).json({
          message: 'Authentification requise pour utiliser le panier',
          error_type: 'AUTH_REQUIRED_FOR_CART',
        });
      }

      const cartItemsQuery = snapshotEnabled
        ? `
        SELECT 
          ci.id as cart_item_id,
          ci.product_id,
          ci.variant_id,
          ci.unit_id,
          ci.quantity,
          p.designation,
          p.designation_ar,
          p.prix_vente as base_price,
          (
            SELECT NULLIF(ps.prix_vente, 0)
            FROM product_snapshot ps
            WHERE ps.product_id = p.id AND ps.variant_id IS NULL
              AND COALESCE(ps.en_validation, 0) <> 0
            ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
            LIMIT 1
          ) as snapshot_base_price,
          (
            SELECT COALESCE(SUM(ps.quantite), 0)
            FROM product_snapshot ps
            WHERE ps.product_id = p.id AND ps.variant_id IS NULL
              AND COALESCE(ps.en_validation, 0) <> 0
          ) as snapshot_stock,
          p.pourcentage_promo,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.prix_achat END as product_prix_achat,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.cout_revient END as product_cout_revient,
          p.kg as product_kg,
          p.stock_partage_ecom_qty,
          p.has_variants,
          p.is_obligatoire_variant,
          p.ecom_published,
          p.is_deleted,
          p.est_service,
          p.non_stockable,
          pv.variant_name,
          pv.variant_type,
          pv.prix_vente as variant_price,
          (
            SELECT NULLIF(ps.prix_vente, 0)
            FROM product_snapshot ps
            WHERE ps.variant_id = pv.id
              AND COALESCE(ps.en_validation, 0) <> 0
            ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
            LIMIT 1
          ) as snapshot_variant_price,
          (
            SELECT COALESCE(SUM(ps.quantite), 0)
            FROM product_snapshot ps
            WHERE ps.variant_id = pv.id
              AND COALESCE(ps.en_validation, 0) <> 0
          ) as snapshot_variant_stock,
          pv.prix_achat as variant_prix_achat,
          pv.cout_revient as variant_cout_revient,
          pv.stock_quantity as variant_stock,
          pu.id AS validated_unit_id,
          COALESCE(NULLIF(pu.unit_name, ''), NULLIF(p.base_unit, ''), 'unité') AS unit_name,
          pu.conversion_factor,
          pu.prix_vente AS unit_prix_vente,
          pu.facteur_isNormal AS unit_facteur_is_normal,
          pu.is_default AS unit_is_default
        FROM cart_items ci
        INNER JOIN products p ON ci.product_id = p.id
        LEFT JOIN product_variants pv ON ci.variant_id = pv.id
        LEFT JOIN product_units pu ON ci.unit_id = pu.id AND pu.product_id = p.id
        WHERE ci.user_id = ?
          AND COALESCE(p.est_service, 0) = 0
          AND COALESCE(p.non_stockable, 0) = 0
      `
        : `
        SELECT 
          ci.id as cart_item_id,
          ci.product_id,
          ci.variant_id,
          ci.unit_id,
          ci.quantity,
          p.designation,
          p.designation_ar,
          p.prix_vente as base_price,
          p.pourcentage_promo,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.prix_achat END as product_prix_achat,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.cout_revient END as product_cout_revient,
          p.kg as product_kg,
          p.stock_partage_ecom_qty,
          p.has_variants,
          p.is_obligatoire_variant,
          p.ecom_published,
          p.is_deleted,
          p.est_service,
          p.non_stockable,
          pv.variant_name,
          pv.variant_type,
          pv.prix_vente as variant_price,
          pv.prix_achat as variant_prix_achat,
          pv.cout_revient as variant_cout_revient,
          pv.stock_quantity as variant_stock,
          pu.id AS validated_unit_id,
          COALESCE(NULLIF(pu.unit_name, ''), NULLIF(p.base_unit, ''), 'unité') AS unit_name,
          pu.conversion_factor,
          pu.prix_vente AS unit_prix_vente,
          pu.facteur_isNormal AS unit_facteur_is_normal,
          pu.is_default AS unit_is_default
        FROM cart_items ci
        INNER JOIN products p ON ci.product_id = p.id
        LEFT JOIN product_variants pv ON ci.variant_id = pv.id
        LEFT JOIN product_units pu ON ci.unit_id = pu.id AND pu.product_id = p.id
        WHERE ci.user_id = ?
          AND COALESCE(p.est_service, 0) = 0
          AND COALESCE(p.non_stockable, 0) = 0
      `;

      const [cartItems] = await connection.query(cartItemsQuery, [userId]);

      if (cartItems.length === 0) {
        return res.status(400).json({ message: 'Panier vide' });
      }

      orderItems = cartItems;
    } else {
      const itemsError = validateRequestedItems(items);
      if (itemsError) return res.status(400).json(itemsError);

      for (const item of items) {
        const productQuery = snapshotEnabled
          ? `
          SELECT 
            p.id as product_id,
            p.designation,
            p.designation_ar,
            p.prix_vente as base_price,
            (
              SELECT NULLIF(ps.prix_vente, 0)
              FROM product_snapshot ps
              WHERE ps.product_id = p.id AND ps.variant_id IS NULL
                AND COALESCE(ps.en_validation, 0) <> 0
              ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
              LIMIT 1
            ) as snapshot_base_price,
            (
              SELECT COALESCE(SUM(ps.quantite), 0)
              FROM product_snapshot ps
              WHERE ps.product_id = p.id AND ps.variant_id IS NULL
                AND COALESCE(ps.en_validation, 0) <> 0
            ) as snapshot_stock,
            p.pourcentage_promo,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.prix_achat END as product_prix_achat,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.cout_revient END as product_cout_revient,
            p.kg as product_kg,
            p.stock_partage_ecom_qty,
            p.has_variants,
            p.is_obligatoire_variant,
            p.ecom_published,
            p.is_deleted,
            p.est_service,
            p.non_stockable,
            pv.variant_name,
            pv.variant_type,
            pv.prix_vente as variant_price,
            (
              SELECT NULLIF(ps.prix_vente, 0)
              FROM product_snapshot ps
              WHERE ps.variant_id = pv.id
                AND COALESCE(ps.en_validation, 0) <> 0
              ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
              LIMIT 1
            ) as snapshot_variant_price,
            (
              SELECT COALESCE(SUM(ps.quantite), 0)
              FROM product_snapshot ps
              WHERE ps.variant_id = pv.id
                AND COALESCE(ps.en_validation, 0) <> 0
            ) as snapshot_variant_stock,
            pv.prix_achat as variant_prix_achat,
            pv.cout_revient as variant_cout_revient,
            pv.stock_quantity as variant_stock,
            pu.id AS validated_unit_id,
            COALESCE(NULLIF(pu.unit_name, ''), NULLIF(p.base_unit, ''), 'unité') AS unit_name,
            pu.conversion_factor,
            pu.prix_vente AS unit_prix_vente,
            pu.facteur_isNormal AS unit_facteur_is_normal,
            pu.is_default AS unit_is_default
          FROM products p
          LEFT JOIN product_variants pv ON pv.id = ? AND pv.product_id = p.id
          LEFT JOIN product_units pu ON pu.id = ? AND pu.product_id = p.id
          WHERE p.id = ?
        `
          : `
          SELECT 
            p.id as product_id,
            p.designation,
            p.designation_ar,
            p.prix_vente as base_price,
            p.pourcentage_promo,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.prix_achat END as product_prix_achat,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.cout_revient END as product_cout_revient,
            p.kg as product_kg,
            p.stock_partage_ecom_qty,
            p.has_variants,
            p.is_obligatoire_variant,
            p.ecom_published,
            p.is_deleted,
            p.est_service,
            p.non_stockable,
            pv.variant_name,
            pv.variant_type,
            pv.prix_vente as variant_price,
            pv.prix_achat as variant_prix_achat,
            pv.cout_revient as variant_cout_revient,
            pv.stock_quantity as variant_stock,
            pu.id AS validated_unit_id,
            COALESCE(NULLIF(pu.unit_name, ''), NULLIF(p.base_unit, ''), 'unité') AS unit_name,
            pu.conversion_factor,
            pu.prix_vente AS unit_prix_vente,
            pu.facteur_isNormal AS unit_facteur_is_normal,
            pu.is_default AS unit_is_default
          FROM products p
          LEFT JOIN product_variants pv ON pv.id = ? AND pv.product_id = p.id
          LEFT JOIN product_units pu ON pu.id = ? AND pu.product_id = p.id
          WHERE p.id = ?
        `;

        const [productRows] = await connection.query(productQuery, [item.variant_id || null, item.unit_id || null, item.product_id]);

        if (productRows.length === 0) {
          return res.status(400).json({
            message: `Produit introuvable: ${item.product_id}`
          });
        }

        orderItems.push({
          ...productRows[0],
          variant_id: item.variant_id || null,
          unit_id: item.unit_id || null,
          quantity: item.quantity,
        });
      }
    }

    await applyClientPrix2ToRows(connection, userId, orderItems);
    const orderItemsError = validateRequestedItems(orderItems);
    if (orderItemsError) return res.status(400).json(orderItemsError);

    // Validate items and compute subtotal
    let subtotal = 0;
    const validatedItems = [];

    for (const item of orderItems) {
      if (!item.ecom_published || item.is_deleted || item.est_service || item.non_stockable) {
        return res.status(400).json({
          message: `Produit non disponible: ${item.designation}`
        });
      }

      const requiresVariant = Number(item.has_variants || 0) === 1 && Number(item.is_obligatoire_variant || 0) === 1;
      if (requiresVariant && !item.variant_id) {
        return res.status(400).json({
          message: `Variante obligatoire pour ${item.designation}`,
          error_type: 'VARIANT_REQUIRED',
          product_id: item.product_id
        });
      }

      if (item.variant_id && item.variant_name == null) {
        return res.status(400).json({
          message: `Variante invalide pour ${item.designation}`,
          error_type: 'VARIANT_INVALID',
          product_id: item.product_id,
          variant_id: item.variant_id
        });
      }

      if (item.unit_id && Number(item.validated_unit_id) !== Number(item.unit_id)) {
        return res.status(400).json({
          message: `Unité invalide pour ${item.designation}`,
          error_type: 'UNIT_INVALID',
          product_id: item.product_id,
          unit_id: item.unit_id,
        });
      }

      // Effective selling price
      let unitPrice = snapshotEnabled
        ? Number(item.snapshot_base_price ?? item.base_price)
        : Number(item.base_price);
      if (item.variant_id) {
        const candidate = snapshotEnabled
          ? (item.snapshot_variant_price ?? item.variant_price)
          : item.variant_price;
        if (candidate !== null && candidate !== undefined) unitPrice = Number(candidate);
      }

      // Unit cost for profit (variant preferred)
      let unitCost = 0;
      if (item.variant_id) {
        const vCout = item.variant_cout_revient;
        const vAchat = item.variant_prix_achat;
        if (vCout !== undefined && vCout !== null) unitCost = Number(vCout) || 0;
        else if (vAchat !== undefined && vAchat !== null) unitCost = Number(vAchat) || 0;
      }
      if (!unitCost) {
        const pCout = item.product_cout_revient;
        const pAchat = item.product_prix_achat;
        if (pCout !== undefined && pCout !== null) unitCost = Number(pCout) || 0;
        else if (pAchat !== undefined && pAchat !== null) unitCost = Number(pAchat) || 0;
      }

      // Unit conversion
      let kgPerUnit = Number(item.product_kg || 0);
      let stockQuantityBase = Number(item.quantity);
      if (item.unit_id && item.conversion_factor !== null && item.conversion_factor !== undefined) {
        const factor = Number(item.conversion_factor || 1);
        // Prix manuel de l'unité (back-office) ou prix de base × facteur ; le coût reste proportionnel au facteur.
        unitPrice = unitSellingPrice(unitPrice, unitFromRow(item), { hasVariant: Boolean(item.variant_id) });
        unitCost = unitCost * factor;
        kgPerUnit = kgPerUnit * factor;
        stockQuantityBase = stockQuantityBase * factor;
      }

      // Apply product promo
      const promoPercentage = Number(item.pourcentage_promo || 0);
      const priceAfterPromo = promoPercentage > 0
        ? unitPrice * (1 - promoPercentage / 100)
        : unitPrice;

      const priceError = validateCalculatedPrice(priceAfterPromo, item);
      if (priceError) return res.status(400).json(priceError);

      const itemSubtotal = priceAfterPromo * Number(item.quantity);
      const discountAmount = promoPercentage > 0
        ? (unitPrice - priceAfterPromo) * Number(item.quantity)
        : 0;

      subtotal += itemSubtotal;

      validatedItems.push({
        product_id: item.product_id,
        variant_id: item.variant_id,
        unit_id: item.unit_id,
        product_name: item.designation,
        product_name_ar: item.designation_ar,
        variant_name: item.variant_name,
        variant_type: item.variant_type,
        unit_name: item.unit_name,
        unit_price: priceAfterPromo,
        quantity: Number(item.quantity),
        stock_quantity_base: stockQuantityBase,
        subtotal: itemSubtotal,
        discount_percentage: promoPercentage,
        discount_amount: discountAmount,

        // profit/shipping inputs (not returned)
        prix_unitaire: priceAfterPromo,
        quantite: Number(item.quantity),
        cout_revient: unitCost > 0 ? unitCost : null,
        kg: kgPerUnit,
      });
    }

    const taxAmount = 0;
    const shippingCalc = calculateEcommerceShipping({
      deliveryMethod: normalizedDeliveryMethod,
      items: validatedItems,
      distanceKm,
    });
    const shippingCost = Number(shippingCalc?.shippingCost || 0);

    let discountAmount = validatedItems.reduce((sum, it) => sum + Number(it.discount_amount || 0), 0);

    // Promo code validation (same rules as checkout)
    let promoDiscountAmount = 0;
    let appliedPromoCode = null;
    if (promo_code) {
      const [promoRows] = await connection.query(`
        SELECT id, code, type, value, max_discount_amount, min_order_amount, max_redemptions, redeemed_count, active,
               start_date, end_date
        FROM ecommerce_promo_codes
        WHERE code = ? AND active = 1
        LIMIT 1
      `, [promo_code]);

      if (promoRows.length === 0) {
        return res.status(400).json({ message: 'Code promo invalide ou inactif' });
      }

      const promo = promoRows[0];
      const now = new Date();
      if (promo.start_date && now < new Date(promo.start_date)) {
        return res.status(400).json({ message: 'Code promo pas encore actif' });
      }
      if (promo.end_date && now > new Date(promo.end_date)) {
        return res.status(400).json({ message: 'Code promo expiré' });
      }
      if (promo.max_redemptions !== null && promo.max_redemptions > 0 && promo.redeemed_count >= promo.max_redemptions) {
        return res.status(400).json({ message: 'Code promo a atteint sa limite d\'utilisation' });
      }
      if (promo.min_order_amount && subtotal < Number(promo.min_order_amount)) {
        return res.status(400).json({ message: 'Montant minimum non atteint pour le code promo' });
      }

      if (promo.type === 'percentage') {
        promoDiscountAmount = (Number(promo.value) / 100) * subtotal;
      } else {
        promoDiscountAmount = Number(promo.value);
      }
      if (promo.max_discount_amount) {
        promoDiscountAmount = Math.min(promoDiscountAmount, Number(promo.max_discount_amount));
      }
      promoDiscountAmount = Math.max(0, Math.min(promoDiscountAmount, subtotal));
      discountAmount += promoDiscountAmount;
      appliedPromoCode = promo.code;
    }

    const totalAmount = Math.max(0, subtotal + taxAmount + shippingCost - promoDiscountAmount);

    const shippingLabel = shippingCost <= 0.000001 ? 'Gratuit' : `${Number(shippingCost).toFixed(2)} MAD`;

    return res.json({
      delivery_method: normalizedDeliveryMethod,
      currency: 'MAD',
      totals: {
        subtotal: Math.round(Number(subtotal || 0) * 100) / 100,
        tax_amount: Math.round(Number(taxAmount || 0) * 100) / 100,
        shipping_cost: Math.round(Number(shippingCost || 0) * 100) / 100,
        discount_amount: Math.round(Number(discountAmount || 0) * 100) / 100,
        promo_code: appliedPromoCode,
        promo_discount_amount: Math.round(Number(promoDiscountAmount || 0) * 100) / 100,
        total_amount: Math.round(Number(totalAmount || 0) * 100) / 100,
      },
      summary: {
        items_count: validatedItems.length,
        shipping_label: shippingLabel,
      },
      // Why the delivery costs what it costs, for the customer (never the margin itself): free, flat rate, or
      // priced by distance (km × the rate of the distance's tier).
      shipping: {
        reason: shippingCalc?.reason ?? null,
        free: shippingCost <= 0.000001,
        flat_rate: 30,
        distance_km: distanceKm,
        rate_per_km: /distance_priced$/.test(String(shippingCalc?.reason || '')) ? getDistanceRatePerKm(distanceKm) : null,
        total_kg: Number(shippingCalc?.totalKg || 0) || null,
      },
    });
  } catch (err) {
    next(err);
  } finally {
    connection.release();
  }
});

function splitFullName(fullName) {
  const name = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (!name) return { prenom: null, nom: null, nom_complet: null };
  const parts = name.split(' ');
  const prenom = parts[0] || null;
  const nom = parts.length > 1 ? parts.slice(1).join(' ') : null;
  return { prenom, nom, nom_complet: name };
}

function formatContactAdresse({ shipping_address_line1, shipping_address_line2 }) {
  return [shipping_address_line1, shipping_address_line2]
    .filter((v) => v != null && String(v).trim() !== '')
    .map((v) => String(v).trim())
    .join('\n');
}

// Generate unique order number
function generateOrderNumber() {
  const timestamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `ORD-${timestamp}-${random}`;
}

// ==================== CREATE ORDER (CHECKOUT) ====================
// POST /api/ecommerce/orders - Create order from cart or direct items
router.post('/', checkoutRateLimit, async (req, res, next) => {
  try { await ensureEcommerceOrderNotificationSchema(); await ensureEcommerceProgramSchema(); }
  catch (error) { return next(error); }
  const connection = await pool.getConnection();
  
  try {
    await connection.beginTransaction();

    const snapshotEnabled = await hasProductSnapshotTable(connection);
    if (snapshotEnabled) {
      await ensureEcommerceSnapshotAllocationsTable(connection);
    }

    // Safety: never accept raw card details in this API.
    // If you integrate card payments, only send a provider token/intent id.
    const forbiddenCardKeys = [
      'card_number',
      'cardNumber',
      'card_cvc',
      'cvc',
      'cvv',
      'exp_month',
      'expMonth',
      'exp_year',
      'expYear',
      'expiry',
      'expiration',
      'cardholder_name',
      'cardholderName',
    ];
    const receivedForbidden = forbiddenCardKeys.filter((k) => req.body?.[k] != null && String(req.body[k]).trim() !== '');
    if (receivedForbidden.length > 0) {
      await connection.rollback();
      return res.status(400).json({
        message: 'Ne jamais envoyer les données de carte bancaire (numéro/CVV/expiration).',
        forbidden_fields: receivedForbidden,
      });
    }

    // `let`: the e-mail is normalised below (optional, lower case).
    let {
      // Customer info (required for both guest and authenticated)
      customer_name,
      customer_email,
      customer_phone,
      
      // Shipping address (required)
      shipping_address_line1,
      shipping_address_line2,
      shipping_city,
      shipping_state,
      shipping_postal_code,
      shipping_country = 'Morocco',

      // Delivery method
      delivery_method = 'delivery', // 'delivery' | 'pickup'
      pickup_location_id,

      // Order details
      payment_method = 'cash_on_delivery', // 'cash_on_delivery', 'card', 'solde', 'pay_in_store'
      payment_locale, // langue de la page de paiement CMI (fr | ar | en)
      customer_notes,
      // Optional promo code
      promo_code,
      
      // Remise (loyalty balance) usage
      remise_to_use,
      use_remise_balance,

      // Items can come from cart or be provided directly
      use_cart = true, // If true, use user's cart; if false, use items array
      items = [], // For guest checkout or direct order: [{product_id, variant_id?, unit_id?, quantity}]

      // Coordinates: read by readShippingLocation (shipping_location, shipping_lat/lng, shipping_latitude/longitude)
    } = req.body;

    const rawUserId = req.user?.id || null; // NULL for guest orders
    const role = req.user?.role != null ? String(req.user.role).trim() : '';
    const isEmployeeToken = role.length > 0 && req.user?.cin != null && req.user?.type_compte == null;
    const userId = isEmployeeToken ? null : rawUserId;

    // Normalize coordinates
    // The website sends shipping_latitude + shipping_longitude, the app shipping_location: read them all.
    const deliveryPoint = readShippingLocation(req.body);
    const finalLat = deliveryPoint?.lat ?? null;
    const finalLng = deliveryPoint?.lng ?? null;

    // Validate delivery method early.
    const normalizedDeliveryMethod = String(delivery_method || 'delivery').trim();
    const allowedDeliveryMethods = new Set(['delivery', 'pickup']);
    if (!allowedDeliveryMethods.has(normalizedDeliveryMethod)) {
      await connection.rollback();
      return res.status(400).json({
        message: 'Mode de livraison invalide',
        field: 'delivery_method',
        allowed: Array.from(allowedDeliveryMethods),
      });
    }

    // Optional: compute store<->customer distance for delivery orders (phase 3 shipping).
    // Frontend can send one of:
    // - shipping_location: { lat, lng }
    // - shipping_lat + shipping_lng
    const storeLocation = getStoreLocation();
    const customerLocation = deliveryPoint;
    const distanceKmRaw = normalizedDeliveryMethod === 'delivery'
      ? haversineDistanceKm(storeLocation, customerLocation)
      : null;
    const distanceKm = distanceKmRaw == null ? null : Math.round(Number(distanceKmRaw) * 1000) / 1000;

    // Validate payment method early.
    const normalizedPaymentMethod = String(payment_method || 'cash_on_delivery').trim();
    const allowedPaymentMethods = new Set(['cash_on_delivery', 'card', 'solde', 'pay_in_store']);
    if (!allowedPaymentMethods.has(normalizedPaymentMethod)) {
      await connection.rollback();
      return res.status(400).json({
        message: 'Méthode de paiement invalide',
        field: 'payment_method',
        allowed: Array.from(allowedPaymentMethods),
      });
    }

    // Card payments go through Chaabi Payment (CMI): refuse before reserving stock if it's not configured.
    if (normalizedPaymentMethod === 'card' && !isCmiConfigured()) {
      await connection.rollback();
      return res.status(503).json({
        message: 'Le paiement par carte est momentanément indisponible',
        error_type: 'CMI_NOT_CONFIGURED',
      });
    }

    // Basic combination rules (keep it simple): COD doesn't make sense for pickup.
    if (normalizedDeliveryMethod === 'pickup' && normalizedPaymentMethod === 'cash_on_delivery') {
      await connection.rollback();
      return res.status(400).json({
        message: 'Méthode de paiement incompatible avec le retrait en boutique',
        error_type: 'PAYMENT_METHOD_NOT_ALLOWED_FOR_PICKUP',
      });
    }

    // Solde authorization is intentionally checked later (after totals/remise are computed),
    // so we only enforce it when there is an actual remaining amount to pay via solde.

    // For pickup orders, shipping address is automatically set from pickup location.
    // For delivery orders, shipping address is required.
    let effectiveShippingLine1 = shipping_address_line1;
    let effectiveShippingLine2 = shipping_address_line2;
    let effectiveShippingCity = shipping_city;
    let effectiveShippingState = shipping_state;
    let effectiveShippingPostalCode = shipping_postal_code;
    let effectiveShippingCountry = shipping_country;
    let effectivePickupLocationId = pickup_location_id != null ? Number(pickup_location_id) : null;

    if (normalizedDeliveryMethod === 'pickup') {
      if (!Number.isFinite(effectivePickupLocationId) || effectivePickupLocationId <= 0) {
        // Minimal setup: default to the first seeded pickup location.
        effectivePickupLocationId = 1;
      }

      const [locRows] = await connection.query(
        `SELECT id, name, address_line1, address_line2, city, state, postal_code, country
         FROM ecommerce_pickup_locations
         WHERE id = ? AND is_active = 1
         LIMIT 1`,
        [effectivePickupLocationId]
      );

      if (locRows.length === 0) {
        await connection.rollback();
        return res.status(400).json({
          message: 'Point de retrait introuvable',
          field: 'pickup_location_id',
          error_type: 'PICKUP_LOCATION_NOT_FOUND',
        });
      }

      const loc = locRows[0];
      effectiveShippingLine1 = loc.address_line1 || loc.name;
      effectiveShippingLine2 = loc.address_line2 || null;
      effectiveShippingCity = loc.city || 'Casablanca';
      effectiveShippingState = loc.state || null;
      effectiveShippingPostalCode = loc.postal_code || null;
      effectiveShippingCountry = loc.country || 'Morocco';
    }

    // Validate required fields
    // The phone is what the shop uses to reach the customer: it is required. The e-mail is optional (owner
    // decision, Dec 2026); without one the order keeps an empty e-mail and no e-mail is sent.
    const phoneDigits = String(customer_phone ?? '').replace(/\D/g, '');
    if (!customer_name || phoneDigits.length < 9 || !effectiveShippingLine1 || !effectiveShippingCity) {
      await connection.rollback();
      return res.status(400).json({
        message: phoneDigits.length < 9 ? 'Numéro de téléphone requis' : 'Informations requises manquantes',
        required: ['customer_name', 'customer_phone', 'shipping_address_line1', 'shipping_city'],
      });
    }
    customer_email = String(customer_email ?? '').trim().toLowerCase();
    if (customer_email && !/^\S+@\S+\.\S+$/.test(customer_email)) {
      await connection.rollback();
      return res.status(400).json({ message: 'Adresse e-mail invalide' });
    }

    let orderItems = [];

    // If authenticated user: persist checkout info into contacts so /api/users/auth/me can prefill next time.
    if (userId) {
      try {
        await ensureContactsCheckoutColumns(connection);
        const nameParts = splitFullName(customer_name);
        const adresse = formatContactAdresse({ shipping_address_line1, shipping_address_line2 });

        await connection.query(
          `
          UPDATE contacts
          SET
            nom_complet = COALESCE(NULLIF(?, ''), nom_complet),
            prenom = COALESCE(NULLIF(?, ''), prenom),
            nom = COALESCE(NULLIF(?, ''), nom),
            telephone = COALESCE(NULLIF(?, ''), telephone),
            adresse = COALESCE(NULLIF(?, ''), adresse),
            shipping_address_line1 = COALESCE(NULLIF(?, ''), shipping_address_line1),
            shipping_address_line2 = COALESCE(NULLIF(?, ''), shipping_address_line2),
            shipping_city = COALESCE(NULLIF(?, ''), shipping_city),
            shipping_state = COALESCE(NULLIF(?, ''), shipping_state),
            shipping_postal_code = COALESCE(NULLIF(?, ''), shipping_postal_code),
            shipping_country = COALESCE(NULLIF(?, ''), shipping_country),
            updated_at = NOW()
          WHERE id = ? AND deleted_at IS NULL
          `,
          [
            nameParts.nom_complet,
            nameParts.prenom,
            nameParts.nom,
            customer_phone?.trim() || null,
            adresse || null,
            String(effectiveShippingLine1 || '').trim() || null,
            effectiveShippingLine2 != null ? String(effectiveShippingLine2).trim() : null,
            String(effectiveShippingCity || '').trim() || null,
            effectiveShippingState != null ? String(effectiveShippingState).trim() : null,
            effectiveShippingPostalCode != null ? String(effectiveShippingPostalCode).trim() : null,
            String(effectiveShippingCountry || '').trim() || null,
            userId,
          ]
        );
      } catch (e) {
        // Do not block checkout if profile update fails
        console.error('Checkout profile sync (contacts) failed:', e);
      }
    }

    // Get items from cart (authenticated users) or from request body (guest)
    if (use_cart && userId) {
      // Get items from user's cart
      const cartItemsQuery = snapshotEnabled
        ? `
        SELECT
          ci.id as cart_item_id,
          ci.product_id,
          ci.variant_id,
          ci.unit_id,
          ci.quantity,
          p.designation,
          p.designation_ar,
          p.prix_vente as base_price,
          (
            SELECT NULLIF(ps.prix_vente, 0)
            FROM product_snapshot ps
            WHERE ps.product_id = p.id AND ps.variant_id IS NULL
              AND COALESCE(ps.en_validation, 0) <> 0
            ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
            LIMIT 1
          ) as snapshot_base_price,
          (
            SELECT COALESCE(SUM(ps.quantite), 0)
            FROM product_snapshot ps
            WHERE ps.product_id = p.id AND ps.variant_id IS NULL
              AND COALESCE(ps.en_validation, 0) <> 0
          ) as snapshot_stock,
          p.pourcentage_promo,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.prix_achat END as product_prix_achat,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.cout_revient END as product_cout_revient,
          p.kg as product_kg,
          p.stock_partage_ecom_qty,
          p.has_variants,
          p.is_obligatoire_variant,
          p.ecom_published,
          p.is_deleted,
          p.est_service,
          p.non_stockable,
          pv.variant_name,
          pv.variant_type,
          pv.prix_vente as variant_price,
          (
            SELECT NULLIF(ps.prix_vente, 0)
            FROM product_snapshot ps
            WHERE ps.variant_id = pv.id
              AND COALESCE(ps.en_validation, 0) <> 0
            ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
            LIMIT 1
          ) as snapshot_variant_price,
          (
            SELECT COALESCE(SUM(ps.quantite), 0)
            FROM product_snapshot ps
            WHERE ps.variant_id = pv.id
              AND COALESCE(ps.en_validation, 0) <> 0
          ) as snapshot_variant_stock,
          pv.prix_achat as variant_prix_achat,
          pv.cout_revient as variant_cout_revient,
          pv.stock_quantity as variant_stock,
          pu.id AS validated_unit_id,
          COALESCE(NULLIF(pu.unit_name, ''), NULLIF(p.base_unit, ''), 'unité') AS unit_name,
          pu.conversion_factor,
          pu.prix_vente AS unit_prix_vente,
          pu.facteur_isNormal AS unit_facteur_is_normal,
          pu.is_default AS unit_is_default
        FROM cart_items ci
        INNER JOIN products p ON ci.product_id = p.id
        LEFT JOIN product_variants pv ON ci.variant_id = pv.id
        LEFT JOIN product_units pu ON ci.unit_id = pu.id AND pu.product_id = p.id
        WHERE ci.user_id = ?
          AND COALESCE(p.est_service, 0) = 0
          AND COALESCE(p.non_stockable, 0) = 0
      `
        : `
        SELECT
          ci.id as cart_item_id,
          ci.product_id,
          ci.variant_id,
          ci.unit_id,
          ci.quantity,
          p.designation,
          p.designation_ar,
          p.prix_vente as base_price,
          p.pourcentage_promo,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.prix_achat END as product_prix_achat,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.cout_revient END as product_cout_revient,
          p.kg as product_kg,
          p.stock_partage_ecom_qty,
          p.has_variants,
          p.is_obligatoire_variant,
          p.ecom_published,
          p.is_deleted,
          p.est_service,
          p.non_stockable,
          pv.variant_name,
          pv.variant_type,
          pv.prix_vente as variant_price,
          pv.prix_achat as variant_prix_achat,
          pv.cout_revient as variant_cout_revient,
          pv.stock_quantity as variant_stock,
          pu.id AS validated_unit_id,
          COALESCE(NULLIF(pu.unit_name, ''), NULLIF(p.base_unit, ''), 'unité') AS unit_name,
          pu.conversion_factor,
          pu.prix_vente AS unit_prix_vente,
          pu.facteur_isNormal AS unit_facteur_is_normal,
          pu.is_default AS unit_is_default
        FROM cart_items ci
        INNER JOIN products p ON ci.product_id = p.id
        LEFT JOIN product_variants pv ON ci.variant_id = pv.id
        LEFT JOIN product_units pu ON ci.unit_id = pu.id AND pu.product_id = p.id
        WHERE ci.user_id = ?
          AND COALESCE(p.est_service, 0) = 0
          AND COALESCE(p.non_stockable, 0) = 0
      `;

      const [cartItems] = await connection.query(cartItemsQuery, [userId]);

      if (cartItems.length === 0) {
        await connection.rollback();
        return res.status(400).json({ message: 'Panier vide' });
      }

      orderItems = cartItems;
    } else {
      // Guest checkout or direct items
      const itemsError = validateRequestedItems(items);
      if (itemsError) {
        await connection.rollback();
        return res.status(400).json(itemsError);
      }

      // Fetch product details for provided items
      for (const item of items) {
        const productQuery = snapshotEnabled
          ? `
          SELECT 
            p.id as product_id,
            p.designation,
            p.designation_ar,
            p.prix_vente as base_price,
            (
              SELECT NULLIF(ps.prix_vente, 0)
              FROM product_snapshot ps
              WHERE ps.product_id = p.id AND ps.variant_id IS NULL
                AND COALESCE(ps.en_validation, 0) <> 0
              ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
              LIMIT 1
            ) as snapshot_base_price,
            (
              SELECT COALESCE(SUM(ps.quantite), 0)
              FROM product_snapshot ps
              WHERE ps.product_id = p.id AND ps.variant_id IS NULL
                AND COALESCE(ps.en_validation, 0) <> 0
            ) as snapshot_stock,
            p.pourcentage_promo,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.prix_achat END as product_prix_achat,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.cout_revient END as product_cout_revient,
            p.kg as product_kg,
            p.stock_partage_ecom_qty,
            p.has_variants,
            p.is_obligatoire_variant,
            p.ecom_published,
            p.is_deleted,
            p.est_service,
            p.non_stockable,
            pv.variant_name,
            pv.variant_type,
            pv.prix_vente as variant_price,
            (
              SELECT NULLIF(ps.prix_vente, 0)
              FROM product_snapshot ps
              WHERE ps.variant_id = pv.id
                AND COALESCE(ps.en_validation, 0) <> 0
              ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC
              LIMIT 1
            ) as snapshot_variant_price,
            (
              SELECT COALESCE(SUM(ps.quantite), 0)
              FROM product_snapshot ps
              WHERE ps.variant_id = pv.id
                AND COALESCE(ps.en_validation, 0) <> 0
            ) as snapshot_variant_stock,
            pv.prix_achat as variant_prix_achat,
            pv.cout_revient as variant_cout_revient,
            pv.stock_quantity as variant_stock,
            pu.id AS validated_unit_id,
            COALESCE(NULLIF(pu.unit_name, ''), NULLIF(p.base_unit, ''), 'unité') AS unit_name,
            pu.conversion_factor,
            pu.prix_vente AS unit_prix_vente,
            pu.facteur_isNormal AS unit_facteur_is_normal,
            pu.is_default AS unit_is_default
          FROM products p
          LEFT JOIN product_variants pv ON pv.id = ? AND pv.product_id = p.id
          LEFT JOIN product_units pu ON pu.id = ? AND pu.product_id = p.id
          WHERE p.id = ?
        `
          : `
          SELECT 
            p.id as product_id,
            p.designation,
            p.designation_ar,
            p.prix_vente as base_price,
            p.pourcentage_promo,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.prix_achat END as product_prix_achat,
          CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE p.cout_revient END as product_cout_revient,
            p.kg as product_kg,
            p.stock_partage_ecom_qty,
            p.has_variants,
            p.is_obligatoire_variant,
            p.ecom_published,
            p.is_deleted,
            p.est_service,
            p.non_stockable,
            pv.variant_name,
            pv.variant_type,
            pv.prix_vente as variant_price,
            pv.prix_achat as variant_prix_achat,
            pv.cout_revient as variant_cout_revient,
            pv.stock_quantity as variant_stock,
            pu.id AS validated_unit_id,
            COALESCE(NULLIF(pu.unit_name, ''), NULLIF(p.base_unit, ''), 'unité') AS unit_name,
            pu.conversion_factor,
            pu.prix_vente AS unit_prix_vente,
            pu.facteur_isNormal AS unit_facteur_is_normal,
            pu.is_default AS unit_is_default
          FROM products p
          LEFT JOIN product_variants pv ON pv.id = ? AND pv.product_id = p.id
          LEFT JOIN product_units pu ON pu.id = ? AND pu.product_id = p.id
          WHERE p.id = ?
        `;

        const [productRows] = await connection.query(productQuery, [item.variant_id || null, item.unit_id || null, item.product_id]);

        if (productRows.length === 0) {
          await connection.rollback();
          return res.status(400).json({ 
            message: `Produit introuvable: ${item.product_id}` 
          });
        }

        orderItems.push({
          ...productRows[0],
          variant_id: item.variant_id || null,
          unit_id: item.unit_id || null,
          quantity: item.quantity
        });
      }
    }

    await applyClientPrix2ToRows(connection, userId, orderItems);
    const orderItemsError = validateRequestedItems(orderItems);
    if (orderItemsError) {
      await connection.rollback();
      return res.status(400).json(orderItemsError);
    }

    // Validate all items and calculate totals
    let subtotal = 0;
    const validatedItems = [];

    for (const item of orderItems) {
      // Check if product is published and not deleted
      if (!item.ecom_published || item.is_deleted || item.est_service || item.non_stockable) {
        await connection.rollback();
        return res.status(400).json({ 
          message: `Produit non disponible: ${item.designation}` 
        });
      }

      const requiresVariant = Number(item.has_variants || 0) === 1 && Number(item.is_obligatoire_variant || 0) === 1;
      if (requiresVariant && !item.variant_id) {
        await connection.rollback();
        return res.status(400).json({
          message: `Variante obligatoire pour ${item.designation}`,
          error_type: 'VARIANT_REQUIRED',
          product_id: item.product_id
        });
      }

      if (item.variant_id && item.variant_name == null) {
        await connection.rollback();
        return res.status(400).json({
          message: `Variante invalide pour ${item.designation}`,
          error_type: 'VARIANT_INVALID',
          product_id: item.product_id,
          variant_id: item.variant_id
        });
      }

      if (item.unit_id && Number(item.validated_unit_id) !== Number(item.unit_id)) {
        await connection.rollback();
        return res.status(400).json({
          message: `Unité invalide pour ${item.designation}`,
          error_type: 'UNIT_INVALID',
          product_id: item.product_id,
          unit_id: item.unit_id,
        });
      }

      // Determine effective price
      let unitPrice = snapshotEnabled
        ? Number(item.snapshot_base_price ?? item.base_price)
        : Number(item.base_price);
      if (item.variant_id) {
        const candidate = snapshotEnabled
          ? (item.snapshot_variant_price ?? item.variant_price)
          : item.variant_price;
        if (candidate !== null && candidate !== undefined) unitPrice = Number(candidate);
      }

      // Determine cost per unit (for profit/marge calculation)
      // Preference order: variant cout_revient/prix_achat -> product cout_revient/prix_achat
      let unitCost = 0;
      if (item.variant_id) {
        const vCout = item.variant_cout_revient;
        const vAchat = item.variant_prix_achat;
        if (vCout !== undefined && vCout !== null) unitCost = Number(vCout) || 0;
        else if (vAchat !== undefined && vAchat !== null) unitCost = Number(vAchat) || 0;
      }
      if (!unitCost) {
        const pCout = item.product_cout_revient;
        const pAchat = item.product_prix_achat;
        if (pCout !== undefined && pCout !== null) unitCost = Number(pCout) || 0;
        else if (pAchat !== undefined && pAchat !== null) unitCost = Number(pAchat) || 0;
      }

      // If unit is selected, adjust by conversion factor
      let kgPerUnit = Number(item.product_kg || 0);
      let stockQuantityBase = Number(item.quantity);
      if (item.unit_id && item.conversion_factor !== null && item.conversion_factor !== undefined) {
        const factor = Number(item.conversion_factor || 1);
        // Prix manuel de l'unité (back-office) ou prix de base × facteur ; le coût reste proportionnel au facteur.
        unitPrice = unitSellingPrice(unitPrice, unitFromRow(item), { hasVariant: Boolean(item.variant_id) });
        unitCost = unitCost * factor;
        kgPerUnit = kgPerUnit * factor;
        stockQuantityBase = stockQuantityBase * factor;
      }

      // Apply promo
      const promoPercentage = Number(item.pourcentage_promo || 0);
      const priceAfterPromo = promoPercentage > 0
        ? unitPrice * (1 - promoPercentage / 100)
        : unitPrice;

      const priceError = validateCalculatedPrice(priceAfterPromo, item);
      if (priceError) {
        await connection.rollback();
        return res.status(400).json(priceError);
      }

      // Check stock availability
      const availableStock = item.variant_id
        ? (snapshotEnabled
          ? Number(item.snapshot_variant_stock ?? item.variant_stock ?? 0)
          : Number(item.variant_stock || 0))
        : (snapshotEnabled
          ? Number(item.snapshot_stock ?? item.stock_partage_ecom_qty ?? 0)
          : Number(item.stock_partage_ecom_qty || 0));

      const isIndisponible = stockQuantityBase > availableStock;

      const itemSubtotal = priceAfterPromo * Number(item.quantity);
      const discountAmount = promoPercentage > 0 
        ? (unitPrice - priceAfterPromo) * Number(item.quantity)
        : 0;

      subtotal += itemSubtotal;

      validatedItems.push({
        product_id: item.product_id,
        variant_id: item.variant_id,
        unit_id: item.unit_id,
        product_name: item.designation,
        product_name_ar: item.designation_ar,
        variant_name: item.variant_name,
        variant_type: item.variant_type,
        unit_name: item.unit_name,
        unit_price: priceAfterPromo,
        quantity: Number(item.quantity),
        stock_quantity_base: stockQuantityBase,
        available_stock: availableStock,
        subtotal: itemSubtotal,
        discount_percentage: promoPercentage,
        discount_amount: discountAmount,

        is_indisponible: isIndisponible,

        // Fields for profit/marge calculation (aligned with backoffice mouvementCalc)
        prix_unitaire: priceAfterPromo,
        quantite: Number(item.quantity),
        cout_revient: unitCost > 0 ? unitCost : null,

        // Keep product KG for phase 2 shipping
        kg: kgPerUnit,
      });
    }

    // Calculate totals (you can add tax/shipping calculation here)
    const taxAmount = 0; // TODO: Calculate tax if needed

    // Shipping (Phase 1 + Phase 2): based on order profit (marge/bénéfice), not subtotal.
    // - Non-KG orders: profit >= 200 => free, else flat.
    // - KG orders: thresholds depend on total KG (phase 2).
    // - Pickup => 0.
    const shippingCalc = calculateEcommerceShipping({
      deliveryMethod: normalizedDeliveryMethod,
      items: validatedItems,
      distanceKm,
    });
    const shippingCost = Number(shippingCalc?.shippingCost || 0);
    let discountAmount = validatedItems.reduce((sum, item) => sum + item.discount_amount, 0);

    // Promo code validation (if provided)
    let promoDiscountAmount = 0;
    let promoCodeId = null;
    if (promo_code) {
      const [promoRows] = await connection.query(`
        SELECT id, code, type, value, max_discount_amount, min_order_amount, max_redemptions, redeemed_count, active,
               start_date, end_date
        FROM ecommerce_promo_codes
        WHERE code = ? AND active = 1
        LIMIT 1
      `, [promo_code]);

      if (promoRows.length === 0) {
        await connection.rollback();
        return res.status(400).json({ message: 'Code promo invalide ou inactif' });
      }

      const promo = promoRows[0];

      // Date window checks
      const now = new Date();
      if (promo.start_date && now < new Date(promo.start_date)) {
        await connection.rollback();
        return res.status(400).json({ message: 'Code promo pas encore actif' });
      }
      if (promo.end_date && now > new Date(promo.end_date)) {
        await connection.rollback();
        return res.status(400).json({ message: 'Code promo expiré' });
      }

      // Redemption limit
      if (promo.max_redemptions !== null && promo.max_redemptions > 0 && promo.redeemed_count >= promo.max_redemptions) {
        await connection.rollback();
        return res.status(400).json({ message: 'Code promo a atteint sa limite d\'utilisation' });
      }

      // Minimum order amount
      if (promo.min_order_amount && subtotal < Number(promo.min_order_amount)) {
        await connection.rollback();
        return res.status(400).json({ message: 'Montant minimum non atteint pour le code promo' });
      }

      // Compute discount
      if (promo.type === 'percentage') {
        promoDiscountAmount = (Number(promo.value) / 100) * subtotal;
      } else {
        promoDiscountAmount = Number(promo.value);
      }

      // Cap discount
      if (promo.max_discount_amount) {
        promoDiscountAmount = Math.min(promoDiscountAmount, Number(promo.max_discount_amount));
      }

      // Ensure non-negative and not exceeding subtotal
      promoDiscountAmount = Math.max(0, Math.min(promoDiscountAmount, subtotal));

      // Track promo id to update redemption after order creation
      promoCodeId = promo.id;

      // Accumulate into global discount
      discountAmount += promoDiscountAmount;
    }

    const totalAmount = Math.max(0, subtotal + taxAmount + shippingCost - promoDiscountAmount);

    // Apply optional remise_balance payment for authenticated users.
    // We only "spend" remise inside the same transaction and cap it to
    // both the current balance and the order total.
    let remiseUsedAmount = 0;

    if (userId) {
      const rawRequestedRemise = Number(remise_to_use ?? 0);
      const wantsUseRemise =
        use_remise_balance === true ||
        rawRequestedRemise > 0 ||
        String(use_remise_balance ?? '').toLowerCase() === 'true';

      if (wantsUseRemise && totalAmount > 0) {
        const [balanceRows] = await connection.query(
          'SELECT remise_balance FROM contacts WHERE id = ? FOR UPDATE',
          [userId]
        );

        const currentBalance = Number(balanceRows?.[0]?.remise_balance || 0);

        if (currentBalance > 0) {
          const requested = Number.isFinite(rawRequestedRemise) && rawRequestedRemise > 0
            ? rawRequestedRemise
            : currentBalance;

          const maxUsable = Math.min(currentBalance, totalAmount);
          remiseUsedAmount = Math.min(requested, maxUsable);

          // Round down to 2 decimals to avoid floating issues.
          remiseUsedAmount = Math.floor(remiseUsedAmount * 100) / 100;

          if (remiseUsedAmount > 0) {
            const [updateRes] = await connection.query(
              `UPDATE contacts
               SET remise_balance = remise_balance - ?
               WHERE id = ? AND remise_balance >= ?`,
              [remiseUsedAmount, userId, remiseUsedAmount]
            );

            if (updateRes.affectedRows !== 1) {
              await connection.rollback();
              return res.status(409).json({
                message: 'Solde de remise insuffisant ou mis à jour, veuillez réessayer.',
                error_type: 'REMISE_BALANCE_CHANGED',
              });
            }
          }
        }
      }
    }

    // Determine initial payment status:
    // - If the full total is covered by remise (no remaining amount),
    //   we consider the payment collected immediately.
    // - Otherwise, payment will be collected later via the chosen method.
    const remainingToPay = Math.max(0, totalAmount - remiseUsedAmount);
    const isFullyPaidByRemise = remainingToPay <= 0.000001;
    const initialPaymentStatus = isFullyPaidByRemise ? 'paid' : 'pending';
    const isSoldeOrder = normalizedPaymentMethod === 'solde';
    const soldeAmount = isSoldeOrder
      ? Math.max(0, Math.round((totalAmount - remiseUsedAmount) * 100) / 100)
      : 0;
    const computedIsSolde = isSoldeOrder && soldeAmount > 0 ? 1 : 0;

    // Solde is only allowed for authenticated users explicitly enabled by backoffice,
    // but only when there is actually something to pay via solde.
    if (isSoldeOrder && soldeAmount > 0) {
      if (!userId) {
        await connection.rollback();
        return res.status(401).json({
          message: 'Authentification requise pour payer en solde',
          error_type: 'SOLDE_AUTH_REQUIRED',
        });
      }

      // Lock the contact row to prevent concurrent checkouts from bypassing the credit limit.
      const [soldeRows] = await connection.query(
        'SELECT is_solde, plafond, montant_garantie FROM contacts WHERE id = ? AND deleted_at IS NULL LIMIT 1 FOR UPDATE',
        [userId]
      );
      const isSoldeEnabled = Number(soldeRows?.[0]?.is_solde || 0) === 1;
      if (!isSoldeEnabled) {
        await connection.rollback();
        return res.status(403).json({
          message: 'Votre compte n\'est pas autorisé à payer en solde',
          error_type: 'SOLDE_NOT_ALLOWED',
        });
      }

      const credit = await getEcommerceCredit(connection, { id: userId, ...soldeRows[0] });
      const { plafond, montant_garantie: garantie, limite_solde: limit, solde_cumule: soldeCumule } = credit;
      if (limit != null) {
        const { projected, exceeded } = projectEcommerceCredit(credit, soldeAmount);
        if (exceeded) {
          await connection.rollback();
          return res.status(403).json({
            message: 'Limite de solde dépassée',
            error_type: 'SOLDE_PLAFOND_EXCEEDED',
            plafond,
            montant_garantie: garantie,
            limite_solde: limit,
            solde_cumule: soldeCumule,
            solde_available: credit.solde_available,
            solde_amount: soldeAmount,
            solde_projected: projected,
          });
        }
      }
    }

    // Create order
    const orderNumber = generateOrderNumber();
    
    const [orderResult] = await connection.query(`
      INSERT INTO ecommerce_orders (
        order_number,
        user_id,
        customer_email,
        customer_phone,
        customer_name,
        shipping_address_line1,
        shipping_address_line2,
        shipping_city,
        shipping_state,
        shipping_postal_code,
        shipping_country,
        shipping_lat,
        shipping_lng,
        subtotal,
        tax_amount,
        shipping_cost,
        discount_amount,
        promo_code,
        promo_discount_amount,
        total_amount,
        remise_used_amount,
        status,
        payment_status,
        payment_method,
        is_solde,
        solde_amount,
        delivery_method,
        pickup_location_id,
        customer_notes,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
    `, [
      orderNumber,
      userId,
      customer_email,
      customer_phone,
      customer_name,
      effectiveShippingLine1,
      effectiveShippingLine2 || null,
      effectiveShippingCity,
      effectiveShippingState || null,
      effectiveShippingPostalCode || null,
      effectiveShippingCountry,
      finalLat, // shipping_lat
      finalLng, // shipping_lng
      subtotal,
      taxAmount,
      shippingCost,
      discountAmount,
      promo_code || null,
      promoDiscountAmount,
      totalAmount,
      remiseUsedAmount,
      'pending', // status
      initialPaymentStatus, // payment_status
      normalizedPaymentMethod,
      computedIsSolde,
      soldeAmount,
      normalizedDeliveryMethod,
      normalizedDeliveryMethod === 'pickup' ? effectivePickupLocationId : null,
      customer_notes || null
    ]);

    const orderId = orderResult.insertId;

    const hasIsIndisponibleColumn = await hasEcommerceOrderItemsIsIndisponibleColumn(connection);

    // Safety net: always persist computed solde flags/amount server-side.
    // This also helps when older running code created orders with defaults.
    await connection.query(
      `UPDATE ecommerce_orders
       SET is_solde = ?, solde_amount = ?
       WHERE id = ?`,
      [computedIsSolde, isSoldeOrder ? soldeAmount : 0, orderId]
    );

    // Insert order items and reduce stock
    for (const item of validatedItems) {
      // Insert order item
      const insertColumns = [
        'order_id',
        'product_id',
        'variant_id',
        'unit_id',
        'product_name',
        'product_name_ar',
        'variant_name',
        'variant_type',
        'unit_name',
        'unit_price',
        'quantity',
        'subtotal',
        'discount_percentage',
        'discount_amount',
      ];
      const insertValues = [
        orderId,
        item.product_id,
        item.variant_id,
        item.unit_id,
        item.product_name,
        item.product_name_ar,
        item.variant_name,
        item.variant_type,
        item.unit_name,
        item.unit_price,
        item.quantity,
        item.subtotal,
        item.discount_percentage,
        item.discount_amount,
      ];

      if (hasIsIndisponibleColumn) {
        insertColumns.push('is_indisponible');
        insertValues.push(item.is_indisponible ? 1 : 0);
      }

      const placeholders = insertColumns.map(() => '?').join(', ');
      const [orderItemResult] = await connection.query(
        `INSERT INTO ecommerce_order_items (${insertColumns.join(', ')})
         VALUES (${placeholders})`,
        insertValues
      );

      const orderItemId = orderItemResult.insertId;

      // **REDUCE STOCK**
      if (snapshotEnabled) {
        let allocations = [];
        if (!item.is_indisponible) {
          try {
            allocations = await consumeSnapshotStockFIFO(connection, {
              productId: item.product_id,
              variantId: item.variant_id || null,
              quantity: item.stock_quantity_base,
              allowPartial: false,
            });
          } catch (err) {
            if (err?.code !== 'INSUFFICIENT_SNAPSHOT_STOCK' || !hasIsIndisponibleColumn) throw err;
            // A concurrent checkout consumed the stock after validation. Keep
            // this line entirely on backorder; never consume a partial amount.
            await connection.query(
              'UPDATE ecommerce_order_items SET is_indisponible = 1 WHERE id = ?',
              [orderItemId]
            );
            allocations = [];
          }
        }

        for (const alloc of allocations) {
          await connection.query(
            `INSERT INTO ecommerce_order_item_snapshot_allocations (
              order_id,
              order_item_id,
              product_id,
              variant_id,
              snapshot_id,
              quantity
            ) VALUES (?, ?, ?, ?, ?, ?)`,
            [
              orderId,
              orderItemId,
              item.product_id,
              item.variant_id || null,
              alloc.snapshot_id,
              alloc.quantity,
            ]
          );
        }
      } else {
        // Legacy stock reduction (fallback)
        const qtyToDecrement = item.is_indisponible
          ? 0
          : Math.max(0, Number(item.stock_quantity_base) || 0);

        if (!(Number(qtyToDecrement) > 0)) {
          continue;
        }

        if (item.variant_id) {
          await connection.query(
            `UPDATE product_variants
             SET stock_quantity = stock_quantity - ?
             WHERE id = ?`,
            [qtyToDecrement, item.variant_id]
          );
        } else {
          await connection.query(
            `UPDATE products
             SET stock_partage_ecom_qty = stock_partage_ecom_qty - ?
             WHERE id = ?`,
            [qtyToDecrement, item.product_id]
          );
        }
      }
    }

    // Log initial status
    await connection.query(`
      INSERT INTO ecommerce_order_status_history (
        order_id,
        old_status,
        new_status,
        changed_by_type,
        notes
      ) VALUES (?, NULL, 'pending', 'customer', 'Order created')
    `, [orderId]);

    // Increase promo code redemption counter if used
    if (promoCodeId) {
      await connection.query(`
        UPDATE ecommerce_promo_codes
        SET redeemed_count = redeemed_count + 1,
            updated_at = NOW()
        WHERE id = ?
      `, [promoCodeId]);
    }

    // Clear user's cart if order was from cart
    if (use_cart && userId) {
      await connection.query(`
        DELETE FROM cart_items WHERE user_id = ?
      `, [userId]);
    }

    await recordEcommerceOrderNotification(connection, orderId);
    await connection.commit();
    emitEcommerceOrderCreated(orderId);

    // Card payment: return the signed form the browser must POST to the CMI payment page.
    let cmiPayment = null;
    if (normalizedPaymentMethod === 'card' && remainingToPay > 0) {
      try {
        const payment = await createCmiPaymentForOrder(pool, {
          id: orderId,
          order_number: orderNumber,
          customer_name,
          customer_email,
          customer_phone,
          shipping_address_line1: effectiveShippingLine1,
          shipping_city: effectiveShippingCity,
          shipping_postal_code: effectiveShippingPostalCode,
          total_amount: totalAmount,
          remise_used_amount: remiseUsedAmount,
        }, { locale: payment_locale, returnUrl: sanitizeReturnUrl(req.body?.return_url) });
        cmiPayment = { url: payment.url, fields: payment.fields, token: payment.token };
      } catch (paymentErr) {
        // The order exists: the customer can retry the payment from the result page.
        console.error('CMI: impossible de préparer le paiement', paymentErr);
        cmiPayment = { url: null, fields: null, token: cmiOrderToken(orderNumber) };
      }
    }

    res.status(201).json({
      cmi_payment: cmiPayment,
      message: 'Commande créée avec succès',
      order: {
        id: orderId,
        order_number: orderNumber,
        total_amount: totalAmount,
        remise_used_amount: remiseUsedAmount,
        status: 'pending',
        payment_status: initialPaymentStatus,
        payment_method: normalizedPaymentMethod,
        is_solde: computedIsSolde,
        solde_amount: soldeAmount,
        delivery_method: normalizedDeliveryMethod,
        pickup_location_id: normalizedDeliveryMethod === 'pickup' ? effectivePickupLocationId : null,
        items_count: validatedItems.length
      }
    });

  } catch (err) {
    await connection.rollback();
    if (err?.code === 'INSUFFICIENT_SNAPSHOT_STOCK') {
      return res.status(400).json({
        message: 'Stock insuffisant (snapshot) pour finaliser la commande',
        code: err.code,
        available: err.available,
        requested: err.requested,
      });
    }
    next(err);
  } finally {
    connection.release();
  }
});

// ==================== GET USER ORDERS ====================
// GET /api/ecommerce/orders - Get current user's order history
router.get('/', async (req, res, next) => {
  try {
    const userId = req.user?.id;
    const role = req.user?.role != null ? String(req.user.role).trim() : '';
    const isBackoffice = role.length > 0;
    const { email } = req.query; // Allow fetch by email (when enabled by auth rules)

    // Pagination + date filters
    const rawPage = req.query?.page;
    const rawLimit = req.query?.limit;
    const period = req.query?.period != null ? String(req.query.period).trim() : null; // this_week | this_month
    const startDate = req.query?.start_date != null ? String(req.query.start_date).trim() : null; // YYYY-MM-DD
    const endDate = req.query?.end_date != null ? String(req.query.end_date).trim() : null; // YYYY-MM-DD

    // Other filters
    const rawStatus = req.query?.status != null ? String(req.query.status).trim() : null; // can be CSV
    const rawPaymentStatus = req.query?.payment_status != null ? String(req.query.payment_status).trim() : null; // can be CSV
    const rawPaymentMethod = req.query?.payment_method != null ? String(req.query.payment_method).trim() : null;
    const rawDeliveryMethod = req.query?.delivery_method != null ? String(req.query.delivery_method).trim() : null;
    const rawSearch = req.query?.q ?? req.query?.search;

    const page = Math.max(1, Number.parseInt(rawPage ?? '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(rawLimit ?? '20', 10) || 20));
    const offset = (page - 1) * limit;

    if (!isBackoffice && !userId && !email) {
      return res.status(401).json({
        message: 'Authentification requise ou email nécessaire'
      });
    }

    // Build WHERE clause
    const whereParts = [];
    const whereParams = [];

    // Backoffice users (employees) can list all orders.
    // E-commerce users are restricted to their own orders (by user_id) or by email.
    if (!isBackoffice) {
      whereParts.push(userId ? 'o.user_id = ?' : 'o.customer_email = ?');
      whereParams.push(userId || email);
    } else if (email) {
      whereParts.push('o.customer_email = ?');
      whereParams.push(email);
    }

    const isValidDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
    const parseCsv = (v) =>
      String(v)
        .split(',')
        .map((x) => x.trim())
        .filter((x) => x.length > 0);

    const addInFilter = (fieldSql, values) => {
      if (!values || values.length === 0) return;
      whereParts.push(`${fieldSql} IN (${values.map(() => '?').join(',')})`);
      whereParams.push(...values);
    };

    if (period) {
      const p = period.toLowerCase();
      if (p === 'this_week') {
        // ISO week (mode 1): week starts Monday
        whereParts.push('YEARWEEK(o.created_at, 1) = YEARWEEK(CURDATE(), 1)');
      } else if (p === 'this_month') {
        whereParts.push('YEAR(o.created_at) = YEAR(CURDATE()) AND MONTH(o.created_at) = MONTH(CURDATE())');
      } else {
        return res.status(400).json({
          message: 'Filtre de période invalide',
          field: 'period',
          allowed: ['this_week', 'this_month'],
        });
      }
    }

    if (startDate || endDate) {
      if (startDate && !isValidDate(startDate)) {
        return res.status(400).json({
          message: 'Format de date invalide (YYYY-MM-DD)',
          field: 'start_date',
        });
      }
      if (endDate && !isValidDate(endDate)) {
        return res.status(400).json({
          message: 'Format de date invalide (YYYY-MM-DD)',
          field: 'end_date',
        });
      }

      if (startDate) {
        whereParts.push('o.created_at >= ?');
        whereParams.push(`${startDate} 00:00:00`);
      }
      if (endDate) {
        // inclusive end date by using an exclusive upper bound (endDate + 1 day)
        whereParts.push('o.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
        whereParams.push(`${endDate} 00:00:00`);
      }
    }

    // Status filters
    const allowedStatuses = new Set(['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded']);
    const allowedPaymentStatuses = new Set(['pending', 'paid', 'failed', 'refunded']);
    const allowedPaymentMethods = new Set(['cash_on_delivery', 'card', 'solde', 'pay_in_store']);
    const allowedDeliveryMethods = new Set(['delivery', 'pickup']);

    if (rawStatus) {
      const statuses = parseCsv(rawStatus);
      const invalid = statuses.filter((s) => !allowedStatuses.has(s));
      if (invalid.length > 0) {
        return res.status(400).json({
          message: 'Statut de commande invalide',
          field: 'status',
          invalid,
          allowed: Array.from(allowedStatuses),
        });
      }
      addInFilter('o.status', statuses);
    }

    if (rawPaymentStatus) {
      const paymentStatuses = parseCsv(rawPaymentStatus);
      const invalid = paymentStatuses.filter((s) => !allowedPaymentStatuses.has(s));
      if (invalid.length > 0) {
        return res.status(400).json({
          message: 'Statut de paiement invalide',
          field: 'payment_status',
          invalid,
          allowed: Array.from(allowedPaymentStatuses),
        });
      }
      addInFilter('o.payment_status', paymentStatuses);
    }

    if (rawPaymentMethod) {
      const paymentMethod = rawPaymentMethod;
      if (!allowedPaymentMethods.has(paymentMethod)) {
        return res.status(400).json({
          message: 'Méthode de paiement invalide',
          field: 'payment_method',
          allowed: Array.from(allowedPaymentMethods),
        });
      }
      whereParts.push('o.payment_method = ?');
      whereParams.push(paymentMethod);
    }

    if (rawDeliveryMethod) {
      const deliveryMethod = rawDeliveryMethod;
      if (!allowedDeliveryMethods.has(deliveryMethod)) {
        return res.status(400).json({
          message: 'Mode de livraison invalide',
          field: 'delivery_method',
          allowed: Array.from(allowedDeliveryMethods),
        });
      }
      whereParts.push('o.delivery_method = ?');
      whereParams.push(deliveryMethod);
    }

    if (rawSearch != null && String(rawSearch).trim() !== '') {
      const like = `%${String(rawSearch).trim()}%`;
      whereParts.push(`(
        o.order_number LIKE ?
        OR CAST(o.user_id AS CHAR) LIKE ?
        OR o.customer_name LIKE ?
        OR o.customer_email LIKE ?
        OR o.customer_phone LIKE ?
        OR CAST(o.total_amount AS CHAR) LIKE ?
        OR EXISTS (
          SELECT 1 FROM ecommerce_order_items oi_search
          WHERE oi_search.order_id = o.id
            AND (oi_search.product_name LIKE ? OR CAST(oi_search.product_id AS CHAR) LIKE ?)
        )
      )`);
      whereParams.push(like, like, like, like, like, like, like, like);
    }

    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

    // Total count (for pagination)
    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total FROM ecommerce_orders o ${whereSql}`,
      whereParams
    );
    const total = Number(countRows?.[0]?.total || 0);

    // Fetch orders with all relevant fields for backoffice/detail display
    const [orders] = await pool.query(`
      SELECT 
        o.id,
        o.order_number,
        o.user_id,
        o.customer_name,
        o.customer_email,
        o.customer_phone,

        c.nom_complet AS contact_nom_complet,
        c.nom AS contact_nom,
        c.prenom AS contact_prenom,
        c.telephone AS contact_telephone,
        c.email AS contact_email,

        o.subtotal,
        o.tax_amount,
        o.shipping_cost,
        o.discount_amount,
        o.promo_code,
        o.promo_discount_amount,
        o.total_amount,

        o.remise_used_amount,
        o.remise_earned_amount,
        o.remise_earned_at,

        o.status,
        o.livre,
        o.payment_status,
        o.payment_method,
        o.is_solde,
        o.solde_amount,
        o.delivery_method,
        o.pickup_location_id,
        o.created_in_store,

        o.customer_notes,
        o.admin_notes,

        o.created_at,
        o.confirmed_at,
        o.shipped_at,
        o.delivered_at,
        o.cancelled_at,

        o.shipping_address_line1,
        o.shipping_address_line2,
        o.shipping_city,
        o.shipping_state,
        o.shipping_postal_code,
        o.shipping_country
      FROM ecommerce_orders o
      LEFT JOIN contacts c ON c.id = o.user_id AND c.deleted_at IS NULL
      ${whereSql}
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT ? OFFSET ?
    `, [...whereParams, limit, offset]);

    const orderIds = orders.map(o => o.id);

    let itemsByOrder = new Map();
    if (orderIds.length > 0) {
      // Fetch items for all orders, with image URLs
      const [items] = await pool.query(`
        SELECT 
          oi.order_id,
          oi.id,
          oi.product_id,
          oi.variant_id,
          oi.unit_id,
          oi.product_name,
          oi.product_name_ar,
          oi.variant_name,
          oi.variant_type,
          COALESCE(NULLIF(oi.unit_name, ''), p.base_unit) AS unit_name,
          p.base_unit,
          CASE
            WHEN oi.unit_id IS NOT NULL THEN COALESCE(
              NULLIF(pu.prix_vente, 0),
              COALESCE(NULLIF(pv.prix_vente, 0), p.prix_vente, 0) * COALESCE(NULLIF(pu.conversion_factor, 0), 1)
            )
            ELSE COALESCE(NULLIF(pv.prix_vente, 0), p.prix_vente, 0)
          END AS prix_original,
          oi.unit_price,
          oi.quantity,
          oi.subtotal,
          oi.discount_percentage,
          oi.discount_amount,
          oi.remise_percent_applied,
          oi.remise_amount,
          COALESCE(pv.image_url, p.image_url) AS image_url
        FROM ecommerce_order_items oi
        LEFT JOIN products p ON oi.product_id = p.id
        LEFT JOIN product_variants pv ON oi.variant_id = pv.id
        LEFT JOIN product_units pu ON oi.unit_id = pu.id
        WHERE oi.order_id IN (${orderIds.map(() => '?').join(',')})
        ORDER BY oi.order_id, oi.id
      `, orderIds);

      for (const it of items) {
        if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
        itemsByOrder.get(it.order_id).push({
          id: it.id,
          product_id: it.product_id,
          variant_id: it.variant_id,
          unit_id: it.unit_id,
          product_name: it.product_name,
          product_name_ar: it.product_name_ar,
          variant_name: it.variant_name,
          variant_type: it.variant_type,
          unit_name: it.unit_name,
          unite: it.unit_name,
          base_unit: it.base_unit,
          prix_original: Number(it.prix_original || 0),
          unit_price: Number(it.unit_price),
          quantity: Number(it.quantity),
          subtotal: Number(it.subtotal),
          discount_percentage: Number(it.discount_percentage),
          discount_amount: Number(it.discount_amount),
          remise_percent_applied: Number(it.remise_percent_applied || 0),
          remise_amount: Number(it.remise_amount || 0),
          image_url: it.image_url || null,
        });
      }
    }

    res.json({
      orders: orders.map((order) => {
        const computedIsSolde = order.payment_method === 'solde'
          ? (Math.max(0, Math.round((Number(order.total_amount || 0) - Number(order.remise_used_amount || 0)) * 100) / 100) > 0 ? 1 : 0)
          : Number(order.is_solde || 0);

        const computedSoldeAmount = order.payment_method === 'solde'
          ? Math.max(0, Math.round((Number(order.total_amount || 0) - Number(order.remise_used_amount || 0)) * 100) / 100)
          : Number(order.solde_amount || 0);

        const contactName =
          order.contact_nom_complet ||
          [order.contact_prenom, order.contact_nom].filter((v) => v != null && String(v).trim() !== '').join(' ').trim() ||
          null;

        return {
          // Match ecommerce_orders column names where possible
          id: order.id,
          order_number: order.order_number,
          user_id: order.user_id ?? null,
          customer_name: order.customer_name,
          customer_email: order.customer_email,
          customer_phone: order.customer_phone,

          // Contact (from contacts table using user_id)
          contact_nom_complet: contactName,
          contact_nom: order.contact_nom || null,
          contact_prenom: order.contact_prenom || null,
          contact_telephone: order.contact_telephone || null,
          contact_email: order.contact_email || null,

          subtotal: order.subtotal == null ? null : Number(order.subtotal),
          tax_amount: order.tax_amount == null ? null : Number(order.tax_amount),
          shipping_cost: order.shipping_cost == null ? null : Number(order.shipping_cost),
          discount_amount: order.discount_amount == null ? null : Number(order.discount_amount),
          promo_code: order.promo_code || null,
          promo_discount_amount: order.promo_discount_amount == null ? null : Number(order.promo_discount_amount),
          total_amount: Number(order.total_amount || 0),

          status: order.status,
          livre: Number(order.livre) === 1,
          payment_status: order.payment_status,
          payment_method: order.payment_method,
          is_solde: computedIsSolde,
          solde_amount: computedSoldeAmount,
          delivery_method: order.delivery_method || 'delivery',
          pickup_location_id: order.pickup_location_id || null,
          created_in_store: Number(order.created_in_store) === 1,

          customer_notes: order.customer_notes || null,
          // Avoid leaking admin_notes to non-backoffice clients
          admin_notes: isBackoffice ? (order.admin_notes || null) : null,

          confirmed_at: order.confirmed_at,
          shipped_at: order.shipped_at,
          delivered_at: order.delivered_at,
          cancelled_at: order.cancelled_at,

          remise_used_amount: Number(order.remise_used_amount || 0),
          remise_earned_amount: Number(order.remise_earned_amount || 0),
          remise_earned_at: order.remise_earned_at,
          remise_applied: !!order.remise_earned_at,

          created_at: order.created_at,

          // Keep both flattened columns and a normalized object for compatibility
          shipping_address_line1: order.shipping_address_line1,
          shipping_address_line2: order.shipping_address_line2,
          shipping_city: order.shipping_city,
          shipping_state: order.shipping_state,
          shipping_postal_code: order.shipping_postal_code,
          shipping_country: order.shipping_country,
          shipping_address: {
            line1: order.shipping_address_line1,
            line2: order.shipping_address_line2,
            city: order.shipping_city,
            state: order.shipping_state,
            postal_code: order.shipping_postal_code,
            country: order.shipping_country,
          },

          items: itemsByOrder.get(order.id) || [],
          items_count: (itemsByOrder.get(order.id) || []).length,
        };
      }),
      total,
      page,
      limit,
      pages: total > 0 ? Math.ceil(total / limit) : 0,
      returned: orders.length,
    });
  } catch (err) {
    next(err);
  }
});

// ==================== SOLDE ORDERS TIMELINE (E-COMMERCE SAFE) ====================
// GET /api/ecommerce/orders/solde - List current user's orders paid with solde (timeline)
// Notes:
// - Designed for e-commerce frontend consumption (no profit/benefit fields).
// - Returns a running cumulative based on `solde_amount` (remaining to pay after remise).
router.get('/solde', async (req, res, next) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({
        message: 'Authentification requise',
      });
    }

    const money = (value) => {
      const n = Number(value || 0);
      if (!Number.isFinite(n)) return 0;
      return Math.round(n * 100) / 100;
    };

    const role = req.user?.role != null ? String(req.user.role).trim() : '';
    const isBackoffice = role.length > 0;

    const rawContactId = req.query?.contact_id;
    const requestedContactId = rawContactId != null && String(rawContactId).trim() !== ''
      ? Number.parseInt(String(rawContactId), 10)
      : null;

    const targetContactId = requestedContactId != null && Number.isFinite(requestedContactId) && requestedContactId > 0
      ? requestedContactId
      : userId;

    if (targetContactId !== userId && !isBackoffice) {
      return res.status(403).json({
        message: 'Accès refusé',
      });
    }

    const rawView = String(req.query?.view ?? '').toLowerCase().trim();
    const view = rawView === '' ? 'statement' : rawView;

    const rawIncludeItems = String(req.query?.include_items ?? '').toLowerCase();
    const includeItems = rawIncludeItems === ''
      ? true
      : !(rawIncludeItems === '0' || rawIncludeItems === 'false');

    const [contactRows] = await pool.query(
      `SELECT id, nom_complet, email, telephone, is_solde, plafond, solde, created_at
       FROM contacts
       WHERE id = ? AND deleted_at IS NULL
       LIMIT 1`,
      [targetContactId]
    );

    const contact = contactRows?.[0];
    if (!contact) {
      return res.status(404).json({ message: 'Utilisateur introuvable' });
    }

    // Default: statement/timeline view (ContactsPage-like) limited to the 5 requested sources.
    if (view !== 'orders') {
      const rawLimit = Number.parseInt(String(req.query?.limit ?? ''), 10);
      const rawOffset = Number.parseInt(String(req.query?.offset ?? ''), 10);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 2000) : 500;
      const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

      const from = req.query?.from != null && String(req.query.from).trim() !== '' ? String(req.query.from).trim() : null;
      const to = req.query?.to != null && String(req.query.to).trim() !== '' ? String(req.query.to).trim() : null;

      const contactPhone = contact.telephone != null ? String(contact.telephone) : '';

      const dateFilters = [];
      const dateParams = [];
      if (from) {
        dateFilters.push(`t.date >= ?`);
        dateParams.push(from);
      }
      if (to) {
        dateFilters.push(`t.date <= ?`);
        dateParams.push(to);
      }
      const dateWhere = dateFilters.length > 0 ? `WHERE ${dateFilters.join(' AND ')}` : '';

      const query = `
        SELECT
          t.source,
          t.doc_id,
          t.ref,
          t.date,
          t.statut,
          t.debit,
          t.credit,
          t.linked_id,
          t.mode_paiement
        FROM (
${STATEMENT_UNION_SQL}
        ) t
        ${dateWhere}
        ORDER BY t.date ASC, t.source ASC, t.doc_id ASC
        LIMIT ? OFFSET ?
      `;

      const params = [
        targetContactId, // ecommerce_orders.user_id
        targetContactId, // o.user_id for avoirs_ecommerce join
        contactPhone, // phone present?
        contactPhone, // phone9 compare
        targetContactId, // bons_sortie
        targetContactId, // avoirs_client
        targetContactId, // payments
        ...dateParams,
        limit,
        offset,
      ];

      const [rows] = await pool.query(query, params);

      const initialSolde = money(contact.solde);
      let running = initialSolde;
      let totalDebit = 0;
      let totalCredit = 0;

      const timeline = [];
      timeline.push({
        source: 'SOLDE_INITIAL',
        doc_id: null,
        ref: null,
        date: null,
        statut: null,
        debit: 0,
        credit: 0,
        delta: 0,
        solde_cumule: running,
        linked_id: null,
        mode_paiement: null,
      });

      for (const r of rows || []) {
        const debit = money(r.debit);
        const credit = money(r.credit);
        const delta = money(debit - credit);
        totalDebit = money(totalDebit + debit);
        totalCredit = money(totalCredit + credit);
        running = money(running + delta);

        timeline.push({
          source: r.source,
          doc_id: r.doc_id,
          ref: r.ref,
          date: r.date,
          statut: r.statut,
          debit,
          credit,
          delta,
          solde_cumule: running,
          linked_id: r.linked_id ?? null,
          mode_paiement: r.mode_paiement ?? null,
        });
      }

      // ?include_lines=1 : the products of every document (like the back-office customer sheet), in one call.
      const wantLines = ['1', 'true'].includes(String(req.query?.include_lines ?? '').toLowerCase());
      if (wantLines) {
        const lines = await loadStatementLines(pool, timeline, { onError: (source, error) => console.warn(`Statement lines (${source}) unavailable:`, error?.message || error) });
        for (const entry of timeline) entry.items = lines.get(`${entry.source}:${entry.doc_id}`) ?? [];
      }

      return res.json({
        view: 'statement',
        contact: {
          id: contact.id,
          nom_complet: contact.nom_complet,
          email: contact.email,
          telephone: contact.telephone,
          is_solde: !!contact.is_solde,
          plafond: contact.plafond == null ? null : Number(contact.plafond),
        },
        summary: {
          initial_solde: initialSolde,
          debit_total: totalDebit,
          credit_total: totalCredit,
          final_solde: running,
          returned: (rows || []).length,
          limit,
          offset,
        },
        timeline,
      });
    }

    const [orderRows] = await pool.query(
      `SELECT
         o.id,
         o.order_number,
         o.created_at,
         o.status,
         o.payment_status,
         o.payment_method,
         o.total_amount,
         o.remise_used_amount,
         o.is_solde,
         o.solde_amount,
         o.delivery_method,
         o.pickup_location_id
       FROM ecommerce_orders o
       WHERE o.user_id = ?
         AND COALESCE(o.is_solde, 0) = 1
         AND LOWER(COALESCE(o.status, '')) NOT IN ('cancelled','refunded')
       ORDER BY o.created_at ASC, o.id ASC`,
      [targetContactId]
    );

    const ordersBase = (orderRows || []).map((o) => ({
      id: o.id,
      order_number: o.order_number,
      created_at: o.created_at,
      status: o.status,
      payment_status: o.payment_status,
      payment_method: o.payment_method,
      total_amount: Number(o.total_amount || 0),
      remise_used_amount: Number(o.remise_used_amount || 0),
      is_solde: Number(o.is_solde || 0) === 1 ? 1 : 0,
      solde_amount: Number(o.solde_amount || 0),
      delivery_method: o.delivery_method,
      pickup_location_id: o.pickup_location_id,
    }));

    // Running cumulative: based on solde_amount (amount financed by solde after remise).
    let running = 0;
    const orders = ordersBase.map((o) => {
      running = Math.round((running + (Number(o.solde_amount || 0))) * 100) / 100;
      return {
        ...o,
        solde_cumule: running,
      };
    });

    // Optionally attach items.
    let itemsByOrderId = new Map();
    if (includeItems && orders.length > 0) {
      const ids = orders.map((o) => o.id);
      const placeholders = ids.map(() => '?').join(',');
      const [itemRows] = await pool.query(
        `SELECT
           oi.order_id,
           oi.product_id,
           oi.variant_id,
           oi.unit_id,
           oi.product_name,
           oi.product_name_ar,
           oi.variant_name,
           oi.variant_type,
           oi.unit_name,
           oi.unit_price,
           oi.quantity,
           oi.subtotal,
           oi.discount_percentage,
           oi.discount_amount
         FROM ecommerce_order_items oi
         WHERE oi.order_id IN (${placeholders})
         ORDER BY oi.order_id ASC, oi.id ASC`,
        ids
      );

      itemsByOrderId = new Map();
      for (const row of itemRows || []) {
        const key = row.order_id;
        if (!itemsByOrderId.has(key)) itemsByOrderId.set(key, []);
        itemsByOrderId.get(key).push({
          product_id: row.product_id,
          variant_id: row.variant_id,
          unit_id: row.unit_id,
          product_name: row.product_name,
          product_name_ar: row.product_name_ar,
          variant_name: row.variant_name,
          variant_type: row.variant_type,
          unit_name: row.unit_name,
          unit_price: Number(row.unit_price || 0),
          quantity: Number(row.quantity || 0),
          subtotal: Number(row.subtotal || 0),
          discount_percentage: row.discount_percentage != null ? Number(row.discount_percentage) : null,
          discount_amount: Number(row.discount_amount || 0),
        });
      }
    }

    const ordersWithItems = includeItems
      ? orders.map((o) => ({ ...o, items: itemsByOrderId.get(o.id) || [] }))
      : orders;

    const soldeTotal = orders.reduce((sum, o) => sum + Number(o.solde_amount || 0), 0);
    const soldeTotalRounded = Math.round(soldeTotal * 100) / 100;

    res.json({
      view: 'orders',
      contact: {
        id: contact.id,
        nom_complet: contact.nom_complet,
        email: contact.email,
        telephone: contact.telephone,
        is_solde: !!contact.is_solde,
        plafond: contact.plafond == null ? null : Number(contact.plafond),
      },
      summary: {
        orders_count: orders.length,
        solde_total: soldeTotalRounded,
      },
      orders: ordersWithItems,
    });
  } catch (err) {
    next(err);
  }
});


// ==================== GET SINGLE ORDER ====================
// GET /api/ecommerce/orders/:id - Get order details
// Suivi de la livraison : où est le véhicule qui apporte la commande (seulement pendant la livraison).
router.get('/:id/tracking', async (req, res, next) => {
  try {
    const orderId = Number(req.params.id);
    if (!Number.isSafeInteger(orderId) || orderId <= 0) return res.status(400).json({ message: 'Commande invalide' });
    // SELECT *: the delivery point's columns (shipping_lat / shipping_lng) are not on every database.
    const [[order]] = await pool.query('SELECT * FROM ecommerce_orders WHERE id = ? LIMIT 1', [orderId]);
    if (!order) return res.status(404).json({ message: 'Commande introuvable' });
    const isBackoffice = req.user?.role != null && String(req.user.role).trim().length > 0;
    const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
    const owner = req.user?.id
      ? Number(order.user_id) === Number(req.user.id)
      : !!email && String(order.customer_email || '').trim().toLowerCase() === email;
    if (!isBackoffice && !owner) return res.status(403).json({ message: 'Accès non autorisé' });
    res.set('Cache-Control', 'no-store');
    const lat = Number(order.shipping_lat ?? order.shipping_latitude);
    const lng = Number(order.shipping_lng ?? order.shipping_longitude);
    const destination = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0) && order.shipping_lat != null ? { lat, lng } : null;
    res.json(await orderTracking(pool, orderId, order.delivery_method === 'pickup' ? null : destination));
  } catch (error) {
    next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const orderId = Number(req.params.id);
    const userId = req.user?.id;
    const { email } = req.query; // Allow guest to fetch by email

    const role = req.user?.role != null ? String(req.user.role).trim() : '';
    const isBackoffice = req.user?.type_compte == null && (['PDG', 'ManagerPlus', 'ChefChauffeur'].includes(role) || await loadEcommerceBonsAccess(req.user));

    // Get order (+ pickup location if any)
    const [orders] = await pool.query(`
      SELECT
        o.*,
        c.nom_complet AS contact_nom_complet,
        c.nom AS contact_nom,
        c.prenom AS contact_prenom,
        c.telephone AS contact_telephone,
        c.email AS contact_email,
        pl.name AS pickup_location_name,
        pl.address_line1 AS pickup_address_line1,
        pl.address_line2 AS pickup_address_line2,
        pl.city AS pickup_city,
        pl.state AS pickup_state,
        pl.postal_code AS pickup_postal_code,
        pl.country AS pickup_country
      FROM ecommerce_orders o
      LEFT JOIN contacts c ON c.id = o.user_id AND c.deleted_at IS NULL
      LEFT JOIN ecommerce_pickup_locations pl ON o.pickup_location_id = pl.id
      WHERE o.id = ?
      LIMIT 1
    `, [orderId]);

    if (orders.length === 0) {
      return res.status(404).json({ message: 'Commande introuvable' });
    }

    const order = orders[0];

    // If this is a solde order, ensure stored solde fields are consistent.
    // This fixes older orders created when the server was still running without the new insert fields.
    if (order.payment_method === 'solde') {
      const computedSoldeAmount = Math.max(
        0,
        Math.round((Number(order.total_amount || 0) - Number(order.remise_used_amount || 0)) * 100) / 100
      );
      const computedIsSolde = computedSoldeAmount > 0 ? 1 : 0;
      const currentIsSolde = Number(order.is_solde || 0);
      const currentSoldeAmount = Number(order.solde_amount || 0);

      if (currentIsSolde !== computedIsSolde || Math.abs(currentSoldeAmount - computedSoldeAmount) > 0.000001) {
        await pool.query(
          `UPDATE ecommerce_orders
           SET is_solde = ?, solde_amount = ?
           WHERE id = ?`,
          [computedIsSolde, computedSoldeAmount, orderId]
        );
        order.is_solde = computedIsSolde;
        order.solde_amount = computedSoldeAmount;
      }
    }

    // Verify ownership (user_id match or email match)
    if (!isBackoffice && userId && Number(order.user_id) !== Number(userId)) {
      return res.status(403).json({ message: 'Accès non autorisé' });
    }
    if (!isBackoffice && !userId && email && order.customer_email !== email) {
      return res.status(403).json({ message: 'Accès non autorisé' });
    }
    if (!isBackoffice && !userId && !email) {
      return res.status(401).json({ message: 'Authentification requise' });
    }

    // Get order items, with the product's picture (the variant's, else the product's, else its first gallery photo).
    const [items] = await pool.query(`
      SELECT 
        oi.id,
        oi.product_id,
        oi.variant_id,
        oi.unit_id,
        oi.product_name,
        oi.product_name_ar,
        oi.variant_name,
        oi.variant_type,
        oi.unit_name,
        oi.unit_price,
        oi.quantity,
        oi.subtotal,
        oi.discount_percentage,
        oi.discount_amount,
        oi.is_indisponible,
        oi.remise_percent_applied,
        oi.remise_amount,
        COALESCE(NULLIF(TRIM(pv.image_url), ''), NULLIF(TRIM(p.image_url), ''),
          (SELECT pi.image_url FROM product_images pi WHERE pi.product_id = oi.product_id ORDER BY pi.position ASC, pi.id ASC LIMIT 1)) AS image_url
      FROM ecommerce_order_items oi
      LEFT JOIN products p ON oi.product_id = p.id
      LEFT JOIN product_variants pv ON oi.variant_id = pv.id
      WHERE oi.order_id = ?
      ORDER BY oi.id
    `, [orderId]);

    // Get status history
    const [history] = await pool.query(`
      SELECT 
        old_status,
        new_status,
        changed_by_type,
        notes,
        created_at
      FROM ecommerce_order_status_history
      WHERE order_id = ?
      ORDER BY created_at ASC
    `, [orderId]);

    const pickupLocation = (order.delivery_method === 'pickup' && order.pickup_location_id) ? {
      id: order.pickup_location_id,
      name: order.pickup_location_name,
      address_line1: order.pickup_address_line1,
      address_line2: order.pickup_address_line2,
      city: order.pickup_city,
      state: order.pickup_state,
      postal_code: order.pickup_postal_code,
      country: order.pickup_country,
    } : null;

    res.json({
      order: {
        id: order.id,
        edit_version: isBackoffice ? ecommerceOrderEditVersion(order, items) : undefined,
        order_number: order.order_number,

        user_id: order.user_id ?? null,

        // Contact (from contacts table using user_id)
        contact_nom_complet: order.contact_nom_complet || [order.contact_prenom, order.contact_nom].filter((v) => v != null && String(v).trim() !== '').join(' ').trim() || null,
        contact_nom: order.contact_nom || null,
        contact_prenom: order.contact_prenom || null,
        contact_telephone: order.contact_telephone || null,
        contact_email: order.contact_email || null,
        
        // Customer
        customer_name: order.customer_name,
        customer_email: order.customer_email,
        customer_phone: order.customer_phone,
        
        // Shipping
        shipping_address: {
          line1: order.shipping_address_line1,
          line2: order.shipping_address_line2,
          city: order.shipping_city,
          state: order.shipping_state,
          postal_code: order.shipping_postal_code,
          country: order.shipping_country,
          // Delivery point chosen on the map (website / app), for the maps links.
          latitude: order.shipping_lat != null ? Number(order.shipping_lat) : null,
          longitude: order.shipping_lng != null ? Number(order.shipping_lng) : null,
        },

        // Delivery / pickup
        delivery_method: order.delivery_method || 'delivery',
        pickup_location_id: order.pickup_location_id || null,
        pickup_location: pickupLocation,
        created_in_store: Number(order.created_in_store) === 1,
        
        // Totals
        subtotal: Number(order.subtotal),
        tax_amount: Number(order.tax_amount),
        shipping_cost: Number(order.shipping_cost),
        discount_amount: Number(order.discount_amount),
        total_amount: Number(order.total_amount),
        remise_used_amount: Number(order.remise_used_amount || 0),
        promo_code: order.promo_code || null,
        promo_discount_amount: order.promo_discount_amount == null ? null : Number(order.promo_discount_amount),
        
        // Status
        status: order.status,
        payment_status: order.payment_status,
        payment_method: order.payment_method,
        is_solde: Number(order.is_solde || 0),
        solde_amount: Number(order.solde_amount || 0),

        // Remise (earned/applied)
        remise_applied: !!order.remise_earned_at,
        remise_earned_amount: Number(order.remise_earned_amount || 0),

        // Notes
        customer_notes: order.customer_notes,
        admin_notes: isBackoffice ? (order.admin_notes || null) : null,
        
        // Dates
        created_at: order.created_at,
        updated_at: order.updated_at,
        confirmed_at: order.confirmed_at,
        shipped_at: order.shipped_at,
        delivered_at: order.delivered_at,
        cancelled_at: order.cancelled_at,
        
        // Items
        items: items.map(item => ({
          id: item.id,
          product_id: item.product_id,
          variant_id: item.variant_id,
          unit_id: item.unit_id,
          product_name: item.product_name,
          product_name_ar: item.product_name_ar,
          variant_name: item.variant_name,
          variant_type: item.variant_type,
          unit_name: item.unit_name,
          unit_price: Number(item.unit_price),
          quantity: Number(item.quantity),
          subtotal: Number(item.subtotal),
          discount_percentage: Number(item.discount_percentage),
          discount_amount: Number(item.discount_amount),
          is_indisponible: Number(item.is_indisponible || 0),
          remise_percent_applied: Number(item.remise_percent_applied || 0),
          remise_amount: Number(item.remise_amount || 0),
          image_url: item.image_url || null,
        })),
        
        // Status history
        status_history: history.map(h => ({
          old_status: h.old_status,
          new_status: h.new_status,
          changed_by: h.changed_by_type,
          notes: h.notes,
          timestamp: h.created_at
        }))
      }
    });
  } catch (err) {
    next(err);
  }
});

// ==================== UPDATE ORDER STATUS (ADMIN/SYSTEM) ====================
// PUT /api/ecommerce/orders/:id/status - Update order status
const orderStock = {
  snapshotEnabled: hasProductSnapshotTable, ensureAllocations: ensureEcommerceSnapshotAllocationsTable,
  restore: restoreEcommerceOrderStock, consume: consumeSnapshotStockFIFO,
};
router.put('/:id', createEcommerceOrderEditHandler(pool, orderStock));

// Bon e-commerce créé au magasin par un employé : hors chiffre d'affaires en ligne.
router.get('/in-store/clients', searchEcommerceClientsHandler(pool));
router.post('/in-store', createInStoreOrderHandler(pool, orderStock));

router.put('/:id/status', async (req, res, next) => {
  const connection = await pool.getConnection();
  
  try {
    const canEdit = await loadEcommerceBonsFullAccess(req.user);
    if (!canEdit) {
      return res.status(403).json({ message: 'Permission refusée' });
    }

    const orderId = Number(req.params.id);
    const { status, payment_status, admin_notes } = req.body;
    if (status !== undefined && (typeof status !== 'string' || !Object.hasOwn(ORDER_STATUS_LABELS, status))) return res.status(400).json({ message: 'Statut de commande invalide.' });
    if (payment_status !== undefined && !['pending', 'paid', 'failed', 'refunded'].includes(payment_status)) return res.status(400).json({ message: 'Statut de paiement invalide.' });
    const userId = req.user?.id; // Admin/employee ID

    // Ensure schema for remise
    await ensureProductRemiseColumns(connection);
    await ensureContactsRemiseBalance(connection);
    await ensureEcommerceOrdersRemiseColumns(connection);
    await ensureEcommerceOrderItemsRemiseColumns(connection);

    await ensureEcommerceSnapshotAllocationsTable(connection);
    await connection.beginTransaction();

    // Get current order (lock row)
    const [orders] = await connection.query(
      `
      SELECT
        id,
        user_id,
        status,
        payment_status,
        payment_method,
        is_solde,
        solde_amount,
        confirmed_at,
        total_amount,
        remise_used_amount,
        remise_earned_at,
        remise_earned_amount
      FROM ecommerce_orders
      WHERE id = ?
      FOR UPDATE
      `,
      [orderId]
    );

    if (orders.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Commande introuvable' });
    }

    const currentOrder = orders[0];
    validateOrderTransition(currentOrder.status, status);
    const updates = [];
    const params = [];

    // For COD (cash_on_delivery): when delivered, payment is considered collected.
    // If caller didn't specify payment_status, we auto-mark it paid on delivery.
    const normalizedRequestedStatus = status ? String(status) : null;
    let effectivePaymentStatus = payment_status ? String(payment_status) : null;
    const shouldAutoMarkCodPaid =
      normalizedRequestedStatus === 'delivered' &&
      currentOrder.payment_method === 'cash_on_delivery' &&
      !effectivePaymentStatus &&
      currentOrder.payment_status !== 'paid';
    if (shouldAutoMarkCodPaid) {
      effectivePaymentStatus = 'paid';
    }

    // Update status if provided
    if (status && status !== currentOrder.status) {
      updates.push('status = ?');
      params.push(status);

      // Update timestamp based on status
      if (status === 'confirmed') {
        updates.push('confirmed_at = NOW()');
      } else if (status === 'shipped') {
        updates.push('shipped_at = NOW()');
      } else if (status === 'delivered') {
        updates.push('delivered_at = NOW()');
        updates.push('confirmed_at = COALESCE(confirmed_at, NOW())');
      } else if (status === 'cancelled') {
        updates.push('cancelled_at = NOW()');
      }

      // Log status change
      await connection.query(`
        INSERT INTO ecommerce_order_status_history (
          order_id,
          old_status,
          new_status,
          changed_by_type,
          notes
        ) VALUES (?, ?, ?, 'admin', ?)
      `, [orderId, currentOrder.status, status, admin_notes || `Statut : ${ORDER_STATUS_LABELS[status]}`]);
    }

    // Update payment status if provided
    if (effectivePaymentStatus && effectivePaymentStatus !== currentOrder.payment_status) {
      updates.push('payment_status = ?');
      params.push(effectivePaymentStatus);

      // Log payment status change (stored in same history table as an event row)
      await connection.query(
        `
        INSERT INTO ecommerce_order_status_history (
          order_id,
          old_status,
          new_status,
          changed_by_type,
          notes
        ) VALUES (?, ?, ?, 'system', ?)
        `,
        [
          orderId,
          `payment:${currentOrder.payment_status}`,
          `payment:${effectivePaymentStatus}`,
          admin_notes || `Statut de paiement : ${{ pending: 'En attente', paid: 'Payé', failed: 'Échoué', refunded: 'Remboursé' }[effectivePaymentStatus]}`,
        ]
      );
    }

    // Update admin notes if provided
    if (admin_notes) {
      updates.push('admin_notes = ?');
      params.push(admin_notes);
    }

    if (updates.length === 0) {
      await connection.rollback();
      return res.status(400).json({ message: 'Aucune mise à jour fournie' });
    }

    // Keep inventory synchronized when cancellation is performed from the
    // backoffice status menu (the customer cancellation endpoint uses the
    // same helper below).
    if (currentOrder.status === 'refunded' && status && status !== currentOrder.status) {
      throw Object.assign(new Error('Une commande annulée ou remboursée ne peut pas être réactivée'), { status: 409 });
    }
    if (status === 'cancelled' && currentOrder.status !== 'cancelled') {
      await restoreEcommerceOrderStock(connection, orderId, { allocationsReady: true });
    }

    // Perform update
    params.push(orderId);
    await connection.query(`
      UPDATE ecommerce_orders
      SET ${updates.join(', ')}, updated_at = NOW()
      WHERE id = ?
    `, params);

    // Read the latest eligibility and manual remise settings while holding the order lock.
    const [updatedRows] = await connection.query(
      `SELECT id, user_id, status, payment_status, payment_method, is_solde,
              solde_amount, confirmed_at, total_amount, remise_used_amount,
              remise_earned_at, remise_earned_amount, remise_manually_set
       FROM ecommerce_orders WHERE id = ? LIMIT 1`,
      [orderId]
    );

    const updatedOrder = updatedRows[0];

    // Solde: when an admin confirms a solde order, book the debt once in the ledger.
    // We keep solde info on the order itself (legacy-friendly fields).
    if (updatedOrder?.user_id && updatedOrder.payment_method === 'solde' && updatedOrder.confirmed_at !== null) {
      const totalAmount = Number(updatedOrder.total_amount || 0);
      const remiseUsed = Number(updatedOrder.remise_used_amount || 0);
      const soldeAmount = Math.max(0, Math.round((totalAmount - remiseUsed) * 100) / 100);
      const computedIsSolde = soldeAmount > 0 ? 1 : 0;

      // Ensure solde columns are set for legacy compatibility
      if (
        Number(updatedOrder.is_solde || 0) !== computedIsSolde ||
        Math.abs(Number(updatedOrder.solde_amount || 0) - soldeAmount) > 0.000001
      ) {
        await connection.query(
          `UPDATE ecommerce_orders
           SET is_solde = ?, solde_amount = ?
           WHERE id = ?`,
          [computedIsSolde, soldeAmount, orderId]
        );
      }
    }

    const earned_remise_amount = await awardEcommerceOrderRemise(connection, updatedOrder);

    await connection.commit();

    // Tell the customer (live in the app + phone push). Fire-and-forget: never blocks or fails the update.
    if (updatedOrder?.user_id) {
      const customerId = updatedOrder.user_id;
      const newStatus = status || currentOrder.status;
      void (async () => {
        const locale = await contactLocale(customerId);
        const [numRows] = await pool.query('SELECT order_number FROM ecommerce_orders WHERE id = ?', [orderId]);
        const number = numRows?.[0]?.order_number || `#${orderId}`;
        if (newStatus !== currentOrder.status) {
          await notifyCustomer(customerId, { kind: newStatus === 'delivered' ? 'delivered' : 'order', ...orderStatusMessage({ number, status: newStatus, locale }), href: `/orders/${orderId}`, data: { order_id: orderId, status: newStatus } });
        }
        if (earned_remise_amount > 0) {
          const [bal] = await pool.query('SELECT remise_balance FROM contacts WHERE id = ?', [customerId]);
          await notifyCustomer(customerId, { kind: 'remise', ...remiseCreditedMessage({ amount: earned_remise_amount, total: Number(bal?.[0]?.remise_balance || 0), locale }), href: '/remise', data: { order_id: orderId } });
        }
      })().catch((error) => console.warn('Order notification failed:', error?.message || error));
    }

    res.json({
      message: 'Commande mise à jour avec succès',
      order_id: orderId,
      status: status || currentOrder.status,
      payment_status: effectivePaymentStatus || currentOrder.payment_status,
      earned_remise_amount
    });

  } catch (err) {
    await connection.rollback();
    next(err);
  } finally {
    connection.release();
  }
});

// ==================== UPDATE ORDER ITEM REMISES (ADMIN) ====================
// PUT /api/ecommerce/orders/:id/remises
// Body: { items: [{ order_item_id, remise_percent_applied?, remise_amount? }, ...] }
router.put('/:id/remises', async (req, res, next) => {
  const connection = await pool.getConnection();

  const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const round4 = (v) => Math.round((Number(v) || 0) * 10000) / 10000;

  try {
    const canEdit = await loadEcommerceBonsFullAccess(req.user);
    if (!canEdit) {
      return res.status(403).json({ message: 'Permission refusée' });
    }

    const orderId = Number(req.params.id);
    if (!Number.isFinite(orderId) || orderId <= 0) {
      return res.status(400).json({ message: 'ID commande invalide' });
    }

    const items = Array.isArray(req.body?.items) ? req.body.items : null;
    if (!items || items.length === 0) {
      return res.status(400).json({ message: 'Aucune mise à jour fournie' });
    }

    // Ensure schema for remise
    await ensureProductRemiseColumns(connection);
    await ensureContactsRemiseBalance(connection);
    await ensureEcommerceOrdersRemiseColumns(connection);
    await ensureEcommerceOrderItemsRemiseColumns(connection);

    await connection.beginTransaction();

    const [orders] = await connection.query(
      `
      SELECT id, user_id, status, payment_status, confirmed_at, remise_earned_at, remise_earned_amount, remise_manually_set
      FROM ecommerce_orders
      WHERE id = ?
      FOR UPDATE
      `,
      [orderId]
    );

    if (orders.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Commande introuvable' });
    }

    const order = orders[0];

    // Lock all order items and fetch subtotals for computations
    const [dbItems] = await connection.query(
      `
      SELECT id, subtotal, remise_percent_applied, remise_amount
      FROM ecommerce_order_items
      WHERE order_id = ?
      FOR UPDATE
      `,
      [orderId]
    );

    const itemById = new Map(dbItems.map((it) => [Number(it.id), it]));

    for (const input of items) {
      const orderItemId = Number(input?.order_item_id);
      if (!Number.isFinite(orderItemId) || orderItemId <= 0) {
        await connection.rollback();
        return res.status(400).json({ message: 'order_item_id invalide' });
      }

      const db = itemById.get(orderItemId);
      if (!db) {
        await connection.rollback();
        return res.status(400).json({ message: `Article introuvable pour cette commande: ${orderItemId}` });
      }

      const subtotal = Number(db.subtotal || 0);

      const hasPercent = input?.remise_percent_applied != null && input?.remise_percent_applied !== '';
      const hasAmount = input?.remise_amount != null && input?.remise_amount !== '';
      if (!hasPercent && !hasAmount) {
        continue;
      }

      let percent = hasPercent ? Number(input.remise_percent_applied) : null;
      let amount = hasAmount ? Number(input.remise_amount) : null;

      if (percent != null && !Number.isFinite(percent)) percent = 0;
      if (amount != null && !Number.isFinite(amount)) amount = 0;

      // Compute missing side from subtotal
      if (amount == null && percent != null) {
        amount = subtotal > 0 ? (subtotal * percent) / 100 : 0;
      } else if (percent == null && amount != null) {
        percent = subtotal > 0 ? (amount / subtotal) * 100 : 0;
      }

      percent = Math.max(0, Math.min(100, round4(percent || 0)));
      amount = Math.max(0, round2(amount || 0));

      await connection.query(
        `
        UPDATE ecommerce_order_items
        SET remise_percent_applied = ?, remise_amount = ?
        WHERE id = ? AND order_id = ?
        `,
        [percent, amount, orderItemId, orderId]
      );
    }

    // Recompute new total
    const [sumRows] = await connection.query(
      `SELECT COALESCE(SUM(remise_amount), 0) AS total FROM ecommerce_order_items WHERE order_id = ?`,
      [orderId]
    );
    const newTotal = round2(sumRows?.[0]?.total || 0);
    const oldTotal = round2(order.remise_earned_amount || 0);
    const delta = round2(newTotal - oldTotal);

    // Keep order aggregate in sync for backoffice display
    await connection.query(
      `UPDATE ecommerce_orders SET remise_earned_amount = ?, remise_manually_set = 1, updated_at = NOW() WHERE id = ?`,
      [newTotal, orderId]
    );

    // Reconcile an existing credit, or credit a paid/fulfilled legacy order for the first time.
    let balanceDelta = 0;
    if (order?.user_id && order?.remise_earned_at && delta !== 0) {
      await connection.query(
        `UPDATE contacts SET remise_balance = GREATEST(0, remise_balance + ?) WHERE id = ?`,
        [delta, order.user_id]
      );
      balanceDelta = delta;
    } else if (!order.remise_earned_at) {
      balanceDelta = await awardEcommerceOrderRemise(connection, {
        ...order, remise_earned_amount: newTotal, remise_manually_set: 1,
      });
    }

    await connection.commit();

    const [updatedItems] = await connection.query(
      `
      SELECT
        id,
        order_id,
        product_id,
        variant_id,
        unit_id,
        product_name,
        product_name_ar,
        variant_name,
        variant_type,
        unit_name,
        unit_price,
        quantity,
        subtotal,
        discount_percentage,
        discount_amount,
        remise_percent_applied,
        remise_amount
      FROM ecommerce_order_items
      WHERE order_id = ?
      ORDER BY id
      `,
      [orderId]
    );

    res.json({
      message: 'Remises mises à jour',
      order_id: orderId,
      remise_earned_amount: newTotal,
      remise_balance_delta: balanceDelta,
      items: (updatedItems || []).map((it) => ({
        ...it,
        unit_price: Number(it.unit_price),
        quantity: Number(it.quantity),
        subtotal: Number(it.subtotal),
        discount_percentage: Number(it.discount_percentage || 0),
        discount_amount: Number(it.discount_amount || 0),
        remise_percent_applied: Number(it.remise_percent_applied || 0),
        remise_amount: Number(it.remise_amount || 0),
      })),
    });
  } catch (err) {
    try {
      await connection.rollback();
    } catch {
      // ignore
    }
    next(err);
  } finally {
    connection.release();
  }
});

// ==================== CANCEL ORDER ====================
// POST /api/ecommerce/orders/:id/cancel - Cancel order (restore stock)
router.post('/:id/cancel', async (req, res, next) => {
  const connection = await pool.getConnection();
  
  try {
    await connection.beginTransaction();
    
    const orderId = Number(req.params.id);
    const userId = req.user?.id;
    const { email, reason } = req.body;

    if (!userId && (!email || String(email).trim() === '')) {
      await connection.rollback();
      return res.status(401).json({
        message: 'Authentification requise ou email requis pour annuler une commande',
        error_type: 'AUTH_OR_EMAIL_REQUIRED',
      });
    }

    // Get order
    const [orders] = await connection.query(`
      SELECT *
      FROM ecommerce_orders
      WHERE id = ?
      FOR UPDATE
    `, [orderId]);

    if (orders.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Commande introuvable' });
    }

    const order = orders[0];

    // Verify ownership
    if (userId && order.user_id !== userId) {
      await connection.rollback();
      return res.status(403).json({ message: 'Accès non autorisé' });
    }
    if (!userId && email && order.customer_email !== email) {
      await connection.rollback();
      return res.status(403).json({ message: 'Accès non autorisé' });
    }

    // Check if order can be cancelled
    if (['shipped', 'delivered', 'cancelled'].includes(order.status)) {
      await connection.rollback();
      return res.status(400).json({ 
        message: `Impossible d'annuler une commande ${order.status}` 
      });
    }

    await restoreEcommerceOrderStock(connection, orderId);

    // Update order status
    await connection.query(`
      UPDATE ecommerce_orders
      SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
      WHERE id = ?
    `, [orderId]);

    // If a promo code was used on this order, decrement redemption counter
    const [promoInfoRows] = await connection.query(`
      SELECT promo_code, promo_discount_amount, remise_used_amount, user_id
      FROM ecommerce_orders
      WHERE id = ?
    `, [orderId]);
    const promoUsed = promoInfoRows[0]?.promo_code;
    if (promoUsed) {
      await connection.query(`
        UPDATE ecommerce_promo_codes
        SET redeemed_count = CASE WHEN redeemed_count > 0 THEN redeemed_count - 1 ELSE 0 END,
            updated_at = NOW()
        WHERE code = ?
      `, [promoUsed]);
    }

    // If remise balance was used to pay part of this order,
    // refund that amount back to the user's remise_balance.
    const remiseUsedOnOrder = Number(promoInfoRows[0]?.remise_used_amount || 0);
    const promoUserId = promoInfoRows[0]?.user_id || null;
    if (promoUserId && remiseUsedOnOrder > 0) {
      await connection.query(
        `UPDATE contacts
         SET remise_balance = remise_balance + ?
         WHERE id = ?`,
        [remiseUsedOnOrder, promoUserId]
      );
    }

    // Note: no contact_solde_ledger usage here.
    // Backoffice can compute contact solde from orders (sum of is_solde/solde_amount) if needed.

    // Log cancellation
    await connection.query(`
      INSERT INTO ecommerce_order_status_history (
        order_id,
        old_status,
        new_status,
        changed_by_type,
        notes
      ) VALUES (?, ?, 'cancelled', 'customer', ?)
    `, [orderId, order.status, reason || 'Order cancelled by customer']);

    await connection.commit();

    res.json({
      message: 'Commande annulée avec succès',
      order_id: orderId,
      order_number: order.order_number
    });

  } catch (err) {
    await connection.rollback();
    next(err);
  } finally {
    connection.release();
  }
});

export default router;
