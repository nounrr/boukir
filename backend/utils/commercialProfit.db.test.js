import test from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db/pool.js';
import { ensureCommercialProfitSchema, saveCommercialProfitPrices, loadCommercialProfitPrices, commercialProfitOwner, getCommercialProfitReport } from './commercialProfit.js';

test('commercial commissions keep historical bases and units, reverse returns, and exclude cancelled bons',
  { skip: process.env.RUN_STOCK_DB_TESTS !== '1', timeout: 180000 }, async () => {
  const c = await pool.getConnection();const [[{ source }]] = await c.query('SELECT DATABASE() source');
  assert.match(source, /^[a-zA-Z0-9_]+$/);assert.doesNotMatch(source, /prod/i);
  const fixture = 'boukir_commercial_profit_test_' + Date.now();let created = false;
  try {
    await c.query('CREATE DATABASE `' + fixture + '`');created = true;await c.query('USE `' + fixture + '`');
    await c.query('CREATE TABLE employees (id INT PRIMARY KEY,role VARCHAR(30),nom_complet VARCHAR(80))');
    await c.query('CREATE TABLE products (id INT PRIMARY KEY,designation VARCHAR(80),prix_achat DECIMAL(24,12),base_unit VARCHAR(20))');
    await c.query('CREATE TABLE product_variants (id INT PRIMARY KEY,product_id INT,variant_name VARCHAR(80),prix_achat DECIMAL(24,12))');
    await c.query('CREATE TABLE product_units (id INT PRIMARY KEY,product_id INT,unit_name VARCHAR(30),conversion_factor DECIMAL(24,12),is_default INT)');
    const specs=[['Sortie','bons_sortie','sortie_items','bon_sortie_id'],['Comptant','bons_comptant','comptant_items','bon_comptant_id'],['Avoir','avoirs_client','avoir_client_items','avoir_client_id'],['AvoirComptant','avoirs_comptant','avoir_comptant_items','avoir_comptant_id']];
    for (const [, header, items, fk] of specs) {
      await c.query(`CREATE TABLE ${header} (id INT PRIMARY KEY,created_by INT,date_creation DATETIME,statut VARCHAR(30)${header==='bons_sortie'?',is_commercial INT,commercial_id INT':''})`);
      await c.query(`CREATE TABLE ${items} (id INT AUTO_INCREMENT PRIMARY KEY,${fk} INT,product_id INT,variant_id INT,unit_id INT,quantite DECIMAL(24,12),prix_unitaire DECIMAL(24,12),total DECIMAL(24,12),remise_pourcentage DECIMAL(12,6) DEFAULT 0,remise_montant DECIMAL(12,6) DEFAULT 0)`);
    }
    await ensureCommercialProfitSchema(c);
    await c.query("INSERT INTO employees VALUES (1,'PDG','Direction'),(11,'Commercial','Commercial A'),(12,'Commercial','Commercial B')");
    await c.query("INSERT INTO products VALUES (1,'Produit A',100,'sac'),(2,'Produit B',50,'u'),(3,'Sans référence',NULL,'u')");
    await c.query("INSERT INTO product_variants VALUES (9,2,'Variante',80)");
    await c.query("INSERT INTO product_units VALUES (3,1,'kg',0.01,0),(4,1,'sac',99,1)");
    const add = async (kind,id,product,quantity,unitPrice,{ owner=11,variant=null,unit=null,total=quantity*unitPrice }={}) => {
      const [,header,items,fk]=specs.find(row=>row[0]===kind);
      await c.query(`INSERT INTO ${header} (id,created_by,date_creation,statut${kind==='Sortie'?',is_commercial,commercial_id':''}) VALUES (?,?,'2026-12-11 12:00:00','En attente'${kind==='Sortie'?',1,?':''})`,[id,owner,...(kind==='Sortie'?[owner]:[])]);
      await c.query(`INSERT INTO ${items} (${fk},product_id,variant_id,unit_id,quantite,prix_unitaire,total) VALUES (?,?,?,?,?,?,?)`,[id,product,variant,unit,quantity,unitPrice,total]);
      await c.beginTransaction();await saveCommercialProfitPrices(c,kind,id);await c.commit();
    };
    await add('Sortie',1,1,2,120);
    await add('Sortie',2,1,3,1.2,{owner:12,unit:3});
    await add('Sortie',3,1,2,105);
    await add('Comptant',1,2,2,95,{variant:9});
    await add('Sortie',4,1,1,120,{total:100});
    let report=await getCommercialProfitReport(c);
    assert.equal(report.summary.commission,5.51);assert.equal(report.summary.negative_count,2);
    assert.equal(report.lines.find(l=>l.type==='Comptant').commission,3.44);
    assert.equal(report.lines.find(l=>l.numero==='BCL03').minimum_price,108);
    assert.equal((await getCommercialProfitReport(c,{commercialId:12})).summary.commission,0.07);
    await c.query('UPDATE products SET prix_achat=200 WHERE id=1');
    await c.query('UPDATE product_units SET conversion_factor=0.02 WHERE id=3');
    report=await getCommercialProfitReport(c);
    assert.equal(report.lines.find(l=>l.numero==='BCL01').commission,4.8,'catalogue price changes cannot change earned line reference');
    assert.equal(report.lines.find(l=>l.numero==='BCL02').minimum_price,1.08,'original unit conversion is frozen');
    let previous=await loadCommercialProfitPrices(c,'Sortie',1);
    await c.beginTransaction();await c.query('DELETE FROM sortie_items WHERE bon_sortie_id=1');
    await c.query('INSERT INTO sortie_items (bon_sortie_id,product_id,quantite,prix_unitaire,total) VALUES (1,1,3,125,375)');
    await saveCommercialProfitPrices(c,'Sortie',1,previous);await c.commit();
    report=await getCommercialProfitReport(c);assert.equal(report.lines.find(l=>l.numero==='BCL01').commission,10.2);
    previous=await loadCommercialProfitPrices(c,'Sortie',1);
    await c.beginTransaction();await c.query('DELETE FROM sortie_items WHERE bon_sortie_id=1');
    await c.query('INSERT INTO sortie_items (bon_sortie_id,product_id,unit_id,quantite,prix_unitaire,total) VALUES (1,1,3,3,2.5,7.5)');
    await saveCommercialProfitPrices(c,'Sortie',1,previous);await c.commit();
    report=await getCommercialProfitReport(c);assert.equal(report.lines.find(l=>l.numero==='BCL01').minimum_price,2.16);assert.equal(report.lines.find(l=>l.numero==='BCL01').commission,0.2);
    // The PDG returns a commercial's sale: preserve ownership and its original floor.
    previous=await loadCommercialProfitPrices(c,'Sortie',1);
    await c.query("INSERT INTO avoirs_client (id,created_by,date_creation,statut,bon_origine_id,bon_origine_type) VALUES (1,1,'2026-12-11 13:00:00','En attente',1,'sortie')");
    await c.query('INSERT INTO avoir_client_items (avoir_client_id,product_id,unit_id,quantite,prix_unitaire,total) VALUES (1,1,3,3,2.5,7.5)');
    await saveCommercialProfitPrices(c,'Avoir',1,previous,await commercialProfitOwner(c,'Sortie',1));
    await c.query("UPDATE bons_sortie SET statut='Avoir' WHERE id=1");
    report=await getCommercialProfitReport(c);
    const returned=report.lines.find(l=>l.type==='Avoir');assert.equal(returned.commercial_id,11);assert.equal(returned.commission,-0.2);assert.equal(returned.below_minimum,false);
    await c.query('UPDATE bons_sortie SET commercial_id=12 WHERE id=1');
    report=await getCommercialProfitReport(c);
    assert.equal(report.lines.find(l=>l.type==='Avoir').commercial_id,12,'a linked return follows the owner of the source sale');
    await c.query("UPDATE bons_sortie SET statut='Annulé' WHERE id=1");
    report=await getCommercialProfitReport(c);assert.ok(!report.lines.some(l=>(l.type==='Sortie'&&l.bon_id===1)||l.type==='Avoir'),'cancelled source and its linked return cancel each other once');
    await c.query('DELETE FROM bons_sortie WHERE id=1');
    report=await getCommercialProfitReport(c);assert.ok(!report.lines.some(l=>l.type==='Avoir'),'deleted source cannot leave a phantom negative commission');
    // Old lines remain estimates; a metadata edit must never pretend a historical price was captured.
    await c.query("INSERT INTO bons_sortie VALUES (5,11,'2026-12-10','En attente',1,11)");
    await c.query('INSERT INTO sortie_items (bon_sortie_id,product_id,quantite,prix_unitaire,total) VALUES (5,1,1,220,220)');
    previous=await loadCommercialProfitPrices(c,'Sortie',5);await saveCommercialProfitPrices(c,'Sortie',5,previous);
    report=await getCommercialProfitReport(c);assert.equal(report.lines.find(l=>l.numero==='BCL05').frozen_reference,false);
    await add('Sortie',6,3,1,10);report=await getCommercialProfitReport(c);assert.equal(report.summary.missing_base_count,1);
    const alerts=await getCommercialProfitReport(c,{alertsOnly:true,limit:1});assert.equal(alerts.lines.length,1);assert.ok(alerts.lines[0].below_minimum);assert.equal(alerts.total,2);
    await add('Sortie',7,2,1,86.425,{variant:9,total:86.43});
    await c.query('INSERT INTO sortie_items (bon_sortie_id,product_id,variant_id,quantite,prix_unitaire,total) VALUES (7,2,9,1,86.425,86.43)');
    await saveCommercialProfitPrices(c,'Sortie',7);
    report=await getCommercialProfitReport(c);
    const split=report.lines.filter(line=>line.numero==='BCL07');assert.equal(split.length,1,'FIFO allocations are one economic product line');
    assert.equal(split[0].quantity,2);assert.equal(split[0].source_line_count,2);assert.equal(split[0].commission,0.01,'round once per product, not twice per lot');
    console.log('COMMERCIAL_PROFIT_DB_PASSED');
  } finally {
    await c.rollback().catch(()=>{});await c.query('USE `'+source+'`');if(created)await c.query('DROP DATABASE `'+fixture+'`');c.release();await pool.end();
  }
});
