import test from 'node:test';
import assert from 'node:assert/strict';
import { attachLatestStockLots, bonMovesStock, decrementSnapshotQuantities, toBaseStockItems, toCurrentStockItems, reconcileBonStockSnapshots } from './stock.js';

test('metadata edits retain historical lots, NULL allocations and repeated product lines', async () => {
  const db = { query() { throw new Error('unchanged allocations need no lookup'); } };
  const previous = [null, 15].map(product_snapshot_id => ({ product_id: 6674, variant_id: 362, quantite: 45, product_snapshot_id }));
  const incoming = previous.map(x => ({ ...x, prix_unitaire: 12, product_snapshot_id: 27914 }));
  const actual = await attachLatestStockLots(db, incoming, previous);
  assert.deepEqual(actual.map(x => x.product_snapshot_id), [null, 15]);
});

test('obsolete and missing lots resolve to their own product/variant count, units included', async () => {
  const db = { async query(sql) { return [sql.includes('FROM product_units')
    ? [{ id: 172, product_id: 2209, conversion_factor: 0.01, is_default: 0 }]
    : [{ product_id: 2209, variant_id: 212, snapshot_id: 100 }, { product_id: 6674, variant_id: 362, snapshot_id: 200 }]]; } };
  const result = await toCurrentStockItems(db, [
    { product_id: 2209, variant_id: 212, quantite: 20, unit_id: 172, product_snapshot_id: 10 },
    { product_id: 6674, variant_id: 362, quantite: 45 },
    { product_id: 6674, variant_id: 363, quantite: 2 },
    { product_id: 6674, variant_id: 362, quantite: 5, product_snapshot_id: 250 },
  ]);
  assert.deepEqual(result.map(x => [x.quantite, x.product_snapshot_id]), [[0.2, 100], [45, 200], [2, undefined], [5, 250]]);
});

test('counted old sales/returns: unchanged saves are neutral, real edits use only the difference', async () => {
  for (const multiplier of [-1, 1]) {
    const writes = [];
    const db = { async query() { return [[{ product_id: 6674, variant_id: 362, snapshot_id: 200 }]]; }, async execute(sql, params) { writes.push(params); } };
    const line = (quantite, product_snapshot_id) => ({ product_id: 6674, variant_id: 362, quantite, product_snapshot_id });
    for (const oldLot of [null, 10, 200]) {
      await reconcileBonStockSnapshots(db, [line(45, oldLot)], [line(20, 200), line(25, 200)], { multiplier });
      assert.deepEqual(writes, [], 'same quantity, including split lines, changes no lot');
    }
    await reconcileBonStockSnapshots(db, [line(45, null)], [line(50, 200)], { multiplier });
    assert.deepEqual(writes.pop(), [multiplier * 5, 200]);
    await reconcileBonStockSnapshots(db, [line(-5, 10)], [line(-7, 200)], { multiplier });
    assert.deepEqual(writes.pop(), [multiplier * -2, 200]);
    await reconcileBonStockSnapshots(db, [line(45, 10)], [], { multiplier, nextMoves: false });
    assert.deepEqual(writes.pop(), [-multiplier * 45, 200]);
  }
});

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
