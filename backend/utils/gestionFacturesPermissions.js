import pool from '../db/pool.js';
import { normalizePermissionFlag } from './clientCollaborationPermissions.js';
export const canManageInvoices = user => Boolean(user?.role && user.type_compte == null && user.role !== 'Commercial' && (user.role === 'PDG' || normalizePermissionFlag(user.acces_gestion_factures)));
export async function ensureGestionFacturesPermissionSchema(db = pool) {
  const [rows] = await db.query("SHOW COLUMNS FROM employees LIKE 'acces_gestion_factures'");
  if (!rows.length) {
    try { await db.query('ALTER TABLE employees ADD COLUMN acces_gestion_factures TINYINT(1) NOT NULL DEFAULT 0'); }
    catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
  }
}
