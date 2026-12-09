// A lot from a purchase (bon de commande) counts in the shown stock only while
// that purchase is validated: pending ("En attente", "Brouillon") and cancelled
// purchases keep their lots for the audit trail and a later validation, but
// those lots must not supply stock display quantities or prices.
// Lots without a purchase (opening stock, returns, manual lots) always count.
export function stockSnapshotEligibilitySql(alias = 'ps') {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(alias)) throw new Error('Invalid snapshot alias');
  return `NOT EXISTS (
    SELECT 1 FROM bons_commande unvalidated_purchase
    WHERE unvalidated_purchase.id = ${alias}.bon_commande_id
      AND unvalidated_purchase.statut <> 'Validé'
  )`;
}
