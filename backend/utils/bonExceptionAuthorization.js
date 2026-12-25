import { paymentDebtAmountSql } from './remiseSettlement.js';
import { clientChequeEcheancierTotalSql } from './clientEcheancier.js';
import { isOnlyBonReduction } from '../../shared/bonReduction.js';

const AUTHORIZATION_TYPES = {
  PLAFOND: 'PLAFOND',
  CLIENT_BLOQUE: 'CLIENT_BLOQUE',
  PRIX_COUT: 'PRIX_COUT',
};

// Number of bons an employee may still pass with prices below the cost price.
export const PRICE_AUTHORIZATION_COLUMN = 'bon_prix_cout_autorisations';

let priceSchemaReady;
export function ensurePriceAuthorizationSchema(db) {
  if (!priceSchemaReady) priceSchemaReady = (async () => {
    const [columns] = await db.query(`SHOW COLUMNS FROM employees LIKE '${PRICE_AUTHORIZATION_COLUMN}'`);
    if (columns.length) return;
    try { await db.query(`ALTER TABLE employees ADD COLUMN ${PRICE_AUTHORIZATION_COLUMN} INT UNSIGNED NOT NULL DEFAULT 0`); }
    catch (error) { if (error?.code !== 'ER_DUP_FIELDNAME') throw error; }
  })().catch((error) => { priceSchemaReady = null; throw error; });
  return priceSchemaReady;
}

const COUNT_COLUMNS = {
  [AUTHORIZATION_TYPES.PLAFOND]: 'bon_plafond_autorisations',
  [AUTHORIZATION_TYPES.CLIENT_BLOQUE]: 'bon_client_bloque_autorisations',
};

const EXCLUDED_STATUSES_SQL = `
  LOWER(TRIM(COALESCE(statut, ''))) NOT IN
  ('annulé','annule','supprimé','supprime','brouillon','refusé','refuse','expiré','expire')
`;

const isTrue = (value) =>
  value === true || value === 1 || value === '1' || String(value).toLowerCase() === 'true';

const positiveLimit = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};

export class BonAuthorizationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'BonAuthorizationError';
    this.statusCode = 403;
    this.code = 'BON_EXCEPTION_AUTHORIZATION_REQUIRED';
    this.details = details;
  }
}

export function bonAuthorizationErrorPayload(error) {
  return {
    code: error?.code || 'BON_EXCEPTION_AUTHORIZATION_REQUIRED',
    message: error?.message || 'Autorisation requise pour passer ce bon.',
    ...(error?.details || {}),
  };
}

export async function getClientCreditState(db, clientId, { lock = true } = {}) {
  const id = Number(clientId);
  if (!Number.isInteger(id) || id <= 0) return null;

  const [rows] = await db.query(
    `SELECT
       c.id,
       c.nom_complet,
       c.bloque,
       c.plafond,
       c.plafond_echeance,
       c.plafond_echeance_reference,
       ${clientChequeEcheancierTotalSql()} AS cheques_echeanciers,
       c.montant_garantie,
       (
         COALESCE(c.solde, 0)
         + COALESCE((SELECT SUM(montant_total) FROM bons_sortie
                     WHERE client_id = c.id AND ${EXCLUDED_STATUSES_SQL}), 0)
         + COALESCE((SELECT SUM(total_amount) FROM ecommerce_orders
                     WHERE user_id = c.id AND is_solde = 1
                       AND status IN ('pending','confirmed','processing','shipped','delivered')
                       AND LOWER(COALESCE(status, '')) NOT IN ('cancelled','refunded')), 0)
         + COALESCE((SELECT SUM(montant_total) FROM bons_charge
                     WHERE client_id = c.id AND ${EXCLUDED_STATUSES_SQL}), 0)
         - COALESCE((SELECT SUM(montant_total) FROM avoirs_charge
                     WHERE client_id = c.id AND ${EXCLUDED_STATUSES_SQL}), 0)
         - COALESCE((SELECT SUM(${paymentDebtAmountSql()}) FROM payments
                     WHERE contact_id = c.id AND type_paiement = 'Client'
                       AND LOWER(TRIM(COALESCE(statut, ''))) NOT LIKE 'annul%'
                       AND ${EXCLUDED_STATUSES_SQL}), 0)
         - COALESCE((SELECT SUM(montant_total) FROM avoirs_client
                     WHERE client_id = c.id
                       AND statut IN ('En attente','Validé','Appliqué')
                       AND ${EXCLUDED_STATUSES_SQL}), 0)
       ) AS total_cumule
     FROM contacts c
     WHERE c.id = ? AND c.deleted_at IS NULL
     LIMIT 1 ${lock ? 'FOR UPDATE' : ''}`,
    [id]
  );

  const contact = rows?.[0];
  if (!contact) return null;

  const chequesEcheanciers = Number(contact.cheques_echeanciers || 0);
  let echeanceLimit = contact.plafond_echeance == null ? null : Number(contact.plafond_echeance);
  if (echeanceLimit === 0) {
    if (contact.plafond_echeance_reference == null) {
      const reference = Math.max(0, Math.round((Number(contact.total_cumule || 0) + chequesEcheanciers) * 100) / 100);
      await db.query(
        'UPDATE contacts SET plafond_echeance_reference = ? WHERE id = ? AND plafond_echeance = 0 AND plafond_echeance_reference IS NULL',
        [reference, id]
      );
      contact.plafond_echeance_reference = reference;
    }
    echeanceLimit = Number(contact.plafond_echeance_reference);
  }

  const limits = [positiveLimit(contact.plafond), positiveLimit(contact.montant_garantie)]
    .filter((value) => value !== null);

  if (echeanceLimit !== null) limits.push(echeanceLimit - chequesEcheanciers);

  return {
    echeanceLimit,
    chequesEcheanciers,
    id: Number(contact.id),
    nom_complet: contact.nom_complet,
    blocked: isTrue(contact.bloque),
    totalCumule: Number(contact.total_cumule || 0),
    limit: limits.length ? Math.min(...limits) : null,
  };
}

