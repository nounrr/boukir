/** Same cent rounding as the server: base amounts rounded per line, then VAT. */
export function previewInvoiceLine(quantity: number, price: number, discount: number, tax: number) {
  if (![quantity, price, discount, tax].every(Number.isFinite) || quantity < 0 || quantity > 99999999 || price < 0 || price > 999999999 || discount < 0 || discount > 100 || tax < 0 || tax > 100) return { ht: 0, tva: 0 };
  const q = BigInt(Math.round(quantity * 10000)), p = BigInt(Math.round(price * 10000));
  const d = BigInt(Math.round(discount * 100)), t = BigInt(Math.round(tax * 100));
  const divide = (n: bigint, base: bigint) => (n + base / 2n) / base;
  const cents = divide(q * p * (10000n - d), 10000000000n);
  return { ht: Number(cents) / 100, tva: Number(divide(cents * t, 10000n)) / 100 };
}

export function invoiceUnitPrice(basePrice: number, purchase: boolean, unit?: { conversion_factor: number; is_default: boolean | number; prix_vente?: number | null; facteur_isNormal?: number | boolean }) {
  const factor = unit && !Number(unit.is_default) && Number(unit.conversion_factor) > 0 ? Number(unit.conversion_factor) : 1;
  const override = !purchase && unit && unit.facteur_isNormal != null && Number(unit.facteur_isNormal) === 0 && unit.prix_vente != null && Number(unit.prix_vente) >= 0 ? Number(unit.prix_vente) : null;
  return Number((override ?? Number(basePrice || 0) * factor).toFixed(4));
}
