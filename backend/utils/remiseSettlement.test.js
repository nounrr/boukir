import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { paymentDebtAmountSql, isRemiseWithdrawal, lockRemiseWallet } from './remiseSettlement.js';
import { buildContactLedger } from './contactLedger.js';

test('remise payments settle debt while a cash withdrawal never settles debt or appears in customer movements', () => {
  const payments = [
    { id: 1, montant_total: 40, mode_paiement: 'Espèces', statut: 'Validé' },
    { id: 2, montant_total: 30, mode_paiement: 'Remise', statut: 'Validé' },
    { id: 3, montant_total: 20, mode_paiement: 'Remise', statut: 'Validé', payment_group_id: 'fond-remise-9' },
  ];
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE payments(montant_total REAL, payment_group_id TEXT)');
    for (const row of payments) db.prepare('INSERT INTO payments VALUES(?,?)').run(row.montant_total, row.payment_group_id ?? null);
    assert.equal(db.prepare(`SELECT SUM(${paymentDebtAmountSql('p')}) total FROM payments p`).get().total, 70);
    const result = buildContactLedger({ id: 1, solde: 100 }, { payments }, [], { ledger: 'client' });
    assert.deepEqual(result.payments.map(row => row.id).sort(), [1, 2]);
    assert.equal(isRemiseWithdrawal(payments[2]), true);
    assert.equal(isRemiseWithdrawal(payments[1]), false);
  } finally { db.close(); }
});

test('linked remise accounts and direct payments serialize through the same contact lock', async () => {
  const calls = [];
  const db = { query: async (sql, args) => {
    calls.push([sql, args]);
    return sql.startsWith('SELECT contact_id') ? [[{ contact_id: 7 }]] : [[{ id: 7 }]];
  } };
  await lockRemiseWallet(db, 3, null);
  await lockRemiseWallet(db, null, 7);
  assert.deepEqual(calls.filter(([sql]) => sql.includes('FROM contacts')).map(([, args]) => args), [[7], [7]]);
  assert.ok(calls[1][0].endsWith('FOR UPDATE'));
  assert.ok(calls[2][0].includes('FROM client_remises') && calls[2][0].endsWith('FOR UPDATE'));
  await assert.rejects(() => lockRemiseWallet({ query: async () => [[]] }, 999, null), { statusCode: 404 });
});
