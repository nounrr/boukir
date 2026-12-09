import { resolveStockDisplayPrices } from '../../../shared/stockDisplayPrices.js';

// A product can have zero catalogue costs while Stock already displays prices
// from its purchase history. Use those as a price fallback only; never assign a
// snapshot ID here (an unvalidated purchase must not become a stock selection).
export function withBonCatalogPurchasePrices(product: any, catalog: any = product): any {
  const display = resolveStockDisplayPrices(catalog);
  return {
    ...product,
    prix_achat: Number(product.prix_achat) || Number(display.prix_achat) || 0,
    cout_revient: Number(product.cout_revient) || Number(display.cout_revient) || 0,
    ...(Array.isArray(product.variants) ? {
      variants: product.variants.map((variant: any) => withBonCatalogPurchasePrices(variant)),
    } : {}),
  };
}
