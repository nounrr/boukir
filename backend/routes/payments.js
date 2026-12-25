import { isRemiseWithdrawal, paymentDebtAmountSql, lockRemiseWallet, resolveClientRemiseAccount } from '../utils/remiseSettlement.js';
import express from 'express';
import { randomUUID } from 'node:crypto';
import pool from '../db/pool.js';
import { verifyToken, requireRole, requireRoles } from '../middleware/auth.js';
import { ensurePaymentRemiseColumns, getRemisePaymentAccounts, getDirectContactRemiseInfo } from '../utils/remisePaymentAccounts.js';
import {
  assertIgnoredRemiseAvailability,
  buildIgnoredRemiseValidation,
  normalizeRemiseFlag,
  selectAuthoritativeClientAbonneAccount,
} from '../utils/paymentIgnoredRemise.js';

const router = express.Router();

ensurePaymentRemiseColumns().catch((err) => {
  console.error('ensurePaymentRemiseColumns:', err);
});

async function ensurePaymentFlagColumn() {
  try {
    const [rows] = await pool.query("SHOW COLUMNS FROM payments LIKE 'payment'");
    if (!Array.isArray(rows) || rows.length === 0) {
      await pool.query("ALTER TABLE payments ADD COLUMN payment TINYINT(1) NOT NULL DEFAULT 0 AFTER image_url");
    }
  } catch (err) {
    console.error('ensurePaymentFlagColumn:', err);
    throw err;
  }
}

ensurePaymentFlagColumn().catch((err) => {
  console.error('ensurePaymentFlagColumn init:', err);
});

async function ensurePaymentMontantIgnorerColumn() {
  try {
    const [rows] = await pool.query("SHOW COLUMNS FROM payments LIKE 'montant_ignorer'");
    if (!Array.isArray(rows) || rows.length === 0) {
      await pool.query("ALTER TABLE payments ADD COLUMN montant_ignorer DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER montant_total");
    }
  } catch (err) {
    console.error('ensurePaymentMontantIgnorerColumn:', err);
    throw err;
  }
}

ensurePaymentMontantIgnorerColumn().catch((err) => {
  console.error('ensurePaymentMontantIgnorerColumn init:', err);
});

async function ensurePaymentGroupColumn() {
  try {
    const [rows] = await pool.query("SHOW COLUMNS FROM payments LIKE 'payment_group_id'");
    if (!Array.isArray(rows) || rows.length === 0) {
      await pool.query("ALTER TABLE payments ADD COLUMN payment_group_id VARCHAR(64) NULL AFTER numero");
      await pool.query("CREATE INDEX idx_payments_group_id ON payments (payment_group_id)");
    }
  } catch (err) {
    console.error('ensurePaymentGroupColumn:', err);
    throw err;
  }
}

ensurePaymentGroupColumn().catch((err) => {
  console.error('ensurePaymentGroupColumn init:', err);
});

// date helpers
const isYMD = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isYMDTime = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s);

