import dotenv from 'dotenv';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });
dotenv.config({ path: new URL('../../.env', import.meta.url), quiet: true });
const { default: pool } = await import('../db/pool.js');

// PV3 is derived from PV2, exactly as in shared/salePrice3.js.
// A missing or nonpositive selling price does not cap the wholesale price.
const targetPrice = `LEAST(
  ROUND(COALESCE(t.prix_achat, 0) * 1.15, 6),
  COALESCE(CASE WHEN t.prix_vente > 0 THEN t.prix_vente END, ROUND(COALESCE(t.prix_achat, 0) * 1.15, 6)),
  COALESCE(CASE WHEN t.prix_vente_2 > 0 THEN t.prix_vente_2 END, ROUND(COALESCE(t.prix_achat, 0) * 1.15, 6)),
  COALESCE(CASE WHEN ROUND(t.prix_vente_2 * 0.97, 6) > 0 THEN ROUND(t.prix_vente_2 * 0.97, 6) END, ROUND(COALESCE(t.prix_achat, 0) * 1.15, 6))
)`;
const targetPercentage = `CASE WHEN t.prix_achat > 0 THEN ROUND(((${targetPrice}) / t.prix_achat - 1) * 100, 2) ELSE 0 END`;
const scopes = [
  { table: 'products', from: 'products t', where: 'COALESCE(t.est_service, 0) = 0' },
  { table: 'product_variants', from: 'product_variants t JOIN products p ON p.id = t.product_id', where: 'COALESCE(p.est_service, 0) = 0' },
  { table: 'product_snapshot', from: 'product_snapshot t JOIN products p ON p.id = t.product_id', where: 'COALESCE(p.est_service, 0) = 0' },
];

const apply = process.argv.includes('--apply');
const connection = await pool.getConnection();
try {
  const [[database]] = await connection.query('SELECT DATABASE() AS name, @@hostname AS server');
  const expectedDatabase = process.argv.find(arg => arg.startsWith('--expected-database='))?.split('=')[1];
  if (expectedDatabase && database.name !== expectedDatabase) throw new Error(`Expected database ${expectedDatabase}, connected to ${database.name}`);
  await connection.beginTransaction();
  const backup = { database, created_at: new Date().toISOString(), rule: 'min(PA * 1.15, positive PV1, PV2, PV3); PV3 = ROUND(PV2 * 0.97, 6)', tables: {} };
  const summary = {};
  for (const scope of scopes) {
    const [rows] = await connection.query(`SELECT t.id, t.prix_achat, t.prix_vente, t.prix_vente_2,
      t.prix_gros, t.prix_gros_pourcentage, ${targetPrice} AS new_prix_gros,
      ${targetPercentage} AS new_percentage
      FROM ${scope.from} WHERE ${scope.where}${apply ? ' FOR UPDATE' : ''}`);
    backup.tables[scope.table] = rows;
    summary[scope.table] = {
      total: rows.length,
      changed: rows.filter(row => Number(row.prix_gros) !== Number(row.new_prix_gros) || Number(row.prix_gros_pourcentage) !== Number(row.new_percentage)).length,
      capped: rows.filter(row => Number(row.new_prix_gros) < Number(row.prix_achat) * 1.15 - 0.000001).length,
      below_purchase: rows.filter(row => Number(row.new_prix_gros) < Number(row.prix_achat)).length,
    };
  }
  let backupPath = null;
  if (apply) {
    const directory = new URL('../../output/wholesale-prices/', import.meta.url);
    await mkdir(directory, { recursive: true });
    backupPath = fileURLToPath(new URL(`before-${Date.now()}.json`, directory));
    await writeFile(backupPath, JSON.stringify(backup, null, 2), { flag: 'wx', mode: 0o600 });
    for (const scope of scopes) {
      await connection.query(`UPDATE ${scope.from}
        SET t.prix_gros_pourcentage = ${targetPercentage}, t.prix_gros = ${targetPrice}
        WHERE ${scope.where}`);
      const [[check]] = await connection.query(`SELECT COUNT(*) AS mismatches FROM ${scope.from}
        WHERE ${scope.where} AND (NOT (t.prix_gros <=> ${targetPrice}) OR NOT (t.prix_gros_pourcentage <=> ${targetPercentage}))`);
      if (Number(check.mismatches) !== 0) throw new Error(`Verification failed for ${scope.table}: ${check.mismatches} mismatches`);
    }
    await connection.commit();
  } else {
    await connection.rollback();
  }
  console.log(JSON.stringify({ mode: apply ? 'applied' : 'preview', database, backupPath, summary }, null, 2));
} catch (error) {
  await connection.rollback();
  console.error(error.message);
  process.exitCode = 1;
} finally {
  connection.release();
  await pool.end();
}
