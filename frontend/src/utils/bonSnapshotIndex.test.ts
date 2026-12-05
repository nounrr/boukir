import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeBonSnapshotProducts, snapshotsForProductVariant } from './bonSnapshotIndex.ts';

test('isolates products and variants, preserves snapshot order and handles replacement results', () => {
  const rows = [
    { id: 1, variant_id: null, snapshot_id: 10 },
    { id: 1, variant_id: 2, snapshot_id: 11 },
    { id: 2, variant_id: null, snapshot_id: 12 },
    { id: 1, variant_id: null, snapshot_id: 13 },
    { id: 1, variant_id: null, snapshot_id: null },
  ];
  const base = snapshotsForProductVariant(rows, '1', undefined);
  assert.deepEqual(base.map(row => row.snapshot_id), [10, 13]);
  assert.strictEqual(snapshotsForProductVariant(rows, 1, null), base);
  assert.deepEqual(snapshotsForProductVariant(rows, 1, '2'), [rows[1]]);
  assert.deepEqual(snapshotsForProductVariant(rows, 3, null), []);
  assert.deepEqual(snapshotsForProductVariant([...rows, { id: 1, snapshot_id: 14 }], 1, null).map(row => row.snapshot_id), [10, 13, 14]);
});

test('selected purchase lots retain prices when the selector clears and another product is searched', () => {
  const selected = [
    { id: 7475, snapshot_id: 10, variant_id: null, prix_achat: 100, cout_revient: 102 },
    { id: 7475, snapshot_id: 11, variant_id: 2, prix_achat: 50, cout_revient: 51 },
  ];
  const cleared = mergeBonSnapshotProducts(selected, []);
  const nextSearch = mergeBonSnapshotProducts(cleared, [{ id: 999, snapshot_id: 12 }]);
  assert.deepEqual(snapshotsForProductVariant(nextSearch, 7475, null), [selected[0]]);
  assert.deepEqual(snapshotsForProductVariant(nextSearch, 7475, 2), [selected[1]]);
});

test('fresh search rows replace selected lots without duplicates or stale prices', () => {
  const old = { id: 7475, snapshot_id: 10, prix_achat: 100, snapshot_quantite: 5 };
  const fresh = { ...old, prix_achat: 110, snapshot_quantite: 3 };
  const merged = mergeBonSnapshotProducts([old], [fresh, { id: 7475, snapshot_id: 11 }]);
  assert.equal(merged.length, 2);
  assert.strictEqual(snapshotsForProductVariant(merged, 7475, null)[0], fresh);
});
