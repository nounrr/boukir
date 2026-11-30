export const PAGE_PASSWORD_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS employee_page_passwords (
    employee_id INT NOT NULL PRIMARY KEY,
    password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    updated_by INT NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS employee_page_password_attempts (
    employee_id INT NOT NULL PRIMARY KEY,
    attempt_count INT NOT NULL DEFAULT 0,
    reset_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

export function validatePagePassword(value, confirmation) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 72 || Buffer.byteLength(value, 'utf8') > 72 || !value.trim()) {
    return 'Choisissez un mot de passe d’accès d’au moins 8 caractères, sans dépasser la longueur maximale.';
  }
  if (confirmation !== value) return 'La confirmation du mot de passe est différente.';
  return null;
}
