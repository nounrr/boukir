import test from 'node:test';
import assert from 'node:assert/strict';
import { attachLatestStockLots, bonMovesStock, decrementSnapshotQuantities } from './stock.js';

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
