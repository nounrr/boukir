import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { readFile } from 'node:fs/promises';
import pool from '../db/pool.js';
import { ensureCommandeStockAppliedColumn, findLegacyPendingCommandes, releaseLegacyPendingCommandes } from '../utils/commandeStock.js';

// Cancelling, re-validating, deleting or turning a bon into an avoir must move
// the catalogue quantity and the displayed stock (sum of lots) by exactly the
// bon quantity, once. Runs on a throw-away copy of the local database schema.
test('cancel, re-validate, delete and avoir move catalogue and lot stock exactly once',
  { skip: process.env.RUN_STOCK_DB_TESTS !== '1', timeout: 240000 }, async () => {
  const connection = await pool.getConnection();
  const [[{ sourceDb }]] = await connection.query('SELECT DATABASE() sourceDb');
  assert.match(sourceDb, /^[a-zA-Z0-9_]+$/);
  assert.doesNotMatch(sourceDb, /prod/i, 'never run against a production database');
  const fixture = 'boukir_stock_lifecycle_test_' + Date.now();
  const saved = { query: pool.query, execute: pool.execute, getConnection: pool.getConnection };
  let server; let fixtureCreated = false;
  try {
    const [tables] = await connection.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE'", [sourceDb]);
    await connection.query('CREATE DATABASE `' + fixture + '`');
    fixtureCreated = true;
    for (const { TABLE_NAME: table } of tables) {
      assert.match(table, /^[a-zA-Z0-9_]+$/);
      await connection.query(`CREATE TABLE \`${fixture}\`.\`${table}\` LIKE \`${sourceDb}\`.\`${table}\``);
    }
    await connection.query('USE `' + fixture + '`');
    // The local source schema may predate the production inventory baseline.
    // Apply only its schema migrations inside this disposable database.
    for (const migration of ['2026-11-18-base-unit-precision.sql', '2026-12-06-inventory-count-stock-baseline.sql', '2026-12-07-purchase-cost-validation.sql']) {
      const sql = await readFile(new URL('../migrations/' + migration, import.meta.url), 'utf8');
      for (const statement of sql.replace(/^\s*--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) {
        const alteredTable = /^ALTER TABLE (\w+)/i.exec(statement)?.[1];
        if (alteredTable && !tables.some(row => row.TABLE_NAME === alteredTable)) continue;
        await connection.query(statement);
      }
    }
    pool.query = connection.query.bind(connection); pool.execute = connection.execute.bind(connection);
    pool.getConnection = async () => ({ query: connection.query.bind(connection), execute: connection.execute.bind(connection), beginTransaction: connection.beginTransaction.bind(connection), commit: connection.commit.bind(connection), rollback: connection.rollback.bind(connection), release() {} });
    const routes = { Commande: 'commandes', Sortie: 'sorties', Comptant: 'comptant', Avoir: 'avoirs_client', AvoirComptant: 'avoirs_comptant', AvoirFournisseur: 'avoirs_fournisseur' };
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => { req.user = { _currentUserValidated: true, id: 1, role: 'PDG' }; next(); });
    for (const path of Object.values(routes)) {
      const { default: router } = await import('./' + path + '.js'); app.use('/' + path, router);
    }
    await ensureCommandeStockAppliedColumn(connection);
    app.use((error, _req, res, _next) => res.status(500).json({ message: error.message }));
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const call = async (type, method, body, id = '', expected = 200) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/${routes[type]}${id ? '/' + id : ''}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await response.json();
      if (expected === 200) assert.ok(response.ok, `${type} ${method} ${id}: ${JSON.stringify(data)}`);
      else assert.equal(response.status, expected, `${type} ${method} ${id}: ${JSON.stringify(data)}`);
      return data;
    };
    const setStatus = (type, id, statut) => call(type, 'PATCH', { statut }, id + '/statut');
    const payload = (items, extra = {}) => ({ date_creation: '2026-12-03', client_id: 1, fournisseur_id: 1, client_nom: 'Fixture', mode_paiement: 'Espèces',
      montant_total: items.reduce((sum, item) => sum + Number(item.total), 0), statut: 'En attente', created_by: 1, items, ...extra });
    const line = (productId, quantite, extra = {}) => ({ product_id: productId, variant_id: null, quantite, prix_unitaire: 10, total: quantite * 10, ...extra });

    let sequence = 0;
    const seed = async (catalogue, lots = []) => {
      const id = ++sequence;
      await connection.query("INSERT INTO products (id,designation,quantite,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros,has_variants,is_obligatoire_variant) VALUES (?, ?, ?, 5, 10, 9, 5.1, 6, 0, 0)", [id, 'Fixture ' + id, catalogue]);
      const lotIds = [];
      for (const quantity of lots) {
        const [lot] = await connection.query('INSERT INTO product_snapshot (product_id,variant_id,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros,quantite,en_validation,created_at) VALUES (?,NULL,5,10,9,5.1,6,?,1,NOW())', [id, quantity]);
        lotIds.push(lot.insertId);
      }
      return { id, lots: lotIds };
    };
    // Same rule as the Stock page: the sum of the lots not owned by an unvalidated purchase, else the catalogue quantity.
    const stock = async (productId) => {
      const [[row]] = await connection.query('SELECT quantite FROM products WHERE id=?', [productId]);
      const [[lots]] = await connection.query(`SELECT COUNT(*) n, SUM(ps.quantite) qty FROM product_snapshot ps WHERE ps.product_id=?
        AND NOT EXISTS (SELECT 1 FROM bons_commande bc WHERE bc.id=ps.bon_commande_id AND bc.statut<>'Validé')`, [productId]);
      return { catalogue: Number(row.quantite), display: Number(lots.n) ? Number(lots.qty) : Number(row.quantite) };
    };
    const lotQuantity = async (lotId) => Number((await connection.query('SELECT quantite FROM product_snapshot WHERE id=?', [lotId]))[0][0].quantite);
    const same = (value) => ({ catalogue: value, display: value });

    for (const type of ['Sortie', 'Comptant']) {
      // 1. Only 2 in stock, 5 sold: the bon form books 2 on the lot and the 3 missing on the same lot.
      //    Cancelling used to put 5 back on a lot that had given 2: 3 phantom units appeared.
      const short = await seed(2, [2]);
      const sale = await call(type, 'POST', payload([line(short.id, 2, { product_snapshot_id: short.lots[0] }), line(short.id, 3, { product_snapshot_id: short.lots[0], is_indisponible: true })]));
      assert.deepEqual(await stock(short.id), same(-3), `${type}: selling 5 of 2`);
      await setStatus(type, sale.id, 'Annulé');
      assert.deepEqual(await stock(short.id), same(2), `${type}: cancelling gives back exactly what was taken`);
      assert.equal(await lotQuantity(short.lots[0]), 2, `${type}: no phantom units on the lot`);
      await setStatus(type, sale.id, 'Annulé');
      assert.deepEqual(await stock(short.id), same(2), `${type}: cancelling twice changes nothing`);
      await setStatus(type, sale.id, 'Validé');
      assert.deepEqual(await stock(short.id), same(-3), `${type}: re-validating takes it again, once`);
      await call(type, 'DELETE', undefined, sale.id);
      assert.deepEqual(await stock(short.id), same(2), `${type}: deleting gives it back`);

      // 2. A line without a lot on a product whose lots are exhausted used to lower only the catalogue.
      const empty = await seed(0, [0]);
      const noLot = await call(type, 'POST', payload([line(empty.id, 5000)]));
      assert.deepEqual(await stock(empty.id), same(-5000), `${type}: line without lot`);
      await setStatus(type, noLot.id, 'Annulé');
      assert.deepEqual(await stock(empty.id), same(0), `${type}: line without lot cancelled`);

      // 3. Negative quantity (correction / return on a sale) moves the lot in the other direction, symmetrically.
      const negative = await seed(10, [10]);
      const filler = await seed(100);
      const correction = await call(type, 'POST', payload([line(negative.id, -4, { product_snapshot_id: negative.lots[0] }), line(filler.id, 5)]));
      assert.deepEqual(await stock(negative.id), same(14), `${type}: negative line adds`);
      await setStatus(type, correction.id, 'Annulé');
      assert.deepEqual(await stock(negative.id), same(10), `${type}: negative line cancelled`);

      // 4. Turning a sale into an avoir gives the stock back once; the bon then no longer moves stock.
      const returned = await seed(20, [20]);
      const sold = await call(type, 'POST', payload([line(returned.id, 10, { product_snapshot_id: returned.lots[0] })]));
      assert.deepEqual(await stock(returned.id), same(10));
      await call(type, 'POST', { created_by: 1 }, sold.id + '/mark-avoir');
      assert.deepEqual(await stock(returned.id), same(20), `${type}: avoir gives back`);
      await call(type, 'POST', { created_by: 1 }, sold.id + '/mark-avoir', 409);
      await setStatus(type, sold.id, 'Annulé');
      await call(type, 'DELETE', undefined, sold.id);
      assert.deepEqual(await stock(returned.id), same(20), `${type}: second avoir, cancel or delete of an « Avoir » bon give nothing back again`);
      const cancelled = await call(type, 'POST', payload([line(returned.id, 1, { product_snapshot_id: returned.lots[0] })], { statut: 'Annulé' }));
      await call(type, 'POST', { created_by: 1 }, cancelled.id + '/mark-avoir', 409);
      assert.deepEqual(await stock(returned.id), same(20), `${type}: a cancelled bon cannot become an avoir`);
    }

    // 5. The user's example: stock 0, a bon de sortie of 5000 gives -5000; cancelling it gives 0, not -10000.
    const example = await seed(0);
    const sortie = await call('Sortie', 'POST', payload([line(example.id, 5000)]));
    assert.deepEqual(await stock(example.id), same(-5000));
    await setStatus('Sortie', sortie.id, 'Annulé');
    assert.deepEqual(await stock(example.id), same(0), 'cancelled sale of 5000');

    // A purchase (Commande) of 5000 adds 5000; two sales duplicated from it take 5000 each;
    // cancelling the purchase then really leaves -10000 (two sales, no purchase); cancelling the sales gives 0.
    // A pending purchase is an order, not goods: nothing enters the stock until it is validated.
    const purchase = await call('Commande', 'POST', payload([line(example.id, 5000)]));
    assert.deepEqual(await stock(example.id), same(0), 'pending purchase of 5000 adds nothing');
    await setStatus('Commande', purchase.id, 'Validé');
    assert.deepEqual(await stock(example.id), same(5000), 'purchase of 5000 validated');
    await setStatus('Commande', purchase.id, 'En attente');
    assert.deepEqual(await stock(example.id), same(0), 'back to pending takes it out');
    await setStatus('Commande', purchase.id, 'Validé');
    await setStatus('Commande', purchase.id, 'Validé');
    assert.deepEqual(await stock(example.id), same(5000), 'validated again, once');
    const [purchaseItems] = await connection.query('SELECT product_id,variant_id,unit_id,quantite,prix_unitaire,total,product_snapshot_id FROM commande_items WHERE bon_commande_id=?', [purchase.id]);
    const duplicated = [];
    for (let i = 0; i < 2; i++) {
      duplicated.push(await call('Sortie', 'POST', payload(purchaseItems.map(item => ({ ...item })), { allocate_stock_snapshots: true, duplicate_source_type: 'Commande' })));
    }
    assert.deepEqual(await stock(example.id), same(-5000), 'two duplicated sales of 5000');
    await setStatus('Commande', purchase.id, 'Annulé');
    assert.deepEqual(await stock(example.id), same(-10000), 'purchase cancelled while both sales stay');
    for (const bon of duplicated) await setStatus('Sortie', bon.id, 'Annulé');
    assert.deepEqual(await stock(example.id), same(0), 'everything cancelled');

    // Opening stock without lots (5): a pending purchase of 10 shows 5; validating it shows 15, not only its lot;
    // editing the pending lines moves nothing; deleting the validated bon gives 5 back.
    const opening = await seed(5);
    const order = await call('Commande', 'POST', payload([line(opening.id, 10)]));
    assert.deepEqual(await stock(opening.id), same(5), 'pending purchase keeps the opening stock');
    await call('Commande', 'PUT', payload([line(opening.id, 12)]), order.id);
    assert.deepEqual(await stock(opening.id), same(5), 'editing a pending purchase changes nothing');
    await setStatus('Commande', order.id, 'Validé');
    assert.deepEqual(await stock(opening.id), same(17), 'validated: opening 5 + 12');
    await call('Commande', 'PUT', payload([line(opening.id, 10)], { statut: 'Validé' }), order.id);
    assert.deepEqual(await stock(opening.id), same(15), 'editing a validated purchase moves the difference');
    await call('Commande', 'DELETE', undefined, order.id);
    assert.deepEqual(await stock(opening.id), same(5), 'deleting the validated purchase');
    const direct = await call('Commande', 'POST', payload([line(opening.id, 3)], { statut: 'Validé' }));
    assert.deepEqual(await stock(opening.id), same(8), 'created validated: in stock at once');
    await setStatus('Commande', direct.id, 'Annulé');
    assert.deepEqual(await stock(opening.id), same(5), 'cancelled');
    await call('Commande', 'DELETE', undefined, direct.id);
    assert.deepEqual(await stock(opening.id), same(5), 'deleting a cancelled purchase gives nothing back');

    // A bon left pending under the old rule (stock_applique NULL) had added 4 at creation:
    // the deploy script takes them out once, then validating adds them once.
    await connection.query('UPDATE products SET quantite = quantite + 4 WHERE id = ?', [opening.id]);
    const legacy = await call('Commande', 'POST', payload([line(opening.id, 4)]));
    await connection.query('UPDATE bons_commande SET stock_applique = NULL WHERE id = ?', [legacy.id]);
    assert.equal((await stock(opening.id)).catalogue, 9, 'legacy pending bon counted in the catalogue');
    const legacyBons = await findLegacyPendingCommandes(connection);
    assert.deepEqual(legacyBons.map((bon) => bon.id), [legacy.id]);
    await releaseLegacyPendingCommandes(connection, legacyBons);
    await releaseLegacyPendingCommandes(connection, legacyBons);
    assert.deepEqual(await stock(opening.id), same(5), 'released once');
    assert.deepEqual(await findLegacyPendingCommandes(connection), [], 'a second run finds nothing');
    await setStatus('Commande', legacy.id, 'Validé');
    assert.deepEqual(await stock(opening.id), same(9), 'validated after the release: added once');

    // 6. An avoir client cancelled after its returned units were sold takes them back, even below zero.
    const back = await seed(0, [0]);
    const avoir = await call('Avoir', 'POST', payload([line(back.id, 10, { product_snapshot_id: back.lots[0] })]));
    assert.deepEqual(await stock(back.id), same(10));
    await call('Sortie', 'POST', payload([line(back.id, 10, { product_snapshot_id: back.lots[0] })]));
    assert.deepEqual(await stock(back.id), same(0));
    await setStatus('Avoir', avoir.id, 'Annulé');
    assert.deepEqual(await stock(back.id), same(-10), 'cancelled avoir');

    // 7. Lines typed in another unit move stock by quantity × factor (1 ML = 0.02 rouleau).
    //    Production 07/12/2026: 3 ML sold on a lot of 0.84 rouleau left -2.16 instead of 0.78.
    const close = (actual, expected, message) => {
      for (const key of ['catalogue', 'display']) assert.ok(Math.abs(actual[key] - expected) < 1e-9, `${message}: ${key} ${actual[key]} ≠ ${expected}`);
    };
    for (const type of ['Sortie', 'Comptant']) {
      const roll = await seed(0.84, [0.84]);
      const [unit] = await connection.query("INSERT INTO product_units (product_id,unit_name,conversion_factor,prix_vente,is_default) VALUES (?, 'ML', 0.02, 45, 0)", [roll.id]);
      const mlLine = (quantite) => line(roll.id, quantite, { unit_id: unit.insertId, product_snapshot_id: roll.lots[0] });
      const sale = await call(type, 'POST', payload([mlLine(3)]));
      close(await stock(roll.id), 0.78, `${type}: 3 ML sold`);
      await call(type, 'PUT', payload([mlLine(0.84), { ...mlLine(2.16), is_indisponible: true }]), sale.id);
      close(await stock(roll.id), 0.78, `${type}: legacy available/unavailable split still totals 3 ML`);
      await call(type, 'PUT', payload([mlLine(5)]), sale.id);
      close(await stock(roll.id), 0.74, `${type}: edited to 5 ML`);
      // Editing an existing line must restore its OLD unit before consuming
      // the NEW unit; replaying the same save must not consume it twice.
      const baseLine = (quantite) => line(roll.id, quantite, { product_snapshot_id: roll.lots[0] });
      await call(type, 'PUT', payload([baseLine(0.5)]), sale.id);
      close(await stock(roll.id), 0.34, `${type}: change 5 ML to 0.5 base unit`);
      await call(type, 'PUT', payload([baseLine(0.5)]), sale.id);
      close(await stock(roll.id), 0.34, `${type}: repeat identical base-unit save`);
      await call(type, 'PUT', payload([mlLine(10)]), sale.id);
      close(await stock(roll.id), 0.64, `${type}: change base unit back to 10 ML`);
      const [pack] = await connection.query("INSERT INTO product_units (product_id,unit_name,conversion_factor,prix_vente,is_default) VALUES (?, 'Pack 2', 2, 20, 0)", [roll.id]);
      await call(type, 'PUT', payload([line(roll.id, 0.25, { unit_id: pack.insertId, product_snapshot_id: roll.lots[0] })]), sale.id);
      close(await stock(roll.id), 0.34, `${type}: change between two non-base units`);
      const [baseUnit] = await connection.query("INSERT INTO product_units (product_id,unit_name,conversion_factor,prix_vente,is_default) VALUES (?, 'Base', 50, 10, 1)", [roll.id]);
      await call(type, 'PUT', payload([line(roll.id, 0.5, { unit_id: baseUnit.insertId, product_snapshot_id: roll.lots[0] })]), sale.id);
      close(await stock(roll.id), 0.34, `${type}: explicit default unit counts as base`);
      await call(type, 'PUT', payload([mlLine(5)]), sale.id);
      close(await stock(roll.id), 0.74, `${type}: return to 5 ML before cancellation`);
      await setStatus(type, sale.id, 'Annulé');
      close(await stock(roll.id), 0.84, `${type}: cancelled ML sale`);
      await setStatus(type, sale.id, 'En attente');
      close(await stock(roll.id), 0.74, `${type}: ML sale taken again`);
      await call(type, 'POST', { created_by: 1 }, sale.id + '/mark-avoir');
      close(await stock(roll.id), 0.84, `${type}: ML sale turned into an avoir`);
      const avoirMl = await call('Avoir', 'POST', payload([mlLine(10)]));
      close(await stock(roll.id), 1.04, `${type}: avoir client of 10 ML`);
      await call('Avoir', 'DELETE', undefined, avoirMl.id);
      close(await stock(roll.id), 0.84, `${type}: avoir client of 10 ML deleted`);
      // Sold in the base unit (rouleau, no unit chosen): the typed quantity, unconverted.
      const rolls = await call(type, 'POST', payload([line(roll.id, 0.5, { product_snapshot_id: roll.lots[0] })]));
      close(await stock(roll.id), 0.34, `${type}: 0.5 rouleau sold`);
      // Mixed bon: 0.5 rouleau + 10 ML = 0.7 rouleau.
      await call(type, 'PUT', payload([line(roll.id, 0.5, { product_snapshot_id: roll.lots[0] }), mlLine(10)]), rolls.id);
      close(await stock(roll.id), 0.14, `${type}: 0.5 rouleau + 10 ML`);
      await call(type, 'DELETE', undefined, rolls.id);
      close(await stock(roll.id), 0.84, `${type}: mixed bon deleted`);
    }
    // Reproduce CMD6025: old purchase quantities were replaced by the count,
    // then a later cancellation incorrectly deducted those quantities again.
    const counted = await seed(0);
    const oldPurchase = await call('Commande', 'POST', payload([line(counted.id, 50)]));
    await connection.query("UPDATE bons_commande SET created_at='2026-12-05 12:00:00' WHERE id=?", [oldPurchase.id]);
    await connection.query('UPDATE product_snapshot SET quantite=0 WHERE product_id=?', [counted.id]);
    const [countLot] = await connection.query('INSERT INTO product_snapshot (product_id,quantite,en_validation) VALUES (?,50,1)', [counted.id]);
    const [countRun] = await connection.query("INSERT INTO inventory_count_stock_runs (session_id,applied_at) VALUES (999999,'2026-12-07 00:11:40')");
    await connection.query('INSERT INTO inventory_count_stock_baselines (snapshot_id,run_id,product_id,variant_id,quantity,average_cost) VALUES (?,?,?,NULL,50,5)', [countLot.insertId,countRun.insertId,counted.id]);
    await setStatus('Commande', oldPurchase.id, 'Annulé');
    close(await stock(counted.id), 50, 'old purchase cancellation preserves counted stock');
    await setStatus('Commande', oldPurchase.id, 'En attente');
    close(await stock(counted.id), 50, 'old purchase reactivation does not add counted stock twice');
    await call('Commande', 'DELETE', undefined, oldPurchase.id);
    close(await stock(counted.id), 50, 'old purchase deletion preserves counted stock');
    const newPurchase = await call('Commande', 'POST', payload([line(counted.id, 20)]));
    close(await stock(counted.id), 70, 'new purchase after count adds stock');
    await setStatus('Commande', newPurchase.id, 'Annulé');
    close(await stock(counted.id), 50, 'new purchase cancellation still deducts stock');
    // Regression: an old 45-unit bon saved as paid after a zero count must
    // stay at zero, even when its old line had NULL or a superseded lot.
    for (const type of ['Comptant', 'Sortie', 'Avoir', 'AvoirComptant', 'AvoirFournisseur']) {
      const sign = ['Avoir', 'AvoirComptant'].includes(type) ? 1 : -1;
      const table = { Comptant: ['comptant_items', 'bon_comptant_id'], Sortie: ['sortie_items', 'bon_sortie_id'], Avoir: ['avoir_client_items', 'avoir_client_id'], AvoirComptant: ['avoir_comptant_items', 'avoir_comptant_id'], AvoirFournisseur: ['avoir_fournisseur_items', 'avoir_fournisseur_id'] }[type];
      for (const missingLot of [true, false]) {
        const entity = await seed(100, [100]);
        const oldLine = line(entity.id, 45, { product_snapshot_id: entity.lots[0] });
        const doc = await call(type, 'POST', payload([oldLine], type === 'Comptant' ? { non_paye: true } : {}));
        if (missingLot) await connection.query(`UPDATE ${table[0]} SET product_snapshot_id=NULL WHERE ${table[1]}=?`, [doc.id]);
        await connection.query('UPDATE product_snapshot SET quantite=0 WHERE product_id=?', [entity.id]);
        await connection.query('UPDATE products SET quantite=0 WHERE id=?', [entity.id]);
        const [count] = await connection.query('INSERT INTO product_snapshot (product_id,quantite,cout_revient,en_validation) VALUES (?,0,5,1)', [entity.id]);
        await connection.query('INSERT INTO inventory_count_stock_baselines (snapshot_id,run_id,product_id,variant_id,quantity,average_cost) VALUES (?,?,?,NULL,0,5)', [count.insertId,countRun.insertId,entity.id]);
        const currentLine = q => line(entity.id, q, { product_snapshot_id: count.insertId });
        for (let repeat=0; repeat<2; repeat++) {
          await call(type, 'PUT', payload([currentLine(45)], { non_paye: false }), doc.id);
          close(await stock(entity.id), 0, `${type}: same save after count, missing=${missingLot}`);
          assert.equal(await lotQuantity(entity.lots[0]), 0, 'obsolete lot stays absorbed by count');
        }
        await call(type, 'PUT', payload([currentLine(20), currentLine(25)]), doc.id);
        close(await stock(entity.id), 0, `${type}: splitting unchanged quantity is neutral`);
        await call(type, 'PUT', payload([currentLine(50)]), doc.id);
        close(await stock(entity.id), sign*5, `${type}: only five extra units move stock`);
        await setStatus(type, doc.id, 'Annulé');
        close(await stock(entity.id), -sign*45, `${type}: cancellation updates current lots and catalogue equally`);
        await setStatus(type, doc.id, 'En attente');
        close(await stock(entity.id), sign*5, `${type}: reactivation exactly reverses cancellation`);
        await call(type, 'DELETE', undefined, doc.id);
        close(await stock(entity.id), -sign*45, `${type}: deletion keeps stock and lots aligned`);
      }
    }
    // Validation changes purchase prices/availability, not quantities already
    // booked by pending purchases and unavailable internal bons.
    const validationProduct = await seed(0, [0]);
    await call('Comptant', 'POST', payload([line(validationProduct.id, 45, { is_indisponible: true })]));
    await connection.query('UPDATE products SET quantite=0 WHERE id=?', [validationProduct.id]);
    await connection.query('UPDATE product_snapshot SET quantite=0 WHERE product_id=?', [validationProduct.id]);
    const [validationBaseline] = await connection.query('INSERT INTO product_snapshot (product_id,quantite,cout_revient,en_validation) VALUES (?,0,5,1)', [validationProduct.id]);
    await connection.query('INSERT INTO inventory_count_stock_baselines (snapshot_id,run_id,product_id,quantity,average_cost) VALUES (?,?,?,0,5)', [validationBaseline.insertId,countRun.insertId,validationProduct.id]);
    const incomingPurchase = await call('Commande', 'POST', payload([line(validationProduct.id, 60)]));
    close(await stock(validationProduct.id), 60, 'pending purchase quantity is already available');
    await setStatus('Commande', incomingPurchase.id, 'Validé');
    close(await stock(validationProduct.id), 60, 'validation never deducts old unavailable counted sales');
    await call('Sortie', 'POST', payload([line(validationProduct.id, 15, { is_indisponible: true })]));
    close(await stock(validationProduct.id), 45, 'new unavailable sale already deducted');
    await setStatus('Commande', incomingPurchase.id, 'En attente');
    await setStatus('Commande', incomingPurchase.id, 'Validé');
    close(await stock(validationProduct.id), 45, 'revalidation does not deduct current unavailable sales twice');
    console.log('STOCK_LIFECYCLE_PASSED');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    Object.assign(pool, saved);
    await connection.rollback().catch(() => {});
    await connection.query('USE `' + sourceDb + '`');
    assert.match(fixture, /^boukir_stock_lifecycle_test_\d+$/);
    if (fixtureCreated) await connection.query('DROP DATABASE IF EXISTS `' + fixture + '`');
    connection.release();
    await pool.end();
  }
});
