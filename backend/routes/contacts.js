import { paymentDebtAmountSql } from '../utils/remiseSettlement.js';
import { ensureCommercialSalesSchema, commercialFlag } from '../utils/commercialSales.js';
import { canMarkClientTaoufik, parseClientTaoufik } from '../utils/clientTaoufik.js';
import { canDeleteClient, canDeleteContact } from '../../shared/clientDeletionPermission.js';
import { CONTACT_BALANCE_JOINS, TOTAL_CUMULE_EXPR, contactBalanceJoins } from '../utils/contactBalanceSql.js';
import { buildContactLedger } from '../utils/contactLedger.js';
import { enrichBonFreeLines } from '../utils/bonFreeLines.js';
import { isDetailLine } from '../utils/mouvementCalc.js';
import { buildChargePeriod, chargePeriodJoins } from '../utils/chargePeriod.js';
import { correctValidatedClientBon } from '../utils/clientHistoryCorrection.js';
import { requireRoles } from '../middleware/auth.js';
import { getClientCreditState } from '../utils/bonExceptionAuthorization.js';
import express from 'express';
import { ECOMMERCE_CONTACT_HISTORY_SQL, normalizeEcommerceHistory, ecommerceDebtSql } from '../utils/ecommerceContactHistory.js';
import ecommerceClientsRouter from './ecommerceClients.js';
import bcrypt from 'bcryptjs';
import pool from '../db/pool.js';
import { getRemisePaymentAccounts } from '../utils/remisePaymentAccounts.js';
import { parseReminderDays } from '../utils/contactReminder.js';
import { requireClientRemindersAccess } from '../middleware/clientCollaborationPermissions.js';
import { hasClientRemindersAccess } from '../utils/clientCollaborationPermissions.js';
import { CLIENT_LAST_PAYMENT_JOIN_SQL } from '../utils/clientLastPayment.js';
import { historyItemCostExpr } from '../utils/contactHistoryCost.js';
import { attachContactHistoryModification } from '../utils/contactHistoryModification.js';
import { clientChequeEcheancierJoinSql, clientChequeEcheancierTotalSql, clientChequeEcheancierListSql, tomorrowInCasablanca, parsePlafondEcheance } from '../utils/clientEcheancier.js';

const router = express.Router();

// The stored password never leaves the server: the edit form used to receive it
// and send it back, which replaced the client's password on every save.
const withoutPassword = (row) => {
  if (!row || typeof row !== 'object' || Array.isArray(row) || !('password' in row)) return row;
  const { password: _password, ...safe } = row;
  return safe;
};
router.use((_req, res, next) => {
  const json = res.json.bind(res);
  res.json = (payload) => {
    if (Array.isArray(payload)) return json(payload.map(withoutPassword));
    const safe = withoutPassword(payload);
    if (safe && typeof safe === 'object') {
      if (Array.isArray(safe.data)) return json({ ...safe, data: safe.data.map(withoutPassword) });
      if (safe.contact) return json({ ...safe, contact: withoutPassword(safe.contact) });
    }
    return json(safe);
  };
  next();
});
router.use('/ecommerce-clients', ecommerceClientsRouter);
router.use(async (req, res, next) => {
  try {
    await ensureCommercialSalesSchema();
    if (!req.user?.is_commercial_account && (req.user?.role !== 'PDG' || req.user?.type_compte != null)) {
      if (req.query.clientSubTab === 'commercial') return res.status(403).json({ message: 'Les clients commerciaux sont réservés au PDG.' });
      const id = Number(decodeURIComponent(req.path.split('/')[1] || ''));
      if (Number.isSafeInteger(id) && id > 0) {
        const [[contact]] = await pool.query('SELECT is_commercial FROM contacts WHERE id = ?', [id]);
        if (commercialFlag(contact?.is_commercial)) return res.status(403).json({ message: 'Les clients commerciaux sont réservés au PDG.' });
      }
    }
    next();
  } catch (error) { next(error); }
});
const GROUPED_CONTACT_COUNT_SQL = `COUNT(*) - COUNT(NULLIF(c.group_id, 0)) + COUNT(DISTINCT NULLIF(c.group_id, 0))`;

const REMINDER_RESPONSE_FIELDS = [
  'rappel_date',
  'rappel_jours_initial',
  'rappel_defini_le',
  'rappel_defini_par',
  'rappel_jours_restants',
];

function protectReminderFields(value, user) {
  if (value && value.plafond_echeance != null && Number(value.plafond_echeance) === 0 && value.plafond_echeance_reference != null) {
    value = { ...value, plafond_echeance: Number(value.plafond_echeance_reference) };
  }
  if (hasClientRemindersAccess(user) || !value || typeof value !== 'object') return value;
  const protectedValue = { ...value };
  for (const field of REMINDER_RESPONSE_FIELDS) delete protectedValue[field];
  return protectedValue;
}

const isProd = process.env.NODE_ENV === 'production';

const applyContactsFilters = ({ user, type, search, clientSubTab, groupId, dateFrom, dateTo, excludeCharge, onlyCharge }) => {
  let whereSql = ' WHERE c.deleted_at IS NULL AND c.archived_at IS NULL';
  const params = [];
  // Un compte commercial ne voit que ses clients commerciaux (créés par lui ou rattachés par le PDG).
  if (user?.is_commercial_account) {
    whereSql += ' AND COALESCE(c.is_commercial, 0) = 1 AND (c.created_by = ? OR c.commercial_id = ?)';
    params.push(Number(user.id), Number(user.id));
  } else if (user?.role !== 'PDG' || user?.type_compte != null) whereSql += ' AND COALESCE(c.is_commercial, 0) = 0';
  if (clientSubTab === 'commercial') whereSql += " AND c.type = 'Client' AND COALESCE(c.is_commercial, 0) = 1";

  if (type && (type === 'Client' || type === 'Fournisseur')) {
    whereSql += ' AND c.type = ?';
    params.push(type);
  }

  if (search && String(search).trim() !== '') {
    const like = `%${String(search).trim()}%`;
    whereSql += ' AND (CAST(c.id AS CHAR) LIKE ? OR c.nom_complet LIKE ? OR c.societe LIKE ? OR c.telephone LIKE ?)';
    params.push(like, like, like, like);
  }

  if (clientSubTab && type === 'Client') {
    if (clientSubTab === 'backoffice') {
      // Clients du back-office : tout ce qui ne vient pas du site (y compris les anciens contacts sans source).
      whereSql += " AND (c.source IS NULL OR c.source <> 'ecommerce')";
    } else if (clientSubTab === 'ecommerce-all') {
      // Tous les comptes créés sur le site, demandes artisan/promoteur en attente comprises.
      whereSql += " AND c.source = 'ecommerce'";
    } else if (clientSubTab === 'ecommerce') {
      whereSql += " AND c.source = 'ecommerce' AND (c.demande_artisan IS NULL OR c.demande_artisan = 0 OR c.artisan_approuve = 1)";
    } else if (clientSubTab === 'artisan-requests') {
      whereSql += ' AND (c.demande_artisan = 1) AND (c.artisan_approuve IS NULL OR c.artisan_approuve = 0)';
    }
  }

  if (groupId !== undefined && groupId !== null && String(groupId).trim() !== '') {
    const n = Number(groupId);
    if (!Number.isFinite(n) || n <= 0) {
      // ignore invalid groupId (keeps backward compatibility)
    } else {
      whereSql += ' AND c.group_id = ?';
      params.push(n);
    }
  }

  if (dateFrom && String(dateFrom).trim() !== '') {
    whereSql += ' AND DATE(c.created_at) >= ?';
    params.push(String(dateFrom).trim());
  }

  if (dateTo && String(dateTo).trim() !== '') {
    whereSql += ' AND DATE(c.created_at) <= ?';
    params.push(String(dateTo).trim());
  }

  if (excludeCharge) {
    whereSql += ' AND (c.is_charge IS NULL OR c.is_charge = 0)';
  }

  if (onlyCharge) {
    whereSql += ' AND c.is_charge = 1';
  }

  return { whereSql, params };
};

// Normalize phone in SQL (keep last 9 digits) to robustly link e-commerce data to contacts
// without relying solely on ecommerce_orders.user_id.
const phone9Sql = (expr) => {
  // Remove common non-digit chars; keep last 9 digits to ignore country code/prefix.
  const cleaned = `RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${expr}, ''), ' ', ''), '+', ''), '-', ''), '(', ''), ')', ''), '.', ''), '/', ''), ',', ''), 9)`;
  // Force a single collation/charset for comparisons (digits only) to avoid
  // "Illegal mix of collations" errors when DB tables use different utf8mb4 collations.
  return `CONVERT(${cleaned} USING ascii)`;
};

const CONTACT_PHONE_MAP_SUBQUERY = `
  SELECT
    ${phone9Sql('telephone')} AS phone9,
    MIN(id) AS contact_id
  FROM contacts
  WHERE telephone IS NOT NULL AND TRIM(telephone) <> ''
  GROUP BY ${phone9Sql('telephone')}
`;

// Les bons comptant sont payes immediatement : ils sont exclus du solde cumule client.
const BALANCE_EXPR = `
  CASE
    WHEN c.type = 'Client' THEN
      COALESCE(c.solde, 0)
      - COALESCE(ventes_client.total_ventes, 0)
      - COALESCE(ventes_ecommerce.total_ventes, 0)
      + COALESCE(paiements_client.total_paiements, 0)
      + COALESCE(avoirs_client.total_avoirs, 0)
      - COALESCE(charges_client.total_charges, 0)
      + COALESCE(avoirs_charge.total_avoirs_charge, 0)
    WHEN c.type = 'Fournisseur' THEN
      COALESCE(c.solde, 0)
      + COALESCE(achats_fournisseur.total_achats, 0)
      - COALESCE(sorties_vendre_fournisseur.total_sorties, 0)
      - COALESCE(paiements_fournisseur.total_paiements, 0)
      - COALESCE(avoirs_fournisseur.total_avoirs, 0)
      + COALESCE(avoirs_vendre_fournisseur.total_avoirs, 0)
    ELSE COALESCE(c.solde, 0)
  END
`;

// Convention frontend : solde_initial + sorties - paiements - avoirs (bons comptant exclus)
// positif = client doit de l'argent, nÃ©gatif = crÃ©dit en faveur du client
const PAYMENT_TOTAL_SQL = paymentDebtAmountSql();
const PAYMENT_TOTAL_SQL_P = paymentDebtAmountSql('p');

const SUPPLIER_PAYMENT_SUM_EXPR = `
  SUM(
    CASE
      WHEN COALESCE(payment, 0) = 1 THEN -(${PAYMENT_TOTAL_SQL})
      ELSE ${PAYMENT_TOTAL_SQL}
    END
  )
`;

// Optimized single-contact query (avoids full-table GROUP BY subqueries).
// Used for GET /:id and PUT /:id responses to prevent long-running requests.
const SINGLE_CONTACT_QUERY = () => `
  SELECT
    c.*,
    DATEDIFF(c.rappel_date, CURDATE()) AS rappel_jours_restants,
    cg.name AS group_name,
    ${clientChequeEcheancierTotalSql()} AS cheques_echeanciers,
    -- Total Ventes
    (
      CASE
        WHEN c.type = 'Client' THEN
            COALESCE((SELECT SUM(montant_total) FROM bons_sortie WHERE client_id = c.id AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
            + COALESCE((SELECT SUM(${ecommerceDebtSql('o')}) FROM ecommerce_orders o INNER JOIN contacts c_link ON o.user_id = c_link.id WHERE c_link.type = 'Client' AND o.is_solde = 1 AND o.status IN ('pending','confirmed','processing','shipped','delivered') AND LOWER(COALESCE(o.status, '')) NOT IN ('cancelled','refunded') AND o.user_id = c.id), 0)
            + COALESCE((SELECT SUM(montant_total) FROM bons_charge WHERE client_id = c.id AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
            - COALESCE((SELECT SUM(montant_total) FROM avoirs_charge WHERE client_id = c.id AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
        WHEN c.type = 'Fournisseur' THEN
          COALESCE((
            SELECT SUM(bc.montant_total)
            FROM bons_commande bc
            WHERE bc.fournisseur_id = c.id
              AND LOWER(TRIM(bc.statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
          ), 0) -
          COALESCE((
            SELECT SUM(bs.montant_total)
            FROM bons_sortie bs
            WHERE bs.fournisseur_id = c.id
              AND COALESCE(bs.vendre_au_fournisseur, 0) = 1
              AND LOWER(TRIM(bs.statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
          ), 0)
        ELSE 0
      END
    ) AS total_ventes,
    -- Total Paiements
    (
      CASE
        WHEN c.type = 'Client' THEN
          COALESCE((
            SELECT SUM(${PAYMENT_TOTAL_SQL_P})
            FROM payments p
            WHERE p.type_paiement = 'Client'
              AND p.contact_id = c.id
              AND LOWER(TRIM(p.statut)) NOT LIKE 'annul%'
              AND LOWER(TRIM(p.statut)) NOT IN ('annulÃ©','annule','supprimÃ©','supprime','brouillon','refusÃ©','refuse','expirÃ©','expire')
          ), 0)
        WHEN c.type = 'Fournisseur' THEN
          COALESCE((
            SELECT ${SUPPLIER_PAYMENT_SUM_EXPR}
            FROM payments pf
            WHERE pf.type_paiement = 'Fournisseur'
              AND pf.contact_id = c.id
              AND LOWER(TRIM(pf.statut)) NOT LIKE 'annul%'
              AND LOWER(TRIM(pf.statut)) NOT IN ('annulÃ©','annule','supprimÃ©','supprime','brouillon','refusÃ©','refuse','expirÃ©','expire')
          ), 0)
        ELSE 0
      END
    ) AS total_paiements,
    -- Total Avoirs
    (
      CASE
        WHEN c.type = 'Client' THEN
          COALESCE((
            SELECT SUM(ac.montant_total)
            FROM avoirs_client ac
            WHERE ac.client_id = c.id
              AND ac.statut IN ('En attente','ValidÃ©','AppliquÃ©')
              AND LOWER(TRIM(ac.statut)) NOT IN ('annulÃ©','annule','supprimÃ©','supprime','brouillon','refusÃ©','refuse','expirÃ©','expire')
          ), 0)
        WHEN c.type = 'Fournisseur' THEN
          COALESCE((
            SELECT SUM(af.montant_total)
            FROM avoirs_fournisseur af
            WHERE af.fournisseur_id = c.id
              AND LOWER(TRIM(af.statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
          ), 0) -
          COALESCE((
            SELECT SUM(acf.montant_total)
            FROM avoirs_client acf
            WHERE acf.fournisseur_id = c.id
              AND COALESCE(acf.vendre_au_fournisseur, 0) = 1
              AND LOWER(TRIM(acf.statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
          ), 0)
        ELSE 0
      END
    ) AS total_avoirs,
    (
      CASE
        WHEN c.type = 'Client' THEN
          COALESCE(c.solde, 0)
          - COALESCE((
            SELECT SUM(bs.montant_total)
            FROM bons_sortie bs
            WHERE bs.client_id = c.id
              AND LOWER(TRIM(bs.statut)) NOT IN ('annulé','annule','supprimé','supprime','brouillon','refusé','refuse','expiré','expire')
          ), 0)
          - COALESCE((
            SELECT SUM(${ecommerceDebtSql('o')})
            FROM ecommerce_orders o
            WHERE o.is_solde = 1
              AND o.status IN ('pending','confirmed','processing','shipped','delivered')
              AND LOWER(COALESCE(o.status, '')) NOT IN ('cancelled','refunded')
              AND o.user_id = c.id
          ), 0)
          - COALESCE((
            SELECT SUM(bch.montant_total)
            FROM bons_charge bch
            WHERE bch.client_id = c.id
              AND LOWER(TRIM(bch.statut)) NOT IN ('annulé','annule','supprimé','supprime','brouillon','refusé','refuse','expiré','expire')
          ), 0)
          + COALESCE((
            SELECT SUM(bch.montant_total)
            FROM avoirs_charge bch
            WHERE bch.client_id = c.id
              AND LOWER(TRIM(bch.statut)) NOT IN ('annulé','annule','supprimé','supprime','brouillon','refusé','refuse','expiré','expire')
          ), 0)
          + COALESCE((
            SELECT SUM(${PAYMENT_TOTAL_SQL_P})
            FROM payments p
            WHERE p.type_paiement = 'Client'
              AND p.contact_id = c.id
              AND LOWER(TRIM(p.statut)) NOT LIKE 'annul%'
              AND LOWER(TRIM(p.statut)) NOT IN ('annulé','annule','supprimé','supprime','brouillon','refusé','refuse','expiré','expire')
          ), 0)
          + COALESCE((
            SELECT SUM(ac.montant_total)
            FROM avoirs_client ac
            WHERE ac.client_id = c.id
              AND ac.statut IN ('En attente','Validé','Appliqué')
              AND LOWER(TRIM(ac.statut)) NOT IN ('annulé','annule','supprimé','supprime','brouillon','refusé','refuse','expiré','expire')
          ), 0)
        WHEN c.type = 'Fournisseur' THEN
          COALESCE(c.solde, 0)
          + COALESCE((
            SELECT SUM(bc.montant_total)
            FROM bons_commande bc
            WHERE bc.fournisseur_id = c.id
              AND LOWER(TRIM(bc.statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
          ), 0)
          - COALESCE((
            SELECT SUM(bs.montant_total)
            FROM bons_sortie bs
            WHERE bs.fournisseur_id = c.id
              AND COALESCE(bs.vendre_au_fournisseur, 0) = 1
              AND LOWER(TRIM(bs.statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
          ), 0)
          - COALESCE((
            SELECT ${SUPPLIER_PAYMENT_SUM_EXPR}
            FROM payments pf
            WHERE pf.type_paiement = 'Fournisseur'
              AND pf.contact_id = c.id
              AND LOWER(TRIM(pf.statut)) NOT LIKE 'annul%'
              AND LOWER(TRIM(pf.statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
          ), 0)
          - COALESCE((
            SELECT SUM(af.montant_total)
            FROM avoirs_fournisseur af
            WHERE af.fournisseur_id = c.id
              AND LOWER(TRIM(af.statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
          ), 0)
          + COALESCE((
            SELECT SUM(acf.montant_total)
            FROM avoirs_client acf
            WHERE acf.fournisseur_id = c.id
              AND COALESCE(acf.vendre_au_fournisseur, 0) = 1
              AND LOWER(TRIM(acf.statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
          ), 0)
        ELSE COALESCE(c.solde, 0)
      END
    ) AS solde_cumule
  FROM contacts c
  LEFT JOIN contact_groups cg ON cg.id = c.group_id
  WHERE c.id = ? AND c.deleted_at IS NULL
`;

