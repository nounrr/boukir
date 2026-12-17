import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pool from '../db/pool.js';
import { projetCredentialVersion } from '../utils/projetPasswords.js';

test('project unlock uses employee login and revokes old sessions after password or role changes', async t => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'project-login-password-test-secret-at-least-32';
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret; });
  const accounts = new Map([
    [1, { id: 1, role: 'PDG', password: await bcrypt.hash('pdg-login', 4), acces_projets: 1 }],
    [2, { id: 2, role: 'Commercial', password: await bcrypt.hash('employee-login', 4), acces_projets: 1 }],
  ]);
  const projectHash = await bcrypt.hash('separate-project-code', 4);
  let writes = 0;
  t.mock.method(pool, 'query', async (sql, args = []) => {
    if (sql.startsWith('SHOW COLUMNS')) return [[{ Field: 'existing' }]];
    if (sql.includes('FROM employees WHERE id')) return [[accounts.get(Number(args[0]))].filter(Boolean)];
    if (sql.includes('LEFT JOIN projets_user_passwords')) {
      assert.equal(Number(args[0]), 1, 'non-PDG must not read an old shared or personal project code');
      return [[{ password_hash: projectHash, personal: 0 }]];
    }
    if (sql.includes('FROM projets p')) return [[]];
    if (sql.startsWith('UPDATE') || sql.startsWith('INSERT')) { writes++; return [{ affectedRows: 1 }]; }
    assert.fail(`Unexpected SQL: ${sql}`);
  });
  const { default: router } = await import('./projets.js');
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    const account = accounts.get(Number(req.headers['x-employee'] || 2));
    req.user = { ...account, cin: `test-${account.id}`, _currentUserValidated: true };
    next();
  });
  app.use('/projets', router);
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = (path, body, token, employee = 2) => fetch(`http://127.0.0.1:${server.address().port}/projets${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'x-employee': String(employee), ...(token ? { 'x-projets-token': token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  assert.deepEqual(await (await request('/access')).json(), { allowed: true, configured: true, canManagePassword: false, passwordMode: 'login' });
  assert.equal((await request('/access/unlock', { password: 'separate-project-code' })).status, 401);
  const unlocked = await request('/access/unlock', { password: 'employee-login' });
  assert.equal(unlocked.status, 200);
  const { token } = await unlocked.json();
  assert.equal(jwt.decode(token).password_source, 'login');
  assert.equal((await request('/', undefined, token)).status, 200);
  const legacy = jwt.sign({ sub: '2', scope: 'projets', password_version: projetCredentialVersion(accounts.get(2).password) }, process.env.JWT_SECRET, { audience: 'projets', expiresIn: '5m' });
  assert.equal((await request('/', undefined, legacy)).status, 423);
  accounts.get(2).password = await bcrypt.hash('employee-new-login', 4);
  assert.equal((await request('/', undefined, token)).status, 423);
  assert.equal((await request('/access/unlock', { password: 'employee-login' })).status, 401);
  const renewed = await request('/access/unlock', { password: 'employee-new-login' });
  assert.equal(renewed.status, 200);
  const renewedToken = (await renewed.json()).token;
  assert.equal((await request('/', undefined, renewedToken)).status, 200);
  assert.equal((await request('/access/change-password', { current_password: 'employee-new-login', new_password: 'custom-code' }, renewedToken)).status, 403);
  accounts.get(2).acces_projets = 0;
  assert.equal((await request('/', undefined, renewedToken)).status, 403, 'valid login never grants a page permission');
  assert.equal((await request('/access/unlock', { password: 'pdg-login' }, undefined, 1)).status, 401);
  const pdgUnlock = await request('/access/unlock', { password: 'separate-project-code' }, undefined, 1);
  assert.equal(pdgUnlock.status, 200);
  const pdgToken = (await pdgUnlock.json()).token;
  assert.equal((await request('/access/change-password', { current_password: 'separate-project-code', new_password: 'pdg-login' }, pdgToken, 1)).status, 400);
  assert.equal(writes, 0, 'unification never copies or changes password records');
});
