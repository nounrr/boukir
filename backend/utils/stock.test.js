import test from 'node:test';
import assert from 'node:assert/strict';
import { attachLatestStockLots, bonMovesStock, decrementSnapshotQuantities, toBaseStockItems } from './stock.js';

test('a bon moves stock unless it is cancelled or became an avoir', () => {
  for (const statut of ['Brouillon', 'En attente', 'Validé', 'Livré']) assert.equal(bonMovesStock(statut), true, statut);
  for (const statut of ['Annulé', 'Annule', 'annulé', 'Avoir']) assert.equal(bonMovesStock(statut), false, statut);
});

test('lots move by the exact quantity, never floored at zero, negative lines included', async () => {
  const statements = [];
  const connection = { async query(sql, params) { statements.push({ sql, params }); return [[]]; } };
  await decrementSnapshotQuantities(connection, [
    { product_snapshot_id: 4, quantite: 2 }, { product_snapshot_id: 4, quantite: 3 }, { product_snapshot_id: 9, quantite: -4 },
    { product_snapshot_id: null, quantite: 7 }, { product_snapshot_id: 5, quantite: 0 },
  ]);
  const update = statements.find(({ sql }) => sql.includes('UPDATE product_snapshot'));
  assert.doesNotMatch(update.sql, /GREATEST/);
  assert.deepEqual(update.params, [4, 5, 9, -4, [4, 9]]);
});

test('lines without a lot are booked on the latest active lot of the same product and variant', async () => {
  const connection = { async query(sql, params) {
    assert.match(sql, /NOT EXISTS/, 'lots of cancelled purchases are skipped');
    assert.deepEqual(params, [[1, 2]]);
    return [[{ id: 30, product_id: 1, variant_id: null }, { id: 20, product_id: 1, variant_id: null }, { id: 31, product_id: 2, variant_id: 8 }]];
  } };
  const items = [
    { product_id: 1, quantite: 5 }, { product_id: 1, quantite: 2, product_snapshot_id: 20 },
    { product_id: 2, variant_id: 8, quantite: 1 }, { product_id: 2, variant_id: 9, quantite: 1 }, { product_id: 1, quantite: 0 },
  ];
  assert.deepEqual((await attachLatestStockLots(connection, items)).map(item => item.product_snapshot_id ?? null), [30, 20, 31, null, null]);
});

test('bon lines typed in another unit move stock by quantity × that unit factor', async () => {
  const queries = [];
  const connection = { async query(sql, params) {
    queries.push(params);
    return [[{ id: 412, product_id: 7622, conversion_factor: '0.020000000000' },
      { id: 94, product_id: 4455, conversion_factor: 0.025 },
      { id: 500, product_id: 1, conversion_factor: 50 },
      { id: 265, product_id: 1234, conversion_factor: 50, is_default: 1 },
      { id: 600, product_id: 7622, conversion_factor: 1 }]];
  } };
  const items = [
    { product_id: 7622, unit_id: 412, quantite: 3, product_snapshot_id: 27056 },
    { product_id: 4455, unit_id: 94, quantite: 10 },
    { product_id: 4455, unit_id: null, quantite: 10 },
    { product_id: 2, unit_id: 500, quantite: 4 },
    { product_id: 9, unit_id: 999, quantite: 2 },
    // The base unit itself (marked default) and a unit of factor 1 take exactly the typed quantity.
    { product_id: 1234, unit_id: 265, quantite: 2 },
    { product_id: 7622, unit_id: 600, quantite: 1 },
  ];
  const result = await toBaseStockItems(connection, items);
  assert.deepEqual(queries, [[[412, 94, 500, 999, 265, 600]]]);
  assert.deepEqual(result.map(item => item.quantite), [0.06, 0.25, 10, 4, 2, 2, 1]);
  assert.equal(result[0].product_snapshot_id, 27056);
  assert.equal(items[0].quantite, 3, 'the bon lines themselves keep the typed quantity');

  const noUnits = { async query() { throw new Error('no query without units'); } };
  assert.deepEqual(await toBaseStockItems(noUnits, [{ product_id: 1, quantite: 2 }]), [{ product_id: 1, quantite: 2 }]);
});