// GET /api/contacts - Get all contacts with optional type filter (avec solde_cumule calculÃ©) et pagination
// Page Charges : semaine en cours (periodFrom = lundi) ou archives (periodTo = dimanche dernier).
// Les soldes et le total sont calculés sur les mouvements de la période uniquement.
async function listChargesForPeriod(req, res, period) {
  const { page = 1, limit = 50, search, groupId, sortBy, sortDir } = req.query;
  const pageNumber = Math.max(1, parseInt(page) || 1);
  const pageSize = Math.max(1, parseInt(limit) || 50);
  const { whereSql, params: filterParams } = applyContactsFilters({ user: req.user, type: 'Client', search, groupId, onlyCharge: true });
  const joins = chargePeriodJoins(period);
  const fromSql = `FROM contacts c ${joins.sql} ${whereSql} AND ${joins.visibleSql}`;
  const baseParams = [...joins.params, ...filterParams, ...joins.visibleParams];
  const direction = String(sortDir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  const sortExpr = ({ nom: 'c.nom_complet', nom_complet: 'c.nom_complet', societe: 'c.societe', solde: 'solde_cumule', solde_cumule: 'solde_cumule', total_cumule: 'total_cumule', created_at: 'c.created_at' })[String(sortBy || '').toLowerCase()] || 'c.nom_complet';
  const orderSql = sortExpr === 'solde_cumule' || sortExpr === 'total_cumule'
    ? `${sortExpr} ${direction}, c.id ${direction}`
    : `COALESCE(${sortExpr}, '') ${direction}, c.id ${direction}`;

  const [[totals]] = await pool.query(
    `SELECT COUNT(*) AS total, ${GROUPED_CONTACT_COUNT_SQL} AS totalGrouped, COALESCE(SUM(${joins.totalExpr}), 0) AS grandTotal ${fromSql}`,
    baseParams,
  );
  const [rows] = await pool.query(
    `SELECT c.*, cg.name AS group_name, ${joins.totalExpr} AS total_cumule, -${joins.totalExpr} AS solde_cumule,
       ${joins.movementsExpr} AS mouvements_periode
     FROM contacts c LEFT JOIN contact_groups cg ON cg.id = c.group_id ${joins.sql} ${whereSql} AND ${joins.visibleSql}
     ORDER BY ${orderSql} LIMIT ?, ?`,
    [...baseParams, (pageNumber - 1) * pageSize, pageSize],
  );
  const total = Number(totals.total || 0);
  res.json({
    data: rows.map(row => protectReminderFields({
      ...row,
      total_cumule: Number(row.total_cumule || 0),
      solde_cumule: Number(row.solde_cumule || 0),
      mouvements_periode: Number(row.mouvements_periode || 0),
    }, req.user)),
    pagination: { page: pageNumber, limit: pageSize, total, totalGrouped: Number(totals.totalGrouped || 0), totalPages: Math.ceil(total / pageSize) },
    grandTotalCumule: Number(totals.grandTotal || 0),
    period: { from: period.from, to: period.to },
  });
}

router.get('/', async (req, res) => {
  try {
    if (req.query.only_charge === 'true' && (req.query.periodFrom || req.query.periodTo)) {
      let period;
      try { period = buildChargePeriod({ from: req.query.periodFrom, to: req.query.periodTo }); }
      catch (error) { return res.status(400).json({ error: error.message }); }
      return await listChargesForPeriod(req, res, period);
    }
    const { type, page = 1, limit = 50, search, clientSubTab, groupId, sortBy, sortDir, dateFrom, dateTo, exclude_charge, only_charge } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    const normalizedSortDir = String(sortDir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
    const normalizedSortBy = String(sortBy || '').toLowerCase().trim();
    const sortMap = {
      created_at: 'c.created_at',
      nom: 'c.nom_complet',
      nom_complet: 'c.nom_complet',
      societe: 'c.societe',
      solde: 'solde_cumule',
      solde_cumule: 'solde_cumule',
      total_cumule: 'total_cumule',
    };
    const sortExpr = sortMap[normalizedSortBy] || sortMap.nom_complet;
    const referenceSearch = String(search || '').trim();
    const isReferenceSearch = /^\d+$/.test(referenceSearch);

    // RequÃªte pour compter le total
    const { whereSql: countWhereSql, params: countParams } = applyContactsFilters({ user: req.user, type, search, clientSubTab, groupId, dateFrom, dateTo, excludeCharge: exclude_charge === 'true', onlyCharge: only_charge === 'true' });
    const countQuery = `
      SELECT COUNT(*) AS total,
             ${GROUPED_CONTACT_COUNT_SQL} AS totalGrouped
      FROM contacts c${countWhereSql}`;

    const [countResult] = await pool.execute(countQuery, countParams);
    const total = countResult[0].total;

    // total_ventes/paiements/avoirs sont aussi exposÃ©s (sommes brutes par contact)
    // pour permettre au frontend de calculer son propre solde_cumule avec sa convention.
    let query = `
      SELECT
        c.*,
        dernier_paiement.id AS dernier_paiement_id,
        dernier_paiement.montant_total AS dernier_paiement_montant,
        COALESCE(dernier_paiement.date_paiement, dernier_paiement.created_at) AS dernier_paiement_date,
        DATEDIFF(c.rappel_date, CURDATE()) AS rappel_jours_restants,
        cg.name AS group_name,
        COALESCE(client_cheques_echeanciers.total, 0) AS cheques_echeanciers,
        ${BALANCE_EXPR} AS solde_cumule,
        ${TOTAL_CUMULE_EXPR} AS total_cumule,
        (
          COALESCE(ventes_client.total_ventes, 0)
          + COALESCE(ventes_ecommerce.total_ventes, 0)
          + COALESCE(charges_client.total_charges, 0)
          - COALESCE(avoirs_charge.total_avoirs_charge, 0)
          + COALESCE(achats_fournisseur.total_achats, 0)
          - COALESCE(sorties_vendre_fournisseur.total_sorties, 0)
        ) AS total_ventes,
        (
          COALESCE(paiements_client.total_paiements, 0)
          + COALESCE(paiements_fournisseur.total_paiements, 0)
        ) AS total_paiements,
        (
          COALESCE(avoirs_client.total_avoirs, 0)
          + COALESCE(avoirs_fournisseur.total_avoirs, 0)
          - COALESCE(avoirs_vendre_fournisseur.total_avoirs, 0)
        ) AS total_avoirs
      FROM contacts c

      LEFT JOIN contact_groups cg ON cg.id = c.group_id

      ${CLIENT_LAST_PAYMENT_JOIN_SQL}
      ${clientChequeEcheancierJoinSql()}

      ${CONTACT_BALANCE_JOINS}
    `;

    const { whereSql, params } = applyContactsFilters({ user: req.user, type, search, clientSubTab, groupId, dateFrom, dateTo, excludeCharge: exclude_charge === 'true', onlyCharge: only_charge === 'true' });
    query += whereSql;
    // IMPORTANT: ordering must be done in SQL to keep pagination correct.
    // Use a whitelist to prevent SQL injection.
    // IMPORTANT: always group contacts with the same group_id together so that
    // paginated results never split a group's members across different pages.
    // Contacts without a group (group_id IS NULL) sort after grouped ones.
    const groupPrefix = 'CASE WHEN c.group_id IS NOT NULL THEN 0 ELSE 1 END, c.group_id';
    const referenceSearchOrder = isReferenceSearch
      ? `CASE
          WHEN CAST(c.id AS CHAR) = ? THEN 0
          WHEN CAST(c.id AS CHAR) LIKE ? THEN 1
          WHEN CAST(c.id AS CHAR) LIKE ? THEN 2
          ELSE 3
        END, CHAR_LENGTH(CAST(c.id AS CHAR)), CAST(c.id AS UNSIGNED),`
      : '';
    const canUseReminders = hasClientRemindersAccess(req.user);
    const useReminderPriority = canUseReminders
      && (normalizedSortBy === 'rappel' || (!normalizedSortBy && type === 'Client'));
    if (useReminderPriority) {
      query += ` ORDER BY ${referenceSearchOrder}
        CASE WHEN c.rappel_date IS NULL THEN 1 ELSE 0 END,
        c.rappel_date ASC,
        ${groupPrefix},
        COALESCE(c.nom_complet, '') ASC,
        c.id ASC`;
    } else if (sortExpr === 'solde_cumule' || sortExpr === 'total_cumule') {
      query += ` ORDER BY ${referenceSearchOrder} ${sortExpr} ${normalizedSortDir}, ${groupPrefix}, c.id ${normalizedSortDir}`;
    } else {
      // Keep explicit user sort first; group ordering is only a tie-breaker.
      query += ` ORDER BY ${referenceSearchOrder} COALESCE(${sortExpr}, '') ${normalizedSortDir}, ${groupPrefix}, c.id ${normalizedSortDir}`;
    }
    query += ' LIMIT ?, ?';
    if (isReferenceSearch) {
      params.push(referenceSearch, `${referenceSearch}%`, `%${referenceSearch}%`);
    }
    params.push(offset, parseInt(limit));

    // NOTE: MySQL/MariaDB prepared statements may fail with LIMIT placeholders.
    // Use pool.query (text protocol) to allow `LIMIT ?, ?`.
    const [rows] = await pool.query(query, params);

    console.log(`=== CONTACTS RÃ‰CUPÃ‰RÃ‰S (PAGINÃ‰S) ===`);
    console.log(`Page: ${page}, Limit: ${limit}, Total: ${total}`);
    console.log(`RÃ©sultats: ${rows.length} contacts`);
    console.log(`Type filter: ${type || 'Tous'}`);

    // Convertir les champs numÃ©riques pour Ã©viter les problÃ¨mes de type cÃ´tÃ© JS
    const processedRows = rows.map(row => protectReminderFields({
      ...row,
      solde_cumule: Number(row.solde_cumule || 0),
      total_cumule: row.total_cumule !== null && row.total_cumule !== undefined ? Number(row.total_cumule) : null,
      total_ventes: Number(row.total_ventes || 0),
      total_paiements: Number(row.total_paiements || 0),
      total_avoirs: Number(row.total_avoirs || 0),
      dernier_paiement_montant: row.dernier_paiement_id == null ? null : Number(row.dernier_paiement_montant || 0),
      plafond_echeance: row.plafond_echeance == null ? null : Number(row.plafond_echeance),
      cheques_echeanciers: Number(row.cheques_echeanciers || 0),
    }, req.user));

    processedRows.forEach((contact, index) => {
      if (index < 10) { // Afficher les 10 premiers pour debug
        console.log(`${index + 1}. ID: ${contact.id}, Nom: ${contact.nom_complet}, Type: ${contact.type}, Solde initial: ${contact.solde}, Solde cumulÃ©: ${contact.solde_cumule}`);
      }
    });

    if (processedRows.length > 10) {
      console.log(`... et ${processedRows.length - 10} autres contacts`);
    }

    // Calcul des totaux globaux (tous les clients filtrÃ©s, pas seulement la page)
    const { whereSql: totalWhereSql, params: totalParams } = applyContactsFilters({ user: req.user, type, search, clientSubTab, groupId, dateFrom, dateTo, excludeCharge: exclude_charge === 'true', onlyCharge: only_charge === 'true' });
    const totalCumuleQuery = `
      SELECT
        COALESCE(SUM(CASE 
          WHEN c.type = 'Client' THEN
            COALESCE(c.solde, 0)
            + COALESCE((SELECT SUM(montant_total) FROM bons_sortie WHERE client_id = c.id AND LOWER(TRIM(statut)) NOT IN ('annulÃ©','annule','supprimÃ©','supprime','brouillon','refusÃ©','refuse','expirÃ©','expire')), 0)
            + COALESCE((SELECT SUM(${ecommerceDebtSql('o')}) FROM ecommerce_orders o INNER JOIN contacts c_link ON o.user_id = c_link.id WHERE c_link.type = 'Client' AND o.is_solde = 1 AND o.status IN ('pending','confirmed','processing','shipped','delivered') AND LOWER(COALESCE(o.status, '')) NOT IN ('cancelled','refunded') AND o.user_id = c.id), 0)
            + COALESCE((SELECT SUM(montant_total) FROM bons_charge WHERE client_id = c.id AND LOWER(TRIM(statut)) NOT IN ('annulÃ©','annule','supprimÃ©','supprime','brouillon','refusÃ©','refuse','expirÃ©','expire')), 0)
            - COALESCE((SELECT SUM(montant_total) FROM avoirs_charge WHERE client_id = c.id AND LOWER(TRIM(statut)) NOT IN ('annulÃ©','annule','supprimÃ©','supprime','brouillon','refusÃ©','refuse','expirÃ©','expire')), 0)
            - COALESCE((SELECT SUM(${PAYMENT_TOTAL_SQL}) FROM payments WHERE type_paiement = 'Client' AND contact_id = c.id AND LOWER(TRIM(statut)) NOT LIKE 'annul%' AND LOWER(TRIM(statut)) NOT IN ('annulÃ©','annule','supprimÃ©','supprime','brouillon','refusÃ©','refuse','expirÃ©','expire')), 0)
            - COALESCE((SELECT SUM(montant_total) FROM avoirs_client WHERE client_id = c.id AND statut IN ('En attente','ValidÃ©','AppliquÃ©') AND LOWER(TRIM(statut)) NOT IN ('annulÃ©','annule','supprimÃ©','supprime','brouillon','refusÃ©','refuse','expirÃ©','expire')), 0)
          WHEN c.type = 'Fournisseur' THEN
            COALESCE(c.solde, 0)
            + COALESCE((SELECT SUM(montant_total) FROM bons_commande WHERE fournisseur_id = c.id AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
            - COALESCE((SELECT SUM(montant_total) FROM bons_sortie WHERE fournisseur_id = c.id AND COALESCE(vendre_au_fournisseur, 0) = 1 AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
            - COALESCE((SELECT ${SUPPLIER_PAYMENT_SUM_EXPR} FROM payments WHERE type_paiement = 'Fournisseur' AND contact_id = c.id AND LOWER(TRIM(statut)) NOT LIKE 'annul%' AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
            - COALESCE((SELECT SUM(montant_total) FROM avoirs_fournisseur WHERE fournisseur_id = c.id AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
            + COALESCE((SELECT SUM(montant_total) FROM avoirs_client WHERE fournisseur_id = c.id AND COALESCE(vendre_au_fournisseur, 0) = 1 AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
          ELSE NULL 
        END), 0) AS grand_total_cumule,
        COALESCE(SUM(CASE 
          WHEN c.type = 'Client' THEN
            COALESCE((SELECT SUM(montant_total) FROM bons_sortie WHERE client_id = c.id AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
          WHEN c.type = 'Fournisseur' THEN
            COALESCE((SELECT SUM(montant_total) FROM bons_commande WHERE fournisseur_id = c.id AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
            - COALESCE((SELECT SUM(montant_total) FROM bons_sortie WHERE fournisseur_id = c.id AND COALESCE(vendre_au_fournisseur, 0) = 1 AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
          ELSE NULL 
        END), 0) AS grand_total_ventes,
        COALESCE(SUM(CASE
          WHEN c.type = 'Client' THEN COALESCE(c.solde, 0)
          WHEN c.type = 'Fournisseur' THEN COALESCE(c.solde, 0)
          ELSE NULL
        END), 0) AS grand_total_solde_initial,
        COALESCE(SUM(CASE
          WHEN c.type = 'Client' THEN
            COALESCE((SELECT SUM(${PAYMENT_TOTAL_SQL}) FROM payments WHERE type_paiement = 'Client' AND contact_id = c.id AND LOWER(TRIM(statut)) NOT LIKE 'annul%' AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
          WHEN c.type = 'Fournisseur' THEN
            COALESCE((SELECT ${SUPPLIER_PAYMENT_SUM_EXPR} FROM payments WHERE type_paiement = 'Fournisseur' AND contact_id = c.id AND LOWER(TRIM(statut)) NOT LIKE 'annul%' AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
          ELSE NULL 
        END), 0) AS grand_total_paiements,
        COALESCE(SUM(CASE 
          WHEN c.type = 'Client' THEN
            COALESCE((SELECT SUM(montant_total) FROM avoirs_client WHERE client_id = c.id AND statut IN ('En attente','Valide','Applique') AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
          WHEN c.type = 'Fournisseur' THEN
            COALESCE((SELECT SUM(montant_total) FROM avoirs_fournisseur WHERE fournisseur_id = c.id AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
            - COALESCE((SELECT SUM(montant_total) FROM avoirs_client WHERE fournisseur_id = c.id AND COALESCE(vendre_au_fournisseur, 0) = 1 AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')), 0)
          ELSE NULL 
        END), 0) AS grand_total_avoirs
      FROM contacts c${totalWhereSql}
    `;
    const [totalCumuleResult] = await pool.query(totalCumuleQuery, totalParams);
    const grandTotalCumule = Number(totalCumuleResult[0]?.grand_total_cumule || 0);
    const grandTotalSoldeInitial = Number(totalCumuleResult[0]?.grand_total_solde_initial || 0);
    const grandTotalVentes = Number(totalCumuleResult[0]?.grand_total_ventes || 0);
    const grandTotalPaiements = Number(totalCumuleResult[0]?.grand_total_paiements || 0);
    const grandTotalAvoirs = Number(totalCumuleResult[0]?.grand_total_avoirs || 0);

    // Retourner les donnÃ©es avec mÃ©tadonnÃ©es de pagination
    res.json({
      data: processedRows,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: total,
        totalGrouped: Number(countResult[0].totalGrouped),
        totalPages: Math.ceil(total / parseInt(limit))
      },
      grandTotalCumule,
      grandTotalSoldeInitial,
      grandTotalVentes,
      grandTotalPaiements,
      grandTotalAvoirs,
    });
  } catch (error) {
    console.error('Error fetching contacts:', error);
    res.status(500).json({
      error: 'Failed to fetch contacts',
      details: error?.sqlMessage || error?.message,
      code: error?.code,
    });
  }
});

const BON_CONTACT_FIELDS = `c.id, c.type, c.nom_complet, c.nom, c.societe, c.telephone,
  c.email, c.adresse, c.ice, c.solde, c.bloque, c.is_charge, c.is_commercial, c.commercial_id, c.created_by, c.created_at, c.updated_at`;

router.get('/bon-directory', async (_req, res, next) => {
  try {
    const [rows] = await pool.query(`
      SELECT ${BON_CONTACT_FIELDS}
      FROM contacts c
      WHERE c.deleted_at IS NULL AND c.archived_at IS NULL AND c.type IN ('Client', 'Fournisseur')
      ORDER BY c.nom_complet, c.id
    `);
    res.set('Cache-Control', 'no-store').json(rows);
  } catch (error) {
    next(error);
  }
});

router.get('/payment-directory', async (_req, res, next) => {
  try {
    const [rows] = await pool.query(`
      SELECT id, type, nom_complet, nom, societe, telephone, is_remise_pour_maalem, solde, is_charge, is_commercial, commercial_id, created_by
      FROM contacts
      WHERE deleted_at IS NULL AND archived_at IS NULL
        AND (type = 'Fournisseur' OR (type = 'Client' AND COALESCE(is_charge, 0) = 0))
      ORDER BY nom_complet, id
    `);
    res.set('Cache-Control', 'no-store').json(rows);
  } catch (error) {
    next(error);
  }
});

router.get(['/:id/payment-balance', '/:id/bon-contact'], async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ message: 'Identifiant de contact invalide.' });
  }
  const fields = /\/bon-contact\/?$/i.test(req.path)
    ? `${BON_CONTACT_FIELDS}, c.plafond, c.montant_garantie, c.plafond_echeance,
       c.plafond_echeance_reference, ${clientChequeEcheancierTotalSql()} AS cheques_echeanciers`
    : 'c.id, c.type';
  const { sql, params } = contactBalanceJoins(id);
  try {
    const [[row]] = await pool.query(`
      SELECT STRAIGHT_JOIN ${fields}, (${TOTAL_CUMULE_EXPR}) AS total_cumule
      FROM contacts c
      ${sql}
      WHERE c.id = ? AND c.deleted_at IS NULL AND c.type IN ('Client', 'Fournisseur')
    `, [...params, id]);
    if (!row) return res.status(404).json({ message: 'Contact introuvable.' });
    res.set('Cache-Control', 'no-store').json({ ...row, total_cumule: Number(row.total_cumule) });
  } catch (error) {
    next(error);
  }
});

