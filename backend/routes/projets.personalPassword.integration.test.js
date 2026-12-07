import test from 'node:test';
import assert from 'node:assert/strict';

test('Nour can set and change a personal project code while the other account keeps its shared code', { skip: process.env.RUN_PROJET_PASSWORD_DB_TESTS !== '1' }, async () => {
 const dotenv = await import('dotenv');
 dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });
 dotenv.config({ path: new URL('../../.env', import.meta.url), quiet: true });
 assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'));
 const { default: mysql } = await import('mysql2/promise');
 const { default: bcrypt } = await import('bcryptjs');
 const { default: jwt } = await import('jsonwebtoken');
 const { default: express } = await import('express');
 const db = await mysql.createConnection({ host: '127.0.0.1', port: Number(process.env.DB_PORT || 3307), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD ?? 'root', database: process.env.DB_NAME || 'boukir3' });
 const { default: pool } = await import('../db/pool.js');
 const originalQuery = pool.query;
 let server;
 try {
  process.env.JWT_SECRET = 'projet-personal-code-test-secret-at-least-32-chars';
  await db.query('CREATE TEMPORARY TABLE employees (id INT PRIMARY KEY, role VARCHAR(20), acces_projets INT, deleted_at DATETIME NULL, password VARCHAR(255))');
  const loginHash = await bcrypt.hash('different-login-password', 4);
  await db.query("INSERT INTO employees VALUES (1,'PDG',1,NULL,?),(9,'PDG',1,NULL,?)", [loginHash, loginHash]);
  await db.query('CREATE TEMPORARY TABLE projets_settings (id INT PRIMARY KEY, password_hash VARCHAR(255), updated_by INT)');
  const sharedHash = await bcrypt.hash('test-shared-code', 4);
  await db.query('INSERT INTO projets_settings VALUES (1,?,1)', [sharedHash]);
  const { PROJET_USER_PASSWORDS_SQL } = await import('../utils/projetPasswords.js');
  await db.query(PROJET_USER_PASSWORDS_SQL.replace('CREATE TABLE IF NOT EXISTS', 'CREATE TEMPORARY TABLE'));
  await db.query('INSERT INTO projets_user_passwords (employee_id,password_hash) VALUES (9,NULL)');
  pool.query = db.query.bind(db);
  const { default: router } = await import('./projets.js');
  const app = express();app.use(express.json());app.use('/projets',router);
  app.use((err,req,res,next) => res.status(err.status||500).json({ message: err.message }));
  server = await new Promise(resolve => { const s=app.listen(0,'127.0.0.1',()=>resolve(s)); });
  const request = async (id, path, body, unlock) => {
   const token = jwt.sign({id,cin:id===9?'nour':'other',role:'PDG'},process.env.JWT_SECRET,{expiresIn:'5m'});
   const res = await fetch(`http://127.0.0.1:${server.address().port}/projets${path}`, { method: body ? 'POST':'GET', headers: {Authorization:`Bearer ${token}`,'Content-Type':'application/json',...(unlock?{'x-projets-token':unlock}:{})}, ...(body?{body:JSON.stringify(body)}:{}) });
   return {status:res.status,data:await res.json()};
  };
  assert.deepEqual((await request(9,'/access')).data,{allowed:true,configured:false,canManagePassword:true,passwordMode:'separate'});
  assert.equal((await request(1,'/access')).data.configured,true);
  const legacy = jwt.sign({sub:'9',scope:'projets'},process.env.JWT_SECRET,{audience:'projets',expiresIn:'5m'});
  assert.equal((await request(9,'/',undefined,legacy)).status,423);
  const setup = await request(9,'/access/setup',{password:'test-nour-personal'});
  assert.equal(setup.status,200,JSON.stringify(setup.data));assert.ok(setup.data.token);
  assert.equal((await request(9,'/access/setup',{password:'overwrite-personal'})).status,409);
  assert.equal((await request(1,'/access/setup',{password:'overwrite-shared'})).status,409);
  assert.equal((await request(9,'/access/unlock',{password:'test-shared-code'})).status,401);
  assert.equal((await request(9,'/access/unlock',{password:'test-nour-personal'})).status,200);
  assert.equal((await request(9,'/access/change-password',{current_password:'test-nour-personal',new_password:'test-nour-new-code'},setup.data.token)).status,200);
  assert.equal((await request(9,'/',undefined,setup.data.token)).status,423);
  assert.equal((await request(9,'/access/unlock',{password:'test-nour-new-code'})).status,200);
  assert.equal((await request(1,'/access/unlock',{password:'test-shared-code'})).status,200);
  const [[shared]] = await db.query('SELECT password_hash FROM projets_settings WHERE id=1');
  assert.equal(shared.password_hash,sharedHash);
  const [[personal]] = await db.query('SELECT password_hash FROM projets_user_passwords WHERE employee_id=9');
  assert.equal(await bcrypt.compare('test-nour-new-code',personal.password_hash),true);
 } finally {
  if (server) {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  pool.query = originalQuery;await db.end();await pool.end();
 }
});
