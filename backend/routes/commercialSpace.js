import { Router } from 'express';
import pool from '../db/pool.js';
import sortiesRouter from './sorties.js';
import { commercialClientInput, ensureCommercialSalesSchema } from '../utils/commercialSales.js';
import { ensureCommercialPriceSchema } from '../utils/commercialPrices.js';
import { commercialCatalog, commercialBonInput } from '../utils/commercialBonInput.js';
import { canEditCommercialBon } from '../utils/commercialSales.js';
import { ensureCommercialDepositSchema, listCommercialDeposits } from '../utils/commercialDeposits.js';
export { commercialCatalog, commercialBonInput } from '../utils/commercialBonInput.js';

const invalid = message => Object.assign(new Error(message), { status: 400 });
const positiveId = value => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw invalid('Identifiant invalide.');
  return id;
};
const ownClients = "type = 'Client' AND is_commercial = 1 AND commercial_id = ? AND deleted_at IS NULL AND archived_at IS NULL";
const ownBons = 'b.is_commercial = 1 AND b.commercial_id = ?';
const ownProjects = '(cp.commercial_id = ? OR EXISTS (SELECT 1 FROM commercial_projet_employees ce WHERE ce.projet_id = cp.id AND ce.employee_id = ?))';
const clientFields = 'id, nom_complet, telephone, email, adresse, solde, commercial_id';
const bonFields = "b.id, CONCAT('BCL', LPAD(b.id, GREATEST(2, LENGTH(b.id)), '0')) AS numero, b.date_creation, b.montant_total, b.statut, b.is_commercial, b.commercial_id, b.client_id, b.commercial_projet_id, b.adresse_livraison, c.nom_complet AS client_nom";

