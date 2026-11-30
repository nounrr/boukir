import pool from '../db/pool.js';
import { canViewInternalPrices } from './internalPricePermissions.js';

/**
 * Droit de modifier le coût de revient et le prix gros dans l'historique d'achat
 * (snapshots) du popup produit de la page Stock. Le PDG l'a d'office ; un autre
 * employé doit aussi pouvoir voir les prix internes, sans quoi ces champs lui
 * restent masqués.
 */
export const PURCHASE_HISTORY_PRICE_COLUMN = 'acces_modif_prix_historique_achat';

export const PURCHASE_HISTORY_PRICE_FIELDS = Object.freeze([
  'cout_revient',
  'cout_revient_pourcentage',
  'prix_gros',
  'prix_gros_pourcentage',
]);

const allowedFlag = (value) => value === true || value === 1 || value === '1';

export function canEditPurchaseHistoryPrices(user) {
  if (!user || user.type_compte != null || !user.role) return false;
  if (user.role === 'PDG') return true;
  return canViewInternalPrices(user) && allowedFlag(user[PURCHASE_HISTORY_PRICE_COLUMN]);
}

let schemaReady;
export function ensurePurchaseHistoryPricePermissionSchema(db = pool) {
  if (!schemaReady) {
    schemaReady = (async () => {
      const [columns] = await db.query(`SHOW COLUMNS FROM employees LIKE '${PURCHASE_HISTORY_PRICE_COLUMN}'`);
      if (columns.length) return;
      try {
        await db.query(`ALTER TABLE employees ADD COLUMN ${PURCHASE_HISTORY_PRICE_COLUMN} TINYINT(1) NOT NULL DEFAULT 0`);
      } catch (error) {
        if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
      }
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}
