import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db/pool.js';

test('charge payments settle, reject overpayment, and reopen after deletion', async t => {
  const bon = { id: 7, montant_total: 100, non_paye: 1, reste: 100, montant_paye: 0, statut: 'Validé' };
  const payments = new Map();
  let sequence = 0;
  let commits = 0;
  t.mock.method(pool, 'query', async sql => sql.startsWith('SHOW COLUMNS') ? [[{ Field: 'existing' }]] : [[]]);
  t.mock.method(pool, 'getConnection', async () => ({
    async beginTransaction() {}, async commit() { commits++; }, async rollback() {}, release() {},
    async execute(sql, params) {
      if (sql.includes('FROM bons_charge WHERE id = ? FOR UPDATE')) return [[...(params[0] === bon.id ? [{ ...bon }] : [])]];
      if (sql.includes('SUM(montant)')) return [[{ paid: [...payments.values()].reduce((sum, p) => sum + p.montant, 0) }]];
      if (sql.startsWith('INSERT INTO paiement_charge_nonpaye')) {
        payments.set(++sequence, { montant: Number(params[1]), mode: params[3], author: params[5] });
        return [{ insertId: sequence }];
      }
      if (sql.startsWith('UPDATE bons_charge SET montant_paye')) {
        [bon.montant_paye, bon.reste, bon.non_paye] = params;
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith('DELETE FROM paiement_charge_nonpaye')) return [{ affectedRows: Number(payments.delete(Number(params[0]))) }];
      assert.fail(`Unexpected SQL: ${sql}`);
    },
  }));
  const { default: router, chargeSchemaReady } = await import('./charges.js');
  await chargeSchemaReady;
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.user = { id: 42, role: 'PDG' }; next(); });
  app.use('/charges', router);
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (path, method = 'POST', body = {}) => fetch(`http://127.0.0.1:${server.address().port}/charges/7${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const pay = (montant, extra = {}) => call('/paiements', 'POST', { montant, date_paiement: '2026-12-05 12:00:00', mode_paiement: 'Espèces', ...extra });
  assert.equal((await pay(101)).status, 400);
  assert.equal((await pay(10, { mode_paiement: '' })).status, 400);
  assert.equal((await pay(10, { date_paiement: 'invalid' })).status, 400);
  assert.equal(commits, 0);
  assert.equal((await pay(30)).status, 201);
  assert.equal(bon.reste, 70);
  assert.equal(bon.non_paye, 1);
  assert.equal(payments.get(1).author, 42);
  assert.equal((await pay(71)).status, 400);
  assert.equal((await pay(70, { mode_paiement: 'Virement' })).status, 201);
  assert.equal(bon.non_paye, 0);
  assert.equal(bon.reste, 0);
  assert.equal((await pay(1)).status, 400);
  assert.equal((await call('/paiements/2', 'DELETE')).status, 200);
  assert.equal(bon.non_paye, 1);
  assert.equal(bon.reste, 70);
  bon.statut = 'Annulé';
  assert.equal((await pay(70)).status, 400);
});
