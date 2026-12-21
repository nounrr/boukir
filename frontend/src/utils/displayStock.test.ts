import test from 'node:test';
import assert from 'node:assert/strict';
import { getSnapshotAwareQuantite as stock } from './displayStock.ts';

test('signed net wins over a positive lot, even at zero', () => {
  assert.equal(stock({ snapshot_quantite_total: '-2.125', quantite: 30 }), -2.125);
  assert.equal(stock({ snapshot_quantite_total: 0, stock_quantity: 30 }), 0);
});

test('product net includes archived movements and variants keep their own scope', () => {
  const variant = { snapshot_quantite_total: 2, stock_quantity: 4 };
  const parent = { is_obligatoire_variant: true, variants: [variant] };
  assert.equal(stock({ ...parent, snapshot_quantite_total: -8 }), -8);
  assert.equal(stock(parent), 2);
  assert.equal(stock(variant), 2);
  assert.equal(stock({ quantite: 5, snapshot_quantite_total: null }), 5);
});
