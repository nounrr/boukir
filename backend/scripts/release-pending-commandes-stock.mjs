// Bons de commande now put their goods in stock only once validated. Bons that
// were still pending ("En attente", "Brouillon") when this rule was deployed had
// their goods added to the catalogue stock at creation: this script takes them
// out, so validating such a bon later adds its goods once, and the stock no
// longer counts goods that have not been received.
//
// Dry run (changes nothing, lists every bon and the stock before → after):
//   node scripts/release-pending-commandes-stock.mjs
// Apply:
//   node scripts/release-pending-commandes-stock.mjs --apply
//
// A second run finds nothing: each released bon is marked stock_applique = 0.
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';
import { ensureCommandeStockAppliedColumn, findLegacyPendingCommandes, releaseLegacyPendingCommandes, buildCommandeStockDeltaMaps } from '../utils/commandeStock.js';
import { mergeStockDeltaMaps, buildStockDeltaMaps } from '../utils/stock.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });
const { default: pool } = await import('../db/pool.js');
const apply = process.argv.includes('--apply');

const connection = await pool.getConnection();
try {
  await ensureCommandeStockAppliedColumn(connection);
  const bons = await findLegacyPendingCommandes(connection);
  const [[{ db }]] = await connection.query('SELECT DATABASE() db');
  console.log(`Base : ${db} — ${bons.length} bon(s) de commande en attente comptés dans le stock`);
  const total = buildStockDeltaMaps([], 1);
  for (const bon of bons) {
    console.log(`  CMD${String(bon.id).padStart(2, '0')} · ${bon.statut} · ${bon.items.length} ligne(s)`);
    mergeStockDeltaMaps(total, await buildCommandeStockDeltaMaps(connection, bon.items, -1));
  }
  const productIds = [...total.productDeltas.keys()];
  if (productIds.length) {
    const [rows] = await connection.query('SELECT id, designation, quantite, base_unit FROM products WHERE id IN (?) ORDER BY id', [productIds]);
    console.log('\nQuantité catalogue des produits : avant → après');
    for (const row of rows) {
      const delta = total.productDeltas.get(Number(row.id));
      console.log(`  ${row.id} · ${row.designation} : ${Number(row.quantite)} → ${Number((Number(row.quantite) + delta).toFixed(6))} ${row.base_unit || ''}`);
    }
  }
  if (total.variantDeltas.size) console.log(`\nVariantes concernées : ${total.variantDeltas.size}`);
  if (!apply) {
    console.log('\nSimulation : rien n\'a été modifié. Relancez avec --apply pour appliquer.');
  } else if (bons.length) {
    await connection.beginTransaction();
    await releaseLegacyPendingCommandes(connection, bons);
    await connection.commit();
    console.log(`\nAppliqué : ${bons.length} bon(s) retiré(s) du stock jusqu'à leur validation.`);
  }
} catch (error) {
  try { await connection.rollback(); } catch {}
  console.error('Échec, rien n\'a été modifié :', error?.sqlMessage || error?.message || error);
  process.exitCode = 1;
} finally {
  connection.release();
  await pool.end();
}
