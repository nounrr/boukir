import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateDuplicateSaleItems } from './duplicateSaleStock.js';

test('a new sale allocates available FIFO lots, keeps variants separate and shares capacity between repeated lines', async () => {
  const source = [
    { product_id: 1, variant_id: 7, unit_id: 4, product_snapshot_id: 99, quantite: 4, prix_unitaire: 11, remise_montant: 1, total: 40 },
    { product_id: 1, variant_id: 7, quantite: 2, prix_unitaire: 11, total: 22 },
    { product_id: 1, variant_id: 8, quantite: 1, prix_unitaire: 15, total: 15 },
  ];
  const before = structuredClone(source);
  const db = { async query(sql, params) {
    assert.match(sql, /FOR UPDATE/);
    assert.doesNotMatch(sql, /ps.en_validation=1/);
    assert.match(sql, /cancelled_purchase.statut = 'Annulé'/);
    assert.deepEqual(params, [[1]]);
    return [[{ id: 10, product_id: 1, variant_id: 7, quantite: 2 },
      { id: 11, product_id: 1, variant_id: 7, quantite: 3 },
      { id: 12, product_id: 1, variant_id: 8, quantite: 10 }]];
  }};
  const result = await allocateDuplicateSaleItems(db, source);
  assert.deepEqual(result.map(item => [item.variant_id, item.product_snapshot_id, item.quantite]),
    [[7, 10, 2], [7, 11, 2], [7, 11, 1], [7, null, 1], [8, 12, 1]]);
  assert.equal(result.reduce((sum, item) => sum + item.total, 0), 77);
  assert.equal(result[0].unit_id, 4);
  assert.equal(result[0].remise_montant, 1);
  assert.equal(result[3].is_indisponible, 1);
  assert.deepEqual(source, before);
});

test('products without available snapshots use catalogue stock and never reuse an exhausted source lot', async () => {
  const source = { product_id: 5, quantite: 2.5, total: 10, product_snapshot_id: 99 };
  const [item] = await allocateDuplicateSaleItems({ query: async () => [[]] }, [source]);
  assert.equal(item.product_snapshot_id, null);
  assert.equal(item.quantite, 2.5);
  assert.equal(item.total, 10);
  assert.equal(source.product_snapshot_id, 99);
});
