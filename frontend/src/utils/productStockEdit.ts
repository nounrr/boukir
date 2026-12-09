import Swal from 'sweetalert2';

// Stock typed in the product form. The table shows the sum of the article's
// active lots (snapshot_quantite_total), or the catalogue quantity when it has
// none; the form must show the same number, negative included, and a change is
// applied like the Stock page's correction (difference on the latest lot,
// logged), never by overwriting the catalogue quantity alone.

export const PRODUCT_FORM_STOCK_MOTIF = 'Modification fiche produit';

const finite = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

export const roundStock = (value: number) => Number(finite(value).toFixed(6));

/** Stock shown for a product or a variant, in base units. */
export function shownStock(entity: any, catalogueKey: 'quantite' | 'stock_quantity'): number {
  const lots = entity?.snapshot_quantite_total;
  if (lots !== null && lots !== undefined && lots !== '' && Number.isFinite(Number(lots))) return roundStock(Number(lots));
  return roundStock(finite(entity?.[catalogueKey]));
}

export interface StockChange {
  productId: number;
  variantId: number | null;
  label: string;
  /** Shown stock before, base units. */
  before: number;
  /** New stock, base units. */
  after: number;
  /** Quantity as typed and its unit (null = base unit), sent to the server. */
  typed: number;
  unitId: number | null;
  unitLabel: string;
  factor: number;
}

const fmt = (value: number) => finite(value).toLocaleString('fr-FR', { maximumFractionDigits: 4 });
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Asks before any stock change; resolves true when confirmed. */
export async function confirmStockChanges(changes: StockChange[]): Promise<boolean> {
  const rows = changes.map((change) => {
    const ecart = roundStock(change.after - change.before);
    const color = ecart < 0 ? '#b91c1c' : '#15803d';
    const inUnit = (base: number) => fmt(base / (change.factor || 1));
    return `<tr>
      <td style="text-align:left;padding:4px 8px">${escapeHtml(change.label)}</td>
      <td style="padding:4px 8px;white-space:nowrap">${inUnit(change.before)} → <b>${inUnit(change.after)}</b> ${escapeHtml(change.unitLabel)}</td>
      <td style="padding:4px 8px;color:${color};font-weight:600;white-space:nowrap">${ecart > 0 ? '+' : ''}${inUnit(ecart)}</td>
    </tr>`;
  }).join('');
  const goesNegativeOrZero = changes.some((change) => change.after <= 0 && change.before > 0);
  const result = await Swal.fire({
    icon: 'warning',
    title: 'Modifier le stock ?',
    html: `<table style="width:100%;font-size:14px;border-collapse:collapse">${rows}</table>
      <p style="margin-top:12px;font-size:13px;color:#4b5563;text-align:left">
        L'écart est appliqué sur le dernier lot (snapshot) de l'article et enregistré dans le journal du stock avec votre nom.
      </p>
      ${goesNegativeOrZero ? '<p style="margin-top:8px;font-size:13px;color:#b91c1c;text-align:left;font-weight:600">Attention : le stock passe à zéro. L\'article apparaîtra en rupture.</p>' : ''}`,
    showCancelButton: true,
    confirmButtonText: 'Oui, modifier le stock',
    cancelButtonText: 'Annuler',
    reverseButtons: true,
    focusCancel: true,
    confirmButtonColor: '#d97706',
  });
  return result.isConfirmed;
}

type AdjustFn = (args: {
  id: number; variant_id?: number | null; unit_id?: number | null; quantite: number; motif: string; expected_current: number;
}) => { unwrap: () => Promise<{ avant: number; apres: number }> };

export interface StockChangeOutcome {
  done: { change: StockChange; avant: number; apres: number }[];
  failed: { change: StockChange; message: string }[];
}

export async function applyStockChanges(adjust: AdjustFn, changes: StockChange[]): Promise<StockChangeOutcome> {
  const outcome: StockChangeOutcome = { done: [], failed: [] };
  for (const change of changes) {
    try {
      const result = await adjust({
        id: change.productId,
        variant_id: change.variantId,
        unit_id: change.unitId,
        quantite: change.typed,
        motif: PRODUCT_FORM_STOCK_MOTIF,
        expected_current: change.before,
      }).unwrap();
      outcome.done.push({ change, avant: result.avant, apres: result.apres });
    } catch (err: any) {
      const current = Number(err?.data?.current);
      const message = err?.status === 409 && Number.isFinite(current)
        ? `le stock a changé entre-temps (maintenant ${fmt(current / (change.factor || 1))} ${change.unitLabel}) : rien n'a été modifié, vérifiez et recommencez`
        : (err?.data?.message || err?.message || 'erreur inconnue');
      outcome.failed.push({ change, message });
    }
  }
  return outcome;
}

export const describeStockFailures = (failed: StockChangeOutcome['failed']) =>
  failed.map(({ change, message }) => `• ${change.label} : ${message}`).join('\n');