export const isStatusCounted = (status) => {
  const normalized = String(status || '').trim().toLowerCase();
  return !['annulé', 'annule', 'supprimé', 'supprime', 'brouillon', 'refusé', 'refuse', 'expiré', 'expire']
    .includes(normalized);
};

/**
 * Checks exceptional-client rules and atomically reserves the employee quotas.
 * Call this inside the same transaction used to create/update the bon.
 */
export async function reserveBonExceptionAuthorizations({
  db,
  user,
  clientId,
  amount,
  bonType,
  bonId = null,
  existingBon = null,
  existingItems = null,
  items = null,
  status = null,
  freeLines = null,
  requested = false,
}) {
  const contact = await getClientCreditState(db, clientId);
  if (!contact) return { contact: null, requirements: [], consumed: [] };

  let baseTotal = contact.totalCumule;
  if (
    existingBon &&
    bonType !== 'Comptant' &&
    Number(existingBon.client_id) === Number(contact.id) &&
    isStatusCounted(existingBon.statut)
  ) {
    baseTotal -= Number(existingBon.montant_total || 0) + Number(existingBon.montant_ignorer || 0);
  }

  const projectedTotal = baseTotal + Number(amount || 0);
  let reductionOnly=false;
  if (existingBon && bonId && Array.isArray(existingItems) && Array.isArray(items)) {
    const [[storedFree]]=await db.query('SELECT items_json FROM bon_free_lines WHERE bon_type=? AND bon_id=? FOR UPDATE',[bonType,bonId]);
    const oldFree=storedFree ? (typeof storedFree.items_json==='string' ? JSON.parse(storedFree.items_json) : storedFree.items_json) : [];
    const nextFree=freeLines?.replace ? freeLines.items : oldFree;
    reductionOnly=isOnlyBonReduction({previousBon:{...existingBon,id:bonId},clientId,amount:Number(amount),
      previousItems:[...existingItems,...oldFree],items:[...items,...(nextFree || [])],status});
  }
  const requirements = [];
  if (contact.blocked) requirements.push(AUTHORIZATION_TYPES.CLIENT_BLOQUE);
  if (contact.limit !== null && projectedTotal > contact.limit && !reductionOnly) {
    requirements.push(AUTHORIZATION_TYPES.PLAFOND);
  }

  if (!requirements.length || user?.role === 'PDG') {
    return { contact, requirements, consumed: [], projectedTotal };
  }

  const employeeId = Number(user?.id);
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    throw new BonAuthorizationError('Employé non identifié.', { requirements });
  }

  const alreadyAuthorized = new Set();
  if (bonId != null) {
    const [events] = await db.query(
      `SELECT authorization_type
       FROM employee_bon_authorization_events
       WHERE bon_type = ? AND bon_id = ? AND client_id = ? AND action = 'USE'`,
      [String(bonType), Number(bonId), contact.id]
    );
    for (const event of events || []) alreadyAuthorized.add(event.authorization_type);
  }

  const toConsume = requirements.filter((type) => !alreadyAuthorized.has(type));
  if (!toConsume.length) {
    return { contact, requirements, consumed: [], projectedTotal };
  }

  const [employeeRows] = await db.query(
    `SELECT id, bon_plafond_autorisations, bon_client_bloque_autorisations
     FROM employees WHERE id = ? AND deleted_at IS NULL FOR UPDATE`,
    [employeeId]
  );
  const employee = employeeRows?.[0];
  if (!employee) {
    throw new BonAuthorizationError('Employé introuvable.', { requirements: toConsume });
  }

  const scopedRemaining = toConsume.includes(AUTHORIZATION_TYPES.PLAFOND)
    ? await getClientPlafondAuthorizationRemaining(db, employeeId, contact.id)
    : 0;

  for (const type of toConsume) {
    const column = COUNT_COLUMNS[type];
    const remaining = type === AUTHORIZATION_TYPES.PLAFOND && scopedRemaining > 0
      ? scopedRemaining
      : Number(employee[column] || 0);
    if (remaining < 1) {
      throw new BonAuthorizationError(
        type === AUTHORIZATION_TYPES.PLAFOND
          ? 'Aucune autorisation restante pour dépasser le plafond.'
          : 'Aucune autorisation restante pour un client bloqué.',
        {
          authorization_type: type,
          remaining,
          client_id: contact.id,
          client_name: contact.nom_complet,
          projected_total: projectedTotal,
          limit: contact.limit,
        }
      );
    }
  }

  if (!isTrue(requested)) {
    throw new BonAuthorizationError(
      'Ce bon nécessite une autorisation spéciale. Confirmez son utilisation.',
      { requirements: toConsume, confirmation_required: true,
        client_id: contact.id, client_name: contact.nom_complet,
        projected_total: projectedTotal, limit: contact.limit,
        plafond_echeance: contact.echeanceLimit,
        cheques_echeanciers: contact.chequesEcheanciers,
        projected_echeancier: projectedTotal + contact.chequesEcheanciers }
    );
  }

  const consumed = [];
  for (const type of toConsume) {
    if (type === AUTHORIZATION_TYPES.PLAFOND && scopedRemaining > 0) {
      const balanceAfter = scopedRemaining - 1;
      await db.query(
        'UPDATE employee_client_plafond_authorizations SET remaining = ? WHERE employee_id = ? AND client_id = ?',
        [balanceAfter, employeeId, contact.id]
      );
      consumed.push({ type, balanceAfter, quotaClientId: contact.id });
      continue;
    }
    const column = COUNT_COLUMNS[type];
    const balanceAfter = Number(employee[column]) - 1;
    await db.query(`UPDATE employees SET ${column} = ? WHERE id = ?`, [balanceAfter, employeeId]);
    employee[column] = balanceAfter;
    consumed.push({ type, balanceAfter });
  }

  return { contact, requirements, consumed, projectedTotal };
}

