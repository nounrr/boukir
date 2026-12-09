import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db/pool.js';
import { OPERATION_PERMISSION_COLUMNS } from '../utils/operationPermissions.js';

test('central console restricts administration to PDG and synchronizes delivery grants transactionally', async t => {
  let employee = { id: 7, role: 'Employé', nom_complet: 'Test', cin: 'TEST', acces_livraisons: 0 };
  let commits = 0, rollbacks = 0, pending;
  t.mock.method(pool, 'query', async sql => {
    if (sql.startsWith('SHOW COLUMNS FROM employees')) return [[...OPERATION_PERMISSION_COLUMNS.map(Field => ({ Field })), { Field: 'existing' }]];
    if (sql.startsWith('CREATE TABLE') || sql.startsWith('ALTER TABLE')) return [[]];
    if (sql.includes('FROM employees')) return [[{ ...employee }]];
    assert.fail(`Unexpected SQL: ${sql}`);
  });
  t.mock.method(pool, 'getConnection', async () => ({
    async beginTransaction() { pending = { ...employee }; },
    async commit() { employee = { ...pending }; commits++; },
    async rollback() { pending = undefined; rollbacks++; }, release() {},
    async query(sql, params) {
      if (sql.includes('SELECT') && sql.includes('FROM employees')) return [[{ ...pending }]];
      if (sql.startsWith('UPDATE employees')) {
        const columns = [...sql.matchAll(/(autor_\w+) = \?/g)].map(m => m[1]);
        columns.forEach((column, i) => { pending[column] = params[i]; });
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith('INSERT INTO delivery_access')) { pending.acces_livraisons = 1; return [{ affectedRows: 1 }]; }
      if (sql.startsWith('DELETE FROM delivery_access')) { pending.acces_livraisons = 0; return [{ affectedRows: 1 }]; }
      assert.fail(`Unexpected SQL: ${sql}`);
    },
  }));
  const { default: router } = await import('./page-permissions.js');
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.user = { id: 1, role: req.headers['x-role'] || 'PDG' }; next(); });
  app.use('/permissions', router);
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (permissions, role = 'PDG') => fetch(`http://127.0.0.1:${server.address().port}/permissions/7`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-role': role }, body: JSON.stringify({ permissions }) });
  assert.equal((await call({ 'delivery.access': true }, 'Employé')).status, 403);
  const result = await call({ 'delivery.access': true, 'charge_actions.charge_regler': false });
  assert.equal(result.status, 200);
  const row = await result.json();
  assert.equal(row.permissions.delivery.access, true);
  assert.equal(row.permissions.charge_actions.charge_regler, false);
  assert.equal(employee.acces_livraisons, 1);
  assert.equal(commits, 1);
  assert.equal((await call({ 'delivery.access': false })).status, 200);
  assert.equal(employee.acces_livraisons, 0);
  assert.equal((await call({ 'delivery.access': 'true' })).status, 400);
  assert.equal(rollbacks, 1);
  assert.equal(commits, 2);
});
