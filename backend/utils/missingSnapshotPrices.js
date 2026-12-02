import { resolveVariantPrices } from '../../shared/variantPrices.js';

// Called inside the purchase transaction. A catalogue with missing costs must
// not produce a zero-cost lot when this purchase supplies a known base PA.
export async function fillMissingSnapshotPrices(db, bonId) {
  const [rows] = await db.query(`SELECT ps.*,
    COALESCE(NULLIF(pv.cout_revient_pourcentage, 0), p.cout_revient_pourcentage, 2) AS parent_cost_percentage
    FROM product_snapshot ps JOIN products p ON p.id = ps.product_id
    LEFT JOIN product_variants pv ON pv.id = ps.variant_id AND pv.product_id = ps.product_id
    WHERE ps.bon_commande_id = ? AND COALESCE(p.est_service, 0) = 0 AND ps.prix_achat > 0
      AND (COALESCE(ps.cout_revient, 0) <= 0 OR COALESCE(ps.prix_gros, 0) <= 0) FOR UPDATE`, [bonId]);
  for (const row of rows) {
    const prices = resolveVariantPrices({ ...row, prix_gros_pourcentage: 15 }, {
      cout_revient_pourcentage: row.parent_cost_percentage, prix_gros_pourcentage: 15,
    });
    await db.query(`UPDATE product_snapshot SET
      cout_revient = ?, cout_revient_pourcentage = ?, prix_gros = ?, prix_gros_pourcentage = ?
      WHERE id = ? AND bon_commande_id = ?`, [
      prices.cout_revient, Number(row.cout_revient) === prices.cout_revient ? row.cout_revient_pourcentage : prices.cout_revient_pourcentage,
      prices.prix_gros, Number(row.prix_gros) > 0 ? row.prix_gros_pourcentage : prices.prix_gros_pourcentage,
      row.id, bonId,
    ]);
  }
  return rows.length;
}
