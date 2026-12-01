import test from 'node:test';
import assert from 'node:assert/strict';
import { historyItemPurchasePriceExpr } from './historyPurchasePrice.js';

test('purchase context uses snapshot, variant and product in document units', {skip: process.env.RUN_DB_TESTS !== '1'}, async () => {
 const {default:pool}=await import('../db/pool.js');
 try {
  const sql=`WITH
   products AS (SELECT 1 id, 99 prix_achat, 0 est_service),
   product_variants AS (SELECT 2 id, 1 product_id, 7 prix_achat),
   product_units AS (SELECT 3 id, 1 product_id, 100 conversion_factor UNION ALL SELECT 4, 9, 1000),
   snapshots AS (SELECT 1 id, 1 product_id, 2 variant_id, 6 prix_achat UNION ALL SELECT 2,1,2,0 UNION ALL SELECT 3,9,2,999),
   items AS (SELECT 1 id,1 product_id,2 variant_id,3 unit_id,1 product_snapshot_id,600 expected
    UNION ALL SELECT 2,1,2,NULL,NULL,7
    UNION ALL SELECT 3,1,NULL,NULL,NULL,99
    UNION ALL SELECT 4,1,2,NULL,2,0
    UNION ALL SELECT 5,1,2,4,1,6
    UNION ALL SELECT 6,1,2,NULL,3,7)
   SELECT si.id,si.expected,${historyItemPurchasePriceExpr('si')} actual
   FROM items si JOIN products p ON p.id=si.product_id
   LEFT JOIN snapshots ps ON ps.id=si.product_snapshot_id`;
  const [rows]=await pool.query(sql);
  assert.equal(rows.length,6);
  for(const row of rows) assert.equal(Number(row.actual),Number(row.expected),'case '+row.id);
 } finally {await pool.end();}
});
