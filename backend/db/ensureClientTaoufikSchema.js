import pool from './pool.js';

export async function ensureClientTaoufikSchema(db = pool) {
  const [columns] = await db.query("SHOW COLUMNS FROM contacts LIKE 'client_taoufik'");
  if (columns.length) return;
  try { await db.query('ALTER TABLE contacts ADD COLUMN client_taoufik TINYINT(1) NOT NULL DEFAULT 0'); }
  catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
}
