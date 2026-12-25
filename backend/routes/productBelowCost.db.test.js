import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db/pool.js';

// Real product routes on a throw-away copy of the local schema.
test('the product form refuses prices below cost except for the PDG',
  { skip: process.env.RUN_DB_TESTS !== '1', timeout: 240000 }, async (t) => {
  const connection = await pool.getConnection();
  const [[{ sourceDb }]] = await connection.query('SELECT DATABASE() sourceDb');
  assert.match(sourceDb, /^[a-zA-Z0-9_]+$/);
  assert.doesNotMatch(sourceDb, /prod/i, 'never run against a production database');
  const fixture = 'boukir_product_floor_test_' + Date.now();
  const saved = { query: pool.query, execute: pool.execute, getConnection: pool.getConnection };
  let server;
  try {
    const [tables] = await connection.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE'", [sourceDb]);
    await connection.query('CREATE DATABASE `' + fixture + '`');
    for (const { TABLE_NAME: table } of tables) await connection.query(`CREATE TABLE \`${fixture}\`.\`${table}\` LIKE \`${sourceDb}\`.\`${table}\``);
    await connection.query('USE `' + fixture + '`');
    pool.query = connection.query.bind(connection); pool.execute = connection.execute.bind(connection);
    pool.getConnection = async () => ({ query: connection.query.bind(connection), execute: connection.execute.bind(connection), beginTransaction: connection.beginTransaction.bind(connection), commit: connection.commit.bind(connection), rollback: connection.rollback.bind(connection), release() {} });
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: 1, role: req.headers['x-role'] }; next(); });
    app.use('/', (await import('./products.js')).default);
    app.use((error, _req, res, _next) => res.status(500).json({ message: error.stack }));
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const call = async (role, method, path, body) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/${path}`, { method, headers: { 'Content-Type': 'application/json', 'x-role': role }, body: JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    };
    const refused = (result, text) => {
      assert.equal(result.status, 400, JSON.stringify(result));
      assert.equal(result.data.code, 'PRODUCT_PRICE_BELOW_COST');
      assert.match(result.data.message, text);
    };
    const ok = (result) => { assert.equal(result.status, 200, JSON.stringify(result)); return result.data; };
    const row = async (table, id) => (await connection.query(`SELECT * FROM ${table} WHERE id=?`, [id]))[0][0];
    // Cost 102 everywhere.
    const product = (extra = {}) => ({ designation: 'P', prix_achat: 100, cout_revient_pourcentage: 2, prix_vente: 150, prix_vente_2: 140, ...extra });

    await t.test('creation', async () => {
      refused(await call('Manager', 'POST', '', product({ prix_vente: 101 })), /produit \(PV1\)/);
      refused(await call('Manager', 'POST', '', product({ prix_vente_2: 103 })), /produit \(PV3\)/);
      refused(await call('Manager', 'POST', '', product({ has_variants: true, variants: [{ variant_name: 'V', prix_achat: 200, prix_vente: 190 }] })), /variante « V » \(PV1/);
      refused(await call('Manager', 'POST', '', product({ units: [{ unit_name: 'Paquet', conversion_factor: 10, prix_vente: 1000 }] })), /unité « Paquet » \(PV1\)/);
      assert.equal(Number((await connection.query('SELECT COUNT(*) n FROM products'))[0][0].n), 0, 'a refusal creates nothing');
      ok(await call('Manager', 'POST', '', product({ prix_vente: 102 })));
      ok(await call('PDG', 'POST', '', product({ prix_vente: 50 })));
    });
    await t.test('modification', async () => {
      const created = ok(await call('Manager', 'POST', '', product({
        has_variants: true, variants: [{ variant_name: 'V', prix_achat: 100, prix_vente: 150, prix_vente_2: 140 }],
        units: [{ unit_name: 'Paquet', conversion_factor: 10, prix_vente: 1500 }, { unit_name: 'u', conversion_factor: 1 }] })));
      const path = String(created.id); const [variant] = created.variants;
      refused(await call('Manager', 'PUT', path, { designation: 'X', prix_vente: 90 }), /produit \(PV1\)/);
      refused(await call('Manager', 'PUT', path, { prix_vente: 150, variants: JSON.stringify([{ ...variant, prix_vente_2: 90 }]) }), /variante « V » \(PV2, PV3\)/);
      refused(await call('Manager', 'PUT', path, { prix_vente: 150, prix_achat: 148 }), /PV1/); // cost follows the purchase
      const units = created.units.map(u => ({ ...u, prix_vente: u.unit_name === 'Paquet' ? 900 : u.prix_vente }));
      refused(await call('Manager', 'PUT', path, { prix_vente: 150, units: JSON.stringify(units) }), /unité « Paquet »/);
      const after = await row('products', created.id);
      assert.equal(after.designation, 'P'); assert.equal(Number(after.prix_achat), 100); assert.equal(Number(after.prix_vente), 150);
      ok(await call('PDG', 'PUT', path, { prix_vente: 90 }));
      // Already too low: other changes and a rise stay possible, lowering it further does not.
      ok(await call('Manager', 'PUT', path, { designation: 'Renommé', prix_vente: 90 }));
      ok(await call('Manager', 'PUT', path, { prix_vente: 95 }));
      refused(await call('Manager', 'PUT', path, { prix_vente: 94 }), /PV1/);
    });
    await t.test('a service has no cost', async () => {
      ok(await call('Manager', 'POST', '', product({ est_service: true, prix_vente: 5, prix_vente_2: 0 })));
    });
    await t.test('purchase history prices', async () => {
      const { id } = ok(await call('Manager', 'POST', '', product()));
      const [{ insertId }] = await connection.query('INSERT INTO product_snapshot (product_id,quantite,prix_achat,cout_revient,cout_revient_pourcentage,prix_gros,prix_gros_pourcentage,prix_vente,prix_vente_2) VALUES (?,1,100,102,2,115,15,150,140)', [id]);
      refused(await call('Manager', 'PATCH', 'snapshots', { snapshots: [{ id: insertId, prix_vente: 101 }] }), /PV1/);
      refused(await call('Manager', 'PATCH', 'snapshots', { snapshots: [{ id: insertId, prix_achat: 149 }] }), /PV1/);
      assert.equal(Number((await row('product_snapshot', insertId)).prix_vente), 150);
      ok(await call('Manager', 'PATCH', 'snapshots', { snapshots: [{ id: insertId, prix_achat: 110 }] }));
      ok(await call('PDG', 'PATCH', 'snapshots', { snapshots: [{ id: insertId, prix_vente: 101 }] }));
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    Object.assign(pool, saved);
    await connection.rollback(); await connection.query('USE `' + sourceDb + '`');
    await connection.query('DROP DATABASE IF EXISTS `' + fixture + '`');
    connection.release(); await pool.end();
  }
});