router.get('/archives', requireRoles('PDG', 'Manager', 'ManagerPlus', 'Chauffeur', 'ChefChauffeur'), async (req, res, next) => {
  const { kind = 'client' } = req.query;
  if (!['client', 'fournisseur', 'charge'].includes(kind)) {
    return res.status(400).json({ message: 'Type de contact invalide.' });
  }
  if (kind === 'charge' && req.user.role !== 'PDG') {
    return res.status(403).json({ message: 'Accès aux charges réservé au PDG.' });
  }
  const page = Math.min(100000, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
  const search = String(req.query.search ?? '').trim().slice(0, 100);
  const limit = 25;
  const type = kind === 'fournisseur' ? 'Fournisseur' : 'Client';
  const where = `WHERE deleted_at IS NULL AND archived_at IS NOT NULL
    AND type = ? AND COALESCE(is_charge, 0) ${kind === 'charge' ? '<>' : '='} 0
    ${search ? 'AND (nom_complet LIKE ? OR societe LIKE ? OR CAST(id AS CHAR) = ?)' : ''}`;
  const params = search ? [type, `%${search}%`, `%${search}%`, search] : [type];
  try {
    const [[count]] = await pool.query(`SELECT COUNT(*) AS total FROM contacts ${where}`, params);
    const dataPage = Math.min(page, Math.max(1, Math.ceil(Number(count.total) / limit)));
    const [data] = await pool.query(
      `SELECT id, nom_complet, societe, archived_at, archive_reason FROM contacts
       ${where} ORDER BY archived_at DESC, id DESC LIMIT ? OFFSET ?`,
      [...params, limit, (dataPage - 1) * limit]
    );
    return res.json({ data, pagination: { page: dataPage, totalPages: Math.ceil(Number(count.total) / limit) } });
  } catch (error) { return next(error); }
});

router.patch('/:id/archive', requireRoles('PDG'), async (req, res, next) => {
  const id = Number(req.params.id);
  const archived = req.body?.archived;
  if (!Number.isSafeInteger(id) || id <= 0 || typeof archived !== 'boolean') {
    return res.status(400).json({ message: 'Contact ou état d’archivage invalide.' });
  }
  try {
    const [result] = await pool.execute(
      archived
        ? `UPDATE contacts SET archived_at = NOW(), archive_reason = 'manual', updated_by = ?
           WHERE id = ? AND deleted_at IS NULL AND archived_at IS NULL`
        : `UPDATE contacts SET archived_at = NULL, archive_reason = NULL, archive_reactivated_at = NOW(), updated_by = ?
           WHERE id = ? AND deleted_at IS NULL AND archived_at IS NOT NULL`,
      [req.user.id, id]
    );
    if (!result.affectedRows) {
      const [[contact]] = await pool.execute('SELECT id FROM contacts WHERE id = ? AND deleted_at IS NULL', [id]);
      if (!contact) return res.status(404).json({ message: 'Contact introuvable.' });
    }
    return res.status(204).send();
  } catch (error) { return next(error); }
});

router.get('/summary', async (req, res) => {
  try {
    const { type, search, clientSubTab, groupId, exclude_charge, only_charge } = req.query;
    const { whereSql, params } = applyContactsFilters({ user: req.user, type, search, clientSubTab, groupId, excludeCharge: exclude_charge === 'true', onlyCharge: only_charge === 'true' });

    const summaryQuery = `
      SELECT
        COUNT(*) AS totalContacts,
        ${GROUPED_CONTACT_COUNT_SQL} AS totalContactsGrouped,
        COALESCE(SUM(${BALANCE_EXPR}), 0) AS totalSoldeCumule,
        COALESCE(SUM(CASE WHEN c.ice IS NOT NULL AND TRIM(c.ice) <> '' THEN 1 ELSE 0 END), 0) AS totalWithICE
      FROM contacts c

      ${CONTACT_BALANCE_JOINS}
      ${whereSql}
    `;

    const [rows] = await pool.execute(summaryQuery, params);
    const row = rows?.[0] || {};
    res.json({
      totalContacts: Number(row.totalContacts || 0),
      totalContactsGrouped: Number(row.totalContactsGrouped || 0),
      totalSoldeCumule: Number(row.totalSoldeCumule || 0),
      totalWithICE: Number(row.totalWithICE || 0),
    });
  } catch (error) {
    console.error('Error fetching contacts summary:', error);
    res.status(500).json({ error: 'Failed to fetch contacts summary' });
  }
});

// GET /api/contacts/solde-cumule-card - totaux globaux pour la card "Solde cumulÃ© Client"
// Retourne les sommes brutes (solde, ventes, paiements, avoirs) afin que le frontend
// applique sa propre convention de signe pour le solde cumulÃ©.
// `total_final` reste exposÃ© pour compat ascendante (bons - paiements - avoirs + solde).
router.get('/solde-cumule-card', async (_req, res) => {
  try {
    const sql = `
      SELECT
        COALESCE((
            SELECT SUM(montant_total)
            FROM bons_sortie
            WHERE client_id IS NOT NULL
              AND COALESCE(vendre_au_fournisseur, 0) = 0
              AND LOWER(TRIM(statut)) NOT IN ('annulÃ©','annule','supprimÃ©','supprime','brouillon','refusÃ©','refuse','expirÃ©','expire')
        ),0)
        +
        COALESCE((
            SELECT SUM(${ecommerceDebtSql('')})
            FROM ecommerce_orders
            WHERE is_solde = 1
              AND status IN ('pending','confirmed','processing','shipped','delivered')
              AND LOWER(COALESCE(status, '')) NOT IN ('cancelled','refunded')
        ),0) AS total_ventes,

        COALESCE((
            SELECT SUM(${PAYMENT_TOTAL_SQL})
            FROM payments
            WHERE LOWER(TRIM(statut)) NOT IN ('annulÃ©','annule','supprimÃ©','supprime','brouillon','refusÃ©','refuse','expirÃ©','expire')
              AND LOWER(TRIM(statut)) NOT LIKE 'annul%'
              AND type_paiement = 'Client'
              AND contact_id IS NOT NULL
        ),0) AS total_paiements,

        COALESCE((
            SELECT SUM(montant_total)
            FROM avoirs_client
            WHERE client_id IS NOT NULL
              AND COALESCE(vendre_au_fournisseur, 0) = 0
              AND statut IN ('En attente','ValidÃ©','AppliquÃ©')
              AND LOWER(TRIM(statut)) NOT IN ('annulÃ©','annule','supprimÃ©','supprime','brouillon','refusÃ©','refuse','expirÃ©','expire')
        ),0)
        +
        COALESCE((
            SELECT SUM(montant_total)
            FROM avoirs_ecommerce
            WHERE statut IN ('En attente','ValidÃ©','AppliquÃ©')
              AND LOWER(TRIM(statut)) NOT IN ('annulÃ©','annule','supprimÃ©','supprime','brouillon','refusÃ©','refuse','expirÃ©','expire')
        ),0) AS total_avoirs,

        COALESCE((
            SELECT SUM(solde)
            FROM contacts
            WHERE type = 'Client'
        ),0) AS total_solde
    `;

    const [rows] = await pool.execute(sql);
    const row = rows?.[0] || {};
    const total_solde = Number(row.total_solde || 0);
    const total_ventes = Number(row.total_ventes || 0);
    const total_paiements = Number(row.total_paiements || 0);
    const total_avoirs = Number(row.total_avoirs || 0);

    const [detailRows] = await pool.execute(`
      SELECT
        COALESCE((
          SELECT SUM(montant_total)
          FROM bons_commande
          WHERE fournisseur_id IS NOT NULL
            AND LOWER(TRIM(statut)) NOT IN ('annule','supprime','brouillon','refuse','expire')
        ), 0) AS total_commandes,
        COALESCE((
          SELECT SUM(montant_total)
          FROM bons_sortie
          WHERE fournisseur_id IS NOT NULL
            AND COALESCE(vendre_au_fournisseur, 0) = 1
            AND LOWER(TRIM(statut)) NOT IN ('annule','supprime','brouillon','refuse','expire')
        ), 0) AS total_bons_vendre_fournisseur,
        COALESCE((
          SELECT SUM(montant_total)
          FROM avoirs_fournisseur
          WHERE LOWER(TRIM(statut)) NOT IN ('annule','supprime','brouillon','refuse','expire')
        ), 0) AS total_avoirs_fournisseur,
        COALESCE((
          SELECT SUM(montant_total)
          FROM avoirs_client
          WHERE fournisseur_id IS NOT NULL
            AND COALESCE(vendre_au_fournisseur, 0) = 1
            AND LOWER(TRIM(statut)) NOT IN ('annule','supprime','brouillon','refuse','expire')
        ), 0) AS total_avoirs_vendre_fournisseur
    `);
    const detail = detailRows?.[0] || {};
    const total_commandes = Number(detail.total_commandes || 0);
    const total_bons_vendre_fournisseur = Number(detail.total_bons_vendre_fournisseur || 0);
    const total_avoirs_fournisseur = Number(detail.total_avoirs_fournisseur || 0);
    const total_avoirs_vendre_fournisseur = Number(detail.total_avoirs_vendre_fournisseur || 0);

    const total_debit = total_solde + total_ventes;
    const total_credit = total_paiements + total_avoirs;
    const total_final = total_debit - total_credit;
    res.json({
      total_final,
      total_solde,
      total_debit,
      total_credit,
      total_ventes,
      total_paiements,
      total_avoirs,
      total_commandes,
      total_bons_vendre_fournisseur,
      total_avoirs_fournisseur,
      total_avoirs_vendre_fournisseur,
    });
  } catch (error) {
    console.error('Error fetching solde cumule card:', error);
    res.status(500).json({ error: 'Failed to fetch solde cumule card' });
  }
});

// GET /api/contacts/solde-cumule-card-fournisseur - totaux globaux fournisseur
// MÃªmes principes: retourne les sommes brutes pour calcul cÃ´tÃ© frontend.
router.get('/solde-cumule-card-fournisseur', async (_req, res) => {
  try {
    const sql = `
      SELECT
        COALESCE((
            SELECT SUM(montant_total)
            FROM bons_commande
            WHERE fournisseur_id IS NOT NULL
              AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
        ),0) AS total_commandes,

        COALESCE((
            SELECT SUM(montant_total)
            FROM bons_sortie
            WHERE fournisseur_id IS NOT NULL
              AND COALESCE(vendre_au_fournisseur, 0) = 1
              AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
        ),0) AS total_bons_vendre_fournisseur,

        COALESCE((
            SELECT ${SUPPLIER_PAYMENT_SUM_EXPR}
            FROM payments
            WHERE LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
              AND LOWER(TRIM(statut)) NOT LIKE 'annul%'
              AND type_paiement = 'Fournisseur'
              AND contact_id IS NOT NULL
        ),0) AS total_paiements,

        COALESCE((
            SELECT SUM(montant_total)
            FROM avoirs_fournisseur
            WHERE LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
        ),0) AS total_avoirs_fournisseur,

        COALESCE((
            SELECT SUM(montant_total)
            FROM avoirs_client
            WHERE fournisseur_id IS NOT NULL
              AND COALESCE(vendre_au_fournisseur, 0) = 1
              AND LOWER(TRIM(statut)) NOT IN ('annule','annule','supprime','supprime','brouillon','refuse','refuse','expire','expire')
        ),0) AS total_avoirs_vendre_fournisseur,

        COALESCE((
            SELECT SUM(solde)
            FROM contacts
            WHERE type = 'Fournisseur'
        ),0) AS total_solde
    `;

    const [rows] = await pool.execute(sql);
    const row = rows?.[0] || {};
    const total_solde = Number(row.total_solde || 0);
    const total_commandes = Number(row.total_commandes || 0);
    const total_bons_vendre_fournisseur = Number(row.total_bons_vendre_fournisseur || 0);
    const total_paiements = Number(row.total_paiements || 0);
    const total_avoirs_fournisseur = Number(row.total_avoirs_fournisseur || 0);
    const total_avoirs_vendre_fournisseur = Number(row.total_avoirs_vendre_fournisseur || 0);
    const total_credit = total_solde + total_commandes + total_avoirs_vendre_fournisseur;
    const total_debit = total_paiements + total_avoirs_fournisseur + total_bons_vendre_fournisseur;
    const total_final = total_credit - total_debit;
    res.json({
      total_final,
      total_solde,
      total_debit,
      total_credit,
      total_commandes,
      total_bons_vendre_fournisseur,
      total_paiements,
      total_avoirs_fournisseur,
      total_avoirs_vendre_fournisseur,
    });
  } catch (error) {
    console.error('Error fetching solde cumule card fournisseur:', error);
    res.status(500).json({ error: 'Failed to fetch solde cumule card fournisseur' });
  }
});

// GET /api/contacts/debug-solde?user_id=314
// Debug endpoint: returns detailed breakdown of what contributes to solde_cumule
router.get('/debug-solde', async (req, res) => {
  try {
    const raw = req.query.user_id ?? req.query.userId ?? req.query.id;
    const userId = Number(raw);
    if (!Number.isFinite(userId) || userId <= 0) {
      return res.status(400).json({ error: 'user_id must be a positive number' });
    }

    const excludedStatuts = ['annulÃ©', 'annule', 'supprimÃ©', 'supprime'];

    const [[contact]] = await pool.execute(
      `SELECT id, type, nom_complet, societe, solde, source, telephone, created_at
       FROM contacts
       WHERE id = ?
       LIMIT 1`,
      [userId]
    );

    if (!contact) {
      return res.status(404).json({ error: `Contact not found for id=${userId}` });
    }

    // 1. Backoffice Sales (bons comptant exclus: payes immediatement, hors solde cumule)
    const [ventesBoRows] = await pool.execute(
      `SELECT src, id, montant_total, statut, date_creation
       FROM (
         SELECT 'bons_sortie' AS src, id, montant_total, statut, date_creation
         FROM bons_sortie
         WHERE client_id = ?
       ) x
       WHERE LOWER(TRIM(x.statut)) NOT IN (${excludedStatuts.map(() => '?').join(',')})
       ORDER BY date_creation`,
      [userId, ...excludedStatuts]
    );

    const ventesBoTotal = ventesBoRows.reduce((acc, r) => acc + Number(r.montant_total || 0), 0);
    const contactPhone9 = String(contact?.telephone ?? '').replace(/\D+/g, '').slice(-9);

    // 2. Ecommerce Orders
    const [allEcomOrdersRaw] = await pool.execute(
      `SELECT
         id,
         order_number,
         status,
         payment_status,
         payment_method,
         is_solde,
         customer_phone,
         solde_amount,
         total_amount,
         remise_used_amount,
         created_at,
         total_amount AS amount_counted
       FROM ecommerce_orders
       WHERE user_id = ?
       ORDER BY created_at`,
      [userId]
    );

    const excludedOrderStatuses = new Set(['cancelled', 'refunded']);
    const allEcomOrdersRows = allEcomOrdersRaw.map((r) => {
      const statusNorm = String(r?.status ?? '').toLowerCase().trim();
      const isExcludedStatus = excludedOrderStatuses.has(statusNorm);
      const included = !isExcludedStatus;

      let reason = 'included';
      if (isExcludedStatus) reason = `excluded: status=${statusNorm}`;

      const amountCounted = Number(r?.amount_counted || 0);
      return {
        ...r,
        included,
        reason,
        amount_included: included ? amountCounted : 0,
      };
    });

    const ventesEcomTotal = allEcomOrdersRows.reduce((acc, r) => acc + Number(r.amount_included || 0), 0);

    // 3. Payments
    const [paymentsRows] = await pool.execute(
      `SELECT id, montant_total, statut, mode_paiement, date_paiement
       FROM payments
       WHERE type_paiement = 'Client'
         AND contact_id = ?
         AND COALESCE(payment_group_id, '') NOT LIKE 'fond-remise-%'
         AND LOWER(TRIM(statut)) NOT IN (${excludedStatuts.map(() => '?').join(',')})
       ORDER BY date_paiement`,
      [userId, ...excludedStatuts]
    );

    const paymentsTotal = paymentsRows.reduce((acc, r) => acc + Number(r.montant_total || 0), 0);

    // 4. Backoffice Credit Notes (Avoirs)
    const [avoirsClientRows] = await pool.execute(
      `SELECT id, montant_total, statut, date_creation
       FROM avoirs_client
       WHERE client_id = ?
         AND LOWER(TRIM(statut)) NOT IN (${excludedStatuts.map(() => '?').join(',')})
       ORDER BY date_creation`,
      [userId, ...excludedStatuts]
    );

    const avoirsClientTotal = avoirsClientRows.reduce((acc, r) => acc + Number(r.montant_total || 0), 0);

    // 5. Ecommerce Credit Notes (Avoirs)
    // Attempting to select created_at. If table lacks it, this might fail, so we might need fallback.
    // Assuming created_at exists based on common schema patterns in this project.
    const [avoirsEcomRows] = await pool.execute(
      `SELECT
         ae.id,
         ae.ecommerce_order_id,
         ae.montant_total,
         ae.statut,
         ae.customer_phone,
         ae.created_at,
         o.order_number,
         o.status AS order_status,
         o.is_solde,
         o.user_id AS order_user_id,
         o.customer_phone AS order_customer_phone
       FROM avoirs_ecommerce ae
       LEFT JOIN ecommerce_orders o ON o.id = ae.ecommerce_order_id
       WHERE LOWER(COALESCE(ae.statut, '')) NOT IN ('annulÃ©','annule')
         AND o.user_id = ?
       ORDER BY ae.created_at`,
      [userId]
    );

    const avoirsEcomTotal = avoirsEcomRows.reduce((acc, r) => acc + Number(r.montant_total || 0), 0);

    // --- Build Unified Ledger ---
    let ledger = [];

    // Initial Balance
    // We assume initial solde (legacy) is from beginning of time or migration.
    // We'll give it a null date or very old date for sorting, or just unshift it.
    const baseSolde = Number(contact.solde || 0);
    if (baseSolde !== 0) {
      ledger.push({
        date: contact.created_at || '1970-01-01', // fallback
        type: 'SOLDE_INITIAL',
        reference: 'Migration/Legacy',
        debit: baseSolde > 0 ? baseSolde : 0,
        credit: baseSolde < 0 ? Math.abs(baseSolde) : 0,
        amount_signed: baseSolde,
        details: 'Solde initial fiche contact'
      });
    }

    // BO Sales
    ventesBoRows.forEach(r => {
      ledger.push({
        date: r.date_creation,
        type: 'VENTE_BO',
        reference: `${r.src} #${r.id}`,
        debit: Number(r.montant_total),
        credit: 0,
        amount_signed: Number(r.montant_total),
        details: r.statut
      });
    });

    // Ecom Sales
    allEcomOrdersRows.forEach(r => {
      if (r.included) {
        ledger.push({
          date: r.created_at,
          type: 'VENTE_ECOM',
          reference: `Order #${r.order_number || r.id}`,
          debit: Number(r.amount_included),
          credit: 0,
          amount_signed: Number(r.amount_included),
          details: `${r.status} (is_solde=1)`
        });
      }
    });

    // Payments
    paymentsRows.forEach(r => {
      ledger.push({
        date: r.date_paiement,
        type: 'PAIEMENT',
        reference: `Pay #${r.id}`,
        debit: 0,
        credit: Number(r.montant_total),
        amount_signed: -Number(r.montant_total),
        details: `${r.mode_paiement} (${r.statut})`
      });
    });

    // Avoirs BO
    avoirsClientRows.forEach(r => {
      ledger.push({
        date: r.date_creation,
        type: 'AVOIR_BO',
        reference: `Avoir #${r.id}`,
        debit: 0,
        credit: Number(r.montant_total),
        amount_signed: -Number(r.montant_total),
        details: r.statut
      });
    });

    // Avoirs Ecom
    avoirsEcomRows.forEach(r => {
      ledger.push({
        date: r.created_at,
        type: 'AVOIR_ECOM',
        reference: `AvoirEcom #${r.id}`,
        debit: 0,
        credit: Number(r.montant_total),
        amount_signed: -Number(r.montant_total),
        details: r.statut
      });
    });

    // Sort by Date
    ledger.sort((a, b) => {
      const da = new Date(a.date || 0);
      const db = new Date(b.date || 0);
      return da - db;
    });

    // Calculate Running Balance
    let runningBalance = 0;
    ledger = ledger.map(item => {
      runningBalance += item.amount_signed;
      return {
        ...item,
        solde_cumule: runningBalance
      };
    });

    const soldeFinal = runningBalance;

    if (userId === 314) {
      console.log('--- DEBUG LEDGER FOR USER 314 ---');
      console.table(ledger.map(i => ({
        DATE: i.date ? new Date(i.date).toISOString().slice(0, 19).replace('T', ' ') : 'N/A',
        TYPE: i.type,
        REF: i.reference,
        DEBIT: i.debit.toFixed(2),
        CREDIT: i.credit.toFixed(2),
        SOLDE: i.solde_cumule.toFixed(2)
      })));
      console.log('--- ALL ECOM ORDERS (Check if missing ones are here) ---');
      console.table(allEcomOrdersRows.map(r => ({
        id: r.id,
        ref: r.order_number,
        date: r.created_at,
        is_solde: r.is_solde,
        status: r.status,
        INCLUDED: r.included,
        REASON: r.reason
      })));
    }

    return res.json({
      contact,
      ledger,
      solde_final: soldeFinal,
      totals: {
        ventes_bo: ventesBoTotal,
        ventes_ecom: ventesEcomTotal,
        paiements: paymentsTotal,
        avoirs_bo: avoirsClientTotal,
        avoirs_ecom: avoirsEcomTotal
      }
    });

  } catch (error) {
    console.error('Error in debug-solde:', error);
    res.status(500).json({ error: 'Failed to debug solde' });
  }
});

// Corrections of validated client documents keep the same line IDs, lots and status.
router.patch('/:clientId/history/:type/:id/lines', requireRoles('PDG', 'ManagerPlus'), async (req, res, next) => {
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const result = await correctValidatedClientBon(connection, {
      clientId: Number(req.params.clientId),
      id: Number(req.params.id),
      type: req.params.type,
      edits: req.body?.edits,
      userId: req.user.id,
    });
    await connection.commit();
    res.json(result);
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  } finally {
    connection?.release();
  }
});