async function getClientPlafondAuthorizationRemaining(db, employeeId, clientId) {
  const [[quota]] = await db.query(
    'SELECT remaining FROM employee_client_plafond_authorizations WHERE employee_id = ? AND client_id = ? FOR UPDATE',
    [employeeId, clientId]
  );
  return Number(quota?.remaining || 0);
}

// Uses the same contact → employee → quota lock order as bon reservation.
export async function grantClientPlafondAuthorizations(db, { employeeId, clientId, quantity, performedBy }) {
  const [[client]] = await db.query(
    "SELECT id FROM contacts WHERE id = ? AND type = 'Client' AND deleted_at IS NULL FOR UPDATE",
    [clientId]
  );
  if (!client) throw Object.assign(new Error('Client introuvable.'), { statusCode: 404 });
  const [[employee]] = await db.query(
    'SELECT id, role FROM employees WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
    [employeeId]
  );
  if (!employee) throw Object.assign(new Error('Employé introuvable.'), { statusCode: 404 });
  if (!employee.role || employee.role === 'PDG') {
    throw Object.assign(new Error('Sélectionnez un employé avec un rôle autre que PDG.'), { statusCode: 400 });
  }

  const balanceAfter = await getClientPlafondAuthorizationRemaining(db, employeeId, clientId) + quantity;
  if (balanceAfter > 100000) {
    throw Object.assign(new Error('Le total restant ne peut pas dépasser 100000 autorisations.'), { statusCode: 400 });
  }
  await db.query(
    `INSERT INTO employee_client_plafond_authorizations (employee_id, client_id, remaining)
     VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE remaining = ?`,
    [employeeId, clientId, balanceAfter, balanceAfter]
  );
  await db.query(
    `INSERT INTO employee_bon_authorization_events
     (employee_id, authorization_type, action, quantity, balance_after, client_id, quota_client_id, performed_by)
     VALUES (?, 'PLAFOND', 'GRANT', ?, ?, ?, ?, ?)`,
    [employeeId, quantity, balanceAfter, clientId, clientId, performedBy]
  );
  return balanceAfter;
}

