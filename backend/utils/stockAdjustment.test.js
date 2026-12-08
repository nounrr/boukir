import test from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db/pool.js';
import { adjustStockToTarget, ensureStockAdjustmentLog, planLotAdjustment } from './stockAdjustment.js';

test('a lower stock keeps the newest lots and empties the oldest and negative ones', () => {
  const lots = [{ id: 1, quantite: 5 }, { id: 2, quantite: -2 }, { id: 3, quantite: 4 }];
  assert.deepEqual(planLotAdjustment(lots, 6), [
    { id: 1, avant: 5, apres: 2 },
    { id: 2, avant: -2, apres: 0 },
  ]);
  assert.deepEqual(planLotAdjustment(lots, 0).map((lot) => lot.apres), [0, 0, 0]);
});

test('a higher stock than every positive lot goes on the newest lot', () => {
  const lots = [{ id: 1, quantite: -51.17 }, { id: 2, quantite: 0.3 }];
  assert.deepEqual(planLotAdjustment(lots, 0.77), [
    { id: 1, avant: -51.17, apres: 0 },
    { id: 2, avant: 0.3, apres: 0.77 },
  ]);
  assert.deepEqual(planLotAdjustment([{ id: 9, quantite: 2 }], 2), [], 'no change, nothing to write');
});

test('setting the stock in another unit moves lots, catalogue and journal together',
  { skip: process.env.RUN_STOCK_DB_TESTS !== '1', timeout: 240000 }, async () => {
  const connection = await pool.getConnection();
  const [[{ sourceDb }]] = await connection.query('SELECT DATABASE() sourceDb');
  assert.doesNotMatch(sourceDb, /prod/i, 'never run against a production database');
  const fixture = 'boukir_stock_adjust_test_' + Date.now();
  let created = false;
  try {
    await connection.query('CREATE DATABASE `' + fixture + '`');
    created = true;
    for (const table of ['products', 'product_units', 'product_snapshot', 'product_variants', 'bons_commande']) {
      await connection.query(`CREATE TABLE \`${fixture}\`.\`${table}\` LIKE \`${sourceDb}\`.\`${table}\``);
    }
    await connection.query('USE `' + fixture + '`');
    await connection.query("INSERT INTO products (id,designation,quantite,base_unit) VALUES (1,'Double paroi',-2.16,'ROULEAU 50 m'), (2,'Peinture',0,'u'), (3,'Sans lot',4,'u')");
    await connection.query("INSERT INTO product_units (id,product_id,unit_name,conversion_factor,is_default) VALUES (412,1,'ML',0.02,0), (413,2,'ML',0.5,0)");
    await connection.query("INSERT INTO product_variants (id,product_id,variant_name,stock_quantity) VALUES (20,2,'Blanc',3)");
    await connection.query("INSERT INTO product_snapshot (id,product_id,variant_id,quantite,en_validation,created_at) VALUES (1,1,NULL,1,1,'2026-09-01'), (2,1,NULL,-3.16,1,'2026-12-07'), (3,2,20,3,1,'2026-12-01')");
    await ensureStockAdjustmentLog(connection);
    const stock = async (where, param) => Number((await connection.query(`SELECT SUM(quantite) s FROM product_snapshot WHERE ${where} = ?`, [param]))[0][0].s);

    // 7622-like roll at −2.16: counted 39 ML on the shelf = 0.78 roll.
    await connection.beginTransaction();
    const roll = await adjustStockToTarget(connection, { productId: 1, quantite: 39, unitId: 412, motif: 'Comptage', expectedCurrent: -2.16, employeeId: 7 });
    await connection.commit();
    assert.equal(roll.avant, -2.16);
    assert.equal(roll.apres, 0.78);
    assert.equal(roll.ecart, 2.94);
    assert.equal(await stock('product_id', 1), 0.78);
    const [[catalogue]] = await connection.query('SELECT quantite FROM products WHERE id = 1');
    assert.equal(Number(catalogue.quantite), 0.78);
    const [[log]] = await connection.query('SELECT * FROM stock_manual_adjustments WHERE product_id = 1');
    assert.equal(Number(log.unit_quantite), 39);
    assert.equal(log.motif, 'Comptage');
    assert.equal(Number(log.created_by), 7);

    // A variant: only its own lots and stock move.
    await connection.beginTransaction();
    await adjustStockToTarget(connection, { productId: 2, variantId: 20, quantite: 5, motif: 'Correction' });
    await connection.commit();
    assert.equal(await stock('variant_id', 20), 5);
    const [[variant]] = await connection.query('SELECT stock_quantity FROM product_variants WHERE id = 20');
    assert.equal(Number(variant.stock_quantity), 5);

    // No lot: the catalogue quantity is the stock.
    await connection.beginTransaction();
    await adjustStockToTarget(connection, { productId: 3, quantite: 1, motif: 'Casse' });
    await connection.commit();
    const [[plain]] = await connection.query('SELECT quantite FROM products WHERE id = 3');
    assert.equal(Number(plain.quantite), 1);

    // Refused: stock changed since the check, parent of variants, negative, no reason.
    for (const [args, status] of [
      [{ productId: 1, quantite: 1, motif: 'x', expectedCurrent: 5 }, 409],
      [{ productId: 2, quantite: 1, motif: 'x' }, 400],
      [{ productId: 1, quantite: -1, motif: 'x' }, 400],
      [{ productId: 1, quantite: 1, motif: ' ' }, 400],
      [{ productId: 1, quantite: 1, motif: 'x', unitId: 413 }, 400],
    ]) {
      await connection.beginTransaction();
      await assert.rejects(adjustStockToTarget(connection, args), (err) => err.status === status);
      await connection.rollback();
    }
    assert.equal(await stock('product_id', 1), 0.78, 'refused corrections change nothing');
  } finally {
    if (created) await connection.query('DROP DATABASE `' + fixture + '`');
    connection.release();
    await pool.end();
  }
});
