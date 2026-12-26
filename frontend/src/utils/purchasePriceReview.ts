import { enforceCostFloor } from '../../../shared/pricePolicy.js';
import type { PurchasePriceReview, PurchaseReviewDecision, PurchaseReviewPrices } from '../store/api/purchasePriceReviewsApi';

export type PurchaseReviewDraft = Record<keyof PurchaseReviewPrices, string>;
export const purchaseReviewFields = ['sale_price', 'sale_price_2', 'cost_price', 'wholesale_price'] as const;
export function purchaseReviewDraft(row: PurchasePriceReview): PurchaseReviewDraft {
  return Object.fromEntries(purchaseReviewFields.map(key => [key, row[key] == null ? '' : String(row[key])])) as PurchaseReviewDraft;
}
export function parsePurchaseReviewPrice(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  if (!/^\d+(?:\.\d{0,6})?$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) && value >= 0 && value <= 999999999999 ? value : null;
}
export function purchaseReviewPv3(row: Pick<PurchasePriceReview, 'sale_price_2'>, draft?: PurchaseReviewDraft, editable = false): number | null {
  const pv2 = editable && draft ? parsePurchaseReviewPrice(draft.sale_price_2) : Number(row.sale_price_2);
  return pv2 !== null && Number.isFinite(pv2) ? Number((pv2 * 0.97).toFixed(6)) : null;
}
/** PVs and wholesale price entered below the cost price (0 = price not set). */
export function purchaseReviewPricesBelowCost(row: Pick<PurchasePriceReview, 'purchase_price'>, draft: PurchaseReviewDraft) {
  const cost = Math.max(parsePurchaseReviewPrice(draft.cost_price) ?? 0, Number(row.purchase_price) || 0);
  const pv2 = parsePurchaseReviewPrice(draft.sale_price_2) ?? 0;
  const low = (price: number | null) => enforceCostFloor && price !== null && price > 0 && price < cost - 0.000001;
  return {
    sale_price: low(parsePurchaseReviewPrice(draft.sale_price)),
    sale_price_2: low(pv2),
    pv3: low(Number((pv2 * 0.97).toFixed(6))),
    wholesale_price: low(parsePurchaseReviewPrice(draft.wholesale_price)),
  };
}
export function purchaseReviewDecision(row: PurchasePriceReview, draft: PurchaseReviewDraft, { allowWholesaleEdit = true } = {}): PurchaseReviewDecision {
  const fields = purchaseReviewFields.filter(key => allowWholesaleEdit || key !== 'wholesale_price');
  const values = fields.map(key => [key, parsePurchaseReviewPrice(draft[key])]);
  if (values.some(([, value]) => value == null)) throw new Error(`Prix invalide pour ${row.designation}. Saisissez des montants positifs ou nuls, avec au plus six décimales.`);
  return { id: row.id, revision: row.revision, prices: Object.fromEntries(values) as PurchaseReviewPrices };
}