export async function recordBonExceptionAuthorizationUsage({
  db,
  reservation,
  user,
  bonType,
  bonId,
}) {
  for (const item of reservation?.consumed || []) {
    await db.query(
      `INSERT INTO employee_bon_authorization_events
       (employee_id, authorization_type, action, quantity, balance_after,
        bon_type, bon_id, client_id, quota_client_id, performed_by)
       VALUES (?, ?, 'USE', -1, ?, ?, ?, ?, ?, ?)`,
      [
        Number(user.id),
        item.type,
        item.balanceAfter,
        String(bonType),
        Number(bonId),
        reservation.contact?.id ?? null,
        item.quotaClientId ?? null,
        Number(user.id),
      ]
    );
  }
}

/**
 * A bon refused for its prices may pass by using one authorization granted by the PDG.
 * One authorization covers one bon, including its later modifications.
 * Returns { refusal } when it stays refused; otherwise { refusal: null, reservation }, to be
 * recorded with recordBonExceptionAuthorizationUsage once the bon id is known.
 * Call this inside the transaction that saves the bon.
 */
export async function authorizeLowPrice({ db, user, refusal, bonType, bonId = null, clientId = null, sourceBon = null, requested = false }) {
  if (!refusal) return { refusal: null, reservation: null };
  const employeeId = Number(user?.id);
  if (!refusal.authorizable || !user?.role || user.type_compte != null || !Number.isInteger(employeeId) || employeeId <= 0) {
    return { refusal, reservation: null };
  }
  for (const bon of [bonId == null ? null : { type: bonType, id: bonId }, sourceBon]) {
    if (!bon) continue;
    const [events] = await db.query(
      `SELECT id FROM employee_bon_authorization_events
       WHERE bon_type = ? AND bon_id = ? AND authorization_type = 'PRIX_COUT' AND action = 'USE' LIMIT 1`,
      [String(bon.type), Number(bon.id)]
    );
    if (events.length) return { refusal: null, reservation: null };
  }

  // Same contact → employee lock order as the plafond reservation and grant.
  const contactId = Number(clientId);
  if (Number.isInteger(contactId) && contactId > 0) await db.query('SELECT id FROM contacts WHERE id = ? FOR UPDATE', [contactId]);
  const [[employee]] = await db.query(
    `SELECT ${PRICE_AUTHORIZATION_COLUMN} AS remaining FROM employees WHERE id = ? AND deleted_at IS NULL FOR UPDATE`,
    [employeeId]
  );
  const remaining = Number(employee?.remaining || 0);
  if (remaining < 1) {
    return { refusal: { ...refusal, message: `${refusal.message} Vous n’avez pas d’autorisation restante : demandez-en une au PDG.` }, reservation: null };
  }
  if (!isTrue(requested)) {
    throw new BonAuthorizationError(refusal.message, {
      requirements: [AUTHORIZATION_TYPES.PRIX_COUT], confirmation_required: true, remaining,
    });
  }
  const balanceAfter = remaining - 1;
  await db.query(`UPDATE employees SET ${PRICE_AUTHORIZATION_COLUMN} = ? WHERE id = ?`, [balanceAfter, employeeId]);
  return {
    refusal: null,
    reservation: { contact: contactId > 0 ? { id: contactId } : null, consumed: [{ type: AUTHORIZATION_TYPES.PRIX_COUT, balanceAfter }] },
  };
}

// quantity > 0 adds bons to the employee's balance; 0 withdraws everything left.
export async function grantPriceAuthorizations(db, { employeeId, quantity, performedBy }) {
  const [[employee]] = await db.query(
    `SELECT id, role, ${PRICE_AUTHORIZATION_COLUMN} AS remaining FROM employees WHERE id = ? AND deleted_at IS NULL FOR UPDATE`,
    [employeeId]
  );
  if (!employee) throw Object.assign(new Error('Employé introuvable.'), { statusCode: 404 });
  if (!employee.role || employee.role === 'PDG') {
    throw Object.assign(new Error('Sélectionnez un employé avec un rôle autre que PDG.'), { statusCode: 400 });
  }
  const before = Number(employee.remaining || 0);
  const balanceAfter = quantity === 0 ? 0 : before + quantity;
  if (balanceAfter > 100000) {
    throw Object.assign(new Error('Le total restant ne peut pas dépasser 100000 autorisations.'), { statusCode: 400 });
  }
  if (balanceAfter === before) return balanceAfter;
  await db.query(`UPDATE employees SET ${PRICE_AUTHORIZATION_COLUMN} = ? WHERE id = ?`, [balanceAfter, employeeId]);
  await db.query(
    `INSERT INTO employee_bon_authorization_events
     (employee_id, authorization_type, action, quantity, balance_after, performed_by)
     VALUES (?, 'PRIX_COUT', ?, ?, ?, ?)`,
    [employeeId, quantity === 0 ? 'SET' : 'GRANT', balanceAfter - before, balanceAfter, performedBy]
  );
  return balanceAfter;
}

export { AUTHORIZATION_TYPES };
