// Round exactly like DECIMAL(18,6), including fractional cent prices.
export function calculateSalePrice3(salePrice2) {
  const raw = String(salePrice2 ?? 0).trim().replace(',', '.');
  const value = Number(raw);
  if (!Number.isFinite(value)) return 0;
  const decimal = /^[-+]?\d+(?:\.\d*)?$/.test(raw) ? raw : value.toFixed(6);
  const match = /^([-+]?)(\d+)(?:\.(\d*))?$/.exec(decimal);
  if (!match) return Number((value * 0.97).toFixed(6));
  const fraction = match[3] || '';
  let micros = BigInt(match[2]) * 1000000n + BigInt(fraction.slice(0, 6).padEnd(6, '0'));
  if (Number(fraction[6] || 0) >= 5) micros += 1n;
  const product = micros * 97n;
  const rounded = product / 100n + (product % 100n >= 50n ? 1n : 0n);
  return Number(rounded) / 1000000 * (match[1] === '-' ? -1 : 1);
}
