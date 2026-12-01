type PurchaseContext = { prix_achat_unite?: number | string | null; prix_achat?: number | string | null };
export function getClientHistoryPurchasePrice(item: PurchaseContext): number | null {
  const raw = item.prix_achat_unite ?? item.prix_achat;
  if (raw == null || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}
export function formatClientHistoryPurchasePrice(item: PurchaseContext): string {
  const value = getClientHistoryPurchasePrice(item);
  return value == null ? '—' : new Intl.NumberFormat('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(value);
}
