import express from 'express';
import { lockRemiseWallet, resolveClientRemiseAccount } from '../utils/remiseSettlement.js';
import { chargeSchemaReady } from './charges.js';
import pool from '../db/pool.js';
import { ensurePaymentRemiseColumns, getDirectContactRemiseInfo, getRemisePaymentAccounts } from '../utils/remisePaymentAccounts.js';
import { requireRole, verifyToken } from '../middleware/auth.js';
import {
  ensureFondCaissePermissionSchema,
  normalizeFondCaissePermissions,
  parseStrictFondCaissePermissions,
} from '../utils/fondCaissePermissions.js';

const router = express.Router();

router.use(verifyToken);
router.use(async (_req, _res, next) => {
  try {
    await chargeSchemaReady;
    await ensureFondCaissePermissionSchema();
    next();
  } catch (error) { next(error); }
});

// ==================== PERMISSIONS ====================
// Accessible à tout employé connecté : sert au front pour afficher soit la
// page complète (PDG), soit le formulaire d'ouverture seul, soit rien.
router.get('/permissions/me', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(normalizeFondCaissePermissions(req.user));
});

router.get('/permissions', requireRole('PDG'), async (_req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, nom_complet, cin, role, acces_ouverture_fond_caisse
       FROM employees
       WHERE deleted_at IS NULL
       ORDER BY FIELD(role, 'PDG', 'ManagerPlus', 'Manager'), nom_complet ASC, id ASC`
    );
    res.set('Cache-Control', 'no-store');
    res.json(rows.map((employee) => ({
      id: Number(employee.id),
      nom_complet: employee.nom_complet,
      cin: employee.cin,
      role: employee.role,
      ...normalizeFondCaissePermissions(employee),
      verrouille: employee.role === 'PDG',
    })));
  } catch (err) { next(err); }
});

router.put('/permissions/:id(\\d+)', requireRole('PDG'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const parsed = parseStrictFondCaissePermissions(req.body);
    if (!parsed.valid) return res.status(400).json({ message: parsed.error });

    const [rows] = await pool.query(
      'SELECT id, nom_complet, cin, role FROM employees WHERE id = ? AND deleted_at IS NULL LIMIT 1',
      [id]
    );
    const employee = rows[0];
    if (!employee) return res.status(404).json({ message: 'Employé introuvable' });
    if (employee.role === 'PDG') {
      return res.status(400).json({ message: 'Le PDG est toujours autorisé.' });
    }

    const { ouverture } = parsed.permissions;
    await pool.query(
      `UPDATE employees
       SET acces_ouverture_fond_caisse = ?, updated_by = ?, updated_at = NOW()
       WHERE id = ? AND deleted_at IS NULL`,
      [ouverture ? 1 : 0, req.user.id, id]
    );

    res.set('Cache-Control', 'no-store');
    res.json({ ...employee, ouverture, gestion: false, verrouille: false });
  } catch (err) { next(err); }
});

// ==================== GARDE GLOBALE ====================
// Le PDG (gestion) accède à tout. Un employé autorisé "ouverture" ne peut
// que créer le fond initial de la caisse : aucune lecture des entrées,
// mouvements, détails ni coffre.
router.use((req, res, next) => {
  const permissions = normalizeFondCaissePermissions(req.user);
  if (permissions.gestion) return next();
  const isOpeningOnly =
    req.method === 'POST'
    && req.path === '/entries'
    && String(req.body?.entryType || 'caisse_initial').trim() === 'caisse_initial';
  if (permissions.ouverture && isOpeningOnly) return next();
  return res.status(403).json({
    message: permissions.ouverture
      ? 'Vous êtes autorisé uniquement à saisir le fond initial de la caisse.'
      : 'Accès au fond de caisse réservé au PDG.',
  });
});

const isIsoDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));

const parseDateRange = (req) => {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const dateFrom = isIsoDate(req.query?.dateFrom) ? String(req.query.dateFrom) : today;
  const dateTo = isIsoDate(req.query?.dateTo) ? String(req.query.dateTo) : dateFrom;
  return dateFrom <= dateTo ? { dateFrom, dateTo } : { dateFrom: dateTo, dateTo: dateFrom };
};

const toNumber = (value) => Number(value || 0);
const netAmountSql = (amountExpr, ignoredAmountExpr) =>
  `GREATEST(COALESCE(${amountExpr}, 0) - COALESCE(${ignoredAmountExpr}, 0), 0)`;
const paddedReferenceIdSql = (idExpr) =>
  `LPAD(CAST(${idExpr} AS CHAR), GREATEST(CHAR_LENGTH(CAST(${idExpr} AS CHAR)), 4), '0')`;
const bonComptantPaymentNetSql = (paymentAlias = 'p', bonAlias = 'bc') => `
  CASE
    WHEN NOT EXISTS (
      SELECT 1
        FROM paiement_boncomptant_nonpaye pbcnp_next
       WHERE pbcnp_next.bon_comptant_id = ${paymentAlias}.bon_comptant_id
         AND LOWER(COALESCE(pbcnp_next.statut, '')) NOT LIKE 'annul%'
         AND (
           pbcnp_next.created_at > ${paymentAlias}.created_at
           OR (
             pbcnp_next.created_at = ${paymentAlias}.created_at
             AND pbcnp_next.id > ${paymentAlias}.id
           )
         )
    )
      THEN GREATEST(COALESCE(${paymentAlias}.montant, 0) - COALESCE(${bonAlias}.montant_ignorer, 0), 0)
    ELSE COALESCE(${paymentAlias}.montant, 0)
  END
`;
const paymentIncludedInCaisseSql = (paymentAlias = 'p') => `
            AND (
              COALESCE(${paymentAlias}.bon_type, '') <> 'Comptant'
            )
            AND LOWER(TRIM(COALESCE(${paymentAlias}.mode_paiement, ''))) NOT IN ('remise', 'virement', 'tpe')`;
const bonComptantPaymentCaisseDateSql = (paymentAlias = 'p') =>
  `${paymentAlias}.created_at`;
const afterLatestCaisseStartSql = (dateTimeExpr) => `
            AND (
              NOT EXISTS (
                SELECT 1
                  FROM fond_caisse_entries fci_start
                 WHERE fci_start.jour = DATE(${dateTimeExpr})
                   AND fci_start.entry_type = 'caisse_initial'
              )
              OR ${dateTimeExpr} >= (
                SELECT fci_start.opened_at
                  FROM fond_caisse_entries fci_start
                 WHERE fci_start.jour = DATE(${dateTimeExpr})
                   AND fci_start.entry_type = 'caisse_initial'
                 ORDER BY fci_start.opened_at DESC, fci_start.id DESC
                 LIMIT 1
              )
            )`;
const afterLatestCoffreStartSql = (dateTimeExpr) => `
            AND (
              NOT EXISTS (
                SELECT 1
                  FROM coffre cof_start
                 WHERE cof_start.jour = DATE(${dateTimeExpr})
                   AND cof_start.entry_type = 'coffre_initial'
              )
              OR ${dateTimeExpr} >= (
                SELECT cof_start.opened_at
                  FROM coffre cof_start
                 WHERE cof_start.jour = DATE(${dateTimeExpr})
                   AND cof_start.entry_type = 'coffre_initial'
                 ORDER BY cof_start.opened_at DESC, cof_start.id DESC
                 LIMIT 1
              )
            )`;

const emptyMovementRows = [];
const FOND_CAISSE_START_DATE = '2000-01-01';

async function ensureFondCaisseEntriesTable(db = pool) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS fond_caisse_entries (
      id INT NOT NULL AUTO_INCREMENT,
      montant DECIMAL(12,2) NOT NULL DEFAULT 0,
      entry_type VARCHAR(50) NOT NULL DEFAULT 'caisse_initial',
      note VARCHAR(255) NULL,
      mode_paiement VARCHAR(30) NOT NULL DEFAULT 'Espece',
      opened_at DATETIME NOT NULL,
      jour DATE NOT NULL,
      created_by INT NULL,
      created_by_name VARCHAR(255) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_fond_caisse_entries_jour (jour),
      KEY idx_fond_caisse_entries_created_by (created_by)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  try {
    const [typeCols] = await db.query("SHOW COLUMNS FROM fond_caisse_entries LIKE 'entry_type'");
    if (!Array.isArray(typeCols) || typeCols.length === 0) {
      await db.query("ALTER TABLE fond_caisse_entries ADD COLUMN entry_type VARCHAR(50) NOT NULL DEFAULT 'caisse_initial' AFTER montant");
    }
  } catch (error) {
    console.error('ensureFondCaisseEntriesTable entry_type:', error);
  }

  try {
    const [noteCols] = await db.query("SHOW COLUMNS FROM fond_caisse_entries LIKE 'note'");
    if (!Array.isArray(noteCols) || noteCols.length === 0) {
      await db.query("ALTER TABLE fond_caisse_entries ADD COLUMN note VARCHAR(255) NULL AFTER entry_type");
    }
  } catch (error) {
    console.error('ensureFondCaisseEntriesTable note:', error);
  }

  try {
    const [modeCols] = await db.query("SHOW COLUMNS FROM fond_caisse_entries LIKE 'mode_paiement'");
    if (!Array.isArray(modeCols) || modeCols.length === 0) {
      await db.query("ALTER TABLE fond_caisse_entries ADD COLUMN mode_paiement VARCHAR(30) NOT NULL DEFAULT 'Espece' AFTER note");
    }
  } catch (error) {
    console.error('ensureFondCaisseEntriesTable mode_paiement:', error);
  }
}

async function ensureCoffreTable(db = pool) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS coffre (
      id INT NOT NULL AUTO_INCREMENT,
      montant DECIMAL(12,2) NOT NULL DEFAULT 0,
      entry_type VARCHAR(50) NOT NULL DEFAULT 'coffre_initial',
      note VARCHAR(255) NULL,
      mode_paiement VARCHAR(30) NOT NULL DEFAULT 'Espece',
      opened_at DATETIME NOT NULL,
      jour DATE NOT NULL,
      fond_caisse_entry_id INT NULL,
      created_by INT NULL,
      created_by_name VARCHAR(255) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_coffre_fond_caisse_entry_id (fond_caisse_entry_id),
      KEY idx_coffre_jour (jour),
      KEY idx_coffre_entry_type_jour (entry_type, jour),
      KEY idx_coffre_created_by (created_by)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  try {
    const [noteCols] = await db.query("SHOW COLUMNS FROM coffre LIKE 'note'");
    if (!Array.isArray(noteCols) || noteCols.length === 0) {
      await db.query("ALTER TABLE coffre ADD COLUMN note VARCHAR(255) NULL AFTER entry_type");
    }
  } catch (error) {
    console.error('ensureCoffreTable note:', error);
  }

  try {
    const [modeCols] = await db.query("SHOW COLUMNS FROM coffre LIKE 'mode_paiement'");
    if (!Array.isArray(modeCols) || modeCols.length === 0) {
      await db.query("ALTER TABLE coffre ADD COLUMN mode_paiement VARCHAR(30) NOT NULL DEFAULT 'Espece' AFTER note");
    }
  } catch (error) {
    console.error('ensureCoffreTable mode_paiement:', error);
  }
}

async function ensureMontantIgnorerColumns(db = pool) {
  try {
    const [paymentCols] = await db.query("SHOW COLUMNS FROM payments LIKE 'montant_ignorer'");
    if (!Array.isArray(paymentCols) || paymentCols.length === 0) {
      await db.query("ALTER TABLE payments ADD COLUMN montant_ignorer DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER montant_total");
    }
  } catch (error) {
    if (error?.code !== 'ER_NO_SUCH_TABLE') {
      console.error('ensureMontantIgnorerColumns payments:', error);
    }
  }

  try {
    const [comptantCols] = await db.query("SHOW COLUMNS FROM bons_comptant LIKE 'montant_ignorer'");
    if (!Array.isArray(comptantCols) || comptantCols.length === 0) {
      await db.query("ALTER TABLE bons_comptant ADD COLUMN montant_ignorer DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER montant_total");
    }
  } catch (error) {
    if (error?.code !== 'ER_NO_SUCH_TABLE') {
      console.error('ensureMontantIgnorerColumns bons_comptant:', error);
    }
  }

  const [comptantModeCols] = await db.query("SHOW COLUMNS FROM bons_comptant LIKE 'mode_paiement'");
  if (!Array.isArray(comptantModeCols) || comptantModeCols.length === 0) {
    try {
      await db.query("ALTER TABLE bons_comptant ADD COLUMN mode_paiement VARCHAR(30) NOT NULL DEFAULT 'Espèces' AFTER montant_ignorer");
    } catch (error) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }
  }

  try {
    const [resteCols] = await db.query("SHOW COLUMNS FROM bons_comptant LIKE 'reste'");
    if (!Array.isArray(resteCols) || resteCols.length === 0) {
      await db.query("ALTER TABLE bons_comptant ADD COLUMN reste DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER montant_ignorer");
    }
  } catch (error) {
    if (error?.code !== 'ER_NO_SUCH_TABLE') {
      console.error('ensureMontantIgnorerColumns bons_comptant reste:', error);
    }
  }

  try {
    const [nonPayeCols] = await db.query("SHOW COLUMNS FROM bons_comptant LIKE 'non_paye'");
    if (!Array.isArray(nonPayeCols) || nonPayeCols.length === 0) {
      await db.query("ALTER TABLE bons_comptant ADD COLUMN non_paye TINYINT(1) NOT NULL DEFAULT 0 AFTER reste");
    }
  } catch (error) {
    if (error?.code !== 'ER_NO_SUCH_TABLE') {
      console.error('ensureMontantIgnorerColumns bons_comptant non_paye:', error);
    }
  }

  try {
    const [modeCols] = await db.query("SHOW COLUMNS FROM paiement_boncomptant_nonpaye LIKE 'mode_paiement'");
    if (!modeCols.length) {
      await db.query("ALTER TABLE paiement_boncomptant_nonpaye ADD COLUMN mode_paiement VARCHAR(30) NULL AFTER date_paiement");
    }
  } catch (error) {
    if (!['ER_NO_SUCH_TABLE', 'ER_DUP_FIELDNAME'].includes(error?.code)) throw error;
  }

  try {
    const [paymentBonCols] = await db.query("SHOW COLUMNS FROM paiement_boncomptant_nonpaye LIKE 'statut'");
    if (!Array.isArray(paymentBonCols) || paymentBonCols.length === 0) {
      await db.query("ALTER TABLE paiement_boncomptant_nonpaye ADD COLUMN statut VARCHAR(50) NOT NULL DEFAULT 'Validé' AFTER note");
    }
  } catch (error) {
    if (error?.code !== 'ER_NO_SUCH_TABLE') {
      console.error('ensureMontantIgnorerColumns paiement_boncomptant_nonpaye statut:', error);
    }
  }
}

async function ensurePaymentGroupColumn(db = pool) {
  try {
    const [cols] = await db.query("SHOW COLUMNS FROM payments LIKE 'payment_group_id'");
    if (!Array.isArray(cols) || cols.length === 0) {
      await db.query("ALTER TABLE payments ADD COLUMN payment_group_id VARCHAR(64) NULL AFTER numero");
    }
    try {
      await db.query("CREATE INDEX idx_payments_group_id ON payments (payment_group_id)");
    } catch (error) {
      if (error?.code !== 'ER_DUP_KEYNAME') throw error;
    }
  } catch (error) {
    if (error?.code !== 'ER_NO_SUCH_TABLE') {
      console.error('ensurePaymentGroupColumn:', error);
    }
  }
}

ensureFondCaisseEntriesTable().catch((error) => {
  console.error('ensureFondCaisseEntriesTable:', error);
});
ensureCoffreTable().catch((error) => {
  console.error('ensureCoffreTable:', error);
});
ensureMontantIgnorerColumns().catch((error) => {
  console.error('ensureMontantIgnorerColumns:', error);
});
ensurePaymentGroupColumn().catch((error) => {
  console.error('ensurePaymentGroupColumn:', error);
});

const normalizeSqlDateTime = (value) => {
  if (!value) return null;
  const input = String(value).trim();
  if (!input) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(input)) return input;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) return `${input.replace('T', ' ')}:00`;
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
};

const formatDateValue = (value) => {
  if (!value) return '';
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
};

const addDaysToIsoDate = (value, days) => {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '';
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const formatDateTimeValue = (value) => {
  if (!value) return '';
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    const hours = String(value.getHours()).padStart(2, '0');
    const minutes = String(value.getMinutes()).padStart(2, '0');
    const seconds = String(value.getSeconds()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
  }
  return String(value);
};

const mapEntry = (row) => ({
  id: Number(row.id),
  montant: toNumber(row.montant),
  entryType: String(row.entry_type || 'caisse_initial'),
  note: row.note || '',
  openedAt: formatDateTimeValue(row.opened_at),
  jour: formatDateValue(row.jour),
  createdByUserId: row.created_by == null ? null : Number(row.created_by),
  createdByName: row.created_by_name || 'Inconnu',
  createdAt: formatDateTimeValue(row.created_at),
  modePaiement: row.mode_paiement || 'Espece',
});

const mapCoffreEntry = (row) => ({
  id: -Number(row.id),
  montant: toNumber(row.montant),
  entryType: String(row.entry_type || 'coffre_initial'),
  note: row.note || '',
  openedAt: formatDateTimeValue(row.opened_at),
  jour: formatDateValue(row.jour),
  createdByUserId: row.created_by == null ? null : Number(row.created_by),
  createdByName: row.created_by_name || 'Inconnu',
  createdAt: formatDateTimeValue(row.created_at),
  modePaiement: row.mode_paiement || 'Espece',
});

const ALLOWED_ENTRY_TYPES = new Set([
  'caisse_initial',
  'caisse_libre',
  'sortie_remise',
  'coffre_initial',
  'transfer_to_coffre',
  'transfer_to_poche',
  'coffre_transfer_to_poche',
]);
const ALLOWED_PAYMENT_MODES = new Set(['Espece', 'Virement', 'Cheque']);

const normalizePaymentMode = (value) => {
  const raw = String(value || 'Espece').trim();
  if (raw === 'Espèces' || raw === 'Espèce' || raw.toLowerCase() === 'espece') return 'Espece';
  if (raw.toLowerCase() === 'virement') return 'Virement';
  if (raw === 'Chèque' || raw.toLowerCase() === 'cheque') return 'Cheque';
  return raw;
};

async function getEmployeeName(userId) {
  if (!userId) return null;
  const [rows] = await pool.query(
    'SELECT nom_complet, cin FROM employees WHERE id = ? LIMIT 1',
    [userId]
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  return row?.nom_complet || row?.cin || null;
}

async function resolveFondCaisseRemiseTarget(db, payload, montant) {
  let rawType = String(payload?.remiseTargetType || '').trim();
  let rawId = Number(payload?.remiseTargetId);
  if (!['client_remise', 'direct_client'].includes(rawType)) {
    const error = new Error('Type beneficiaire remise invalide');
    error.statusCode = 400;
    throw error;
  }
  if (!Number.isFinite(rawId) || rawId <= 0) {
    const error = new Error('Beneficiaire remise requis');
    error.statusCode = 400;
    throw error;
  }
  if (rawType === 'direct_client') {
    const account = await resolveClientRemiseAccount(db, null, rawId);
    if (account) { rawType = 'client_remise'; rawId = Number(account); }
  }
  await lockRemiseWallet(db, rawType === 'client_remise' ? rawId : null, rawType === 'direct_client' ? rawId : null);

  if (rawType === 'client_remise') {
    const accounts = await getRemisePaymentAccounts(db, { ids: [rawId] });
    const account = accounts[0];
    if (!account) {
      const error = new Error('Compte remise introuvable');
      error.statusCode = 404;
      throw error;
    }
    const available = Number(account.available_total || 0);
    if (montant > available + 0.000001) {
      const error = new Error(`Montant remise superieur au disponible (${available.toFixed(2)} DH)`);
      error.statusCode = 400;
      throw error;
    }
    return {
      contactId: account.contact_id ? Number(account.contact_id) : null,
      remiseAccountId: Number(account.id),
      remiseAccountType: account.type,
      remiseAccountName: account.nom,
      available,
    };
  }

  const info = await getDirectContactRemiseInfo(db, rawId);
  const available = Number(info.available || 0);
  if (montant > available + 0.000001) {
    const error = new Error(`Montant remise superieur au disponible (${available.toFixed(2)} DH)`);
    error.statusCode = 400;
    throw error;
  }
  return {
    contactId: rawId,
    remiseAccountId: null,
    remiseAccountType: 'direct-client',
    remiseAccountName: info.nom_complet,
    available,
  };
}

async function runMovementQuery(sql, params, label) {
  try {
    const [rows] = await pool.query(sql, params);
    return Array.isArray(rows) ? rows : emptyMovementRows;
  } catch (error) {
    if (
      error?.code === 'ER_NO_SUCH_TABLE' ||
      error?.code === 'ER_BAD_FIELD_ERROR'
    ) {
      console.warn(`Fond caisse: ${label} ignore (${error.sqlMessage || error.message})`);
      return emptyMovementRows;
    }
    throw error;
  }
}

function mergeMovement(target, jour, values) {
  if (!jour) return;
  const key = jour instanceof Date ? formatDateValue(jour) : String(jour).slice(0, 10);
  if (!key) return;
  const current = target.get(key) || {
    jour: key,
    bonComptantPaye: 0,
    paiementBonComptantNonPaye: 0,
    paiementClientCaisse: 0,
    montantLibreCaisse: 0,
    avoirChargeInclusCaisse: 0,
    sortieRemise: 0,
    bonChargeInclusCaisse: 0,
    bonCommandeInclusCaisse: 0,
    bonVehicule: 0,
    avoirComptant: 0,
    transfertVersCoffre: 0,
  };
  for (const [field, value] of Object.entries(values)) {
    current[field] = toNumber(current[field]) + toNumber(value);
  }
  target.set(key, current);
}

router.get('/entries', async (req, res) => {
  try {
    await ensureFondCaisseEntriesTable();
    await ensureCoffreTable();
    await ensurePaymentGroupColumn();
    const { dateFrom, dateTo } = parseDateRange(req);
    const [caisseRows] = await pool.query(
      `SELECT *
         FROM fond_caisse_entries
        WHERE jour BETWEEN ? AND ?
          AND entry_type IN ('caisse_initial', 'caisse_libre', 'sortie_remise', 'transfer_to_coffre', 'transfer_to_poche')
        ORDER BY opened_at DESC, id DESC`,
      [dateFrom, dateTo]
    );
    const [coffreRows] = await pool.query(
      `SELECT *
         FROM coffre
        WHERE jour BETWEEN ? AND ?
          AND entry_type IN ('coffre_initial', 'coffre_transfer_to_poche')
        ORDER BY opened_at DESC, id DESC`,
      [dateFrom, dateTo]
    );
    const data = [
      ...caisseRows.map(mapEntry),
      ...coffreRows.map(mapCoffreEntry),
    ].sort((a, b) => {
      const byDate = String(b.openedAt || '').localeCompare(String(a.openedAt || ''));
      if (byDate !== 0) return byDate;
      return Number(b.id) - Number(a.id);
    });
    res.json({ dateFrom, dateTo, data });
  } catch (error) {
    console.error('GET /fond-caisse/entries error:', error);
    res.status(500).json({ message: 'Erreur chargement fonds de caisse', error: error?.sqlMessage || error?.message });
  }
});

router.post('/entries', async (req, res) => {
  try {
    await ensureFondCaisseEntriesTable();
    await ensureCoffreTable();
    await ensurePaymentRemiseColumns();
    await ensurePaymentGroupColumn();

    const montant = Number(req.body?.montant);
    const entryType = String(req.body?.entryType || 'caisse_initial').trim();
    const note = req.body?.note != null ? String(req.body.note).trim() : null;
    const modePaiement = normalizePaymentMode(req.body?.modePaiement);
    const openedAt = normalizeSqlDateTime(req.body?.openedAt);
    if (!Number.isFinite(montant) || montant < 0) {
      return res.status(400).json({ message: 'Montant invalide' });
    }
    if (entryType === 'sortie_remise' && (!(montant > 0) || modePaiement !== 'Espece')) {
      return res.status(400).json({ message: 'Une sortie remise doit être positive et payée en espèces.' });
    }
    if (!ALLOWED_ENTRY_TYPES.has(entryType)) {
      return res.status(400).json({ message: "Type d'entree invalide" });
    }
    if (!ALLOWED_PAYMENT_MODES.has(modePaiement)) {
      return res.status(400).json({ message: 'Mode de paiement invalide' });
    }
    if (!openedAt) {
      return res.status(400).json({ message: 'Date ouverture invalide' });
    }

    const jour = openedAt.slice(0, 10);
    const createdBy = req.user?.id ?? null;
    const createdByName = await getEmployeeName(createdBy) || req.user?.cin || 'Caissier';

    // Un employé "ouverture seule" ne peut saisir qu'un seul fond initial par
    // jour : il ne voit pas les données, on évite donc les doublons à sa place.
    if (!normalizeFondCaissePermissions(req.user).gestion) {
      const [existing] = await pool.query(
        `SELECT id FROM fond_caisse_entries
          WHERE jour = ? AND entry_type = 'caisse_initial'
          LIMIT 1`,
        [jour]
      );
      if (existing.length > 0) {
        return res.status(409).json({
          message: `Le fond initial de la caisse du ${jour} est déjà enregistré. Contactez le PDG pour toute modification.`,
        });
      }
    }

    if (entryType === 'coffre_initial' || entryType === 'coffre_transfer_to_poche') {
      const [result] = await pool.query(
        `INSERT INTO coffre (montant, entry_type, note, mode_paiement, opened_at, jour, created_by, created_by_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          montant,
          entryType,
          note || (entryType === 'coffre_transfer_to_poche' ? 'Transfert coffre vers poche' : null),
          modePaiement,
          openedAt,
          jour,
          createdBy,
          createdByName,
        ]
      );
      const [rows] = await pool.query('SELECT * FROM coffre WHERE id = ? LIMIT 1', [result.insertId]);
      return res.status(201).json(mapCoffreEntry(rows[0]));
    }

    const connection = await pool.getConnection();
    try {
      await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();
      const remiseTarget = entryType === 'sortie_remise'
        ? await resolveFondCaisseRemiseTarget(connection, req.body, montant)
        : null;
      const [result] = await connection.query(
        `INSERT INTO fond_caisse_entries (montant, entry_type, note, mode_paiement, opened_at, jour, created_by, created_by_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          montant,
          entryType,
          note || (entryType === 'sortie_remise' ? `Sortie remise - ${remiseTarget?.remiseAccountName || ''}` : null),
          modePaiement,
          openedAt,
          jour,
          createdBy,
          createdByName,
        ]
      );
      if (entryType === 'transfer_to_coffre') {
        await connection.query(
          `INSERT INTO coffre (montant, entry_type, note, mode_paiement, opened_at, jour, fond_caisse_entry_id, created_by, created_by_name)
           VALUES (?, 'transfer_from_caisse', ?, ?, ?, ?, ?, ?, ?)`,
          [montant, note || 'Transfert vers coffre', modePaiement, openedAt, jour, result.insertId, createdBy, createdByName]
        );
      }
      if (entryType === 'sortie_remise' && remiseTarget) {
        const paymentGroupId = `fond-remise-${result.insertId}`;
        const designation = note || `Sortie fond caisse remise - ${remiseTarget.remiseAccountName || ''}`;
        await connection.query(
          `INSERT INTO payments
            (numero, payment_group_id, type_paiement, contact_id, remise_account_id, remise_account_type, remise_account_name,
             bon_id, bon_type, montant_total, montant_ignorer, mode_paiement, date_paiement, designation,
             date_echeance, banque, personnel, code_reglement, image_url, payment, talon_id, statut, created_by, created_at, date_ajout_reelle)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            '',
            paymentGroupId,
            'Client',
            remiseTarget.contactId,
            remiseTarget.remiseAccountId,
            remiseTarget.remiseAccountType,
            remiseTarget.remiseAccountName,
            null,
            null,
            montant,
            0,
            'Remise',
            openedAt,
            designation,
            null,
            null,
            null,
            null,
            null,
            0,
            null,
            'Validé',
            createdBy,
            openedAt,
            openedAt,
          ]
        );
        await connection.query(
          `UPDATE payments SET numero = CAST(id AS CHAR) WHERE payment_group_id = ? AND numero = ''`,
          [paymentGroupId]
        );
      }
      await connection.commit();
      const [rows] = await pool.query('SELECT * FROM fond_caisse_entries WHERE id = ? LIMIT 1', [result.insertId]);
      return res.status(201).json(mapEntry(rows[0]));
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    console.error('POST /fond-caisse/entries error:', error);
    res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : 'Erreur sauvegarde fond de caisse' });
  }
});

