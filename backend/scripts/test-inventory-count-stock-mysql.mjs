// Isolated MySQL integration test. No application data is read or written.
import 'dotenv/config';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import pool from '../db/pool.js';
import { applyLatestInventoryCount } from '../utils/applyInventoryCount.js';

const connection = await pool.getConnection();
const fixture = process.env.COUNT_STOCK_FIXTURE || `count_stock_test_${Date.now()}`;
assert.match(fixture, /^count_stock_test_\d+$/);
let created = false;
try {
  await connection.query(`CREATE DATABASE ${fixture}`); created = true;
  await connection.query(`USE ${fixture}`);
  const priceColumns = 'prix_achat DECIMAL(18,6), prix_vente DECIMAL(18,6), prix_vente_2 DECIMAL(18,6), cout_revient DECIMAL(18,6), cout_revient_pourcentage DECIMAL(5,2), prix_gros DECIMAL(18,6), prix_gros_pourcentage DECIMAL(5,2), prix_vente_pourcentage DECIMAL(5,2)';
  for (const sql of [
    `CREATE TABLE products (id INT PRIMARY KEY, quantite DECIMAL(18,3), ${priceColumns})`,
    `CREATE TABLE product_variants (id INT PRIMARY KEY, product_id INT, stock_quantity DECIMAL(18,3), ${priceColumns})`,
    `CREATE TABLE product_snapshot (id INT AUTO_INCREMENT PRIMARY KEY, product_id INT, variant_id INT NULL, quantite DECIMAL(18,3), bon_commande_id INT NULL, en_validation INT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, ${priceColumns})`,
    'CREATE TABLE bons_commande (id INT PRIMARY KEY, statut VARCHAR(30))',
    'CREATE TABLE commande_items (product_snapshot_id INT, product_id INT, quantite DECIMAL(18,3), unit_id INT NULL)',
    'CREATE TABLE product_units (id INT PRIMARY KEY, product_id INT, conversion_factor DECIMAL(18,6))',
    'CREATE TABLE inventory_count_sessions (id INT PRIMARY KEY, title VARCHAR(100), is_closed INT, closed_at TIMESTAMP NULL)',
    'CREATE TABLE inventory_count_entries (id INT PRIMARY KEY, session_id INT, product_id INT, variant_id INT NULL, quantity DECIMAL(18,3))',
  ]) await connection.query(sql);
  const migration = await fs.readFile(new URL('../migrations/2026-12-06-inventory-count-stock-baseline.sql', import.meta.url), 'utf8');
  for (const sql of migration.replace(/^--.*$/gm, '').split(';').map(x => x.trim()).filter(Boolean)) await connection.query(sql);
  await connection.query('INSERT INTO products (id,quantite,prix_achat,cout_revient) VALUES (1,999,90,80),(2,40,0,0)');
  await connection.query('INSERT INTO product_variants (id,product_id,stock_quantity,cout_revient) VALUES (3,1,77,50)');
  await connection.query("INSERT INTO bons_commande VALUES (1,'Validé'),(2,'Validé')");
  await connection.query('INSERT INTO product_snapshot (product_id,variant_id,quantite,bon_commande_id,cout_revient,prix_achat) VALUES (1,NULL,50,1,100,90),(1,NULL,10,2,200,190)');
  await connection.query('INSERT INTO commande_items VALUES (1,1,100,NULL),(2,1,20,NULL)');
  await connection.query("INSERT INTO inventory_count_sessions VALUES (7,'Fixture',0,NULL)");
  await connection.query('INSERT INTO inventory_count_entries VALUES (1,7,1,NULL,10),(2,7,1,NULL,5),(3,7,1,3,0)');
  const db = { getConnection: async () => ({ query: connection.query.bind(connection), beginTransaction: connection.beginTransaction.bind(connection), rollback: connection.rollback.bind(connection), commit: connection.commit.bind(connection), release() {} }) };
  const preview = await applyLatestInventoryCount(db);
  assert.equal(preview.total_quantity, 15); assert.equal(preview.uncounted_zero, 1);
  await assert.rejects(applyLatestInventoryCount(db, { apply: true, backup: async () => { throw new Error('disk failure'); } }), /disk failure/);
  assert.equal(Number((await connection.query('SELECT quantite FROM products WHERE id=1'))[0][0].quantite), 999);
  let saved;
  const result = await applyLatestInventoryCount(db, { apply: true, backup: async data => { saved = data; } });
  assert.equal(result.applied, true); assert.equal(saved.snapshots.length, 2);
  assert.deepEqual((await connection.query('SELECT quantite FROM products ORDER BY id'))[0].map(row => Number(row.quantite)), [15,0]);
  assert.equal(Number((await connection.query('SELECT stock_quantity FROM product_variants'))[0][0].stock_quantity), 0);
  assert.equal(Number((await connection.query('SELECT SUM(quantite) q FROM product_snapshot WHERE id<=2'))[0][0].q), 0);
  assert.equal(Number((await connection.query('SELECT is_closed FROM inventory_count_sessions'))[0][0].is_closed), 1);
  const average = async () => Number((await connection.query('SELECT SUM(ci.cout_revient*ci.quantite)/SUM(ci.quantite) AS cost FROM inventory_cost_quantities ci JOIN product_snapshot ps ON ps.id=ci.product_snapshot_id WHERE ps.product_id=1 AND ps.variant_id IS NULL'))[0][0].cost);
  assert.ok(Math.abs(await average() - 116.666667) < 0.000001);
  await connection.query('INSERT INTO product_units VALUES (9,1,5)');
  const [purchase] = await connection.query('INSERT INTO product_snapshot (product_id,quantite,bon_commande_id,cout_revient) VALUES (1,5,2,200)');
  await connection.query('INSERT INTO commande_items VALUES (?,1,1,9)', [purchase.insertId]);
  assert.ok(Math.abs(await average() - 137.5) < 0.000001);
  await assert.rejects(applyLatestInventoryCount(db), /déjà/);
  console.log(JSON.stringify({ ok: true, checks: ['preview', 'backup failure rollback', 'stock replacement', 'zero uncounted and variant', 'retired quantities', 'closure', 'saved average', 'new purchase conversion', 'duplicate rejection'] }));
} finally {
  if (created) await connection.query(`DROP DATABASE ${fixture}`);
  connection.release(); await pool.end();
}
