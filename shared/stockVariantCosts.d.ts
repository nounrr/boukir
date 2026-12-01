type VariantCosts = {
  cout_revient?: number | string | null;
  cout_revient_pourcentage?: number | string | null;
  prix_gros?: number | string | null;
  prix_gros_pourcentage?: number | string | null;
};
export function getStockVariantCostFields(variant: VariantCosts): {
  cout_revient: number;
  cout_revient_pourcentage: number;
  prix_gros: number;
  prix_gros_pourcentage: number;
};