router.delete('/entries/:id', async (req, res) => {
  try {
    await ensureFondCaisseEntriesTable();
    await ensureCoffreTable();
    await ensurePaymentGroupColumn();
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id === 0) {
      return res.status(400).json({ message: 'ID invalide' });
    }

    if (id < 0) {
      const [result] = await pool.query('DELETE FROM coffre WHERE id = ?', [Math.abs(id)]);
      if (!result || result.affectedRows === 0) {
        return res.status(404).json({ message: 'Fond de coffre introuvable' });
      }
      return res.json({ success: true, id });
    }

    const connection = await pool.getConnection();
    try {
      await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();
      const [rows] = await connection.query(
        'SELECT entry_type FROM fond_caisse_entries WHERE id = ? LIMIT 1',
        [id]
      );
      if (!Array.isArray(rows) || rows.length === 0) {
        await connection.rollback();
        return res.status(404).json({ message: 'Fond de caisse introuvable' });
      }
      if (rows[0].entry_type === 'transfer_to_coffre') {
        await connection.query('DELETE FROM coffre WHERE fond_caisse_entry_id = ?', [id]);
      }
      if (rows[0].entry_type === 'sortie_remise') {
        await connection.query('DELETE FROM payments WHERE payment_group_id = ?', [`fond-remise-${id}`]);
      }
      const [result] = await connection.query('DELETE FROM fond_caisse_entries WHERE id = ?', [id]);
      await connection.commit();
      if (!result || result.affectedRows === 0) {
        return res.status(404).json({ message: 'Fond de caisse introuvable' });
      }
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    res.json({ success: true, id });
  } catch (error) {
    console.error('DELETE /fond-caisse/entries/:id error:', error);
    res.status(500).json({ message: 'Erreur suppression fond de caisse', error: error?.sqlMessage || error?.message });
  }
});

