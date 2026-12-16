export const COMMERCIAL_DOCUMENT_TABS = {
  ComptantCommercial: { type: 'Comptant', label: 'Bon comptant commercial', paymentState: 'paid' },
  ComptantCommercialNonPaye: { type: 'Comptant', label: 'Bon comptant commercial non payé', paymentState: 'unpaid' },
  ChargeCommercial: { type: 'Charge', label: 'Bon de charge commercial', paymentState: 'paid' },
  ChargeCommercialNonPaye: { type: 'Charge', label: 'Charges commerciales non payées', paymentState: 'unpaid' },
  AvoirCommercial: { type: 'Avoir', label: 'Avoir commercial', paymentState: undefined },
  AvoirComptantCommercial: { type: 'AvoirComptant', label: 'Avoir comptant commercial', paymentState: undefined },
  AvoirChargeCommercial: { type: 'AvoirCharge', label: 'Avoir de charge commercial', paymentState: undefined },
} as const;
export type CommercialDocumentTab = keyof typeof COMMERCIAL_DOCUMENT_TABS;
export function commercialDocumentTab(tab: string) {
  return Object.hasOwn(COMMERCIAL_DOCUMENT_TABS, tab) ? COMMERCIAL_DOCUMENT_TABS[tab as CommercialDocumentTab] : undefined;
}
export function commercialBonOrigin(tab: string, commercialAccount: boolean): 'commercial' | 'standard' | undefined {
  if (commercialDocumentTab(tab)) return 'commercial';
  if (['Comptant', 'ComptantNonPaye', 'Charge', 'ChargeNonPaye', 'Avoir', 'AvoirComptant', 'AvoirCharge'].includes(tab)) return commercialAccount ? 'commercial' : 'standard';
  return undefined;
}