const toYMD = (val) => {
  if (val == null || val === '') return null;
  if (isYMD(val)) return val;
  const d = new Date(val);
  if (isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const toYMDTime = (val, withCurrentTime = true) => {
  if (val == null || val === '') return null;
  
  // Si c'est déjà au format DATETIME
  if (isYMDTime(val)) return val;
  
  // Si c'est au format datetime-local (YYYY-MM-DDTHH:MM)
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(val)) {
    const [datePart, timePart] = val.split('T');
    return `${datePart} ${timePart}:00`; // Ajouter les secondes
  }
  
  // Si c'est au format DATE (YYYY-MM-DD), ajouter l'heure
  if (isYMD(val)) {
    if (withCurrentTime) {
      const now = new Date();
      const h = String(now.getHours()).padStart(2, '0');
      const min = String(now.getMinutes()).padStart(2, '0');
      const sec = String(now.getSeconds()).padStart(2, '0');
      return `${val} ${h}:${min}:${sec}`;
    } else {
      return `${val} 00:00:00`;
    }
  }
  
  const d = new Date(val);
  if (isNaN(d.getTime())) return null;
  
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const sec = String(d.getSeconds()).padStart(2, '0');
  
  return `${y}-${m}-${day} ${h}:${min}:${sec}`;
};

const dbDateToYMDOrNull = (d) => {
  if (!d) return null;
  const s = String(d).slice(0, 10);
  if (s === '0000-00-00') return null;
  if (isYMD(s)) return s;
  const parsed = toYMD(d);
  return parsed;
};

const dbDateTimeToYMDOrNull = (d) => {
  if (!d) return null;
  // Pour les DATETIME, on retourne juste la partie date pour le frontend
  const s = String(d).slice(0, 10);
  if (s === '0000-00-00') return null;
  if (isYMD(s)) return s;
  const parsed = toYMD(d);
  return parsed;
};

// Nouvelle fonction pour retourner le DATETIME complet
const dbDateTimeToFullOrNull = (d) => {
  if (!d) return null;

  // mysql2 transforme normalement les DATETIME/TIMESTAMP en Date JavaScript.
  // Reconstruire les composantes locales restitue exactement la valeur envoyee
  // par MySQL, sans conversion UTC lors de la serialisation JSON.
  if (d instanceof Date) {
    if (Number.isNaN(d.getTime())) return null;
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    const seconds = String(d.getSeconds()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
  }

  const s = String(d);
  
  // Vérifier si c'est un DATETIME valide (YYYY-MM-DD HH:MM:SS)
  if (s.match(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)) {
    return s;
  }
  
  // Une DATE simple reste identique: ne jamais inventer une heure.
  if (s.match(/^\d{4}-\d{2}-\d{2}$/)) {
    return s;
  }
  
  // Si c'est '0000-00-00 00:00:00' ou format invalide
  if (s.startsWith('0000-00-00')) return null;
  
  return s;
};

// helper mapping
const toPayment = (r) => ({
  id: r.id,
  numero: String(r.numero ?? r.id),
  payment_group_id: r.payment_group_id || null,
  type_paiement: r.type_paiement,
  contact_id: r.contact_id,
  remise_account_id: r.remise_account_id ?? null,
  remise_account_type: r.remise_account_type ?? null,
  remise_account_name: r.remise_account_name ?? null,
  bon_id: r.bon_id,
  bon_type: r.bon_type ?? null,
  montant_total: Number(r.montant_total ?? 0),
  montant: Number(r.montant_total ?? 0),
  montant_ignorer: Number(r.montant_ignorer ?? 0),
  remise: Number(r.remise ?? 0) === 1 ? 1 : 0,
  mode_paiement: r.mode_paiement,
  date_paiement: dbDateTimeToFullOrNull(r.date_paiement), // DATETIME complet pour affichage
  designation: r.designation || '',
  notes: r.designation || '',
  date_echeance: dbDateToYMDOrNull(r.date_echeance), // DATE -> DATE
  banque: r.banque || null,
  personnel: r.personnel || null,
  code_reglement: r.code_reglement || null,
  image_url: r.image_url || null,
  payment: Number(r.payment ?? 0),
  talon_id: r.talon_id || null,
  statut: r.statut || null,
  created_by: r.created_by ?? null,
  updated_by: r.updated_by ?? null,
  created_at: dbDateTimeToFullOrNull(r.created_at),
  updated_at: dbDateTimeToFullOrNull(r.updated_at),
  date_ajout_reelle: dbDateTimeToFullOrNull(r.date_ajout_reelle),
});

const paymentPaidAmount = (payment) => Math.max(Number(payment?.montant_total || 0) || 0, 0);

// normalize statut to canonical French labels
function mapToCanonical(s) {
  if (s == null || s === '') return 'En attente';
  const low = String(s).toLowerCase();
  switch (low) {
    case 'attente':
    case 'en attente':
    case 'en_attente':
      return 'En attente';
    case 'valide':
    case 'validé':
    case 'valid':
      return 'Validé';
    case 'refuse':
    case 'refusé':
    case 'refusee':
      return 'Refusé';
    case 'annule':
    case 'annulé':
    case 'annulee':
      return 'Annulé';
    default:
      return String(s);
  }
}

function toNullableNumber(value) {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isActiveRemiseStatut(statut) {
  const canonical = mapToCanonical(statut);
  return canonical === 'En attente' || canonical === 'Validé';
}

function isActiveBalanceStatus(statut) {
  const norm = String(statut || '').toLowerCase().trim();
  return ![
    'annulé',
    'annulÃ©',
    'annule',
    'annulÃƒÂ©',
    'supprimé',
    'supprimÃ©',
    'supprime',
    'supprimÃƒÂ©',
    'brouillon',
    'refusé',
    'refusÃ©',
    'refuse',
    'refusÃƒÂ©',
    'expiré',
    'expirÃ©',
    'expire',
    'expirÃƒÂ©',
    'cancelled',
    'refunded',
  ].includes(norm);
}

const txDateMs = (value) => {
  if (!value) return 0;
  // mysql2 renvoie les DATETIME comme objets Date: ne pas passer par String()
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 0 : value.getTime();
  const d = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
};

const txSort = (a, b) => {
  const dateDiff = txDateMs(a.date) - txDateMs(b.date);
  if (dateDiff !== 0) return dateDiff;
  const kindOrder = { sale: 0, avoir: 1, payment: 2 };
  const kindDiff = (kindOrder[a.kind] ?? 9) - (kindOrder[b.kind] ?? 9);
  if (kindDiff !== 0) return kindDiff;
  return Number(a.id || 0) - Number(b.id || 0);
};

async function getRemiseAccountOrThrow(db, remiseAccountId) {
  const numericId = toNullableNumber(remiseAccountId);
  if (!numericId) {
    const error = new Error('Compte remise requis');
    error.statusCode = 400;
    throw error;
  }

  const accounts = await getRemisePaymentAccounts(db, { ids: [numericId] });
  if (!accounts.length) {
    const error = new Error('Compte remise introuvable');
    error.statusCode = 404;
    throw error;
  }

  return accounts[0];
}

async function resolveRemisePaymentInput(db, payload, currentPayment = null) {
  const modePaiement = String(payload?.mode_paiement || currentPayment?.mode_paiement || '');
  if (modePaiement !== 'Remise') {
    return {
      typePaiement: payload?.type_paiement ?? currentPayment?.type_paiement,
      contactId: Object.hasOwn(payload || {}, 'contact_id') ? toNullableNumber(payload.contact_id) : currentPayment?.contact_id ?? null,
      remiseAccountId: null,
      remiseAccountType: null,
      remiseAccountName: null,
    };
  }

  const amount = Number(payload?.montant_total ?? currentPayment?.montant_total ?? 0);
  if (!(amount > 0)) {
    const error = new Error('Montant remise invalide');
    error.statusCode = 400;
    throw error;
  }

  const rawAccountId = await resolveClientRemiseAccount(db,
    payload?.remise_account_id ?? currentPayment?.remise_account_id,
    payload?.contact_id ?? currentPayment?.contact_id);

  await lockRemiseWallet(db, rawAccountId, payload?.contact_id ?? currentPayment?.contact_id);
  if (currentPayment?.id) {
    const [[latest]] = await db.query('SELECT * FROM payments WHERE id=? FOR UPDATE', [currentPayment.id]);
    if (!latest || latest.contact_id !== currentPayment.contact_id || latest.remise_account_id !== currentPayment.remise_account_id || latest.mode_paiement !== currentPayment.mode_paiement) {
      throw Object.assign(new Error('Ce paiement a changé. Actualisez puis réessayez.'), { statusCode: 409 });
    }
    currentPayment = latest;
  }


  if (rawAccountId) {
    // Flow via client_remises (existing)
    const account = await getRemiseAccountOrThrow(db, rawAccountId);
    let allowedAmount = Number(account.available_total || 0);
    if (
      currentPayment &&
      String(currentPayment.mode_paiement || '') === 'Remise' &&
      Number(currentPayment.remise_account_id || 0) === Number(account.id) &&
      isActiveRemiseStatut(currentPayment.statut)
    ) {
      allowedAmount += Number(currentPayment.montant_total || 0);
    }
    if (amount > allowedAmount + 0.000001) {
      const error = new Error(`Montant remise supérieur au disponible (${Number(allowedAmount).toFixed(2)} DH)`);
      error.statusCode = 400;
      throw error;
    }
    return {
      typePaiement: 'Client',
      contactId: toNullableNumber(account.contact_id),
      remiseAccountId: account.id,
      remiseAccountType: account.type,
      remiseAccountName: account.nom,
    };
  }

  // Flow direct contact (contact_id sans client_remises)
  const contactId = toNullableNumber(payload?.contact_id ?? currentPayment?.contact_id);
  if (!contactId) {
    const error = new Error('Compte remise ou contact requis');
    error.statusCode = 400;
    throw error;
  }
  const info = await getDirectContactRemiseInfo(db, contactId);
  let allowedAmount = info.available;
  if (
    currentPayment &&
    String(currentPayment.mode_paiement || '') === 'Remise' &&
    !currentPayment.remise_account_id &&
    Number(currentPayment.contact_id) === contactId &&
    isActiveRemiseStatut(currentPayment.statut)
  ) {
    allowedAmount += Number(currentPayment.montant_total || 0);
  }
  if (amount > allowedAmount + 0.000001) {
    const error = new Error(`Montant remise supérieur au disponible (${Number(allowedAmount).toFixed(2)} DH)`);
    error.statusCode = 400;
    throw error;
  }
  return {
    typePaiement: 'Client',
    contactId,
    remiseAccountId: null,
    remiseAccountType: 'direct-client',
    remiseAccountName: info.nom_complet,
  };
}

async function resolveIgnoredAmountRemiseInput(db, payload, currentPayment = null) {
  const validation = buildIgnoredRemiseValidation(payload, currentPayment);
  if (validation.remise === 0 || !validation.requiresAvailability) return validation.remise;

  const linkedAccounts = await getRemisePaymentAccounts(db, { contactIds: [validation.contactId] });
  const authoritativeAccount = selectAuthoritativeClientAbonneAccount(linkedAccounts);
  const availableAmount = authoritativeAccount
    ? Number(authoritativeAccount.available_total || 0)
    : Number((await getDirectContactRemiseInfo(db, validation.contactId)).available || 0);

  assertIgnoredRemiseAvailability(validation, availableAmount);
  return validation.remise;
}

// List payments
router.get('/', verifyToken, async (req, res) => {
  try {
    await ensurePaymentRemiseColumns();
    await ensurePaymentMontantIgnorerColumn();
    await ensurePaymentGroupColumn();
    const { bon_id, bon_type, contact_id, mode_paiement, type_paiement, date_from, date_to, search } = req.query;
    const where = ["COALESCE(payment_group_id, '') NOT LIKE 'fond-remise-%'"];
    const params = [];
    if (req.user?.is_commercial_account) { where.push('created_by = ?'); params.push(Number(req.user.id)); }
    if (bon_id) { where.push('bon_id = ?'); params.push(Number(bon_id)); }
    if (bon_type) { where.push('bon_type = ?'); params.push(String(bon_type)); }
    if (contact_id) { where.push('contact_id = ?'); params.push(Number(contact_id)); }
    if (mode_paiement) { where.push('mode_paiement = ?'); params.push(String(mode_paiement)); }
    if (type_paiement) { where.push('type_paiement = ?'); params.push(String(type_paiement)); }
    if (date_from) { where.push('date_paiement >= ?'); params.push(String(date_from)); }
    if (date_to) { where.push('date_paiement <= ?'); params.push(String(date_to)); }
    if (search) {
      where.push('(CAST(id AS CHAR) LIKE ? OR CAST(contact_id AS CHAR) LIKE ? OR numero LIKE ? OR designation LIKE ? OR code_reglement LIKE ? OR CAST(bon_id AS CHAR) LIKE ? OR remise_account_name LIKE ?)');
      const s = `%${String(search)}%`;
      params.push(s, s, s, s, s, s, s);
    }
    const requestedLimit = Number.parseInt(String(req.query.limit || '5000'), 10);
    const limit = Math.max(1, Math.min(Number.isFinite(requestedLimit) ? requestedLimit : 5000, 5000));
    const sql = `SELECT * FROM payments ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`;
  const [rows] = await pool.query(sql, [...params, limit]);
  res.json(rows.map(toPayment));
  } catch (err) {
    console.error('GET /payments error:', err);
    res.status(500).json({ message: 'Internal error', detail: String(err?.sqlMessage || err?.message || err) });
  }
});

// Paginated payments list for CaissePage
router.get('/paged', verifyToken, async (req, res) => {
  try {
    await ensurePaymentRemiseColumns();
    await ensurePaymentMontantIgnorerColumn();
    await ensurePaymentGroupColumn();

    const clampInt = (value, fallback, min, max) => {
      const n = Number.parseInt(String(value ?? ''), 10);
      if (!Number.isFinite(n)) return fallback;
      return Math.max(min, Math.min(max, n));
    };

    const page = clampInt(req.query.page, 1, 1, 100000);
    const limit = clampInt(req.query.limit, 20, 1, 200);
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim();
    const chequeReference = String(req.query.cheque_reference || '').trim();
    const date = String(req.query.date || '').trim();
    const mode = String(req.query.mode || '').trim();
    const statuses = String(req.query.status || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const where = ["COALESCE(p.payment_group_id, '') NOT LIKE 'fond-remise-%'"];
    const params = [];

    if (req.user?.is_commercial_account) { where.push('p.created_by = ?'); params.push(Number(req.user.id)); }

    if (chequeReference) {
      where.push("p.mode_paiement = 'Chèque' AND p.code_reglement = ?");
      params.push(chequeReference);
    }

    if (date) {
      where.push('DATE(p.created_at) = ?');
      params.push(date);
    }

    if (mode && mode !== 'all') {
      where.push('p.mode_paiement = ?');
      params.push(mode);
    }

    if (statuses.length) {
      where.push(`p.statut IN (${statuses.map(() => '?').join(',')})`);
      params.push(...statuses);
    }

    if (search) {
      const like = `%${search}%`;
      const digits = search.replace(/\D+/g, '');
      const phoneLike = digits ? `%${digits.length > 9 ? digits.slice(-9) : digits}%` : like;
      where.push(`(
        CAST(p.id AS CHAR) LIKE ?
        OR CAST(p.contact_id AS CHAR) LIKE ?
        OR p.numero LIKE ?
        OR p.designation LIKE ?
        OR CAST(p.bon_id AS CHAR) LIKE ?
        OR CAST(p.montant_total AS CHAR) LIKE ?
        OR CAST(p.montant_ignorer AS CHAR) LIKE ?
        OR p.mode_paiement LIKE ?
        OR p.type_paiement LIKE ?
        OR p.banque LIKE ?
        OR p.personnel LIKE ?
        OR p.code_reglement LIKE ?
        OR p.remise_account_name LIKE ?
        OR CAST(c.id AS CHAR) LIKE ?
        OR c.nom_complet LIKE ?
        OR c.societe LIKE ?
        OR c.telephone LIKE ?
        OR REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(c.telephone, ''), ' ', ''), '-', ''), '.', ''), '+', '') LIKE ?
      )`);
      params.push(like, like, like, like, like, like, like, like, like, like, like, like, like, like, like, like, like, phoneLike);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const joins = 'LEFT JOIN contacts c ON c.id = p.contact_id';

    const sortBy = String(req.query.sortBy || 'id');
    const sortDir = String(req.query.sortDir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const sortMap = {
      numero: 'p.id',
      date: 'p.created_at',
      contact: 'COALESCE(p.remise_account_name, c.nom_complet)',
      montant: 'COALESCE(p.montant_total, 0)',
      montant_ignorer: 'p.montant_ignorer',
      echeance: 'COALESCE(p.date_echeance, "9999-12-31")',
      id: 'p.id',
    };
    const orderExpr = sortMap[sortBy] || sortMap.id;

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total FROM payments p ${joins} ${whereSql}`,
      params
    );
    const total = Number(countRows?.[0]?.total || 0);

    const [totalsRows] = await pool.query(
      `SELECT
         COALESCE(SUM(COALESCE(p.montant_total, 0)), 0) AS totalEncaissements,
         COALESCE(SUM(CASE WHEN p.mode_paiement = 'Espèces' THEN COALESCE(p.montant_total, 0) ELSE 0 END), 0) AS totalEspeces,
         COALESCE(SUM(CASE WHEN p.mode_paiement = 'Chèque' THEN COALESCE(p.montant_total, 0) ELSE 0 END), 0) AS totalCheques,
         COALESCE(SUM(CASE WHEN p.mode_paiement = 'Virement' THEN COALESCE(p.montant_total, 0) ELSE 0 END), 0) AS totalVirements,
         COALESCE(SUM(CASE WHEN p.mode_paiement = 'TPE' THEN COALESCE(p.montant_total, 0) ELSE 0 END), 0) AS totalTpe,
         COALESCE(SUM(CASE WHEN p.mode_paiement = 'Traite' THEN COALESCE(p.montant_total, 0) ELSE 0 END), 0) AS totalTraites,
         COALESCE(SUM(CASE WHEN p.mode_paiement = 'Remise' THEN COALESCE(p.montant_total, 0) ELSE 0 END), 0) AS totalRemises
       FROM payments p ${joins} ${whereSql}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT p.*
       FROM payments p
       ${joins}
       ${whereSql}
       ORDER BY ${orderExpr} ${sortDir}, p.id ${sortDir}
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    res.json({
      data: rows.map(toPayment),
      pagination: {
        page,
        limit,
        total,
        totalPages: total ? Math.ceil(total / limit) : 0,
      },
      totals: {
        totalEncaissements: Number(totalsRows?.[0]?.totalEncaissements || 0),
        totalEspeces: Number(totalsRows?.[0]?.totalEspeces || 0),
        totalCheques: Number(totalsRows?.[0]?.totalCheques || 0),
        totalVirements: Number(totalsRows?.[0]?.totalVirements || 0),
        totalTpe: Number(totalsRows?.[0]?.totalTpe || 0),
        totalTraites: Number(totalsRows?.[0]?.totalTraites || 0),
        totalRemises: Number(totalsRows?.[0]?.totalRemises || 0),
      },
    });
  } catch (err) {
    console.error('GET /payments/paged error:', err);
    res.status(500).json({ message: 'Internal error', detail: String(err?.sqlMessage || err?.message || err) });
  }
});

// GET /api/payments/personnel - distinct names used on cheques/traites
router.get('/personnel', verifyToken, async (_req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT DISTINCT personnel FROM payments WHERE personnel IS NOT NULL AND personnel <> '' ORDER BY personnel ASC"
    );
    const list = rows.map((r) => r.personnel).filter(Boolean);
    res.json(list);
  } catch (err) {
    console.error('GET /payments/personnel error:', err);
    res.status(500).json({ message: 'Internal error', detail: String(err?.sqlMessage || err?.message || err) });
  }
});

// GET /api/payments/:id/print-balance
// Balance historique pour le PDF caisse. Ne pas utiliser le solde actuel du contact
// pour un ancien paiement: on rejoue les mouvements jusqu'au paiement demande.
router.get('/:id/print-balance', verifyToken, async (req, res) => {
  try {
    const paymentId = Number(req.params.id);
    if (!Number.isFinite(paymentId) || paymentId <= 0) {
      return res.status(400).json({ error: 'Invalid payment id' });
    }

    const [paymentRows] = await pool.query('SELECT * FROM payments WHERE id = ? LIMIT 1', [paymentId]);
    const payment = paymentRows?.[0];
    if (!payment) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    const contactId = Number(payment.contact_id);
    if (!Number.isFinite(contactId) || contactId <= 0) {
      const amount = paymentPaidAmount(payment);
      return res.json({
        paymentId,
        contactId: null,
        contactType: payment.type_paiement || null,
        soldeAvant: 0,
        montantPaiement: amount,
        soldeApres: -amount,
      });
    }

    const [
      contactResult,
      sortiesResult,
      comptantsResult,
      commandesResult,
      sortiesVendreFournisseurResult,
      avoirsClientResult,
      avoirsFournisseurResult,
      avoirsClientVendreFournisseurResult,
      paymentsResult,
    ] = await Promise.all([
      pool.query('SELECT id, type, solde FROM contacts WHERE id = ? LIMIT 1', [contactId]),
      pool.query('SELECT id, montant_total, date_creation, created_at, statut FROM bons_sortie WHERE client_id = ?', [contactId]),
      pool.query('SELECT id, montant_total, montant_ignorer, date_creation, created_at, statut FROM bons_comptant WHERE client_id = ?', [contactId]),
      pool.query('SELECT id, montant_total, date_creation, created_at, statut FROM bons_commande WHERE fournisseur_id = ?', [contactId]),
      pool.query('SELECT id, montant_total, date_creation, created_at, statut FROM bons_sortie WHERE fournisseur_id = ? AND COALESCE(vendre_au_fournisseur, 0) = 1', [contactId]),
      pool.query('SELECT id, montant_total, date_creation, created_at, statut FROM avoirs_client WHERE client_id = ?', [contactId]),
      pool.query('SELECT id, montant_total, date_creation, created_at, statut FROM avoirs_fournisseur WHERE fournisseur_id = ?', [contactId]),
      pool.query('SELECT id, montant_total, date_creation, created_at, statut FROM avoirs_client WHERE fournisseur_id = ? AND COALESCE(vendre_au_fournisseur, 0) = 1', [contactId]),
      pool.query("SELECT id, type_paiement, contact_id, montant_total, montant_ignorer, date_paiement, created_at, statut FROM payments WHERE contact_id = ? AND COALESCE(payment_group_id, '') NOT LIKE 'fond-remise-%'", [contactId]),
    ]);

    const contact = contactResult?.[0]?.[0];
    if (!contact) {
      return res.status(404).json({ error: 'Contact not found' });
    }

    const contactType = String(contact.type || payment.type_paiement || '');
    const isClient = contactType === 'Client';
    const txs = [];
    const pushTx = (rows, kind, deltaSign, amountKey = 'montant_total', dateKey = 'date_creation') => {
      for (const row of rows || []) {
        if (!isActiveBalanceStatus(row.statut ?? row.status)) continue;
        const amount = amountKey === 'comptant_total'
          ? (Number(row.montant_total || 0) || 0) + (Number(row.montant_ignorer || 0) || 0)
          : (Number(row[amountKey] || 0) || 0);
        txs.push({
          kind,
          id: row.id,
          date: row[dateKey] || row.created_at,
          delta: deltaSign * amount,
        });
      }
    };

    if (isClient) {
      pushTx(sortiesResult[0], 'sale', 1);
      pushTx(comptantsResult[0], 'sale', 1, 'comptant_total');
      pushTx(avoirsClientResult[0], 'avoir', -1);
    } else {
      pushTx(commandesResult[0], 'sale', 1);
      pushTx(sortiesVendreFournisseurResult[0], 'sale', 1);
      pushTx(avoirsFournisseurResult[0], 'avoir', -1);
      pushTx(avoirsClientVendreFournisseurResult[0], 'avoir', -1);
    }

    for (const row of paymentsResult[0] || []) {
      if (!isActiveBalanceStatus(row.statut)) continue;
      if (String(row.type_paiement || '') !== contactType) continue;
      txs.push({
        kind: 'payment',
        id: row.id,
        date: row.date_paiement || row.created_at,
        delta: -paymentPaidAmount(row),
      });
    }

    txs.sort(txSort);
    // Impression caisse: le solde avant paiement doit être identique au "Solde cumulé"
    // du détail client (buildSoldeCumuleDetail): solde initial du contact + bons/avoirs/paiements
    // rejoués jusqu'à ce paiement.
    let solde = Number(contact.solde || 0) || 0;
    let soldeAvant = solde;
    let soldeApres = solde;
    let found = false;

    for (const tx of txs) {
      if (tx.kind === 'payment' && Number(tx.id) === paymentId) {
        soldeAvant = solde;
        solde += tx.delta;
        soldeApres = solde;
        found = true;
        break;
      }
      solde += tx.delta;
    }

    if (!found) {
      const amount = paymentPaidAmount(payment);
      soldeAvant = solde;
      soldeApres = solde - amount;
    }

    res.json({
      paymentId,
      contactId,
      contactType,
      soldeAvant: Number(soldeAvant.toFixed(3)),
      montantPaiement: paymentPaidAmount(payment),
      soldeApres: Number(soldeApres.toFixed(3)),
    });
  } catch (err) {
    console.error('GET /payments/:id/print-balance error:', err);
    res.status(500).json({ message: 'Internal error', detail: String(err?.sqlMessage || err?.message || err) });
  }
});

router.get('/:id', verifyToken, async (req, res) => {
	try {
  await ensurePaymentRemiseColumns();
  await ensurePaymentGroupColumn();
    const { id } = req.params;
		const [rows] = await pool.query('SELECT * FROM payments WHERE id = ?', [id]);
    if (!rows.length) return res.status(404).json({ message: 'Paiement introuvable' });
  res.json(toPayment(rows[0]));
  } catch (err) {
    console.error('GET /payments/:id error:', err);
    res.status(500).json({ message: 'Internal error', detail: String(err?.sqlMessage || err?.message || err) });
  }
});

// One cheque is recorded as one payment per client, in a single transaction.
// The same balance convention is used by the clients list (total_cumule > 0 is due).
async function getClientAmountDue(connection, contactId) {
  const [rows] = await connection.query(`
    SELECT COALESCE(c.solde, 0)
      + COALESCE((SELECT SUM(b.montant_total) FROM bons_sortie b WHERE b.client_id = c.id
          AND LOWER(TRIM(b.statut)) NOT IN ('annulé','annule','supprimé','supprime','brouillon','refusé','refuse','expiré','expire')), 0)
      + COALESCE((SELECT SUM(o.total_amount) FROM ecommerce_orders o WHERE o.user_id = c.id
          AND o.is_solde = 1 AND o.status IN ('pending','confirmed','processing','shipped','delivered')), 0)
      + COALESCE((SELECT SUM(b.montant_total) FROM bons_charge b WHERE b.client_id = c.id
          AND LOWER(TRIM(b.statut)) NOT IN ('annulé','annule','supprimé','supprime','brouillon','refusé','refuse','expiré','expire')), 0)
      - COALESCE((SELECT SUM(${paymentDebtAmountSql('p')}) FROM payments p WHERE p.contact_id = c.id
          AND p.type_paiement = 'Client' AND LOWER(TRIM(p.statut)) NOT LIKE 'annul%'
          AND LOWER(TRIM(p.statut)) NOT IN ('supprimé','supprime','brouillon','refusé','refuse','expiré','expire')), 0)
      - COALESCE((SELECT SUM(a.montant_total) FROM avoirs_client a WHERE a.client_id = c.id
          AND a.statut IN ('En attente','Validé','Appliqué')), 0)
      - COALESCE((SELECT SUM(a.montant_total) FROM avoirs_charge a WHERE a.client_id = c.id
          AND LOWER(TRIM(a.statut)) NOT IN ('annulé','annule','supprimé','supprime','brouillon','refusé','refuse','expiré','expire')), 0)
      AS amount_due
    FROM contacts c WHERE c.id = ? AND c.type = 'Client' AND c.deleted_at IS NULL
  `, [contactId]);
  return rows.length ? Math.round(Number(rows[0].amount_due) * 100) : null;
}

const chequeAmountCents = (value) => {
  const amount = Number(value);
  const scaled = amount * 100;
  const rounded = Math.round(scaled);
  return Number.isFinite(amount) && Number.isSafeInteger(rounded) &&
    Math.abs(scaled - rounded) < 0.000001 ? rounded : NaN;
};

router.post('/multi-client-cheque', verifyToken, async (req, res) => {
  const { montant_total, allocations, code_reglement, date_paiement, date_echeance,
    banque, personnel, designation, image_url } = req.body || {};
  const totalCents = chequeAmountCents(montant_total);
  const reference = String(code_reglement || '').trim();
  const paymentDate = toYMDTime(date_paiement, true);
  const dueDate = date_echeance ? toYMD(date_echeance) : null;
  if (!Array.isArray(allocations) || allocations.length < 2 || allocations.length > 100 ||
      !reference || reference.length > 100 || !paymentDate || (date_echeance && !dueDate) ||
      String(banque || '').length > 100 || String(personnel || '').length > 100 ||
      String(designation || '').length > 255 ||
      !Number.isSafeInteger(totalCents) || totalCents <= 0) {
    return res.status(400).json({ message: 'Chèque, date, référence et au moins deux clients valides requis' });
  }
  const lines = allocations.map((line) => ({
    contactId: Number(line?.contact_id),
    amountCents: chequeAmountCents(line?.montant),
  }));
  if (lines.some((line) => !Number.isSafeInteger(line.contactId) || line.contactId <= 0 ||
      !Number.isSafeInteger(line.amountCents) || line.amountCents <= 0) ||
      new Set(lines.map((line) => line.contactId)).size !== lines.length ||
      lines.reduce((sum, line) => sum + line.amountCents, 0) !== totalCents) {
    return res.status(400).json({ message: 'La répartition doit correspondre exactement au montant du chèque' });
  }

  let connection;
  try {
    await ensurePaymentRemiseColumns();
    await ensurePaymentMontantIgnorerColumn();
    await ensurePaymentFlagColumn();
    await ensurePaymentGroupColumn();
    connection = await pool.getConnection();
    await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();
    const ids = lines.map((line) => line.contactId).sort((a, b) => a - b);
    const [contacts] = await connection.query(
      `SELECT id FROM contacts WHERE id IN (${ids.map(() => '?').join(',')})
       AND type = 'Client' AND deleted_at IS NULL ORDER BY id FOR UPDATE`, ids);
    if (contacts.length !== ids.length) {
      const error = new Error('Un client sélectionné est introuvable');
      error.statusCode = 400;
      throw error;
    }
    for (const line of lines) {
      const dueCents = await getClientAmountDue(connection, line.contactId);
      if (dueCents === null || line.amountCents > dueCents) {
        const error = new Error(`Le montant attribué au client ${line.contactId} dépasse son solde à payer`);
        error.statusCode = 409;
        throw error;
      }
    }
    const groupId = randomUUID();
    const created = [];
    for (const line of lines) {
      const [result] = await connection.query(`
        INSERT INTO payments
          (numero, payment_group_id, type_paiement, contact_id, montant_total, montant_ignorer,
           remise, mode_paiement, date_paiement, designation, date_echeance, banque, personnel,
           code_reglement, image_url, payment, statut, created_by, created_at, date_ajout_reelle)
        VALUES ('', ?, 'Client', ?, ?, 0, 0, 'Chèque', ?, ?, ?, ?, ?, ?, ?, 0, 'En attente', ?, ?, ?)
      `, [groupId, line.contactId, line.amountCents / 100, paymentDate,
        designation || null, dueDate, banque || null, personnel || null, reference,
        image_url || null, req.user.id, paymentDate, paymentDate]);
      await connection.query('UPDATE payments SET numero = CAST(id AS CHAR) WHERE id = ?', [result.insertId]);
      created.push(result.insertId);
    }
    const [payments] = await connection.query(
      `SELECT * FROM payments WHERE id IN (${created.map(() => '?').join(',')}) ORDER BY id`, created);
    await connection.commit();
    res.status(201).json({ payment_group_id: groupId, payments: payments.map(toPayment) });
  } catch (error) {
    if (connection) await connection.rollback();
    res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : 'Erreur lors de la répartition du chèque' });
  } finally {
    connection?.release();
  }
});

router.post('/', verifyToken, async (req, res) => {
	try {
    await ensurePaymentRemiseColumns();
    await ensurePaymentFlagColumn();
    await ensurePaymentMontantIgnorerColumn();
    await ensurePaymentGroupColumn();
    const {
      type_paiement = 'Client',
			contact_id,
      bon_id = null,
			bon_type = null,
      montant_total,
      montant_ignorer = 0,
      remise = 0,
			mode_paiement,
			date_paiement,
      designation = null,
      date_echeance = null,
      banque = null,
      personnel = null,
      code_reglement = null,
      image_url = null,
      payment = 0,
      talon_id = null,
      created_by = null,
      remise_account_id = null,
      payment_group_id = null,
  } = req.body;

    const connection = await pool.getConnection();

    try {
      await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();

      // normalize statut to canonical French labels and default to 'En attente'
      const rawStatut = req.body && Object.hasOwn(req.body, 'statut') ? req.body.statut : undefined;
      const statut = mapToCanonical(rawStatut);

      // Nettoyer les valeurs pour éviter les erreurs "Out of range"
      const cleanBonId = bon_id ? Number(bon_id) : null;
      const cleanBonType = bon_type != null && String(bon_type).trim() !== '' ? String(bon_type).trim() : null;
      const cleanTalonId = talon_id ? Number(talon_id) : null;
      const cleanPayment = Number(payment) === 1 ? 1 : 0;
      const cleanMontantIgnorer = Number.isFinite(Number(montant_ignorer)) ? Number(montant_ignorer) : 0;
      const cleanRemise = normalizeRemiseFlag(remise);
      if (String(payment_group_id || '').startsWith('fond-remise-')) throw Object.assign(new Error('Utilisez le bon de sortie remise.'), { statusCode: 400 });
      const cleanPaymentGroupId = payment_group_id != null && String(payment_group_id).trim() !== '' ? String(payment_group_id).trim().slice(0, 64) : null;
      const cleanDatePaiement = toYMDTime(date_paiement, true);
      const cleanDateEcheance = toYMD(date_echeance);

      if (!cleanDatePaiement) {
        await connection.rollback();
        connection.release();
        return res.status(400).json({ message: 'Date de paiement invalide', detail: String(date_paiement) });
      }

      const allowedAll = ['En attente','Validé','Refusé','Annulé'];
      const allowedEmployee = ['En attente','Annulé'];
      const userRole = (req.user && req.user.role) ? String(req.user.role).toLowerCase() : '';
      const allowed = (userRole === 'employe' || userRole === 'user') ? allowedEmployee : allowedAll;
      if (!allowed.includes(statut)) {
        await connection.rollback();
        connection.release();
        return res.status(403).json({ message: 'Statut non autorisé pour votre rôle' });
      }

      const remiseFields = await resolveRemisePaymentInput(connection, {
        type_paiement,
        contact_id,
        montant_total,
        mode_paiement,
        remise_account_id,
      });
      await resolveIgnoredAmountRemiseInput(connection, {
        type_paiement: remiseFields.typePaiement,
        contact_id: remiseFields.contactId,
        montant_ignorer: cleanMontantIgnorer,
        mode_paiement,
        remise: cleanRemise,
        statut,
      });

      // Règle métier : les trois dates d'un paiement sont identiques et
      // date_paiement est la valeur de référence, y compris pour un paiement
      // rattaché à un bon.
      const createdAtValue = cleanDatePaiement;
      const dateAjoutReelleValue = cleanDatePaiement;

      const [result] = await connection.query(
      `INSERT INTO payments
        (numero, payment_group_id, type_paiement, contact_id, remise_account_id, remise_account_type, remise_account_name, bon_id, bon_type, montant_total, montant_ignorer, remise, mode_paiement, date_paiement, designation,
         date_echeance, banque, personnel, code_reglement, image_url, payment, talon_id, statut, created_by, created_at, date_ajout_reelle)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ['', cleanPaymentGroupId, remiseFields.typePaiement, remiseFields.contactId, remiseFields.remiseAccountId, remiseFields.remiseAccountType, remiseFields.remiseAccountName, cleanBonId, cleanBonType, montant_total, cleanMontantIgnorer, cleanRemise, mode_paiement, cleanDatePaiement, designation,
        cleanDateEcheance, banque, personnel, code_reglement, image_url, cleanPayment, cleanTalonId, statut, created_by, createdAtValue, dateAjoutReelleValue]
    );
      await connection.query('UPDATE payments SET numero = CAST(id AS CHAR) WHERE id = ?', [result.insertId]);
      const [rows] = await connection.query('SELECT * FROM payments WHERE id = ?', [result.insertId]);
    
      console.log('✅ Paiement créé ID:', result.insertId);
      console.log('📊 created_at enregistré:', rows[0].created_at);
      console.log('📊 date_ajout_reelle enregistré:', rows[0].date_ajout_reelle);
      await connection.commit();
      connection.release();
    
      res.status(201).json(toPayment(rows[0]));
    } catch (innerError) {
      await connection.rollback();
      connection.release();
      throw innerError;
    }
  } catch (err) {
    console.error('POST /payments error:', err);
    const statusCode = err?.statusCode || 500;
    res.status(statusCode).json({ message: statusCode === 500 ? 'Internal error' : err?.message, detail: String(err?.sqlMessage || err?.message || err) });
  }
});

router.patch('/:id/client-history-amount', requireRoles('PDG', 'ManagerPlus', 'Manager'), async (req, res, next) => {
  const id = Number(req.params.id);
  const { clientId, amount, expectedAmount, expectedStatus } = req.body || {};
  if (![id, clientId].every(value => Number.isSafeInteger(value) && value > 0)
    || typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0
    || amount > 9999999999.99 || Number(amount.toFixed(2)) !== amount
    || typeof expectedAmount !== 'number' || !Number.isFinite(expectedAmount)
    || !['En attente', 'Validé'].includes(expectedStatus)) {
    return res.status(400).json({ message: 'Saisissez un montant de paiement positif avec au maximum deux décimales.' });
  }

  let connection;
  try {
    await ensurePaymentRemiseColumns();
    await ensurePaymentMontantIgnorerColumn();
    await ensurePaymentGroupColumn();
    connection = await pool.getConnection();
    await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();

    const [[payment]] = await connection.execute(
      "SELECT p.* FROM payments p JOIN contacts c ON c.id = p.contact_id AND c.type = 'Client' AND c.deleted_at IS NULL"
      + " WHERE p.id = ? AND p.contact_id = ? AND p.type_paiement = 'Client' FOR UPDATE",
      [id, clientId],
    );
    if (!payment) throw Object.assign(new Error('Paiement introuvable pour ce client.'), { statusCode: 404 });
    const status = mapToCanonical(payment.statut);
    if (status === 'Validé' && req.user.role === 'Manager') {
      throw Object.assign(new Error('Le PDG ou un ManagerPlus peut corriger un paiement validé.'), { statusCode: 403 });
    }
    if (status !== expectedStatus || Number(payment.montant_total) !== expectedAmount) {
      throw Object.assign(new Error('Le paiement a changé depuis son affichage. Actualisez la fiche.'), { statusCode: 409 });
    }
    if (String(payment.payment_group_id || '').startsWith('comptant-remise-')) {
      throw Object.assign(new Error('Ce paiement est calculé depuis son bon comptant.'), { statusCode: 409 });
    }
    if (payment.mode_paiement === 'Chèque' && payment.payment_group_id && payment.code_reglement) {
      const [siblings] = await connection.execute(
        "SELECT id FROM payments WHERE payment_group_id = ? AND mode_paiement = 'Chèque'"
        + ' AND code_reglement = ? AND contact_id <> ? LIMIT 1',
        [payment.payment_group_id, payment.code_reglement, clientId],
      );
      if (siblings.length) {
        throw Object.assign(new Error('Ce chèque est réparti entre plusieurs clients. Corrigez sa répartition ensemble.'), { statusCode: 409 });
      }
    }

    if (amount < Number(payment.montant_ignorer || 0)) {
      throw Object.assign(new Error('Le montant ne peut pas être inférieur au montant ignoré.'), { statusCode: 400 });
    }
    if (amount !== expectedAmount) {
      await resolveRemisePaymentInput(connection, { ...payment, montant_total: amount }, payment);
      await connection.execute(
        'UPDATE payments SET montant_total = ?, updated_by = ?, updated_at = NOW() WHERE id = ?',
        [amount, req.user.id, id],
      );
    }
    await connection.commit();
    res.json({ montant_total: amount });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    next(error);
  } finally {
    connection?.release();
  }
});

router.put('/:id', verifyToken, async (req, res) => {
	try {
    await ensurePaymentRemiseColumns();
    await ensurePaymentFlagColumn();
    await ensurePaymentMontantIgnorerColumn();
    await ensurePaymentGroupColumn();
    const { id } = req.params;
    const data = req.body || {};
    const [currentRows] = await pool.query('SELECT * FROM payments WHERE id = ?', [id]);
    if (!currentRows.length) return res.status(404).json({ message: 'Paiement introuvable' });
    const currentPayment = currentRows[0];
    if (isRemiseWithdrawal(currentPayment) || isRemiseWithdrawal(data)) return res.status(400).json({ message: 'Modifiez la sortie remise depuis le fond de caisse.' });
    // Normalize possible date fields upfront
    if (Object.hasOwn(data, 'date_paiement')) {
      data.date_paiement = toYMDTime(data.date_paiement, true); // DATETIME avec heure actuelle
      if (!data.date_paiement) {
        return res.status(400).json({ message: 'Date de paiement invalide', detail: String(req.body?.date_paiement) });
      }
    }
    if (Object.hasOwn(data, 'date_echeance')) {
      const de = toYMD(data.date_echeance); // DATE simple
      data.date_echeance = de; // null allowed
    }
    if (Object.hasOwn(data, 'payment')) {
      data.payment = Number(data.payment) === 1 ? 1 : 0;
    }
    if (Object.hasOwn(data, 'montant_ignorer')) {
      data.montant_ignorer = Number.isFinite(Number(data.montant_ignorer)) ? Number(data.montant_ignorer) : 0;
    }
    if (Object.hasOwn(data, 'remise')) {
      data.remise = normalizeRemiseFlag(data.remise);
    }
    // Validate statut if provided according to user role and normalize to canonical label
    const allowedAllPut = ['En attente','Validé','Refusé','Annulé'];
    const allowedEmployeePut = ['En attente','Annulé'];
    const userRole = (req.user && req.user.role) ? String(req.user.role).toLowerCase() : '';
    if (Object.hasOwn(data, 'statut')) {
      const canonical = mapToCanonical(data.statut);
      const allowedPut = (userRole === 'employe' || userRole === 'user') ? allowedEmployeePut : allowedAllPut;
      if (!allowedPut.includes(canonical)) {
        return res.status(403).json({ message: 'Statut non autorisé pour votre rôle' });
      }
      data.statut = canonical;
    }

    const connection = await pool.getConnection();
    try {
      await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();
      const remiseFields = await resolveRemisePaymentInput(connection, {
        ...currentPayment,
        ...data,
      }, currentPayment);
      data.type_paiement = remiseFields.typePaiement;
      data.contact_id = remiseFields.contactId;
      data.remise_account_id = remiseFields.remiseAccountId;
      data.remise_account_type = remiseFields.remiseAccountType;
      data.remise_account_name = remiseFields.remiseAccountName;
      data.remise = await resolveIgnoredAmountRemiseInput(connection, {
        ...currentPayment,
        ...data,
      }, currentPayment);

      const fields = [
        'payment_group_id','type_paiement','contact_id','remise_account_id','remise_account_type','remise_account_name','bon_id','bon_type','montant_total','montant_ignorer','remise','mode_paiement','date_paiement','designation',
        'date_echeance','banque','personnel','code_reglement','image_url','payment','talon_id','statut','updated_by'
      ];
      const setParts = [];
		  const values = [];
      for (const f of fields) {
        if (Object.hasOwn(data, f)) {
          setParts.push(`${f} = ?`);
          values.push(data[f]);
        }
      }
      if (Object.hasOwn(data, 'date_paiement')) {
        setParts.push('created_at = ?', 'date_ajout_reelle = ?');
        values.push(data.date_paiement, data.date_paiement);
      }
      if (!setParts.length) {
        await connection.rollback();
        connection.release();
        return res.status(400).json({ message: 'Aucune donnée à mettre à jour' });
      }
		  values.push(id);
      await connection.query(`UPDATE payments SET ${setParts.join(', ')} WHERE id = ?`, values);
		  const [rows] = await connection.query('SELECT * FROM payments WHERE id = ?', [id]);
      await connection.commit();
      connection.release();
      res.json(toPayment(rows[0]));
    } catch (innerError) {
      await connection.rollback();
      connection.release();
      throw innerError;
    }
  } catch (err) {
    console.error('PUT /payments/:id error:', err);
    const statusCode = err?.statusCode || 500;
    res.status(statusCode).json({ message: statusCode === 500 ? 'Internal error' : err?.message, detail: String(err?.sqlMessage || err?.message || err) });
  }
});

// PATCH /payments/:id/statut - change only the statut (role-validated)
router.patch('/:id/statut', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { statut } = req.body;
    if (!Object.hasOwn(req.body, 'statut')) return res.status(400).json({ message: 'Statut requis' });
    const canonical = mapToCanonical(statut);

    const allowedAll = ['En attente','Validé','Refusé','Annulé'];
    const allowedEmployee = ['En attente','Annulé'];
    const userRole = (req.user && req.user.role) ? String(req.user.role).toLowerCase() : '';
    const allowed = (userRole === 'employe' || userRole === 'user') ? allowedEmployee : allowedAll;
    if (!allowed.includes(canonical)) {
      return res.status(403).json({ message: 'Statut non autorisé pour votre rôle' });
    }

    await ensurePaymentRemiseColumns();
    const connection = await pool.getConnection();
    try {
      await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();
      const [[initial]] = await connection.query('SELECT * FROM payments WHERE id = ?', [id]);
      if (!initial) throw Object.assign(new Error('Paiement introuvable'), { statusCode: 404 });
      if (isRemiseWithdrawal(initial)) throw Object.assign(new Error('Annulez la sortie remise depuis le fond de caisse.'), { statusCode: 400 });
      if (initial.mode_paiement === 'Remise') await lockRemiseWallet(connection, initial.remise_account_id, initial.contact_id);
      const [[current]] = await connection.query('SELECT * FROM payments WHERE id = ? FOR UPDATE', [id]);
      if (current.mode_paiement === 'Remise' && isActiveRemiseStatut(canonical)) await resolveRemisePaymentInput(connection, current, current);
      await resolveIgnoredAmountRemiseInput(connection, { ...current, statut: canonical }, current);
      await connection.query('UPDATE payments SET statut = ?, updated_at = NOW() WHERE id = ?', [canonical, id]);
      const [[row]] = await connection.query('SELECT * FROM payments WHERE id = ?', [id]);
      await connection.commit();
      res.json({ success: true, data: toPayment(row) });
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }

  } catch (err) {
    console.error('PATCH /payments/:id/statut error:', err);
    const statusCode = err?.statusCode || 500;
    res.status(statusCode).json({ message: statusCode === 500 ? 'Internal error' : err?.message, detail: String(err?.sqlMessage || err?.message || err) });
  }
});


// PATCH /payments/reorder - Réorganiser l'ordre d'affichage en modifiant date_paiement
router.patch('/reorder', verifyToken, async (req, res) => {
  try {
    const { contactId, paymentOrders } = req.body;
    
    if (!contactId) {
      return res.status(400).json({ message: 'contact_id requis' });
    }
    
    if (!Array.isArray(paymentOrders) || paymentOrders.length === 0) {
      return res.status(400).json({ message: 'paymentOrders doit être un tableau non vide' });
    }
    
    const connection = await pool.getConnection();
    
    try {
      await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();
      
      // Mettre à jour date_paiement pour changer l'ordre d'affichage
      for (const item of paymentOrders) {
        const { id, newDate } = item;
        
        if (!id || !newDate) {
          throw new Error('Chaque item doit avoir id et newDate');
        }
        
        // Mettre à jour date_paiement pour l'ordre d'affichage
        const normalizedDate = toYMDTime(newDate, false);
        if (!normalizedDate) {
          throw new Error(`Date de paiement invalide pour le paiement ${id}`);
        }
        await connection.query(
          `UPDATE payments
           SET date_paiement = ?, created_at = ?, date_ajout_reelle = ?, updated_at = NOW()
           WHERE id = ? AND contact_id = ?`,
          [normalizedDate, normalizedDate, normalizedDate, id, contactId]
        );
      }
      
      await connection.commit();
      
      res.json({ 
        success: true, 
        message: 'Ordre des paiements mis à jour'
      });
      
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    
  } catch (err) {
    console.error('PATCH /payments/reorder error:', err);
    res.status(500).json({ 
      message: 'Erreur lors de la réorganisation', 
      detail: String(err?.message || err) 
    });
  }
});

// Delete payment (PDG only)
router.delete('/:id', verifyToken, requireRole('PDG'), async (req, res) => {
  const { id } = req.params;
  const [rows] = await pool.query('SELECT id, payment_group_id FROM payments WHERE id = ?', [id]);
  if (!rows.length) return res.status(404).json({ message: 'Paiement introuvable' });
  if (isRemiseWithdrawal(rows[0])) return res.status(400).json({ message: 'Supprimez la sortie remise depuis le fond de caisse.' });
		await pool.query('DELETE FROM payments WHERE id = ?', [id]);
  res.json({ success: true, id: Number(id) });
});

export default router;
