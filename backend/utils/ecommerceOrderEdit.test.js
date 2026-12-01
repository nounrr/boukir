import test from 'node:test';
import assert from 'node:assert/strict';
import { validateOrderTransition, ORDER_STATUS_TRANSITIONS } from './ecommerceOrderWorkflow.js';
import { parseEcommerceOrderEdit, ecommerceOrderEditVersion } from './ecommerceOrderEdit.js';

test('fulfilment requires confirmation, preparation, shipping and delivery in order', () => {
  for (const [from, to] of [['pending', 'confirmed'], ['confirmed', 'processing'], ['processing', 'shipped'], ['shipped', 'delivered'], ['delivered', 'refunded']]) validateOrderTransition(from, to);
  for (const [from, to] of [['pending', 'delivered'], ['confirmed', 'shipped'], ['processing', 'delivered'], ['shipped', 'pending'], ['delivered', 'confirmed'], ['cancelled', 'pending'], ['refunded', 'confirmed']])
    assert.throws(() => validateOrderTransition(from, to), error => error.status === 409);
  for (const state of Object.keys(ORDER_STATUS_TRANSITIONS)) validateOrderTransition(state, state);
  assert.throws(() => validateOrderTransition('pending', 'unknown'), error => error.status === 400);
});

const payload = () => ({ customer_name: 'Client test', customer_phone: '0611111111', customer_email: '',
  shipping_address: { line1: 'Adresse', city: 'Ville', country: 'MA' }, delivery_method: 'delivery', shipping_cost: 5,
  expected_updated_at: '2026-11-21T09:00:00Z', expected_edit_version: 'a'.repeat(64),
  items: [{ order_item_id: 1, product_id: 1, variant_id: null, unit_id: null, quantity: 2, unit_price: 20, is_indisponible: false }] });

test('edit validation rejects malformed identities, quantities, prices and duplicate line IDs', () => {
  assert.equal(parseEcommerceOrderEdit(payload()).items[0].quantity, 2);
  for (const changes of [{ quantity: true }, { quantity: 0 }, { unit_price: -1 }, { product_id: 1.5 }, { is_indisponible: 'false' }]) {
    const body = payload(); Object.assign(body.items[0], changes);
    assert.throws(() => parseEcommerceOrderEdit(body), error => error.status === 400);
  }
  const duplicate = payload(); duplicate.items.push({ ...duplicate.items[0] });
  assert.throws(() => parseEcommerceOrderEdit(duplicate), /plusieurs/);
  const order = { status: 'pending', subtotal: '40.00' }, items = [{ id: 1, quantity: '2.000', unit_price: '20.00' }];
  const version = ecommerceOrderEditVersion(order, items);
  assert.equal(version, ecommerceOrderEditVersion({ ...order, subtotal: 40 }, [{ ...items[0], quantity: 2 }]));
  assert.notEqual(version, ecommerceOrderEditVersion(order, [{ ...items[0], quantity: 3 }]));
});

