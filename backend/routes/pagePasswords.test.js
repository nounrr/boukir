import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import bcrypt from 'bcryptjs';
import { createPagePasswordRouter } from './pagePasswords.js';

test('personal page passwords are separate, isolated, configurable and throttled', async () => {
  const accounts = new Map([[1, { id: 1, password: await bcrypt.hash('account-pdg', 4) }], [2, { id: 2, password: await bcrypt.hash('account-two', 4) }], [3, { id: 3, password: await bcrypt.hash('account-three', 4) }]]);
  const passwords = new Map(), attempts = new Map();
  const db = { async query(sql, args = []) {
    const query = sql.trim().replace(/\s+/g, ' ');
    if (query.startsWith('CREATE TABLE')) return [{}];
    if (query.startsWith('SELECT id, password FROM employees')) return [[accounts.get(Number(args[0]))].filter(Boolean)];
    if (query.startsWith('SELECT password_hash')) return [[passwords.has(Number(args[0])) ? { password_hash: passwords.get(Number(args[0])) } : null].filter(Boolean)];
    if (query.startsWith('SELECT attempt_count')) return [[{ attempt_count: attempts.get(Number(args[0])) || 0 }]];
    if (query.startsWith('INSERT INTO employee_page_password_attempts')) { attempts.set(Number(args[0]), (attempts.get(Number(args[0])) || 0) + 1); return [{ affectedRows: 1 }]; }
    if (query.startsWith('DELETE FROM employee_page_password_attempts')) { attempts.delete(Number(args[0])); return [{ affectedRows: 1 }]; }
    if (query.startsWith('INSERT IGNORE INTO employee_page_passwords')) {
      if (passwords.has(Number(args[0]))) return [{ affectedRows: 0 }];
      passwords.set(Number(args[0]), args[1]); return [{ affectedRows: 1 }];
    }
    if (query.startsWith('INSERT INTO employee_page_passwords')) { passwords.set(Number(args[0]), args[1]); return [{ affectedRows: 1 }]; }
    if (query.startsWith('UPDATE employee_page_passwords')) {
      if (passwords.get(Number(args[2])) !== args[3]) return [{ affectedRows: 0 }];
      passwords.set(Number(args[2]), args[0]); return [{ affectedRows: 1 }];
    }
    throw new Error('Unexpected SQL: ' + query);
  } };
  const app = express(); app.use(express.json());
  app.use('/password', createPagePasswordRouter({ db, hashRounds: 4, authorize(req, res, next) {
    const id = Number(req.headers['x-test-employee']);
    if (!accounts.has(id)) return res.status(401).json({ message: 'Unauthorized' });
    req.user = { id, cin: 'test-' + id, role: id === 1 ? 'PDG' : 'Employé' }; next();
  }, passwordPolicy(req, res, next) { next(); } }));
  app.use((error, req, res, next) => { res.status(500).json({ message: error.message }); });
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const request = async (id, path, body, method = 'POST') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/password${path}`, { method: body ? method : 'GET', headers: { 'Content-Type': 'application/json', 'x-test-employee': String(id) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  };
  const change = (id, password, extra = {}) => request(id, '/change', { new_password: password, confirm_password: password, ...extra });
  const reset = (actor, id, password) => request(actor, `/employees/${id}`, { new_password: password, confirm_password: password }, 'PUT');
  try {
    assert.equal((await request(0, '/status')).status, 401);
    assert.deepEqual((await request(2, '/status')).data, { configured: false });
    assert.equal((await request(2, '/verify', { password: 'account-two' })).status, 409);
    assert.equal((await change(2, 'account-two', { account_password: 'account-two' })).status, 400);
    assert.equal((await change(2, 'access-two', { account_password: 'wrong' })).status, 401);
    assert.equal((await change(2, 'access-two', { account_password: 'account-two' })).status, 200);
    assert.notEqual(passwords.get(2), 'access-two');
    assert.equal((await request(2, '/verify', { password: 'account-two' })).status, 401);
    assert.equal((await request(2, '/verify', { password: 'access-two' })).status, 200);
    assert.equal((await change(2, 'wrong-reset', { current_password: 'account-two', account_password: 'account-two' })).status, 401, 'Account password cannot replace the access password after setup');
    assert.equal((await change(3, 'access-three', { account_password: 'account-three' })).status, 200);
    assert.equal((await request(3, '/verify', { password: 'access-two' })).status, 401);
    const thirdHash = passwords.get(3);
    assert.equal((await change(2, 'access-two-new', { current_password: 'access-two' })).status, 200);
    assert.equal((await request(2, '/verify', { password: 'access-two' })).status, 401);
    assert.equal((await request(2, '/verify', { password: 'access-two-new' })).status, 200);
    assert.equal((await reset(2, 3, 'reset-other')).status, 403);
    assert.equal((await reset(1, 2, 'reset-by-pdg')).status, 200);
    assert.equal(passwords.get(3), thirdHash);
    assert.equal((await reset(1, 99, 'missing-user')).status, 404);
    assert.equal((await reset(1, 2, 'account-two')).status, 400);
    assert.equal((await reset(1, 2, 'é'.repeat(40))).status, 400);
    assert.equal((await request(2, '/change', { new_password: 'new-access', confirm_password: 'different', current_password: 'reset-by-pdg' })).status, 400);
    for (let i = 0; i < 5; i++) assert.equal((await request(2, '/verify', { password: 'bad-access' })).status, 401);
    assert.equal((await request(2, '/verify', { password: 'reset-by-pdg' })).status, 429);
    assert.equal((await reset(1, 2, 'unlocked-access')).status, 200);
    assert.equal((await request(2, '/verify', { password: 'unlocked-access' })).status, 200);
    assert.equal(await bcrypt.compare('account-two', accounts.get(2).password), true, 'Login password must remain unchanged');
    assert.equal((await request(3, '/verify', { password: 'access-three' })).status, 200);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
