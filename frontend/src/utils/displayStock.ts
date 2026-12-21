// Both product endpoints supply signed totals for all eligible lots, including
// pending purchases and negative balances. A selectable lot only determines FIFO/pricing.
type StockRow = {
  snapshot_quantite_total?: number | string | null;
  quantite?: number | string | null;
  stock_quantity?: number | string | null;
  variants?: StockRow[];
  is_obligatoire_variant?: boolean | number;
  isObligatoireVariant?: boolean;
  isVariantRow?: boolean;
};

export function getSnapshotAwareQuantite(row: StockRow): number {
  const net = row.snapshot_quantite_total;
  if (net != null && Number.isFinite(Number(net))) return Number(net);
  if (!row.isVariantRow && (row.is_obligatoire_variant || row.isObligatoireVariant) && row.variants?.length) {
    return row.variants.reduce((sum, variant) => sum + getSnapshotAwareQuantite(variant), 0);
  }
  return Number(row.stock_quantity ?? row.quantite ?? 0);
}
