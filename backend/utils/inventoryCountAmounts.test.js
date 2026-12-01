import test from 'node:test';
import assert from 'node:assert/strict';
import { inventoryCountAmounts } from '../../frontend/src/utils/inventoryCountAmounts.ts';

test('running amount follows each displayed row and sums rounded line amounts', () => {
  const result = inventoryCountAmounts([{ quantity: 2, prix_achat: 10 }, { quantity: 3, prix_achat: 5 }, { quantity: 0, prix_achat: 99 }]);
  assert.deepEqual(result.rows.map(row => row.amount), [20, 15, 0]);
  assert.deepEqual(result.rows.map(row => row.cumulative), [20, 35, 35]);
  assert.equal(result.total, 35);
  assert.equal(result.missing, 0);
  assert.equal(inventoryCountAmounts([{ quantity: 1, prix_achat: 1.005 }, { quantity: 1, prix_achat: 1.005 }]).total, 2.02);
});

test('zero is a known price; unknown prices flag subsequent running amounts as partial', () => {
  const result = inventoryCountAmounts([{ quantity: 5, prix_achat: 0 }, { quantity: 3, prix_achat: null }, { quantity: 2, prix_achat: 7.5 }]);
  assert.deepEqual(result.rows, [
    { amount: 0, cumulative: 0, partial: false },
    { amount: null, cumulative: 0, partial: true },
    { amount: 15, cumulative: 15, partial: true },
  ]);
  assert.equal(result.total, 15);
  assert.equal(result.missing, 1);
});
