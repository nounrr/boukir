import test from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db/pool.js';
import { adjustStockToTarget, ensureStockAdjustmentLog, planLotAdjustment } from './stockAdjustment.js';

const sum = (lots, changes) => lots.reduce((total, lot) => {
  const changed = changes.find((change) => change.id === lot.id);
  return Number((total + (changed ? changed.apres : lot.quantite)).toFixed(12));
}, 0);

test('more stock goes on the latest lot only, even a negative one', () => {
  const lots = [{ id: 1, quantite: 5 }, { id: 2, quantite: -2 }, { id: 3, quantite: 4 }];
  assert.deepEqual(planLotAdjustment(lots, 10), [{ id: 3, avant: 4, apres: 7 }]);
  const negative = [{ id: 1, quantite: 1 }, { id: 2, quantite: -3.16 }];
  assert.deepEqual(planLotAdjustment(negative, 0.78), [{ id: 2, avant: -3.16, apres: -0.22 }]);
  assert.equal(sum(negative, planLotAdjustment(negative, 0.78)), 0.78);
});

test('less stock comes off the latest lot, then the ones before it, never below zero', () => {
  const lots = [{ id: 1, quantite: 5 }, { id: 2, quantite: -2 }, { id: 3, quantite: 4 }];
  assert.deepEqual(planLotAdjustment(lots, 6), [{ id: 3, avant: 4, apres: 3 }]);
  const zero = planLotAdjustment(lots, 0);
  assert.deepEqual(zero, [{ id: 1, avant: 5, apres: 2 }, { id: 3, avant: 4, apres: 0 }]);
  assert.equal(sum(lots, zero), 0);
  assert.deepEqual(planLotAdjustment([{ id: 1, quantite: 3 }, { id: 2, quantite: 0 }], 1), [{ id: 1, avant: 3, apres: 1 }]);
});

test('no lot, no change: nothing to write', () => {
  assert.deepEqual(planLotAdjustment([], 5), []);
  assert.deepEqual(planLotAdjustment([{ id: 9, quantite: 2 }], 2), []);
  assert.deepEqual(planLotAdjustment([{ id: 9, quantite: 0.1 }, { id: 10, quantite: 0.2 }], 0.3), [], 'float sums are not a change');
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
    // The local schema may predate count eligibility and fractional stock.
    // Apply the required schema only to this disposable fixture.
    await connection.query('CREATE TABLE inventory_count_stock_baselines (snapshot_id INT PRIMARY KEY, product_id INT NOT NULL, variant_id INT NULL)');
    await connection.query('ALTER TABLE products MODIFY quantite DECIMAL(24,12) NULL DEFAULT 0');
    await connection.query('ALTER TABLE product_variants MODIFY stock_quantity DECIMAL(24,12) NULL DEFAULT 0');
    await connection.query('ALTER TABLE product_units MODIFY conversion_factor DECIMAL(24,12) NULL DEFAULT 1');
    await connection.query('ALTER TABLE product_snapshot MODIFY quantite DECIMAL(24,12) NOT NULL DEFAULT 0');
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
    const [lotRows] = await connection.query('SELECT id, quantite FROM product_snapshot WHERE product_id = 1 ORDER BY id');
    assert.deepEqual(lotRows.map((lot) => Number(lot.quantite)), [1, -0.22], 'only the latest lot moved');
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

    // Catalogue drifted from the lots (10 vs 7): the count sets both to 5.
    await connection.query("INSERT INTO products (id,designation,quantite,base_unit) VALUES (4,'Décalé',10,'u')");
    await connection.query("INSERT INTO product_snapshot (id,product_id,variant_id,quantite,en_validation,created_at) VALUES (4,4,NULL,3,1,'2026-10-01'), (5,4,NULL,4,1,'2026-11-01')");
    await connection.beginTransaction();
    const drift = await adjustStockToTarget(connection, { productId: 4, quantite: 5, motif: 'Comptage', expectedCurrent: 7 });
    await connection.commit();
    assert.equal(drift.ecart, -2);
    const [driftLots] = await connection.query('SELECT quantite FROM product_snapshot WHERE product_id = 4 ORDER BY id');
    assert.deepEqual(driftLots.map((lot) => Number(lot.quantite)), [3, 2]);
    const [[driftCatalogue]] = await connection.query('SELECT quantite FROM products WHERE id = 4');
    assert.equal(Number(driftCatalogue.quantite), 5);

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
