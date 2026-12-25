// Période d'affichage de la page Charges (semaine en cours / archives).
// Uniquement un filtre d'affichage : les statistiques, le chiffre d'affaires et le
// tableau de bord n'utilisent pas ce module et comptent toujours toutes les charges.
import { ecommerceDebtSql } from './ecommerceContactHistory.js';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const EXCLUDED_STATUTS = `('annulé','annule','supprimé','supprime','brouillon','refusé','refuse','expiré','expire')`;

const invalid = message => Object.assign(new Error(message), { statusCode: 400 });

export function isValidDay(value) {
  if (typeof value !== 'string' || !DAY_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function nextDay(day) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/**
 * Convertit des jours inclusifs (YYYY-MM-DD, heure locale du magasin) en bornes SQL :
 * start inclus (« jour 00:00:00 »), endExclusive exclu (« lendemain 00:00:00 »).
 * Ainsi dimanche 23:59:59 appartient à la période qui finit dimanche et lundi 00:00:00
 * à celle qui commence lundi, sans chevauchement ni trou.
 */
export function buildChargePeriod({ from, to } = {}) {
  const hasFrom = from != null && String(from).trim() !== '';
  const hasTo = to != null && String(to).trim() !== '';
  if (!hasFrom && !hasTo) return null;
  if ((hasFrom && !isValidDay(String(from).trim())) || (hasTo && !isValidDay(String(to).trim()))) {
    throw invalid('Dates de période invalides (format attendu AAAA-MM-JJ).');
  }
  const fromDay = hasFrom ? String(from).trim() : null;
  const toDay = hasTo ? String(to).trim() : null;
  if (fromDay && toDay && fromDay > toDay) throw invalid('La date de début suit la date de fin.');
  return {
    from: fromDay,
    to: toDay,
    start: fromDay ? `${fromDay} 00:00:00` : null,
    endExclusive: toDay ? `${nextDay(toDay)} 00:00:00` : null,
  };
}

/** Indique si une date « YYYY-MM-DD HH:MM:SS » tombe dans la période (même règle que le SQL). */
export function isInChargePeriod(dateTime, period) {
  if (!period) return true;
  const value = String(dateTime).replace('T', ' ').slice(0, 19);
  if (period.start && value < period.start) return false;
  if (period.endExclusive && value >= period.endExclusive) return false;
  return true;
}

/** Condition SQL + paramètres pour une colonne date sur la période. */
function periodCondition(column, period, params) {
  let sql = '';
  if (period.start) { sql += ` AND ${column} >= ?`; params.push(period.start); }
  if (period.endExclusive) { sql += ` AND ${column} < ?`; params.push(period.endExclusive); }
  return sql;
}

/**
 * Jointures des mouvements d'un compte de charge (type Client) limités à la période.
 * Mêmes règles de statut que contactBalanceSql.js : sans période, le total est identique
 * au total cumulé habituel. Chaque jointure expose aussi le nombre de mouvements.
 */
export function chargePeriodJoins(period) {
  const params = [];
  const sql = `
LEFT JOIN (
  SELECT client_id, SUM(montant_total) AS total, COUNT(*) AS n FROM bons_sortie
  WHERE client_id IS NOT NULL AND LOWER(TRIM(statut)) NOT IN ${EXCLUDED_STATUTS}${periodCondition('date_creation', period, params)}
  GROUP BY client_id
) p_ventes ON p_ventes.client_id = c.id
LEFT JOIN (
  SELECT o.user_id AS client_id, SUM(${ecommerceDebtSql('o')}) AS total, COUNT(*) AS n FROM ecommerce_orders o
  WHERE o.user_id IS NOT NULL AND o.is_solde = 1
    AND o.status IN ('pending','confirmed','processing','shipped','delivered')
    AND LOWER(COALESCE(o.status, '')) NOT IN ('cancelled','refunded')${periodCondition('o.created_at', period, params)}
  GROUP BY o.user_id
) p_ecommerce ON p_ecommerce.client_id = c.id
LEFT JOIN (
  SELECT client_id, SUM(montant_total) AS total, COUNT(*) AS n FROM bons_charge
  WHERE client_id IS NOT NULL AND LOWER(TRIM(statut)) NOT IN ${EXCLUDED_STATUTS}${periodCondition('date_creation', period, params)}
  GROUP BY client_id
) p_charges ON p_charges.client_id = c.id
LEFT JOIN (
  SELECT client_id, SUM(montant_total) AS total, COUNT(*) AS n FROM avoirs_charge
  WHERE client_id IS NOT NULL AND LOWER(TRIM(statut)) NOT IN ${EXCLUDED_STATUTS}${periodCondition('date_creation', period, params)}
  GROUP BY client_id
) p_avoirs_charge ON p_avoirs_charge.client_id = c.id
LEFT JOIN (
  SELECT contact_id, SUM(COALESCE(montant_total, 0)) AS total, COUNT(*) AS n FROM payments
  WHERE type_paiement = 'Client' AND COALESCE(payment_group_id, '') NOT LIKE 'fond-remise-%' AND LOWER(TRIM(statut)) NOT LIKE 'annul%'
    AND LOWER(TRIM(statut)) NOT IN ${EXCLUDED_STATUTS}${periodCondition('date_paiement', period, params)}
  GROUP BY contact_id
) p_paiements ON p_paiements.contact_id = c.id
LEFT JOIN (
  SELECT client_id, SUM(montant_total) AS total, COUNT(*) AS n FROM avoirs_client
  WHERE statut IN ('En attente','Validé','Appliqué','Valide','Applique')
    AND LOWER(TRIM(statut)) NOT IN ${EXCLUDED_STATUTS}${periodCondition('date_creation', period, params)}
  GROUP BY client_id
) p_avoirs ON p_avoirs.client_id = c.id
`;
  // Le solde initial appartient au passé : il est compté dans les archives
  // (période sans début) et jamais dans la semaine en cours.
  const initialSolde = period.start ? '0' : 'COALESCE(c.solde, 0)';
  const totalExpr = `(
    ${initialSolde}
    + COALESCE(p_ventes.total, 0) + COALESCE(p_ecommerce.total, 0)
    - COALESCE(p_paiements.total, 0) - COALESCE(p_avoirs.total, 0)
    + COALESCE(p_charges.total, 0) - COALESCE(p_avoirs_charge.total, 0)
  )`;
  const movementsExpr = `(
    COALESCE(p_ventes.n, 0) + COALESCE(p_ecommerce.n, 0) + COALESCE(p_charges.n, 0)
    + COALESCE(p_avoirs_charge.n, 0) + COALESCE(p_paiements.n, 0) + COALESCE(p_avoirs.n, 0)
  )`;
  // Un compte de charge figure dans la période s'il y a des mouvements,
  // s'il a été créé pendant la période, ou (archives) s'il a un solde initial.
  const createdParams = [];
  const createdCond = `(1 = 1${periodCondition('c.created_at', period, createdParams)})`;
  const visibleSql = `(${movementsExpr} > 0 OR ${createdCond}${period.start ? '' : ' OR COALESCE(c.solde, 0) <> 0'})`;
  return { sql, params, totalExpr, movementsExpr, visibleSql, visibleParams: createdParams };
}
