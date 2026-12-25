import assert from 'node:assert/strict';
import test from 'node:test';
import pool from '../db/pool.js';
import { OPERATION_PERMISSION_COLUMNS } from '../utils/operationPermissions.js';
import { loginEmployee } from './auth.js';

test('an active employee lockout returns a retry delay before any account lookup', async t => {
  t.after(() => pool.end());
  t.mock.method(pool, 'query', async sql => {
    const statement = sql.trim();
    if (statement.startsWith('SHOW COLUMNS')) {
      return [[{ Field: 'present' }, ...OPERATION_PERMISSION_COLUMNS.map(Field => ({ Field }))]];
    }
    if (statement.startsWith('CREATE TABLE IF NOT EXISTS employee_login_attempts') ||
        statement.startsWith('DELETE FROM employee_login_attempts WHERE reset_at')) return [[]];
    if (statement.startsWith('SELECT attempt_count AS count')) {
      return [[{ count: 5, resetAt: new Date(Date.now() + 60_000) }]];
    }
    assert.fail('Unexpected database access during lockout');
  });
  t.mock.method(pool, 'execute', () => assert.fail('No account lookup expected'));
  const response = {
    set(name, value) { this[name] = value; },
    status(value) { this.code = value; return this; },
    json(body) { this.body = body; },
  };
  await loginEmployee(
    { ip: '127.0.0.1', body: { cin: 'TEST-LOCKED', password: 'unused' } },
    response, error => { throw error; },
  );
  assert.equal(response.code, 429);
  assert.ok(Number(response['Retry-After']) > 0 && Number(response['Retry-After']) <= 60);
  assert.deepEqual(response.body, { message: 'Trop de tentatives. Réessayez plus tard.' });
});
