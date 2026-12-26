import { enforceCostFloor } from '../../shared/pricePolicy.js';
import { calculateSalePrice3 } from '../../shared/salePrice3.js';

const TOLERANCE = 0.000001;

export const belowCost = (price, cost) => Number(price) < Number(cost) - TOLERANCE;

// Catalogue prices of one product/variant that are lower than its cost price.
// A price at 0 is "not set" rather than too low.
export function pricesBelowCost({ prix_vente, prix_vente_2, prix_gros }, cost) {
  if (!enforceCostFloor || !(Number(cost) > 0)) return [];
  return [['PV1', prix_vente], ['PV2', prix_vente_2], ['PV3', calculateSalePrice3(prix_vente_2)], ['prix gros', prix_gros]]
    .filter(([, price]) => Number(price) > 0 && belowCost(price, cost))
    .map(([label, price]) => ({ label, price: Number(price) }));
}

const asPrices = (row = {}) => ({ prix_vente: row.prix_vente, prix_vente_2: row.prix_vente_2, prix_gros: row.prix_gros });

// Same check when a stored row is edited: a price that was already too low is tolerated as long
// as this edit neither lowers it nor raises the cost, so an old product can still be renamed.
export function newPricesBelowCost(next, cost, before = null, costRaised = false) {
  const low = pricesBelowCost(asPrices(next), cost);
  if (!before || costRaised) return low;
  const previous = new Map(pricesBelowCost(asPrices(before), Infinity).map(({ label, price }) => [label, price]));
  // Stored prices are rounded to 2 decimals.
  return low.filter(({ label, price }) => !previous.has(label) || price < previous.get(label) - 0.0051);
}

// Product form: the product, its variants and its sale units, each against its own cost.
// Every entry is { name, next, cost, before, costRaised }. Returns the refusal, or null.
export function productPriceRefusal(entries, user) {
  if (user?.role === 'PDG') return null;
  const errors = entries.flatMap(({ name, next, cost, before, costRaised }) => {
    const labels = newPricesBelowCost(next, cost, before, costRaised).map(({ label }) => label);
    return labels.length ? [`${name} (${labels.join(', ')})`] : [];
  });
  return errors.length ? {
    code: 'PRODUCT_PRICE_BELOW_COST',
    message: `Prix inférieur au coût de revient : ${errors.join(' ; ')}. Rien n'a été enregistré. Seul le PDG peut enregistrer un prix sous le coût.`,
  } : null;
}
