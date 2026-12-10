import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import jwt from 'jsonwebtoken';
import { io as createClient } from 'socket.io-client';
import pool from '../db/pool.js';
import { initializeSocketServer } from './socketServer.js';

test('ecommerce socket room admits only the PDG, driver and explicitly authorized managers', async t => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'ecommerce-notification-test-secret-32-characters';
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret; });
  const employees = new Map([
    [1, { id: 1, role: 'PDG' }], [2, { id: 2, role: 'ChefChauffeur' }],
    [3, { id: 3, role: 'Manager', acces_bons_ecommerce: 1 }],
    [4, { id: 4, role: 'ManagerPlus', acces_bons_ecommerce: 1 }],
    [5, { id: 5, role: 'Manager', acces_bons_ecommerce: 0 }],
    [6, { id: 6, role: 'ManagerPlus', acces_bons_ecommerce: 0 }],
    [7, { id: 7, role: 'Employé', acces_bons_ecommerce: 1 }],
  ]);
  t.mock.method(pool, 'getConnection', async () => ({
    async query(sql, params) {
      if (sql.startsWith('SHOW')) return [[{ Field: 'acces_bons_ecommerce' }]];
      const employee = employees.get(Number(params[0]));
      if (sql.startsWith('SELECT id, nom_complet, role FROM employees')) {
        return [[{ id: employee.id, role: employee.role, nom_complet: 'Test' }]];
      }
      if (sql.startsWith('SELECT role, acces_bons_ecommerce')) return [[employee]];
      assert.fail('Unexpected query: ' + sql);
    }, release() {},
  }));
  const server = createServer();
  const io = initializeSocketServer(server);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const clients = [];
  t.after(async () => { for (const client of clients) client.disconnect(); await new Promise(resolve => io.close(resolve)); await pool.end(); });
  const connect = async (id, extra = {}) => {
    const employee = employees.get(id);
    const token = jwt.sign({ id, role: employee.role, cin: 'TEST', ...extra }, process.env.JWT_SECRET);
    const client = createClient('http://127.0.0.1:' + server.address().port, { auth: { token }, transports: ['websocket'], reconnection: false });
    clients.push(client);
    await new Promise((resolve, reject) => { client.once('connect', resolve); client.once('connect_error', reject); });
    return client;
  };
  const room = () => io.sockets.adapter.rooms.get('ecommerce-order-notifications');
  for (const id of employees.keys()) {
    const client = await connect(id);
    assert.equal(room()?.has(client.id) || false, id <= 4, 'employee ' + id);
  }
  const customer = await connect(1, { type_compte: 'Client' });
  assert.equal(room().has(customer.id), false, 'customer/employee id collision cannot subscribe');
  employees.get(3).acces_bons_ecommerce = 0;
  const revoked = await connect(3, { role: 'PDG' });
  assert.equal(room().has(revoked.id), false, 'the database role and revoked grant override an older token');
});