async function runDetailQuery(sql, params, label) {
  try {
    const [rows] = await pool.query(sql, params);
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    if (error?.code === 'ER_NO_SUCH_TABLE' || error?.code === 'ER_BAD_FIELD_ERROR') {
      console.warn(`Fond caisse detail: ${label} ignore (${error.sqlMessage || error.message})`);
      return [];
    }
    throw error;
  }
}

const mapActionDateTime = (value) => formatDateTimeValue(value);

async function getCaisseMovementsByDay(dateFrom, dateTo) {
  if (!dateFrom || !dateTo || dateFrom > dateTo) return [];
  const params = [dateFrom, dateTo];
  const movements = new Map();
  const queries = [
    {
      label: 'bons_comptant',
      field: 'bonComptantPaye',
      sql: `
        SELECT DATE(bc.created_at) AS jour,
               COALESCE(SUM(${netAmountSql('bc.montant_total', 'bc.montant_ignorer')}), 0) AS total
          FROM bons_comptant bc
         WHERE DATE(bc.created_at) BETWEEN ? AND ?
           AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
           AND LOWER(COALESCE(bc.statut, '')) <> 'avoir'
           AND COALESCE(bc.mode_paiement, 'Espèces') NOT IN ('Virement', 'TPE')
           AND COALESCE(bc.non_paye, 0) = 0
           AND NOT EXISTS (
             SELECT 1
              FROM paiement_boncomptant_nonpaye pbcnp
              WHERE pbcnp.bon_comptant_id = bc.id
                AND LOWER(COALESCE(pbcnp.statut, '')) NOT LIKE 'annul%'
           )
           AND ${netAmountSql('bc.montant_total', 'bc.montant_ignorer')} > 0
           ${afterLatestCaisseStartSql('bc.created_at')}
         GROUP BY DATE(bc.created_at)
      `,
    },
    {
      label: 'paiement_boncomptant_nonpaye',
      field: 'paiementBonComptantNonPaye',
      sql: `
        SELECT DATE(${bonComptantPaymentCaisseDateSql('p')}) AS jour, COALESCE(SUM(${bonComptantPaymentNetSql('p', 'bc')}), 0) AS total
         FROM paiement_boncomptant_nonpaye p
         LEFT JOIN bons_comptant bc ON bc.id = p.bon_comptant_id
         WHERE DATE(${bonComptantPaymentCaisseDateSql('p')}) BETWEEN ? AND ?
           AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'annul%'
           AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
           AND LOWER(COALESCE(bc.statut, '')) <> 'avoir'
           AND COALESCE(p.mode_paiement, bc.mode_paiement, 'Espèces') COLLATE utf8mb4_unicode_ci NOT IN ('Virement', 'TPE')
           ${afterLatestCaisseStartSql(bonComptantPaymentCaisseDateSql('p'))}
           AND ${bonComptantPaymentNetSql('p', 'bc')} > 0
         GROUP BY DATE(${bonComptantPaymentCaisseDateSql('p')})
      `,
    },
    {
      label: 'payments',
      field: 'paiementClientCaisse',
      sql: `
        SELECT DATE(p.created_at) AS jour,
               COALESCE(SUM(${netAmountSql('p.montant_total', 'p.montant_ignorer')}), 0) AS total
          FROM payments p
         WHERE DATE(p.created_at) BETWEEN ? AND ?
           ${paymentIncludedInCaisseSql('p')}
           AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'annul%'
           AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'refus%'
           AND ${netAmountSql('p.montant_total', 'p.montant_ignorer')} > 0
           ${afterLatestCaisseStartSql('p.created_at')}
           AND p.type_paiement = 'Client'
         GROUP BY DATE(p.created_at)
      `,
    },
    {
      label: 'montant_libre_caisse',
      field: 'montantLibreCaisse',
      sql: `
        SELECT DATE(fce.opened_at) AS jour, COALESCE(SUM(fce.montant), 0) AS total
          FROM fond_caisse_entries fce
         WHERE DATE(fce.opened_at) BETWEEN ? AND ?
           AND fce.entry_type = 'caisse_libre'
           ${afterLatestCaisseStartSql('fce.opened_at')}
         GROUP BY DATE(fce.opened_at)
      `,
    },
    {
      label: 'transfert_vers_coffre',
      field: 'transfertVersCoffre',
      sql: `
        SELECT DATE(cof.opened_at) AS jour, COALESCE(SUM(cof.montant), 0) AS total
          FROM coffre cof
         WHERE DATE(cof.opened_at) BETWEEN ? AND ?
           AND cof.entry_type = 'transfer_from_caisse'
           ${afterLatestCaisseStartSql('cof.opened_at')}
           ${afterLatestCoffreStartSql('cof.opened_at')}
         GROUP BY DATE(cof.opened_at)
      `,
    },
    {
      label: 'transfert_vers_poche',
      field: 'transfertVersPoche',
      sql: `
        SELECT DATE(fce.opened_at) AS jour, COALESCE(SUM(fce.montant), 0) AS total
          FROM fond_caisse_entries fce
         WHERE DATE(fce.opened_at) BETWEEN ? AND ?
           AND fce.entry_type = 'transfer_to_poche'
           ${afterLatestCaisseStartSql('fce.opened_at')}
         GROUP BY DATE(fce.opened_at)
      `,
    },
    {
      label: 'sortie_remise',
      field: 'sortieRemise',
      sql: `
        SELECT mouvement.jour, COALESCE(SUM(mouvement.montant), 0) AS total
          FROM (
            SELECT DATE(fce.opened_at) AS jour, fce.montant
              FROM fond_caisse_entries fce
             WHERE fce.entry_type = 'sortie_remise'
               ${afterLatestCaisseStartSql('fce.opened_at')}
            UNION ALL
            SELECT DATE(p.created_at) AS jour, p.montant_total AS montant
              FROM payments p
              INNER JOIN bons_comptant bc ON bc.id = p.bon_id AND p.bon_type = 'Comptant'
             WHERE p.mode_paiement = 'Remise'
               AND p.payment_group_id = CONCAT('comptant-remise-', p.bon_id)
               AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'annul%'
               AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'refus%'
               AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
               AND LOWER(COALESCE(bc.statut, '')) <> 'avoir'
               ${afterLatestCaisseStartSql('p.created_at')}
          ) mouvement
         WHERE mouvement.jour BETWEEN ? AND ?
         GROUP BY mouvement.jour
      `,
    },
    {
      label: 'bons_charge',
      field: 'bonChargeInclusCaisse',
      sql: `
        SELECT DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at)) AS jour,
               COALESCE(SUM(COALESCE(ci_sum.total_items, bc.montant_total, 0)), 0) AS total
          FROM bons_charge bc
          LEFT JOIN (
            SELECT bon_charge_id, SUM(total) AS total_items
              FROM charge_items
             GROUP BY bon_charge_id
          ) ci_sum ON ci_sum.bon_charge_id = bc.id
         WHERE DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at)) BETWEEN ? AND ?
           AND COALESCE(bc.inclus_en_caisse, 0) = 1
            AND COALESCE(bc.non_paye, 0) = 0
            AND NOT EXISTS (SELECT 1 FROM paiement_charge_nonpaye cp WHERE cp.bon_charge_id = bc.id)
           AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
           ${afterLatestCaisseStartSql('COALESCE(bc.inclus_en_caisse_at, bc.created_at)')}
         GROUP BY DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at))
      `,
    },
      { label: 'paiement_charge_nonpaye', field: 'bonChargeInclusCaisse', sql: `
          SELECT DATE(GREATEST(p.created_at, COALESCE(bc.inclus_en_caisse_at, bc.created_at))) AS jour, COALESCE(SUM(p.montant), 0) AS total
          FROM paiement_charge_nonpaye p
          JOIN bons_charge bc ON bc.id = p.bon_charge_id
          WHERE DATE(GREATEST(p.created_at, COALESCE(bc.inclus_en_caisse_at, bc.created_at))) BETWEEN ? AND ?
            AND COALESCE(bc.inclus_en_caisse, 0) = 1
            AND p.mode_paiement = 'Espèces'
            AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
            ${afterLatestCaisseStartSql('GREATEST(p.created_at, COALESCE(bc.inclus_en_caisse_at, bc.created_at))')}
          GROUP BY DATE(GREATEST(p.created_at, COALESCE(bc.inclus_en_caisse_at, bc.created_at)))
        `, },
    {
      label: 'avoirs_charge',
      field: 'avoirChargeInclusCaisse',
      sql: `
        SELECT DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at)) AS jour,
               COALESCE(SUM(COALESCE(ci_sum.total_items, bc.montant_total, 0)), 0) AS total
          FROM avoirs_charge bc
          LEFT JOIN (
            SELECT avoir_charge_id, SUM(total) AS total_items
              FROM items_avoir_charge
             GROUP BY avoir_charge_id
          ) ci_sum ON ci_sum.avoir_charge_id = bc.id
         WHERE DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at)) BETWEEN ? AND ?
           AND COALESCE(bc.inclus_en_caisse, 0) = 1
           AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
           ${afterLatestCaisseStartSql('COALESCE(bc.inclus_en_caisse_at, bc.created_at)')}
         GROUP BY DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at))
      `,
    },
    {
      label: 'bons_vehicule',
      field: 'bonVehicule',
      sql: `
        SELECT DATE(bv.created_at) AS jour, COALESCE(SUM(bv.montant_total), 0) AS total
          FROM bons_vehicule bv
         WHERE DATE(bv.created_at) BETWEEN ? AND ?
           AND LOWER(COALESCE(bv.statut, '')) NOT LIKE 'annul%'
           ${afterLatestCaisseStartSql('bv.created_at')}
         GROUP BY DATE(bv.created_at)
      `,
    },
    {
      label: 'avoirs_comptant',
      field: 'avoirComptant',
      sql: `
        SELECT DATE(COALESCE(acp.inclus_en_caisse_at, acp.created_at)) AS jour, COALESCE(SUM(acp.montant_total), 0) AS total
          FROM avoirs_comptant acp
         WHERE DATE(COALESCE(acp.inclus_en_caisse_at, acp.created_at)) BETWEEN ? AND ?
           AND COALESCE(acp.inclus_en_caisse, 1) = 1
           AND LOWER(COALESCE(acp.statut, '')) NOT LIKE 'annul%'
           ${afterLatestCaisseStartSql('COALESCE(acp.inclus_en_caisse_at, acp.created_at)')}
         GROUP BY DATE(COALESCE(acp.inclus_en_caisse_at, acp.created_at))
      `,
    },
  ];

  for (const query of queries) {
    const rows = await runMovementQuery(query.sql, params, query.label);
    for (const row of rows) {
      mergeMovement(movements, row.jour, { [query.field]: row.total });
    }
  }

  return Array.from(movements.values()).sort((a, b) => a.jour.localeCompare(b.jour)).map((row) => {
    const bonComptantPaye = toNumber(row.bonComptantPaye);
    const paiementBonComptantNonPaye = toNumber(row.paiementBonComptantNonPaye);
    const paiementClientCaisse = toNumber(row.paiementClientCaisse);
    const montantLibreCaisse = toNumber(row.montantLibreCaisse);
    const avoirChargeInclusCaisse = toNumber(row.avoirChargeInclusCaisse);
    const transfertVersCoffre = toNumber(row.transfertVersCoffre);
    const transfertVersPoche = toNumber(row.transfertVersPoche);
    const sortieRemise = toNumber(row.sortieRemise);
    const bonChargeInclusCaisse = toNumber(row.bonChargeInclusCaisse);
    const bonCommandeInclusCaisse = toNumber(row.bonCommandeInclusCaisse);
    const bonVehicule = toNumber(row.bonVehicule);
    const avoirComptant = toNumber(row.avoirComptant);
    const entrees = bonComptantPaye + paiementBonComptantNonPaye + paiementClientCaisse + montantLibreCaisse + avoirChargeInclusCaisse;
    const sorties = bonChargeInclusCaisse + bonVehicule + avoirComptant + transfertVersCoffre + transfertVersPoche + sortieRemise;

    return {
      jour: row.jour,
      bonComptantPaye,
      paiementBonComptantNonPaye,
      paiementClientCaisse,
      montantLibreCaisse,
      avoirChargeInclusCaisse,
      transfertVersCoffre,
      transfertVersPoche,
      sortieRemise,
      bonChargeInclusCaisse,
      bonCommandeInclusCaisse,
      bonVehicule,
      avoirComptant,
      entrees,
      sorties,
      mouvementNet: entrees - sorties,
    };
  });
}

