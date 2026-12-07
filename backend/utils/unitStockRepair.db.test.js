import test from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db/pool.js';
import { applyUnitStockRepairs, ensureUnitStockRepairLog, findUnitStockRepairs } from './unitStockRepair.js';

// Reproduces what production held on 07/12/2026 (lines in ML moved the lot
// as if they were rolls) and checks the repair gives the converted stock.
test('unit stock repair gives back what lines in another unit took in excess, once',
  { skip: process.env.RUN_STOCK_DB_TESTS !== '1', timeout: 240000 }, async () => {
  const connection = await pool.getConnection();
  const [[{ sourceDb }]] = await connection.query('SELECT DATABASE() sourceDb');
  assert.doesNotMatch(sourceDb, /prod/i, 'never run against a production database');
  const fixture = 'boukir_unit_repair_test_' + Date.now();
  let created = false;
  try {
    const tables = ['products', 'product_units', 'product_snapshot', 'product_variants', 'bons_commande',
      'bons_sortie', 'sortie_items', 'bons_comptant', 'comptant_items', 'avoirs_client', 'avoir_client_items',
      'avoirs_comptant', 'avoir_comptant_items', 'avoirs_fournisseur', 'avoir_fournisseur_items'];
    await connection.query('CREATE DATABASE `' + fixture + '`');
    created = true;
    for (const table of tables) await connection.query(`CREATE TABLE \`${fixture}\`.\`${table}\` LIKE \`${sourceDb}\`.\`${table}\``);
    await connection.query('USE `' + fixture + '`');
    await connection.query("INSERT INTO products (id,designation,quantite,base_unit) VALUES (1,'Double paroi',7.84,'ROULEAU 50 m')");
    await connection.query("INSERT INTO product_units (id,product_id,unit_name,conversion_factor,is_default) VALUES (412,1,'ML',0.02,0)");
    // Lot of the count reset (0.84 roll), and an older lot that must stay untouched.
    await connection.query("INSERT INTO product_snapshot (id,product_id,quantite,en_validation,created_at) VALUES (27056,1,7.84,1,'2026-12-07 00:11:48'), (17565,1,0,1,'2026-09-25 10:00:00')");
    const bon = async (table, id, statut, createdAt) => connection.query(`INSERT INTO ${table} (id,date_creation,statut,created_at) VALUES (?,?,?,?)`, [id, createdAt.slice(0, 10), statut, createdAt]);
    const lineSql = (table, key) => `INSERT INTO ${table} (${key},product_id,quantite,prix_unitaire,total,unit_id,product_snapshot_id) VALUES (?,1,?,45,0,412,?)`;
    await bon('bons_comptant', 37184, 'En attente', '2026-12-07 11:26:00');
    await connection.query(lineSql('comptant_items', 'bon_comptant_id'), [37184, 0.84, 27056]);
    await connection.query(lineSql('comptant_items', 'bon_comptant_id'), [37184, 2.16, 27056]);
    await bon('avoirs_client', 1, 'Validé', '2026-12-07 12:00:00');
    await connection.query(lineSql('avoir_client_items', 'avoir_client_id'), [1, 10, 27056]);
    // A sale turned into an avoir and its avoir: nothing to change overall.
    await bon('bons_sortie', 26000, 'Avoir', '2026-12-07 13:00:00');
    await connection.query(lineSql('sortie_items', 'bon_sortie_id'), [26000, 5, 27056]);
    await bon('avoirs_client', 2, 'En attente', '2026-12-07 13:05:00');
    await connection.query(lineSql('avoir_client_items', 'avoir_client_id'), [2, 5, 27056]);
    // Ignored: a cancelled sale, a line on the older lot, a bon made after the deploy.
    await bon('bons_sortie', 26001, 'Annulé', '2026-12-07 14:00:00');
    await connection.query(lineSql('sortie_items', 'bon_sortie_id'), [26001, 7, 27056]);
    await bon('bons_sortie', 26002, 'Validé', '2026-12-07 14:10:00');
    await connection.query(lineSql('sortie_items', 'bon_sortie_id'), [26002, 1, 17565]);
    await bon('bons_sortie', 26003, 'En attente', '2026-12-08 21:00:00');
    await connection.query(lineSql('sortie_items', 'bon_sortie_id'), [26003, 50, 27056]);

    const window = { since: '2026-12-07 00:00:00', until: '2026-12-08 20:00:00' };
    const repairs = await findUnitStockRepairs(connection, window);
    assert.deepEqual(repairs.map(r => [r.type, r.bon_id, r.correction]).sort(), [
      ['AvoirClient', 1, -9.8], ['AvoirClient', 2, -4.9], ['Comptant', 37184, 0.8232], ['Comptant', 37184, 2.1168], ['Sortie', 26000, 4.9],
    ].sort());
    await ensureUnitStockRepairLog(connection);
    await connection.beginTransaction();
    await applyUnitStockRepairs(connection, repairs);
    await connection.commit();
    const lot = async (id) => Number((await connection.query('SELECT quantite FROM product_snapshot WHERE id=?', [id]))[0][0].quantite);
    // 0.84 counted − 3 ML (0.06) + 10 ML returned (0.2) = 0.98 roll.
    assert.ok(Math.abs(await lot(27056) - 0.98) < 1e-9, `lot ${await lot(27056)}`);
    assert.equal(await lot(17565), 0);
    const [[product]] = await connection.query('SELECT quantite FROM products WHERE id=1');
    assert.ok(Math.abs(Number(product.quantite) - 0.98) < 1e-9);
    assert.deepEqual(await findUnitStockRepairs(connection, window), [], 'a second run repairs nothing');
  } finally {
    await connection.rollback().catch(() => {});
    await connection.query('USE `' + sourceDb + '`');
    assert.match(fixture, /^boukir_unit_repair_test_\d+$/);
    if (created) await connection.query('DROP DATABASE IF EXISTS `' + fixture + '`');
    connection.release();
    await pool.end();
  }
});
