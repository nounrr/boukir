import { createHash } from 'node:crypto';

export const PROJET_USER_PASSWORDS_SQL = `CREATE TABLE IF NOT EXISTS projets_user_passwords (
  employee_id INT NOT NULL PRIMARY KEY,
  password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
  updated_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

export async function loadProjetPassword(db, userId) {
  const [[account]] = await db.query('SELECT id, role, password FROM employees WHERE id = ? AND deleted_at IS NULL LIMIT 1', [userId]);
  if (account?.role !== 'PDG') return { passwordHash: account?.password || null, personal: true, usesLoginPassword: true };
  const [rows] = await db.query(`
    SELECT CASE WHEN personal.employee_id IS NOT NULL
                THEN personal.password_hash ELSE shared.password_hash END AS password_hash,
           (personal.employee_id IS NOT NULL) AS personal
    FROM (SELECT ? AS employee_id) account
    LEFT JOIN projets_user_passwords personal ON personal.employee_id = account.employee_id
    LEFT JOIN projets_settings shared ON shared.id = 1`, [userId]);
  return { passwordHash: rows[0]?.password_hash || null, personal: Number(rows[0]?.personal || 0) === 1 };
}

export async function setupProjetPassword(db, record, userId, hash) {
  if (record.usesLoginPassword) return false;
  const [result] = record.personal
    ? await db.query('UPDATE projets_user_passwords SET password_hash = ?, updated_by = ? WHERE employee_id = ? AND password_hash IS NULL', [hash, userId, userId])
    : await db.query('INSERT IGNORE INTO projets_settings (id, password_hash, updated_by) SELECT 1, ?, ? FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM projets_user_passwords WHERE employee_id = ?)', [hash, userId, userId]);
  return result.affectedRows === 1;
}

export async function changeProjetPassword(db, record, userId, hash) {
  if (record.usesLoginPassword) return false;
  const [result] = record.personal
    ? await db.query('UPDATE projets_user_passwords SET password_hash = ?, updated_by = ? WHERE employee_id = ? AND password_hash = ?', [hash, userId, userId, record.passwordHash])
    : await db.query('UPDATE projets_settings SET password_hash = ?, updated_by = ? WHERE id = 1 AND password_hash = ? AND NOT EXISTS (SELECT 1 FROM projets_user_passwords WHERE employee_id = ?)', [hash, userId, record.passwordHash, userId]);
  return result.affectedRows === 1;
}

export function projetCredentialVersion(hash) {
  return hash ? createHash('sha256').update(hash).digest('hex') : null;
}

export function isCurrentProjetCredential(payload, record) {
  if (!record.passwordHash) return false;
  if (record.usesLoginPassword || payload.password_source === 'login') {
    return record.usesLoginPassword === true && payload.password_source === 'login' && payload.password_version === projetCredentialVersion(record.passwordHash);
  }
  // Legacy shared sessions stay valid for unaffected users. A personal reset
  // immediately requires a new personal credential, including for old tokens.
  if (payload.password_version == null) return !record.personal;
  return payload.password_version === projetCredentialVersion(record.passwordHash);
}
