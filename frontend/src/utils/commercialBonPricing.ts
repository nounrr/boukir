export type CommercialPriceTier = 'commercial' | 'commercial2' | 'gros' | 'vente';

/** Current catalogue tariffs; zero is an explicit price, null inherits the base product. */
export function commercialBonUnitPrice(product: any, variant: any, tier: CommercialPriceTier, factor = 1, fallback = 0): number {
  const field = { commercial: 'prix_commercial', commercial2: 'prix_commercial_2', gros: 'prix_gros', vente: 'prix_vente' }[tier] || 'prix_commercial';
  const usable = (value: unknown) => value !== '' && value != null && Number.isFinite(Number(value)) && Number(value) >= 0;
  const value = [variant?.[field], product?.[field], variant?.prix_vente, product?.prix_vente].find(usable);
  if (value === undefined) return fallback;
  const scale = Number.isFinite(factor) && factor > 0 ? factor : 1;
  return Math.round(Number(value) * scale * 1e6) / 1e6;
}
