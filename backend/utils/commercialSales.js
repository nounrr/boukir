import pool from '../db/pool.js';
import { ensureCommercialManagementSchema } from './commercialManagement.js';

const schemaPromises = new WeakMap();
export const COMMERCIAL_SALES_COLUMNS = {
  contacts: { is_commercial: 'TINYINT(1) NOT NULL DEFAULT 0', commercial_id: 'INT NULL' },
  bons_sortie: { is_commercial: 'TINYINT(1) NOT NULL DEFAULT 0', commercial_id: 'INT NULL', commercial_projet_id: 'INT NULL', commercial_price_tier: "VARCHAR(20) NOT NULL DEFAULT 'commercial'" },
};

export function ensureCommercialSalesSchema(db = pool) {
  if (!schemaPromises.has(db)) schemaPromises.set(db, (async () => {
    await ensureCommercialManagementSchema(db);
    for (const [table, columns] of Object.entries(COMMERCIAL_SALES_COLUMNS)) {
      for (const [column, definition] of Object.entries(columns)) {
        const [found] = await db.query(`SHOW COLUMNS FROM ${table} LIKE ?`, [column]);
        if (found.length) continue;
        try { await db.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`); }
        catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
      }
    }
  })().catch(error => { schemaPromises.delete(db); throw error; }));
  return schemaPromises.get(db);
}

export const commercialFlag = value => value === true || value === 1 || value === '1';
export const canEditCommercialBon = bon => ['Brouillon', 'En attente'].includes(bon?.statut);

export function assertCommercialBonEditable(bon, user) {
  if (user?.role !== 'Commercial') return;
  if (user.type_compte != null || !commercialFlag(bon?.is_commercial) || Number(bon.commercial_id) !== Number(user.id)) {
    throw Object.assign(new Error('Bon commercial introuvable.'), { status: 404 });
  }
  if (!canEditCommercialBon(bon)) {
    throw Object.assign(new Error('Ce bon est validé ou clôturé et ne peut plus être modifié par le commercial.'), { status: 403 });
  }
}
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status, statusCode: status }); };
const positiveId = value => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) fail('Commercial, client ou projet invalide.');
  return id;
};
export function commercialClientInput(body = {}) {
  const text = (value, max, required = false) => {
    if (value != null && typeof value !== 'string') fail('Texte invalide.');
    const result = (value || '').trim();
    if ((required && !result) || result.length > max) fail(required ? 'Le nom du client est obligatoire (180 caractères maximum).' : `Texte trop long (${max} caractères maximum).`);
    return result || null;
  };
  const email = text(body.email, 254);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Adresse e-mail invalide.');
  return { nom_complet: text(body.nom_complet, 180, true), telephone: text(body.telephone, 50), email, adresse: text(body.adresse, 1000), commercial_id: body.commercial_id == null || body.commercial_id === '' ? null : positiveId(body.commercial_id) };
}

export async function validateCommercialOwner(db, id) {
  if (id == null) return;
  const [employees] = await db.query("SELECT id FROM employees WHERE id = ? AND role = 'Commercial' AND deleted_at IS NULL FOR UPDATE", [id]);
  if (!employees.length) fail('Sélectionnez un commercial actif.');
}

export async function commercialBonMetadata(db, body, oldBon, user, clientId, supplierMode) {
  const isCommercialUser = user?.role === 'Commercial' && user?.type_compte == null && Number.isSafeInteger(Number(user?.id)) && Number(user.id) > 0;
  if (isCommercialUser) {
    if (body?.is_commercial !== undefined && !commercialFlag(body.is_commercial)) fail('Un commercial peut uniquement créer ses propres bons commerciaux.', 403);
    if ((body?.commercial_id != null && Number(body.commercial_id) !== Number(user.id)) || (oldBon && (!commercialFlag(oldBon.is_commercial) || Number(oldBon.commercial_id) !== Number(user.id)))) fail('Bon commercial non autorisé.', 403);
    body = { ...body, is_commercial: 1, commercial_id: Number(user.id) };
  }
  const wasCommercial = commercialFlag(oldBon?.is_commercial);
  const requested = body?.is_commercial === undefined ? wasCommercial : commercialFlag(body.is_commercial);
  if (!requested && !wasCommercial) return { is_commercial: 0, commercial_id: null, commercial_projet_id: null, commercial_price_tier: 'commercial' };
  if (!isCommercialUser && (user?.role !== 'PDG' || user?.type_compte != null)) fail('Bon commercial non autorisé.', 403);
  if (wasCommercial && !requested) fail('Un bon commercial doit conserver sa nature commerciale.');
  if (supplierMode) fail('Un bon commercial doit être établi pour un client.');
  const commercialId = positiveId(body.commercial_id ?? oldBon?.commercial_id);
  const rawProject = body.commercial_projet_id === undefined ? oldBon?.commercial_projet_id : body.commercial_projet_id;
  const projectId = rawProject == null || rawProject === '' ? null : positiveId(rawProject);
  const tier = body.commercial_price_tier ?? oldBon?.commercial_price_tier ?? 'commercial';
  if (!['commercial', 'commercial2', 'gros', 'vente'].includes(tier)) fail('Tarif commercial invalide.');
  await validateCommercialOwner(db, commercialId);
  const [clients] = await db.query(`SELECT id FROM contacts WHERE id = ? AND type = 'Client' AND is_commercial = 1 AND deleted_at IS NULL AND archived_at IS NULL ${isCommercialUser ? 'AND commercial_id = ?' : ''} FOR UPDATE`, [positiveId(clientId), ...(isCommercialUser ? [Number(user.id)] : [])]);
  if (!clients.length) fail('Sélectionnez un client commercial actif.');
  if (projectId != null) {
    const [projects] = await db.query(`SELECT cp.id FROM commercial_projets cp WHERE cp.id = ? AND
      (cp.commercial_id = ? OR EXISTS (SELECT 1 FROM commercial_projet_employees ce WHERE ce.projet_id = cp.id AND ce.employee_id = ?)) FOR UPDATE`, [projectId, commercialId, commercialId]);
    if (!projects.length) fail('Le projet doit être affecté au commercial sélectionné.');
  }
  return { is_commercial: 1, commercial_id: commercialId, commercial_projet_id: projectId, commercial_price_tier: tier };
}

export async function saveCommercialBonMetadata(db, id, metadata) {
  await db.execute('UPDATE bons_sortie SET is_commercial = ?, commercial_id = ?, commercial_projet_id = ?, commercial_price_tier = ? WHERE id = ?', [metadata.is_commercial, metadata.commercial_id, metadata.commercial_projet_id, metadata.commercial_price_tier, id]);
}

export async function requireCommercialBonAccess(db, id, user) {
  if (user?.role === 'PDG' && user?.type_compte == null) return;
  const [rows] = await db.query('SELECT is_commercial, commercial_id FROM bons_sortie WHERE id = ? FOR UPDATE', [id]);
  if (user?.role === 'Commercial') {
    if (user.type_compte == null && commercialFlag(rows[0]?.is_commercial) && Number(rows[0].commercial_id) === Number(user.id)) return;
    fail('Bon commercial introuvable.', 404);
  }
  if (commercialFlag(rows[0]?.is_commercial)) fail('Les bons commerciaux sont réservés au PDG.', 403);
}
