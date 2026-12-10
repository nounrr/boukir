import pool from '../db/pool.js';

export const COMMERCIAL_STATUSES = Object.freeze(['À préparer', 'En cours', 'Terminé', 'Suspendu']);
export const COMMERCIAL_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS commercial_projets (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    commercial_id INT NOT NULL,
    nom VARCHAR(180) NOT NULL,
    description TEXT NULL,
    client_nom VARCHAR(180) NULL,
    adresse VARCHAR(500) NULL,
    statut VARCHAR(30) NOT NULL DEFAULT 'À préparer',
    date_debut DATE NULL, date_fin DATE NULL,
    created_by INT NULL, updated_by INT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_commercial_projets_owner (commercial_id),
    CONSTRAINT fk_commercial_projet_owner FOREIGN KEY (commercial_id) REFERENCES employees(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS commercial_projet_employees (
    projet_id INT NOT NULL, employee_id INT NOT NULL,
    PRIMARY KEY (projet_id, employee_id), KEY idx_commercial_assignment_employee (employee_id),
    CONSTRAINT fk_commercial_assignment_project FOREIGN KEY (projet_id) REFERENCES commercial_projets(id) ON DELETE CASCADE,
    CONSTRAINT fk_commercial_assignment_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

const schemaPromises = new WeakMap();
const rolePromises = new WeakMap();
export function ensureCommercialRoleSchema(db = pool) {
  if (!rolePromises.has(db)) rolePromises.set(db, (async () => {
    const [[column]] = await db.query("SHOW COLUMNS FROM employees LIKE 'role'");
    if (!column?.Type?.startsWith('enum(') || column.Type.includes("'Commercial'")) return;
    const type = column.Type.slice(0, -1) + ",'Commercial')";
    const defaultValue = column.Default == null ? (column.Null === 'NO' ? '' : 'DEFAULT NULL') : `DEFAULT '${String(column.Default).replace(/'/g, "''")}'`;
    await db.query(`ALTER TABLE employees MODIFY COLUMN role ${type} ${column.Null === 'NO' ? 'NOT NULL' : 'NULL'} ${defaultValue}`);
  })().catch(error => { rolePromises.delete(db); throw error; }));
  return rolePromises.get(db);
}

export function ensureCommercialManagementSchema(db = pool) {
  if (!schemaPromises.has(db)) schemaPromises.set(db, (async () => {
    await ensureCommercialRoleSchema(db);
    for (const sql of COMMERCIAL_SCHEMA) await db.query(sql);
  })().catch(error => { schemaPromises.delete(db); throw error; }));
  return schemaPromises.get(db);
}

const invalid = message => Object.assign(new Error(message), { status: 400 });
export function commercialProjectInput(body = {}) {
  const id = value => { const n = Number(value); if (!Number.isSafeInteger(n) || n <= 0) throw invalid('Employé ou commercial invalide.'); return n; };
  const text = (value, maximum, required = false) => {
    if (value != null && typeof value !== 'string') throw invalid('Texte invalide.');
    const result = (value || '').trim();
    if ((required && !result) || result.length > maximum) throw invalid(required ? `Nom du projet requis (${maximum} caractères maximum).` : `Texte trop long (${maximum} caractères maximum).`);
    return result || null;
  };
  const date = value => {
    if (value == null || value === '') return null;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw invalid('Date invalide.');
    return value;
  };
  const commercial_id = id(body.commercial_id);
  if (!Array.isArray(body.employee_ids) || body.employee_ids.length > 100) throw invalid('Sélectionnez au maximum 100 commerciaux affectés au projet.');
  const employee_ids = [...new Set([commercial_id, ...body.employee_ids.map(id)])];
  const statut = body.statut || 'À préparer';
  if (!COMMERCIAL_STATUSES.includes(statut)) throw invalid('Statut du projet invalide.');
  const date_debut = date(body.date_debut), date_fin = date(body.date_fin);
  if (date_debut && date_fin && date_fin < date_debut) throw invalid('La date de fin doit suivre la date de début.');
  return { commercial_id, employee_ids, nom: text(body.nom, 180, true), description: text(body.description, 10000), client_nom: text(body.client_nom, 180), adresse: text(body.adresse, 500), statut, date_debut, date_fin };
}