async function getPreviousCaisseBalance(jour) {
  const previousDay = addDaysToIsoDate(jour, -1);
  if (!previousDay || previousDay < FOND_CAISSE_START_DATE) return 0;

  const [entryRows] = await pool.query(
    `SELECT jour, montant
       FROM fond_caisse_entries
      WHERE jour BETWEEN ? AND ?
        AND entry_type = 'caisse_initial'
      ORDER BY jour ASC, opened_at DESC, id DESC`,
    [FOND_CAISSE_START_DATE, previousDay]
  );

  const initialByDay = new Map();
  for (const row of Array.isArray(entryRows) ? entryRows : []) {
    const key = formatDateValue(row.jour);
    if (key && !initialByDay.has(key)) initialByDay.set(key, toNumber(row.montant));
  }

  const movements = await getCaisseMovementsByDay(FOND_CAISSE_START_DATE, previousDay);
  const days = new Set([...initialByDay.keys(), ...movements.map((row) => row.jour)]);
  let total = 0;
  for (const day of Array.from(days).sort()) {
    const movement = movements.find((row) => row.jour === day);
    const debut = initialByDay.has(day) ? initialByDay.get(day) : total;
    total = debut + toNumber(movement?.entrees) - toNumber(movement?.sorties);
  }

  return Number(total.toFixed(2));
}

