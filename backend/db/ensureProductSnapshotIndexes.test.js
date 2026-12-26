import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureProductSnapshotIndexes } from './ensureProductSnapshotIndexes.js';

const fakeDb = ({ table = true, index = false, createError } = {}) => {
  const created = [];
  return {
    created,
    async query(sql) {
      if (sql.startsWith('SHOW TABLES')) return [table ? [{}] : []];
      if (sql.startsWith('SHOW INDEX')) return [index ? [{}] : []];
      created.push(sql);
      if (createError) throw Object.assign(new Error(createError), { code: createError });
      return [{}];
    },
  };
};

test('adds the variant index only when it is missing', async () => {
  const missing = fakeDb();
  await ensureProductSnapshotIndexes(missing);
  assert.equal(missing.created.length, 1);
  assert.match(missing.created[0], /product_snapshot \(variant_id\)/);
  for (const db of [fakeDb({ index: true }), fakeDb({ table: false })]) {
    await ensureProductSnapshotIndexes(db);
    assert.equal(db.created.length, 0);
  }
});

test('accepts an index made meanwhile and reports any other error', async () => {
  await ensureProductSnapshotIndexes(fakeDb({ createError: 'ER_DUP_KEYNAME' }));
  await assert.rejects(ensureProductSnapshotIndexes(fakeDb({ createError: 'ER_LOCK_DEADLOCK' })));
});
