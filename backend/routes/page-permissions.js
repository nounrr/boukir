import express from 'express';
import pool from '../db/pool.js';
import { requireRole } from '../middleware/auth.js';
import {
  PAGE_PERMISSION_COLUMNS,
  ensurePagePermissionSchema,
  getPagePermissionCatalog,
  normalizePagePermissions,
  parsePagePermissionUpdate,
} from '../utils/pagePermissionsRegistry.js';

/**
 * Console d'autorisations du PDG : une seule page pour accorder ou retirer,
 * employe par employe, l'acces a chaque page protegee.
 *
 * Ce routeur n'introduit aucun nouveau stockage. Il ecrit dans les memes
 * colonnes que les ecrans d'autorisation existants, qui continuent de
 * fonctionner sans changement.
 */
const router = express.Router();

router.use(requireRole('PDG'));
router.use(async (_req, _res, next) => {
  try {
    await ensurePagePermissionSchema();
    next();
  } catch (error) { next(error); }
});

const EMPLOYEE_COLUMNS = ['id', 'nom_complet', 'cin', 'role', ...PAGE_PERMISSION_COLUMNS, '(EXISTS(SELECT 1 FROM delivery_access da WHERE da.employee_id = employees.id)) AS acces_livraisons'].join(', ');

const toRow = (employee) => ({
  id: Number(employee.id),
  nom_complet: employee.nom_complet,
  cin: employee.cin,
  role: employee.role,
  verrouille: employee.role === 'PDG',
  permissions: normalizePagePermissions(employee),
});

// Metadonnees des pages et de leurs droits. Sert a construire la grille.
router.get('/catalog', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ groups: getPagePermissionCatalog() });
});

// Matrice complete : un employe par ligne, tous les droits normalises.
router.get('/', async (_req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT ${EMPLOYEE_COLUMNS}
       FROM employees
       WHERE deleted_at IS NULL
       ORDER BY FIELD(role, 'PDG', 'ManagerPlus', 'Manager'), nom_complet ASC, id ASC`
    );
    res.set('Cache-Control', 'no-store');
    res.json({ groups: getPagePermissionCatalog(), employees: rows.map(toRow) });
  } catch (err) { next(err); }
});

// Mise a jour partielle : { permissions: { "groupe.droit": booleen, ... } }.
router.put('/:id(\\d+)', async (req, res, next) => {
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const id = Number(req.params.id);
    const [rows] = await connection.query(
      `SELECT ${EMPLOYEE_COLUMNS} FROM employees WHERE id = ? AND deleted_at IS NULL LIMIT 1 FOR UPDATE`,
      [id]
    );
    const employee = rows[0];
    if (!employee) { await connection.rollback(); return res.status(404).json({ message: 'Employe introuvable' }); }
    if (employee.role === 'PDG') {
      await connection.rollback();
      return res.status(400).json({ message: 'Le PDG est toujours autorise.' });
    }

    const parsed = parsePagePermissionUpdate(req.body, employee);
    if (!parsed.valid) { await connection.rollback(); return res.status(400).json({ message: parsed.error }); }

    const assignments = parsed.columns.map(({ column }) => `${column} = ?`);
    const values = parsed.columns.map(({ value }) => (value ? 1 : 0));
    await connection.query(
      `UPDATE employees
       SET ${assignments.length ? assignments.join(', ') + ',' : ''} updated_by = ?, updated_at = NOW()
       WHERE id = ? AND deleted_at IS NULL`,
      [...values, req.user.id, id]
    );

    for (const update of parsed.external || []) {
      if (update.storage === 'delivery') {
        if (update.value) await connection.query('INSERT INTO delivery_access (employee_id, granted_by) VALUES (?, ?) ON DUPLICATE KEY UPDATE granted_by = VALUES(granted_by)', [id, req.user.id]);
        else await connection.query('DELETE FROM delivery_access WHERE employee_id = ?', [id]);
      }
    }
    const [updatedRows] = await connection.query(
      `SELECT ${EMPLOYEE_COLUMNS} FROM employees WHERE id = ? LIMIT 1`,
      [id]
    );
    await connection.commit();
    res.set('Cache-Control', 'no-store');
    res.json(toRow(updatedRows[0]));
  } catch (err) { if (connection) await connection.rollback(); next(err); }
  finally { connection?.release(); }
});

export default router;
