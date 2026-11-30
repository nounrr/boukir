import { salePriceEntityKey } from './salePriceCorrections.js';

// Catalogue prices may remain zero after a receipt. Use only a validated
// purchase for the same product/variant, expressed in the base stock unit.
export async function loadLastValidatedPurchasePrices(db, productIds) {
  const ids = [...new Set(productIds.map(Number).filter(id => Number.isSafeInteger(id) && id > 0))];
  if (!ids.length) return new Map();
  const unitFactor = 'COALESCE(NULLIF(pu.conversion_factor, 0), 1)';
  const price = `COALESCE(CASE WHEN ps.prix_achat > 0 THEN ps.prix_achat END,
    ci.prix_unitaire / NULLIF(${unitFactor}, 0))`;
  const [rows] = await db.query(`
    SELECT ci.product_id, COALESCE(ci.variant_id, ps.variant_id) AS variant_id,
           ${price} AS prix_achat,
           COALESCE(bc.date_creation, bc.created_at) AS date_creation,
           ci.id AS commande_item_id
    FROM commande_items ci
    JOIN bons_commande bc ON bc.id = ci.bon_commande_id
    LEFT JOIN product_units pu ON pu.id = ci.unit_id AND pu.product_id = ci.product_id
    LEFT JOIN product_snapshot ps ON ps.id = ci.product_snapshot_id
      AND ps.product_id = ci.product_id
      AND (ci.variant_id IS NULL OR ps.variant_id <=> ci.variant_id)
    WHERE ci.product_id IN (${ids.map(() => '?').join(', ')})
      AND LOWER(TRIM(COALESCE(bc.statut, ''))) IN ('validé', 'valide')
      AND ${price} > 0
    ORDER BY COALESCE(bc.date_creation, bc.created_at) ASC, bc.id ASC, ci.id ASC`, ids);
  const result = new Map();
  for (const row of rows) result.set(salePriceEntityKey(row.product_id, row.variant_id), row);
  return result;
}

export function resolvePurchasePrice(catalogPrice, lastPurchase) {
  const catalog = Number(catalogPrice);
  if (Number.isFinite(catalog) && catalog > 0) return catalog;
  const purchase = Number(lastPurchase?.prix_achat);
  return Number.isFinite(purchase) && purchase > 0 ? purchase : null;
}