// GET /api/contacts/:id/history - Get only the selected contact's bons/payments/avoirs.
router.get('/:id/history', async (req, res) => {
  try {
    const contactId = Number(req.params.id);
    if (!Number.isFinite(contactId) || contactId <= 0) {
      return res.status(400).json({ error: 'Invalid contact id' });
    }
    const requestedPageRaw = String(req.query.page || '1').toLowerCase();
    const limit = Math.max(1, Math.min(30000, Number(req.query.limit || 30000) || 30000));

    const ledgerCollections = {
      client: ['contact', 'sorties', 'avoirsClient', 'payments', 'ecommerceOrders'],
      fournisseur: ['contact', 'commandes', 'sortiesVendreFournisseur', 'avoirsFournisseur', 'avoirsClientVendreFournisseur', 'payments'],
      charge: ['contact', 'charges', 'avoirsCharge', 'sorties', 'comptants', 'avoirsClient', 'payments'],
    };
    const ledgerView = req.query.ledger;
    if (ledgerView && !ledgerCollections[ledgerView]) return res.status(400).json({ error: 'Invalid ledger view' });
    const queryForLedger = (collection, sql, params) => !ledgerView || ledgerCollections[ledgerView].includes(collection)
      ? pool.query(sql, params) : Promise.resolve([[]]);

    const [[contactRows], [sorties], [comptants], [charges], [avoirsCharge], [commandes], [sortiesVendreFournisseur], [avoirsClient], [avoirsFournisseur], [avoirsClientVendreFournisseur], [payments], [ecommerceOrders], [avoirsEcommerce]] = await Promise.all([
      queryForLedger('contact', 'SELECT id, type, nom_complet, societe, solde, created_at FROM contacts WHERE id = ? LIMIT 1', [contactId]),
      queryForLedger('sorties', `
        SELECT bs.*,
          COALESCE(JSON_ARRAYAGG(
            CASE WHEN si.id IS NULL THEN NULL ELSE JSON_OBJECT(
              'id', si.id,
              'product_id', si.product_id,
              'produit_id', si.product_id,
              'variant_id', si.variant_id,
              'unit_id', si.unit_id,
              'variant_name', pv.variant_name,
              'unit_name', pu.unit_name,
              'reference', COALESCE(CAST(p.id AS CHAR), CAST(si.product_id AS CHAR)),
              'product_reference', COALESCE(CAST(p.id AS CHAR), CAST(si.product_id AS CHAR)),
              'designation', p.designation,
              'product_image_url', p.image_url,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'cout_revient', ${historyItemCostExpr('si')},
              'quantite', si.quantite,
              'prix_unitaire', si.prix_unitaire,
              'remise_pourcentage', si.remise_pourcentage,
              'remise_montant', si.remise_montant,
              'total', si.total,
              'product_snapshot_id', si.product_snapshot_id
            ) END
          ), JSON_ARRAY()) AS items
        FROM bons_sortie bs
        LEFT JOIN sortie_items si ON si.bon_sortie_id = bs.id
        LEFT JOIN products p ON p.id = si.product_id
        LEFT JOIN product_snapshot ps ON ps.id = si.product_snapshot_id
        LEFT JOIN product_units pu ON pu.id = si.unit_id AND pu.product_id = si.product_id
        LEFT JOIN product_variants pv ON pv.id = si.variant_id AND pv.product_id = si.product_id
        WHERE bs.client_id = ?
        GROUP BY bs.id
        ORDER BY bs.date_creation ASC, bs.id ASC
      `, [contactId]),
      queryForLedger('comptants', `
        SELECT bc.*,
          COALESCE(JSON_ARRAYAGG(
            CASE WHEN ci.id IS NULL THEN NULL ELSE JSON_OBJECT(
              'id', ci.id,
              'product_id', ci.product_id,
              'produit_id', ci.product_id,
              'variant_id', ci.variant_id,
              'unit_id', ci.unit_id,
              'variant_name', pv.variant_name,
              'unit_name', pu.unit_name,
              'reference', COALESCE(CAST(p.id AS CHAR), CAST(ci.product_id AS CHAR)),
              'product_reference', COALESCE(CAST(p.id AS CHAR), CAST(ci.product_id AS CHAR)),
              'designation', p.designation,
              'product_image_url', p.image_url,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'cout_revient', ${historyItemCostExpr('ci')},
              'quantite', ci.quantite,
              'prix_unitaire', ci.prix_unitaire,
              'remise_pourcentage', ci.remise_pourcentage,
              'remise_montant', ci.remise_montant,
              'total', ci.total,
              'product_snapshot_id', ci.product_snapshot_id
            ) END
          ), JSON_ARRAY()) AS items
        FROM bons_comptant bc
        LEFT JOIN comptant_items ci ON ci.bon_comptant_id = bc.id
        LEFT JOIN products p ON p.id = ci.product_id
        LEFT JOIN product_snapshot ps ON ps.id = ci.product_snapshot_id
        LEFT JOIN product_units pu ON pu.id = ci.unit_id AND pu.product_id = ci.product_id
        LEFT JOIN product_variants pv ON pv.id = ci.variant_id AND pv.product_id = ci.product_id
        WHERE bc.client_id = ?
        GROUP BY bc.id
        ORDER BY bc.date_creation ASC, bc.id ASC
      `, [contactId]),
      queryForLedger('charges', `
        SELECT bch.*,
          COALESCE(JSON_ARRAYAGG(
            CASE WHEN chi.id IS NULL THEN NULL ELSE JSON_OBJECT(
              'id', chi.id,
              'product_id', chi.product_id,
              'produit_id', chi.product_id,
              'variant_id', chi.variant_id,
              'unit_id', chi.unit_id,
              'variant_name', pv.variant_name,
              'unit_name', pu.unit_name,
              'reference', COALESCE(CAST(p.id AS CHAR), CAST(chi.product_id AS CHAR)),
              'product_reference', COALESCE(CAST(p.id AS CHAR), CAST(chi.product_id AS CHAR)),
              'designation', COALESCE(NULLIF(chi.designation_custom, ''), p.designation),
              'designation_custom', chi.designation_custom,
              'product_image_url', p.image_url,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'cout_revient', ${historyItemCostExpr('chi')},
              'quantite', chi.quantite,
              'prix_unitaire', chi.prix_unitaire,
              'remise_pourcentage', chi.remise_pourcentage,
              'remise_montant', chi.remise_montant,
              'total', chi.total,
              'product_snapshot_id', chi.product_snapshot_id
            ) END
          ), JSON_ARRAY()) AS items
        FROM bons_charge bch
        LEFT JOIN charge_items chi ON chi.bon_charge_id = bch.id
        LEFT JOIN products p ON p.id = chi.product_id
        LEFT JOIN product_snapshot ps ON ps.id = chi.product_snapshot_id
        LEFT JOIN product_units pu ON pu.id = chi.unit_id AND pu.product_id = chi.product_id
        LEFT JOIN product_variants pv ON pv.id = chi.variant_id AND pv.product_id = chi.product_id
        WHERE bch.client_id = ?
        GROUP BY bch.id
        ORDER BY bch.date_creation ASC, bch.id ASC
      `, [contactId]),
      queryForLedger('avoirsCharge', `
        SELECT bch.*,
          COALESCE(JSON_ARRAYAGG(
            CASE WHEN chi.id IS NULL THEN NULL ELSE JSON_OBJECT(
              'id', chi.id,
              'product_id', chi.product_id,
              'produit_id', chi.product_id,
              'variant_id', chi.variant_id,
              'unit_id', chi.unit_id,
              'variant_name', pv.variant_name,
              'unit_name', pu.unit_name,
              'reference', COALESCE(CAST(p.id AS CHAR), CAST(chi.product_id AS CHAR)),
              'product_reference', COALESCE(CAST(p.id AS CHAR), CAST(chi.product_id AS CHAR)),
              'designation', COALESCE(NULLIF(chi.designation_custom, ''), p.designation),
              'product_image_url', p.image_url,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'cout_revient', ${historyItemCostExpr('chi')},
              'quantite', chi.quantite,
              'prix_unitaire', chi.prix_unitaire,
              'remise_pourcentage', chi.remise_pourcentage,
              'remise_montant', chi.remise_montant,
              'total', chi.total,
              'product_snapshot_id', chi.product_snapshot_id
            ) END
          ), JSON_ARRAY()) AS items
        FROM avoirs_charge bch
        LEFT JOIN items_avoir_charge chi ON chi.avoir_charge_id = bch.id
        LEFT JOIN products p ON p.id = chi.product_id
        LEFT JOIN product_snapshot ps ON ps.id = chi.product_snapshot_id
        LEFT JOIN product_units pu ON pu.id = chi.unit_id AND pu.product_id = chi.product_id
        LEFT JOIN product_variants pv ON pv.id = chi.variant_id AND pv.product_id = chi.product_id
        WHERE bch.client_id = ?
        GROUP BY bch.id
        ORDER BY bch.date_creation ASC, bch.id ASC
      `, [contactId]),
      queryForLedger('commandes', `
        SELECT bcmd.*,
          COALESCE(JSON_ARRAYAGG(
            CASE WHEN ci.id IS NULL THEN NULL ELSE JSON_OBJECT(
              'id', ci.id,
              'product_id', ci.product_id,
              'produit_id', ci.product_id,
              'variant_id', ci.variant_id,
              'unit_id', ci.unit_id,
              'variant_name', pv.variant_name,
              'unit_name', pu.unit_name,
              'reference', COALESCE(CAST(p.id AS CHAR), CAST(ci.product_id AS CHAR)),
              'product_reference', COALESCE(CAST(p.id AS CHAR), CAST(ci.product_id AS CHAR)),
              'designation', p.designation,
              'product_image_url', p.image_url,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'cout_revient', ${historyItemCostExpr('ci')},
              'quantite', ci.quantite,
              'prix_unitaire', ci.prix_unitaire,
              'remise_pourcentage', ci.remise_pourcentage,
              'remise_montant', ci.remise_montant,
              'total', ci.total,
              'product_snapshot_id', ci.product_snapshot_id
            ) END
          ), JSON_ARRAY()) AS items
        FROM bons_commande bcmd
        LEFT JOIN commande_items ci ON ci.bon_commande_id = bcmd.id
        LEFT JOIN products p ON p.id = ci.product_id
        LEFT JOIN product_snapshot ps ON ps.id = ci.product_snapshot_id
        LEFT JOIN product_units pu ON pu.id = ci.unit_id AND pu.product_id = ci.product_id
        LEFT JOIN product_variants pv ON pv.id = ci.variant_id AND pv.product_id = ci.product_id
        WHERE bcmd.fournisseur_id = ?
        GROUP BY bcmd.id
        ORDER BY bcmd.date_creation ASC, bcmd.id ASC
      `, [contactId]),
      queryForLedger('sortiesVendreFournisseur', `
        SELECT bs.*,
          COALESCE(JSON_ARRAYAGG(
            CASE WHEN si.id IS NULL THEN NULL ELSE JSON_OBJECT(
              'id', si.id,
              'product_id', si.product_id,
              'produit_id', si.product_id,
              'variant_id', si.variant_id,
              'unit_id', si.unit_id,
              'variant_name', pv.variant_name,
              'unit_name', pu.unit_name,
              'reference', COALESCE(CAST(p.id AS CHAR), CAST(si.product_id AS CHAR)),
              'product_reference', COALESCE(CAST(p.id AS CHAR), CAST(si.product_id AS CHAR)),
              'designation', p.designation,
              'product_image_url', p.image_url,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'cout_revient', ${historyItemCostExpr('si')},
              'quantite', si.quantite,
              'prix_unitaire', si.prix_unitaire,
              'remise_pourcentage', si.remise_pourcentage,
              'remise_montant', si.remise_montant,
              'total', si.total,
              'product_snapshot_id', si.product_snapshot_id
            ) END
          ), JSON_ARRAY()) AS items
        FROM bons_sortie bs
        LEFT JOIN sortie_items si ON si.bon_sortie_id = bs.id
        LEFT JOIN products p ON p.id = si.product_id
        LEFT JOIN product_snapshot ps ON ps.id = si.product_snapshot_id
        LEFT JOIN product_units pu ON pu.id = si.unit_id AND pu.product_id = si.product_id
        LEFT JOIN product_variants pv ON pv.id = si.variant_id AND pv.product_id = si.product_id
        WHERE bs.fournisseur_id = ?
          AND COALESCE(bs.vendre_au_fournisseur, 0) = 1
        GROUP BY bs.id
        ORDER BY bs.date_creation ASC, bs.id ASC
      `, [contactId]),
      queryForLedger('avoirsClient', `
        SELECT ac.*,
          COALESCE(JSON_ARRAYAGG(
            CASE WHEN ai.id IS NULL THEN NULL ELSE JSON_OBJECT(
              'id', ai.id,
              'product_id', ai.product_id,
              'produit_id', ai.product_id,
              'variant_id', ai.variant_id,
              'unit_id', ai.unit_id,
              'variant_name', pv.variant_name,
              'unit_name', pu.unit_name,
              'reference', COALESCE(CAST(p.id AS CHAR), CAST(ai.product_id AS CHAR)),
              'product_reference', COALESCE(CAST(p.id AS CHAR), CAST(ai.product_id AS CHAR)),
              'designation', p.designation,
              'product_image_url', p.image_url,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'cout_revient', ${historyItemCostExpr('ai')},
              'quantite', ai.quantite,
              'prix_unitaire', ai.prix_unitaire,
              'remise_pourcentage', ai.remise_pourcentage,
              'remise_montant', ai.remise_montant,
              'total', ai.total,
              'product_snapshot_id', ai.product_snapshot_id
            ) END
          ), JSON_ARRAY()) AS items
        FROM avoirs_client ac
        LEFT JOIN avoir_client_items ai ON ai.avoir_client_id = ac.id
        LEFT JOIN products p ON p.id = ai.product_id
        LEFT JOIN product_snapshot ps ON ps.id = ai.product_snapshot_id
        LEFT JOIN product_units pu ON pu.id = ai.unit_id AND pu.product_id = ai.product_id
        LEFT JOIN product_variants pv ON pv.id = ai.variant_id AND pv.product_id = ai.product_id
        WHERE ac.client_id = ?
        GROUP BY ac.id
        ORDER BY ac.date_creation ASC, ac.id ASC
      `, [contactId]),
      queryForLedger('avoirsFournisseur', `
        SELECT af.*,
          COALESCE(JSON_ARRAYAGG(
            CASE WHEN afi.id IS NULL THEN NULL ELSE JSON_OBJECT(
              'id', afi.id,
              'product_id', afi.product_id,
              'produit_id', afi.product_id,
              'variant_id', afi.variant_id,
              'unit_id', afi.unit_id,
              'variant_name', pv.variant_name,
              'unit_name', pu.unit_name,
              'reference', COALESCE(CAST(p.id AS CHAR), CAST(afi.product_id AS CHAR)),
              'product_reference', COALESCE(CAST(p.id AS CHAR), CAST(afi.product_id AS CHAR)),
              'designation', p.designation,
              'product_image_url', p.image_url,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'cout_revient', ${historyItemCostExpr('afi')},
              'quantite', afi.quantite,
              'prix_unitaire', afi.prix_unitaire,
              'remise_pourcentage', afi.remise_pourcentage,
              'remise_montant', afi.remise_montant,
              'total', afi.total,
              'product_snapshot_id', afi.product_snapshot_id
            ) END
          ), JSON_ARRAY()) AS items
        FROM avoirs_fournisseur af
        LEFT JOIN avoir_fournisseur_items afi ON afi.avoir_fournisseur_id = af.id
        LEFT JOIN products p ON p.id = afi.product_id
        LEFT JOIN product_snapshot ps ON ps.id = afi.product_snapshot_id
        LEFT JOIN product_units pu ON pu.id = afi.unit_id AND pu.product_id = afi.product_id
        LEFT JOIN product_variants pv ON pv.id = afi.variant_id AND pv.product_id = afi.product_id
        WHERE af.fournisseur_id = ?
        GROUP BY af.id
        ORDER BY af.date_creation ASC, af.id ASC
      `, [contactId]),
      queryForLedger('avoirsClientVendreFournisseur', `
        SELECT ac.*,
          COALESCE(JSON_ARRAYAGG(
            CASE WHEN ai.id IS NULL THEN NULL ELSE JSON_OBJECT(
              'id', ai.id,
              'product_id', ai.product_id,
              'produit_id', ai.product_id,
              'variant_id', ai.variant_id,
              'unit_id', ai.unit_id,
              'variant_name', pv.variant_name,
              'unit_name', pu.unit_name,
              'reference', COALESCE(CAST(p.id AS CHAR), CAST(ai.product_id AS CHAR)),
              'product_reference', COALESCE(CAST(p.id AS CHAR), CAST(ai.product_id AS CHAR)),
              'designation', p.designation,
              'product_image_url', p.image_url,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'cout_revient', ${historyItemCostExpr('ai')},
              'quantite', ai.quantite,
              'prix_unitaire', ai.prix_unitaire,
              'remise_pourcentage', ai.remise_pourcentage,
              'remise_montant', ai.remise_montant,
              'total', ai.total,
              'product_snapshot_id', ai.product_snapshot_id
            ) END
          ), JSON_ARRAY()) AS items
        FROM avoirs_client ac
        LEFT JOIN avoir_client_items ai ON ai.avoir_client_id = ac.id
        LEFT JOIN products p ON p.id = ai.product_id
        LEFT JOIN product_snapshot ps ON ps.id = ai.product_snapshot_id
        LEFT JOIN product_units pu ON pu.id = ai.unit_id AND pu.product_id = ai.product_id
        LEFT JOIN product_variants pv ON pv.id = ai.variant_id AND pv.product_id = ai.product_id
        WHERE ac.fournisseur_id = ?
          AND COALESCE(ac.vendre_au_fournisseur, 0) = 1
        GROUP BY ac.id
        ORDER BY ac.date_creation ASC, ac.id ASC
      `, [contactId]),
      queryForLedger('payments', 'SELECT * FROM payments WHERE contact_id = ? AND COALESCE(payment_group_id, \'\') NOT LIKE \'fond-remise-%\' ORDER BY COALESCE(date_paiement, created_at) ASC, id ASC', [contactId]),
      queryForLedger('ecommerceOrders', ECOMMERCE_CONTACT_HISTORY_SQL, [contactId]),
      queryForLedger('avoirsEcommerce', `
        SELECT ae.*
        FROM avoirs_ecommerce ae
        LEFT JOIN ecommerce_orders eo ON eo.id = ae.ecommerce_order_id
        WHERE eo.user_id = ?
        ORDER BY ae.created_at ASC, ae.id ASC
      `, [contactId]),
    ]);

    if (!contactRows.length) {
      return res.status(404).json({ error: 'Contact not found' });
    }

    const contact = contactRows[0];
    const legacyNames = [contact.nom_complet, contact.societe]
      .map((value) => String(value || '').trim())
      .filter(Boolean);
    const legacyNameWhere = legacyNames.length
      ? ` OR (cr.contact_id IS NULL AND cr.type = 'client_abonne' AND LOWER(TRIM(cr.nom)) IN (${legacyNames.map(() => '?').join(',')}))`
      : '';
    // On inclut aussi les client_remises dont des item_remises sont liées à un bon (Sortie/Comptant) de ce contact,
    // afin que les remises envoyées vers un autre client-remise apparaissent sur la ligne du bon du client émetteur.
    const [remisesRows] = await pool.query(`
      SELECT
        cr.*,
        COALESCE(SUM(CASE WHEN COALESCE(ir.statut, '') NOT LIKE 'Annul%' THEN ir.qte * ir.prix_remise ELSE 0 END), 0) AS total_remise,
        COALESCE(JSON_ARRAYAGG(
          CASE WHEN ir.id IS NULL THEN NULL ELSE JSON_OBJECT(
            'id', ir.id,
            'client_remise_id', ir.client_remise_id,
            'product_id', ir.product_id,
            'bon_id', ir.bon_id,
            'bon_type', ir.bon_type,
            'is_achat', ir.is_achat,
            'qte', ir.qte,
            'prix_remise', ir.prix_remise,
            'statut', ir.statut,
            'created_at', ir.created_at,
            'reference', CAST(p.id AS CHAR),
            'product_reference', CAST(p.id AS CHAR),
            'designation', p.designation
          ) END
        ), JSON_ARRAY()) AS items
      FROM client_remises cr
      LEFT JOIN item_remises ir ON ir.client_remise_id = cr.id
      LEFT JOIN products p ON p.id = ir.product_id
      WHERE cr.contact_id = ?${legacyNameWhere}
         OR cr.id IN (
           SELECT DISTINCT ir2.client_remise_id
           FROM item_remises ir2
           WHERE ir2.bon_id IS NOT NULL
             AND (
               (ir2.bon_type = 'Sortie'   AND ir2.bon_id IN (SELECT id FROM bons_sortie   WHERE client_id = ?))
               OR
               (ir2.bon_type = 'Comptant' AND ir2.bon_id IN (SELECT id FROM bons_comptant WHERE client_id = ?))
             )
         )
      GROUP BY cr.id
      ORDER BY cr.id DESC
    `, [contactId, ...legacyNames.map((value) => value.toLowerCase()), contactId, contactId]);

    const normalizeItems = (rows, type, prefix) => rows.map((row) => {
      let parsedItems = [];
      try {
        parsedItems = typeof row.items === 'string' ? JSON.parse(row.items) : (row.items || []);
      } catch {
        parsedItems = [];
      }
      return {
        ...row,
        type,
        numero: row.numero || `${prefix}${String(row.id).padStart(2, '0')}`,
        items: Array.isArray(parsedItems) ? parsedItems.filter(Boolean) : [],
      };
    });

    const remises = remisesRows.map((row) => {
      const parsedItems = typeof row.items === 'string' ? JSON.parse(row.items) : (row.items || []);
      const isLegacy = row.contact_id == null && row.type === 'client_abonne';
      return {
        ...row,
        _isLegacy: isLegacy,
        total_remise: Number(row.total_remise || 0),
        items: Array.isArray(parsedItems) ? parsedItems.filter(Boolean) : [],
      };
    });

    // The cumulative balances below must include the detail lines of every bon.
    await enrichBonFreeLines(pool, { sorties, comptants, commandes, sortiesVendreFournisseur, avoirsClient, avoirsFournisseur, avoirsClientVendreFournisseur });

    const ecommerceDocuments = contact.type === 'Client' ? normalizeEcommerceHistory(ecommerceOrders) : [];

    if (ledgerView) {
      const documents = {
        sorties: normalizeItems(sorties, 'Sortie', 'SOR'),
        ecommerceOrders: ecommerceDocuments,
        comptants: normalizeItems(comptants, 'Comptant', 'COM'),
        charges: normalizeItems(charges, 'Charge', 'CHG'),
        avoirsCharge: normalizeItems(avoirsCharge, 'AvoirCharge', 'ACH'),
        commandes: normalizeItems(commandes, 'Commande', 'CMD'),
        sortiesVendreFournisseur: normalizeItems(sortiesVendreFournisseur, 'SortieVendreFournisseur', 'SVF'),
        avoirsClient: normalizeItems(avoirsClient, 'Avoir', 'AVC'),
        avoirsFournisseur: normalizeItems(avoirsFournisseur, 'AvoirFournisseur', 'AVF'),
        avoirsClientVendreFournisseur: normalizeItems(avoirsClientVendreFournisseur, 'AvoirClientVendreFournisseur', 'AVV'),
        payments,
      };
      const ledger = buildContactLedger(contact, documents, remises, req.query);
      await attachContactHistoryModification(pool, Object.keys(documents).filter(key => key !== 'payments').flatMap(key => ledger[key]), { clientDetailOnly: contact.type === 'Client' });
      return res.json(ledger);
    }

    const isAllowedHistoryStatus = (s) => {
      if (!s) return false;
      const norm = String(s)
        .toLowerCase()
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      return !(
        norm.startsWith('annul') ||
        norm.startsWith('supprim') ||
        norm === 'brouillon' ||
        norm.startsWith('refus') ||
        norm.startsWith('expir') ||
        norm === 'cancelled' ||
        norm === 'refunded'
      );
    };
    const formatDateDmyLocal = (value) => {
      if (!value) return '';
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return '';
      return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
    };
    const bonPrefix = (type) => ({
      Sortie: 'SOR',
      Comptant: 'COM',
      Charge: 'CHG',
      Commande: 'CMD',
      SortieVendreFournisseur: 'SVF',
      Avoir: 'AVC',
      AvoirFournisseur: 'AVF',
      AvoirClientVendreFournisseur: 'AVV',
    }[type] || 'BON');
    const bonNumero = (bon) => String(bon?.numero || `${bonPrefix(bon?.type)}${String(bon?.id ?? '').padStart(2, '0')}`);
    const paymentNumero = (payment) => `PAY${String(payment?.numero ?? payment?.id ?? '').replace(/^(pay|pa|p-?)\s*[-:\s]*/i, '')}`;

    const docs = contact.type === 'Client'
      ? [
          ...ecommerceDocuments,
          ...normalizeItems(sorties, 'Sortie', 'SOR').filter((b) => isAllowedHistoryStatus(b.statut)),
          ...normalizeItems(comptants, 'Comptant', 'COM').filter((b) => isAllowedHistoryStatus(b.statut)),
          ...normalizeItems(charges, 'Charge', 'CHG').filter((b) => isAllowedHistoryStatus(b.statut)),
          ...normalizeItems(avoirsCharge, 'AvoirCharge', 'ACH').filter((b) => isAllowedHistoryStatus(b.statut)),
          ...normalizeItems(avoirsClient, 'Avoir', 'AVC').filter((b) => isAllowedHistoryStatus(b.statut)),
        ]
      : [
          ...normalizeItems(commandes, 'Commande', 'CMD').filter((b) => isAllowedHistoryStatus(b.statut)),
          ...normalizeItems(sortiesVendreFournisseur, 'SortieVendreFournisseur', 'SVF').filter((b) => isAllowedHistoryStatus(b.statut)),
          ...normalizeItems(avoirsFournisseur, 'AvoirFournisseur', 'AVF').filter((b) => isAllowedHistoryStatus(b.statut)),
          ...normalizeItems(avoirsClientVendreFournisseur, 'AvoirClientVendreFournisseur', 'AVV').filter((b) => isAllowedHistoryStatus(b.statut)),
        ];

    const historyRows = [];
    for (const b of docs) {
      const itemType = (b.type === 'Avoir' || b.type === 'AvoirCharge' || b.type === 'AvoirFournisseur' || b.type === 'AvoirClientVendreFournisseur') ? 'avoir'
        : b.type === 'Charge' ? 'charge_produit'
        : 'produit';
      const bonItems = Array.isArray(b.items) ? b.items : [];
      for (const it of bonItems) {
        const q = Number(it.quantite || 0) || 0;
        const prixUnit = Number(it.prix_unitaire || 0) || 0;
        const total = Number(it.total ?? (q * prixUnit)) || 0;
        const isService = it?.est_service === true || it?.est_service === 1 || it?.est_service === '1';
        const isNonCalcule = isService || isDetailLine(it, b.type) || (
          b.type !== 'Commande' && (
            it?.rappel_non_calcule === true
          || it?.rappel_non_calcule === 1
          || it?.rappel_non_calcule === '1'
          )
        );
        const cost = isService ? 0 : (Number(it.cout_revient ?? it.prix_achat ?? 0) || 0);
        const remiseMontant = Number(it.remise_montant || 0) || 0;
        historyRows.push({
          id: `${b.type === 'Ecommerce' ? 'Ecommerce-' : ''}${b.id}-${it.product_id}-${it.id ?? historyRows.length}`,
          bon_id: b.id,
          bon_numero: bonNumero(b),
          code_reglement: b.code_reglement,
          bon_type: b.type,
          bon_date: formatDateDmyLocal(b.date_creation),
          bon_date_iso: b.date_creation,
          bon_statut: b.statut,
          product_id: it.product_id,
          product_reference: String(it.product_reference ?? it.reference ?? it.product_id ?? ''),
          product_designation: it.designation || '',
          quantite: q,
          prix_unitaire: prixUnit,
          total,
          mouvement: isNonCalcule ? 0 : (prixUnit - cost) * q,
          remise_unitaire: remiseMontant,
          remise_totale: remiseMontant * q,
          benefice: it.history_benefice ?? (isNonCalcule ? 0 : ((prixUnit - cost) * q) - (remiseMontant * q)),
          balance_amount: b.type === 'Ecommerce' ? Number(it.balance_amount || 0) : undefined,
          history_adjustment: it.history_adjustment || false,
          type: itemType,
          created_at: b.created_at,
          remise_pourcentage: Number(it.remise_pourcentage || 0) || 0,
          remise_montant: remiseMontant,
          adresse_livraison: b.adresse_livraison || '',
        });
      }
    }

    for (const p of payments.filter((p) => isAllowedHistoryStatus(p.statut))) {
      const paymentDate = p.date_paiement || p.date_creation || p.created_at;
      historyRows.push({
        id: `payment-${p.id}`,
        bon_numero: paymentNumero(p),
        bon_type: 'Paiement',
        bon_id: p.bon_id,
        code_reglement: p.code_reglement,
        bon_date: formatDateDmyLocal(paymentDate),
        bon_date_iso: paymentDate,
        bon_statut: p.statut ? String(p.statut) : 'Paiement',
        product_reference: 'PAIEMENT',
        product_designation: `Paiement ${p.mode_paiement || 'EspÃ¨ces'}`,
        quantite: 1,
        prix_unitaire: Number(p.montant ?? p.montant_total ?? 0) || 0,
        total: Number(p.montant ?? p.montant_total ?? 0) || 0,
        payment: Number(p.payment || 0) || 0,
        type: 'paiement',
        created_at: p.created_at,
        date_paiement_affichage: p.date_paiement,
      });
    }

    historyRows.sort((a, b) => new Date(a.bon_date_iso || 0).getTime() - new Date(b.bon_date_iso || 0).getTime());
    let soldeCumulatif = Number(contact.solde || 0) || 0;
    let totalVentes = 0;
    let totalPaiements = 0;
    let totalAvoirs = 0;
    let totalQty = 0;
    let totalAmount = 0;
    let totalNewRemise = 0;
    const isClientContact = contact.type === 'Client';
    const getHistoryAmountSigned = (row, amount) => {
      if (row.type === 'charge_produit') return -amount; // bons_charge = debit, adds to balance owed
      if (row.type === 'produit') {
        if (isClientContact) return -amount;
        return row.bon_type === 'SortieVendreFournisseur' ? -amount : amount;
      }
      if (row.type === 'paiement') {
        if (isClientContact) return amount;
        return Number(row.payment || 0) === 1 ? amount : -amount;
      }
      if (row.type === 'avoir') {
        if (isClientContact) return amount;
        return row.bon_type === 'AvoirClientVendreFournisseur' ? amount : -amount;
      }
      return 0;
    };

    // Les bons comptant sont payes immediatement : ils restent visibles dans l'historique
    // mais n'entrent pas dans le solde cumule.
    const isSoldeNeutralRow = (row) => row.bon_type === 'Comptant';

    for (const row of historyRows) {
      const amount = Number(row.total || 0) || 0;
      if (!isSoldeNeutralRow(row)) soldeCumulatif += getHistoryAmountSigned(row, row.bon_type === 'Ecommerce' ? Number(row.balance_amount || 0) : amount);
      if (row.type === 'produit') {
        totalVentes += amount;
        totalAmount += amount;
        if (row.product_id != null) totalQty += Number(row.quantite || 0) || 0;
        totalNewRemise += (Number(row.remise_montant || 0) || 0) * (Number(row.quantite || 0) || 0);
      } else if (row.type === 'paiement') {
        totalPaiements += amount;
        totalAmount -= amount;
      } else if (row.type === 'avoir') {
        totalAvoirs += amount;
        totalAmount -= amount;
      }
      row.soldeCumulatif = Number(soldeCumulatif.toFixed(3));
    }

    const rowGroups = [];
    for (const row of historyRows) {
      const key = row.type === 'paiement' ? `payment-${row.id}` : `${row.bon_type}-${row.bon_id}`;
      const last = rowGroups[rowGroups.length - 1];
      if (last?.key === key) last.rows.push(row);
      else rowGroups.push({ key, rows: [row] });
    }
    const pages = [];
    let currentRows = [];
    let currentDocs = new Set();
    for (const group of rowGroups) {
      if (currentRows.length > 0 && currentRows.length + group.rows.length > limit) {
        pages.push({ rows: currentRows, docs: currentDocs });
        currentRows = [];
        currentDocs = new Set();
      }
      currentRows.push(...group.rows);
      for (const row of group.rows) {
        if (row.type !== 'paiement' && row.bon_type && row.bon_id != null) currentDocs.add(`${row.bon_type}-${row.bon_id}`);
      }
    }
    if (currentRows.length > 0 || pages.length === 0) pages.push({ rows: currentRows, docs: currentDocs });
    const totalPages = pages.length;
    const requestedPage = requestedPageRaw === 'last' ? totalPages : (Number(requestedPageRaw) || 1);
    const page = Math.min(Math.max(1, requestedPage), totalPages);
    const selectedPage = pages[page - 1] || { rows: [], docs: new Set() };
    const keepDocs = (rows) => rows.filter((b) => selectedPage.docs.has(`${b.type}-${b.id}`));
    const historyDocuments = {
      sorties: keepDocs(normalizeItems(sorties, 'Sortie', 'SOR')),
      ecommerceOrders: keepDocs(ecommerceDocuments),
      comptants: keepDocs(normalizeItems(comptants, 'Comptant', 'COM')),
      charges: keepDocs(normalizeItems(charges, 'Charge', 'CHG')),
      avoirsCharge: keepDocs(normalizeItems(avoirsCharge, 'AvoirCharge', 'ACH')),
      commandes: keepDocs(normalizeItems(commandes, 'Commande', 'CMD')),
      sortiesVendreFournisseur: keepDocs(normalizeItems(sortiesVendreFournisseur, 'SortieVendreFournisseur', 'SVF')),
      avoirsClient: keepDocs(normalizeItems(avoirsClient, 'Avoir', 'AVC')),
      avoirsFournisseur: keepDocs(normalizeItems(avoirsFournisseur, 'AvoirFournisseur', 'AVF')),
      avoirsClientVendreFournisseur: keepDocs(normalizeItems(avoirsClientVendreFournisseur, 'AvoirClientVendreFournisseur', 'AVV')),
    };
    await attachContactHistoryModification(pool, Object.values(historyDocuments).flat(), { clientDetailOnly: contact.type === 'Client' });

    res.json({
      contactId,
      ...historyDocuments,
      payments: selectedPage.rows.filter((r) => r.type === 'paiement').map((r) => payments.find((p) => `payment-${p.id}` === r.id)).filter(Boolean),
      avoirsEcommerce: [],
      remises,
      productHistoryRows: selectedPage.rows,
      historyPagination: {
        page,
        limit,
        totalRows: historyRows.length,
        totalPages,
        pageRows: selectedPage.rows.length,
      },
      historyTotals: {
        finalSolde: Number(soldeCumulatif.toFixed(3)),
        totalVentes,
        totalPaiements,
        totalAvoirs,
        totalQty,
        totalAmount,
        totalNewRemise,
      },
    });
  } catch (error) {
    console.error('Error fetching contact history:', error);
    res.status(500).json({
      error: 'Failed to fetch contact history',
      details: error?.sqlMessage || error?.message,
      code: error?.code,
    });
  }
});

