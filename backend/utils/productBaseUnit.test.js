import { test } from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import { applyBaseUnitConversion } from './productBaseUnit.js';
import { convertStockUnitPrices } from '../../frontend/src/utils/stockUnitPrices.ts';
import { readFile } from 'node:fs/promises';

test('stock display converts all five prices independently', () => {
  const prices = { prix_achat: 29, cout_revient: 29.58, prix_gros: 32, prix_vente: 35, prix_vente_2: 34 };
  assert.deepEqual(convertStockUnitPrices(prices, 7), { prix_achat: 203, cout_revient: 207.06, prix_gros: 224, prix_vente: 245, prix_vente_2: 238, prix_vente_3: 230.86 });
  assert.equal(convertStockUnitPrices(prices, 7, 240).prix_vente_2, 238);
  assert.equal(convertStockUnitPrices(prices, 7, 240).prix_vente, 240);
});

test('base unit conversion preserves valuation, old lots and legacy bon units', { skip: process.env.RUN_BASE_UNIT_DB_TESTS !== '1' }, async () => {
  const dotenv = await import('dotenv');
  dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });
  dotenv.config({ path: new URL('../../.env', import.meta.url), quiet: true });
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'));
  const db = await mysql.createConnection({ host: '127.0.0.1', port: Number(process.env.DB_PORT || 3307), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD ?? 'root' });
  const schema = `test_base_unit_${Date.now()}`;
  const near = (actual, expected, tolerance = 0.00001) => assert.ok(Math.abs(Number(actual) - expected) < tolerance, `${actual} != ${expected}`);
  try {
    await db.query(`CREATE DATABASE ${schema}`);
    await db.query(`USE ${schema}`);
    const prices = 'prix_achat DECIMAL(18,6), cout_revient DECIMAL(18,6), prix_gros DECIMAL(18,6), prix_vente DECIMAL(18,6), prix_vente_2 DECIMAL(10,2) NOT NULL DEFAULT 0';
    await db.query(`CREATE TABLE products (id INT PRIMARY KEY, base_unit VARCHAR(50), quantite INT DEFAULT 0, stock_partage_ecom_qty INT NOT NULL DEFAULT 0, kg DECIMAL(10,2), ${prices}, updated_by INT, updated_at DATETIME, prix_commercial DECIMAL(18,6), prix_commercial_2 DECIMAL(18,6))`);
    await db.query(`CREATE TABLE product_variants (id INT PRIMARY KEY, product_id INT, stock_quantity DECIMAL(10,2), ${prices}, updated_at DATETIME, prix_commercial DECIMAL(18,6), prix_commercial_2 DECIMAL(18,6))`);
    await db.query(`CREATE TABLE product_snapshot (id INT PRIMARY KEY, product_id INT, quantite DECIMAL(12,3) NOT NULL DEFAULT 0, ${prices})`);
    await db.query(`CREATE TABLE product_units (id INT AUTO_INCREMENT PRIMARY KEY, product_id INT, unit_name VARCHAR(50), conversion_factor DECIMAL(10,4) DEFAULT 1, prix_vente DECIMAL(18,6), facteur_isNormal INT DEFAULT 1, is_default INT DEFAULT 0, created_at DATETIME, updated_at DATETIME)`);
    await db.query('CREATE TABLE depot_stock_snapshots (id INT PRIMARY KEY, product_id INT, quantite DECIMAL(12,3) NOT NULL DEFAULT 0)');
    await db.query('CREATE TABLE transfert_stock_items (id INT PRIMARY KEY, product_id INT, unit_id INT, quantite DECIMAL(12,3), quantite_base DECIMAL(12,3) NOT NULL)');
    await db.query('CREATE TABLE commande_items (id INT PRIMARY KEY, product_id INT, unit_id INT, quantite DECIMAL(12,3), prix_unitaire DECIMAL(18,6))');
    const migration = await readFile(new URL('../migrations/2026-11-18-base-unit-precision.sql', import.meta.url), 'utf8');
    for (const statement of migration.replace(/--[^\n]*/g, '').split(';').filter(s => s.trim())) await db.query(statement);
    for (const factor of [3, 7, 350, 0.005]) {
      for (const table of ['products', 'product_variants', 'product_snapshot', 'product_units', 'depot_stock_snapshots', 'transfert_stock_items', 'commande_items']) await db.query(`DELETE FROM ${table}`);
      await db.query("INSERT INTO products VALUES (1,'u',1001,20,0.25,29,29.58,32,35,34.17,NULL,NULL,47.1234,45.6789)");
      await db.query('INSERT INTO product_variants VALUES (2,1,9,30,30.6,33,36,35.13,NULL,55.1234,50.4321)');
      await db.query('INSERT INTO product_snapshot VALUES (3,1,1,29,29.58,32,35,34.17),(4,1,1000,25,25.5,28,30,29.13)');
      await db.query("INSERT INTO product_units (id,product_id,unit_name,conversion_factor) VALUES (5,1,'pack',?),(6,1,'other',2)", [factor]);
      await db.query('INSERT INTO depot_stock_snapshots VALUES (7,1,3)');
      await db.query('INSERT INTO transfert_stock_items VALUES (8,1,NULL,3,3)');
      await db.query('INSERT INTO commande_items VALUES (9,1,NULL,1,29),(10,1,5,1,203)');
      await db.beginTransaction();
      await applyBaseUnitConversion(db, { id: 1, oldBaseUnit: 'u', baseUnit: 'pack', sourceUnitId: 5, sourceFactor: factor });
      await db.commit();
      const [[product]] = await db.query('SELECT * FROM products');
      near(product.quantite, 1001 / factor); near(product.stock_partage_ecom_qty, 20 / factor); near(product.kg, 0.25 * factor);
      for (const [field, original] of Object.entries({ prix_achat: 29, cout_revient: 29.58, prix_gros: 32, prix_vente: 35, prix_vente_2: 34.17, prix_commercial: 47.1234, prix_commercial_2: 45.6789 })) near(product[field], original * factor);
      const [lots] = await db.query('SELECT * FROM product_snapshot ORDER BY id');
      near(lots[0].quantite, 1 / factor); near(lots[1].prix_vente_2, 29.13 * factor);
      near(Number(lots[0].prix_achat) * Number(lots[0].quantite) + Number(lots[1].prix_achat) * Number(lots[1].quantite), 25029);
      const [[variant]] = await db.query('SELECT * FROM product_variants'); near(variant.stock_quantity, 9 / factor); near(variant.prix_vente_2, 35.13 * factor); near(variant.prix_commercial, 55.1234 * factor); near(variant.prix_commercial_2, 50.4321 * factor);
      const [[depot]] = await db.query('SELECT * FROM depot_stock_snapshots'); near(depot.quantite, 3 / factor);
      const [[transfer]] = await db.query('SELECT * FROM transfert_stock_items'); near(transfer.quantite_base, 3 / factor); near(transfer.quantite, 3);
      const [[oldUnit]] = await db.query("SELECT * FROM product_units WHERE unit_name='u'"); near(oldUnit.conversion_factor, 1 / factor);
      const [bons] = await db.query('SELECT * FROM commande_items ORDER BY id'); assert.equal(bons[0].unit_id, oldUnit.id); assert.equal(bons[1].unit_id, 5); near(bons[0].prix_unitaire, 29);
      // Return to original unit: all lot prices and quantities survive the round trip.
      await db.beginTransaction();
      await applyBaseUnitConversion(db, { id: 1, oldBaseUnit: 'pack', baseUnit: 'u', sourceUnitId: oldUnit.id, sourceFactor: oldUnit.conversion_factor });
      await db.commit();
      const [[restored]] = await db.query('SELECT * FROM products'); near(restored.quantite, 1001); near(restored.prix_vente_2, 34.17);
    }
  } finally { await db.query(`DROP DATABASE IF EXISTS ${schema}`); await db.end(); }
});
