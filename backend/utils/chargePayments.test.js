import test from 'node:test';
import assert from 'node:assert/strict';
import { chargeFlag, chargePaymentState } from './chargePayments.js';

test('unpaid charges support partial payments and exact settlement in cents', () => {
  assert.deepEqual(chargePaymentState(100, 0), { montant_paye: 0, reste: 100, non_paye: 1 });
  assert.deepEqual(chargePaymentState(100, 30), { montant_paye: 30, reste: 70, non_paye: 1 });
  assert.deepEqual(chargePaymentState('100.10', 100.1), { montant_paye: 100.1, reste: 0, non_paye: 0 });
  assert.deepEqual(chargePaymentState(0.3, 0.1 + 0.2), { montant_paye: 0.3, reste: 0, non_paye: 0 });
});

test('overpayments and edits below payments already recorded are rejected', () => {
  for (const [total, paid] of [[100, 101], [100, -1], [NaN, 10], [100, Infinity]]) {
    assert.throws(() => chargePaymentState(total, paid), { statusCode: 400 });
  }
  assert.equal(chargeFlag('0'), false);
  assert.equal(chargeFlag('1'), true);
});