router.get('/:id/cheques-echeanciers', async (req, res) => {
  const id = Number(req.params.id);
  if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id)) return res.status(400).json({ error: 'Identifiant client invalide' });
  try {
    const [contacts] = await pool.execute("SELECT id FROM contacts WHERE id = ? AND type = 'Client' AND deleted_at IS NULL", [id]);
    if (!contacts.length) return res.status(404).json({ error: 'Client introuvable' });
    const now = new Date();
    const [rows] = await pool.execute(clientChequeEcheancierListSql(now), [id]);
    const cheques = rows.map(row => ({ ...row, montant_total: Number(row.montant_total || 0) }));
    const total = Number(cheques.reduce((sum, row) => sum + row.montant_total, 0).toFixed(2));
    res.json({ cheques, total, from_date: tomorrowInCasablanca(now) });
  } catch (error) {
    console.error('GET /contacts/:id/cheques-echeanciers:', error);
    res.status(500).json({ error: 'Impossible de charger les chèques échéanciers' });
  }
});

// GET /api/contacts/:id - Get contact by ID with calculated solde_cumule
router.get('/:id', async (req, res) => {
  try {
    const [rows] = await pool.execute(SINGLE_CONTACT_QUERY(), [req.params.id]);

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Contact not found' });
    }

    const r = rows[0];
    const tv = Number(r.total_ventes || 0);
    const tp = Number(r.total_paiements || 0);
    const ta = Number(r.total_avoirs || 0);
    const si = Number(r.solde || 0);
    const contact = {
      ...r,
      plafond_echeance: r.plafond_echeance == null ? null : Number(r.plafond_echeance),
      cheques_echeanciers: Number(r.cheques_echeanciers || 0),
      solde: si,
      solde_cumule: Number(r.solde_cumule || 0),
      total_ventes: tv,
      total_paiements: tp,
      total_avoirs: ta,
      total_cumule: (String(r.type) === 'Client' || String(r.type) === 'Fournisseur') ? si + tv - tp - ta : null,
    };

    if (String(contact.type) === 'Client') {
      const remiseAccounts = await getRemisePaymentAccounts(pool, {
        contactIds: [Number(contact.id)],
        types: ['client_abonne'],
      });
      const remiseAccount = remiseAccounts.find((row) => Number(row.contact_id) === Number(contact.id));

      contact.remise_gagnee_ancien = Number(remiseAccount?.earned_old_total ?? 0);
      contact.remise_gagnee_nouveau = Number(remiseAccount?.earned_bon_total ?? 0);
      contact.remise_gagnee_ecommerce = Number(remiseAccount?.earned_ecommerce_total ?? 0);
      contact.remise_gagnee_total = Number(remiseAccount?.earned_total ?? 0);
      contact.remise_utilisee = Number(remiseAccount?.used_total ?? 0);
      contact.remise_disponible = Number(remiseAccount?.available_total ?? 0);
      contact.remise_account_id = remiseAccount ? Number(remiseAccount.id) : null;
    } else {
      contact.remise_gagnee_ancien = 0;
      contact.remise_gagnee_nouveau = 0;
      contact.remise_gagnee_ecommerce = 0;
      contact.remise_gagnee_total = 0;
      contact.remise_utilisee = 0;
      contact.remise_disponible = 0;
      contact.remise_account_id = null;
    }

    res.json(protectReminderFields(contact, req.user));
  } catch (error) {
    console.error('Error fetching contact:', error);
    res.status(500).json({ error: 'Failed to fetch contact' });
  }
});