export function createCommercialSpaceRouter(db = pool, saleRouter = sortiesRouter) {
  const router = Router();
  router.use((req, res, next) => req.user?.role === 'Commercial' && req.user?.type_compte == null && Number.isSafeInteger(Number(req.user.id)) && Number(req.user.id) > 0
    ? next() : res.status(403).json({ message: 'Cet espace est réservé au compte commercial connecté.' }));
  router.use(async (_req, _res, next) => {
    try { await ensureCommercialSalesSchema(db); await ensureCommercialPriceSchema(db); next(); } catch (error) { next(error); }
  });
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.get('/dashboard', async (req, res, next) => {
    try {
      const [[clients]] = await db.query(`SELECT COUNT(*) AS count FROM contacts WHERE ${ownClients}`, [req.user.id]);
      const [[bons]] = await db.query(`SELECT COUNT(*) AS count, COALESCE(SUM(CASE WHEN COALESCE(b.statut, '') <> 'Annulé' THEN b.montant_total ELSE 0 END), 0) AS chiffreAffaires FROM bons_sortie b WHERE ${ownBons}`, [req.user.id]);
      const [[projects]] = await db.query(`SELECT COUNT(*) AS count FROM commercial_projets cp WHERE ${ownProjects}`, [req.user.id, req.user.id]);
      res.json({ clients: Number(clients.count), bons: Number(bons.count), chiffreAffaires: Number(bons.chiffreAffaires), projets: Number(projects.count) });
    } catch (error) { next(error); }
  });
  router.get('/clients', async (req, res, next) => {
    try { const [rows] = await db.query(`SELECT ${clientFields} FROM contacts WHERE ${ownClients} ORDER BY nom_complet, id`, [req.user.id]); res.json(rows); } catch (error) { next(error); }
  });
  const saveClient = updating => async (req, res, next) => {
    try {
      const input = commercialClientInput({ ...req.body, commercial_id: req.user.id });
      const values = [input.nom_complet, input.telephone, input.email, input.adresse];
      let id;
      if (updating) {
        id = positiveId(req.params.id);
        const [result] = await db.query(`UPDATE contacts SET nom_complet = ?, telephone = ?, email = ?, adresse = ?, updated_by = ?, updated_at = NOW() WHERE id = ? AND ${ownClients}`, [...values, req.user.id, id, req.user.id]);
        // MySQL can report zero changed rows when the submitted fields are unchanged.
        if (!result.affectedRows) {
          const [[existing]] = await db.query(`SELECT id FROM contacts WHERE id = ? AND ${ownClients}`, [id, req.user.id]);
          if (!existing) return res.status(404).json({ message: 'Client commercial introuvable.' });
        }
      } else {
        const [result] = await db.query(`INSERT INTO contacts (nom_complet, telephone, email, adresse, commercial_id, type, is_commercial, solde, source, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'Client', 1, 0, 'backoffice', ?, NOW(), NOW())`, [...values, req.user.id, req.user.id]);
        id = result.insertId;
      }
      const [[client]] = await db.query(`SELECT ${clientFields} FROM contacts WHERE id = ? AND ${ownClients}`, [id, req.user.id]);
      res.status(updating ? 200 : 201).json(client);
    } catch (error) { next(error); }
  };
  router.post('/clients', saveClient(false));
  router.put('/clients/:id', saveClient(true));
  router.get('/bons', async (req, res, next) => {
    try { const [rows] = await db.query(`SELECT ${bonFields} FROM bons_sortie b LEFT JOIN contacts c ON c.id = b.client_id WHERE ${ownBons} ORDER BY b.date_creation DESC, b.id DESC`, [req.user.id]); res.json(rows.map(bon => ({ ...bon, can_edit: canEditCommercialBon(bon) }))); } catch (error) { next(error); }
  });
  router.get('/mises-a-disposition', async (req, res, next) => {
    try {
      await ensureCommercialDepositSchema(db);
      res.json(await listCommercialDeposits(db, { commercialId: Number(req.user.id) }));
    } catch (error) { next(error); }
  });
  router.get('/bons/:id', async (req, res, next) => {
    try {
      const [[bon]] = await db.query(`SELECT ${bonFields} FROM bons_sortie b LEFT JOIN contacts c ON c.id = b.client_id WHERE b.id = ? AND ${ownBons}`, [positiveId(req.params.id), req.user.id]);
      if (!bon) return res.status(404).json({ message: 'Bon commercial introuvable.' });
      const [items] = await db.query('SELECT si.id, si.product_id, si.variant_id, si.unit_id, p.designation, si.quantite, si.prix_unitaire, si.total FROM sortie_items si LEFT JOIN products p ON p.id = si.product_id WHERE si.bon_sortie_id = ? ORDER BY si.id', [bon.id]);
      const ids = [...new Set(items.map(item => Number(item.product_id)).filter(id => id > 0))];
      const { products } = ids.length ? await commercialCatalog(db, { ids }) : { products: [] };
      res.json({ ...bon, can_edit: canEditCommercialBon(bon), items, products });
    } catch (error) { next(error); }
  });
  router.post('/bons', async (req, res, next) => {
    try {
      if ([false, 0, '0'].includes(req.user.autor_bon_creer)) return res.status(403).json({ message: 'La création de bons est désactivée pour ce compte.' });
      req.body = await commercialBonInput(db, req.user, req.body);
      // Delegate persistence to the existing transactional sale/stock/accounting flow.
      const originalUrl = req.url;
      req.url = '/';
      saleRouter(req, res, error => { req.url = originalUrl; next(error); });
    } catch (error) { next(error); }
  });
  router.put('/bons/:id', async (req, res, next) => {
    try {
      if ([false, 0, '0'].includes(req.user.autor_bon_modifier)) return res.status(403).json({ message: 'La modification de bons est désactivée pour ce compte.' });
      const id = positiveId(req.params.id);
      // The sale handler locks the row, checks ownership/status and rebuilds all
      // writable fields inside its transaction, alongside stock/accounting updates.
      const originalUrl = req.url;
      req.url = '/' + id;
      saleRouter(req, res, error => { req.url = originalUrl; next(error); });
    } catch (error) { next(error); }
  });
  router.patch('/bons/:type/:id/statut', async (req, res, next) => {
    try {
      const modules = { Comptant: './comptant.js', Avoir: './avoirs_client.js', Charge: './charges.js' };
      const type = req.params.type;
      const supported = type === 'Sortie' || Object.hasOwn(modules, type);
      if (!supported || req.body?.statut !== 'Annulé' || Object.keys(req.query).length) return res.status(403).json({ message: 'Seule l’annulation d’un bon commercial non validé est autorisée.' });
      const id = positiveId(req.params.id);
      const target = type === 'Sortie' ? saleRouter : (await import(modules[type])).default;
      req.body = { statut: 'Annulé' };
      const originalUrl = req.url;
      req.url = '/' + id + '/statut';
      // Ownership and validation are checked by each handler under its row lock.
      target(req, res, error => { req.url = originalUrl; next(error); });
    } catch (error) { next(error); }
  });
  router.get('/catalog', async (req, res, next) => {
    try {
      const page = req.query.page == null ? 1 : positiveId(req.query.page);
      if (page > 100000) throw invalid('Page invalide.');
      res.json(await commercialCatalog(db, { search: req.query.search, page }));
    } catch (error) { next(error); }
  });
  router.get('/categories', async (_req, res, next) => {
    try { const [rows] = await db.query('SELECT id, nom, parent_id FROM categories ORDER BY nom, id'); res.json(rows); } catch (error) { next(error); }
  });
  router.get('/brands', async (_req, res, next) => {
    try { const [rows] = await db.query('SELECT id, nom FROM brands ORDER BY nom, id'); res.json(rows); } catch (error) { next(error); }
  });
  router.get('/projets', async (req, res, next) => {
    try { const [rows] = await db.query(`SELECT cp.id, cp.nom, cp.statut, cp.client_nom, cp.adresse, cp.date_debut, cp.date_fin FROM commercial_projets cp WHERE ${ownProjects} ORDER BY cp.updated_at DESC, cp.id DESC`, [req.user.id, req.user.id]); res.json(rows); } catch (error) { next(error); }
  });
  router.use((_req, res) => res.status(404).json({ message: 'Opération indisponible dans cet espace commercial.' }));
  return router;
}

export default createCommercialSpaceRouter();
