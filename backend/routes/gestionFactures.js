import express from 'express';
import sharp from 'sharp';
import pool from '../db/pool.js';
import { verifyToken } from '../middleware/auth.js';
import { canManageInvoices } from '../utils/gestionFacturesPermissions.js';
import { ensureGestionFacturesSchema } from '../db/ensureGestionFacturesSchema.js';
import { parseSociete, parseContact, parseDocument, positiveId, dateOnly, fail, DOCUMENT_TYPES } from '../utils/gestionFactures.js';
import { company, document, getDocumentDetail, saveDocument, transitionDocument, transaction } from '../utils/gestionFacturesService.js';

const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
function period(query, column = 'd.date_document') {
  const where = [], values = [];
  if (query.from) { where.push(`${column}>=?`); values.push(dateOnly(query.from)); }
  if (query.to) { where.push(`${column}<=?`); values.push(dateOnly(query.to)); }
  if (query.from && query.to && query.from > query.to) fail('Période invalide.');
  return { where, values };
}
function jsonNumbers(row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value) || 0]));
}
async function sanitizeLogo(data) {
  if (!data.logo_data_url) return data;
  try {
    const original = Buffer.from(data.logo_data_url.split(',')[1], 'base64');
    if (original.length > 650000) fail('Logo trop volumineux (600 Ko maximum).');
    const image = await sharp(original, { limitInputPixels: 16000000, animated: false }).rotate().resize({ width: 600, height: 300, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    data.logo_data_url = 'data:image/png;base64,' + image.toString('base64');
    return data;
  } catch (error) { if (error.status) throw error; fail('Le logo doit être une image PNG ou JPEG valide.'); }
}
export function createGestionFacturesRouter(db = pool, ensure = ensureGestionFacturesSchema) {
  const router = express.Router();
  router.use(verifyToken);
  router.use((req, res, next) => {
    (async () => {
      if (!req.user?.role || req.user.type_compte != null || req.user.role === 'Commercial' || req.user.is_commercial_account) fail('Accès réservé aux employés autorisés.', 403);
      await ensure();
      const [[employee]] = await db.query('SELECT role,acces_gestion_factures FROM employees WHERE id=? AND deleted_at IS NULL', [req.user.id]);
      const allowed = canManageInvoices(employee);
      res.set('Cache-Control', 'no-store');
      if (req.path === '/access' && req.method === 'GET') return res.json({ allowed });
      if (!allowed) fail('Accès à la facturation non autorisé.', 403);
      next();
    })().catch(next);
  });
  router.get('/societes', asyncRoute(async (_req, res) => {
    const [rows] = await db.query('SELECT * FROM gf_societes ORDER BY raison_sociale,id'); res.json(rows);
  }));
  router.post('/societes', asyncRoute(async (req, res) => {
    const data = await sanitizeLogo(parseSociete(req.body));
    const [result] = await db.query('INSERT INTO gf_societes SET ?', [{ ...data, created_by: req.user.id }]);
    res.status(201).json({ id: result.insertId });
  }));
  router.put('/societes/:societeId', asyncRoute(async (req, res) => {
    const id = positiveId(req.params.societeId); const data = await sanitizeLogo(parseSociete(req.body));
    await transaction(db, async conn => { await company(conn, id, true); await conn.query('UPDATE gf_societes SET ?,updated_by=? WHERE id=?', [data, req.user.id, id]); });
    res.json({ id });
  }));
  router.use('/societes/:societeId', (req, res, next) => {
    try { req.gfSocieteId = positiveId(req.params.societeId); company(db, req.gfSocieteId).then(() => next(), next); } catch (error) { next(error); }
  });
  router.get('/societes/:societeId/contacts', asyncRoute(async (req, res) => {
    if (!['client', 'fournisseur'].includes(req.query.type)) fail('Type client ou fournisseur requis.');
    const q = `%${String(req.query.q || '').slice(0, 100)}%`;
    const [rows] = await db.query('SELECT * FROM gf_contacts WHERE societe_id=? AND type=? AND (nom LIKE ? OR ice LIKE ?) ORDER BY nom,id LIMIT 100', [req.gfSocieteId, req.query.type, q, q]);
    res.json(rows);
  }));
  router.post('/societes/:societeId/contacts', asyncRoute(async (req, res) => {
    const data = parseContact(req.body);
    const [result] = await db.query('INSERT INTO gf_contacts SET ?', [{ ...data, societe_id: req.gfSocieteId, created_by: req.user.id }]);
    res.status(201).json({ id: result.insertId });
  }));
  router.put('/societes/:societeId/contacts/:id', asyncRoute(async (req, res) => {
    const data = parseContact(req.body), id = positiveId(req.params.id);
    await transaction(db, async conn => {
      await company(conn, req.gfSocieteId, true);
      const [[old]] = await conn.query('SELECT type FROM gf_contacts WHERE societe_id=? AND id=? FOR UPDATE', [req.gfSocieteId, id]);
      if (!old) fail('Tiers introuvable dans cette société.', 404);
      if (old.type !== data.type) fail('Le type client ou fournisseur ne peut pas être modifié.');
      await conn.query('UPDATE gf_contacts SET ?,updated_by=? WHERE societe_id=? AND id=?', [data, req.user.id, req.gfSocieteId, id]);
    }); res.json({ id });
  }));
  router.get('/societes/:societeId/produits', asyncRoute(async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 100), like = `%${q}%`;
    const [products] = await db.query(`SELECT id,designation,prix_achat,prix_vente,quantite FROM products
      WHERE COALESCE(is_deleted,0)=0 AND (id=? OR designation LIKE ? OR reference_2 LIKE ?)
      ORDER BY (id=?) DESC,designation LIMIT 40`, [Number(q) || 0, like, like, Number(q) || 0]);
    if (!products.length) return res.json([]);
    const ids = products.map(row => row.id);
    const [variants] = await db.query('SELECT id,product_id,variant_name,reference,prix_achat,prix_vente,stock_quantity FROM product_variants WHERE product_id IN (?) AND COALESCE(is_deleted,0)=0 ORDER BY id', [ids]);
    const [units] = await db.query('SELECT id,product_id,unit_name,conversion_factor,is_default,prix_vente,facteur_isNormal FROM product_units WHERE product_id IN (?) ORDER BY id', [ids]);
    res.json(products.map(row => ({ ...row, variants: variants.filter(v => Number(v.product_id) === Number(row.id)), units: units.filter(v => Number(v.product_id) === Number(row.id)) })));
  }));
  router.get('/societes/:societeId/documents', asyncRoute(async (req, res) => {
    const filter = period(req.query), where = ['d.societe_id=?', ...filter.where], values = [req.gfSocieteId, ...filter.values];
    if (req.query.type) { if (!Object.hasOwn(DOCUMENT_TYPES, req.query.type)) fail('Type invalide.'); where.push('d.type=?'); values.push(req.query.type); }
    if (req.query.statut) { if (!['brouillon', 'valide', 'annule'].includes(req.query.statut)) fail('Statut invalide.'); where.push('d.statut=?'); values.push(req.query.statut); }
    if (req.query.q) { where.push('(d.numero LIKE ? OR c.nom LIKE ? OR d.reference_externe LIKE ?)'); values.push(...Array(3).fill(`%${String(req.query.q).slice(0, 100)}%`)); }
    const from = `FROM gf_documents d JOIN gf_contacts c ON c.id=d.contact_id WHERE ${where.join(' AND ')}`;
    const [[count]] = await db.query(`SELECT COUNT(*) total ${from}`, values);
    const page = Math.floor(Math.max(1, Math.min(100000, Number(req.query.page) || 1)));
    const [rows] = await db.query(`SELECT d.id,d.societe_id,d.contact_id,d.type,d.statut,d.numero,DATE_FORMAT(d.date_document,'%Y-%m-%d') date_document,DATE_FORMAT(d.date_echeance,'%Y-%m-%d') date_echeance,d.total_ht,d.total_tva,d.total_ttc,d.source_document_id,
      COALESCE(JSON_UNQUOTE(JSON_EXTRACT(d.contact_snapshot,'$.nom')),c.nom) contact_nom ${from} ORDER BY d.id DESC LIMIT 30 OFFSET ?`, [...values, (page - 1) * 30]);
    res.json({ rows, total: Number(count.total) });
  }));
  router.get('/societes/:societeId/documents/:id', asyncRoute(async (req, res) => res.json(await getDocumentDetail(db, req.gfSocieteId, req.params.id))));
  router.post('/societes/:societeId/documents', asyncRoute(async (req, res) => res.status(201).json(await saveDocument(db, req.gfSocieteId, null, parseDocument(req.body), req.user.id))));
  router.put('/societes/:societeId/documents/:id', asyncRoute(async (req, res) => res.json(await saveDocument(db, req.gfSocieteId, positiveId(req.params.id), parseDocument(req.body), req.user.id))));
  for (const action of ['valider', 'annuler']) router.post(`/societes/:societeId/documents/:id/${action}`, asyncRoute(async (req, res) => res.json(await transitionDocument(db, req.gfSocieteId, positiveId(req.params.id), action, req.user.id))));
  router.delete('/societes/:societeId/documents/:id', asyncRoute(async (req, res) => {
    await transaction(db, async conn => {
      await company(conn, req.gfSocieteId, true);
      const doc = await document(conn, req.gfSocieteId, req.params.id, true);
      if (doc.statut !== 'brouillon') fail('Seul un brouillon peut être supprimé. Annulez le document validé.', 409);
      await conn.query('DELETE FROM gf_documents WHERE id=?', [doc.id]);
    }); res.json({ ok: true });
  }));
  router.get('/societes/:societeId/stats', asyncRoute(async (req, res) => {
    const { where, values } = period(req.query), sqlWhere = ['d.societe_id=?', ...where].join(' AND '), params = [req.gfSocieteId, ...values];
    const [[row]] = await db.query(`SELECT
      COALESCE(SUM(IF(statut='valide' AND type='vente',total_ht,0)),0) ventes_ht,
      COALESCE(SUM(IF(statut='valide' AND type='vente',total_ttc,0)),0) ventes_ttc,
      COALESCE(SUM(IF(statut='valide' AND type='achat',total_ht,0)),0) achats_ht,
      COALESCE(SUM(IF(statut='valide' AND type='achat',total_ttc,0)),0) achats_ttc,
      COALESCE(SUM(IF(statut='valide' AND type='avoir_vente',total_ttc,0)),0) avoirs_vente_ttc,
      COALESCE(SUM(IF(statut='valide' AND type='avoir_achat',total_ttc,0)),0) avoirs_achat_ttc,
      COALESCE(SUM(IF(statut='valide' AND type='vente',total_tva,IF(statut='valide' AND type='avoir_vente',-total_tva,0))),0) tva_collectee,
      COALESCE(SUM(IF(statut='valide' AND type='achat',total_tva,IF(statut='valide' AND type='avoir_achat',-total_tva,0))),0) tva_deductible,
      COALESCE(SUM(statut='valide'),0) documents_valides,COALESCE(SUM(statut='brouillon'),0) brouillons
      FROM gf_documents d WHERE ${sqlWhere}`, params);
    const [months] = await db.query(`SELECT DATE_FORMAT(date_document,'%Y-%m') mois,
      SUM(IF(type='vente',total_ttc,IF(type='avoir_vente',-total_ttc,0))) ventes_ttc,
      SUM(IF(type='achat',total_ttc,IF(type='avoir_achat',-total_ttc,0))) achats_ttc
      FROM gf_documents d WHERE ${sqlWhere} AND statut='valide' GROUP BY DATE_FORMAT(date_document,'%Y-%m') ORDER BY mois`, params);
    const result = jsonNumbers(row);
    res.json({ ...result, ventes_nettes_ttc: Number((result.ventes_ttc - result.avoirs_vente_ttc).toFixed(2)), achats_nets_ttc: Number((result.achats_ttc - result.avoirs_achat_ttc).toFixed(2)),
      par_mois: months.map(row => ({ mois: row.mois, ventes_ttc: Number(row.ventes_ttc), achats_ttc: Number(row.achats_ttc) })) });
  }));
  router.use((error, _req, res, _next) => {
    const status = error.status || (error.code === 'ER_DUP_ENTRY' || error.code === 'ER_ROW_IS_REFERENCED_2' ? 409 : 500);
    if (status === 500) console.error('Gestion factures:', error);
    res.status(status).json({ message: error.code === 'ER_DUP_ENTRY' ? 'Cet ICE ou ce numéro existe déjà.' : error.code === 'ER_ROW_IS_REFERENCED_2' ? 'Ce document est utilisé par un autre document.' : status === 500 ? 'Impossible de traiter cette opération.' : error.message });
  });
  return router;
}
export default createGestionFacturesRouter();
