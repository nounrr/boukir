// Manual stock correction from the Stock page: "this article now has T in stock".
// The shown stock is the sum of the article's eligible lots (or the catalogue
// quantity when it has none), so the difference is put on the latest lot and the
// catalogue quantity moves by the same difference, like any bon would move it.
// Every correction is written to stock_manual_adjustments with its lots.
import { unitCostFactor } from '../../shared/unitCostFactor.js';
import { stockSnapshotEligibilitySql } from './stockSnapshotEligibility.js';
import { applyStockDeltas } from './stock.js';

const LOG_TABLE = 'stock_manual_adjustments';
const round = (value) => Number(Number(value).toFixed(12));
const EPSILON = 1e-9;

export class StockAdjustmentError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

// DDL commits implicitly in MySQL: call it before beginTransaction, never inside.
export async function ensureStockAdjustmentLog(connection) {
  await connection.query(`CREATE TABLE IF NOT EXISTS ${LOG_TABLE} (
    id INT AUTO_INCREMENT PRIMARY KEY,
    product_id INT NOT NULL,
    variant_id INT NULL,
    quantite_avant DECIMAL(24,12) NOT NULL,
    quantite_apres DECIMAL(24,12) NOT NULL,
    ecart DECIMAL(24,12) NOT NULL,
    unit_id INT NULL,
    unit_quantite DECIMAL(24,12) NULL,
    motif VARCHAR(255) NOT NULL,
    lots_json LONGTEXT NULL,
    created_by INT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    KEY idx_stock_manual_adjustments_product (product_id, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

// lots: oldest first, [{ id, quantite }]. The difference goes on the latest lot
// (the last snapshot) and the other lots are left as they are:
// - more stock: the latest lot grows by the difference, even when it is negative;
// - less stock: the latest lot gives what it holds, down to zero, then the lots
//   before it, newest first (a lot never goes below zero for a correction);
// - whatever no lot could give (only when the lots were already inconsistent)
//   goes on the latest lot, so the lots always add up to the target.
export function planLotAdjustment(lots, target) {
  const list = Array.isArray(lots) ? lots : [];
  if (!list.length) return [];
  const current = round(list.reduce((sum, lot) => sum + (Number(lot.quantite) || 0), 0));
  const delta = round(Math.max(Number(target) || 0, 0) - current);
  const next = new Map(list.map((lot) => [lot.id, round(Number(lot.quantite) || 0)]));
  const newest = list[list.length - 1].id;
  if (delta > EPSILON) {
    next.set(newest, round(next.get(newest) + delta));
  } else if (delta < -EPSILON) {
    let toRemove = -delta;
    for (let i = list.length - 1; i >= 0 && toRemove > EPSILON; i -= 1) {
      const held = Math.max(next.get(list[i].id), 0);
      const take = round(Math.min(held, toRemove));
      next.set(list[i].id, round(next.get(list[i].id) - take));
      toRemove = round(toRemove - take);
    }
    if (toRemove > EPSILON) next.set(newest, round(next.get(newest) - toRemove));
  }
  return list
    .map((lot) => ({ id: lot.id, avant: round(Number(lot.quantite) || 0), apres: next.get(lot.id) }))
    .filter((lot) => Math.abs(lot.avant - lot.apres) > EPSILON);
}

async function loadTarget(connection, productId, variantId) {
  const [[product]] = await connection.query(
    `SELECT id, quantite, COALESCE(est_service, 0) est_service, COALESCE(non_stockable, 0) non_stockable
       FROM products WHERE id = ? AND COALESCE(is_deleted, 0) = 0 FOR UPDATE`,
    [productId]
  );
  if (!product) throw new StockAdjustmentError(404, 'Produit introuvable');
  if (Number(product.est_service) || Number(product.non_stockable)) {
    throw new StockAdjustmentError(400, "Ce produit n'est pas stockable");
  }
  if (variantId) {
    const [[variant]] = await connection.query(
      `SELECT id, stock_quantity FROM product_variants
        WHERE id = ? AND product_id = ? AND COALESCE(is_deleted, 0) = 0 FOR UPDATE`,
      [variantId, productId]
    );
    if (!variant) throw new StockAdjustmentError(404, 'Variante introuvable pour ce produit');
    return { lotsWhere: 'ps.variant_id = ?', lotsParam: variantId, fallback: Number(variant.stock_quantity) || 0 };
  }
  const [[{ n }]] = await connection.query(
    'SELECT COUNT(*) n FROM product_variants WHERE product_id = ? AND COALESCE(is_deleted, 0) = 0',
    [productId]
  );
  if (Number(n) > 0) {
    throw new StockAdjustmentError(400, 'Ce produit a des variantes : modifiez la quantité de chaque variante');
  }
  return { lotsWhere: 'ps.product_id = ?', lotsParam: productId, fallback: Number(product.quantite) || 0 };
}

async function resolveUnitFactor(connection, productId, unitId) {
  if (!unitId) return 1;
  const [[unit]] = await connection.query(
    'SELECT id, product_id, conversion_factor, is_default FROM product_units WHERE id = ?',
    [unitId]
  );
  if (!unit || Number(unit.product_id) !== Number(productId)) {
    throw new StockAdjustmentError(400, "Cette unité n'appartient pas au produit");
  }
  return unitCostFactor(unit);
}

// Runs inside the caller's transaction. quantite is typed in unit_id (or the base
// unit); expected_current, when given, is the base stock the user confirmed: if a
// sale moved it meanwhile the correction is refused so they can check again.
export async function adjustStockToTarget(connection, {
  productId, variantId = null, quantite, unitId = null, motif, expectedCurrent, employeeId = null,
}) {
  const typed = Number(quantite);
  if (!Number.isFinite(typed) || typed < 0) {
    throw new StockAdjustmentError(400, 'La nouvelle quantité doit être un nombre positif ou zéro');
  }
  const reason = String(motif ?? '').trim();
  if (!reason) throw new StockAdjustmentError(400, 'Le motif est obligatoire');

  const scope = await loadTarget(connection, productId, variantId);
  const factor = await resolveUnitFactor(connection, productId, unitId);
  const target = round(typed * factor);

  const [lots] = await connection.query(
    `SELECT ps.id, ps.quantite FROM product_snapshot ps
      WHERE ${scope.lotsWhere} AND ${stockSnapshotEligibilitySql('ps')}
      ORDER BY ps.created_at, ps.id FOR UPDATE`,
    [scope.lotsParam]
  );
  const current = round(lots.length ? lots.reduce((sum, lot) => sum + Number(lot.quantite || 0), 0) : scope.fallback);
  if (expectedCurrent !== undefined && expectedCurrent !== null && expectedCurrent !== ''
    && Math.abs(Number(expectedCurrent) - current) > 1e-6) {
    throw new StockAdjustmentError(409, 'Le stock a changé depuis votre vérification. Vérifiez à nouveau.', { current });
  }

  const ecart = round(target - current);
  const lotChanges = planLotAdjustment(lots, target);
  for (const lot of lotChanges) {
    await connection.query('UPDATE product_snapshot SET quantite = ? WHERE id = ?', [lot.apres, lot.id]);
  }
  // The catalogue quantity ends at the counted stock too, even when it had drifted
  // away from the lots: a count is the truth for both.
  const catalogueDelta = round(target - scope.fallback);
  if (Math.abs(catalogueDelta) > EPSILON) {
    const deltas = variantId
      ? { productDeltas: new Map(), variantDeltas: new Map([[Number(variantId), catalogueDelta]]) }
      : { productDeltas: new Map([[Number(productId), catalogueDelta]]), variantDeltas: new Map() };
    await applyStockDeltas(connection, deltas, employeeId);
  }

  const [insert] = await connection.query(
    `INSERT INTO ${LOG_TABLE}
       (product_id, variant_id, quantite_avant, quantite_apres, ecart, unit_id, unit_quantite, motif, lots_json, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [productId, variantId || null, current, target, ecart, unitId || null, unitId ? typed : null,
      reason.slice(0, 255), JSON.stringify(lotChanges), employeeId]
  );
  return { id: insert.insertId, product_id: productId, variant_id: variantId || null, avant: current, apres: target, ecart, lots: lotChanges };
}
