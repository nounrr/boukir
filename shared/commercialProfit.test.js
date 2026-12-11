import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateCommercialProfit as calculate, commercialBasePrice, roundCommercialMoney } from './commercialProfit.js';

test('confirmed 20% commission and minimum sale price, with quantities and negative alerts', () => {
  assert.equal(calculate({ basePrice: 100, quantity: 1, netTotal: 120 }).profit, 4);
  const loss = calculate({ basePrice: 100, quantity: 3, netTotal: 270 });
  assert.equal(loss.profit, -6); assert.equal(loss.minimum_price, 100); assert.equal(loss.below_minimum, true);
  assert.equal(calculate({ basePrice: 100, quantity: 2, netTotal: 200 }).below_minimum, false);
  assert.equal(commercialBasePrice(100), 108);
});
test('chosen units, fractional stock and net sale prices including discounts', () => {
  const unit = calculate({ basePrice: 108, unitFactor: 0.02, quantity: 3, netTotal: 7.5 });
  assert.equal(unit.profit, 0.2); assert.equal(unit.minimum_price, 2.16); assert.equal(unit.sale_unit_price, 2.5);
  assert.equal(calculate({ basePrice: 100, quantity: 1, netTotal: 95 }).profit, -1);
  assert.equal(calculate({ basePrice: 1, unitFactor: 1 / 30, quantity: 1, netTotal: 0.04 }).minimum_price, 0.033334, 'minimum is never rounded down below the actual floor');
});
test('returns reverse the share without becoming below-floor sale alerts', () => {
  const returned = calculate({ basePrice: 100, quantity: 2, netTotal: 240, direction: -1 });
  assert.equal(returned.profit, -8); assert.equal(returned.below_minimum, false);
  const negative = calculate({ basePrice: 100, quantity: -2, netTotal: -240 });
  assert.equal(negative.profit, -8); assert.equal(negative.below_minimum, false);
});
test('missing reference prices never create invented commissions; cents round symmetrically', () => {
  assert.equal(calculate({ basePrice: null, quantity: 1, netTotal: 120 }).profit, null);
  assert.equal(commercialBasePrice(0), null);
  assert.equal(roundCommercialMoney(0.005), 0.01); assert.equal(roundCommercialMoney(-0.005), -0.01);
});
