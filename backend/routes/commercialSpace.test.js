import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createCommercialSpaceRouter, commercialBonInput } from './commercialSpace.js';
import { enforceCommercialAccess } from '../middleware/commercialAccess.js';
import { normalizeOperationPermissions } from '../utils/operationPermissions.js';
import { commercialBonMetadata, requireCommercialBonAccess } from '../utils/commercialSales.js';

const user = { id: 11, role: 'Commercial' };

test('personal cancellation endpoint delegates only an explicit cancellation and strips untrusted fields', async t => {
  const db = { async query(sql) {
    if (sql.startsWith('SHOW')) return [[{ Type: "enum('PDG','Commercial')" }]];
    if (sql.startsWith('CREATE')) return [[]];
    assert.fail(sql);
  } };
  let delegated = 0;
  const handler = (req, res) => {
    delegated++;
    assert.equal(req.method, 'PATCH');
    assert.equal(req.url, '/7/statut');
    assert.equal(req.user.role, 'Commercial');
    assert.deepEqual(req.body, { statut: 'Annulé' });
    res.json({ success: true });
  };
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.user = user; next(); });
  app.use('/api/commercial-space', createCommercialSpaceRouter(db, handler));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (type, body, suffix = '') => fetch(`http://127.0.0.1:${server.address().port}/api/commercial-space/bons/${type}/7/statut${suffix}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await call('Sortie', { statut: 'Validé' })).status, 403);
  assert.equal((await call('Sortie', { statut: 'Annulé' }, '?type=avoir')).status, 403);
  assert.equal((await call('Commande', { statut: 'Annulé' })).status, 403);
  assert.equal(delegated, 0);
  assert.equal((await call('Sortie', { statut: 'Annulé', commercial_id: 99, montant_total: 0 })).status, 200);
  assert.equal(delegated, 1);
});

test('commercial account has a read-only catalogue and no access to company data', async () => {
  const operations = normalizeOperationPermissions({ ...user, autor_produit_creer: 1, autor_bon_creer: 1, autor_bon_supprimer: 1, autor_paiement_modifier: 1 });
  assert.equal(operations.produit_creer, false);
  assert.equal(operations.stock_corriger, false);
  assert.equal(operations.bon_creer, true);
  for (const key of ['bon_modifier', 'bon_supprimer', 'charge_modifier', 'charge_supprimer', 'charge_paiement_supprimer', 'paiement_modifier', 'paiement_supprimer']) {
    assert.equal(operations[key], false, key);
    assert.equal(normalizeOperationPermissions({ role: 'Employé', is_commercial_account: true })[key], false, key);
  }
  assert.equal(operations.paiement_creer, true);
  // [méthode, chemin, autorisé, rôle vu par les routes, requête]
  for (const [method, path, allowed, role] of [
    ['GET', '/api/products', true, 'Employé'], ['GET', '/api/bons/paged/Sortie', false], ['GET', '/api/bons/paged/Comptant', true, 'Employé'], ['GET', '/api/bons/paged/Commande', false],
    ['GET', '/api/bons/paged/Avoir', true, 'Employé'], ['GET', '/api/bons/paged/Charge', true, 'Employé'], ['POST', '/api/contacts', false],
    ['POST', '/api/sorties', false], ['POST', '/api/comptant', true, 'Employé'], ['POST', '/api/devis', false], ['POST', '/api/upload/charge-document', true, 'Employé'], ['POST', '/api/avoirs_client', true, 'Employé'], ['PUT', '/api/products/1', false],
    ['DELETE', '/api/brands/1', false], ['PATCH', '/API/Products/1/stock/', false],
    ['POST', '/api/stock-depot/transferts', false], ['PATCH', '/api/inventory/1', false],
    ['GET', '/api/stats/dashboard-summary', false], ['GET', '/api/bons', false],
    ['GET', '/api/employees', false], ['GET', '/api/contacts/solde-cumule-card', false],
    ['GET', '/api/employees/11', true, 'Employé'], ['GET', '/api/employees/12', false],
    ['GET', '/api/commercial-space/dashboard', true, 'Commercial'], ['POST', '/api/commercial-space/bons', true, 'Commercial'],
    ['GET', '/api/auth/me', true, 'Commercial'], ['POST', '/api/auth/change-password', true, 'Commercial'],
  ]) {
    let passed = false, status;
    const req = { user, method, path, query: {}, body: {} };
    await enforceCommercialAccess(req, { status(code) { status = code; return this; }, json() {} }, () => { passed = true; });
    assert.equal(passed, allowed, `${method} ${path}`);
    if (allowed) assert.equal(req.user.role, role, path);
    else assert.equal(status, 403);
  }
});

test('commercial account only receives its own rows and owns what it creates', async () => {
  let sent;
  const res = { statusCode: 200, status() { return this; }, json(body) { sent = body; } };
  await enforceCommercialAccess({ user, method: 'GET', path: '/api/sorties', query: {} }, res, () => {});
  res.json([{ id: 1, created_by: 11, is_commercial: 1 }, { id: 2, created_by: 4, commercial_id: 11, is_commercial: 1 }, { id: 3, created_by: 11 }, { id: 4 }]);
  assert.deepEqual(sent.map(row => row.id), [1, 2]);
  const directory = { ...res, json(body) { sent = body; } };
  await enforceCommercialAccess({ user, method: 'GET', path: '/api/contacts/bon-directory', query: {} }, directory, () => {});
  directory.json([{ id: 1, is_commercial: 1, created_by: 11 }, { id: 2, is_commercial: 1, created_by: 1, commercial_id: 11 }, { id: 3, created_by: 11 }, { id: 4, is_commercial: 1, commercial_id: 9 }, { id: 5, is_charge: 1 }]);
  assert.deepEqual(sent.map(row => row.id), [1, 2, 5]);
  const created = { user, method: 'POST', path: '/api/avoirs_client', query: {}, body: { created_by: 1 } };
  await enforceCommercialAccess(created, res, () => {});
  assert.equal(created.body.created_by, 11);
});

test('commercial sale input forces owner, creator, status, catalogue price and totals', async () => {
  const db = { async query(sql, args) {
    if (sql.includes('FROM contacts')) {
      assert.match(sql, /commercial_id = \?/); assert.deepEqual(args, [101, 11]); return [[{ id: 101 }]];
    }
    if (sql.includes('FROM products p WHERE')) return [[{ id: 1, prix_unitaire: 12, has_variants: 1, is_obligatoire_variant: 1 }]];
    if (sql.includes('FROM product_variants')) return [[{ id: 2, product_id: 1, prix_unitaire: 15 }]];
    if (sql.includes('FROM product_units')) return [[{ id: 3, product_id: 1, conversion_factor: 10, is_default: 0 }]];
    if (sql.includes('FROM commercial_projets')) { assert.deepEqual(args, [5, 11, 11]); return [[{ id: 5 }]]; }
    assert.fail(sql);
  } };
  const input = { client_id: 101, commercial_projet_id: 5, commercial_id: 99, created_by: 99, statut: 'Validé', montant_total: 1, fournisseur_id: 123,
    items: [{ product_id: 1, variant_id: 2, unit_id: 3, quantite: 2, prix_unitaire: 1, total: 1, product_snapshot_id: 999, remise_pourcentage: 100 }] };
  const result = await commercialBonInput(db, user, input);
  assert.equal(result.commercial_id, 11); assert.equal(result.created_by, 11);
  assert.equal(result.statut, 'En attente'); assert.equal(result.montant_total, 300);
  assert.equal(result.items[0].prix_unitaire, 150); assert.equal(result.items[0].total, 300);
  assert.equal(result.items[0].remise_pourcentage, 0); assert.equal(result.items[0].product_snapshot_id, undefined);
  assert.equal(result.fournisseur_id, undefined);
  for (const changes of [{ variant_id: 4 }, { variant_id: null }, { unit_id: 4 }, { quantite: -1 }, { quantite: Infinity }]) {
    await assert.rejects(commercialBonInput(db, user, { ...input, items: [{ ...input.items[0], ...changes }] }), { status: 400 });
  }
  await assert.rejects(commercialBonInput({ query: async () => [[]] }, user, input), { status: 404 });
});

test('transactional sale metadata rejects another owner or client and noncommercial bons', async () => {
  const db = { async query(sql, args) {
    if (sql.includes('FROM employees')) return [[{ id: 11 }]];
    if (sql.includes('FROM contacts')) { assert.match(sql, /AND commercial_id = \?/); return [args[0] === 101 && args[1] === 11 ? [{ id: 101 }] : []]; }
    if (sql.includes('FROM bons_sortie')) return [[{ is_commercial: args[0] === 7 ? 1 : 0, commercial_id: args[0] === 8 ? 12 : 11 }]];
    assert.fail(sql);
  } };
  assert.equal((await commercialBonMetadata(db, {}, null, user, 101, false)).commercial_id, 11);
  await assert.rejects(commercialBonMetadata(db, { commercial_id: 12 }, null, user, 101, false), { status: 403 });
  await assert.rejects(commercialBonMetadata(db, { is_commercial: 0 }, null, user, 101, false), { status: 403 });
  await assert.rejects(commercialBonMetadata(db, {}, null, user, 102, false), { status: 400 });
  await requireCommercialBonAccess(db, 7, user);
  await assert.rejects(requireCommercialBonAccess(db, 8, user), { status: 404 });
  await assert.rejects(requireCommercialBonAccess(db, 9, user), { status: 404 });
});

test('personal API scopes lists, dashboard, details and client writes to the signed-in owner', async t => {
  const queries = [];
  const db = { async query(sql, args = []) {
    queries.push({ sql, args });
    if (sql.startsWith('SHOW COLUMNS')) return [[{ Type: "enum('PDG','Commercial')" }]];
    if (sql.startsWith('CREATE TABLE')) return [[]];
    if (sql.startsWith('SELECT COUNT')) { assert.ok(args.every(id => id === 11)); assert.match(sql, /commercial_id = \?/); return [[{ count: 2, chiffreAffaires: 25 }]]; }
    if (sql.startsWith('SELECT id, nom_complet')) { assert.match(sql, /commercial_id = \?/); assert.equal(args.at(-1), 11); return [[{ id: 101, nom_complet: 'Mon client', commercial_id: 11 }]]; }
    if (sql.startsWith('UPDATE contacts')) { assert.match(sql, /WHERE id = \? AND.*commercial_id = \?/); assert.equal(args.at(-1), 11); return [{ affectedRows: 0 }]; }
    if (sql.startsWith('SELECT id FROM contacts')) return [[]];
    if (sql.startsWith('INSERT INTO contacts')) { assert.deepEqual(args.slice(-2), [11, 11]); return [{ insertId: 101 }]; }
    if (sql.includes('FROM bons_sortie b')) { assert.match(sql, /b\.is_commercial = 1 AND b\.commercial_id = \?/); assert.equal(args.at(-1), 11); return [[]]; }
    if (sql.includes('FROM commercial_projets cp')) { assert.deepEqual(args, [11, 11]); assert.match(sql, /ce.employee_id = \?/); return [[]]; }
    if (sql.startsWith('SELECT id, nom')) return [[{ id: 1, nom: 'Catalogue' }]];
    assert.fail(sql);
  } };
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.user = { ...user, role: req.headers['x-role'] || 'Commercial' }; next(); });
  app.use('/api/commercial-space', createCommercialSpaceRouter(db, () => assert.fail('no sale expected')));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (path, method = 'GET', body, role = 'Commercial') => fetch(`http://127.0.0.1:${server.address().port}/api/commercial-space${path}`, { method, headers: { 'Content-Type': 'application/json', 'x-role': role }, body: body ? JSON.stringify(body) : undefined });
  for (const path of ['/dashboard', '/clients?commercial_id=12', '/bons?commercial_id=12', '/projets?commercial_id=12', '/categories', '/brands']) assert.equal((await call(path)).status, 200, path);
  assert.equal((await call('/bons/123')).status, 404);
  assert.equal((await call('/clients/123', 'PUT', { nom_complet: 'Intrusion', commercial_id: 12 })).status, 404);
  const response = await call('/clients', 'POST', { nom_complet: 'Client', commercial_id: 12, solde: 10000, created_by: 12 });
  assert.equal(response.status, 201); assert.equal((await response.json()).commercial_id, 11);
  for (const path of ['/catalog', '/brands/1', '/categories/1', '/bons/1', '/projets']) assert.equal((await call(path, 'DELETE')).status, 404);
  assert.equal((await call('/dashboard', 'GET', undefined, 'Employé')).status, 403);
  assert.ok(queries.length > 10);
});

