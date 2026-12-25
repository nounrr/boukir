// Cash withdrawals consume remise credit without settling customer debt.
export const isRemiseWithdrawal = row => String(row?.payment_group_id || '').startsWith('fond-remise-');
export async function resolveClientRemiseAccount(db, accountId, contactId) {
  if (Number(accountId) > 0) return Number(accountId);
  if (!(Number(contactId) > 0)) return null;
  const [[account]] = await db.query("SELECT id FROM client_remises WHERE contact_id=? AND type='client_abonne' ORDER BY id DESC LIMIT 1", [contactId]);
  return account?.id ?? null;
}
export function paymentDebtAmountSql(alias = '') {
  if (alias && !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(alias)) throw new Error('Invalid SQL alias');
  const p = alias ? alias + '.' : '';
  return `CASE WHEN COALESCE(${p}payment_group_id, '') LIKE 'fond-remise-%'
    THEN 0 ELSE COALESCE(${p}montant_total, 0) END`;
}

// Serialize use of the same wallet by cash withdrawals and remise payments.
export async function lockRemiseWallet(db, accountId, contactId) {
  let owner = Number(contactId) || null;
  if (Number(accountId) > 0) {
    const [[account]] = await db.query('SELECT contact_id FROM client_remises WHERE id=?', [accountId]);
    if (!account) throw Object.assign(new Error('Compte remise introuvable'), { statusCode: 404 });
    owner = Number(account.contact_id) || null;
  }
  if (owner) await db.query('SELECT id FROM contacts WHERE id=? FOR UPDATE', [owner]);
  if (Number(accountId) > 0) await db.query('SELECT id FROM client_remises WHERE id=? FOR UPDATE', [accountId]);
}
