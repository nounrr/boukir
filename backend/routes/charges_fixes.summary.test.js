import test from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db/pool.js';
import router from './charges_fixes.js';

test('fixed-charge summary accumulates prorated history, ignores future charges and propagates errors', async () => {
  const originalQuery = pool.query;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date());
  const monthEnd = new Date(`${today}T00:00:00Z`);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  const handler = router.stack.find(layer => layer.route?.path === '/summary').route.stack[0].handle;
  let status;
  let body;
  const res = { status(code) { status = code; return this; }, json(value) { body = value; } };
  try {
    pool.query = async sql => {
      assert.match(sql, /deleted_at IS NULL/);
      return [[
        { id: 1, montant_mensuel: '3100.001', date_debut: '2024-01-01', date_fin: '2024-01-31' },
        { id: 2, montant_mensuel: '3000', date_debut: '2024-04-11', date_fin: '2024-04-20' },
        { id: 3, montant_mensuel: '999', date_debut: '2999-01-01', date_fin: null },
        { id: 4, montant_mensuel: monthEnd.getUTCDate() / 1000, date_debut: today, date_fin: today },
      ]];
    };
    await handler({}, res);
    assert.equal(body.totalCumule, 4100.002);
    pool.query = async () => [[]];
    await handler({}, res);
    assert.equal(body.totalCumule, 0);
    pool.query = async () => { throw new Error('Test database failure'); };
    await handler({}, res);
    assert.equal(status, 500);
    assert.equal(body.totalCumule, undefined);
  } finally {
    pool.query = originalQuery;
    await pool.end();
  }
});
