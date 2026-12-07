import { calculateSalePrice3 } from './salePrice3.js';
import { normalizePurchaseCost } from './productCost.js';

const amount = value => {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
};
const positive = value => (amount(value) ?? 0) > 0 ? Number(value) : null;
const round = value => Number(value.toFixed(6));

export function cappedWholesalePrice(purchase, salePrice, salePrice2, percentage = 15) {
  const target = round((amount(purchase) ?? 0) * (1 + percentage / 100));
  return Math.min(target, ...[salePrice, salePrice2, calculateSalePrice3(salePrice2)].map(positive).filter(value => value != null));
}

// Empty variant inputs must not turn known purchase costs into zero. Explicit
// positive amounts are retained; missing amounts use the variant's own PA.
// Existing costs stay protected for callers without cost-edit permission.
export function resolveVariantPrices(variant = {}, parent = {}, { existing = null, canEditCost = true, canEditWholesale = true, isService = false } = {}) {
  const purchase = isService ? 0 : positive(variant.prix_achat) ?? positive(existing?.prix_achat) ?? positive(parent.prix_achat) ?? 0;
  const costInput = canEditCost ? variant : {};
  const costRate = positive(costInput.cout_revient_pourcentage)
    ?? positive(existing?.cout_revient_pourcentage)
    ?? amount(parent.cout_revient_pourcentage) ?? 2;
  const preserveCost = !canEditCost && positive(existing?.cout_revient) != null && Number(existing.cout_revient)>=purchase;
  const inputCost = isService ? 0 : preserveCost
    ? amount(existing.cout_revient) ?? 0
    : positive(costInput.cout_revient) ?? round(purchase * (1 + costRate / 100));
  const cost = isService ? 0 : normalizePurchaseCost(purchase,inputCost,costRate).cost;
  const preserveWholesale = !canEditWholesale && existing?.prix_gros != null;
  const wholesaleInput = canEditWholesale ? variant : {};
  const wholesaleRate = preserveWholesale ? (amount(existing.prix_gros_pourcentage) ?? 0) : positive(wholesaleInput.prix_gros_pourcentage) ?? positive(parent.prix_gros_pourcentage) ?? 15;
  const wholesale = preserveWholesale ? Number(existing.prix_gros) : positive(wholesaleInput.prix_gros) ?? (isService ? 0 : cappedWholesalePrice(
    purchase, variant.prix_vente, variant.prix_vente_2, wholesaleRate,
  ));
  return {
    prix_achat: purchase,
    cout_revient: cost,
    cout_revient_pourcentage: isService ? 0 : preserveCost
      ? amount(existing.cout_revient_pourcentage) ?? 0
      : purchase > 0 ? Number(((cost / purchase - 1) * 100).toFixed(2)) : costRate,
    prix_gros: wholesale,
    prix_gros_pourcentage: preserveWholesale ? (amount(existing.prix_gros_pourcentage) ?? 0) : purchase > 0 ? Number(((wholesale / purchase - 1) * 100).toFixed(2)) : wholesaleRate,
  };
}
