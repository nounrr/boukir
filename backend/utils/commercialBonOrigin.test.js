import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { commercialBonOriginFilter } from './commercialBonOrigin.js';

test('commercial and ordinary tabs partition creators without losing orphaned or deleted employee documents', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE employees (id INTEGER PRIMARY KEY,role TEXT,deleted_at TEXT);
      CREATE TABLE documents (id INTEGER PRIMARY KEY,created_by INTEGER,non_paye INTEGER);
      INSERT INTO employees VALUES (1,'PDG',NULL),(2,'Commercial',NULL),(3,'Commercial','2026-12-01'),(4,'Manager',NULL);
      INSERT INTO documents VALUES (10,1,0),(11,2,0),(12,2,1),(13,3,0),(14,4,0),(15,NULL,0),(16,999,0);`);
    for (const type of ['Comptant', 'Charge', 'Avoir', 'AvoirComptant', 'AvoirCharge']) {
      const commercial = commercialBonOriginFilter(type, 'commercial'), standard = commercialBonOriginFilter(type, 'standard');
      const ids = where => db.prepare(`SELECT b.id FROM documents b WHERE ${where} ORDER BY b.id`).all().map(row => row.id);
      assert.deepEqual(ids(commercial), [11, 12, 13]);
      assert.deepEqual(ids(standard), [10, 14, 15, 16]);
      assert.deepEqual(ids(`(${commercial}) AND b.non_paye=1`), [12]);
      assert.deepEqual(ids(`(${commercial}) AND b.created_by=2`), [11, 12]);
      assert.equal(db.prepare(`SELECT COUNT(*) total FROM documents b WHERE ${commercial}`).get().total, 3);
      assert.equal(db.prepare(`SELECT b.id FROM documents b WHERE ${commercial} ORDER BY b.id LIMIT 1 OFFSET 1`).get().id, 12);
    }
  } finally { db.close(); }
});
test('origin filter remains optional for history consumers and rejects unsupported or injected filters', () => {
  assert.equal(commercialBonOriginFilter('Comptant', undefined), '');
  for (const [type, value] of [['Commande', 'commercial'], ['Sortie', 'commercial'], ['Comptant', "commercial' OR 1=1"], ['Comptant', ['commercial', 'standard']]]) assert.throws(() => commercialBonOriginFilter(type, value), { status: 400 });
});