test('new commercial bon delegates only sanitized data to the existing sale handler', async t => {
  const db = { async query(sql) {
    if (sql.startsWith('SHOW COLUMNS')) return [[{ Type: "enum('PDG','Commercial')" }]];
    if (sql.startsWith('CREATE TABLE')) return [[]];
    if (sql.includes('FROM contacts')) return [[{ id: 101 }]];
    if (sql.includes('FROM products p WHERE')) return [[{ id: 1, prix_unitaire: 25, has_variants: 0 }]];
    if (sql.includes('FROM product_variants') || sql.includes('FROM product_units')) return [[]];
    assert.fail(sql);
  } };
  let delegated = 0;
  const saleHandler = (req, res) => {
    delegated++;
    assert.equal(req.method, 'POST'); assert.equal(req.url, '/');
    assert.equal(req.body.commercial_id, 11); assert.equal(req.body.created_by, 11);
    assert.equal(req.body.statut, 'En attente'); assert.equal(req.body.montant_total, 50);
    assert.equal(req.body.items[0].prix_unitaire, 25); assert.equal(req.body.items[0].quantite, 2);
    res.status(201).json({ id: 7, numero: 'BCL07' });
  };
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.user = { ...user, autor_bon_creer: req.headers['x-can-create'] === 'no' ? 0 : 1 }; next(); });
  app.use('/api/commercial-space', createCommercialSpaceRouter(db, saleHandler));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const request = canCreate => fetch(`http://127.0.0.1:${server.address().port}/api/commercial-space/bons`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-can-create': canCreate }, body: JSON.stringify({ client_id: 101, commercial_id: 12, created_by: 12, statut: 'Validé', items: [{ product_id: 1, quantite: 2, prix_unitaire: 1 }] }) });
  assert.equal((await request('no')).status, 403); assert.equal(delegated, 0);
  const response = await request('yes'); assert.equal(response.status, 201); assert.equal((await response.json()).numero, 'BCL07'); assert.equal(delegated, 1);
});


