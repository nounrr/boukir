import assert from 'node:assert/strict';
import test from 'node:test';
import 'dotenv/config';
import mysql from 'mysql2/promise';
import { enrichCountItems } from './inventoryCountValuation.js';

test('read-only counting never queries or returns purchase prices', async () => {
  const items = [{ entity_key: 'p:1', product_id: 1, variant_id: null, quantity: 5 }];
  const result = await enrichCountItems({ query: async (sql) => {
    assert.doesNotMatch(sql, /prix_achat|product_snapshot|commande_items/);
    return [[{ entity_key: 'p:1', image_url: '/uploads/test.png', base_unit: 'u' }]];
  } }, 7, items, false);
  assert.equal(result[0].image_url, '/uploads/test.png');
  assert.equal('prix_achat' in result[0], false);
});

test('MySQL: latest exact-variant snapshot, zero, purchase fallback and base-unit conversion', {
  skip: process.env.RUN_COUNT_PRICE_DB_TESTS !== '1',
}, async () => {
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'), 'local DB only');
  const db = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3307),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD });
  const schema = `test_count_valuation_${Date.now()}`;
  try {
    await db.query(`CREATE DATABASE \`${schema}\``); await db.query(`USE \`${schema}\``);
    for (const sql of [
      'CREATE TABLE products (id INT PRIMARY KEY, prix_achat DECIMAL(18,6), image_url VARCHAR(200), base_unit VARCHAR(50))',
      'CREATE TABLE product_variants (id INT PRIMARY KEY, product_id INT, image_url VARCHAR(200))',
      'CREATE TABLE product_snapshot (id INT PRIMARY KEY, product_id INT, variant_id INT NULL, prix_achat DECIMAL(18,6), created_at DATETIME)',
      'CREATE TABLE bons_commande (id INT PRIMARY KEY, date_creation DATETIME)',
      'CREATE TABLE commande_items (id INT PRIMARY KEY, product_id INT, variant_id INT NULL, bon_commande_id INT, prix_unitaire DECIMAL(18,6), unit_id INT NULL)',
      'CREATE TABLE product_units (id INT PRIMARY KEY, product_id INT, conversion_factor DECIMAL(10,4))',
      'CREATE TABLE inventory_count_entries (session_id INT, entity_key VARCHAR(64), product_id INT, variant_id INT NULL)',
      "INSERT INTO products VALUES (1,99,'/parent.jpg','paket'),(2,7,'/two.jpg','u'),(3,8,NULL,'u')",
      "INSERT INTO product_variants VALUES (10,1,'/variant.jpg'),(11,1,NULL)",
      "INSERT INTO inventory_count_entries VALUES (5,'p:1',1,NULL),(5,'p:1:v:10',1,10),(5,'p:1:v:11',1,11),(5,'p:2',2,NULL),(5,'p:3',3,NULL)",
      "INSERT INTO product_snapshot VALUES (1,1,NULL,30,'2026-01-01'),(2,1,NULL,29,'2026-02-01'),(3,1,NULL,28,'2026-02-01'),(4,1,10,0,'2026-03-01')",
      "INSERT INTO bons_commande VALUES (1,'2026-01-01'),(2,'2026-02-01')",
      'INSERT INTO commande_items VALUES (1,1,11,1,20,NULL),(2,1,11,2,0.25,6),(3,2,NULL,1,4,NULL),(4,1,10,2,50,NULL)',
      'INSERT INTO product_units VALUES (6,1,0.01)',
    ]) await db.query(sql);
    const items = [
      { entity_key: 'p:1', product_id: 1, variant_id: null },
      { entity_key: 'p:1:v:10', product_id: 1, variant_id: 10 },
      { entity_key: 'p:1:v:11', product_id: 1, variant_id: 11 },
      { entity_key: 'p:2', product_id: 2, variant_id: null },
      { entity_key: 'p:3', product_id: 3, variant_id: null },
    ];
    const result = await enrichCountItems(db, 5, items, true);
    assert.deepEqual(result.map(row => row.prix_achat), [28, 0, 25, 4, 8]);
    assert.deepEqual(result.map(row => row.prix_achat_source), ['snapshot', 'snapshot', 'commande', 'commande', 'product']);
    assert.equal(result[1].image_url, '/variant.jpg');
    assert.equal(result[2].image_url, '/parent.jpg');
  } finally {
    // Only this test's newly created, uniquely named schema is removed.
    await db.query(`DROP DATABASE IF EXISTS \`${schema}\``); await db.end();
  }
});
