import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db/pool.js';
import documentsRouter from './documents.js';
import salariesRouter from './employe_salaires.js';
import uploadRouter from './upload.js';
import { EMPLOYEE_PAGE_COLUMNS } from '../utils/employeePagePermissions.js';

test('full employee permissions allow salary and document management; partial access stays read-only', async t => {
  const flags = Object.fromEntries(Object.values(EMPLOYEE_PAGE_COLUMNS).map(column => [column, 1]));
  let user = { id: 7, role: 'Employé', ...flags, _currentUserValidated: true };
  const writes = [];
  t.mock.method(pool, 'query', async (sql, params) => {
    if (/^SELECT/.test(sql.trim())) return [[{ id: 12, employe_id: 9, montant: 100, path: '/uploads/employee_docs/test.pdf' }]];
    writes.push({ sql, params });
    return [{ insertId: 12, affectedRows: 1 }];
  });
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.user = user; next(); });
  app.use('/documents', documentsRouter);
  app.use('/upload', uploadRouter);
  app.use(salariesRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (method, path, body) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const mutations = [
    ['POST', '/employees/9/salaires', { montant: 100, statut: 'Validé' }, 201],
    ['PUT', '/employees/9/salaires/12', { montant: 150, statut: 'Annulé' }, 200],
    ['DELETE', '/employees/9/salaires/12', undefined, 204],
    ['POST', '/documents/employees/9', { path: '/uploads/employee_docs/test.pdf', type_doc_id: 1 }, 201],
    ['PUT', '/documents/employees/9/12', { path: '/uploads/employee_docs/replacement.pdf', type_doc_id: 2 }, 200],
    ['DELETE', '/documents/employees/9/12', undefined, 204],
    ['POST', '/documents/types', { nom: 'Contrat' }, 201],
    ['PUT', '/documents/types/1', { nom: 'Contrat modifié' }, 200],
    ['DELETE', '/documents/types/1', undefined, 204],
    // Missing file reaches the upload handler only after authorization succeeds.
    ['POST', '/upload/employee-doc', {}, 400],
  ];
  for (const [method, path, body, expected] of mutations) {
    assert.equal((await call(method, path, body)).status, expected, `${method} ${path}`);
  }
  assert.ok(writes.some(({ sql, params }) => sql.startsWith('UPDATE employe_doc') && params.at(-1) === 9));
  assert.ok(writes.some(({ sql, params }) => sql.startsWith('DELETE FROM employe_doc') && params.at(-1) === 9));
  for (const column of Object.keys(flags)) {
    user = { id: 7, role: 'Employé', ...flags, [column]: 0, _currentUserValidated: true };
    const count = writes.length;
    for (const [method, path, body] of mutations) {
      assert.equal((await call(method, path, body)).status, 403, `${column}: ${method} ${path}`);
    }
    assert.equal(writes.length, count, 'denied requests must not write');
  }
  user = { id: 7, role: 'Employé', ...flags, acces_modification_employes: 0, _currentUserValidated: true };
  assert.equal((await call('GET', '/documents/employees/9')).status, 200);
  assert.equal((await call('GET', '/employees/9/salaires')).status, 200);
  user = { id: 7, role: 'ManagerPlus', acces_page_employes: 1, acces_salaires_employes: 1, _currentUserValidated: true };
  assert.equal((await call('POST', '/employees/9/salaires', { montant: 100 })).status, 201);
  assert.equal((await call('DELETE', '/employees/9/salaires/12')).status, 403);
  user = { id: 7, role: 'Employé', type_compte: 'Client', ...flags, _currentUserValidated: true };
  assert.equal((await call('POST', '/documents/employees/9', { path: 'test.pdf' })).status, 403);
  user = { id: 1, role: 'PDG', _currentUserValidated: true };
  for (const [method, path, body, expected] of mutations) {
    assert.equal((await call(method, path, body)).status, expected, `PDG: ${method} ${path}`);
  }
});
