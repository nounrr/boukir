import test from 'node:test';
import assert from 'node:assert/strict';
import { COMMERCIAL_DOCUMENT_TABS, commercialDocumentTab, commercialBonOrigin } from './commercialBonTabs.ts';
test('separate commercial tabs retain their stored document type and payment state', () => {
  assert.equal(Object.keys(COMMERCIAL_DOCUMENT_TABS).length, 7);
  assert.deepEqual(commercialDocumentTab('ComptantCommercialNonPaye'), { type: 'Comptant', label: 'Bon comptant commercial non payé', paymentState: 'unpaid' });
  assert.equal(commercialDocumentTab('AvoirComptantCommercial')?.type, 'AvoirComptant');
  assert.equal(commercialDocumentTab('AvoirChargeCommercial')?.type, 'AvoirCharge');
  for (const tab of Object.keys(COMMERCIAL_DOCUMENT_TABS)) assert.equal(commercialBonOrigin(tab, false), 'commercial');
});
test('ordinary tabs exclude commercial documents while the commercial account keeps its own bons', () => {
  for (const tab of ['Comptant', 'ComptantNonPaye', 'Avoir', 'AvoirComptant', 'Charge', 'ChargeNonPaye', 'AvoirCharge']) {
    assert.equal(commercialBonOrigin(tab, false), 'standard');
    assert.equal(commercialBonOrigin(tab, true), 'commercial');
  }
  assert.equal(commercialBonOrigin('Sortie', false), undefined);
  assert.equal(commercialDocumentTab('__proto__'), undefined);
});
