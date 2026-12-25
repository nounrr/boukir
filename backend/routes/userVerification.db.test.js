import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import pool from '../db/pool.js';

// Vraies routes sur une copie jetable du schéma local : aucune donnée client n'est lue ni modifiée, aucun code envoyé.
test('inscription : téléphone obligatoire et confirmé par code, e-mail facultatif',
  { skip: process.env.RUN_DB_TESTS !== '1', timeout: 120000 }, async () => {
  const connection = await pool.getConnection();
  const [[{ sourceDb }]] = await connection.query('SELECT DATABASE() sourceDb');
  assert.match(sourceDb, /^[a-zA-Z0-9_]+$/);
  assert.doesNotMatch(sourceDb, /prod/i, 'never run against a production database');
  const fixture = 'boukir_signup_test_' + Date.now();
  const saved = { query: pool.query, execute: pool.execute, getConnection: pool.getConnection, log: console.log, env: { ...process.env } };
  const codes = [];
  let server;
  try {
    for (const key of Object.keys(process.env)) if (/^(WHATSAPP|TWILIO|EMAIL)_/.test(key)) delete process.env[key];
    process.env.OTP_DEV_LOG = '1';
    process.env.NODE_ENV = 'test';
    console.log = (...args) => { const line = args.join(' '); if (line.startsWith('[otp:dev]')) codes.push(line); else saved.log(...args); };

    await connection.query('CREATE DATABASE `' + fixture + '`');
    for (const t of ['contacts', 'maalem_profiles', 'maalem_categories']) await connection.query(`CREATE TABLE \`${fixture}\`.\`${t}\` LIKE \`${sourceDb}\`.\`${t}\``);
    await connection.query('USE `' + fixture + '`');
    pool.query = connection.query.bind(connection); pool.execute = connection.execute.bind(connection);
    pool.getConnection = async () => ({ query: pool.query, execute: pool.execute, beginTransaction: connection.beginTransaction.bind(connection), commit: connection.commit.bind(connection), rollback: connection.rollback.bind(connection), release() {} });

    const { getJwtSecret } = await import('../middleware/auth.js');
    const { phoneRequiredAnswer } = await import('../utils/customerAccount.js');
    const app = express(); app.use(express.json());
    app.use('/auth', (await import('./users.js')).default);
    app.use('/auth', (await import('./userVerification.js')).default);
    app.use((error, _req, res, _next) => { console.error(error); res.status(500).json({ message: error.message }); });
    server = app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
    const call = async (path, body, headers = {}) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
    const lastCode = () => codes.at(-1).match(/\b\d{6}\b/)[0];
    const count = async () => Number((await connection.query('SELECT COUNT(*) n FROM contacts'))[0][0].n);
    const form = { prenom: 'Sara', nom: 'Alami', password: 'Motdepasse1', confirm_password: 'Motdepasse1', type_compte: 'Client' };

    // Sans téléphone, ou avec un numéro invalide : refusé, même si l'ancienne application demande un code par e-mail.
    for (const body of [form, { ...form, method: 'email', email: 'sara@test.ma' }, { ...form, telephone: '12345' }]) {
      const refused = await call('register/start', body);
      assert.equal(refused.status, 400); assert.equal(refused.body.field, 'telephone');
    }
    // L'ancienne inscription directe ne crée plus de compte.
    assert.equal((await call('register', { ...form, email: 'sara@test.ma', telephone: '0612345678' })).body.error_type, 'PHONE_CODE_REQUIRED');
    assert.equal(codes.length, 0);

    // Sans e-mail : le code part au téléphone, et le compte n'existe qu'une fois le bon code saisi.
    const sent = await call('register/start', { ...form, telephone: '+212 6 12 34 56 78' });
    assert.equal(sent.status, 200); assert.equal(sent.body.channel, 'phone');
    assert.equal(await count(), 0);
    const code = lastCode();
    const wrong = await call('register/confirm', { request_id: sent.body.request_id, code: code === '111111' ? '222222' : '111111' });
    assert.equal(wrong.status, 400); assert.equal(await count(), 0);
    const done = await call('register/confirm', { request_id: sent.body.request_id, code });
    assert.equal(done.status, 201);
    assert.deepEqual([done.body.user.telephone, done.body.user.email, done.body.user.phone_verified], ['0612345678', null, true]);
    assert.ok(done.body.token);
    assert.equal((await call('register/confirm', { request_id: sent.body.request_id, code })).status, 400);

    // Il se connecte avec son numéro ; le numéro ne peut plus servir à un autre compte.
    assert.equal((await call('login', { email: '06 12 34 56 78', password: form.password })).status, 200);
    assert.equal((await call('register/start', { ...form, telephone: '0612345678' })).status, 409);

    // Un e-mail donné est gardé, mais c'est toujours le téléphone qui est confirmé.
    const both = await call('register/start', { ...form, method: 'email', email: 'Omar@test.ma', telephone: '0622222222' });
    assert.equal(both.body.channel, 'phone');
    const omar = (await call('register/confirm', { request_id: both.body.request_id, code: lastCode() })).body.user;
    assert.deepEqual([omar.email, omar.email_verified, omar.phone_verified], ['omar@test.ma', false, true]);

    // Google : pas de compte sans numéro confirmé.
    const google = { provider: 'google', provider_id: 'g-1', email: 'lina@test.ma', prenom: 'Lina', nom: 'Tazi', avatar_url: null, locale: 'fr', type_compte: 'Artisan', wants_maalem: false, maalem_category_id: null };
    const { signup_token } = phoneRequiredAnswer(google);
    assert.throws(() => jwt.verify(signup_token, getJwtSecret()), 'ce jeton ne connecte personne');
    assert.equal((await call('register/provider/start', { signup_token })).body.field, 'telephone');
    assert.equal((await call('register/provider/start', { signup_token: 'faux', telephone: '0633333333' })).body.error_type, 'SIGNUP_EXPIRED');
    assert.equal((await call('register/provider/start', { signup_token, telephone: '0612345678' })).status, 409);
    const phone = await call('register/provider/start', { signup_token, telephone: '0633333333' });
    assert.equal(phone.status, 200); assert.equal(await count(), 2);
    const lina = await call('register/confirm', { request_id: phone.body.request_id, code: lastCode() });
    assert.equal(lina.status, 201);
    const [[row]] = await connection.query("SELECT * FROM contacts WHERE email = 'lina@test.ma'");
    assert.deepEqual([row.auth_provider, row.google_id, row.telephone, row.password, Number(row.phone_verified), Number(row.email_verified), Number(row.demande_artisan), row.type_compte_demande, row.source],
      ['google', 'g-1', '0633333333', null, 1, 1, 1, 'Artisan', 'ecommerce']);

    // La limite de codes par heure compte par visiteur, même derrière le proxy du serveur.
    await call('register/start', { ...form, telephone: '0644444444' }, { 'x-forwarded-for': '9.9.9.9, 41.1.1.1' });
    const [[asked]] = await connection.query("SELECT ip FROM contact_verification_codes WHERE target = '0644444444'");
    assert.equal(asked.ip, '41.1.1.1');
  } finally {
    console.log = saved.log;
    process.env = saved.env;
    server?.closeAllConnections?.(); if (server) await new Promise((resolve) => server.close(resolve));
    pool.query = saved.query; pool.execute = saved.execute; pool.getConnection = saved.getConnection;
    await connection.query('DROP DATABASE IF EXISTS `' + fixture + '`');
    connection.destroy();
    await pool.end();
  }
});
