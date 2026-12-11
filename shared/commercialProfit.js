export const COMMERCIAL_PROFIT_RATE = 0.2;
export const roundCommercialMoney = value => Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100;

// "Prix base" is the existing stock tariff: purchase price + 8%, per base unit.
export function commercialBasePrice(purchasePrice) {
  const value = Number(purchasePrice);
  return Number.isFinite(value) && value > 0 ? roundCommercialMoney(value * 1.08) : null;
}

export function calculateCommercialProfit({ quantity, netTotal, basePrice, unitFactor = 1, direction = 1 }) {
  const q = Number(quantity), net = Number(netTotal), factor = Number(unitFactor), base = basePrice == null ? NaN : Number(basePrice);
  if (![q, net, factor, base].every(Number.isFinite) || factor <= 0 || base < 0 || q === 0) return { profit: null, minimum_price: null, sale_unit_price: null, below_minimum: false };
  const minimum = Number((base * factor).toFixed(12));
  const difference = net - minimum * q;
  return {
    profit: roundCommercialMoney(difference * COMMERCIAL_PROFIT_RATE * direction),
    minimum_price: Math.ceil(minimum * 1e6 - Number.EPSILON * Math.abs(minimum * 1e6) * 4) / 1e6,
    sale_unit_price: net / q,
    below_minimum: direction === 1 && q > 0 && difference < -1e-8,
  };
}
