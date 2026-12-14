import { Router } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import pool from '../db/pool.js';
import { verifyToken } from '../middleware/auth.js';
import { requireEmployeePagePermission, requireFullEmployeeAccess } from '../utils/employeePagePermissions.js';

const router = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const employeeDocsDir = path.resolve(__dirname, '..', 'uploads', 'employee_docs');

router.use(verifyToken);

const requireOwnerOrPdg = requireEmployeePagePermission('documents', 'employe_id');

// Document Types
router.get('/types', async (_req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT id, nom, description FROM document_types ORDER BY nom ASC');
    res.json(rows);
  } catch (err) { next(err); }
});

router.post('/types', requireFullEmployeeAccess, async (req, res, next) => {
  try {
    const { nom, description } = req.body;
    if (!nom || !String(nom).trim()) return res.status(400).json({ message: 'Nom requis' });
    const [result] = await pool.query('INSERT INTO document_types (nom, description) VALUES (?, ?)', [String(nom).trim(), description || null]);
    const id = result.insertId;
    const [rows] = await pool.query('SELECT id, nom, description FROM document_types WHERE id = ?', [id]);
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
});

router.put('/types/:id', requireFullEmployeeAccess, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { nom, description } = req.body;
    const fields = [];
    const values = [];
    if (nom !== undefined) { fields.push('nom = ?'); values.push(String(nom).trim()); }
    if (description !== undefined) { fields.push('description = ?'); values.push(description || null); }
    if (fields.length === 0) return res.status(400).json({ message: 'Aucun champ à mettre à jour' });
    const sql = `UPDATE document_types SET ${fields.join(', ')} WHERE id = ?`;
    values.push(id);
    await pool.query(sql, values);
    const [rows] = await pool.query('SELECT id, nom, description FROM document_types WHERE id = ?', [id]);
    res.json(rows[0]);
  } catch (err) { next(err); }
});

router.delete('/types/:id', requireFullEmployeeAccess, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    await pool.query('DELETE FROM document_types WHERE id = ?', [id]);
    res.status(204).send();
  } catch (err) { next(err); }
});

// Employee Documents
router.get('/employees/:employe_id', requireOwnerOrPdg, async (req, res, next) => {
  try {
    const employe_id = Number(req.params.employe_id);
    const [rows] = await pool.query(
      `SELECT d.id, d.employe_id, d.type_doc_id, t.nom as type_nom, d.path, d.created_at
       FROM employe_doc d
       LEFT JOIN document_types t ON t.id = d.type_doc_id
       WHERE d.employe_id = ?
       ORDER BY d.id DESC`,
      [employe_id]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

router.post('/employees/:employe_id', requireFullEmployeeAccess, async (req, res, next) => {
  try {
    const employe_id = Number(req.params.employe_id);
    const { path, type_doc_id } = req.body;
    if (!path || !String(path).trim()) return res.status(400).json({ message: 'Path requis' });
    const [result] = await pool.query(
      'INSERT INTO employe_doc (employe_id, type_doc_id, path) VALUES (?, ?, ?)',
      [employe_id, type_doc_id || null, String(path).trim()]
    );
    const id = result.insertId;
    const [rows] = await pool.query(
      `SELECT d.id, d.employe_id, d.type_doc_id, t.nom as type_nom, d.path, d.created_at
       FROM employe_doc d
       LEFT JOIN document_types t ON t.id = d.type_doc_id
       WHERE d.id = ?`,
      [id]
    );
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
});

router.get('/employees/:employe_id/:id/download', requireOwnerOrPdg, async (req, res, next) => {
  try {
    const employeeId = Number(req.params.employe_id);
    const documentId = Number(req.params.id);
    const [rows] = await pool.query(
      'SELECT path FROM employe_doc WHERE id = ? AND employe_id = ? LIMIT 1',
      [documentId, employeeId]
    );
    const document = rows[0];
    if (!document) return res.status(404).json({ message: 'Document introuvable' });

    const filename = path.basename(String(document.path || ''));
    const absolutePath = path.resolve(employeeDocsDir, filename);
    if (!filename || path.dirname(absolutePath) !== employeeDocsDir) {
      return res.status(400).json({ message: 'Chemin de document invalide' });
    }
    return res.sendFile(absolutePath, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) { return next(err); }
});

router.put('/employees/:employe_id/:id', requireFullEmployeeAccess, async (req, res, next) => {
  try {
    const employeId = Number(req.params.employe_id);
    const id = Number(req.params.id);
    const { path: documentPath, type_doc_id } = req.body;
    const [existing] = await pool.query('SELECT id FROM employe_doc WHERE id = ? AND employe_id = ?', [id, employeId]);
    if (!existing.length) return res.status(404).json({ message: 'Document introuvable' });
    if (documentPath !== undefined && !String(documentPath || '').trim()) {
      return res.status(400).json({ message: 'Path requis' });
    }
    const fields = [];
    const values = [];
    if (documentPath !== undefined) { fields.push('path = ?'); values.push(String(documentPath).trim()); }
    if (type_doc_id !== undefined) { fields.push('type_doc_id = ?'); values.push(type_doc_id || null); }
    if (!fields.length) return res.status(400).json({ message: 'Aucun champ à mettre à jour' });
    await pool.query(`UPDATE employe_doc SET ${fields.join(', ')} WHERE id = ? AND employe_id = ?`, [...values, id, employeId]);
    const [rows] = await pool.query(
      `SELECT d.id, d.employe_id, d.type_doc_id, t.nom as type_nom, d.path, d.created_at
       FROM employe_doc d LEFT JOIN document_types t ON t.id = d.type_doc_id WHERE d.id = ? AND d.employe_id = ?`,
      [id, employeId]
    );
    return res.json(rows[0]);
  } catch (err) { return next(err); }
});

router.delete('/employees/:employe_id/:id', requireFullEmployeeAccess, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [result] = await pool.query('DELETE FROM employe_doc WHERE id = ? AND employe_id = ?', [id, Number(req.params.employe_id)]);
    if (!result.affectedRows) return res.status(404).json({ message: 'Document introuvable' });
    res.status(204).send();
  } catch (err) { next(err); }
});

export default router;
