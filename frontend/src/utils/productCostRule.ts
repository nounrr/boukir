// Price inputs display two decimals while stored costs keep six. Validate the
// exact computed cost when the input is simply its formatted display value.
export function productCostBelowPurchase(purchase: number, displayedCost: string, computedCost: number): boolean {
  const normalized = displayedCost.trim().replace(',', '.');
  const parsed = Number(normalized);
  if (normalized !== '' && !Number.isFinite(parsed)) return true;
  const displayMatches = normalized !== '' && Number.isFinite(parsed)
    && parsed === Number(computedCost.toFixed(2));
  const cost = normalized === '' || displayMatches ? computedCost : parsed;
  return Number(purchase.toFixed(6)) > Number(cost.toFixed(6));
}
import * as Yup from 'yup';

// A wholesale price capped by a sale price may legitimately be below purchase.
export const productWholesalePercentageSchema = Yup.number().min(-100, 'Le prix de gros ne peut pas être négatif');

import { normalizePurchaseCost } from '../../../shared/productCost.js';

export function productCostPercentage(purchase:number,cost:number,recordedRate:number):number {
  const corrected=normalizePurchaseCost(purchase,cost,recordedRate);
  if(corrected.repaired)return corrected.percentage;
  return purchase>0 && cost>0 ? Number(((cost/purchase-1)*100).toFixed(4)) : Math.max(0,recordedRate);
}

export function snapshotCostWasEdited(edits?:Record<string,unknown>):boolean {
  return Boolean(edits && ['prix_achat','cout_revient','cout_revient_pourcentage'].some(field=>edits[field]!==undefined));
}

