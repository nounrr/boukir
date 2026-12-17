import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { buildCountStockPlan, applyLatestInventoryCount } from './applyInventoryCount.js';
import { stockSnapshotEligibilitySql } from './stockSnapshotEligibility.js';

test('count totals replace stock, including zero, uncounted products and separate variants', () => {
  const plan = buildCountStockPlan([{ id: 1, quantite: 900, cout_revient: 7 }, { id: 2, quantite: 4, cout_revient: 0 }],
    [{ id: 3, product_id: 1, stock_quantity: 600, cout_revient: 9 }],
    [{ product_id: 1, variant_id: null, quantity: '2.125' }, { product_id: 1, variant_id: null, quantity: '3' },
      { product_id: 1, variant_id: 3, quantity: 0 }],
    [{ product_id: 1, variant_id: null, average_cost: '10.123456' }], []);
  assert.deepEqual(plan.map(row => [row.product_id, row.variant_id, row.quantity, row.cout_revient, row.counted]),
    [[1, null, 5.125, 10.123456, true], [2, null, 0, 0, false], [1, 3, 0, 9, true]]);
  assert.throws(() => buildCountStockPlan([], [], [{ product_id: 99, quantity: 2 }], [], []), /disparu/);
});

test('actual cost view preserves the baseline then combines only new purchases in base units', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE inventory_count_stock_baselines (snapshot_id INTEGER, product_id INTEGER, variant_id INTEGER, quantity REAL, average_cost REAL);
      CREATE TABLE product_snapshot (id INTEGER PRIMARY KEY, product_id INTEGER, variant_id INTEGER, bon_commande_id INTEGER, cout_revient REAL, quantite REAL);
      CREATE TABLE commande_items (product_snapshot_id INTEGER, product_id INTEGER, quantite REAL, unit_id INTEGER);
      CREATE TABLE product_units (id INTEGER, product_id INTEGER, conversion_factor REAL);
      CREATE TABLE bons_commande (id INTEGER PRIMARY KEY, statut TEXT);
      INSERT INTO bons_commande VALUES (1,'Validé'),(2,'Validé'),(3,'Annulé');
      INSERT INTO product_snapshot VALUES (1,1,NULL,1,5,500),(2,1,3,1,15,80);
      INSERT INTO commande_items VALUES (1,1,500,NULL),(2,1,80,NULL);`);
    const migration = fs.readFileSync(new URL('../migrations/2026-12-06-inventory-count-stock-baseline.sql', import.meta.url), 'utf8');
    const view = migration.slice(migration.indexOf('CREATE OR REPLACE VIEW')).replace('CREATE OR REPLACE VIEW', 'CREATE VIEW').replaceAll('<=>', 'IS');
    db.exec(view);
    const average = variant => db.prepare(`SELECT SUM(ci.cout_revient * ci.quantite) / SUM(ci.quantite) AS cost
      FROM product_snapshot ps JOIN inventory_cost_quantities ci ON ci.product_snapshot_id=ps.id
      WHERE ps.product_id=1 AND ps.variant_id IS ? AND ci.quantite<>0`).get(variant).cost;
    assert.equal(average(null), 5);
    db.exec(`INSERT INTO product_snapshot VALUES (3,1,NULL,NULL,10.12,10),(4,1,3,NULL,15,0);
      INSERT INTO inventory_count_stock_baselines VALUES (3,1,NULL,10,10.123456),(4,1,3,0,15);
      UPDATE product_snapshot SET quantite=0 WHERE id<3;`);
    assert.equal(average(null), 10.123456);
    assert.equal(average(3), null);
    db.exec(`INSERT INTO product_units VALUES (9,1,5);
      INSERT INTO product_snapshot VALUES (5,1,NULL,2,20,10),(6,1,NULL,3,999,50),(7,1,3,2,30,2);
      INSERT INTO commande_items VALUES (5,1,2,9),(6,1,50,NULL),(7,1,2,NULL);`);
    assert.equal(average(null), (10 * 10.123456 + 10 * 20) / 20);
    assert.equal(average(3), 30);
    db.exec('UPDATE product_snapshot SET quantite=1 WHERE id=3');
    assert.equal(average(null), (10 * 10.123456 + 10 * 20) / 20, 'sales do not change immutable initial weights');
    db.exec('UPDATE product_snapshot SET quantite=999 WHERE id=1');
    const usable = db.prepare(`SELECT ps.id FROM product_snapshot ps WHERE ${stockSnapshotEligibilitySql('ps')} ORDER BY ps.id`).all();
    assert.deepEqual(usable.map(row => row.id), [3,4,5,7], 'retired and cancelled lots cannot restore stock');
    db.exec(`INSERT INTO product_snapshot VALUES (8,1,NULL,NULL,12,4);
      INSERT INTO inventory_count_stock_baselines VALUES (8,1,NULL,4,12);`);
    assert.equal(average(null), 12, 'a later count retires both the old baseline and intervening purchases');
  } finally { db.close(); }
});

test('empty or already applied counts roll back without a stock update', async () => {
  for (const alreadyApplied of [true, false]) {
    const statements = [];
    const connection = {
      async beginTransaction() {}, async rollback() { statements.push('ROLLBACK'); }, release() {},
      async query(sql) {
        statements.push(sql);
        if (sql.includes('FROM inventory_count_sessions')) return [[{ id: 4 }]];
        if (sql.includes('FROM inventory_count_stock_runs')) return [alreadyApplied ? [{ id: 1 }] : []];
        if (sql.includes('FROM inventory_count_entries')) return [[]];
        throw new Error('Unexpected query');
      },
    };
    await assert.rejects(applyLatestInventoryCount({ getConnection: async () => connection }), alreadyApplied ? /déjà/ : /vide/);
    assert.equal(statements.at(-1), 'ROLLBACK');
    assert.ok(statements.every(sql => !sql.startsWith('UPDATE')));
  }
});
