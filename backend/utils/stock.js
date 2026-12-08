import { unitCostFactor } from '../../shared/unitCostFactor.js';
import { stockSnapshotEligibilitySql } from './stockSnapshotEligibility.js';

export function buildProductDeltaMap(items = [], multiplier = 1) {
  const map = new Map();
  if (!Array.isArray(items)) return map;

  for (const item of items) {
    const productId = Number(item?.product_id);
    const qty = Number(item?.quantite);
    if (!Number.isFinite(productId) || productId <= 0) continue;
    if (!Number.isFinite(qty) || qty === 0) continue;

    const delta = qty * multiplier;
    map.set(productId, (map.get(productId) || 0) + delta);
  }

  return map;
}

export function buildStockDeltaMaps(items = [], multiplier = 1) {
  const productDeltas = new Map();
  const variantDeltas = new Map();

  if (!Array.isArray(items)) return { productDeltas, variantDeltas };

  for (const item of items) {
    const qty = Number(item?.quantite);
    if (!Number.isFinite(qty) || qty === 0) continue;

    const delta = qty * multiplier;
    const variantId = Number(item?.variant_id);
    if (Number.isFinite(variantId) && variantId > 0) {
      variantDeltas.set(variantId, (variantDeltas.get(variantId) || 0) + delta);
      continue;
    }

    const productId = Number(item?.product_id);
    if (!Number.isFinite(productId) || productId <= 0) continue;
    productDeltas.set(productId, (productDeltas.get(productId) || 0) + delta);
  }

  return { productDeltas, variantDeltas };
}

export function mergeDeltaMaps(target, source) {
  if (!(target instanceof Map) || !(source instanceof Map)) return target;
  for (const [productId, delta] of source.entries()) {
    if (!delta) continue;
    target.set(productId, (target.get(productId) || 0) + delta);
  }
  return target;
}

export function mergeStockDeltaMaps(target, source) {
  if (!target || !source) return target;
  const tp = target.productDeltas;
  const tv = target.variantDeltas;
  const sp = source.productDeltas;
  const sv = source.variantDeltas;
  if (!(tp instanceof Map) || !(tv instanceof Map) || !(sp instanceof Map) || !(sv instanceof Map)) return target;

  mergeDeltaMaps(tp, sp);
  mergeDeltaMaps(tv, sv);
  return target;
}

export async function applyProductStockDeltas(connection, deltas, updatedBy = null) {
  if (!deltas || !(deltas instanceof Map) || deltas.size === 0) return;

  const productIds = Array.from(deltas.keys()).sort((a, b) => Number(a) - Number(b));
  if (productIds.length === 0) return;

  // Lock product rows to avoid concurrent stock races
  await connection.query('SELECT id FROM products WHERE id IN (?) FOR UPDATE', [productIds]);

  const effectiveDeltas = productIds
    .map((productId) => [productId, Number(deltas.get(productId))])
    .filter(([, delta]) => Number.isFinite(delta) && delta !== 0);
  if (effectiveDeltas.length === 0) return;

  const cases = [];
  const params = [];
  for (const [productId, delta] of effectiveDeltas) {
    cases.push('WHEN ? THEN ?');
    params.push(productId, delta);
  }

  await connection.query(
    `UPDATE products
        SET quantite = COALESCE(quantite, 0) + CASE id ${cases.join(' ')} ELSE 0 END,
            updated_by = ?,
            updated_at = NOW()
      WHERE id IN (?)`,
    [...params, updatedBy ?? null, effectiveDeltas.map(([productId]) => productId)]
  );
}

export async function applyStockDeltas(connection, deltaMaps, updatedBy = null) {
  if (!deltaMaps) return;
  const productDeltas = deltaMaps.productDeltas;
  const variantDeltas = deltaMaps.variantDeltas;

  if (productDeltas instanceof Map && productDeltas.size > 0) {
    await applyProductStockDeltas(connection, productDeltas, updatedBy);
  }

  if (!(variantDeltas instanceof Map) || variantDeltas.size === 0) return;

  const variantIds = Array.from(variantDeltas.keys()).sort((a, b) => Number(a) - Number(b));
  if (variantIds.length === 0) return;

  // Lock variant rows to avoid concurrent stock races
  await connection.query('SELECT id FROM product_variants WHERE id IN (?) FOR UPDATE', [variantIds]);

  const effectiveDeltas = variantIds
    .map((variantId) => [variantId, Number(variantDeltas.get(variantId))])
    .filter(([, delta]) => Number.isFinite(delta) && delta !== 0);
  if (effectiveDeltas.length === 0) return;

  const cases = [];
  const params = [];
  for (const [variantId, delta] of effectiveDeltas) {
    cases.push('WHEN ? THEN ?');
    params.push(variantId, delta);
  }

  await connection.query(
    `UPDATE product_variants
        SET stock_quantity = COALESCE(stock_quantity, 0) + CASE id ${cases.join(' ')} ELSE 0 END,
            updated_at = NOW()
      WHERE id IN (?)`,
    [...params, effectiveDeltas.map(([variantId]) => variantId)]
  );
}

