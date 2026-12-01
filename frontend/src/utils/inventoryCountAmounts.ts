export function inventoryCountAmounts(items: Array<{ quantity: number; prix_achat?: number | null }>) {
  let cumulativeCents = 0;
  let missing = 0;
  const rows = items.map(item => {
    const cents = item.prix_achat == null ? null : Math.round((item.quantity * item.prix_achat + Number.EPSILON) * 100);
    if (cents === null) missing++;
    else cumulativeCents += cents;
    return { amount: cents === null ? null : cents / 100, cumulative: cumulativeCents / 100, partial: missing > 0 };
  });
  return { rows, total: cumulativeCents / 100, missing };
}
