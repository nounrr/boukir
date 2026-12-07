// Gives back the stock taken by lines typed in another unit (ML, m², KG…)
// before the server converted them (3 ML used to take 3 rolls, not 0.06).
//
// Dry run (changes nothing, lists every line and the stock before → after):
//   node scripts/fix-unit-stock-lines.mjs --since="2026-12-07 00:00:00" --until="2026-12-08 20:00:00"
// Apply:
//   node scripts/fix-unit-stock-lines.mjs --since="..." --until="..." --apply
//
// --since: lots created from this time are repaired (the stock reset by the count).
// --until: the moment the converting server was deployed; later bons are already right.
// Run it right after the deploy, before anyone edits or cancels an older bon.
// Each repaired line is logged in stock_unit_repair_log: a second run skips it.
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';
import { findUnitStockRepairs, applyUnitStockRepairs, ensureUnitStockRepairLog } from '../utils/unitStockRepair.js';
import { stockSnapshotEligibilitySql } from '../utils/stockSnapshotEligibility.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });
const { default: pool } = await import('../db/pool.js');

const arg = (name) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const since = arg('since');
const until = arg('until');
const apply = process.argv.includes('--apply');
const dateLike = /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/;
if (!dateLike.test(since || '') || !dateLike.test(until || '')) {
  console.error('Usage: --since="YYYY-MM-DD HH:MM:SS" --until="YYYY-MM-DD HH:MM:SS" [--apply]');
  process.exit(1);
}

const displayedStock = async (connection, productIds) => {
  if (!productIds.length) return new Map();
  const [rows] = await connection.query(`SELECT p.id, p.designation, p.base_unit,
      (SELECT SUM(ps.quantite) FROM product_snapshot ps WHERE ps.product_id = p.id AND ${stockSnapshotEligibilitySql('ps')}) stock
    FROM products p WHERE p.id IN (?)`, [productIds]);
  return new Map(rows.map((row) => [Number(row.id), row]));
};

const connection = await pool.getConnection();
try {
  const [[{ db }]] = await connection.query('SELECT DATABASE() db');
  console.log(`Database: ${db} · lots since ${since} · bons before ${until} · ${apply ? 'APPLY' : 'dry run'}`);
  if (apply) await ensureUnitStockRepairLog(connection);
  await connection.beginTransaction();
  const repairs = await findUnitStockRepairs(connection, { since, until });
  const productIds = [...new Set(repairs.map((repair) => repair.product_id))];
  const before = await displayedStock(connection, productIds);
  for (const repair of repairs) {
    console.log(`${repair.type} #${repair.bon_id} [${repair.statut}] produit ${repair.product_id}: ${repair.quantite} ${repair.unit_name} × ${repair.factor} → lot ${repair.product_snapshot_id} ${repair.correction > 0 ? '+' : ''}${repair.correction}`);
  }
  if (!repairs.length) console.log('Nothing to repair.');
  const lotDelta = new Map();
  for (const repair of repairs) {
    // Only lots counted in the Stock page change the displayed stock.
    lotDelta.set(repair.product_id, (lotDelta.get(repair.product_id) || 0) + repair.correction);
  }
  if (repairs.length) {
    console.log('\nStock affiché (unité de base) avant → après :');
    for (const id of productIds) {
      const row = before.get(id);
      const now = Number(row?.stock ?? 0);
      console.log(`  ${id} ${row?.designation} : ${now} → ${Number((now + lotDelta.get(id)).toFixed(6))} ${row?.base_unit || ''}`);
    }
  }
  if (apply && repairs.length) {
    const result = await applyUnitStockRepairs(connection, repairs);
    await connection.commit();
    console.log(`\nApplied: ${result.lines} lines, ${result.lots} lots, ${result.products} products, ${result.variants} variants.`);
  } else {
    await connection.rollback();
    if (repairs.length) console.log('\nDry run: nothing written. Add --apply to save.');
  }
} catch (error) {
  await connection.rollback().catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  connection.release();
  await pool.end();
}
