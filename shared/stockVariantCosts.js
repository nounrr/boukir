// A stock variant row starts with its parent's display metadata. Replace all
// cost fields too, so a variant without snapshots never inherits parent costs.
export function getStockVariantCostFields(variant) {
  const numeric = (value) => {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return {
    cout_revient: numeric(variant.cout_revient),
    cout_revient_pourcentage: numeric(variant.cout_revient_pourcentage),
    prix_gros: numeric(variant.prix_gros),
    prix_gros_pourcentage: numeric(variant.prix_gros_pourcentage),
  };
}
