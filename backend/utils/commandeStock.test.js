import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCommandeStockDeltaMaps } from './commandeStock.js';

const connection = {
  query: async () => [[{ id: 10, product_id: 1, conversion_factor: 12 }]],
};

test('adds and reverses Commande stock in base units', async () => {
  const items = [{ product_id: 1, unit_id: 10, quantite: 2 }];
  assert.equal((await buildCommandeStockDeltaMaps(connection, items, 1)).productDeltas.get(1), 24);
  assert.equal((await buildCommandeStockDeltaMaps(connection, items, -1)).productDeltas.get(1), -24);
});

test('updates variant stock using the selected unit factor', async () => {
  const deltas = await buildCommandeStockDeltaMaps(connection, [
    { product_id: 1, variant_id: 3, unit_id: 10, quantite: 2 },
  ]);
  assert.equal(deltas.variantDeltas.get(3), 24);
});

test('an older purchase absorbed by a count no longer changes counted products or variants', async () => {
  const db = { async query(sql, params) {
    if (sql.includes('inventory_count_stock_baselines')) {
      assert.deepEqual(params, [6025, [1, 2]]);
      return [[{ product_id: 1, variant_id: null }, { product_id: 2, variant_id: 3 }]];
    }
    return [[]];
  } };
  const result = await buildCommandeStockDeltaMaps(db, [
    { product_id: 1, quantite: 50 }, { product_id: 2, variant_id: 3, quantite: 12 },
    { product_id: 2, variant_id: 4, quantite: 7 },
  ], -1, { bonId: 6025 });
  assert.equal(result.productDeltas.size, 0);
  assert.deepEqual([...result.variantDeltas], [[4, -7]], 'an entity without a count still moves');
});

test('a purchase created after the count still changes stock in its selected unit', async () => {
  const db = { async query(sql) {
    return sql.includes('inventory_count_stock_baselines') ? [[]] : [[{ id: 10, product_id: 1, conversion_factor: 12 }]];
  } };
  const result = await buildCommandeStockDeltaMaps(db, [{ product_id: 1, unit_id: 10, quantite: 2 }], -1, { bonId: 6030 });
  assert.equal(result.productDeltas.get(1), -24);
});
