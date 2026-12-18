// Compte Commercial : son espace commercial, le catalogue et le stock en lecture seule,
// ses bons commerciaux (BCL), ses avoirs, ses bons de charge et ses paiements,
// et seulement ses clients commerciaux. Tout ce qui n'est pas listé ici est refusé.
import pool from '../db/pool.js';

const CATALOG_PREFIXES = ['/api/products', '/api/categories', '/api/brands', '/api/product-photos'];
const SHARED_READS = ['/api/ui-settings', '/api/vehicules'];
// Bons commerciaux : consultation (création dans l'espace commercial). Avoirs, charges, paiements : consultation et création.
const BON_TABLES = {
  '/api/sorties': 'bons_sortie', '/api/comptant': 'bons_comptant', '/api/avoirs_client': 'avoirs_client',
  '/api/charges': 'bons_charge', '/api/payments': 'payments',
};
const READ_ONLY_BONS = new Set(['/api/sorties']);
// Onglets de la page Bons : Bon commercial, Bon comptant commercial, Avoir commercial, Charge commercial.
const PAGED_TYPES = new Set(['sortie', 'comptant', 'avoir', 'charge']);
const DENIED = 'Un compte commercial ne voit que ses propres bons et données.';

const under = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);
const isRead = method => ['GET', 'HEAD', 'OPTIONS'].includes(method);

export const isOwnRow = (row, userId) => Number(row?.created_by) === userId || Number(row?.commercial_id) === userId;
// Client visible : client commercial créé par lui ou rattaché à lui par le PDG. Les comptes de charge
// restent choisissables pour ses bons de charge.
export const isOwnClient = (row, userId) => Number(row?.is_charge) === 1 || (Number(row?.is_commercial) === 1 && isOwnRow(row, userId));

// Les listes sont filtrées avant l'envoi : une ligne sans propriétaire connu n'est jamais envoyée.
function sendOnlyOwnRows(res, userId, keep = isOwnRow) {
  const json = res.json.bind(res);
  res.json = body => {
    if (res.statusCode >= 400) return json(body);
    if (Array.isArray(body)) return json(body.filter(row => keep(row, userId)));
    if (Array.isArray(body?.data)) return json({ ...body, data: body.data.filter(row => keep(row, userId)) });
    return json(body);
  };
}

const OWNER_SQL = {
  bons_sortie: 'COALESCE(is_commercial, 0) = 1 AND (created_by = ? OR commercial_id = ?)',
  contacts: "(COALESCE(is_charge, 0) = 1 OR (COALESCE(is_commercial, 0) = 1 AND (created_by = ? OR commercial_id = ?)))",
};
async function ownsRecord(table, id, userId) {
  const owner = OWNER_SQL[table] || 'created_by = ?';
  const ids = owner.split('?').length - 1;
  const [rows] = await pool.query(`SELECT id FROM ${table} WHERE id = ? AND ${owner} LIMIT 1`, [id, ...Array(ids).fill(userId)]);
  return rows.length > 0;
}

// Retourne true si la requête est permise (et pose les filtres nécessaires).
async function authorize(req, res, path, userId) {
  const read = isRead(req.method);
  if (CATALOG_PREFIXES.some(prefix => under(path, prefix))) return read;
  if (under(path, '/api/calc')) return true;
  if (req.method === 'POST' && path === '/api/upload/charge-document') return true;
  if (read && path === '/api/comptant/paiements/verification-access') return true;
  if (read && (SHARED_READS.some(prefix => under(path, prefix)) || /\/(access|permissions\/me)$/.test(path))) return true;
  if (read && (under(path, `/api/employees/${userId}`) || under(path, '/api/employees/me'))) return true;
  const paged = path.match(/^\/api\/bons\/paged\/([a-z_]+)$/);
  if (paged) { // filtré en SQL
    if (!read || !PAGED_TYPES.has(paged[1])) return false;
    return paged[1] !== 'sortie' || req.query?.paymentState === 'commercial';
  }

  // Ses clients se créent dans l'espace commercial (client commercial rattaché à lui).
  if (path === '/api/contacts') return read && String(req.query?.only_charge) !== 'true'; // filtré en SQL
  if (read && ['/api/contacts/bon-directory', '/api/contacts/payment-directory'].includes(path)) {
    sendOnlyOwnRows(res, userId, isOwnClient);
    return true;
  }
  const contact = path.match(/^\/api\/contacts\/(\d+)(\/payment-balance|\/bon-contact)?$/);
  if (contact) return read && ownsRecord('contacts', Number(contact[1]), userId);

  const prefix = Object.keys(BON_TABLES).find(key => under(path, key));
  if (!prefix || (!read && (req.method !== 'POST' || READ_ONLY_BONS.has(prefix)))) return false;
  if (prefix === '/api/charges' && req.query?.type === 'avoir') return false;
  const rest = path.slice(prefix.length + 1);
  if (rest === '' || (prefix === '/api/payments' && rest === 'paged')) {
    // /payments/paged est filtré en SQL ; les bons de sortie ne sont que les siens et commerciaux.
    if (read && rest === '') sendOnlyOwnRows(res, userId, prefix === '/api/sorties' ? (row, id) => Number(row?.is_commercial) === 1 && isOwnRow(row, id) : isOwnRow);
    return true;
  }
  const record = rest.match(/^(\d+)(\/|$)/);
  if (!record) return false;
  return ownsRecord(BON_TABLES[prefix], Number(record[1]), userId);
}

export async function enforceCommercialAccess(req, res, next) {
  if (req.user?.role !== 'Commercial') return next();
  const path = `${req.baseUrl || ''}${req.path}`.toLowerCase().replace(/\/+$/, '');
  if (!under(path, '/api') && !under(path, '/uploads')) return next();
  // L'espace commercial et la session gardent le rôle réel (il filtre déjà par propriétaire).
  if (under(path, '/api/commercial-space')) return next();
  // Le routeur Facturation vérifie son autorisation dédiée pour chaque requête.
  if (under(path, '/api/facturation')) return next();
  if (under(path, '/api/commercial-profits') && isRead(req.method)) return next();
  if (['/api/auth/me', '/api/auth/check-access', '/api/auth/change-password'].includes(path)) return next();

  const userId = Number(req.user.id);
  try {
    if (!(userId > 0) || !(await authorize(req, res, path, userId))) return res.status(403).json({ message: DENIED });
  } catch (error) {
    return next(error);
  }
  // Ce qu'il crée lui appartient.
  if (req.method === 'POST' && req.body && typeof req.body === 'object' && !under(path, '/api/calc')) {
    req.body.created_by = userId;
  }
  req.user = { ...req.user, role: 'Employé', is_commercial_account: true };
  return next();
}
