import test from 'node:test';
import assert from 'node:assert/strict';
import { loadProjetPassword, setupProjetPassword, changeProjetPassword, projetCredentialVersion, isCurrentProjetCredential, PROJET_USER_PASSWORDS_SQL } from './projetPasswords.js';

test('personal reset invalidates legacy tokens without locking other users', () => {
 const global = { personal: false, passwordHash: 'shared-hash' };
 const pending = { personal: true, passwordHash: null };
 const personal = { personal: true, passwordHash: 'personal-hash' };
 assert.equal(isCurrentProjetCredential({}, global), true);
 assert.equal(isCurrentProjetCredential({}, pending), false);
 assert.equal(isCurrentProjetCredential({}, personal), false);
 assert.equal(isCurrentProjetCredential({ password_version: projetCredentialVersion('shared-hash') }, global), true);
 assert.equal(isCurrentProjetCredential({ password_version: projetCredentialVersion('shared-hash') }, personal), false);
 assert.equal(isCurrentProjetCredential({ password_version: projetCredentialVersion('personal-hash') }, personal), true);
 assert.equal(isCurrentProjetCredential({ password_version: projetCredentialVersion('old-personal-hash') }, personal), false);
});

test('personal setup and password changes never alter the shared credential', { skip: process.env.RUN_PROJET_PASSWORD_DB_TESTS !== '1' }, async () => {
 const dotenv = await import('dotenv');
 dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });
 dotenv.config({ path: new URL('../../.env', import.meta.url), quiet: true });
 assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'));
 const { default: mysql } = await import('mysql2/promise');
 const db = await mysql.createConnection({ host: '127.0.0.1', port: Number(process.env.DB_PORT || 3307), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD ?? 'root', database: process.env.DB_NAME || 'boukir3' });
 try {
  // Temporary tables shadow real records; no business rows are touched.
  await db.query('CREATE TEMPORARY TABLE employees (id INT PRIMARY KEY, role VARCHAR(30), password VARCHAR(255), deleted_at DATETIME NULL)');
  await db.query("INSERT INTO employees VALUES (1,'PDG','login-one',NULL),(9,'PDG','login-nine',NULL)");
  await db.query('CREATE TEMPORARY TABLE projets_settings (id INT PRIMARY KEY, password_hash VARCHAR(255), updated_by INT)');
  await db.query(PROJET_USER_PASSWORDS_SQL.replace('CREATE TABLE IF NOT EXISTS', 'CREATE TEMPORARY TABLE'));
  await db.query("INSERT INTO projets_settings VALUES (1, 'original-shared', 1)");
  const staleShared = await loadProjetPassword(db, 9);
  assert.deepEqual(staleShared, { passwordHash: 'original-shared', personal: false });
  await db.query('INSERT INTO projets_user_passwords (employee_id,password_hash) VALUES (9,NULL)');
  const pending = await loadProjetPassword(db, 9);
  assert.deepEqual(pending, { passwordHash: null, personal: true });
  assert.deepEqual(await loadProjetPassword(db, 1), staleShared);
  assert.equal(await changeProjetPassword(db, staleShared, 9, 'must-not-change-shared'), false);
  assert.equal(await setupProjetPassword(db, staleShared, 9, 'must-not-setup-shared'), false);
  assert.equal(await setupProjetPassword(db, pending, 9, 'nour-personal'), true);
  assert.equal(await setupProjetPassword(db, pending, 9, 'second-setup'), false);
  const personal = await loadProjetPassword(db, 9);
  assert.deepEqual(personal, { passwordHash: 'nour-personal', personal: true });
  assert.equal(await changeProjetPassword(db, personal, 9, 'nour-new'), true);
  assert.equal(await changeProjetPassword(db, personal, 9, 'stale-overwrite'), false);
  assert.deepEqual(await loadProjetPassword(db, 1), staleShared);
  assert.equal(await changeProjetPassword(db, staleShared, 1, 'new-shared'), true);
  assert.deepEqual(await loadProjetPassword(db, 9), { passwordHash: 'nour-new', personal: true });
  const [rows] = await db.query('SELECT employee_id FROM projets_user_passwords');
  assert.deepEqual(rows.map(r => r.employee_id), [9]);
 } finally { await db.end(); }
});
