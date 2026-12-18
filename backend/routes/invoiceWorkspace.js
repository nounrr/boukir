import { randomBytes } from 'node:crypto';
import pool from '../db/pool.js';
import { canManageInvoices, ensureGestionFacturesPermissionSchema } from '../utils/gestionFacturesPermissions.js';

const sessions = new Map();
const lifetime = 8 * 60 * 60 * 1000;

// Resolve the opaque workspace ticket before the normal login, schedule and password checks.
export function resolveInvoiceSession(req, res, next) {
  const ticket = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  const session = sessions.get(ticket);
  if (!session || session.expires <= Date.now()) return res.sendStatus(401);
  req.headers.authorization = session.authorization;
  next();
}

export async function invoiceWorkspace(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    if (!req.user?.role || req.user.type_compte != null) return res.sendStatus(403);
    await ensureGestionFacturesPermissionSchema();
    const [[employee]] = await pool.query(
      'SELECT id, nom_complet, role, acces_gestion_factures FROM employees WHERE id=? AND deleted_at IS NULL',
      [req.user.id]
    );
    const allowed = canManageInvoices(employee);
    if (req.method === 'GET') return res.json({ allowed });
    if (!allowed) return res.sendStatus(403);
    if (req.path.endsWith('/verify')) {
      return res.json({ id: employee.id, name: employee.nom_complet, director: employee.role === 'PDG' });
    }
    const authorization = req.headers.authorization;
    if (!authorization) return res.sendStatus(401);
    for (const [ticket, entry] of sessions) {
      if (entry.expires <= Date.now()) sessions.delete(ticket);
      else if (entry.authorization === authorization) return res.json({ ticket });
    }
    const ticket = randomBytes(32).toString('hex');
    sessions.set(ticket, { authorization, expires: Date.now() + lifetime });
    return res.json({ ticket });
  } catch (error) {
    next(error);
  }
}
