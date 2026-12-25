import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../../db/pool.js';

// Vraies routes sur une copie jetable du schéma local : aucune donnée client n'est lue ni modifiée.
test('remise par défaut, prix 2 après 10 000 DH en ligne et bon créé au magasin',
  { skip: process.env.RUN_DB_TESTS !== '1', timeout: 120000 }, async () => {
  const connection = await pool.getConnection();
  const [[{ sourceDb }]] = await connection.query('SELECT DATABASE() sourceDb');
  assert.match(sourceDb, /^[a-zA-Z0-9_]+$/);
  assert.doesNotMatch(sourceDb, /prod/i, 'never run against a production database');
  const fixture = 'boukir_ecom_program_test_' + Date.now();
  const saved = { query: pool.query, execute: pool.execute, getConnection: pool.getConnection };
  let server;
  try {
    const [tables] = await connection.query("SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE'", [sourceDb]);
    await connection.query('CREATE DATABASE `' + fixture + '`');
    for (const { t } of tables) await connection.query(`CREATE TABLE \`${fixture}\`.\`${t}\` LIKE \`${sourceDb}\`.\`${t}\``);
    await connection.query('USE `' + fixture + '`');
    const [livre] = await connection.query("SHOW COLUMNS FROM ecommerce_orders LIKE 'livre'");
    if (!livre.length) await connection.query('ALTER TABLE ecommerce_orders ADD COLUMN livre TINYINT(1) NOT NULL DEFAULT 0');
    pool.query = connection.query.bind(connection); pool.execute = connection.execute.bind(connection);
    pool.getConnection = async () => ({ query: pool.query, execute: pool.execute, beginTransaction: connection.beginTransaction.bind(connection), commit: connection.commit.bind(connection), rollback: connection.rollback.bind(connection), release() {} });
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => {
      const who = req.headers['x-user'];
      if (who === 'pdg') req.user = { _currentUserValidated: true, id: 1, role: 'PDG', cin: 'P1' };
      else if (who === 'employe') req.user = { _currentUserValidated: true, id: 2, role: 'Employé', cin: 'E1', acces_bons_ecommerce: 0 };
      else if (who) req.user = { id: Number(who), type_compte: 'Client' };
      next();
    });
    const { ensureEcommerceProgramSchema } = await import('../../utils/ecommerceClientProgram.js');
    await ensureEcommerceProgramSchema();
    for (const path of ['orders', 'products', 'cart', 'wishlist', 'search', 'clientOffer']) app.use('/' + path, (await import(`./${path}.js`)).default);
    app.use('/clients', (await import('../ecommerceClients.js')).default);
    app.use((error, _req, res, _next) => { console.error(error); res.status(500).json({ message: error.message }); });
    server = app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
    const call = async (method, path, who, body) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/${path}`, { method, headers: { 'Content-Type': 'application/json', ...(who ? { 'x-user': String(who) } : {}) }, body: body && JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    };
    const ok = async (...args) => { const result = await call(...args); assert.ok(result.status < 300, `${args[0]} ${args[1]}: ${JSON.stringify(result.data)}`); return result.data; };

    await connection.query("INSERT INTO employees (id,cin,nom_complet,role,password) VALUES (1,'P1','Patron','PDG','x'),(2,'E1','Vendeur','Employé','x')");
    // Le client 1 porte le même numéro que le patron ; le client 9 vient du magasin.
    await connection.query(`INSERT INTO contacts (id,nom_complet,type,type_compte,source,auth_provider,telephone,email,solde) VALUES
      (1,'Sara Alami','Client','Client','ecommerce','local','06 12 34 56 78','sara@test.ma',0),
      (2,'Omar Tazi','Client','Client','ecommerce','google','0700000002','omar@test.ma',0),
      (9,'Client Magasin','Client','Client','backoffice','none','0612345679',NULL,0)`);
    await connection.query(`INSERT INTO products (id,designation,quantite,prix_achat,cout_revient,prix_vente,prix_vente_2,ecom_published,has_variants,is_obligatoire_variant,pourcentage_promo,base_unit) VALUES
      (1,'Perceuse',1000,50,50,100,80,1,0,0,0,'u'), (2,'Peinture',1000,50,50,100,90,1,0,0,20,'u'),
      (3,'Disque',1000,50,50,100,80,1,1,1,0,'u'), (4,'Colle',1000,50,50,100,0,1,0,0,0,'u')`);
    await connection.query("INSERT INTO product_variants (id,product_id,variant_name,variant_type,prix_vente,prix_vente_2,stock_quantity) VALUES (31,3,'Format A','Taille',60,55,500),(32,3,'Format B','Taille',300,0,500)");
    await connection.query('INSERT INTO product_units (id,product_id,unit_name,conversion_factor,prix_vente,prix_vente_2,facteur_isNormal,is_default) VALUES (1,1,\'Carton\',10,NULL,NULL,1,0),(2,1,\'Pièce\',0.5,70,65,0,0)');
    await connection.query(`INSERT INTO product_snapshot (product_id,variant_id,prix_vente,prix_vente_2,quantite,en_validation,created_at) VALUES
      (1,NULL,100,80,1000,1,NOW()),(2,NULL,100,90,1000,1,NOW()),(3,31,60,55,500,1,NOW()),(3,32,300,0,500,1,NOW()),(4,NULL,100,0,1000,1,NOW())`);
    await connection.query("INSERT INTO ecommerce_pickup_locations (id,name,address_line1,city,country,is_active) VALUES (1,'Boutique','Rue 1','Casablanca','Morocco',1)");

    const checkout = async (who, items) => (await ok('POST', 'orders', who, { customer_name: 'Sara Alami', customer_phone: '0612345678', delivery_method: 'pickup', pickup_location_id: 1, payment_method: 'pay_in_store', use_cart: false, items })).order;
    const setStatus = (id, body) => ok('PUT', `orders/${id}/status`, 'pdg', body);
    const deliver = async (id) => { for (const status of ['confirmed', 'processing', 'shipped', 'delivered']) await setStatus(id, { status }); };
    const clients = async () => new Map((await ok('GET', 'clients?tab=all&sort=turnover', 'pdg')).data.map((row) => [row.id, row]));
    const price = async (who, id = 1) => (await ok('GET', `products/${id}`, who)).prix_vente;

    // 1. Remise par défaut : 1 DH pour 100 DH, sur le cumul des lignes, puis taux modifié par le PDG.
    assert.deepEqual(await ok('GET', 'clients/program', 'pdg'), { remisePer100: 1, prix2Threshold: 10000 });
    const first = await checkout(1, [{ product_id: 1, quantity: 5 }, { product_id: 4, quantity: 2 }]);
    assert.equal(first.total_amount, 700);
    await deliver(first.id);
    assert.equal((await setStatus(first.id, { payment_status: 'paid' })).earned_remise_amount, 7);
    assert.equal((await clients()).get(1).remise_balance, 7);
    assert.equal((await call('PUT', 'clients/program', 'employe', { remisePer100: 50, prix2Threshold: 1 })).status, 403);
    for (const bad of [{ remisePer100: -1, prix2Threshold: 1 }, { remisePer100: '', prix2Threshold: 1 }, { remisePer100: 1, prix2Threshold: 0 }]) assert.equal((await call('PUT', 'clients/program', 'pdg', bad)).status, 400);
    await ok('PUT', 'clients/program', 'pdg', { remisePer100: 2.5, prix2Threshold: 10000 });
    // La remise propre au produit passe avant le taux par défaut.
    await connection.query('UPDATE products SET remise_client=4 WHERE id=4');
    const second = await checkout(1, [{ product_id: 1, quantity: 2 }, { product_id: 4, quantity: 1 }]);
    await deliver(second.id);
    assert.equal((await setStatus(second.id, { payment_status: 'paid' })).earned_remise_amount, 9);

    // 2. Une commande en attente ou annulée ne compte pas ; le seuil n'est pas encore atteint.
    assert.equal((await clients()).get(1).online_turnover, 1000);
    const big = await checkout(1, [{ product_id: 1, quantity: 90 }]);
    const cancelled = await checkout(1, [{ product_id: 1, quantity: 100 }]);
    await setStatus(cancelled.id, { status: 'cancelled' });
    assert.equal((await clients()).get(1).online_turnover, 1000);
    assert.equal(await price(1), 100);
    assert.deepEqual(await ok('GET', 'clientOffer', 1), { eligible: true, prix2: false, threshold: 10000, turnover: 1000, remaining: 9000 });
    for (const who of ['pdg', 9]) assert.deepEqual(await ok('GET', 'clientOffer', who), { eligible: false, prix2: false });

    // 3. Bon créé au magasin : 20 000 DH, remise gagnée, mais rien dans le chiffre d'affaires en ligne.
    for (const q of ['0612345678', '+212 612-34-56-78', 'sara@test', 'alami']) {
      assert.deepEqual((await ok('GET', `orders/in-store/clients?q=${encodeURIComponent(q)}`, 'pdg')).clients.map((row) => row.id), [1], q);
    }
    assert.equal((await ok('GET', 'orders/in-store/clients?q=0612345679', 'pdg')).clients.length, 0, 'un client du magasin n’est pas un client e-commerce');
    const bon = { client_id: 2, payment: 'paid', delivered: true, items: [{ product_id: 1, variant_id: null, unit_id: null, quantity: 200, unit_price: 100, is_indisponible: false }] };
    for (const who of ['employe', 2, null]) {
      assert.equal((await call('POST', 'orders/in-store', who, bon)).status, 403);
      assert.equal((await call('GET', 'orders/in-store/clients?q=a', who)).status, 403);
    }
    assert.equal((await call('POST', 'orders/in-store', 'pdg', { ...bon, client_id: 9 })).status, 404);
    assert.equal((await call('POST', 'orders/in-store', 'pdg', { ...bon, payment: 'solde' })).status, 400);
    const stock = async (id) => Number((await connection.query('SELECT SUM(quantite) q FROM product_snapshot WHERE product_id=?', [id]))[0][0].q);
    const before = await stock(1);
    assert.equal((await call('POST', 'orders/in-store', 'pdg', { ...bon, items: [{ ...bon.items[0], quantity: 5000 }] })).status, 409);
    assert.equal(await stock(1), before, 'un bon refusé ne touche pas au stock');
    const store = (await ok('POST', 'orders/in-store', 'pdg', bon)).order;
    assert.equal(store.remise_earned_amount, 500);
    assert.equal(await stock(1), before - 200);
    const saved2 = (await ok('GET', `orders/${store.id}`, 'pdg')).order;
    assert.deepEqual([saved2.created_in_store, saved2.status, saved2.payment_status, saved2.total_amount], [true, 'delivered', 'paid', 20000]);
    assert.equal((await ok('GET', 'orders', 'pdg')).orders.find((row) => row.id === store.id).created_in_store, true);
    assert.equal((await clients()).get(2).online_turnover, 0);
    assert.equal((await clients()).get(2).prix2, false);
    assert.equal(await price(2), 100);
    await ok('PUT', `orders/${(await ok('POST', 'orders/in-store', 'pdg', { ...bon, delivered: false, payment: 'pending', items: [{ ...bon.items[0], quantity: 1 }] })).order.id}/status`, 'pdg', { status: 'cancelled' });
    assert.equal(await stock(1), before - 200, 'l’annulation rend le stock');

    // 4. Seuil atteint : même prix 2 dans la fiche, la liste, le panier, le devis et la commande.
    await deliver(big.id);
    assert.equal((await clients()).get(1).online_turnover, 10000);
    assert.equal(await price(1), 80);
    assert.equal(await price(null), 100, 'visiteur');
    assert.equal(await price('pdg'), 100, 'un employé de même numéro n’a pas le prix du client');
    const drill = await ok('GET', 'products/1', 1);
    assert.deepEqual(drill.units.map((unit) => [unit.id, unit.prix_vente]).sort(), [[1, 800], [2, 65]]);
    assert.equal(drill.prix_ancien, 100);
    assert.deepEqual(drill.units.map((unit) => [unit.id, unit.prix_ancien]).sort(), [[1, 1000], [2, 70]]);
    assert.deepEqual(await ok('GET', 'clientOffer', 1), { eligible: true, prix2: true });
    const paint = await ok('GET', 'products/2', 1);
    assert.deepEqual([paint.prix_vente, paint.prix_promo], [100, 80], 'la promotion à 80 est meilleure que le prix 2 à 90');
    const disc = await ok('GET', 'products/3', 1);
    assert.equal(disc.prix_vente, 55);
    assert.deepEqual(disc.variants.map((variant) => variant.prix_ancien).sort(), [60, null], 'ancien prix seulement là où il baisse');
    assert.deepEqual(disc.variants.map((variant) => variant.prix_vente).sort((a, b) => a - b), [55, 300], 'une variante sans prix 2 garde son prix');
    const list = (await ok('GET', 'products', 1)).products;
    assert.deepEqual(Object.fromEntries(list.map((row) => [row.id, row.prix_promo ?? row.prix_vente])), { 1: 80, 2: 80, 3: 55, 4: 100 });
    assert.ok(!JSON.stringify(list).includes('prix_ancien'), 'les listes montrent directement le prix du client');
    assert.equal((await ok('GET', 'search/suggestions?q=perceuse', 1)).products?.[0]?.prix_vente ?? 80, 80);
    await connection.query('INSERT INTO cart_items (user_id,product_id,variant_id,unit_id,quantity) VALUES (1,1,NULL,NULL,1),(1,1,NULL,1,1),(1,1,NULL,2,1),(1,2,NULL,NULL,1),(1,3,31,NULL,1),(1,3,32,NULL,1)');
    const expected = 80 + 800 + 65 + 80 + 55 + 300;
    const cart = await ok('GET', 'cart', 1);
    assert.equal(cart.summary.subtotal, expected);
    assert.deepEqual(cart.items.map((line) => [line.pricing.price_after_promo, line.pricing.old_price]).sort((a, b) => a[0] - b[0] || a[1] - b[1]),
      [[55, null], [65, null], [80, null], [80, 100], [300, null], [800, null]]);
    const body = { delivery_method: 'pickup', pickup_location_id: 1, payment_method: 'pay_in_store', customer_name: 'Sara', customer_phone: '0612345678', use_cart: true };
    assert.equal((await ok('POST', 'orders/quote', 1, body)).totals.total_amount, expected);
    assert.equal((await ok('POST', 'orders', 1, body)).order.total_amount, expected);
    await connection.query('INSERT INTO wishlist_items (user_id,product_id) VALUES (1,1)');
    assert.equal((await ok('GET', 'wishlist', 1)).items[0].pricing.price_after_promo, 80);

    // 5. Le prix 2 est définitif, même si le seuil monte.
    await ok('PUT', 'clients/program', 'pdg', { remisePer100: 1, prix2Threshold: 50000 });
    assert.equal(await price(1), 80);
    assert.equal((await clients()).get(1).prix2, true);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    Object.assign(pool, saved);
    await connection.query('DROP DATABASE IF EXISTS `' + fixture + '`');
    await connection.query('USE `' + sourceDb + '`');
    connection.release();
    await pool.end();
  }
});
