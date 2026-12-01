import test from 'node:test';
import assert from 'node:assert/strict';
import { loadLastValidatedPurchasePrices, resolvePurchasePrice } from './salePricePurchasePrice.js';

test('zero catalogue price uses the known purchase without changing positive catalogue prices', () => {
  const purchase = { prix_achat: '558.000017' };
  for (const catalog of [0, '0.000000', null, undefined, -1, 'invalid']) {
    assert.equal(resolvePurchasePrice(catalog, purchase), 558.000017);
  }
  assert.equal(resolvePurchasePrice('38.00', purchase), 38);
  assert.equal(resolvePurchasePrice(0, null), null);
  assert.equal(resolvePurchasePrice(null, { prix_achat: 0 }), null);
});

test('last purchases stay separate for the base product and each variant', async () => {
  const db = { query: async (_sql, ids) => {
    assert.deepEqual(ids, [7948]);
    return [[
      { product_id: 7948, variant_id: null, prix_achat: 500 },
      { product_id: 7948, variant_id: 7, prix_achat: 20 },
      { product_id: 7948, variant_id: null, prix_achat: 558.000017 },
      { product_id: 7948, variant_id: 8, prix_achat: 30 },
    ]];
  } };
  const result = await loadLastValidatedPurchasePrices(db, [7948, '7948', 0, NaN]);
  assert.equal(result.get('7948:base').prix_achat, 558.000017);
  assert.equal(result.get('7948:7').prix_achat, 20);
  assert.equal(result.get('7948:8').prix_achat, 30);
  assert.equal((await loadLastValidatedPurchasePrices(null, [])).size, 0);
});