// Bon lines store the quantity typed in the chosen unit (3 ML, 35 m², 10 KG),
// while products, variants and lots hold base units (rouleau, sac…). Every
// stock movement must use quantity × that unit's conversion factor. A unit of
// another product, an unknown unit or a non-positive factor counts as 1, and so
// does the base unit itself (no unit, or the unit marked as default): the same
// rule as the cost of a line (shared/unitCostFactor.js).
export async function toBaseStockItems(connection, items = []) {
  const list = Array.isArray(items) ? items : [];
  const unitIds = [...new Set(list.map((item) => Number(item?.unit_id))
    .filter((id) => Number.isInteger(id) && id > 0))];
  if (!unitIds.length) return list.map((item) => ({ ...item }));
  const [units] = await connection.query(
    'SELECT id, product_id, conversion_factor, is_default FROM product_units WHERE id IN (?)',
    [unitIds]
  );
  const unitById = new Map(units.map((unit) => [Number(unit.id), unit]));
  return list.map((item) => {
    const unit = unitById.get(Number(item?.unit_id));
    const factor = unit && Number(unit.product_id) === Number(item?.product_id)
      ? unitCostFactor(unit)
      : 1;
    const quantity = Number(item?.quantite);
    if (!Number.isFinite(factor) || factor <= 0 || factor === 1 || !Number.isFinite(quantity)) return { ...item };
    return { ...item, quantite: Number((quantity * factor).toFixed(12)) };
  });
}

// A bon moves stock unless it is cancelled, or was turned into an avoir: the
// avoir created by « mark-avoir » then carries the stock given back.
export function bonMovesStock(statut) {
  const value = String(statut ?? '').trim().toLowerCase();
  return !value.includes('annul') && value !== 'avoir';
}

// Lines without a lot leave the displayed stock (sum of lots) behind the
// catalogue quantity. When the product already has lots, book such a line on
// its latest active lot, as the bon form does for quantities beyond the stock.
export async function attachLatestStockLots(connection, items = []) {
  if (!Array.isArray(items) || !items.length) return items;
  const missing = items.filter((item) => !(Number(item?.product_snapshot_id) > 0) && Number(item?.product_id) > 0
    && Number.isFinite(Number(item?.quantite)) && Number(item.quantite) !== 0);
  if (!missing.length) return items;
  const productIds = [...new Set(missing.map((item) => Number(item.product_id)))];
  const [lots] = await connection.query(
    `SELECT ps.id, ps.product_id, ps.variant_id FROM product_snapshot ps
      WHERE ps.product_id IN (?) AND ${stockSnapshotEligibilitySql('ps')}
      ORDER BY ps.created_at DESC, ps.id DESC`,
    [productIds]
  );
  const latest = new Map();
  for (const lot of lots) {
    const key = `${Number(lot.product_id)}:${Number(lot.variant_id || 0)}`;
    if (!latest.has(key)) latest.set(key, Number(lot.id));
  }
  return items.map((item) => {
    if (!missing.includes(item)) return item;
    const lotId = latest.get(`${Number(item.product_id)}:${Number(item.variant_id || 0)}`);
    return lotId ? { ...item, product_snapshot_id: lotId } : item;
  });
}

// Lots move by exactly the bon quantity, never floored at zero: a cancellation
// or a deletion gives back exactly what the bon took, so a lot can show a
// negative stock (sold before it arrived) instead of inventing stock later.
export async function decrementSnapshotQuantities(connection, items = []) {
  const quantities = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const snapshotId = Number(item?.product_snapshot_id);
    const quantity = Number(item?.quantite);
    if (!Number.isInteger(snapshotId) || snapshotId <= 0) continue;
    if (!Number.isFinite(quantity) || quantity === 0) continue;
    quantities.set(snapshotId, (quantities.get(snapshotId) || 0) + quantity);
  }
  const snapshotIds = [...quantities.keys()].sort((a, b) => a - b);
  if (!snapshotIds.length) return;

  await connection.query('SELECT id FROM product_snapshot WHERE id IN (?) FOR UPDATE', [snapshotIds]);
  const cases = [];
  const params = [];
  for (const snapshotId of snapshotIds) {
    cases.push('WHEN ? THEN quantite - ?');
    params.push(snapshotId, quantities.get(snapshotId));
  }
  await connection.query(
    `UPDATE product_snapshot
        SET quantite = CASE id ${cases.join(' ')} ELSE quantite END
      WHERE id IN (?)`,
    [...params, snapshotIds]
  );
}
