// Cancelled purchases remain in the audit trail and may be revalidated. Their
// retained snapshots must not supply stock display quantities or prices.
// Other inactive snapshots and legacy/manual lots keep their existing behavior.
export function stockSnapshotEligibilitySql(alias = 'ps') {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(alias)) throw new Error('Invalid snapshot alias');
  return `NOT EXISTS (
    SELECT 1 FROM bons_commande cancelled_purchase
    WHERE cancelled_purchase.id = ${alias}.bon_commande_id
      AND cancelled_purchase.statut = 'Annulé'
  )`;
}
