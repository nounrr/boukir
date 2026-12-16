import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import express from 'express';
import sharp from 'sharp';
import { createGestionFacturesSchema } from '../db/ensureGestionFacturesSchema.js';
import { createGestionFacturesRouter } from './gestionFactures.js';
import { stockSnapshotEligibilitySql } from '../utils/stockSnapshotEligibility.js';
import { transitionDocument } from '../utils/gestionFacturesService.js';

test('multi-company invoice lifecycle: real SQL transactions, partial credits, stock, idempotence and isolation', { skip: process.env.RUN_GF_DB_TESTS !== '1', timeout: 180000 }, async () => {
  // This opt-in suite is hard-pinned to loopback and a disposable database. No production connections.
  const config = { host: '127.0.0.1', port: 3307, user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', allowPublicKeyRetrieval: true, dateStrings: true };
  const admin = await mysql.createConnection(config);
  const fixture = `boukir_gf_test_${Date.now()}`;
  assert.match(fixture, /^boukir_gf_test_\d+$/);
  let db, server, created = false;
  try {
    await admin.query(`CREATE DATABASE \`${fixture}\` CHARACTER SET utf8mb4`); created = true;
    db = mysql.createPool({ ...config, database: fixture, connectionLimit: 6 });
    // Copy table definitions only. No source business records are copied or modified.
    for (const table of ['products', 'product_variants', 'product_units', 'product_snapshot', 'bons_commande', 'inventory_count_stock_baselines', 'inventory_count_stock_runs']) await db.query(`CREATE TABLE \`${table}\` LIKE boukir3.\`${table}\``);
    await db.query('CREATE TABLE employees (id INT PRIMARY KEY,role VARCHAR(30),acces_factures TINYINT,deleted_at DATETIME NULL)');
    await db.query("INSERT INTO employees VALUES (1,'PDG',1,NULL),(2,'Employé',0,NULL)");
    await createGestionFacturesSchema(db); await createGestionFacturesSchema(db);
    await db.query("INSERT INTO products (id,designation,quantite,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros,has_variants,is_obligatoire_variant) VALUES (6,'Produit stock',100,5,10,9,5,6,0,0),(7,'Produit variantes',0,5,10,9,5,6,1,1),(8,'Service',0,5,10,9,5,6,0,0)");
    await db.query('UPDATE products SET est_service=1 WHERE id=8');
    await db.query("INSERT INTO product_variants (id,product_id,variant_name,reference,stock_quantity,prix_achat,prix_vente) VALUES (70,7,'Rouge','V-R',40,5,10)");
    await db.query("INSERT INTO product_units (id,product_id,unit_name,conversion_factor,is_default) VALUES (60,6,'Paquet',10,0)");
    let userId = 1;
    const app = express(); app.use(express.json({ limit: '2mb' }));
    app.use((req, _res, next) => { req.user = { id: userId, role: 'PDG', _currentUserValidated: true }; next(); });
    app.use('/api/gestion-factures', createGestionFacturesRouter(db, async () => {}));
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/gestion-factures`;
    const call = async (path, method = 'GET', body, expected = 200) => {
      const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const data = await response.json(); assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(data)}`); return data;
    };
    const identity = { raison_sociale: 'Société test', adresse: 'Rue test', ville: 'Tanger', ice: '123456789012345', if_fiscal: '1234', taxe_professionnelle: '567', rc: '89', rc_ville: 'Tanger' };
    const image = await sharp({ create: { width: 20, height: 20, channels: 4, background: '#123456' } }).png().toBuffer();
    const logo = 'data:image/png;base64,' + image.toString('base64');
    const a = (await call('/societes', 'POST', { ...identity, logo_data_url: logo }, 201)).id;
    const b = (await call('/societes', 'POST', { ...identity, raison_sociale: 'Société B', ice: '223456789012345' }, 201)).id;
    await call('/societes', 'POST', { ...identity, ice: '923456789012345', logo_data_url: 'data:image/png;base64,' + Buffer.from('<svg>not a png</svg>').toString('base64') }, 400);
    const companies = await call('/societes'); assert.equal(companies.length, 2); assert.match(companies.find(row => row.id === a).logo_data_url, /^data:image\/png;base64,/);
    const path = `/societes/${a}`, pathB = `/societes/${b}`;
    const client = (await call(path + '/contacts', 'POST', { type: 'client', nom: 'Client A', adresse: 'Rue client' }, 201)).id;
    const supplier = (await call(path + '/contacts', 'POST', { type: 'fournisseur', nom: 'Fournisseur A', adresse: 'Rue fournisseur', professionnel: true, ice: '323456789012345', if_fiscal: '1234', taxe_professionnelle: '5678' }, 201)).id;
    const clientB = (await call(pathB + '/contacts', 'POST', { type: 'client', nom: 'Client B', adresse: 'Rue B' }, 201)).id;
    const line = (qty = 2, extra = {}) => ({ product_id: 6, reference_impression: 'MANUEL-ABC', designation: 'Produit stock', quantite: qty, prix_unitaire: 10, remise_pct: 0, tva_pct: 20, ...extra });
    const payload = (type = 'vente', items = [line()], extra = {}) => ({ type, contact_id: type.includes('achat') ? supplier : client, date_document: '2026-12-15', mode_paiement: 'Virement', items, ...extra });
    const create = async body => (await call(path + '/documents', 'POST', body, 201)).id;
    const detail = id => call(path + '/documents/' + id);
    const validate = id => call(path + `/documents/${id}/valider`, 'POST');
    const cancel = id => call(path + `/documents/${id}/annuler`, 'POST');
    const stock = async (id = 6, variant = null) => {
      const [[p]] = await db.query(variant ? 'SELECT stock_quantity quantity FROM product_variants WHERE id=?' : 'SELECT quantite quantity FROM products WHERE id=?', [variant || id]);
      const [[lots]] = await db.query(`SELECT SUM(ps.quantite) quantity FROM product_snapshot ps WHERE ps.product_id=? AND ps.variant_id <=> ? AND ${stockSnapshotEligibilitySql('ps')}`, [id, variant]);
      return [Number(p.quantity), lots.quantity == null ? null : Number(lots.quantity)];
    };
    await db.query('UPDATE employees SET acces_factures=1 WHERE id=2');
    userId = 2; assert.equal((await call('/access')).allowed, false); await call('/societes', 'GET', undefined, 403);
    await db.query('UPDATE employees SET acces_gestion_factures=1 WHERE id=2');
    assert.equal((await call('/access')).allowed, true); await call('/societes');
    await db.query('UPDATE employees SET acces_gestion_factures=0 WHERE id=2');
    await call('/societes', 'GET', undefined, 403); userId = 1;
    await call(path + '/documents', 'POST', payload('vente', [line()], { contact_id: clientB }), 400);
    await call(path + '/documents', 'POST', payload('achat', [line()], { contact_id: client }), 400);
    assert.equal((await call(path + '/contacts?type=client')).length, 1);
    assert.equal((await call(path + '/contacts?type=fournisseur')).length, 1);
    assert.equal((await call(path + '/produits?q=6'))[0].id, 6);

    const bl = await create(payload('livraison'));
    await validate(bl); assert.deepEqual(await stock(), [100, null]);
    const quote = await create(payload('devis')); await validate(quote); await cancel(quote); assert.deepEqual(await stock(), [100, null]);
    const invoice = await create(payload('vente', [line(3)], { source_document_id: bl }));
    assert.deepEqual(await stock(), [100, null]);
    // Concurrent repeated validation must number and move stock exactly once.
    const [v1, v2] = await Promise.all([validate(invoice), validate(invoice)]);
    assert.equal(v1.numero, 'FV-2026-000001'); assert.equal(v1.numero, v2.numero);
    assert.deepEqual(await stock(), [97, 97]);
    await call(pathB + '/documents/' + invoice, 'GET', undefined, 404);
    await call(path + `/documents/${invoice}`, 'PUT', payload(), 409);
    await call(path + '/documents', 'POST', payload('vente', [line()], { source_document_id: bl }), 409);
    const src = await detail(invoice); assert.equal(src.items[0].reference_impression, 'MANUEL-ABC');
    await call(`/societes/${a}`, 'PUT', { ...identity, raison_sociale: 'Nouveau nom' });
    await call(path + '/contacts/' + client, 'PUT', { type: 'client', nom: 'Nouveau client', adresse: 'Nouvelle rue' });
    assert.equal((await detail(invoice)).societe.raison_sociale, 'Société test'); assert.equal((await detail(invoice)).contact.nom, 'Client A');
    const creditBody = qty => payload('avoir_vente', [line(qty, { source_item_id: src.items[0].id })], { source_document_id: invoice });
    const credit = await create(creditBody(1)); await validate(credit); await validate(credit);
    assert.deepEqual(await stock(), [98, 98]);
    await call(path + '/documents', 'POST', creditBody(3), 400);
    await call(path + `/documents/${invoice}/annuler`, 'POST', undefined, 409);
    const credit2 = await create(creditBody(2)); await validate(credit2); assert.deepEqual(await stock(), [100, 100]);
    await cancel(credit); await cancel(credit); await cancel(credit2); assert.deepEqual(await stock(), [97, 97]);
    await cancel(invoice); assert.deepEqual(await stock(), [100, 100]);
    const purchase = await create(payload('achat', [line(5)])); await validate(purchase); assert.deepEqual(await stock(), [105, 105]);
    const purchaseDetail = await detail(purchase);
    const purchaseCredit = await create(payload('avoir_achat', [line(2, { source_item_id: purchaseDetail.items[0].id })], { source_document_id: purchase }));
    await validate(purchaseCredit); assert.deepEqual(await stock(), [103, 103]);
    await cancel(purchaseCredit); await cancel(purchase); assert.deepEqual(await stock(), [100, 100]);
    const unitSale = await create(payload('vente', [line(2, { unit_id: 60 })])); await validate(unitSale); assert.deepEqual(await stock(), [80, 80]);
    await db.query('UPDATE product_units SET conversion_factor=50 WHERE id=60');
    await cancel(unitSale); assert.deepEqual(await stock(), [100, 100]);
    const variantSale = await create(payload('vente', [line(4, { product_id: 7, variant_id: 70 })])); await validate(variantSale); assert.deepEqual(await stock(7, 70), [36, 36]); await cancel(variantSale); assert.deepEqual(await stock(7, 70), [40, 40]);
    const service = await create(payload('vente', [line(2, { product_id: 8 })])); await validate(service); assert.deepEqual(await stock(8), [0, null]);
    const draft = await create(payload()); await call(path + `/documents/${draft}`, 'DELETE'); assert.deepEqual(await stock(), [100, 100]);
    // A failed credit validation leaves every stock/sequence/state change rolled back.
    const baseSale = await create(payload('vente', [line(2)])); await validate(baseSale);
    const baseDetail = await detail(baseSale);
    const makeCredit = () => payload('avoir_vente', [line(2, { source_item_id: baseDetail.items[0].id })], { source_document_id: baseSale });
    const x = await create(makeCredit()), y = await create(makeCredit()); await validate(x); await call(path + `/documents/${y}/valider`, 'POST', undefined, 400);
    assert.equal((await detail(y)).statut, 'brouillon'); assert.deepEqual(await stock(), [100, 100]);
    const stats = await call(path + '/stats?from=2026-12-01&to=2026-12-31');
    assert.equal(stats.ventes_nettes_ttc, 24); // service only, net of full credit on baseSale
    assert.equal(stats.achats_nets_ttc, 0);
    assert.equal((await call(pathB + '/stats')).ventes_ttc, 0);
    const list = await call(path + '/documents?type=vente&statut=valide'); assert.ok(list.total > 0); assert.ok(list.rows.every(row => row.type === 'vente' && row.statut === 'valide'));
    await call(path + '/stats?from=2026-12-31&to=2026-12-01', 'GET', undefined, 400);
    const [[events]] = await db.query("SELECT COUNT(*) total FROM gf_stock_events WHERE document_id=? AND action='valider'", [invoice]); assert.equal(Number(events.total), 1);
    // Fail after actual lot/catalogue writes: the SQL transaction must restore stock, sequence and state.
    const failed = await create(payload('vente', [line(8)]));
    const beforeFailure = await stock();
    const [[beforeSequence]] = await db.query("SELECT dernier FROM gf_sequences WHERE societe_id=? AND type='vente' AND annee=2026", [a]);
    const failingDb = { async getConnection() {
      const conn = await db.getConnection();
      return { beginTransaction: conn.beginTransaction.bind(conn), commit: conn.commit.bind(conn), rollback: conn.rollback.bind(conn), release: conn.release.bind(conn), execute: conn.execute.bind(conn),
        query(sql, params) { if (sql.startsWith("UPDATE gf_documents SET statut='valide'")) throw new Error('Injected post-stock failure'); return conn.query(sql, params); } };
    } };
    await assert.rejects(transitionDocument(failingDb, a, failed, 'valider', 1), /Injected post-stock failure/);
    assert.deepEqual(await stock(), beforeFailure); assert.equal((await detail(failed)).statut, 'brouillon');
    const [[afterSequence]] = await db.query("SELECT dernier FROM gf_sequences WHERE societe_id=? AND type='vente' AND annee=2026", [a]); assert.equal(afterSequence.dernier, beforeSequence.dernier);
    // Credits retain the original unit conversion even if the catalogue later changes.
    const oldUnit = await create(payload('vente', [line(1, { unit_id: 60 })])); await validate(oldUnit);
    const oldDetail = await detail(oldUnit); assert.deepEqual(await stock(), [50, 50]);
    await db.query('UPDATE product_units SET conversion_factor=20 WHERE id=60');
    const oldCredit = await create(payload('avoir_vente', [line(1, { unit_id: 60, source_item_id: oldDetail.items[0].id })], { source_document_id: oldUnit }));
    await validate(oldCredit); assert.deepEqual(await stock(), [100, 100]);
    // A newer physical count absorbs the sale; cancelling that sale leaves the counted stock intact.
    const counted = await create(payload('vente', [line(5)])); await validate(counted);
    const [lot] = await db.query('INSERT INTO product_snapshot (product_id,quantite,prix_achat,prix_vente,en_validation) VALUES (6,200,5,10,1)');
    await db.query('UPDATE products SET quantite=200 WHERE id=6');
    const [run] = await db.query("INSERT INTO inventory_count_stock_runs (session_id,applied_at) SELECT 1,DATE_FORMAT(validated_at,'%Y-%m-%d %H:%i:%s') FROM gf_documents WHERE id=?", [counted]);
    await db.query('INSERT INTO inventory_count_stock_baselines (snapshot_id,run_id,product_id,variant_id,quantity,average_cost) VALUES (?,?,6,NULL,200,5)', [lot.insertId, run.insertId]);
    await cancel(counted); assert.deepEqual(await stock(), [200, 200]);
    const afterCount = await create(payload('vente', [line(2)])); await validate(afterCount); assert.deepEqual(await stock(), [198, 198]);
    await cancel(afterCount); assert.deepEqual(await stock(), [200, 200]);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (db) await db.end();
    if (created) { assert.match(fixture, /^boukir_gf_test_\d+$/); await admin.query(`DROP DATABASE \`${fixture}\``); }
    await admin.end();
  }
});
