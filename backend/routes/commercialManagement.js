import { commercialClientInput, validateCommercialOwner, ensureCommercialSalesSchema } from '../utils/commercialSales.js';
import { Router } from 'express';
import pool from '../db/pool.js';
import { commercialProjectInput, ensureCommercialManagementSchema } from '../utils/commercialManagement.js';
import { commercialDepositCatalog, commercialDepositId, commercialDepositInput, ensureCommercialDepositSchema, listCommercialDeposits } from '../utils/commercialDeposits.js';

export function createCommercialManagementRouter(db = pool) {
  const router = Router();
  router.use((req, res, next) => req.user?.role === 'PDG' && req.user?.type_compte == null
    ? next() : res.status(403).json({ message: 'La gestion commerciale est réservée au PDG.' }));
  router.use(async (_req, _res, next) => {
    try { await ensureCommercialManagementSchema(db); await ensureCommercialSalesSchema(db); next(); } catch (error) { next(error); }
  });
  const clientRows = async (connection, { id, search, commercialId } = {}) => {
    const clauses = ["c.type = 'Client'", 'c.is_commercial = 1', 'c.deleted_at IS NULL', 'c.archived_at IS NULL'];
    const values = [];
    if (id) { clauses.push('c.id = ?'); values.push(id); }
    if (commercialId) { clauses.push('c.commercial_id = ?'); values.push(commercialId); }
    if (search) { clauses.push("CONCAT_WS(' ', c.nom_complet, c.telephone, c.email, c.adresse) LIKE ?"); values.push('%' + String(search).slice(0, 180) + '%'); }
    const [rows] = await connection.query(`SELECT c.id, c.nom_complet, c.type, c.telephone, c.email, c.adresse, c.solde, c.is_commercial, c.commercial_id, e.nom_complet AS commercial_nom
      FROM contacts c LEFT JOIN employees e ON e.id = c.commercial_id
      WHERE ${clauses.join(' AND ')} ORDER BY c.nom_complet, c.id LIMIT 1000`, values);
    return rows;
  };
  router.get('/clients', async (req, res, next) => {
    try {
      const commercialId = req.query.commercial_id == null || req.query.commercial_id === '' ? null : Number(req.query.commercial_id);
      if (commercialId !== null && (!Number.isSafeInteger(commercialId) || commercialId <= 0)) return res.status(400).json({ message: 'Commercial invalide.' });
      res.set('Cache-Control', 'no-store');
      res.json(await clientRows(db, { search: req.query.search, commercialId }));
    } catch (error) { next(error); }
  });
  const saveClient = updating => async (req, res, next) => {
    let connection;
    try {
      const input = commercialClientInput(req.body);
      const id = updating ? Number(req.params.id) : null;
      if (updating && (!Number.isSafeInteger(id) || id <= 0)) return res.status(400).json({ message: 'Client invalide.' });
      connection = await db.getConnection(); await connection.beginTransaction();
      if (updating) {
        const [[existing]] = await connection.query("SELECT id FROM contacts WHERE id = ? AND is_commercial = 1 AND type = 'Client' AND deleted_at IS NULL AND archived_at IS NULL FOR UPDATE", [id]);
        if (!existing) { await connection.rollback(); return res.status(404).json({ message: 'Client commercial introuvable.' }); }
      }
      await validateCommercialOwner(connection, input.commercial_id);
      const values = [input.nom_complet, input.telephone, input.email, input.adresse, input.commercial_id];
      let clientId = id;
      if (updating) await connection.query('UPDATE contacts SET nom_complet = ?, telephone = ?, email = ?, adresse = ?, commercial_id = ?, updated_by = ?, updated_at = NOW() WHERE id = ?', [...values, req.user.id, id]);
      else {
        const [result] = await connection.query(`INSERT INTO contacts (nom_complet, telephone, email, adresse, commercial_id, type, is_commercial, solde, source, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'Client', 1, 0, 'backoffice', ?, NOW(), NOW())`, [...values, req.user.id]);
        clientId = result.insertId;
      }
      const [client] = await clientRows(connection, { id: clientId });
      await connection.commit(); res.status(updating ? 200 : 201).json(client);
    } catch (error) { if (connection) await connection.rollback(); next(error); }
    finally { connection?.release(); }
  };
  router.post('/clients', saveClient(false));
  router.put('/clients/:id', saveClient(true));
  router.get('/mises-a-disposition/catalog', async (req, res, next) => {
    try {
      const page = req.query.page == null ? 1 : commercialDepositId(req.query.page);
      if (page > 100000) return res.status(400).json({ message: 'Page invalide.' });
      res.set('Cache-Control', 'no-store');
      res.json(await commercialDepositCatalog(db, { search: req.query.search, page }));
    } catch (error) { next(error); }
  });
  router.get('/mises-a-disposition', async (req, res, next) => {
    try {
      const commercialId = req.query.commercial_id == null || req.query.commercial_id === ''
        ? undefined : commercialDepositId(req.query.commercial_id);
      await ensureCommercialDepositSchema(db);
      res.set('Cache-Control', 'no-store');
      res.json(await listCommercialDeposits(db, { commercialId }));
    } catch (error) { next(error); }
  });
  router.post('/mises-a-disposition', async (req, res, next) => {
    let connection;
    try {
      await ensureCommercialDepositSchema(db);
      connection = await db.getConnection();
      await connection.beginTransaction();
      const input = await commercialDepositInput(connection, req.body);
      await validateCommercialOwner(connection, input.commercial_id);
      const [result] = await connection.query(`INSERT INTO commercial_mises_disposition
        (commercial_id, date_remise, note, created_by) VALUES (?, ?, ?, ?)`,
        [input.commercial_id, input.date_remise, input.note, req.user.id]);
      for (const item of input.items) {
        await connection.query(`INSERT INTO commercial_mise_disposition_items
          (remise_id, product_id, variant_id, unit_id, designation, variant_name, unit_name, quantite)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [result.insertId, item.product_id, item.variant_id, item.unit_id, item.designation, item.variant_name, item.unit_name, item.quantite]);
      }
      const [bon] = await listCommercialDeposits(connection, { id: result.insertId });
      await connection.commit();
      res.status(201).json(bon);
    } catch (error) {
      if (connection) await connection.rollback();
      next(error);
    } finally { connection?.release(); }
  });
  const projectRows = async (connection, id) => {
    const [projects] = await connection.query(`SELECT * FROM commercial_projets ${id ? 'WHERE id = ?' : ''} ORDER BY updated_at DESC, id DESC`, id ? [id] : []);
    if (!projects.length) return [];
    const [assignments] = await connection.query('SELECT projet_id, employee_id FROM commercial_projet_employees WHERE projet_id IN (?) ORDER BY employee_id', [projects.map(p => p.id)]);
    return projects.map(project => ({ ...project, date_debut: dateString(project.date_debut), date_fin: dateString(project.date_fin), employee_ids: assignments.filter(row => Number(row.projet_id) === Number(project.id)).map(row => Number(row.employee_id)) }));
  };
  router.get('/', async (_req, res, next) => {
    try {
      const [employees] = await db.query("SELECT id, nom_complet, cin, role FROM employees WHERE role = 'Commercial' AND deleted_at IS NULL ORDER BY nom_complet, id");
      const projets = await projectRows(db);
      res.set('Cache-Control', 'no-store');
      res.json({ commerciaux: employees.map(e => ({ ...e, projets_count: projets.filter(p => p.employee_ids.includes(Number(e.id)) || Number(p.commercial_id) === Number(e.id)).length })), projets });
    } catch (error) { next(error); }
  });

  const save = updating => async (req, res, next) => {
    let connection;
    try {
      const input = commercialProjectInput(req.body);
      const id = updating ? Number(req.params.id) : null;
      if (updating && (!Number.isSafeInteger(id) || id <= 0)) return res.status(400).json({ message: 'Projet invalide.' });
      connection = await db.getConnection();
      await connection.beginTransaction();
      if (updating) {
        const [[existing]] = await connection.query('SELECT id FROM commercial_projets WHERE id = ? FOR UPDATE', [id]);
        if (!existing) { await connection.rollback(); return res.status(404).json({ message: 'Projet introuvable.' }); }
      }
      const [employees] = await connection.query("SELECT id FROM employees WHERE id IN (?) AND role = 'Commercial' AND deleted_at IS NULL FOR UPDATE", [input.employee_ids]);
      if (employees.length !== input.employee_ids.length) {
        await connection.rollback();
        return res.status(400).json({ message: 'Le responsable et les employés affectés doivent être des commerciaux actifs.' });
      }
      const values = [input.commercial_id, input.nom, input.description, input.client_nom, input.adresse, input.statut, input.date_debut, input.date_fin];
      let projectId = id;
      if (updating) {
        await connection.query(`UPDATE commercial_projets SET commercial_id = ?, nom = ?, description = ?, client_nom = ?, adresse = ?, statut = ?, date_debut = ?, date_fin = ?, updated_by = ?, updated_at = NOW() WHERE id = ?`, [...values, req.user.id, id]);
        await connection.query('DELETE FROM commercial_projet_employees WHERE projet_id = ?', [id]);
      } else {
        const [result] = await connection.query(`INSERT INTO commercial_projets (commercial_id, nom, description, client_nom, adresse, statut, date_debut, date_fin, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [...values, req.user.id, req.user.id]);
        projectId = result.insertId;
      }
      for (const employeeId of input.employee_ids) await connection.query('INSERT INTO commercial_projet_employees (projet_id, employee_id) VALUES (?, ?)', [projectId, employeeId]);
      const [project] = await projectRows(connection, projectId);
      await connection.commit();
      res.status(updating ? 200 : 201).json(project);
    } catch (error) { if (connection) await connection.rollback(); next(error); }
    finally { connection?.release(); }
  };
  router.post('/projets', save(false));
  router.put('/projets/:id', save(true));
  router.delete('/projets/:id', async (req, res, next) => {
    let connection;
    try {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ message: 'Projet invalide.' });
      connection = await db.getConnection(); await connection.beginTransaction();
      const [[project]] = await connection.query('SELECT id FROM commercial_projets WHERE id = ? FOR UPDATE', [id]);
      if (!project) { await connection.rollback(); return res.status(404).json({ message: 'Projet introuvable.' }); }
      const [bons] = await connection.query('SELECT id FROM bons_sortie WHERE commercial_projet_id = ? AND is_commercial = 1 LIMIT 1', [id]);
      if (bons.length) { await connection.rollback(); return res.status(409).json({ message: 'Ce projet est lié à un bon commercial. Conservez-le ou modifiez son statut.' }); }
      await connection.query('DELETE FROM commercial_projets WHERE id = ?', [id]);
      await connection.commit(); res.json({ success: true });
    } catch (error) { if (connection) await connection.rollback(); next(error); }
    finally { connection?.release(); }
  });
  return router;
}

function dateString(value) {
  if (value == null) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}
export default createCommercialManagementRouter();
