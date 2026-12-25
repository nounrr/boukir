// Dated, signed statement of one customer's remise wallet.
// The deltas follow the same rules as getDirectContactRemiseInfo / getRemisePaymentAccounts,
// so that their sum is the balance shown to the customer.
const DATE = expr => `DATE_FORMAT(${expr}, '%Y-%m-%d %H:%i:%s')`;
const NOT_CANCELLED = alias => `LOWER(COALESCE(${alias}.statut, '')) NOT LIKE 'annul%' AND LOWER(COALESCE(${alias}.statut, '')) <> 'avoir'`;
const BON_REMISE = `SUM(COALESCE(i.quantite, 0) * CASE
  WHEN COALESCE(i.remise_montant, 0) <> 0 THEN i.remise_montant
  ELSE COALESCE(i.prix_unitaire, 0) * COALESCE(i.remise_pourcentage, 0) / 100 END)`;
const ACTIVE = ['En attente', 'Validé'];

export const isActiveRemiseStatus = statut => ACTIVE.includes(statut);

async function optionalRows(db, sql, params) {
  try {
    const [rows] = await db.query(sql, params);
    return rows;
  } catch (error) {
    if (error?.code === 'ER_NO_SUCH_TABLE') return [];
    throw error;
  }
}

export async function getRemiseHistory(db, contactId, accountId = null) {
  const bonOwner = alias => accountId
    ? `((COALESCE(${alias}.remise_is_client, 1) = 1 OR ${alias}.remise_id IS NULL) AND ${alias}.client_id = ?
        OR COALESCE(${alias}.remise_is_client, 1) = 0 AND ${alias}.remise_id = ?)`
    : `(COALESCE(${alias}.remise_is_client, 1) = 1 OR ${alias}.remise_id IS NULL) AND ${alias}.client_id = ?`;
  const ownerParams = accountId ? [contactId, accountId] : [contactId];
  const bons = (table, items, key, prefix, operation) => db.query(`SELECT CONCAT('${operation}-', b.id) id, '${operation}' operation,
      CONCAT('${prefix}', LPAD(b.id, 2, '0')) bon_numero, ${DATE('b.date_creation')} date_paiement,
      ${BON_REMISE} montant_total, b.statut, NULL designation, NULL created_by_name
    FROM ${table} b JOIN ${items} i ON i.${key} = b.id
    WHERE ${NOT_CANCELLED('b')} AND ${bonOwner('b')}
    GROUP BY b.id HAVING montant_total <> 0`, ownerParams).then(([rows]) => rows);
  // Manual remise lines: a negative line is a remise already handed to the customer.
  const manual = (table, owner, prefix) => optionalRows(db, `SELECT CONCAT('${prefix}-', r.id) id, 'bon_remise' operation,
      CONCAT('${prefix}-', r.id) bon_numero, ${DATE('r.created_at')} date_paiement,
      r.qte * r.prix_remise montant_total, r.statut, NULL designation, NULL created_by_name
    FROM ${table} r WHERE r.${owner} = ? AND r.qte * r.prix_remise <> 0`, [accountId ?? contactId]);

  const walletPayments = accountId
    ? "(p.mode_paiement = 'Remise' AND p.remise_account_id = ?)"
    : "(p.mode_paiement = 'Remise' AND p.remise_account_id IS NULL AND p.contact_id = ?)";
  const [sorties, comptants, payments, ...others] = await Promise.all([
    bons('bons_sortie', 'sortie_items', 'bon_sortie_id', 'SOR', 'bon_sortie'),
    bons('bons_comptant', 'comptant_items', 'bon_comptant_id', 'COM', 'bon_comptant'),
    db.query(`SELECT p.id, CASE WHEN p.payment_group_id LIKE 'fond-remise-%' THEN 'sortie' ELSE 'paiement' END operation,
        CASE WHEN p.payment_group_id LIKE 'fond-remise-%' THEN CONCAT('SRM-', e.id) ELSE CONCAT('PAY-', p.numero) END bon_numero,
        ${DATE('p.date_paiement')} date_paiement,
        CASE WHEN p.mode_paiement = 'Remise' THEN p.montant_total ELSE p.montant_ignorer END montant_total,
        p.statut, p.designation, e.created_by_name
      FROM payments p LEFT JOIN fond_caisse_entries e ON p.payment_group_id = CONCAT('fond-remise-', e.id)
      WHERE ${walletPayments}
        OR (p.contact_id = ? AND p.remise = 1 AND p.mode_paiement <> 'Remise' AND p.montant_ignorer > 0)`,
    [accountId ?? contactId, contactId]).then(([rows]) => rows),
    ...(accountId
      ? [manual('item_remises', 'client_remise_id', 'REM'),
        db.query(`SELECT CONCAT('ecommerce-', o.id) id, 'ecommerce' operation, o.order_number bon_numero,
            ${DATE('o.created_at')} date_paiement, o.remise_earned_amount montant_total, o.status statut,
            NULL designation, NULL created_by_name
          FROM ecommerce_orders o WHERE o.user_id = ? AND o.remise_earned_amount <> 0`, [contactId]).then(([rows]) => rows)]
      : [manual('ancien_remises_abonne', 'contact_id', 'ANC'), manual('remise_contact_items', 'contact_id', 'REM')]),
  ]);

  return [...sorties, ...comptants, ...payments, ...others.flat()].map(row => {
    const amount = Number(row.montant_total || 0);
    const spends = row.operation === 'sortie' || row.operation === 'paiement';
    const active = spends ? isActiveRemiseStatus(row.statut) : !String(row.statut || '').toLowerCase().startsWith('annul');
    return { ...row, montant_total: Math.abs(amount), delta: active ? (spends ? -amount : amount) : 0 };
  }).sort((a, b) => String(b.date_paiement).localeCompare(String(a.date_paiement)) || String(b.id).localeCompare(String(a.id), undefined, { numeric: true }));
}
