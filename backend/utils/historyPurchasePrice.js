// Read-only purchase context in the same unit as the document quantity/price.
// Prefer the actual linked lot, then the selected variant, then the product.
export function historyItemPurchasePriceExpr(itemAlias) {
  const variantId = `COALESCE(${itemAlias}.variant_id, ps.variant_id)`;
  return `(CASE WHEN COALESCE(p.est_service, 0) = 1 THEN 0 ELSE ROUND(COALESCE(
    CASE WHEN ps.product_id = ${itemAlias}.product_id AND ps.variant_id <=> ${variantId} THEN ps.prix_achat END,
    (SELECT purchase_variant.prix_achat FROM product_variants purchase_variant
     WHERE purchase_variant.id = ${variantId} AND purchase_variant.product_id = ${itemAlias}.product_id LIMIT 1),
    p.prix_achat, 0) * COALESCE((
      SELECT purchase_unit.conversion_factor FROM product_units purchase_unit
      WHERE purchase_unit.id = ${itemAlias}.unit_id AND purchase_unit.product_id = ${itemAlias}.product_id
        AND purchase_unit.conversion_factor > 0 LIMIT 1
    ), 1), 6) END)`;
}
