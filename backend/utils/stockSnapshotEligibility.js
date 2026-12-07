// Cancelled purchases remain in the audit trail and may be revalidated. Their
// retained snapshots must not supply stock display quantities or prices.
// Other inactive snapshots and legacy/manual lots keep their existing behavior.
export function stockSnapshotEligibilitySql(alias = 'ps') {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(alias)) throw new Error('Invalid snapshot alias');
  return `NOT EXISTS (
    SELECT 1 FROM inventory_count_stock_baselines count_baseline
    WHERE count_baseline.product_id = ${alias}.product_id
      AND (count_baseline.variant_id = ${alias}.variant_id
        OR (count_baseline.variant_id IS NULL AND ${alias}.variant_id IS NULL))
      AND count_baseline.snapshot_id > ${alias}.id
  ) AND NOT EXISTS (
    SELECT 1 FROM bons_commande cancelled_purchase
    WHERE cancelled_purchase.id = ${alias}.bon_commande_id
      AND cancelled_purchase.statut = 'Annulé'
  )`;
}

// Pending purchase lots contribute quantity immediately, but neither their
// prices nor their weight in average costs is active before validation.
export function stockSnapshotPriceEligibilitySql(alias = 'ps') {
  return `${stockSnapshotEligibilitySql(alias)} AND COALESCE(${alias}.en_validation, 1) <> 0
    AND NOT EXISTS (
      SELECT 1 FROM bons_commande unvalidated_purchase
      WHERE unvalidated_purchase.id = ${alias}.bon_commande_id
        AND COALESCE(unvalidated_purchase.statut, '') <> 'Validé'
    )`;
}
