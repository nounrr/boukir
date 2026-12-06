import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import pool from '../db/pool.js';
import { applyLatestInventoryCount } from '../utils/applyInventoryCount.js';

const args = new Set(process.argv.slice(2));
try {
  for (const arg of args) if (!['--apply', '--maintenance-confirmed'].includes(arg)) throw new Error(`Argument inconnu : ${arg}`);
  const apply = args.has('--apply');
  if (apply && !args.has('--maintenance-confirmed')) throw new Error('Arrêter API, workers et imports puis ajouter --maintenance-confirmed.');
  let backupPath;
  const result = await applyLatestInventoryCount(pool, { apply, backup: async data => {
    const directory = path.resolve('outputs/inventory-count-stock');
    await fs.mkdir(directory, { recursive: true });
    backupPath = path.join(directory, `before-count-${data.session.id}-${Date.now()}.json`);
    const file = await fs.open(backupPath, 'wx', 0o600);
    try { await file.writeFile(JSON.stringify(data, null, 2)); await file.sync(); } finally { await file.close(); }
  } });
  const { plan, ...summary } = result;
  if (plan) {
    const previewPath = path.resolve('outputs/inventory-count-stock-preview.json');
    await fs.mkdir(path.dirname(previewPath), { recursive: true });
    await fs.writeFile(previewPath, JSON.stringify(result, null, 2));
    summary.preview = previewPath;
  }
  console.log(JSON.stringify({ ...summary, backup: backupPath }, null, 2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { await pool.end(); }
