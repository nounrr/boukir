import { calculateSalePrice3 } from '../../../shared/salePrice3.js';
type Prices = {
  prix_achat?: number | string | null;
  cout_revient?: number | string | null;
  prix_gros?: number | string | null;
  prix_vente?: number | string | null;
  prix_vente_2?: number | string | null;
};

// All monetary columns refer to the same display unit. An explicit selling
// prices independently override PV and PV2; purchase costs keep the conversion factor.
export function convertStockUnitPrices(prices: Prices, factor: number, manualPv: number | null = null, manualPv2: number | null = null) {
  const scale = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const convert = (value: number | string | null | undefined) => value == null ? null : Number(value) * scale;
  const pv2 = manualPv2 != null && Number.isFinite(manualPv2) && manualPv2 >= 0 ? manualPv2 : convert(prices.prix_vente_2);
  return {
    prix_achat: convert(prices.prix_achat),
    cout_revient: convert(prices.cout_revient),
    prix_gros: convert(prices.prix_gros),
    prix_vente: manualPv != null && Number.isFinite(manualPv) && manualPv > 0 ? manualPv : convert(prices.prix_vente),
    prix_vente_2: pv2,
    prix_vente_3: calculateSalePrice3(pv2),
  };
}