test('commercial edit endpoint delegates only the update operation and reports validation locks', async t => {
  const db = { async query(sql, args) {
    if (sql.startsWith('SHOW COLUMNS')) return [[{ Type: "enum('PDG','Commercial')" }]];
    if (sql.startsWith('CREATE TABLE')) return [[]];
    if (sql.includes('FROM bons_sortie b')) {
      assert.equal(args.at(-1), 11);
      return [[{ id: 7, statut: 'En attente' }, { id: 8, statut: 'Validé' }]];
    }
    assert.fail(sql);
  } };
  let delegated = 0;
  const handler = (req, res) => {
    delegated++;
    assert.equal(req.method, 'PUT'); assert.equal(req.url, '/7');
    assert.equal(req.user.id, 11); assert.equal(req.user.role, 'Commercial');
    res.json({ message: 'updated' });
  };
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.user = { ...user, autor_bon_modifier: req.headers['x-can-edit'] === 'no' ? 0 : 1 }; next(); });
  app.use('/api/commercial-space', createCommercialSpaceRouter(db, handler));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/commercial-space/bons`;
  const list = await (await fetch(url)).json();
  assert.equal(list[0].can_edit, true); assert.equal(list[1].can_edit, false);
  const update = (id, allowed) => fetch(url + '/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-can-edit': allowed }, body: JSON.stringify({ items: [] }) });
  assert.equal((await update('7', 'no')).status, 403); assert.equal(delegated, 0);
  assert.equal((await update('invalid', 'yes')).status, 400); assert.equal(delegated, 0);
  assert.equal((await update('7', 'yes')).status, 200); assert.equal(delegated, 1);
});
