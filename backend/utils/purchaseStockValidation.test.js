import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { stockSnapshotEligibilitySql, stockSnapshotPriceEligibilitySql } from './stockSnapshotEligibility.js';

test('pending purchase quantities, price references and weighted costs all wait for validation', () => {
  const db=new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE bons_commande(id INTEGER PRIMARY KEY,statut TEXT);
      CREATE TABLE product_snapshot(id INTEGER PRIMARY KEY,product_id INTEGER,variant_id INTEGER,bon_commande_id INTEGER,en_validation INTEGER,quantite REAL,cout_revient REAL,prix_achat REAL);
      CREATE TABLE commande_items(product_snapshot_id INTEGER,product_id INTEGER,unit_id INTEGER,quantite REAL);
      CREATE TABLE product_units(id INTEGER,product_id INTEGER,conversion_factor REAL);
      CREATE TABLE inventory_count_stock_baselines(snapshot_id INTEGER,product_id INTEGER,variant_id INTEGER,quantity REAL,average_cost REAL);
      INSERT INTO bons_commande VALUES(1,'Validé'),(2,'En attente'),(3,'Brouillon'),(4,'Annulé');
      INSERT INTO product_snapshot VALUES
        (10,1,NULL,NULL,1,100,10,9),
        (11,1,NULL,1,1,10,20,18),
        (12,1,NULL,2,0,20,100,90),
        (13,1,7,3,0,24,80,70),
        (14,1,NULL,4,0,999,999,999),
        (9,1,7,NULL,1,12,30,25);
      INSERT INTO inventory_count_stock_baselines VALUES(10,1,NULL,100,10),(9,1,7,12,30);
      INSERT INTO product_units VALUES(5,1,12);
      INSERT INTO commande_items VALUES(11,1,NULL,10),(12,1,NULL,20),(13,1,5,2),(14,1,NULL,999);`);
    const migration=readFileSync(new URL('../migrations/2026-12-07-purchase-cost-validation.sql',import.meta.url),'utf8')
      .replace('CREATE OR REPLACE VIEW','CREATE VIEW').replaceAll('<=>','IS');
    db.exec(migration);
    const quantity=()=>db.prepare(`SELECT SUM(ps.quantite) AS n FROM product_snapshot ps WHERE ps.product_id=1 AND ps.variant_id IS NULL AND ${stockSnapshotEligibilitySql()}`).get().n;
    const priceRows=()=>db.prepare(`SELECT ps.id FROM product_snapshot ps WHERE ps.product_id=1 AND ps.variant_id IS NULL AND ${stockSnapshotPriceEligibilitySql()} ORDER BY ps.id`).all().map(row=>row.id);
    const cost=variant=>db.prepare(`SELECT SUM(c.quantite*c.cout_revient)/SUM(c.quantite) AS n FROM inventory_cost_quantities c JOIN product_snapshot ps ON ps.id=c.product_snapshot_id WHERE ps.product_id=1 AND ps.variant_id IS ?`).get(variant).n;
    assert.equal(quantity(),110); // The pending bon 2 counts in stock only once validated.
    assert.deepEqual(priceRows(),[10,11]);
    assert.equal(cost(null),1200/110);
    assert.equal(cost(7),30);
    // Bon status and snapshot validation must both agree. Neither can activate prices alone.
    db.exec('UPDATE product_snapshot SET en_validation=1 WHERE id=12');
    assert.equal(cost(null),1200/110);assert.deepEqual(priceRows(),[10,11]);
    db.exec("UPDATE bons_commande SET statut='Validé' WHERE id=2");
    assert.equal(quantity(),130);assert.equal(cost(null),3200/130);assert.deepEqual(priceRows(),[10,11,12]);
    // Repeating validation does not increase quantities a second time.
    db.exec("UPDATE bons_commande SET statut='Validé' WHERE id=2");assert.equal(quantity(),130);
    db.exec("UPDATE bons_commande SET statut='Annulé' WHERE id=2");
    assert.equal(quantity(),110);assert.equal(cost(null),1200/110);
    // Variant purchases preserve unit conversion and never enter the parent average.
    db.exec("UPDATE bons_commande SET statut='Validé' WHERE id=3; UPDATE product_snapshot SET en_validation=1 WHERE id=13;");
    assert.equal(cost(7),(12*30+24*80)/36);assert.equal(cost(null),1200/110);
    db.exec('UPDATE product_snapshot SET quantite=0 WHERE id IN (10,9)');
    assert.equal(cost(null),1200/110); // Inventory weights remain fixed after consumption.
    assert.throws(()=>stockSnapshotPriceEligibilitySql('ps;DELETE FROM products'));
  } finally {db.close();}
});
