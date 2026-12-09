import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { stockSnapshotEligibilitySql } from './stockSnapshotEligibility.js';

test('cancelled and pending purchase snapshots never supply the latest stock price or quantity', () => {
  const db=new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE inventory_count_stock_baselines (snapshot_id INTEGER, product_id INTEGER, variant_id INTEGER);
      CREATE TABLE bons_commande (id INTEGER PRIMARY KEY,statut TEXT);
      CREATE TABLE product_snapshot (id INTEGER PRIMARY KEY,product_id INTEGER,variant_id INTEGER,bon_commande_id INTEGER,prix_achat REAL,quantite REAL,en_validation INTEGER,created_at TEXT);
      INSERT INTO bons_commande VALUES (3571,'Validé'),(5433,'Annulé'),(6000,'En attente');
      INSERT INTO product_snapshot VALUES
        (14009,6983,NULL,3571,405,3333,1,'2026-07-03'),
        (19235,6983,NULL,5433,0,6,0,'2026-11-02'),
        (19236,6983,NULL,5433,999,7,1,'2026-11-03'),
        (20001,7000,NULL,6000,50,4,0,'2026-11-04'),
        (20002,7001,NULL,NULL,60,2,1,'2026-11-04'),
        (20003,7002,NULL,99999,70,3,1,'2026-11-04'),
        (20004,6983,90,5433,0,8,0,'2026-11-04'),
        (20005,6983,90,3571,100,5,1,'2026-07-03');`);
    const where=stockSnapshotEligibilitySql('ps');
    const latest=db.prepare(`SELECT ps.* FROM product_snapshot ps WHERE ps.product_id=6983 AND ps.variant_id IS NULL AND ${where} ORDER BY created_at DESC,id DESC LIMIT 1`).get();
    assert.equal(latest.id,14009);assert.equal(latest.prix_achat,405);
    assert.equal(db.prepare(`SELECT SUM(ps.quantite) AS total FROM product_snapshot ps WHERE ps.product_id=6983 AND ps.variant_id IS NULL AND ${where}`).get().total,3333);
    const variant=db.prepare(`SELECT ps.id FROM product_snapshot ps WHERE ps.variant_id=90 AND ${where} ORDER BY created_at DESC,id DESC LIMIT 1`).get();
    assert.equal(variant.id,20005);
    assert.deepEqual(db.prepare(`SELECT ps.id FROM product_snapshot ps WHERE ${where} ORDER BY ps.id`).all().map(row=>row.id),[14009,20002,20003,20005],'the pending purchase lot 20001 waits for validation');
    db.exec("UPDATE bons_commande SET statut='Validé' WHERE id=6000");
    assert.equal(db.prepare(`SELECT COUNT(*) AS total FROM product_snapshot ps WHERE ps.bon_commande_id=6000 AND ${where}`).get().total,1,'validated: its lot counts');
    // Revalidation makes the retained lot usable again, without recreating it.
    db.exec("UPDATE bons_commande SET statut='Validé' WHERE id=5433");
    assert.equal(db.prepare(`SELECT COUNT(*) AS total FROM product_snapshot ps WHERE ps.bon_commande_id=5433 AND ${where}`).get().total,3);
  } finally {db.close();}
});

test('snapshot aliases are validated before building SQL',()=>{
  assert.match(stockSnapshotEligibilitySql('ps3'),/ps3\.bon_commande_id/);
  assert.throws(()=>stockSnapshotEligibilitySql('ps;DROP TABLE products'));
});