router.get('/days/:date', async (req, res) => {
  try {
    await ensureFondCaisseEntriesTable();
    await ensureCoffreTable();
    await ensureMontantIgnorerColumns();
    const jour = isIsoDate(req.params.date) ? String(req.params.date) : '';
    if (!jour) {
      return res.status(400).json({ message: 'Date invalide' });
    }

    const actionQueries = [
      {
        label: 'fond_caisse_entries',
        sql: `
          SELECT
            id,
            opened_at AS action_date,
            CASE
              WHEN entry_type = 'caisse_initial' THEN 'Fond initial caisse'
              WHEN entry_type = 'caisse_libre' THEN 'Montant libre caisse'
              WHEN entry_type = 'sortie_remise' THEN 'Sortie remise'
              WHEN entry_type = 'transfer_to_coffre' THEN 'Transfert vers coffre'
              WHEN entry_type = 'transfer_to_poche' THEN 'Transfert vers poche'
              ELSE 'Fond initial'
            END AS type,
            CASE
              WHEN entry_type IN ('sortie_remise', 'transfer_to_coffre', 'transfer_to_poche') THEN 'SORTIE'
              ELSE 'ENTREE'
            END AS direction,
            montant AS amount,
            CASE
              WHEN entry_type = 'caisse_initial' THEN CONCAT('FC-', id)
              WHEN entry_type = 'caisse_libre' THEN CONCAT('MLC-', id)
              WHEN entry_type = 'sortie_remise' THEN CONCAT('SRM-', id)
              WHEN entry_type = 'transfer_to_coffre' THEN CONCAT('TRC-', id)
              WHEN entry_type = 'transfer_to_poche' THEN CONCAT('TRP-', id)
              ELSE CONCAT('FND-', id)
            END AS reference,
            created_by_name AS actor,
            NULL AS statut,
            mode_paiement AS mode_paiement,
            COALESCE(
              note,
              CASE
                WHEN entry_type = 'caisse_initial' THEN 'Fond de caisse saisi'
                WHEN entry_type = 'caisse_libre' THEN 'Montant libre ajoute a la caisse'
                WHEN entry_type = 'sortie_remise' THEN 'Montant sorti de la caisse et utilise comme remise'
                WHEN entry_type = 'transfer_to_coffre' THEN 'Montant retire de la caisse et place dans le coffre'
                WHEN entry_type = 'transfer_to_poche' THEN 'Montant retire de la caisse et transfere vers poche'
                ELSE 'Ecriture de caisse'
              END
            ) AS description
          FROM fond_caisse_entries
          WHERE jour = ?
            AND entry_type IN ('caisse_initial', 'caisse_libre', 'sortie_remise', 'transfer_to_coffre', 'transfer_to_poche')
        `,
      },
      {
        label: 'coffre',
        sql: `
          SELECT
            id,
            opened_at AS action_date,
            CASE
              WHEN entry_type = 'coffre_initial' THEN 'Fond initial coffre'
              ELSE 'Transfert coffre vers poche'
            END AS type,
            CASE
              WHEN entry_type = 'coffre_initial' THEN 'ENTREE'
              ELSE 'SORTIE'
            END AS direction,
            montant AS amount,
            CASE
              WHEN entry_type = 'coffre_initial' THEN CONCAT('COF-', id)
              ELSE CONCAT('TCP-', id)
            END AS reference,
            created_by_name AS actor,
            NULL AS statut,
            mode_paiement AS mode_paiement,
            COALESCE(
              note,
              CASE
                WHEN entry_type = 'coffre_initial' THEN 'Fond de coffre saisi'
                ELSE 'Montant retire du coffre et transfere vers poche'
              END
            ) AS description
          FROM coffre
          WHERE jour = ?
            AND entry_type IN ('coffre_initial', 'coffre_transfer_to_poche')
        `,
      },
      {
        label: 'bons_comptant',
        sql: `
          SELECT
            bc.id,
            bc.created_at AS action_date,
            'Bon comptant paye' AS type,
            'ENTREE' AS direction,
            ${netAmountSql('bc.montant_total', 'bc.montant_ignorer')} AS amount,
            CONCAT('COM', ${paddedReferenceIdSql('bc.id')}) AS reference,
            COALESCE(bc.client_nom, '') AS actor,
            bc.statut,
            bc.mode_paiement,
            'Bon comptant regle en caisse' AS description
          FROM bons_comptant bc
          WHERE DATE(bc.created_at) = ?
            AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
            AND LOWER(COALESCE(bc.statut, '')) <> 'avoir'
            AND COALESCE(bc.mode_paiement, 'Espèces') NOT IN ('Virement', 'TPE')
            AND COALESCE(bc.non_paye, 0) = 0
            AND NOT EXISTS (
              SELECT 1
                FROM paiement_boncomptant_nonpaye pbcnp
               WHERE pbcnp.bon_comptant_id = bc.id
                 AND LOWER(COALESCE(pbcnp.statut, '')) NOT LIKE 'annul%'
            )
            AND ${netAmountSql('bc.montant_total', 'bc.montant_ignorer')} > 0
            ${afterLatestCaisseStartSql('bc.created_at')}
        `,
      },
      {
        label: 'paiement_boncomptant_nonpaye',
        sql: `
          SELECT
            p.id,
            COALESCE(p.bon_comptant_id, p.id) AS source_id,
            ${bonComptantPaymentCaisseDateSql('p')} AS action_date,
            'Paiement bon comptant' AS type,
            'ENTREE' AS direction,
            ${bonComptantPaymentNetSql('p', 'bc')} AS amount,
            CONCAT('COM', ${paddedReferenceIdSql('COALESCE(p.bon_comptant_id, p.id)')}) AS reference,
            COALESCE(bc.client_nom, '') AS actor,
            p.statut AS statut,
            COALESCE(p.mode_paiement, bc.mode_paiement) AS mode_paiement,
            COALESCE(p.note, 'Paiement d un bon comptant non paye') AS description
          FROM paiement_boncomptant_nonpaye p
          LEFT JOIN bons_comptant bc ON bc.id = p.bon_comptant_id
          WHERE DATE(${bonComptantPaymentCaisseDateSql('p')}) = ?
            AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'annul%'
            AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
            AND LOWER(COALESCE(bc.statut, '')) <> 'avoir'
            AND COALESCE(p.mode_paiement, bc.mode_paiement, 'Espèces') COLLATE utf8mb4_unicode_ci NOT IN ('Virement', 'TPE')
            ${afterLatestCaisseStartSql(bonComptantPaymentCaisseDateSql('p'))}
            AND ${bonComptantPaymentNetSql('p', 'bc')} > 0
        `,
      },
      {
        label: 'payments',
        sql: `
          SELECT
            p.id,
            p.created_at AS action_date,
            'Paiement caisse' AS type,
            'ENTREE' AS direction,
            ${netAmountSql('p.montant_total', 'p.montant_ignorer')} AS amount,
            COALESCE(p.numero, CONCAT('PAY', ${paddedReferenceIdSql('p.id')})) AS reference,
            COALESCE(c.nom_complet, p.remise_account_name, '') AS actor,
            p.statut,
            COALESCE(p.designation, 'Paiement caisse') AS description
          FROM payments p
          LEFT JOIN contacts c ON c.id = p.contact_id
          WHERE DATE(p.created_at) = ?
            ${paymentIncludedInCaisseSql('p')}
            AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'annul%'
            AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'refus%'
            AND ${netAmountSql('p.montant_total', 'p.montant_ignorer')} > 0
            ${afterLatestCaisseStartSql('p.created_at')}
            AND p.type_paiement = 'Client'
        `,
      },
      {
        label: 'remise_bon_comptant',
        sql: `
          SELECT
            p.bon_id AS id,
            p.bon_id AS source_id,
            p.created_at AS action_date,
            'Remise bon comptant' AS type,
            'SORTIE' AS direction,
            p.montant_total AS amount,
            CONCAT('Remise bon COM', ${paddedReferenceIdSql('p.bon_id')}) AS reference,
            COALESCE(c.nom_complet, p.remise_account_name, bc.client_nom, '') AS actor,
            p.statut,
            p.mode_paiement AS mode_paiement,
            COALESCE(p.designation, CONCAT('Remise prise sur le bon comptant COM', ${paddedReferenceIdSql('p.bon_id')})) AS description
          FROM payments p
          INNER JOIN bons_comptant bc ON bc.id = p.bon_id AND p.bon_type = 'Comptant'
          LEFT JOIN contacts c ON c.id = p.contact_id
          WHERE DATE(p.created_at) = ?
            AND p.mode_paiement = 'Remise'
            AND p.payment_group_id = CONCAT('comptant-remise-', p.bon_id)
            AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'annul%'
            AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'refus%'
            AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
            AND LOWER(COALESCE(bc.statut, '')) <> 'avoir'
            AND COALESCE(p.montant_total, 0) > 0
            ${afterLatestCaisseStartSql('p.created_at')}
        `,
      },
      {
        label: 'bons_charge',
        sql: `
          SELECT
            bc.id,
            COALESCE(bc.inclus_en_caisse_at, bc.created_at) AS action_date,
            'Charge incluse caisse' AS type,
            'SORTIE' AS direction,
            COALESCE((SELECT SUM(ci.total) FROM charge_items ci WHERE ci.bon_charge_id = bc.id), bc.montant_total, 0) AS amount,
            CONCAT('CHG', ${paddedReferenceIdSql('bc.id')}) AS reference,
            COALESCE(c.nom_complet, '') AS actor,
            bc.statut,
            COALESCE(bc.observations, 'Charge sortie de caisse') AS description
          FROM bons_charge bc
          LEFT JOIN contacts c ON c.id = bc.client_id
          WHERE DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at)) = ?
            AND COALESCE(bc.inclus_en_caisse, 0) = 1
            AND COALESCE(bc.non_paye, 0) = 0
            AND NOT EXISTS (SELECT 1 FROM paiement_charge_nonpaye cp WHERE cp.bon_charge_id = bc.id)
            AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
            ${afterLatestCaisseStartSql('COALESCE(bc.inclus_en_caisse_at, bc.created_at)')}
        `,
      },
      { label: 'paiement_charge_nonpaye',  sql: `
          SELECT p.id, GREATEST(p.created_at, COALESCE(bc.inclus_en_caisse_at, bc.created_at)) AS action_date,
            'Paiement charge' AS type, 'SORTIE' AS direction, p.montant AS amount,
            CONCAT('CHG', ${paddedReferenceIdSql('bc.id')}) AS reference,
            COALESCE(c.nom_complet, '') AS actor, bc.statut,
            COALESCE(p.note, 'Règlement charge') AS description
          FROM paiement_charge_nonpaye p
          JOIN bons_charge bc ON bc.id = p.bon_charge_id
          LEFT JOIN contacts c ON c.id = bc.client_id
          WHERE DATE(GREATEST(p.created_at, COALESCE(bc.inclus_en_caisse_at, bc.created_at))) = ?
            AND COALESCE(bc.inclus_en_caisse, 0) = 1
            AND p.mode_paiement = 'Espèces'
            AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
            ${afterLatestCaisseStartSql('GREATEST(p.created_at, COALESCE(bc.inclus_en_caisse_at, bc.created_at))')}
        `, },
      {
        label: 'avoirs_charge',
        sql: `
          SELECT
            bc.id,
            COALESCE(bc.inclus_en_caisse_at, bc.created_at) AS action_date,
            'Avoir charge' AS type,
            'ENTREE' AS direction,
            COALESCE((SELECT SUM(ci.total) FROM items_avoir_charge ci WHERE ci.avoir_charge_id = bc.id), bc.montant_total, 0) AS amount,
            CONCAT('ACH', ${paddedReferenceIdSql('bc.id')}) AS reference,
            COALESCE(c.nom_complet, '') AS actor,
            bc.statut,
            COALESCE(bc.observations, 'Avoir charge entree en caisse') AS description
          FROM avoirs_charge bc
          LEFT JOIN contacts c ON c.id = bc.client_id
          WHERE DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at)) = ?
            AND COALESCE(bc.inclus_en_caisse, 0) = 1
            AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
            ${afterLatestCaisseStartSql('COALESCE(bc.inclus_en_caisse_at, bc.created_at)')}
        `,
      },
      {
        label: 'bons_vehicule',
        sql: `
          SELECT
            bv.id,
            bv.created_at AS action_date,
            'Bon vehicule' AS type,
            'SORTIE' AS direction,
            bv.montant_total AS amount,
            CONCAT('VEH', ${paddedReferenceIdSql('bv.id')}) AS reference,
            COALESCE(v.nom, '') AS actor,
            bv.statut,
            COALESCE(bv.lieu_chargement, 'Depense vehicule') AS description
          FROM bons_vehicule bv
          LEFT JOIN vehicules v ON v.id = bv.vehicule_id
          WHERE DATE(bv.created_at) = ?
            AND LOWER(COALESCE(bv.statut, '')) NOT LIKE 'annul%'
            ${afterLatestCaisseStartSql('bv.created_at')}
        `,
      },
      {
        label: 'avoirs_comptant',
        sql: `
          SELECT
            acp.id,
            COALESCE(acp.inclus_en_caisse_at, acp.created_at) AS action_date,
            'Avoir comptant' AS type,
            'SORTIE' AS direction,
            acp.montant_total AS amount,
            CONCAT('AVCC', ${paddedReferenceIdSql('acp.id')}) AS reference,
            COALESCE(acp.client_nom, '') AS actor,
            acp.statut,
            COALESCE(acp.lieu_chargement, 'Avoir comptant') AS description
          FROM avoirs_comptant acp
          WHERE DATE(COALESCE(acp.inclus_en_caisse_at, acp.created_at)) = ?
            AND COALESCE(acp.inclus_en_caisse, 1) = 1
            AND LOWER(COALESCE(acp.statut, '')) NOT LIKE 'annul%'
            ${afterLatestCaisseStartSql('COALESCE(acp.inclus_en_caisse_at, acp.created_at)')}
        `,
      },
    ];

    const actions = [];
    for (const query of actionQueries) {
      const rows = await runDetailQuery(query.sql, [jour], query.label);
      for (const row of rows) {
        actions.push({
          id: `${query.label}-${row.id}`,
          sourceTable: query.label,
          sourceId: Number(row.source_id || row.id),
          date: mapActionDateTime(row.action_date),
          type: row.type,
          direction: row.direction,
          amount: toNumber(row.amount),
          reference: row.reference || '',
          actor: row.actor || '',
          statut: row.statut || '',
          modePaiement: row.mode_paiement || '',
          description: row.description || '',
        });
      }
    }

    actions.sort((a, b) => {
      const byDate = new Date(a.date).getTime() - new Date(b.date).getTime();
      if (byDate !== 0) return byDate;
      return a.id.localeCompare(b.id);
    });

    const initialCaisseActions = actions.filter(
      (action) => action.sourceTable === 'fond_caisse_entries' && action.type === 'Fond initial caisse'
    );
    const initialCoffreActions = actions.filter(
      (action) => action.sourceTable === 'coffre' && action.type === 'Fond initial coffre'
    );
    const activeInitialCaisseId = initialCaisseActions.reduce((selected, action) => {
      if (!selected) return action.id;
      const current = actions.find((item) => item.id === selected);
      const currentTime = new Date(current?.date || 0).getTime();
      const actionTime = new Date(action.date || 0).getTime();
      if (actionTime !== currentTime) return actionTime > currentTime ? action.id : selected;
      return Number(action.sourceId || 0) > Number(current?.sourceId || 0) ? action.id : selected;
    }, '');
    const activeInitialCoffreId = initialCoffreActions.reduce((selected, action) => {
      if (!selected) return action.id;
      const current = actions.find((item) => item.id === selected);
      const currentTime = new Date(current?.date || 0).getTime();
      const actionTime = new Date(action.date || 0).getTime();
      if (actionTime !== currentTime) return actionTime > currentTime ? action.id : selected;
      return Number(action.sourceId || 0) > Number(current?.sourceId || 0) ? action.id : selected;
    }, '');

    const activeInitialCaisse = actions.find((action) => action.id === activeInitialCaisseId);
    const activeInitialCoffre = actions.find((action) => action.id === activeInitialCoffreId);
    const activeInitialCaisseTime = activeInitialCaisse ? new Date(activeInitialCaisse.date || 0).getTime() : null;
    const activeInitialCoffreTime = activeInitialCoffre ? new Date(activeInitialCoffre.date || 0).getTime() : null;
    const previousCaisseBalance = activeInitialCaisseId ? 0 : await getPreviousCaisseBalance(jour);
    const reportCaisseAction = previousCaisseBalance === 0 ? null : {
      id: `report_caisse-${jour}`,
      sourceTable: 'report_caisse',
      sourceId: 0,
      date: `${jour} 00:00:00`,
      type: 'Caisse de hier',
      direction: previousCaisseBalance < 0 ? 'SORTIE' : 'ENTREE',
      amount: Math.abs(previousCaisseBalance),
      reference: '-',
      actor: 'Report caisse',
      statut: '',
      modePaiement: '',
      description: 'Solde final de la veille',
    };
    const isBeforeCutoff = (action, cutoffTime) => {
      if (!cutoffTime) return false;
      const actionTime = new Date(action.date || 0).getTime();
      return Number.isFinite(actionTime) && actionTime < cutoffTime;
    };

    const isCaisseInitial = (action) =>
      action.sourceTable === 'fond_caisse_entries' && action.type === 'Fond initial caisse';
    const isCoffreInitial = (action) =>
      action.sourceTable === 'coffre' && action.type === 'Fond initial coffre';
    const actionOrderPriority = (action) => {
      if (action.sourceTable === 'report_caisse') return -1;
      if (isCaisseInitial(action)) return 0;
      if (isCoffreInitial(action)) return 1;
      return 2;
    };

    const visibleActions = [
      ...(reportCaisseAction ? [reportCaisseAction] : []),
      ...actions.filter((action) => {
      if (isCaisseInitial(action)) return action.id === activeInitialCaisseId;
      if (isCoffreInitial(action)) return action.id === activeInitialCoffreId;
      if (action.sourceTable === 'coffre') return !isBeforeCutoff(action, activeInitialCoffreTime);
      // Le fond coffre ne remet jamais la caisse a zero. Les actions de caisse
      // suivent uniquement le dernier fond initial caisse, comme la liste des jours.
      return !isBeforeCutoff(action, activeInitialCaisseTime);
      }),
    ].sort((a, b) => {
      const byDate = new Date(a.date).getTime() - new Date(b.date).getTime();
      if (byDate !== 0) return byDate;
      const byPriority = actionOrderPriority(a) - actionOrderPriority(b);
      if (byPriority !== 0) return byPriority;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });

    const affectsCaisseTotal = (action) => {
      if (action.sourceTable === 'coffre') return false;
      if (action.sourceTable === 'fond_caisse_entries' && action.type === 'Fond initial caisse') {
        return action.id === activeInitialCaisseId;
      }
      return true;
    };

    let cumulative = 0;
    const data = visibleActions.map((action) => {
      const affectsCaisse = affectsCaisseTotal(action);
      const signedAmount = affectsCaisse ? (action.direction === 'SORTIE' ? -action.amount : action.amount) : 0;
      if (isCaisseInitial(action)) {
        cumulative = action.amount;
      } else {
        cumulative += signedAmount;
      }
      return { ...action, signedAmount, cumulative, affectsCaisse };
    });

    const totalEntrees = data
      .filter((action) => action.affectsCaisse && action.direction === 'ENTREE')
      .reduce((sum, action) => sum + action.amount, 0);
    const totalSorties = data
      .filter((action) => action.affectsCaisse && action.direction === 'SORTIE')
      .reduce((sum, action) => sum + action.amount, 0);
    const totalCumule = data.length > 0 ? toNumber(data[data.length - 1].cumulative) : 0;

    res.json({
      jour,
      summary: {
        totalEntrees,
        totalSorties,
        // Solde final reel: report/debut caisse + entrees - sorties.
        // C'est la meme valeur que "Total caisse" dans la liste des jours.
        totalCumule,
        actionsCount: data.length,
      },
      data,
    });
  } catch (error) {
    console.error('GET /fond-caisse/days/:date error:', error);
    res.status(500).json({ message: 'Erreur detail fond de caisse', error: error?.sqlMessage || error?.message });
  }
});

