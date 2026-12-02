// Preserve the stock identity when converting a sale line to a purchase line.
export function toCommandeDuplicateItem(item: Record<string, any>, purchaseUnit: number, sourceType: string) {
  const sourceQuantity = Number(item.quantite ?? item.qty ?? 0) || 0;
  // Sale and return quantities are already in base units. A purchase records
  // the number of selected units and converts them to base units on receipt.
  const factor = Number(item.conversion_factor);
  const convert = ['Sortie', 'Comptant', 'Avoir', 'AvoirComptant', 'AvoirFournisseur'].includes(sourceType)
    && item.unit_id && Number.isFinite(factor) && factor > 0;
  const fullUnits = convert && Number.isInteger(sourceQuantity / factor);
  // A split lot can contain part of a pack. Record it in base units to avoid
  // rounding the pack count when the purchase line is persisted.
  const useBaseUnit = convert && !fullUnits;
  const quantite = fullUnits ? sourceQuantity / factor : sourceQuantity;
  const prix_unitaire = (Number(purchaseUnit) || 0) / (useBaseUnit ? factor : 1);
  return {
    product_id: item.product_id || item.produit_id || item.id,
    variant_id: item.variant_id ?? null,
    unit_id: useBaseUnit ? null : item.unit_id ?? null,
    quantite,
    prix_unitaire,
    remise_pourcentage: 0,
    remise_montant: 0,
    total: prix_unitaire * quantite,
  };
}
