import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createCommercialManagementRouter } from './commercialManagement.js';

test('PDG manages shared commercial projects; other roles and invalid assignments are rejected', async t => {
  const employees = [{ id: 11, role: 'Commercial', nom_complet: 'A', cin: 'A' }, { id: 12, role: 'Commercial', nom_complet: 'B', cin: 'B' }, { id: 13, role: 'Employé' }];
  let linkedBon = false;
  let state = { projects: [], assignments: [] }, draft, sequence = 0;
  const query = async (sql, values = [], data = state) => {
    if (sql.startsWith('SHOW COLUMNS')) return [[{ Type: "enum('PDG','Commercial')" }]];
    if (sql.startsWith('CREATE TABLE')) return [[]];
    if (sql.includes('FROM employees')) return [employees.filter(e => e.role === 'Commercial' && (!values.length || values[0].includes(e.id)))];
    if (sql.startsWith('SELECT id FROM bons_sortie')) return [linkedBon ? [{id: 7}] : []];
    if (sql.startsWith('SELECT id FROM commercial_projets')) return [data.projects.filter(p => p.id === values[0])];
    if (sql.startsWith('SELECT * FROM commercial_projets')) return [data.projects.filter(p => !values.length || p.id === values[0])];
    if (sql.startsWith('SELECT projet_id')) return [data.assignments.filter(a => values[0].includes(a.projet_id)).sort((a, b) => a.employee_id - b.employee_id)];
    if (sql.startsWith('INSERT INTO commercial_projets')) {
      const fields = ['commercial_id', 'nom', 'description', 'client_nom', 'adresse', 'statut', 'date_debut', 'date_fin'];
      const project = { id: ++sequence, ...Object.fromEntries(fields.map((field, i) => [field, values[i]])) };
      data.projects.push(project); return [{ insertId: project.id }];
    }
    if (sql.startsWith('UPDATE commercial_projets')) {
      const project = data.projects.find(p => p.id === values.at(-1));
      ['commercial_id', 'nom', 'description', 'client_nom', 'adresse', 'statut', 'date_debut', 'date_fin'].forEach((field, i) => { project[field] = values[i]; }); return [{ affectedRows: 1 }];
    }
    if (sql.startsWith('INSERT INTO commercial_projet_employees')) { data.assignments.push({ projet_id: values[0], employee_id: values[1] }); return [{ affectedRows: 1 }]; }
    if (sql.startsWith('DELETE FROM commercial_projet_employees')) { data.assignments = data.assignments.filter(a => a.projet_id !== values[0]); return [{ affectedRows: 1 }]; }
    if (sql.startsWith('DELETE FROM commercial_projets')) {
      const affectedRows = data.projects.filter(p => p.id === values[0]).length;
      data.projects = data.projects.filter(p => p.id !== values[0]); data.assignments = data.assignments.filter(a => a.projet_id !== values[0]); return [{ affectedRows }];
    }
    assert.fail(`Unexpected SQL: ${sql}`);
  };
  const db = { query: (sql, values) => query(sql, values), getConnection: async () => ({
    beginTransaction: async () => { draft = structuredClone(state); },
    commit: async () => { state = draft; }, rollback: async () => { draft = null; }, release() {},
    query: (sql, values) => query(sql, values, draft),
  }) };
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.user = { id: 99, role: req.headers['x-role'] || 'PDG', type_compte: req.headers['x-client'] }; next(); });
  app.use('/commercial', createCommercialManagementRouter(db));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (path = '', method = 'GET', body, headers = {}) => fetch(`http://127.0.0.1:${server.address().port}/commercial${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const input = { commercial_id: 11, nom: 'Chantier A', employee_ids: [12, 12] };
  for (const headers of [{ 'x-role': 'Commercial' }, { 'x-role': 'ManagerPlus' }, { 'x-client': 'Client' }]) {
    assert.equal((await call('', 'GET', undefined, headers)).status, 403);
    assert.equal((await call('/projets', 'POST', input, headers)).status, 403);
  }
  const created = await call('/projets', 'POST', input);
  assert.equal(created.status, 201);
  const project = await created.json();
  assert.deepEqual(project.employee_ids, [11, 12]);
  const listing = await (await call()).json();
  assert.deepEqual(listing.commerciaux.map(e => e.projets_count), [1, 1]);
  assert.equal((await call(`/projets/${project.id}`, 'PUT', { ...input, employee_ids: [13] })).status, 400);
  assert.equal((await call(`/projets/${project.id}`, 'PUT', { ...input, employee_ids: [], statut: 'En cours' })).status, 200);
  assert.deepEqual((await (await call()).json()).commerciaux.map(e => e.projets_count), [1, 0]);
  assert.equal((await call(`/projets/${project.id}`, 'PUT', { ...input, date_debut: '2026-02-30' })).status, 400);
  assert.equal((await call('/projets/999', 'DELETE')).status, 404);
  linkedBon = true;
  assert.equal((await call(`/projets/${project.id}`, 'DELETE')).status, 409);
  linkedBon = false;
  assert.equal((await call(`/projets/${project.id}`, 'DELETE')).status, 200);
  assert.equal((await (await call()).json()).projets.length, 0);
});