// GET /api/fond-caisse/mouvements?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD
router.get('/mouvements', async (req, res) => {
  try {
    await ensureFondCaisseEntriesTable();
    await ensureCoffreTable();
    await ensureMontantIgnorerColumns();
    const { dateFrom, dateTo } = parseDateRange(req);
    const params = [dateFrom, dateTo];

    const movements = new Map();

    const queries = [
      {
        label: 'bons_comptant',
        field: 'bonComptantPaye',
        sql: `
          SELECT DATE(bc.created_at) AS jour,
                 COALESCE(SUM(${netAmountSql('bc.montant_total', 'bc.montant_ignorer')}), 0) AS total
            FROM bons_comptant bc
           WHERE DATE(bc.created_at) BETWEEN ? AND ?
             AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
             AND LOWER(COALESCE(bc.statut, '')) <> 'avoir'
             AND COALESCE(bc.mode_paiement, 'Espèces') NOT IN ('Virement', 'TPE')
             AND COALESCE(bc.non_paye, 0) = 0
             AND NOT EXISTS (
               SELECT 1
                 FROM paiement_boncomptant_nonpaye pbcnp
                WHERE pbcnp.bon_comptant_id = bc.id
                  AND LOWER(COALESCE(pbcnp.statut, '')) NOT LIKE 'annul%'
             )
             AND ${netAmountSql('bc.montant_total', 'bc.montant_ignorer')} > 0
             ${afterLatestCaisseStartSql('bc.created_at')}
           GROUP BY DATE(bc.created_at)
        `,
      },
      {
        label: 'paiement_boncomptant_nonpaye',
        field: 'paiementBonComptantNonPaye',
        sql: `
          SELECT DATE(${bonComptantPaymentCaisseDateSql('p')}) AS jour, COALESCE(SUM(${bonComptantPaymentNetSql('p', 'bc')}), 0) AS total
           FROM paiement_boncomptant_nonpaye p
           LEFT JOIN bons_comptant bc ON bc.id = p.bon_comptant_id
           WHERE DATE(${bonComptantPaymentCaisseDateSql('p')}) BETWEEN ? AND ?
             AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'annul%'
             AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
             AND LOWER(COALESCE(bc.statut, '')) <> 'avoir'
             AND COALESCE(p.mode_paiement, bc.mode_paiement, 'Espèces') COLLATE utf8mb4_unicode_ci NOT IN ('Virement', 'TPE')
             ${afterLatestCaisseStartSql(bonComptantPaymentCaisseDateSql('p'))}
             AND ${bonComptantPaymentNetSql('p', 'bc')} > 0
           GROUP BY DATE(${bonComptantPaymentCaisseDateSql('p')})
        `,
      },
      {
        label: 'payments',
        field: 'paiementClientCaisse',
        sql: `
          SELECT DATE(p.created_at) AS jour,
                 COALESCE(SUM(${netAmountSql('p.montant_total', 'p.montant_ignorer')}), 0) AS total
            FROM payments p
           WHERE DATE(p.created_at) BETWEEN ? AND ?
             ${paymentIncludedInCaisseSql('p')}
             AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'annul%'
             AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'refus%'
             AND ${netAmountSql('p.montant_total', 'p.montant_ignorer')} > 0
             ${afterLatestCaisseStartSql('p.created_at')}
             AND p.type_paiement = 'Client'
           GROUP BY DATE(p.created_at)
        `,
      },
      {
        label: 'montant_libre_caisse',
        field: 'montantLibreCaisse',
        sql: `
          SELECT DATE(fce.opened_at) AS jour, COALESCE(SUM(fce.montant), 0) AS total
           FROM fond_caisse_entries fce
           WHERE DATE(fce.opened_at) BETWEEN ? AND ?
             AND fce.entry_type = 'caisse_libre'
             ${afterLatestCaisseStartSql('fce.opened_at')}
           GROUP BY DATE(fce.opened_at)
        `,
      },
      {
        label: 'transfert_vers_coffre',
        field: 'transfertVersCoffre',
        sql: `
          SELECT DATE(cof.opened_at) AS jour, COALESCE(SUM(cof.montant), 0) AS total
           FROM coffre cof
           WHERE DATE(cof.opened_at) BETWEEN ? AND ?
             AND cof.entry_type = 'transfer_from_caisse'
             ${afterLatestCaisseStartSql('cof.opened_at')}
             ${afterLatestCoffreStartSql('cof.opened_at')}
           GROUP BY DATE(cof.opened_at)
        `,
      },
      {
        label: 'transfert_vers_poche',
        field: 'transfertVersPoche',
        sql: `
          SELECT DATE(fce.opened_at) AS jour, COALESCE(SUM(fce.montant), 0) AS total
           FROM fond_caisse_entries fce
           WHERE DATE(fce.opened_at) BETWEEN ? AND ?
             AND fce.entry_type = 'transfer_to_poche'
             ${afterLatestCaisseStartSql('fce.opened_at')}
           GROUP BY DATE(fce.opened_at)
        `,
      },
      {
        label: 'sortie_remise',
        field: 'sortieRemise',
        sql: `
          SELECT mouvement.jour, COALESCE(SUM(mouvement.montant), 0) AS total
            FROM (
              SELECT DATE(fce.opened_at) AS jour, fce.montant
                FROM fond_caisse_entries fce
               WHERE fce.entry_type = 'sortie_remise'
                 ${afterLatestCaisseStartSql('fce.opened_at')}
              UNION ALL
              SELECT DATE(p.created_at) AS jour, p.montant_total AS montant
                FROM payments p
                INNER JOIN bons_comptant bc ON bc.id = p.bon_id AND p.bon_type = 'Comptant'
               WHERE p.mode_paiement = 'Remise'
                 AND p.payment_group_id = CONCAT('comptant-remise-', p.bon_id)
                 AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'annul%'
                 AND LOWER(COALESCE(p.statut, '')) NOT LIKE 'refus%'
                 AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
                 AND LOWER(COALESCE(bc.statut, '')) <> 'avoir'
                 ${afterLatestCaisseStartSql('p.created_at')}
            ) mouvement
           WHERE mouvement.jour BETWEEN ? AND ?
           GROUP BY mouvement.jour
        `,
      },
      {
        label: 'transfert_coffre_vers_poche',
        field: 'transfertCoffreVersPoche',
        sql: `
          SELECT DATE(cof.opened_at) AS jour, COALESCE(SUM(cof.montant), 0) AS total
           FROM coffre cof
           WHERE DATE(cof.opened_at) BETWEEN ? AND ?
             AND cof.entry_type = 'coffre_transfer_to_poche'
             ${afterLatestCoffreStartSql('cof.opened_at')}
           GROUP BY DATE(cof.opened_at)
        `,
      },
      {
        label: 'bons_charge',
        field: 'bonChargeInclusCaisse',
        sql: `
          SELECT DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at)) AS jour,
                 COALESCE(SUM(COALESCE(ci_sum.total_items, bc.montant_total, 0)), 0) AS total
            FROM bons_charge bc
            LEFT JOIN (
              SELECT bon_charge_id, SUM(total) AS total_items
                FROM charge_items
               GROUP BY bon_charge_id
            ) ci_sum ON ci_sum.bon_charge_id = bc.id
           WHERE DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at)) BETWEEN ? AND ?
             AND COALESCE(bc.inclus_en_caisse, 0) = 1
            AND COALESCE(bc.non_paye, 0) = 0
            AND NOT EXISTS (SELECT 1 FROM paiement_charge_nonpaye cp WHERE cp.bon_charge_id = bc.id)
             AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
             ${afterLatestCaisseStartSql('COALESCE(bc.inclus_en_caisse_at, bc.created_at)')}
           GROUP BY DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at))
        `,
      },
      { label: 'paiement_charge_nonpaye', field: 'bonChargeInclusCaisse', sql: `
          SELECT DATE(GREATEST(p.created_at, COALESCE(bc.inclus_en_caisse_at, bc.created_at))) AS jour, COALESCE(SUM(p.montant), 0) AS total
          FROM paiement_charge_nonpaye p
          JOIN bons_charge bc ON bc.id = p.bon_charge_id
          WHERE DATE(GREATEST(p.created_at, COALESCE(bc.inclus_en_caisse_at, bc.created_at))) BETWEEN ? AND ?
            AND COALESCE(bc.inclus_en_caisse, 0) = 1
            AND p.mode_paiement = 'Espèces'
            AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
            ${afterLatestCaisseStartSql('GREATEST(p.created_at, COALESCE(bc.inclus_en_caisse_at, bc.created_at))')}
          GROUP BY DATE(GREATEST(p.created_at, COALESCE(bc.inclus_en_caisse_at, bc.created_at)))
        `, },
      {
        label: 'avoirs_charge',
        field: 'avoirChargeInclusCaisse',
        sql: `
          SELECT DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at)) AS jour,
                 COALESCE(SUM(COALESCE(ci_sum.total_items, bc.montant_total, 0)), 0) AS total
            FROM avoirs_charge bc
            LEFT JOIN (
              SELECT avoir_charge_id, SUM(total) AS total_items
                FROM items_avoir_charge
               GROUP BY avoir_charge_id
            ) ci_sum ON ci_sum.avoir_charge_id = bc.id
           WHERE DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at)) BETWEEN ? AND ?
             AND COALESCE(bc.inclus_en_caisse, 0) = 1
             AND LOWER(COALESCE(bc.statut, '')) NOT LIKE 'annul%'
             ${afterLatestCaisseStartSql('COALESCE(bc.inclus_en_caisse_at, bc.created_at)')}
           GROUP BY DATE(COALESCE(bc.inclus_en_caisse_at, bc.created_at))
        `,
      },
      {
        label: 'bons_vehicule',
        field: 'bonVehicule',
        sql: `
          SELECT DATE(bv.created_at) AS jour, COALESCE(SUM(bv.montant_total), 0) AS total
            FROM bons_vehicule bv
           WHERE DATE(bv.created_at) BETWEEN ? AND ?
             AND LOWER(COALESCE(bv.statut, '')) NOT LIKE 'annul%'
             ${afterLatestCaisseStartSql('bv.created_at')}
           GROUP BY DATE(bv.created_at)
        `,
      },
      {
        label: 'avoirs_comptant',
        field: 'avoirComptant',
        sql: `
          SELECT DATE(COALESCE(acp.inclus_en_caisse_at, acp.created_at)) AS jour, COALESCE(SUM(acp.montant_total), 0) AS total
            FROM avoirs_comptant acp
           WHERE DATE(COALESCE(acp.inclus_en_caisse_at, acp.created_at)) BETWEEN ? AND ?
             AND COALESCE(acp.inclus_en_caisse, 1) = 1
             AND LOWER(COALESCE(acp.statut, '')) NOT LIKE 'annul%'
             ${afterLatestCaisseStartSql('COALESCE(acp.inclus_en_caisse_at, acp.created_at)')}
           GROUP BY DATE(COALESCE(acp.inclus_en_caisse_at, acp.created_at))
        `,
      },
    ];

    for (const query of queries) {
      const rows = await runMovementQuery(query.sql, params, query.label);
      for (const row of rows) {
        mergeMovement(movements, row.jour, { [query.field]: row.total });
      }
    }

    res.json({
      dateFrom,
      dateTo,
      data: Array.from(movements.values()).sort((a, b) => a.jour.localeCompare(b.jour)).map((row) => {
        const bonComptantPaye = toNumber(row.bonComptantPaye);
        const paiementBonComptantNonPaye = toNumber(row.paiementBonComptantNonPaye);
        const paiementClientCaisse = toNumber(row.paiementClientCaisse);
        const montantLibreCaisse = toNumber(row.montantLibreCaisse);
        const avoirChargeInclusCaisse = toNumber(row.avoirChargeInclusCaisse);
        const transfertVersCoffre = toNumber(row.transfertVersCoffre);
        const transfertVersPoche = toNumber(row.transfertVersPoche);
        const sortieRemise = toNumber(row.sortieRemise);
        const transfertCoffreVersPoche = toNumber(row.transfertCoffreVersPoche);
        const bonChargeInclusCaisse = toNumber(row.bonChargeInclusCaisse);
        const bonCommandeInclusCaisse = toNumber(row.bonCommandeInclusCaisse);
        const bonVehicule = toNumber(row.bonVehicule);
        const avoirComptant = toNumber(row.avoirComptant);
        const entrees = bonComptantPaye + paiementBonComptantNonPaye + paiementClientCaisse + montantLibreCaisse + avoirChargeInclusCaisse;
        const sorties = bonChargeInclusCaisse + bonVehicule + avoirComptant + transfertVersCoffre + transfertVersPoche + sortieRemise;

        return {
          jour: row.jour,
          bonComptantPaye,
          paiementBonComptantNonPaye,
          paiementClientCaisse,
          montantLibreCaisse,
          avoirChargeInclusCaisse,
          transfertVersCoffre,
          transfertVersPoche,
          sortieRemise,
          transfertCoffreVersPoche,
          bonChargeInclusCaisse,
          bonCommandeInclusCaisse,
          bonVehicule,
          avoirComptant,
          entrees,
          sorties,
          coffreEntrees: transfertVersCoffre,
          coffreSorties: transfertCoffreVersPoche,
          mouvementNetCoffre: transfertVersCoffre - transfertCoffreVersPoche,
          mouvementNet: entrees - sorties,
        };
      }),
    });
  } catch (error) {
    console.error('GET /fond-caisse/mouvements error:', error);
    res.status(500).json({ message: 'Erreur calcul fond de caisse', error: error?.sqlMessage || error?.message });
  }
});

export default router;