test('real SQL edits preserve stock and order identity, roll back failures and respect payment locks', { skip: process.env.RUN_ECOMMERCE_EDIT_DB_TESTS !== '1' }, async () => {
  const { default: mysql } = await import('mysql2/promise');
  const { readFile } = await import('node:fs/promises');
  const { gunzipSync } = await import('node:zlib');
  const { default: pool } = await import('../db/pool.js');
  const database = 'boukir_ecommerce_edit_test_' + Date.now(); assert.match(database, /^boukir_ecommerce_edit_test_\d+$/);
  const c = await mysql.createConnection({ host: '127.0.0.1', port: 3307, user: 'root', password: process.env.TEST_DB_PASSWORD, database: 'boukir', multipleStatements: true });
  const saved = { query: pool.query, execute: pool.execute, getConnection: pool.getConnection };
  let server;
  try {
    await c.query('CREATE DATABASE `' + database + '`'); await c.query('USE `' + database + '`');
    await c.query(gunzipSync(await readFile(process.env.ECOMMERCE_EDIT_SCHEMA)).toString());
    async function fixture(table, overrides) {
      const [columns] = await c.query('SHOW COLUMNS FROM ' + table); const values = { ...overrides };
      for (const col of columns) {
        if (col.Null === 'YES' || col.Default != null || col.Extra.includes('auto_increment') || col.Extra.includes('GENERATED') || col.Field in values) continue;
        values[col.Field] = col.Type.startsWith('enum') ? col.Type.match(/'([^']*)'/)[1] : /date|time/.test(col.Type) ? '2026-11-21' : /int|decimal|float|double/.test(col.Type) ? 0 : 'fixture';
      }
      await c.query('INSERT INTO ' + table + ' SET ?', values);
    }
    await c.query('SET FOREIGN_KEY_CHECKS=0');
    await fixture('employees', { id: 1, cin: 'TEST', nom_complet: 'Test', role: 'PDG', password: 'fixture' });
    await fixture('products', { id: 1, designation: 'Produit A', base_unit: 'u', quantite: 98, prix_vente: 20 });
    await fixture('products', { id: 2, designation: 'Produit B', base_unit: 'u', quantite: 50, prix_vente: 30 });
    await fixture('products', { id: 3, designation: 'Produit V', base_unit: 'u', quantite: 0, prix_vente: 15, has_variants: 1, is_obligatoire_variant: 1 });
    await fixture('product_variants', { id: 11, product_id: 3, variant_name: 'Bleu', stock_quantity: 40, prix_vente: 15 });
    await fixture('product_units', { id: 1, product_id: 1, unit_name: 'Paquet 10', conversion_factor: 10 });
    await fixture('product_units', { id: 2, product_id: 3, unit_name: 'Paire', conversion_factor: 2 });
    await fixture('product_snapshot', { id: 1, product_id: 1, variant_id: null, quantite: 98, en_validation: 1, prix_vente: 20 });
    await fixture('product_snapshot', { id: 2, product_id: 2, variant_id: null, quantite: 50, en_validation: 1, prix_vente: 30 });
    await fixture('product_snapshot', { id: 3, product_id: 3, variant_id: 11, quantite: 40, en_validation: 1, prix_vente: 15 });
    await fixture('ecommerce_orders', { id: 1, user_id: null, order_number: 'TEST-EDIT', status: 'pending', payment_status: 'pending', payment_method: 'cash_on_delivery', customer_name: 'Client test', customer_phone: '0611111111', customer_email: '', shipping_address_line1: 'Adresse', shipping_city: 'Ville', shipping_country: 'MA', subtotal: 40, total_amount: 45, shipping_cost: 5, delivery_method: 'delivery' });
    await fixture('ecommerce_order_items', { id: 1, order_id: 1, product_id: 1, variant_id: null, unit_id: null, product_name: 'Produit A', quantity: 2, unit_price: 20, subtotal: 40, is_indisponible: 0 });
    await c.query('SET FOREIGN_KEY_CHECKS=1');
    pool.query = c.query.bind(c); pool.execute = c.execute.bind(c);
    pool.getConnection = async () => ({ query: c.query.bind(c), execute: c.execute.bind(c), beginTransaction: c.beginTransaction.bind(c), commit: c.commit.bind(c), rollback: c.rollback.bind(c), release() {} });
    const { default: router, ensureEcommerceSnapshotAllocationsTable } = await import('../routes/ecommerce/orders.js');
    await ensureEcommerceSnapshotAllocationsTable(c);
    await c.query('INSERT INTO ecommerce_order_item_snapshot_allocations (order_id, order_item_id, product_id, snapshot_id, quantity) VALUES (1,1,1,1,2)');
    const { default: express } = await import('express'); const app = express(); app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: 1, role: req.headers['x-role'] || 'PDG' }; next(); }); app.use('/orders', router);
    const { default: bonsRouter } = await import('../routes/bons.js'); app.use('/bons', bonsRouter);
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ message: err.message }));
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/orders/1`;
    const load = async () => { const response = await fetch(base); const data = await response.json(); assert.equal(response.status, 200, JSON.stringify(data)); return data.order; };
    const draft = async () => { const order = await load(); return { ...payload(), expected_updated_at: order.updated_at, expected_edit_version: order.edit_version, shipping_address: order.shipping_address, items: order.items.map(item => ({ ...item, order_item_id: item.id, is_indisponible: Boolean(Number(item.is_indisponible)) })) }; };
    const send = async (body, expected = 200, role = 'PDG') => { const response = await fetch(base, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-role': role }, body: JSON.stringify(body) }); const data = await response.json(); assert.equal(response.status, expected, JSON.stringify(data)); return data; };
    const stock = async id => Number((await c.query('SELECT quantite FROM product_snapshot WHERE id=?', [id]))[0][0].quantite);
    const forced = await fetch(`http://127.0.0.1:${server.address().port}/bons/Ecommerce/1/livre`, {method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({livre:true})}); assert.equal(forced.status,409);
    let body = await draft(); body.items[0].quantity = 3; body.items[0].unit_price = 25;
    await send(body); assert.equal(await stock(1), 97); assert.equal(Number((await load()).total_amount), 80);
    await send(body, 409); assert.equal(await stock(1), 97, 'stale edits cannot overwrite a successful edit, even within one second');
    body = await draft(); body.items[0].quantity = 1000; await send(body, 409); assert.equal(await stock(1), 97); assert.equal(Number((await load()).total_amount), 80);
    body = await draft(); body.items[0].unit_id = 2; await send(body, 400); assert.equal(await stock(1), 97);
    body = await draft(); body.items = [{ product_id: 1, unit_id: 1, quantity: 2, unit_price: 180, is_indisponible: false }]; await send(body); assert.equal(await stock(1), 80, 'pack conversion consumes base units');
    body = await draft(); body.items.push({ product_id: 2, quantity: 3, unit_price: 30, is_indisponible: false }); await send(body); assert.equal(await stock(1), 80); assert.equal(await stock(2), 47);
    body = await draft(); body.items = [body.items[1], { product_id: 3, variant_id: 11, unit_id: 2, quantity: 2, unit_price: 25, is_indisponible: false }]; await send(body); assert.equal(await stock(1), 100); assert.equal(await stock(2), 47); assert.equal(await stock(3), 36);
    body = await draft(); body.items[0].is_indisponible = true; body.items[0].quantity = 1000; await send(body); assert.equal(await stock(2), 50);
    body = await draft(); assert.equal(body.items[0].is_indisponible, true); body.shipping_address.line1 = 'Adresse en attente'; await send(body); assert.equal(await stock(2), 50, 'address edits must preserve backorders');
    body = await draft(); body.items[0].is_indisponible = false; body.items[0].quantity = 3; await send(body); assert.equal(await stock(2), 47);
    await fixture('contacts', { id: 9, type: 'Client', nom_complet: 'Client plafond', is_solde: 1, plafond: 500 });
    await c.query("UPDATE ecommerce_orders SET user_id=9, payment_method='solde', solde_amount=total_amount, is_solde=1 WHERE id=1");
    body = await draft(); body.items[0].quantity = 17; await send(body, 409); assert.equal(await stock(2), 47);
    body = await draft(); body.items[0].quantity = 10; await send(body); assert.equal(await stock(2), 40, 'credit limit adds only the edit delta');
    body = await draft(); body.items[0].quantity = 3; await send(body); assert.equal(await stock(2), 47);
    await c.query("UPDATE ecommerce_orders SET user_id=NULL, payment_method='cash_on_delivery', solde_amount=0, is_solde=0 WHERE id=1");
    body = await draft(); await send(body, 403, 'ChefChauffeur');
    await c.query("UPDATE ecommerce_orders SET payment_method='card' WHERE id=1");
    body = await draft(); body.items[0].quantity = 4; await send(body, 409);
    body = await draft(); body.shipping_cost = 6; await send(body, 409);
    await c.query("UPDATE ecommerce_orders SET payment_method='cash_on_delivery',payment_status='paid' WHERE id=1");
    body = await draft(); body.shipping_address.line1 = 'Nouvelle adresse'; await send(body); assert.equal(await stock(2), 47);
    body = await draft(); body.items[0].quantity = 4; await send(body, 409); assert.equal(await stock(2), 47);
    const status = async (state, expected = 200) => { const response = await fetch(base + '/status', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: state }) }); assert.equal(response.status, expected, await response.text()); };
    await status('delivered', 409); assert.equal((await load()).status, 'pending');
    for (const state of ['confirmed', 'processing', 'shipped']) await status(state);
    const { completeEcommerceDelivery } = await import('./ecommerceOrderDelivery.js');
    await c.query("UPDATE ecommerce_orders SET payment_status='pending' WHERE id=1");
    await c.beginTransaction(); await completeEcommerceDelivery(c, 1, 1); await c.commit();
    assert.equal((await load()).payment_status, 'paid');
    assert.equal((await load()).status, 'delivered');
    body = await draft(); await send(body, 409);
    const [[count]] = await c.query('SELECT COUNT(*) count FROM ecommerce_orders'); assert.equal(Number(count.count), 1);
    console.log('ECOMMERCE_EDIT_SQL_OK: quantity delta, add/remove products, variants, units, rollback, payment locks, stale writes and full lifecycle');
  } finally {
    if (server) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    Object.assign(pool, saved); await c.rollback(); await c.query('USE boukir');
    await c.query('DROP DATABASE IF EXISTS `' + database + '`'); await c.end(); await pool.end();
  }
});
