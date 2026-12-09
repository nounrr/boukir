import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db/pool.js';

test('commercial list uses Sortie storage, filters separately, and protects BCL documents', async t => {
  const sqlCalls = [];
  t.mock.method(pool, 'query', async (sql, values = []) => {
    if (/SHOW COLUMNS|information_schema/.test(sql)) return [[{ Field: 'existing', Type: "enum('PDG','Commercial')", COLUMN_NAME: 'existing' }]];
    if (sql.startsWith('CREATE TABLE')) return [[]];
    sqlCalls.push(sql);
    if (/SELECT is_commercial FROM bons_sortie/.test(sql)) return [[{ is_commercial: Number(Number(values[0]) === 7) }]];
    if (/COUNT\(\*\) AS total/.test(sql)) return [[{ total: 1 }]];
    if (/FROM bons_sortie b/.test(sql)) {
      const commercial = sql.includes('COALESCE(b.is_commercial, 0) = 1');
      return [[{ id: commercial ? 7 : 8, is_commercial: Number(commercial), client_id: 101, montant_total: 100, statut: 'En attente', items: [] }]];
    }
    if (/FROM livraisons/.test(sql)) return [[]];
    assert.fail(`Unexpected SQL: ${sql}`);
  });
  const { default: router } = await import('./bons.js');
  const app = express();
  app.use((req, _res, next) => { req.user = { id: 1, role: req.headers['x-role'] || 'PDG' }; next(); });
  app.use(router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = (path, role = 'PDG') => fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers: { 'x-role': role } });
  const response = await request('/paged/Sortie?paymentState=commercial');
  assert.equal(response.status, 200);
  const commercial = await response.json();
  assert.equal(commercial.data[0].type, 'Sortie');
  assert.equal(commercial.data[0].numero, 'BCL07');
  assert.equal(commercial.data[0].is_commercial, 1);
  const normal = await (await request('/paged/Sortie?paymentState=normal_sortie')).json();
  assert.equal(normal.data[0].is_commercial, 0);
  assert.ok(sqlCalls.some(sql => sql.includes('COALESCE(b.is_commercial, 0) = 0')));
  assert.equal((await request('/paged/Sortie?paymentState=commercial', 'Commercial')).status, 403);
  assert.equal((await request('/Sortie/7/modification', 'ManagerPlus')).status, 403);
  const employee = await (await request('/paged/Sortie', 'ManagerPlus')).json();
  assert.equal(employee.data[0].is_commercial, 0);
});
