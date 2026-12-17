import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createCommercialManagementRouter } from './commercialManagement.js';

test('commercial clients are real Client contacts; CRUD is PDG-only and validates owners', async t => {
  let clients = [], pending, nextId = 100;
  const query = async (sql, args = [], rows = clients) => {
    if (sql.startsWith('SHOW COLUMNS')) return [[{ Field: 'existing', Type: "enum('PDG','Commercial')" }]];
    if (sql.startsWith('CREATE TABLE')) return [[]];
    if (sql.startsWith('SELECT id FROM employees')) return [args[0] === 11 ? [{ id: 11 }] : []];
    if (sql.startsWith('SELECT c.id')) {
      assert.match(sql, /c\.is_commercial = 1/);
      assert.match(sql, /c\.type = 'Client'/);
      if (sql.includes('c.id = ?')) return [rows.filter(c => c.id === args[0])];
      return [rows];
    }
    if (sql.startsWith('SELECT id FROM contacts')) return [rows.filter(c => c.id === args[0])];
    if (sql.startsWith('INSERT INTO contacts')) {
      const fields = ['nom_complet', 'telephone', 'email', 'adresse', 'commercial_id'];
      const client = { id: ++nextId, type: 'Client', is_commercial: 1, solde: 0, ...Object.fromEntries(fields.map((key, i) => [key, args[i]])) };
      rows.push(client);
      assert.equal(args[5], 99, 'creator comes from the authenticated PDG');
      return [{ insertId: client.id }];
    }
    if (sql.startsWith('UPDATE contacts')) {
      const client = rows.find(c => c.id === args.at(-1));
      ['nom_complet', 'telephone', 'email', 'adresse', 'commercial_id'].forEach((key, i) => { client[key] = args[i]; });
      return [{ affectedRows: 1 }];
    }
    assert.fail(`Unexpected SQL: ${sql}`);
  };
  const db = { query: (sql, args) => query(sql, args), getConnection: async () => ({
    beginTransaction: async () => { pending = structuredClone(clients); }, commit: async () => { clients = pending; }, rollback: async () => { pending = undefined; }, release() {},
    query: (sql, args) => query(sql, args, pending),
  }) };
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.user = { id: 99, role: req.headers['x-role'] || 'PDG' }; next(); });
  app.use('/commercial', createCommercialManagementRouter(db));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = (path = '/clients', method = 'GET', body, role = 'PDG') => fetch(`http://127.0.0.1:${server.address().port}/commercial${path}`, { method, headers: { 'Content-Type': 'application/json', 'x-role': role }, body: body === undefined ? undefined : JSON.stringify(body) });
  const input = { nom_complet: ' Client commercial ', telephone: '0600000000', email: 'client@example.test', commercial_id: 11, created_by: 1 };
  assert.equal((await request('/clients', 'POST', input, 'Commercial')).status, 403);
  assert.equal((await request('/clients', 'GET', undefined, 'ManagerPlus')).status, 403);
  assert.equal((await request('/clients', 'POST', { ...input, commercial_id: 12 })).status, 400);
  assert.equal(clients.length, 0);
  const response = await request('/clients', 'POST', input);
  assert.equal(response.status, 201);
  const created = await response.json();
  assert.equal(created.type, 'Client'); assert.equal(created.is_commercial, 1); assert.equal(created.nom_complet, 'Client commercial');
  assert.equal((await (await request()).json())[0].id, created.id);
  const edited = await request(`/clients/${created.id}`, 'PUT', { ...input, commercial_id: null, nom_complet: 'Renommé' });
  assert.equal(edited.status, 200); assert.equal((await edited.json()).commercial_id, null);
  assert.equal(clients[0].nom_complet, 'Renommé');
  assert.equal((await request(`/clients/${created.id}`, 'PUT', { ...input, email: 'bad' })).status, 400);
  assert.equal((await request('/clients/999', 'PUT', input)).status, 404);
});