// PUT /api/contacts/:id/reminder - Créer, remplacer ou supprimer le rappel actif.
router.put('/:id/reminder', requireClientRemindersAccess, async (req, res) => {
  try {
    const contactId = Number(req.params.id);
    if (!Number.isInteger(contactId) || contactId <= 0) {
      return res.status(400).json({ error: 'Identifiant client invalide' });
    }

    const parsed = parseReminderDays(req.body?.days);
    if (!parsed.valid) return res.status(400).json({ error: parsed.error });

    const [existing] = await pool.execute(
      `SELECT id FROM contacts
       WHERE id = ? AND type = 'Client' AND deleted_at IS NULL
         AND COALESCE(is_charge, 0) = 0
       LIMIT 1`,
      [contactId]
    );
    if (existing.length === 0) return res.status(404).json({ error: 'Client introuvable' });

    if (parsed.days === null) {
      await pool.execute(
        `UPDATE contacts
         SET rappel_date = NULL, rappel_jours_initial = NULL,
             rappel_defini_le = NULL, rappel_defini_par = NULL, updated_at = NOW()
         WHERE id = ?`,
        [contactId]
      );
    } else {
      const definedBy = Number(req.user?.id);
      await pool.execute(
        `UPDATE contacts
         SET rappel_date = DATE_ADD(CURDATE(), INTERVAL ? DAY),
             rappel_jours_initial = ?, rappel_defini_le = NOW(),
             rappel_defini_par = ?, updated_at = NOW()
         WHERE id = ?`,
        [parsed.days, parsed.days, Number.isInteger(definedBy) ? definedBy : null, contactId]
      );
    }

    const [rows] = await pool.execute(
      `SELECT id, rappel_date, rappel_jours_initial, rappel_defini_le, rappel_defini_par,
              DATEDIFF(rappel_date, CURDATE()) AS rappel_jours_restants
       FROM contacts WHERE id = ? LIMIT 1`,
      [contactId]
    );
    return res.json(rows[0]);
  } catch (error) {
    console.error('Error updating contact reminder:', error);
    return res.status(500).json({ error: 'Impossible de mettre à jour le rappel' });
  }
});

