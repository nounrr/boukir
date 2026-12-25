import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePurchaseReviewPrice, purchaseReviewDecision, purchaseReviewPricesBelowCost, purchaseReviewPv3 } from './purchasePriceReview.ts';

test('manual purchase review prices accept zero and French decimals but reject ambiguous or invalid values', () => {
  assert.equal(parsePurchaseReviewPrice('0'), 0);
  assert.equal(parsePurchaseReviewPrice(' 12,123456 '), 12.123456);
  for (const raw of ['', ' ', '-1', 'NaN', 'Infinity', '1e4', '12.1234567', '1,2,3', '1000000000000']) {
    assert.equal(parsePurchaseReviewPrice(raw), null, raw);
  }
});

test('readonly history PV3 uses applied PV2 even when a pending manual draft remains', () => {
  const row = { sale_price_2: 150 };
  const draft = { sale_price: '180', sale_price_2: '200', cost_price: '126', wholesale_price: '138' };
  assert.equal(purchaseReviewPv3(row, draft, true), 194);
  assert.equal(purchaseReviewPv3(row, draft, false), 145.5);
  assert.equal(purchaseReviewPv3(row, { ...draft, sale_price_2: '' }, true), null);
  assert.equal(purchaseReviewPv3(row, { ...draft, sale_price_2: '' }, false), 145.5);
});

test('apply payload contains only selected review identity and four validated dependent prices', () => {
  const row = { id: 7, revision: 3, designation: 'Produit test', purchase_price: 120 } as any;
  const payload = purchaseReviewDecision(row, { sale_price: '180', sale_price_2: '150', cost_price: '126', wholesale_price: '138' });
  assert.deepEqual(payload, { id: 7, revision: 3, prices: { sale_price: 180, sale_price_2: 150, cost_price: 126, wholesale_price: 138 } });
  assert.equal('purchase_price' in payload.prices, false);
  assert.equal('sale_price_3' in payload.prices, false);
  assert.throws(() => purchaseReviewDecision(row, { sale_price: '', sale_price_2: '150', cost_price: '126', wholesale_price: '138' }), /Produit test/);
});


test('non-PDG decisions omit hidden wholesale prices without clearing the stored tier', () => {
  const row = { id: 7, revision: 3, designation: 'Produit test' } as any;
  const payload = purchaseReviewDecision(row, { sale_price: '180', sale_price_2: '150', cost_price: '126', wholesale_price: '' }, { allowWholesaleEdit: false });
  assert.deepEqual(payload.prices, { sale_price: 180, sale_price_2: 150, cost_price: 126 });
});

test('PV and wholesale prices below cost are flagged, unset prices are not', () => {
  const row = { purchase_price: 100 } as any;
  const draft = { sale_price: '150', sale_price_2: '0', cost_price: '105', wholesale_price: '104' };
  assert.deepEqual(purchaseReviewPricesBelowCost(row, draft), { sale_price: false, sale_price_2: false, pv3: false, wholesale_price: true });
  assert.equal(purchaseReviewPricesBelowCost(row, { ...draft, sale_price_2: '106' }).pv3, true);
});
