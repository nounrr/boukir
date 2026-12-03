import test from 'node:test';
import assert from 'node:assert/strict';
import { productCostBelowPurchase, productWholesalePercentageSchema, productCostPercentage, snapshotCostWasEdited } from './productCostRule.ts';

test('a real cost below purchase still blocks product 2981 until its cost is corrected', () => {
  assert.equal(productCostBelowPurchase(9.319659, '9,28', 9.282), true);
  assert.equal(productCostBelowPurchase(9.319659, '9,51', 9.506052), false);
});

test('two-decimal display must not invent a loss on a fractional stored cost', () => {
  assert.equal(productCostBelowPurchase(9.3241, '9,32', 9.3241), false);
  assert.equal(productCostBelowPurchase(9.3241, '', 9.3241), false);
  assert.equal(productCostBelowPurchase(9.3241, '9,30', 9.3241), true);
  assert.equal(productCostBelowPurchase(9.3241, '9,32', 9.32), true);
  assert.equal(productCostBelowPurchase(9.32410000001, '9,32', 9.3241), false);
  assert.equal(productCostBelowPurchase(9.3241, '.', 9.3241), true);
});

test('the capped wholesale margin of product 2981 is valid without allowing negative wholesale amounts', () => {
  const percentage = (9.312 / 9.319659 - 1) * 100;
  assert.ok(percentage < 0);
  assert.equal(productWholesalePercentageSchema.isValidSync(percentage), true);
  assert.equal(productWholesalePercentageSchema.isValidSync(-100), true);
  assert.equal(productWholesalePercentageSchema.isValidSync(-101), false);
});

test('stale costs retain their known nonnegative rate instead of creating a negative disabled field',()=>{
  assert.equal(productCostPercentage(31.92,27.132,2),2);
  assert.equal(productCostPercentage(100,90,-10),0);
  assert.equal(productCostPercentage(100,107,2),7);
});

test('unchanged historical costs never block an unrelated edit, but explicit purchase/cost edits are checked',()=>{
  assert.equal(snapshotCostWasEdited(undefined),false);
  assert.equal(snapshotCostWasEdited({prix_vente:20}),false);
  assert.equal(snapshotCostWasEdited({prix_achat:15}),true);
  assert.equal(snapshotCostWasEdited({cout_revient:12}),true);
});
