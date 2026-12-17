import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import pool from '../../db/pool.js';
import { recordEcommerceOrderNotification, emitEcommerceOrderCreated } from '../../utils/ecommerceOrderNotifications.js';

test('order alerts use the checkout transaction for registered and guest orders', async t => {
  const calls = [];
  t.mock.method(pool, 'query', async () => assert.fail('Order events must use the checkout connection'));
  const checkoutConnection = { query: async (...args) => { calls.push(args); } };
  await recordEcommerceOrderNotification(checkoutConnection, 9);
  await recordEcommerceOrderNotification(checkoutConnection, 10);
  assert.deepEqual(calls.map(([, params]) => params), [[9], [10]]);
  assert.ok(calls.every(([sql]) => sql.includes('INSERT IGNORE INTO ecommerce_order_notifications')));
  assert.doesNotThrow(() => emitEcommerceOrderCreated(9), 'socket availability must not change a committed checkout result');
});

test('durable feed and per-employee receipts are restricted to ecommerce backoffice roles', async t => {
  const events = new Map([[9, { order_id: 9, order_number: 'ECO-9', total_amount: '100.50', customer_name: 'Client invité', status: 'pending', created_at: '2026-11-25 10:00:00' }]]);
  const receipts = new Set();
  let queries = 0;
  t.mock.method(pool, 'query', async (sql, params = []) => {
    queries++;
    if (sql.startsWith('CREATE TABLE')) return [[]];
    if (sql.startsWith('SELECT n.order_id')) return [[...events.values()].map(order => ({ ...order, read_at: receipts.has(`${params[0]}:${order.order_id}`) ? '2026-11-25 11:00:00' : null }))];
    if (sql.startsWith('SELECT COUNT(*)')) return [[{ unread_count: [...events.keys()].filter(id => !receipts.has(`${params[0]}:${id}`)).length }]];
    if (sql.startsWith('INSERT IGNORE INTO ecommerce_order_notification_reads')) {
      const ids = params.length > 1 ? [params[1]].filter(id => events.has(id)) : [...events.keys()];
      for (const id of ids) receipts.add(`${params[0]}:${id}`);
      return [{ affectedRows: ids.length }];
    }
    assert.fail(`Unexpected SQL: ${sql}`);
  });
  const { default: router } = await import('./orderNotifications.js');
  const users = {
    pdg: { id: 1, role: 'PDG', cin: 'A' }, driver: { id: 2, role: 'ChefChauffeur', cin: 'B' },
    contact: { id: 1, type_compte: 'Client' }, collision: { id: 1, type_compte: 'Client', role: 'PDG', cin: 'A' },
    manager: { id: 3, role: 'Manager', cin: 'C', acces_bons_ecommerce: 0 },
    managerPlus: { id: 4, role: 'ManagerPlus', cin: 'D', acces_bons_ecommerce: 0 },
    authorizedManager: { id: 5, role: 'Manager', cin: 'E', acces_bons_ecommerce: 1 },
    authorizedManagerPlus: { id: 6, role: 'ManagerPlus', cin: 'F', acces_bons_ecommerce: 1 },
    employee: { id: 7, role: 'Employé', cin: 'G', acces_bons_ecommerce: 1 },
    authorizedContact: { id: 5, role: 'Manager', cin: 'E', type_compte: 'Client', acces_bons_ecommerce: 1 },
  };
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    const user = users[req.headers['x-test-user']];
    if (user) req.user = { ...user, _currentUserValidated: true };
    next();
  }, router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await pool.end(); });
  const request = (user, path = '/', body) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: body === undefined ? 'GET' : 'POST', headers: { 'x-test-user': user, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.equal((await request('anonymous')).status, 401);
  for (const user of ['contact', 'collision', 'manager', 'managerPlus', 'employee', 'authorizedContact']) {
    assert.equal((await request(user)).status, 403);
    assert.equal((await request(user, '/read-all', {})).status, 403);
    assert.equal((await request(user, '/read', { order_id: 9 })).status, 403);
  }
  assert.equal(queries, 0);
  for (const user of ['authorizedManager', 'authorizedManagerPlus']) {
    assert.equal((await (await request(user)).json()).unread_count, 1);
    assert.equal((await request(user, '/read', { order_id: 9, employee_id: 1 })).status, 200);
    assert.equal((await (await request(user)).json()).unread_count, 0);
    assert.equal((await request(user, '/read-all', {})).status, 200);
    users[user].acces_bons_ecommerce = 0;
    assert.equal((await request(user)).status, 403, 'revoking permission denies the feed');
    assert.equal((await request(user, '/read-all', {})).status, 403);
  }
  const feed = await (await request('pdg')).json();
  assert.equal(feed.unread_count, 1);
  assert.equal(feed.orders[0].total_amount, 100.5);
  assert.equal((await request('pdg', '/read', { order_id: '9' })).status, 422);
  assert.equal((await request('pdg', '/read', { order_id: 9, employee_id: 2 })).status, 200);
  assert.equal((await (await request('pdg')).json()).unread_count, 0);
  assert.equal((await (await request('driver')).json()).unread_count, 1);
  assert.equal((await request('pdg', '/read', { order_id: 999 })).status, 200);
  assert.ok(!receipts.has('1:999'));
  assert.equal((await request('driver', '/read-all', {})).status, 200);
  assert.equal((await (await request('driver')).json()).unread_count, 0);
  events.set(10, { ...events.get(9), order_id: 10, order_number: 'ECO-10' });
  assert.equal((await (await request('driver')).json()).unread_count, 1);
});
