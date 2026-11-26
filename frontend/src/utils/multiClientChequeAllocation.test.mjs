import test from 'node:test';
import assert from 'node:assert/strict';
import { distributeCheque } from './multiClientChequeAllocation.ts';

test('splits a partial cheque by client balances without losing cents', () => {
  assert.deepEqual(distributeCheque(10001, [10000, 20000, 30000]), [1667, 3334, 5000]);
});

test('never allocates more than the selected clients owe', () => {
  assert.deepEqual(distributeCheque(50000, [10000, 20000]), [10000, 20000]);
});

test('shares a cheque between 100 clients and assigns the last cent exactly once', () => {
  const parts = distributeCheque(10001, Array(100).fill(10000));
  assert.equal(parts.length, 100);
  assert.equal(parts.reduce((sum, part) => sum + part, 0), 10001);
  assert.equal(parts.filter(part => part === 101).length, 1);
  assert.equal(parts.filter(part => part === 100).length, 99);
});
