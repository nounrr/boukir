import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { createCommercialProfitsRouter } from './commercialProfits.js';
import { enforceCommercialAccess } from '../middleware/commercialAccess.js';
import { hideInternalPricesInApiResponses } from '../middleware/internalPriceVisibility.js';

test('PDG sees the team; commercials see only their share, never another owner or purchase prices', async t => {
  const queries = [];let snapshots = 0;let commits = 0;
  const db = { async query(sql, params = []) {
    if (sql.startsWith('SHOW')) return [[{ Field: 'present' }]];
    if (sql === 'SET TRANSACTION READ ONLY') return [[]];
    queries.push({ sql, params });
    assert.ok(!sql.includes('FOR UPDATE'), 'a report never locks or changes sales');
    if (sql.includes('FROM sortie_items i')) return [[{ id: 1, product_id: 123, quantity: 2, prix_unitaire: 120, net_total: 240, commercial_base_price: 100, commercial_unit_factor: 1,
      bon_id: 4, date_creation: '2026-12-11', statut: 'En attente', commercial_id: params[0] || 11, commercial_name: 'Commercial', designation: 'Produit', purchase_price: 9999 }]];
    return [[]];
  } };
  db.getConnection = async () => ({ query: db.query.bind(db), async beginTransaction() { snapshots++; }, async commit() { commits++; }, async rollback() {}, release() {} });
  const users = { pdg: { id: 1, role: 'PDG' }, own: { id: 11, role: 'Commercial' }, other: { id: 12, role: 'Commercial' }, manager: { id: 3, role: 'ManagerPlus' }, contact: { id: 11, role: 'Commercial', type_compte: 'Client' } };
  const app = express();
  app.use((req, _res, next) => { req.user = users[req.headers['x-user']]; next(); });
  app.use(hideInternalPricesInApiResponses);
  app.use(enforceCommercialAccess);
  app.use('/api/commercial-profits', createCommercialProfitsRouter(db));
  app.use((error, _req, res, _next) => res.status(500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');await new Promise(resolve => server.once('listening', resolve));t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (user, query = '') => fetch(`http://127.0.0.1:${server.address().port}/api/commercial-profits${query}`, { headers: { 'x-user': user } });
  for (const user of ['manager', 'contact']) assert.equal((await call(user)).status, 403);
  assert.equal((await call('own', '?commercial_id=12')).status, 403);
  assert.equal((await call('pdg', '?from=2026-13-01')).status, 400);
  assert.equal((await call('pdg', '?limit=10000')).status, 400);
  const own = await (await call('own')).json();
  assert.equal(own.summary.commission, 8);assert.equal(own.lines[0].commission, 8, 'personal commission survives the global cost/privacy filter');
  assert.ok(!JSON.stringify(own).includes('purchase_price'));assert.ok(!JSON.stringify(own).includes('9999'));
  assert.equal(own.lines[0].commercial_id, 11);
  for (const q of queries) { assert.match(q.sql, /\?/, 'owner is scoped in SQL');assert.equal(q.params[0], 11); }
  queries.length = 0;
  assert.equal((await call('other')).status, 200);assert.ok(queries.every(q => q.params[0] === 12));
  queries.length = 0;
  assert.equal((await call('pdg')).status, 200);assert.ok(queries.every(q => q.params.length === 0));
  assert.equal((await call('pdg', '?commercial_id=12&from=2026-12-01&to=2026-12-11')).status, 200);
  assert.equal(snapshots,4);assert.equal(commits,4,'each authorized report uses one consistent read-only snapshot');
});
