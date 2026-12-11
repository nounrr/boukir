import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { readFile } from 'node:fs/promises';
import { stockSnapshotEligibilitySql } from '../utils/stockSnapshotEligibility.js';
import pool from '../db/pool.js';
import { getCommercialProfitReport } from '../utils/commercialProfit.js';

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
    for (const name of ['2026-11-18-base-unit-precision.sql', '2026-12-06-inventory-count-stock-baseline.sql', '2026-12-07-purchase-cost-validation.sql', '2026-12-10-stock-line-precision.sql']) {
      const migration = await readFile(new URL('../migrations/' + name, import.meta.url), 'utf8');
      for (const statement of migration.replace(/^\s*--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) await connection.query(statement);
    }
    pool.query = connection.query.bind(connection); pool.execute = connection.execute.bind(connection);
    pool.getConnection = async () => ({ query: connection.query.bind(connection), execute: connection.execute.bind(connection), beginTransaction: connection.beginTransaction.bind(connection), commit: connection.commit.bind(connection), rollback: connection.rollback.bind(connection), release() {} });
    const routes = { Commande: 'commandes', Sortie: 'sorties', Comptant: 'comptant', Avoir: 'avoirs_client', AvoirComptant: 'avoirs_comptant', AvoirFournisseur: 'avoirs_fournisseur', Depot: 'stockDepot', Product: 'products' };
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => { req.user = { _currentUserValidated: true, id: 1, role: 'PDG' }; next(); });
    for (const path of Object.values(routes)) {
      const { default: router } = await import('./' + path + '.js'); app.use('/' + path, router);
    }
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

    await call('Sortie', 'GET'); // Read smoke: optional calculation uses the actual request.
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
    // Same rule as the Stock page: the sum of the lots not owned by a cancelled purchase, else the catalogue quantity.
    const stock = async (productId) => {
      const [[row]] = await connection.query('SELECT quantite FROM products WHERE id=?', [productId]);
      const [[lots]] = await connection.query(`SELECT COUNT(*) n, SUM(ps.quantite) qty FROM product_snapshot ps WHERE ps.product_id=?
        AND ${stockSnapshotEligibilitySql('ps')}`, [productId]);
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
    const purchase = await call('Commande', 'POST', payload([line(example.id, 5000)]));
    assert.deepEqual(await stock(example.id), same(5000), 'purchase of 5000');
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
      await call(type, 'PUT', payload([mlLine(5)]), sale.id);
      close(await stock(roll.id), 0.74, `${type}: edited to 5 ML`);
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

    // Counted historical documents must not undo stock already absorbed by count.
    const [run] = await connection.query('INSERT INTO inventory_count_stock_runs (session_id,applied_at) VALUES (999,NOW())');
    for (const [type, table] of [['Sortie','bons_sortie'],['Comptant','bons_comptant'],['Avoir','avoirs_client'],['AvoirComptant','avoirs_comptant'],['AvoirFournisseur','avoirs_fournisseur']]) {
      const counted = await seed(10,[10]);
      const bon = await call(type,'POST',payload([line(counted.id,2,{product_snapshot_id:counted.lots[0]})]));
      await connection.query('UPDATE '+table+' SET created_at=DATE_SUB(NOW(),INTERVAL 1 DAY) WHERE id=?',[bon.id]);
      await connection.query('INSERT INTO inventory_count_stock_baselines (snapshot_id,run_id,product_id,quantity,average_cost) VALUES (?,?,?,10,5)',[counted.lots[0],run.insertId,counted.id]);
      await connection.query('UPDATE products SET quantite=10 WHERE id=?',[counted.id]);
      await connection.query('UPDATE product_snapshot SET quantite=10 WHERE id=?',[counted.lots[0]]);
      await setStatus(type,bon.id,'Annulé'); close(await stock(counted.id),10,type+' old cancellation');
      await setStatus(type,bon.id,'En attente'); close(await stock(counted.id),10,type+' old reactivation');
      await call(type,'PUT',payload([line(counted.id,3,{product_snapshot_id:counted.lots[0]})]),bon.id);
      close(await stock(counted.id),10,type+' old edit');
      await call(type,'DELETE',undefined,bon.id); close(await stock(counted.id),10,type+' old deletion');
      // A genuinely new document still moves the counted stock.
      await connection.query('UPDATE inventory_count_stock_runs SET applied_at=DATE_SUB(NOW(),INTERVAL 1 HOUR) WHERE id=?',[run.insertId]);
      const fresh=await call(type,'POST',payload([line(counted.id,1,{product_snapshot_id:counted.lots[0]})]));
      const sign=type==='Avoir'||type==='AvoirComptant'?1:-1;
      close(await stock(counted.id),10+sign,type+' new movement');
      await setStatus(type,fresh.id,'Annulé'); close(await stock(counted.id),10,type+' new cancellation');
    }
    // Fractions split over FIFO lots retain all digits when persisted and undone.
    for (const type of ['Sortie','Comptant']) {
      const frac=await seed(45,[26.775,18.225]);
      const sale=await call(type,'POST',payload([line(frac.id,26.775,{product_snapshot_id:frac.lots[0]}),line(frac.id,18.225,{product_snapshot_id:frac.lots[1]})]));
      close(await stock(frac.id),0,type+' fractional allocation');
      await call(type,'PUT',payload([line(frac.id,45,{product_snapshot_id:frac.lots[0]})]),sale.id);
      close(await stock(frac.id),0,type+' fractional edit');
      await setStatus(type,sale.id,'Annulé');close(await stock(frac.id),45,type+' exact fractional reversal');
    }
    const manual=await seed(-5,[-5]);
    await call('Product','PATCH',{quantite:0},manual.id+'/stock');close(await stock(manual.id),0,'legacy stock correction');
    await call('Product','PUT',{designation:'Price edit only',prix_vente:11},manual.id);close(await stock(manual.id),0,'metadata does not change stock');
    await call('Product','PUT',{quantite:4},manual.id);close(await stock(manual.id),4,'product form corrects lots');
    const depotProduct=await seed(10,[10]);
    const transfer=await call('Depot','POST',{direction:'VERS_DEPOT',items:[{source_kind:'SNAPSHOT',source_key:depotProduct.lots[0],product_snapshot_id:depotProduct.lots[0],quantite:3}]},'transferts');
    close(await stock(depotProduct.id),7,'depot transfer sync');
    await call('Depot','PATCH',{},'transferts/'+transfer.id+'/annuler');close(await stock(depotProduct.id),10,'depot cancellation sync');
    const out=await call('Depot','POST',{direction:'VERS_DEPOT',items:[{source_kind:'SNAPSHOT',source_key:depotProduct.lots[0],product_snapshot_id:depotProduct.lots[0],quantite:3}]},'transferts');
    const backDepot=await call('Depot','POST',{direction:'VERS_STOCK',items:[{source_kind:'SNAPSHOT',source_key:depotProduct.lots[0],product_snapshot_id:depotProduct.lots[0],quantite:2}]},'transferts');
    close(await stock(depotProduct.id),9,'depot return sync');
    await call('Depot','PATCH',{},'transferts/'+backDepot.id+'/annuler');close(await stock(depotProduct.id),7,'depot return cancellation sync');
    await call('Depot','PATCH',{},'transferts/'+out.id+'/annuler');close(await stock(depotProduct.id),10,'depot restored');


    // Existing variants follow the same correction path; their price-only saves
    // and a depot transfer must preserve the parent's independent quantity.
    const parent=await seed(0);
    const [v]=await connection.query("INSERT INTO product_variants (product_id,variant_name,stock_quantity,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros) VALUES (?,'Fixture variant',5,5,10,9,5.1,6)",[parent.id]);
    const [vl]=await connection.query('INSERT INTO product_snapshot (product_id,variant_id,quantite,en_validation) VALUES (?,?,5,1)',[parent.id,v.insertId]);
    const variantStock=async()=>{
      const [[vrow]]=await connection.query('SELECT stock_quantity FROM product_variants WHERE id=?',[v.insertId]);
      const [[lots]]=await connection.query('SELECT SUM(quantite) qty FROM product_snapshot WHERE variant_id=?',[v.insertId]);
      assert.equal(Number(vrow.stock_quantity),Number(lots.qty));return Number(lots.qty);
    };
    await call('Product','PUT',{has_variants:1,variants:[{id:v.insertId,variant_name:'Fixture variant',stock_quantity:8,prix_vente:11}]},parent.id);
    assert.equal(await variantStock(),8,'variant correction synchronizes lots');
    await call('Product','PUT',{has_variants:1,variants:[{id:v.insertId,variant_name:'Fixture variant',prix_vente:12}]},parent.id);
    assert.equal(await variantStock(),8,'variant price edit retains stock');
    const vt=await call('Depot','POST',{direction:'VERS_DEPOT',items:[{source_kind:'SNAPSHOT',source_key:vl.insertId,product_snapshot_id:vl.insertId,quantite:2}]},'transferts');
    assert.equal(await variantStock(),6,'variant depot transfer');
    await call('Depot','PATCH',{},'transferts/'+vt.id+'/annuler');assert.equal(await variantStock(),8,'variant depot cancellation');
    const [[parentRow]]=await connection.query('SELECT quantite FROM products WHERE id=?',[parent.id]);assert.equal(Number(parentRow.quantite),0);

    // Real routes freeze commission references and preserve them on edits/returns.
    await connection.query("INSERT INTO employees (id,cin,password,role,nom_complet) VALUES (91,'CP91','unused','Commercial','Commercial fixture')");
    await connection.query("INSERT INTO contacts (id,nom_complet,type,is_commercial,commercial_id,solde) VALUES (501,'Client commercial fixture','Client',1,91,0)");
    const commercialProduct = await seed(30,[30]);
    const commercialSale = await call('Sortie','POST',payload([line(commercialProduct.id,2)],{client_id:501,is_commercial:1,commercial_id:91}));
    let profits = await getCommercialProfitReport(connection,{commercialId:91});
    assert.equal(profits.lines.length,1);assert.equal(profits.lines[0].commission,1.84);assert.equal(profits.lines[0].minimum_price,5.4);assert.equal(profits.lines[0].frozen_reference,true);
    await connection.query('UPDATE products SET prix_achat=100 WHERE id=?',[commercialProduct.id]);
    await call('Sortie','PUT',payload([line(commercialProduct.id,2,{prix_unitaire:4,total:8})],{client_id:501,is_commercial:1,commercial_id:91}),commercialSale.id);
    profits = await getCommercialProfitReport(connection,{commercialId:91});
    assert.equal(profits.summary.negative_count,1);assert.equal(profits.lines[0].minimum_price,5.4);assert.equal(profits.lines[0].commission,-0.56);
    close(await stock(commercialProduct.id),28,'commission-only price edit preserves stock');
    await call('Sortie','POST',{created_by:1},commercialSale.id+'/mark-avoir');
    profits = await getCommercialProfitReport(connection,{commercialId:91});
    assert.equal(profits.summary.commission,0,'full return reverses the actual captured commission');
    assert.equal(profits.lines.find(row=>row.type==='Avoir').minimum_price,5.4,'PDG-created return preserves the commercial reference');
    close(await stock(commercialProduct.id),30,'return still restores physical stock exactly once');
    const commercialCash = await call('Comptant','POST',payload([line(commercialProduct.id,1,{prix_unitaire:120,total:120})],{created_by:91,client_id:501}));
    profits = await getCommercialProfitReport(connection,{commercialId:91});
    assert.equal(profits.lines.find(row=>row.type==='Comptant').minimum_price,108);assert.equal(profits.lines.find(row=>row.type==='Comptant').commission,2.4);
    await call('Comptant','POST',{created_by:1},commercialCash.id+'/mark-avoir');
    profits = await getCommercialProfitReport(connection,{commercialId:91});assert.equal(profits.summary.commission,0,'cash return keeps the commercial owner and cancels its commission');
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
