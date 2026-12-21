import { buildStockDeltaMaps, mergeStockDeltaMaps } from './stock.js';

// A recreated lot has a new id even if the purchase was absorbed by a count.
// Apply the same per-variant cutoff as buildCommandeStockDeltaMaps.
export const purchaseAfterCountSql = `NOT EXISTS (
  SELECT 1 FROM inventory_count_stock_baselines b
  JOIN inventory_count_stock_runs r ON r.id = b.run_id
  WHERE b.product_id = ci.product_id AND b.variant_id <=> NULLIF(ci.variant_id, 0)
    AND bc.created_at <= r.applied_at
)`;

// Commande quantities are entered in the selected unit; stock is stored in base units.
export async function buildCommandeStockDeltaMaps(connection, items = [], multiplier = 1, { bonId } = {}) {
  // A physical count replaces the effects of older purchases. Editing,
  // cancelling or deleting those documents must not move that counted stock.
  if (Number(bonId) > 0 && items.length) {
    const ids = [...new Set(items.map(item => Number(item.product_id)).filter(id => id > 0))];
    const [counted] = ids.length ? await connection.query(`SELECT DISTINCT b.product_id,b.variant_id
      FROM inventory_count_stock_baselines b
      JOIN inventory_count_stock_runs r ON r.id=b.run_id
      JOIN bons_commande bc ON bc.id=?
      WHERE b.product_id IN (?) AND bc.created_at <= r.applied_at`, [bonId, ids]) : [[]];
    const keys = new Set(counted.map(row => `${Number(row.product_id)}:${Number(row.variant_id || 0)}`));
    items = items.filter(item => !keys.has(`${Number(item.product_id)}:${Number(item.variant_id || 0)}`));
  }
  const unitIds = [...new Set(items.map((item) => Number(item?.unit_id))
    .filter((id) => Number.isInteger(id) && id > 0))];
  const units = unitIds.length
    ? (await connection.query('SELECT id, product_id, conversion_factor FROM product_units WHERE id IN (?)', [unitIds]))[0]
    : [];
  const unitById = new Map(units.map((unit) => [Number(unit.id), unit]));

  const baseUnitItems = items.map((item) => {
    const unit = unitById.get(Number(item?.unit_id));
    const factor = unit && Number(unit.product_id) === Number(item?.product_id)
      ? Number(unit.conversion_factor)
      : 1;
    return {
      ...item,
      quantite: Number(item?.quantite) * (Number.isFinite(factor) && factor > 0 ? factor : 1),
    };
  });
  return buildStockDeltaMaps(baseUnitItems, multiplier);
}

// Changing a purchase quantity changes its remaining lot by the delta. The
// already-consumed portion must never be put back by a metadata/quantity edit.
export async function updateRemainingCommandeSnapshots(connection, snapshots, previousItems, items, options = {}) {
  const deltas=await buildCommandeStockDeltaMaps(connection,items,+1,options);
  mergeStockDeltaMaps(deltas,await buildCommandeStockDeltaMaps(connection,previousItems,-1,options));
  const seen=new Set();
  for(const snapshot of snapshots){
    const key=`${snapshot.product_id}:${snapshot.variant_id || 0}`;
    if(seen.has(key))continue;
    seen.add(key);
    const delta=snapshot.variant_id ? deltas.variantDeltas.get(Number(snapshot.variant_id)) : deltas.productDeltas.get(Number(snapshot.product_id));
    if(delta)await connection.query('UPDATE product_snapshot SET quantite=quantite+? WHERE id=?',[delta,snapshot.id]);
  }
}
