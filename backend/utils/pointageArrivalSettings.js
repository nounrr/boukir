import pool from '../db/pool.js';
import { DEFAULT_ARRIVAL_TIME, isArrivalTime } from './pointageArrival.js';

export const POINTAGE_ARRIVAL_KEY = 'pointage_arrival';

async function ensureSettings(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS app_settings (
    setting_key VARCHAR(100) NOT NULL PRIMARY KEY,
    setting_value LONGTEXT NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`);
}

export async function getPointageArrivalSettings(db = pool) {
  await ensureSettings(db);
  const [[row]] = await db.query('SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1', [POINTAGE_ARRIVAL_KEY]);
  let settings;
  try { settings = JSON.parse(row?.setting_value || '{}'); } catch { settings = {}; }
  return { heure_entree_reference: isArrivalTime(settings?.heure_entree_reference)
    ? settings.heure_entree_reference : DEFAULT_ARRIVAL_TIME };
}

export async function savePointageArrivalSettings(input, db = pool) {
  if (!isArrivalTime(input?.heure_entree_reference)) {
    const error = new Error('L’heure d’arrivée attendue doit être au format HH:mm (00:00 à 23:59).');
    error.status = 400;
    throw error;
  }
  const settings = { heure_entree_reference: input.heure_entree_reference };
  await ensureSettings(db);
  await db.query(`INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?)
    ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = CURRENT_TIMESTAMP`,
  [POINTAGE_ARRIVAL_KEY, JSON.stringify(settings)]);
  return settings;
}
