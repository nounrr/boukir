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

// Physical counts supersede older lots, including legacy lines without a lot.
// Resolve them on every write (edit, cancellation, deletion and return), so the
// catalogue and the visible lots receive the same stock movement.
export async function toCurrentStockItems(connection, items = [], { bonTable, bonId } = {}) {
  // A physical count supersedes the stock effect of historical documents.
  // New products without that count's baseline retain their own movements.
  if (bonTable && Number(bonId) > 0 && items.length) {
    const tables = new Set(['bons_sortie', 'bons_comptant', 'avoirs_client', 'avoirs_comptant', 'avoirs_fournisseur', 'bons_charge', 'avoirs_charge']);
    if (!tables.has(bonTable)) throw new Error('Invalid stock document table');
    const ids = [...new Set(items.map(item => Number(item.product_id)).filter(id => id > 0))];
    const [absorbed] = ids.length ? await connection.query(`SELECT DISTINCT b.product_id, b.variant_id
      FROM inventory_count_stock_baselines b JOIN inventory_count_stock_runs r ON r.id=b.run_id
      JOIN ${bonTable} document ON document.id=?
      WHERE b.product_id IN (?) AND document.created_at <= r.applied_at`, [bonId, ids]) : [[]];
    const keys = new Set(absorbed.map(row => `${Number(row.product_id)}:${Number(row.variant_id || 0)}`));
    items = items.filter(item => !keys.has(`${Number(item.product_id)}:${Number(item.variant_id || 0)}`));
  }
  const converted = await toBaseStockItems(connection, items);
  const ids = [...new Set(converted.map(item => Number(item.product_id)).filter(id => id > 0))];
  if (!ids.length) return converted;
  const [rows] = await connection.query(`SELECT product_id, variant_id, MAX(snapshot_id) snapshot_id
    FROM inventory_count_stock_baselines WHERE product_id IN (?) GROUP BY product_id, variant_id`, [ids]);
  const key = item => `${Number(item.product_id)}:${Number(item.variant_id || 0)}`;
  const baselines = new Map(rows.map(row => [key(row), Number(row.snapshot_id)]));
  return converted.map(item => {
    const baseline = baselines.get(key(item));
    return baseline && (Number(item.product_snapshot_id) || 0) < baseline
      ? { ...item, product_snapshot_id: baseline } : item;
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
export async function attachLatestStockLots(connection, items = [], previousItems = []) {
  if (!Array.isArray(items) || !items.length) return items;
  // A payment/price edit must retain the original stock allocation, including
  // legacy NULL lots. Do not silently book an old sale on the count's new lot.
  const stockKey = item => [Number(item.product_id), Number(item.variant_id || 0), Number(item.unit_id || 0), Number(item.quantite)].join(':');
  const previous = new Map();
  for (const item of previousItems) {
    const key = stockKey(item);
    if (!previous.has(key)) previous.set(key, []);
    previous.get(key).push(item);
  }
  const retained = new Set();
  items = items.map(item => {
    const old = previous.get(stockKey(item))?.shift();
    if (!old) return item;
    const result = { ...item, product_snapshot_id: old.product_snapshot_id ?? null };
    retained.add(result);
    return result;
  });
  const missing = items.filter((item) => !(Number(item?.product_snapshot_id) > 0) && Number(item?.product_id) > 0
    && !retained.has(item) && Number.isFinite(Number(item?.quantite)) && Number(item.quantite) !== 0);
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

// Inputs are already converted to base units. A count absorbed the movements
// on older lots: undoing an old line on a hidden lot and deducting its new
// version on the count lot would deduct the whole sale twice. Compare both
// sides on the same current baseline and write only their net lot differences.
export async function reconcileBonStockSnapshots(connection, previousItems, items, { multiplier = -1, previousMoves = true, nextMoves = true } = {}) {
  const productIds = [...new Set([...previousItems, ...items].map(item => Number(item.product_id)).filter(id => id > 0))];
  if (!productIds.length) return;
  const [baselines] = await connection.query(`SELECT b.product_id, b.variant_id, b.snapshot_id
    FROM inventory_count_stock_baselines b WHERE b.product_id IN (?)
    AND NOT EXISTS (SELECT 1 FROM inventory_count_stock_baselines newer
      WHERE newer.product_id=b.product_id AND newer.variant_id <=> b.variant_id AND newer.snapshot_id>b.snapshot_id)`, [productIds]);
  const key = item => `${Number(item.product_id)}:${Number(item.variant_id || 0)}`;
  const baselineIds = new Map(baselines.map(row => [key(row), Number(row.snapshot_id)]));
  const deltas = new Map();
  const add = (list, sign) => {
    for (const item of list) {
      const baseline = baselineIds.get(key(item));
      const original = Number(item.product_snapshot_id) || 0;
      const snapshot = baseline && original < baseline ? baseline : original;
      const quantity = Number(item.quantite);
      if (!snapshot || !Number.isFinite(quantity)) continue;
      deltas.set(snapshot, (deltas.get(snapshot) || 0) + sign * quantity);
    }
  };
  if (previousMoves) add(previousItems, -multiplier);
  if (nextMoves) add(items, multiplier);
  for (const [snapshot, delta] of [...deltas].sort((a, b) => a[0] - b[0])) {
    if (Math.abs(delta) < 1e-10) continue;
    await connection.execute('UPDATE product_snapshot SET quantite = quantite + ? WHERE id = ?', [delta, snapshot]);
  }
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
