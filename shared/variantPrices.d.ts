type Prices = {
  prix_achat?: number | string | null;
  cout_revient?: number | string | null;
  cout_revient_pourcentage?: number | string | null;
  prix_gros?: number | string | null;
  prix_gros_pourcentage?: number | string | null;
  prix_vente?: number | string | null;
  prix_vente_2?: number | string | null;
};
export function cappedWholesalePrice(purchase: Prices['prix_achat'], salePrice: Prices['prix_vente'], salePrice2: Prices['prix_vente_2'], percentage?: number): number;
export function resolveVariantPrices(variant?: Prices, parent?: Prices, options?: { existing?: Prices | null; canEditCost?: boolean; isService?: boolean }): {
  prix_achat: number;
  cout_revient: number;
  cout_revient_pourcentage: number;
  prix_gros: number;
  prix_gros_pourcentage: number;
};
