import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import pool from '../db/pool.js';
import router from './adminServiceRequests.js';

async function withServer(user, query, run) {
  const original = pool.query;
  const calls = [];
  pool.query = async (sql, params) => { calls.push({ sql, params }); return query(sql, params); };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/requests', router);
  app.use((error, _req, res, _next) => res.status(500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`, calls); }
  finally { await new Promise((resolve) => server.close(resolve)); pool.query = original; }
}

const post = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('notifications: clients et employés sans rôle de gestion ne lisent ni ne marquent les événements', async () => {
  for (const user of [{ id: 7, type_compte: 'Client' }, { id: 7, role: 'Employé' }]) {
    await withServer(user, () => { throw new Error('DB interdite'); }, async (url, calls) => {
      assert.equal((await fetch(`${url}/requests/activity`)).status, 403);
      assert.equal((await fetch(`${url}/requests/activity/read`, post({ source: 'request', id: 1 }))).status, 403);
      assert.equal((await fetch(`${url}/requests/activity/read-all`, post({}))).status, 403);
      assert.equal(calls.length, 0);
    });
  }
});

test('notifications: chaque gestionnaire reçoit les créations, statuts et comptes rendus avec son propre compteur', async () => {
  for (const role of ['PDG', 'Manager', 'ManagerPlus']) {
    await withServer({ id: 12, role }, async (sql, params) => {
      assert.deepEqual(params, [12, 12]);
      if (sql.includes('COUNT(*)')) return [[{ unread_count: '73' }]];
      return [[
        { source: 'request', id: '5', request_id: '51', event_type: 'CREATED', old_value: null, new_value: '{"request_number":"SRV-51"}' },
        { source: 'intervention', id: '5', request_id: '51', event_type: 'ReportUpdated', new_value: '{"maalem_observations":"Fuite persistante","incomplete_reason":"Pièce manquante"}' },
      ]];
    }, async (url) => {
      const response = await fetch(`${url}/requests/activity`);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.unread_count, 73);
      assert.equal(body.events[0].request_id, 51);
      assert.equal(body.events[1].new_value.incomplete_reason, 'Pièce manquante');
      assert.notEqual(body.events[0].source, body.events[1].source);
    });
  }
});

test('notifications: un accusé de lecture reste lié à son auteur, sa source et son événement', async () => {
  await withServer({ id: 23, role: 'Manager' }, async (_sql, params) => {
    assert.deepEqual(params, [23, 23, 23, 'intervention', 91]);
    return [{ affectedRows: 1 }];
  }, async (url) => {
    const response = await fetch(`${url}/requests/activity/read`, post({ source: 'intervention', id: 91, employee_id: 99 }));
    assert.equal(response.status, 200);
  });
});

test('notifications: validation des identifiants avant tout accès à la base', async () => {
  await withServer({ id: 23, role: 'Manager' }, () => { throw new Error('DB interdite'); }, async (url, calls) => {
    for (const value of [{ source: 'other', id: 1 }, { source: 'request', id: -1 }, { source: 'request', id: '1' }]) {
      assert.equal((await fetch(`${url}/requests/activity/read`, post(value))).status, 422);
    }
    assert.equal(calls.length, 0);
  });
});
