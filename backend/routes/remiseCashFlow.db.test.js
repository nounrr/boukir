import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { readFile } from 'node:fs/promises';
import pool from '../db/pool.js';

// Real routes on a throw-away copy of the local schema: no customer data is copied or changed.
test('paying with remise and handing remise out in cash keep till, debt, wallet and profit right',
  { skip: process.env.RUN_DB_TESTS !== '1', timeout: 120000 }, async () => {
  const connection = await pool.getConnection();
  const [[{ sourceDb }]] = await connection.query('SELECT DATABASE() sourceDb');
  assert.match(sourceDb, /^[a-zA-Z0-9_]+$/);
  assert.doesNotMatch(sourceDb, /prod/i, 'never run against a production database');
  const fixture = 'boukir_remise_cash_test_' + Date.now();
  const saved = { query: pool.query, execute: pool.execute, getConnection: pool.getConnection };
  let server;
  try {
    const [tables] = await connection.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE'", [sourceDb]);
    await connection.query('CREATE DATABASE `' + fixture + '`');
    for (const { TABLE_NAME: table } of tables) await connection.query(`CREATE TABLE \`${fixture}\`.\`${table}\` LIKE \`${sourceDb}\`.\`${table}\``);
    await connection.query('USE `' + fixture + '`');
    const view = await readFile(new URL('../migrations/2026-12-07-purchase-cost-validation.sql', import.meta.url), 'utf8');
    for (const statement of view.replace(/^\s*--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) await connection.query(statement);
    pool.query = connection.query.bind(connection); pool.execute = connection.execute.bind(connection);
    pool.getConnection = async () => ({ query: pool.query, execute: pool.execute, beginTransaction: connection.beginTransaction.bind(connection), commit: connection.commit.bind(connection), rollback: connection.rollback.bind(connection), release() {} });
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => { req.user = { _currentUserValidated: true, id: 1, role: req.headers['x-role'] || 'PDG' }; next(); });
    for (const path of ['remises', 'payments', 'fond-caisse', 'stats', 'contacts']) app.use('/' + path, (await import('./' + path + '.js')).default);
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const call = async (method, path, body, role = 'PDG') => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/${path}`, { method, headers: { 'Content-Type': 'application/json', 'x-role': role }, body: body && JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    };
    const day = '2026-12-20';
    await connection.query("INSERT INTO employees (id,cin,nom_complet,role,password) VALUES (1,'P1','Patron','PDG','x')");
    await connection.query("INSERT INTO contacts (id,nom_complet,type,solde) VALUES (1,'Client remise','Client',0)");
    await connection.query("INSERT INTO products (id,designation,quantite,prix_achat,cout_revient,prix_vente) VALUES (1,'Produit',100,50,50,100)");
    await connection.query("INSERT INTO bons_sortie (id,client_id,date_creation,montant_total,statut,created_by) VALUES (1,1,?,1000,'Validé',1)", [day + ' 09:00:00']);
    await connection.query("INSERT INTO sortie_items (bon_sortie_id,product_id,quantite,prix_unitaire,remise_montant,total) VALUES (1,1,10,100,10,1000)");
    // 100 DH earned on the bon, 20 DH already handed out with an old "bon remise".
    await connection.query("INSERT INTO remise_contact_items (contact_id,product_id,qte,prix_remise,statut,created_at) VALUES (1,1,1,-20,'En attente',?)", [day + ' 09:30:00']);

    const wallet = async () => (await call('GET', 'remises/contact/1/settlements')).data;
    const debt = async () => {
      const { getContactSoldeCumule } = await import('../utils/soldeCumule.js');
      const { getStatementBalance } = await import('../utils/statementBalance.js');
      const values = [-(await getContactSoldeCumule(pool, 1)), await getStatementBalance(pool, 1)];
      assert.equal(values[0], values[1], 'every balance agrees');
      return values[0];
    };
    const till = async () => {
      const { data } = await call('GET', `fond-caisse/mouvements?dateFrom=${day}&dateTo=${day}`);
      return data;
    };
    const profit = async () => (await call('GET', `stats/chiffre-affaires/detail/${day}`)).data;
    const profitTotal = sections => sections.find(section => section.type === 'BENEFICIAIRE').total;

    // The till cannot validate a remise payment unless both of these lists load.
    for (const path of ['clients', 'direct-contact-balances']) assert.equal((await call('GET', `remises/${path}`)).status, 200, path);
    assert.equal((await wallet()).available_total, 80);
    assert.equal(await debt(), 1000);
    const tillBefore = JSON.stringify(await till());
    const profitBefore = profitTotal(await profit());

    // 1. Payment by remise: settles debt, uses the wallet, never touches the till or the profit.
    const paid = await call('POST', 'payments', { type_paiement: 'Client', contact_id: 1, montant_total: 30, mode_paiement: 'Remise', date_paiement: day + ' 10:00:00', statut: 'Validé', created_by: 1 });
    assert.ok(paid.status < 300, JSON.stringify(paid));
    await connection.query('UPDATE payments SET created_at=? WHERE mode_paiement=?', [day + ' 10:00:00', 'Remise']);
    assert.equal((await wallet()).available_total, 50);
    assert.equal(await debt(), 970);
    assert.equal(JSON.stringify(await till()), tillBefore, 'no till movement');
    assert.equal(profitTotal(await profit()), profitBefore);

    // 2. Cash withdrawal: leaves the till and the wallet, never the customer's debt or movements.
    const withdraw = (montant, role) => call('POST', 'fond-caisse/entries', { entryType: 'sortie_remise', modePaiement: 'Espèces', montant, openedAt: day + ' 11:00:00', remiseTargetType: 'direct_client', remiseTargetId: 1 }, role);
    assert.equal((await withdraw(50.01)).status, 400, 'more than available');
    assert.equal((await withdraw(0)).status, 400);
    assert.equal((await withdraw(10, 'Employé')).status, 403);
    const out = await withdraw(35);
    assert.equal(out.status, 201, JSON.stringify(out));
    let state = await wallet();
    assert.equal(state.available_total, 15);
    assert.equal(await debt(), 970, 'cash handed out is not a debt payment');
    const tillAfter = await till();
    const total = value => { let sum = 0; JSON.stringify(value, (key, v) => { if (key === 'sortieRemise') sum += Number(v); return v; }); return sum; };
    assert.ok(total(tillAfter) >= 35, JSON.stringify(tillAfter).slice(0, 600));
    const history = await call('GET', 'contacts/1/history');
    assert.deepEqual(history.data.payments.map(p => Number(p.montant_total)), [30]);
    assert.deepEqual((await call('GET', 'payments')).data.map(p => Number(p.montant_total)), [30]);
    const sections = await profit();
    assert.equal(profitTotal(sections), profitBefore - 35, 'cash handed out reduces the profit');
    const turnover = async () => (await call('GET', `stats/chiffre-affaires?filterType=day&date=${day}`)).data;
    const summary = await turnover();
    assert.equal(summary.totalSortiesRemise, 35);
    assert.equal(summary.totalChiffreAffairesAchat, profitTotal(sections), 'summary and daily detail agree');
    assert.equal(summary.totalChiffreAffaires, sections[0].total, 'turnover is untouched');
    assert.equal(sections[0].total, 1000);
    assert.deepEqual(sections[0].remiseWithdrawals.map(row => Number(row.montant)), [35]);

    // 3. The remise statement lists everything and adds up to the balance.
    assert.deepEqual(state.history.map(row => [row.operation, row.delta]), [['sortie', -35], ['paiement', -30], ['bon_remise', -20], ['bon_sortie', 100]]);
    assert.equal(state.history.reduce((sum, row) => sum + row.delta, 0), state.available_total);

    // 4. The withdrawal can only be undone from the till, which gives the remise back.
    const linked = state.history[0].id;
    assert.equal((await call('DELETE', `payments/${linked}`)).status, 400);
    assert.equal((await call('PATCH', `payments/${linked}/statut`, { statut: 'Annulé' })).status, 400);
    assert.equal((await call('DELETE', `fond-caisse/entries/${out.data.id}`)).status, 200);
    state = await wallet();
    assert.equal(state.available_total, 50);
    assert.equal(profitTotal(await profit()), profitBefore);
    assert.equal((await turnover()).totalSortiesRemise, 0);

    // 5. Detail lines (typed by hand, no product) count everywhere except in the mouvement.
    const { ensureBonFreeLinesSchema, enrichBonFreeLines } = await import('../utils/bonFreeLines.js');
    await ensureBonFreeLinesSchema(connection);
    const at = day + ' 12:00:00';
    await connection.query("INSERT INTO contacts (id,nom_complet,type,solde) VALUES (2,'Fournisseur','Fournisseur',0)");
    await connection.query("INSERT INTO bons_charge (id,client_id,date_creation,montant_total,statut,created_by) VALUES (1,1,?,40,'Validé',1)", [at]);
    await connection.query("INSERT INTO charge_items (bon_charge_id,product_id,quantite,prix_achat,prix_unitaire,total) VALUES (1,1,1,40,40,40)");
    await connection.query("INSERT INTO bons_vehicule (id,date_creation,montant_total,statut,created_by) VALUES (1,?,25,'Validé',1)", [at]);
    // Credit notes and purchases made only of detail lines: empty until the lines are added.
    for (const sql of [
      "INSERT INTO bons_comptant (id,client_nom,date_creation,montant_total,statut,created_by) VALUES (1,'Passage',?,0,'Validé',1)",
      "INSERT INTO avoirs_client (id,client_id,date_creation,montant_total,statut,created_by) VALUES (1,1,?,0,'Validé',1)",
      "INSERT INTO avoirs_comptant (id,client_nom,date_creation,montant_total,statut,created_by) VALUES (9,'Passage',?,0,'Validé',1)",
      "INSERT INTO bons_commande (id,fournisseur_id,date_creation,montant_total,statut,created_by) VALUES (1,2,?,0,'Validé',1)",
      "INSERT INTO avoirs_fournisseur (id,fournisseur_id,date_creation,montant_total,statut,created_by) VALUES (1,2,?,0,'Validé',1)",
      "INSERT INTO bons_sortie (id,fournisseur_id,vendre_au_fournisseur,date_creation,montant_total,statut,created_by) VALUES (2,2,1,?,0,'Validé',1)",
    ]) await connection.query(sql, [at]);
    const figures = async () => {
      const day1 = await turnover();
      const sections = Object.fromEntries((await profit()).map(section => [section.type, section]));
      assert.equal(day1.totalChiffreAffaires, sections.CA_NET.total, 'summary and daily detail agree on the turnover');
      assert.equal(day1.totalChiffreAffairesAchat, sections.BENEFICIAIRE.total, 'and on the profit');
      assert.equal(day1.totalChiffreAchats, sections.ACHATS.total);
      return { sales: day1.totalChiffreAffairesSansCharges, charges: day1.totalCharges, purchases: day1.totalChiffreAchats,
        supplierSales: day1.totalVentesFournisseur, saleProfit: day1.totalChiffreAffairesAchat + day1.totalCharges,
        details: (await call('GET', `stats/details?mode=clients&dateFrom=${day}&dateTo=${day}`)).data.totals, sections };
    };
    const ledger = async (id, view) => (await call('GET', `contacts/${id}/history?ledger=${view}&all=true`)).data;
    const before = await figures();
    const clientBefore = (await ledger(1, 'client')).ledgerTotals;
    assert.equal(before.charges, 65);

    const amounts = { Sortie: 500, Comptant: 300, Avoir: 70, AvoirComptant: 20, Commande: 900, AvoirFournisseur: 60, Vehicule: 15 };
    const headers = { Sortie: 'bons_sortie', Comptant: 'bons_comptant', Avoir: 'avoirs_client', AvoirComptant: 'avoirs_comptant', Commande: 'bons_commande', AvoirFournisseur: 'avoirs_fournisseur', Vehicule: 'bons_vehicule' };
    const addLine = async (type, id, amount) => {
      await connection.query('INSERT INTO bon_free_lines (bon_type,bon_id,items_json) VALUES (?,?,?)', [type, id, JSON.stringify([{ line_mode: 'detail', product_id: null, designation: 'Saisie libre', quantite: 1, prix_unitaire: amount, total: amount }])]);
      await connection.query(`UPDATE ${headers[type]} SET montant_total=montant_total+? WHERE id=?`, [amount, id]);
    };
    for (const [type, amount] of Object.entries(amounts)) await addLine(type, type === 'AvoirComptant' ? 9 : 1, amount);
    await addLine('Sortie', 2, 110);
    await connection.query("INSERT INTO charge_items (bon_charge_id,product_id,designation_custom,quantite,prix_achat,prix_unitaire,total) VALUES (1,NULL,'Saisie libre',1,35,35,35)");
    await connection.query('UPDATE bons_charge SET montant_total=75');

    const after = await figures();
    assert.equal(after.sales, before.sales + 500 + 300 + 110 - 70 - 20, 'sales and credit notes');
    assert.equal(after.purchases, before.purchases + 900);
    assert.equal(after.supplierSales, before.supplierSales + 110);
    assert.equal(after.charges, before.charges + 35 + 15);
    assert.equal(after.saleProfit, before.saleProfit, 'the mouvement never moves');
    assert.equal(after.details.totalProfit, before.details.totalProfit - 35, 'only the charge itself');
    // The detailed statistics add every document and take charges off, as for product lines.
    assert.equal(after.details.totalMontant, before.details.totalMontant + 500 + 300 + 70 + 20 + 900 + 60 - 35);
    const sale = after.sections.CA_NET.calculs.find(bon => bon.bonNumero === 'SOR01');
    assert.deepEqual([sale.totalBon, sale.profitBon, sale.items.at(-1).designation, sale.items.at(-1).profit], [1500, 400, 'Saisie libre', 0]);

    // Client and supplier sheets: line shown, cumulative balance right on the line and at the end.
    const client = await ledger(1, 'client');
    assert.equal(client.ledgerTotals.finalSolde, 1470 - 70);
    assert.equal(client.ledgerTotals.totalBenefice, clientBefore.totalBenefice);
    const lines = client.sorties.find(bon => bon.id === 1).items;
    assert.deepEqual(lines.map(item => [item.line_mode ?? 'product', item.ledgerBalance, item.ledgerBenefice]), [['product', 1000, 400], ['detail', 1500, 0]]);
    assert.equal((await ledger(2, 'fournisseur')).ledgerTotals.finalSolde, 900 - 60 - 110);
    const plain = (await call('GET', 'contacts/1/history?page=last')).data;
    const rows = plain.productHistoryRows.filter(row => row.product_designation === 'Saisie libre');
    assert.ok(rows.length >= 2, JSON.stringify(Object.keys(plain)));
    assert.ok(rows.every(row => row.mouvement === 0 && row.benefice === 0));
    // This view also lists charge bons: 75 on top of the ledger.
    assert.equal(plain.productHistoryRows.at(-1).soldeCumulatif, -(1470 - 70 + 75));
    // The response middleware must not strip the balances already computed.
    assert.equal(await enrichBonFreeLines(connection, client), client);
    assert.equal(client.sorties.find(bon => bon.id === 1).items.at(-1).ledgerBalance, 1500);

    const [doc] = (await enrichBonFreeLines(connection, [{ type: 'Sortie', id: 1, statut: 'Validé', calc: { profitBon: 400 }, mouvement_calc: {}, items: [{ product_id: 1, quantite: 10, prix_unitaire: 100, cout_revient: 50 }] }]));
    assert.equal(doc.items.length, 2, 'the line stays on the bon');
    assert.equal(doc.calc.profitBon, 400);
    assert.equal(doc.mouvement_calc.profit, 500);
  } finally {
    Object.assign(pool, saved);
    if (server) await new Promise(resolve => server.close(resolve));
    await connection.query('USE `' + sourceDb + '`');
    await connection.query('DROP DATABASE IF EXISTS `' + fixture + '`');
    connection.release(); await pool.end();
  }
});
