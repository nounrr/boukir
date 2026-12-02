import { stockSnapshotEligibilitySql } from './stockSnapshotEligibility.js';

// A duplicated sale is a new stock movement. Allocate its own lots instead of
// blindly reusing the source sale's (possibly exhausted) snapshot allocation.
// Quantities follow the same base-quantity convention as sortie/comptant items.
export async function allocateDuplicateSaleItems(connection, items) {
  const productIds = [...new Set(items.map(item => Number(item.product_id)).filter(id => id > 0))].sort((a, b) => a - b);
  if (!productIds.length) return items;
  const [snapshots] = await connection.query(`SELECT ps.id,ps.product_id,ps.variant_id,ps.quantite
    FROM product_snapshot ps JOIN products p ON p.id=ps.product_id
    WHERE ps.product_id IN (?) AND ps.en_validation=1 AND ps.quantite>0
      AND COALESCE(p.est_service,0)=0 AND ${stockSnapshotEligibilitySql('ps')}
    ORDER BY ps.product_id,ps.variant_id,ps.created_at,ps.id FOR UPDATE`, [productIds]);
  const available = new Map(snapshots.map(snapshot => [Number(snapshot.id), Number(snapshot.quantite)]));
  return items.flatMap(item => {
    const quantity = Number(item.quantite);
    if (!Number.isFinite(quantity) || quantity <= 0) return [{ ...item, product_snapshot_id: null }];
    const lots = snapshots.filter(snapshot => Number(snapshot.product_id) === Number(item.product_id)
      && Number(snapshot.variant_id || 0) === Number(item.variant_id || 0));
    if (!lots.length) return [{ ...item, product_snapshot_id: null }];
    const allocations = [];
    let remaining = quantity;
    for (const lot of lots) {
      const take = Math.min(remaining, available.get(Number(lot.id)) || 0);
      if (take <= 0) continue;
      allocations.push({ quantity: take, id: Number(lot.id) });
      available.set(Number(lot.id), Number((available.get(Number(lot.id)) - take).toFixed(6)));
      remaining = Math.max(0, Number((remaining - take).toFixed(6)));
      if (!remaining) break;
    }
    if (remaining > 0) allocations.push({ quantity: remaining, id: null });
    let allocatedTotal = 0;
    return allocations.map((allocation, index) => {
      // Keep the exact source total, including discounts and rounding.
      const total = index === allocations.length - 1 ? Number((Number(item.total) - allocatedTotal).toFixed(6))
        : Number((Number(item.total) * allocation.quantity / quantity).toFixed(6));
      allocatedTotal += total;
      return { ...item, quantite: allocation.quantity, total,
        product_snapshot_id: allocation.id, is_indisponible: allocation.id ? 0 : 1 };
    });
  });
}
