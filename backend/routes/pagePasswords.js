import { Router } from 'express';
import bcrypt from 'bcryptjs';
import pool from '../db/pool.js';
import { verifyCurrentUserWithSchedule } from '../middleware/auth.js';
import { enforceWeeklyPasswordChange } from '../middleware/passwordPolicy.js';
import { PAGE_PASSWORD_SCHEMA, validatePagePassword } from '../utils/pagePasswords.js';

export function createPagePasswordRouter({ db = pool, authorize = verifyCurrentUserWithSchedule, passwordPolicy = enforceWeeklyPasswordChange, hashRounds = 12 } = {}) {
  const router = Router();
  let schema;
  const ensureSchema = () => schema ||= (async () => {
    for (const sql of PAGE_PASSWORD_SCHEMA) await db.query(sql);
  })().catch(error => { schema = null; throw error; });
  const employee = async (id) => {
    const [rows] = await db.query('SELECT id, role, password FROM employees WHERE id = ? AND deleted_at IS NULL LIMIT 1', [id]);
    return rows[0];
  };
  const passwordRecord = async (id) => {
    const [rows] = await db.query('SELECT password_hash FROM employee_page_passwords WHERE employee_id = ?', [id]);
    return rows[0];
  };
  const limited = async (id, res) => {
    const [rows] = await db.query('SELECT attempt_count FROM employee_page_password_attempts WHERE employee_id = ? AND reset_at > NOW()', [id]);
    if (Number(rows[0]?.attempt_count || 0) < 5) return false;
    res.set('Retry-After', '900').status(429).json({ message: 'Trop de tentatives. Réessayez dans 15 minutes.' });
    return true;
  };
  const fail = async (id, res) => {
    await db.query(`INSERT INTO employee_page_password_attempts (employee_id, attempt_count, reset_at)
      VALUES (?, 1, DATE_ADD(NOW(), INTERVAL 15 MINUTE)) ON DUPLICATE KEY UPDATE
      attempt_count = IF(reset_at <= NOW(), 1, attempt_count + 1),
      reset_at = IF(reset_at <= NOW(), VALUES(reset_at), reset_at)`, [id]);
    return res.status(401).json({ message: 'Mot de passe d’accès incorrect.' });
  };
  router.use(authorize, passwordPolicy, async (req, res, next) => {
    if (!req.user?.role || !req.user?.cin || !Number.isInteger(Number(req.user.id)) || Number(req.user.id) <= 0 || req.user.type_compte != null) {
      return res.status(403).json({ message: 'Accès réservé aux comptes employés.' });
    }
    try { await ensureSchema(); next(); } catch (error) { next(error); }
  });

  router.get('/status', async (req, res, next) => {
    try {
      const account = await employee(req.user.id);
      if (!account) return res.status(404).json({ message: 'Employé introuvable.' });
      const separate = account.role === 'PDG';
      res.set('Cache-Control', 'no-store').json({ configured: separate ? Boolean(await passwordRecord(req.user.id)) : Boolean(account.password), mode: separate ? 'separate' : 'login' });
    }
    catch (error) { next(error); }
  });
  router.post('/verify', async (req, res, next) => {
    try {
      const id = req.user.id;
      if (await limited(id, res)) return;
      const account = await employee(id);
      if (!account) return res.status(404).json({ message: 'Employé introuvable.' });
      const record = account.role === 'PDG' ? await passwordRecord(id) : { password_hash: account.password };
      if (!record) return res.status(409).json({ message: 'Définissez votre mot de passe d’accès dans Mon profil, ou demandez au PDG de le définir.', code: 'PAGE_PASSWORD_NOT_CONFIGURED' });
      const value = req.body?.password;
      if (typeof value !== 'string' || !value || Buffer.byteLength(value, 'utf8') > 72 || !(typeof record.password_hash === 'string' && await bcrypt.compare(value, record.password_hash))) return await fail(id, res);
      await db.query('DELETE FROM employee_page_password_attempts WHERE employee_id = ?', [id]);
      res.set('Cache-Control', 'no-store').json({ verified: true });
    } catch (error) { next(error); }
  });
  router.post('/change', async (req, res, next) => {
    try {
      const id = req.user.id;
      const account = await employee(id);
      if (!account) return res.status(404).json({ message: 'Employé introuvable.' });
      if (account.role !== 'PDG') return res.status(403).json({ code: 'PAGE_PASSWORD_USES_LOGIN', message: 'Les pages internes utilisent votre mot de passe de connexion. Modifiez-le depuis votre compte.' });
      if (await limited(id, res)) return;
      const validation = validatePagePassword(req.body?.new_password, req.body?.confirm_password);
      if (validation) return res.status(400).json({ message: validation });
      const record = await passwordRecord(id);
      const current = record ? req.body?.current_password : req.body?.account_password;
      if (typeof current !== 'string' || !current || Buffer.byteLength(current, 'utf8') > 72 || !(await bcrypt.compare(current, record?.password_hash || account.password))) return await fail(id, res);
      if (await bcrypt.compare(req.body.new_password, account.password)) return res.status(400).json({ message: 'Choisissez un mot de passe d’accès différent du mot de passe du compte.' });
      const hash = await bcrypt.hash(req.body.new_password, hashRounds);
      const [result] = record
        ? await db.query('UPDATE employee_page_passwords SET password_hash = ?, updated_by = ? WHERE employee_id = ? AND password_hash = ?', [hash, id, id, record.password_hash])
        : await db.query('INSERT IGNORE INTO employee_page_passwords (employee_id, password_hash, updated_by) VALUES (?, ?, ?)', [id, hash, id]);
      if (result.affectedRows !== 1) return res.status(409).json({ message: 'Le mot de passe a changé. Rechargez la page avant de réessayer.' });
      await db.query('DELETE FROM employee_page_password_attempts WHERE employee_id = ?', [id]);
      res.json({ configured: true });
    } catch (error) { next(error); }
  });
  router.put('/employees/:id', async (req, res, next) => {
    try {
      if (req.user.role !== 'PDG') return res.status(403).json({ message: 'Seul le PDG peut définir le mot de passe d’accès d’un employé.' });
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Employé invalide.' });
      const validation = validatePagePassword(req.body?.new_password, req.body?.confirm_password);
      if (validation) return res.status(400).json({ message: validation });
      const account = await employee(id);
      if (!account) return res.status(404).json({ message: 'Employé introuvable.' });
      if (account.role !== 'PDG') return res.status(409).json({ code: 'PAGE_PASSWORD_USES_LOGIN', message: 'Cet employé utilise son mot de passe de connexion pour les pages internes.' });
      if (await bcrypt.compare(req.body.new_password, account.password)) return res.status(400).json({ message: 'Choisissez un mot de passe d’accès différent du mot de passe du compte.' });
      const hash = await bcrypt.hash(req.body.new_password, hashRounds);
      await db.query(`INSERT INTO employee_page_passwords (employee_id, password_hash, updated_by) VALUES (?, ?, ?)
        ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), updated_by = VALUES(updated_by)`, [id, hash, req.user.id]);
      await db.query('DELETE FROM employee_page_password_attempts WHERE employee_id = ?', [id]);
      res.json({ configured: true });
    } catch (error) { next(error); }
  });
  return router;
}

export default createPagePasswordRouter();
