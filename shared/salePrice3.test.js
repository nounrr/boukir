import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateSalePrice3 } from './salePrice3.js';

test('PV3 follows PV2 minus three percent, including decimal and fractional cent prices', () => {
  assert.equal(calculateSalePrice3(100), 97);
  assert.equal(calculateSalePrice3('12,50'), 12.125);
  assert.equal(calculateSalePrice3(0.005), 0.00485);
  assert.equal(calculateSalePrice3(0.000013), 0.000013);
  assert.equal(calculateSalePrice3(129), 125.13);
});

test('empty or invalid PV2 does not produce a non-finite display value', () => {
  for (const value of [null, undefined, '', 'invalid', Infinity]) {
    assert.equal(calculateSalePrice3(value), 0);
  }
});
