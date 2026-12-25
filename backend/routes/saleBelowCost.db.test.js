import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { readFile } from 'node:fs/promises';
import pool from '../db/pool.js';
import { ensurePriceAuthorizationSchema } from '../utils/bonExceptionAuthorization.js';

// Real routes on a throw-away copy of the local schema: only the PDG may save a sale below cost.
test('sales, quotes and their modification refuse prices below cost except for the PDG',
  { skip: process.env.RUN_DB_TESTS !== '1', timeout: 240000 }, async () => {
  const connection = await pool.getConnection();
  const [[{ sourceDb }]] = await connection.query('SELECT DATABASE() sourceDb');
  assert.match(sourceDb, /^[a-zA-Z0-9_]+$/);
  assert.doesNotMatch(sourceDb, /prod/i, 'never run against a production database');
  const fixture = 'boukir_sale_floor_test_' + Date.now();
  const saved = { query: pool.query, execute: pool.execute, getConnection: pool.getConnection };
  let server;
  try {
    const [tables] = await connection.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE'", [sourceDb]);
    await connection.query('CREATE DATABASE `' + fixture + '`');
    for (const { TABLE_NAME: table } of tables) await connection.query(`CREATE TABLE \`${fixture}\`.\`${table}\` LIKE \`${sourceDb}\`.\`${table}\``);
    await connection.query('USE `' + fixture + '`');
    const view = await readFile(new URL('../migrations/2026-12-07-purchase-cost-validation.sql', import.meta.url), 'utf8');
    for (const statement of view.replace(/^\s*--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) await connection.query(statement);
    await ensurePriceAuthorizationSchema(connection);
    pool.query = connection.query.bind(connection); pool.execute = connection.execute.bind(connection);
    pool.getConnection = async () => ({ query: connection.query.bind(connection), execute: connection.execute.bind(connection), beginTransaction: connection.beginTransaction.bind(connection), commit: connection.commit.bind(connection), rollback: connection.rollback.bind(connection), release() {} });
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => { req.user = { _currentUserValidated: true, id: Number(req.headers['x-id'] || 1), role: req.headers['x-role'] }; next(); });
    for (const path of ['sorties', 'comptant', 'devis', 'commandes', 'employees']) app.use('/' + path, (await import('./' + path + '.js')).default);
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const call = async (role, method, path, body, id = 1) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/${path}`, { method, headers: { 'Content-Type': 'application/json', 'x-role': role, 'x-id': String(id) }, body: JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    };
    await connection.query("INSERT INTO contacts (id,nom_complet,type) VALUES (1,'Fixture','Client')");
    await connection.query("INSERT INTO products (id,designation,quantite,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros,has_variants,is_obligatoire_variant) VALUES (1,'Correct',100,100,150,140,105,120,0,0),(2,'Gros bas',100,100,150,140,105,90,0,0)");
    const body = (price, product = 1) => ({ date_creation: '2026-12-23', client_id: 1, client_nom: 'Fixture', mode_paiement: 'Espèces', montant_total: price, statut: 'En attente', created_by: 1,
      items: [{ product_id: product, variant_id: null, unit_id: null, quantite: 1, prix_unitaire: price, total: price }] });
    for (const path of ['sorties', 'comptant', 'devis']) {
      const table = { sorties: 'bons_sortie', comptant: 'bons_comptant', devis: 'devis' }[path];
      const count = async () => Number((await connection.query(`SELECT COUNT(*) n FROM ${table}`))[0][0].n);
      assert.equal((await call('Manager', 'POST', path, body(104))).data.code, 'SALE_PRICE_BELOW_COST');
      assert.equal((await call('Manager', 'POST', path, body(150, 2))).data.code, 'CATALOG_PRICE_BELOW_COST');
      assert.equal((await call('Employé', 'POST', path, body(106))).data.code, 'EMPLOYEE_MINIMUM_SALE_PRICE');
      assert.equal(await count(), 0, 'a refused sale leaves no bon');
      const good = await call('Manager', 'POST', path, body(105));
      assert.equal(good.status, 201, JSON.stringify(good));
      const lowered = await call('Manager', 'PUT', `${path}/${good.data.id}`, body(104));
      assert.equal(lowered.data.code, 'SALE_PRICE_BELOW_COST', JSON.stringify(lowered));
      const pdg = await call('PDG', 'POST', path, body(80, 2));
      assert.equal(pdg.status, 201, JSON.stringify(pdg));
      const unchanged = await call('Manager', 'PUT', `${path}/${pdg.data.id}`, body(80, 2));
      assert.equal(unchanged.status, 200, JSON.stringify(unchanged));
      if (path === 'devis') {
        const transform = { created_by: 1, target: 'sortie', client_id: 1 };
        assert.equal((await call('Manager', 'POST', `devis/${pdg.data.id}/transform`, transform)).data.code, 'SALE_PRICE_BELOW_COST');
        const done = await call('PDG', 'POST', `devis/${pdg.data.id}/transform`, transform);
        assert.equal(done.status, 200, JSON.stringify(done));
      }
    }

    // Authorizations: granted by the PDG for a number of bons, one used per bon.
    await connection.query("INSERT INTO employees (id,cin,nom_complet,role,password) VALUES (2,'E2','Vendeur','Employé','x'),(3,'E3','Responsable','ManagerPlus','x')");
    const remaining = async (id) => Number((await connection.query('SELECT bon_prix_cout_autorisations n FROM employees WHERE id=?', [id]))[0][0].n);
    const grant = (role, id, quantity) => call(role, 'POST', `employees/${id}/price-authorizations`, { quantity });
    assert.equal((await grant('ManagerPlus', 2, 5)).status, 403, 'only the PDG grants');
    for (const quantity of [-1, 1.5, '2', undefined]) assert.equal((await grant('PDG', 2, quantity)).status, 400);
    assert.equal((await grant('PDG', 999, 1)).status, 404);
    assert.deepEqual((await grant('PDG', 2, 5)).data, { employee_id: 2, remaining: 5 });
    const confirmed = (price, product) => ({ ...body(price, product), use_price_authorization: true });
    let expected = 5;
    for (const path of ['sorties', 'comptant', 'devis']) {
      const asked = await call('Employé', 'POST', path, body(80), 2);
      assert.equal(asked.status, 403, JSON.stringify(asked));
      assert.equal(asked.data.code, 'BON_EXCEPTION_AUTHORIZATION_REQUIRED');
      assert.deepEqual(asked.data.requirements, ['PRIX_COUT']); assert.equal(asked.data.remaining, expected);
      // The confirmation of a client exception never spends a price authorization.
      assert.equal((await call('Employé', 'POST', path, { ...body(80), use_exception_authorization: true }, 2)).status, 403);
      assert.equal(await remaining(2), expected);
      const done = await call('Employé', 'POST', path, confirmed(80), 2);
      assert.equal(done.status, 201, JSON.stringify(done)); assert.equal(await remaining(2), --expected);
      // Same bon again: nothing more is used.
      const edited = await call('Manager', 'PUT', `${path}/${done.data.id}`, body(70), 3);
      assert.equal(edited.status, 200, JSON.stringify(edited)); assert.equal(await remaining(2), expected);
      if (path === 'devis') {
        const transformed = await call('Employé', 'POST', `devis/${done.data.id}/transform`, { created_by: 2, target: 'sortie', client_id: 1 }, 2);
        assert.equal(transformed.status, 200, JSON.stringify(transformed)); assert.equal(await remaining(2), expected);
      }
    }
    // A correct bon uses nothing; an unreadable price is never authorized.
    assert.equal((await call('Employé', 'POST', 'sorties', confirmed(150), 2)).status, 201);
    assert.equal((await call('Employé', 'POST', 'sorties', confirmed(0), 2)).status, 400);
    assert.equal(await remaining(2), expected);
    // Low stored wholesale price, then no authorization left.
    assert.equal((await call('Employé', 'POST', 'sorties', confirmed(150, 2), 2)).status, 201); expected--;
    assert.equal((await call('Employé', 'POST', 'sorties', confirmed(80), 2)).status, 201); expected--;
    assert.equal(expected, 0); assert.equal(await remaining(2), 0);
    const empty = await call('Employé', 'POST', 'sorties', confirmed(80), 2);
    assert.equal(empty.status, 400); assert.match(empty.data.message, /demandez-en une au PDG/);

    // Purchase order whose wholesale price is below cost.
    await connection.query("INSERT INTO contacts (id,nom_complet,type) VALUES (9,'Fournisseur','Fournisseur')");
    const order = { date_creation: '2026-12-23', fournisseur_id: 9, montant_total: 100, statut: 'En attente', created_by: 3,
      items: [{ product_id: 2, variant_id: null, unit_id: null, quantite: 1, prix_unitaire: 100, total: 100 }] };
    const commande = await call('ManagerPlus', 'POST', 'commandes', order, 3);
    assert.equal(commande.status, 201, JSON.stringify(commande));
    const validate = (extra) => call('ManagerPlus', 'PATCH', `commandes/${commande.data.id}/statut`, { statut: 'Validé', ...extra }, 3);
    const status = async () => (await connection.query('SELECT statut FROM bons_commande WHERE id=?', [commande.data.id]))[0][0].statut;
    assert.equal((await validate({ use_price_authorization: true })).status, 409); assert.equal(await status(), 'En attente');
    assert.equal((await grant('PDG', 3, 2)).status, 201);
    const challenge = await validate();
    assert.equal(challenge.status, 403, JSON.stringify(challenge)); assert.equal(challenge.data.confirmation_required, true);
    assert.equal(await status(), 'En attente');
    const validated = await validate({ use_price_authorization: true });
    assert.equal(validated.status, 200, JSON.stringify(validated)); assert.equal(await status(), 'Validé'); assert.equal(await remaining(3), 1);
    assert.equal((await grant('PDG', 3, 0)).data.remaining, 0, 'the PDG can withdraw what is left');
    const [events] = await connection.query("SELECT action, SUM(quantity) q FROM employee_bon_authorization_events WHERE authorization_type='PRIX_COUT' GROUP BY action ORDER BY action");
    assert.deepEqual(events.map(e => [e.action, Number(e.q)]), [['GRANT', 7], ['SET', -1], ['USE', -6]]);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    Object.assign(pool, saved);
    await connection.rollback(); await connection.query('USE `' + sourceDb + '`');
    await connection.query('DROP DATABASE IF EXISTS `' + fixture + '`');
    connection.release(); await pool.end();
  }
});