// POST /api/contacts - Create new contact
router.post('/', async (req, res) => {
  try {
    const {
      nom_complet,
      prenom,
      nom,
      societe,
      type,
      type_compte,
      telephone,
      email,
      password,
      adresse,
      rib,
      ice,
      solde = 0,
      plafond,
      montant_garantie,
      numero_garantie,
      is_solde,
      isSolde,
      demande_artisan,
      artisan_approuve,
      artisan_approuve_par,
      artisan_approuve_le,
      artisan_note_admin,
      auth_provider,
      google_id,
      facebook_id,
      provider_access_token,
      provider_refresh_token,
      provider_token_expires_at,
      avatar_url,
      email_verified,
      source,
      group_id,
      created_by,
      is_charge,
      bloque
    } = req.body;

    const columnExists = async (tableName, columnName) => {
      const [rows] = await pool.execute(
        `SELECT COUNT(*) AS cnt
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = ?
           AND COLUMN_NAME = ?`,
        [tableName, columnName]
      );
      return Number(rows?.[0]?.cnt || 0) > 0;
    };

    // Validation
    if (!type) {
      return res.status(400).json({ error: 'type is required' });
    }

    // Pour les Clients, le nom complet est requis. Pour les Fournisseurs, il est optionnel.
    if (type === 'Client' && (!nom_complet || String(nom_complet).trim() === '')) {
      return res.status(400).json({ error: 'nom_complet is required for Client' });
    }

    if (!['Client', 'Fournisseur'].includes(type)) {
      return res.status(400).json({ error: 'type must be either Client or Fournisseur' });
    }

    const normalizedMontantGarantie =
      montant_garantie === undefined || montant_garantie === null || montant_garantie === ''
        ? null
        : Number(montant_garantie);
    if (
      normalizedMontantGarantie !== null
      && (!Number.isFinite(normalizedMontantGarantie) || normalizedMontantGarantie < 0)
    ) {
      return res.status(400).json({ error: 'montant_garantie must be a non-negative number' });
    }
    const normalizedNumeroGarantie =
      numero_garantie === undefined || numero_garantie === null || String(numero_garantie).trim() === ''
        ? null
        : String(numero_garantie).trim();

    const normalizedPlafondEcheance = type === 'Client' ? (parsePlafondEcheance(req.body.plafond_echeance) ?? null) : null;

    // Auto-approve if type_compte is Artisan/Promoteur (backoffice creation)
    const isArtisan = ['Artisan', 'Promoteur', 'Artisan/Promoteur'].includes(type_compte);
    const effectiveDemandeArtisan = isArtisan ? 0 : (demande_artisan ?? 0);
    const effectiveArtisanApprouve = isArtisan ? 1 : (artisan_approuve ?? 0);
    const effectiveArtisanApprouvePar = isArtisan ? (created_by || null) : (artisan_approuve_par ?? null);
    const effectiveArtisanApprouveLe = isArtisan ? new Date() : (artisan_approuve_le ?? null);

    // Le mot de passe saisi côté Back-office doit être haché comme celui de
    // l'inscription e-commerce (users.js) : la connexion compare avec bcrypt.compare,
    // un mot de passe stocké en clair échoue toujours à la connexion.
    const hashedPassword = password ? await bcrypt.hash(password, 10) : null;
    const effectiveAuthProvider = hashedPassword ? 'local' : (auth_provider ?? 'none');

    const [result] = await pool.execute(
      `INSERT INTO contacts
       (nom_complet, prenom, nom, societe, type, type_compte, telephone, email, password, adresse, rib, ice, solde, plafond, montant_garantie, numero_garantie, demande_artisan, artisan_approuve, artisan_approuve_par, artisan_approuve_le, artisan_note_admin, auth_provider, google_id, facebook_id, provider_access_token, provider_refresh_token, provider_token_expires_at, avatar_url, email_verified, created_by, source, group_id, is_charge, bloque, plafond_echeance, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
      [(nom_complet ?? ''), (prenom ?? null), (nom ?? null), (societe ?? null), type, (type_compte ?? null), telephone || null, email || null, hashedPassword, adresse || null, rib || null, ice || null, solde ?? 0, plafond ?? null, normalizedMontantGarantie, normalizedNumeroGarantie, effectiveDemandeArtisan, effectiveArtisanApprouve, effectiveArtisanApprouvePar, effectiveArtisanApprouveLe, (artisan_note_admin ?? null), effectiveAuthProvider, (google_id ?? null), (facebook_id ?? null), (provider_access_token ?? null), (provider_refresh_token ?? null), (provider_token_expires_at ?? null), (avatar_url ?? null), (email_verified ?? 0), created_by || null, (source ?? 'backoffice'), (group_id != null && group_id !== '' ? Number(group_id) : null), (is_charge ? 1 : 0), (bloque ? 1 : 0), normalizedPlafondEcheance]
    );

    // Optional: persist solde eligibility if column exists.
    const hasIsSolde = await columnExists('contacts', 'is_solde');
    if (hasIsSolde) {
      const normalizedIsSolde =
        is_solde !== undefined
          ? Number(is_solde)
          : isSolde !== undefined
            ? (isSolde ? 1 : 0)
            : undefined;
      if (normalizedIsSolde !== undefined) {
        await pool.execute('UPDATE contacts SET is_solde = ? WHERE id = ?', [normalizedIsSolde ? 1 : 0, result.insertId]);
      }
    }

    if (normalizedPlafondEcheance === 0) await getClientCreditState(pool, result.insertId, { lock: false });

    // Fetch the created contact
    const [rows] = await pool.execute(
      'SELECT * FROM contacts WHERE id = ?',
      [result.insertId]
    );

    res.status(201).json(protectReminderFields(rows[0], req.user));
  } catch (error) {
    if (error.statusCode === 400) return res.status(400).json({ error: error.message });
    console.error('Error creating contact:', error);
    res.status(500).json({ error: 'Failed to create contact' });
  }
});

// PUT /api/contacts/:id - Update contact
router.put('/:id', async (req, res) => {
  try {
    const {
      nom_complet,
      prenom,
      nom,
      societe,
      type,
      type_compte,
      telephone,
      email,
      password,
      adresse,
      rib,
      ice,
      solde,
      plafond,
      montant_garantie,
      numero_garantie,
      is_solde,
      isSolde,
      demande_artisan,
      artisan_approuve,
      artisan_approuve_par,
      artisan_approuve_le,
      artisan_note_admin,
      auth_provider,
      google_id,
      facebook_id,
      provider_access_token,
      provider_refresh_token,
      provider_token_expires_at,
      avatar_url,
      email_verified,
      source,
      group_id,
      updated_by,
      is_charge,
      is_remise_pour_maalem,
      bloque,
      ne_repond_pas,
      client_taoufik
    } = req.body;

    const normalizeEmptyToNull = (value) => {
      if (value === undefined) return undefined;
      if (value === null) return null;
      if (typeof value === 'string' && value.trim() === '') return null;
      return value;
    };

    const toNullableNumber = (value) => {
      if (value === undefined) return undefined;
      if (value === null || value === '') return null;
      const n = Number(value);
      return n;
    };

    const columnExists = async (tableName, columnName) => {
      const [rows] = await pool.execute(
        `SELECT COUNT(*) AS cnt
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = ?
           AND COLUMN_NAME = ?`,
        [tableName, columnName]
      );
      return Number(rows?.[0]?.cnt || 0) > 0;
    };

    // Check if contact exists
    const [existing] = await pool.execute(
      'SELECT id, type FROM contacts WHERE id = ? AND deleted_at IS NULL',
      [req.params.id]
    );

    if (existing.length === 0) {
      return res.status(404).json({ error: 'Contact not found' });
    }

    let taoufikValue;
    if (client_taoufik !== undefined) {
      if (!canMarkClientTaoufik(req.user)) return res.status(403).json({ error: 'Accès réservé aux employés.' });
      taoufikValue = parseClientTaoufik(client_taoufik);
      if ((type ?? existing[0].type) !== 'Client') return res.status(400).json({ error: 'Ce marquage est réservé aux clients.' });
    }

    // Build update query dynamically based on provided fields
    const updates = [];
    const params = [];

    if (nom_complet !== undefined) { updates.push('nom_complet = ?'); params.push(nom_complet); }
    if (prenom !== undefined) { updates.push('prenom = ?'); params.push(prenom); }
    if (nom !== undefined) { updates.push('nom = ?'); params.push(nom); }
    if (societe !== undefined) { updates.push('societe = ?'); params.push(societe); }
    if (type !== undefined) {
      if (!['Client', 'Fournisseur'].includes(type)) {
        return res.status(400).json({ error: 'type must be either Client or Fournisseur' });
      }
      updates.push('type = ?');
      params.push(type);
    }
    if (type_compte !== undefined) {
      updates.push('type_compte = ?');
      params.push(type_compte);
      if (['Artisan', 'Promoteur', 'Artisan/Promoteur'].includes(type_compte)) {
        updates.push('artisan_approuve = TRUE');
        updates.push('demande_artisan = FALSE');
        updates.push('artisan_approuve_le = NOW()');
        updates.push('artisan_approuve_par = ?');
        params.push(updated_by ?? null);
      }
    }
    if (telephone !== undefined) { updates.push('telephone = ?'); params.push(normalizeEmptyToNull(telephone)); }
    if (email !== undefined) { updates.push('email = ?'); params.push(normalizeEmptyToNull(email)); }
    // Un hash bcrypt n'est jamais une saisie : c'est l'ancien mot de passe renvoyé par
    // une page encore ouverte avec l'ancienne version. On garde celui du client.
    if (password && !/^\$2[abxy]\$\d{2}\$.{53}$/.test(password)) {
      // Même règle qu'à la création : la connexion e-commerce compare avec
      // bcrypt.compare, un mot de passe stocké en clair échoue toujours.
      updates.push('password = ?');
      params.push(await bcrypt.hash(password, 10));
      if (auth_provider === undefined) {
        updates.push('auth_provider = ?');
        params.push('local');
      }
    }
    if (adresse !== undefined) { updates.push('adresse = ?'); params.push(normalizeEmptyToNull(adresse)); }
    if (rib !== undefined) { updates.push('rib = ?'); params.push(normalizeEmptyToNull(rib)); }
    if (ice !== undefined) { updates.push('ice = ?'); params.push(normalizeEmptyToNull(ice)); }
    if (solde !== undefined) {
      const soldeNumber = Number(solde);
      if (!Number.isFinite(soldeNumber)) {
        return res.status(400).json({ error: 'solde must be a number' });
      }
      updates.push('solde = ?');
      params.push(soldeNumber);
    }
    if (req.body.plafond_echeance !== undefined) {
      const amount = parsePlafondEcheance(req.body.plafond_echeance);
      updates.push('plafond_echeance = ?');
      updates.push('plafond_echeance_reference = NULL');
      params.push(amount);
    }
    if (plafond !== undefined) {
      const plafondNumber = toNullableNumber(plafond);
      if (plafondNumber !== null && plafondNumber !== undefined && !Number.isFinite(plafondNumber)) {
        return res.status(400).json({ error: 'plafond must be a number' });
      }
      updates.push('plafond = ?');
      params.push(plafondNumber === undefined ? null : plafondNumber);
    }
    if (montant_garantie !== undefined) {
      const montantGarantieNumber = toNullableNumber(montant_garantie);
      if (
        montantGarantieNumber !== null
        && montantGarantieNumber !== undefined
        && (!Number.isFinite(montantGarantieNumber) || montantGarantieNumber < 0)
      ) {
        return res.status(400).json({ error: 'montant_garantie must be a non-negative number' });
      }
      updates.push('montant_garantie = ?');
      params.push(montantGarantieNumber === undefined ? null : montantGarantieNumber);
    }
    if (numero_garantie !== undefined) {
      updates.push('numero_garantie = ?');
      params.push(normalizeEmptyToNull(numero_garantie));
    }

    if (is_solde !== undefined || isSolde !== undefined) {
      const hasIsSolde = await columnExists('contacts', 'is_solde');
      if (hasIsSolde) {
        const normalized = is_solde !== undefined ? Number(is_solde) : (isSolde ? 1 : 0);
        updates.push('is_solde = ?');
        params.push(normalized ? 1 : 0);
      }
    }
    if (is_charge !== undefined) {
      updates.push('is_charge = ?');
      params.push(is_charge ? 1 : 0);
    }
    if (is_remise_pour_maalem !== undefined) {
      if (!(await columnExists('contacts', 'is_remise_pour_maalem'))) {
        try {
          await pool.execute('ALTER TABLE contacts ADD COLUMN is_remise_pour_maalem TINYINT(1) NOT NULL DEFAULT 0');
        } catch (error) {
          if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
        }
      }
      updates.push('is_remise_pour_maalem = ?');
      params.push(is_remise_pour_maalem ? 1 : 0);
    }
    if (bloque !== undefined) {
      updates.push('bloque = ?');
      params.push(bloque ? 1 : 0);
    }
    if (taoufikValue !== undefined) { updates.push('client_taoufik = ?'); params.push(taoufikValue); }
    if (ne_repond_pas !== undefined) {
      if (typeof ne_repond_pas !== 'boolean' && ne_repond_pas !== 0 && ne_repond_pas !== 1) {
        return res.status(400).json({ error: 'Le champ ne_repond_pas doit être un booléen' });
      }
      updates.push('ne_repond_pas = ?');
      params.push(ne_repond_pas ? 1 : 0);
    }
    if (demande_artisan !== undefined) { updates.push('demande_artisan = ?'); params.push(demande_artisan); }
    if (artisan_approuve !== undefined) { updates.push('artisan_approuve = ?'); params.push(artisan_approuve); }
    if (artisan_approuve_par !== undefined) { updates.push('artisan_approuve_par = ?'); params.push(artisan_approuve_par); }
    if (artisan_approuve_le !== undefined) { updates.push('artisan_approuve_le = ?'); params.push(artisan_approuve_le); }
    if (artisan_note_admin !== undefined) { updates.push('artisan_note_admin = ?'); params.push(artisan_note_admin); }
    if (auth_provider !== undefined) { updates.push('auth_provider = ?'); params.push(auth_provider); }
    if (google_id !== undefined) { updates.push('google_id = ?'); params.push(google_id); }
    if (facebook_id !== undefined) { updates.push('facebook_id = ?'); params.push(facebook_id); }
    if (provider_access_token !== undefined) { updates.push('provider_access_token = ?'); params.push(provider_access_token); }
    if (provider_refresh_token !== undefined) { updates.push('provider_refresh_token = ?'); params.push(provider_refresh_token); }
    if (provider_token_expires_at !== undefined) { updates.push('provider_token_expires_at = ?'); params.push(provider_token_expires_at); }
    if (avatar_url !== undefined) { updates.push('avatar_url = ?'); params.push(avatar_url); }
    if (email_verified !== undefined) { updates.push('email_verified = ?'); params.push(email_verified); }
    if (source !== undefined) { updates.push('source = ?'); params.push(source); }
    if (group_id !== undefined) {
      updates.push('group_id = ?');
      params.push(group_id === null || group_id === '' ? null : Number(group_id));
    }
    if (updated_by !== undefined) {
      const hasUpdatedBy = await columnExists('contacts', 'updated_by');
      if (hasUpdatedBy) {
        updates.push('updated_by = ?');
        params.push(updated_by);
      }
    }

    updates.push('updated_at = NOW()');
    params.push(req.params.id);

    if (updates.length > 1) { // More than just updated_at
      await pool.execute(
        `UPDATE contacts SET ${updates.join(', ')} WHERE id = ?`,
        params
      );
    }

    if (req.body.plafond_echeance != null && Number(req.body.plafond_echeance) === 0) {
      await getClientCreditState(pool, req.params.id, { lock: false });
    }

    // Fetch updated contact (fast path; keeps group_name + solde_cumule consistent)
    const [rows] = await pool.execute(SINGLE_CONTACT_QUERY(), [req.params.id]);

    if (!rows || rows.length === 0) {
      return res.status(404).json({ error: 'Contact not found' });
    }

    res.json(protectReminderFields({
      ...rows[0],
      solde_cumule: Number(rows?.[0]?.solde_cumule || 0),
      plafond_echeance: rows[0].plafond_echeance == null ? null : Number(rows[0].plafond_echeance),
      cheques_echeanciers: Number(rows[0].cheques_echeanciers || 0),
    }, req.user));
  } catch (error) {
    if (error.statusCode === 400) return res.status(400).json({ error: error.message });
    console.error('Error updating contact:', error);

    // Better UX for unique ICE conflicts
    if (error?.code === 'ER_DUP_ENTRY' && String(error?.sqlMessage || error?.message || '').includes('uniq_contacts_ice')) {
      return res.status(409).json({
        error: 'ICE dÃ©jÃ  utilisÃ© par un autre contact',
        ...(isProd ? {} : { details: { sqlMessage: error?.sqlMessage } }),
      });
    }

    res.status(500).json({
      error: 'Failed to update contact',
      ...(isProd
        ? {}
        : {
          details: {
            message: error?.message,
            code: error?.code,
            errno: error?.errno,
            sqlState: error?.sqlState,
            sqlMessage: error?.sqlMessage,
          },
        }),
    });
  }
});

// DELETE /api/contacts/:id - Soft delete contact
router.delete('/:id', async (req, res) => {
  try {
    if (!canDeleteClient(req.user)) {
      return res.status(403).json({ error: 'Vous ne pouvez pas supprimer de clients.' });
    }
    const requestedUpdatedBy = Number(req.body?.updated_by);
    const updatedBy = Number.isInteger(requestedUpdatedBy) && requestedUpdatedBy > 0
      ? requestedUpdatedBy
      : null;

    const [existing] = await pool.execute(
      'SELECT id, type FROM contacts WHERE id = ? AND deleted_at IS NULL',
      [req.params.id]
    );

    if (existing.length === 0) {
      return res.status(404).json({ error: 'Contact not found' });
    }

    if (!canDeleteContact(req.user, existing[0].type)) {
      return res.status(403).json({ error: 'Votre autorisation de suppression est limitée aux clients.' });
    }

    const [result] = await pool.execute(
      `UPDATE contacts
       SET deleted_at = NOW(),
           updated_at = NOW(),
           updated_by = COALESCE(?, updated_by)
       WHERE id = ? AND deleted_at IS NULL`,
      [updatedBy, req.params.id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Contact not found' });
    }

    res.status(204).send();
  } catch (error) {
    console.error('Error deleting contact:', error);
    res.status(500).json({ error: 'Failed to delete contact' });
  }
});

export default router;

