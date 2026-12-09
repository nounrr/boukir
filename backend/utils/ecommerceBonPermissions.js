import pool from '../db/pool.js';
import { normalizePermissionFlag } from './clientCollaborationPermissions.js';

/**
 * Accès aux onglets « Bon Ecommerce » et « Avoir Ecommerce » de la page Bons.
 * Le PDG et le Chef chauffeur y ont accès par leur rôle ; le PDG peut l'accorder
 * à tout autre employé depuis la page Autorisations. Un compte client n'a rien.
 */
export const ECOMMERCE_BONS_COLUMN = 'acces_bons_ecommerce';
const ROLES_WITH_ACCESS = new Set(['PDG', 'ChefChauffeur']);

export function canAccessEcommerceBons(user) {
  if (!user?.role || user.type_compte != null) return false;
  return ROLES_WITH_ACCESS.has(user.role) || normalizePermissionFlag(user[ECOMMERCE_BONS_COLUMN]);
}

/** Pour les routes où req.user ne vient que du jeton (sans la colonne). */
export async function loadEcommerceBonsAccess(user, db = pool) {
  if (!user?.role || user.type_compte != null) return false;
  if (ROLES_WITH_ACCESS.has(user.role)) return true;
  if (user[ECOMMERCE_BONS_COLUMN] !== undefined) return canAccessEcommerceBons(user);
  await ensureEcommerceBonPermissionSchema(db);
  const [rows] = await db.query(
    `SELECT role, ${ECOMMERCE_BONS_COLUMN} FROM employees WHERE id = ? AND deleted_at IS NULL LIMIT 1`,
    [user.id]
  );
  return rows[0] ? canAccessEcommerceBons(rows[0]) : false;
}

let schemaReady;
export function ensureEcommerceBonPermissionSchema(db = pool) {
  if (!schemaReady) {
    schemaReady = (async () => {
      const [columns] = await db.query('SHOW COLUMNS FROM employees LIKE ?', [ECOMMERCE_BONS_COLUMN]);
      if (columns.length) return;
      try {
        await db.query(`ALTER TABLE employees ADD COLUMN ${ECOMMERCE_BONS_COLUMN} TINYINT(1) NOT NULL DEFAULT 0`);
      } catch (error) {
        if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
      }
    })().catch((error) => { schemaReady = null; throw error; });
  }
  return schemaReady;
}
