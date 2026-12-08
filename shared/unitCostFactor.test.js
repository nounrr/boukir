import test from 'node:test';
import assert from 'node:assert/strict';
import { unitCostFactor } from './unitCostFactor.js';

test('a unit costs its conversion factor times the base cost, whatever its price mode', () => {
  assert.equal(unitCostFactor({ conversion_factor: '100.0000', facteur_isNormal: 1 }), 100);
  assert.equal(unitCostFactor({ conversion_factor: '0.0100', facteur_isNormal: 1 }), 0.01);
  assert.equal(unitCostFactor({ conversion_factor: 50, facteur_isNormal: 0 }), 50);
  for (const unit of [null, undefined, { is_default: 1, conversion_factor: 100 }, { is_default: true, conversion_factor: 5 },
    { conversion_factor: 0 }, { conversion_factor: -3 }, { conversion_factor: 'x' }]) assert.equal(unitCostFactor(unit), 1);
});
