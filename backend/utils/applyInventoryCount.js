import { countError } from './inventoryCounting.js';
import { stockSnapshotPriceEligibilitySql } from './stockSnapshotEligibility.js';
import { resolveStockDisplayPrices } from '../../shared/stockDisplayPrices.js';

const key = (product, variant) => `${product}:${variant ?? 0}`;
const prices = ['prix_achat', 'prix_vente', 'prix_vente_2', 'cout_revient',
  'cout_revient_pourcentage', 'prix_gros', 'prix_gros_pourcentage', 'prix_vente_pourcentage'];

export function buildCountStockPlan(products, variants, entries, averages, snapshots) {
  const totals = new Map();
  for (const entry of entries) {
    const id = key(entry.product_id, entry.variant_id);
    const quantity = Number(entry.quantity);
    if (!Number.isFinite(quantity) || quantity < 0) throw countError('Quantité de comptage invalide.');
    totals.set(id, Math.round(((totals.get(id) || 0) + quantity) * 1000) / 1000);
  }
  const averageMap = new Map(averages.map(row => [key(row.product_id, row.variant_id), row.average_cost]));
  const grouped = new Map();
  for (const row of snapshots) {
    const id = key(row.product_id, row.variant_id);
    if (!grouped.has(id)) grouped.set(id, []);
    grouped.get(id).push(row);
  }
  const parents = new Map(products.map(row => [Number(row.id), row]));
  const entities = [...products.map(row => ({ row, productId: row.id, variantId: null })),
    ...variants.map(row => ({ row, productId: row.product_id, variantId: row.id }))];
  const plan = entities.map(({ row, productId, variantId }) => {
    const id = key(productId, variantId), parent = parents.get(Number(productId));
    if (!parent) throw countError('Variante sans produit : reprise impossible.');
    const lots = grouped.get(id) || [], last = lots[0];
    const positive = lots.filter(lot => Number(lot.quantite) > 0);
    const uniform = positive.every(lot => ['prix_achat', 'prix_vente', 'prix_vente_2'].every(field => Number(lot[field]) === Number(positive[0][field])));
    const display = !last ? { mode: 'product' } : !positive.length ? { mode: 'last_snapshot', latest: last, data: last }
      : positive.length === 1 || uniform ? { mode: 'single_positive', latest: last, data: positive[0] }
        : { mode: 'multi_different', latest: last, rows: positive };
    const current = resolveStockDisplayPrices({ ...row, snapshot_display: display, cout_revient_moyen_snapshot: averageMap.get(id) ?? null });
    const cost = Number(current.cout_revient);
    if (!Number.isFinite(cost) || cost < 0) throw countError(`Coût moyen invalide pour ${id}.`);
    const values = Object.fromEntries(prices.map(field => [field, current[field] ?? last?.[field] ?? row[field] ?? parent[field] ?? null]));
    return { product_id: Number(productId), variant_id: variantId == null ? null : Number(variantId),
      quantity: totals.get(id) ?? 0, counted: totals.has(id), ...values, cout_revient: cost };
  });
  const known = new Set(plan.map(row => key(row.product_id, row.variant_id)));
  for (const id of totals.keys()) if (!known.has(id)) throw countError(`Produit compté disparu (${id}) : reprise impossible.`);
  return plan;
}

// Run only with all writers (API, workers, imports) stopped. Row locks also
// serialize counting edits; a backup failure aborts before the first stock write.
export async function applyLatestInventoryCount(db, { apply = false, backup } = {}) {
  if (apply && typeof backup !== 'function') throw new Error('Sauvegarde obligatoire.');
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [[session]] = await connection.query('SELECT * FROM inventory_count_sessions ORDER BY id DESC LIMIT 1 FOR UPDATE');
    if (!session) throw countError('Aucun comptage disponible.');
    const [[previous]] = await connection.query('SELECT id FROM inventory_count_stock_runs WHERE session_id = ?', [session.id]);
    if (previous) throw countError('Ce comptage a déjà été appliqué.', 409);
    const [entries] = await connection.query('SELECT * FROM inventory_count_entries WHERE session_id = ? ORDER BY id FOR UPDATE', [session.id]);
    if (!entries.length) throw countError('Le dernier comptage est vide : reprise refusée.');
    const [products] = await connection.query('SELECT * FROM products ORDER BY id FOR UPDATE');
    const [variants] = await connection.query('SELECT * FROM product_variants ORDER BY id FOR UPDATE');
    const [snapshots] = await connection.query('SELECT * FROM product_snapshot ORDER BY id FOR UPDATE');
    const [eligible] = await connection.query(`SELECT ps.* FROM product_snapshot ps WHERE ${stockSnapshotPriceEligibilitySql('ps')} ORDER BY ps.created_at DESC, ps.id DESC`);
    const [averages] = await connection.query(`SELECT ps.product_id, ps.variant_id,
      SUM(ci.cout_revient * ci.quantite) / NULLIF(SUM(ci.quantite), 0) AS average_cost
      FROM product_snapshot ps JOIN inventory_cost_quantities ci ON ci.product_snapshot_id = ps.id
      WHERE ${stockSnapshotPriceEligibilitySql('ps')} AND ci.quantite <> 0 AND ps.cout_revient IS NOT NULL
      GROUP BY ps.product_id, ps.variant_id`);
    const plan = buildCountStockPlan(products, variants, entries, averages, eligible);
    const result = { session_id: Number(session.id), title: session.title, entities: plan.length,
      counted: plan.filter(row => row.counted).length, uncounted_zero: plan.filter(row => !row.counted).length,
      total_quantity: Math.round(plan.reduce((sum, row) => sum + row.quantity, 0) * 1000) / 1000 };
    if (!apply) { await connection.rollback(); return { ...result, applied: false, plan }; }
    const [oldBaselines] = await connection.query('SELECT * FROM inventory_count_stock_baselines ORDER BY snapshot_id');
    await backup({ session, entries, products, variants, snapshots, baselines: oldBaselines, plan });
    const [run] = await connection.query('INSERT INTO inventory_count_stock_runs (session_id) VALUES (?)', [session.id]);
    await connection.query('UPDATE product_snapshot SET quantite = 0');
    await connection.query('UPDATE products SET quantite = 0');
    await connection.query('UPDATE product_variants SET stock_quantity = 0');
    for (const item of plan) {
      if (item.variant_id == null) await connection.query('UPDATE products SET quantite = ?, cout_revient = ? WHERE id = ?', [item.quantity, item.cout_revient, item.product_id]);
      else await connection.query('UPDATE product_variants SET stock_quantity = ?, cout_revient = ? WHERE id = ?', [item.quantity, item.cout_revient, item.variant_id]);
      const [lot] = await connection.query(`INSERT INTO product_snapshot
        (product_id, variant_id, ${prices.join(', ')}, quantite, bon_commande_id, en_validation)
        VALUES (${Array(2 + prices.length + 1).fill('?').join(', ')}, NULL, 1)`,
        [item.product_id, item.variant_id, ...prices.map(field => item[field]), item.quantity]);
      await connection.query(`INSERT INTO inventory_count_stock_baselines
        (snapshot_id, run_id, product_id, variant_id, quantity, average_cost) VALUES (?, ?, ?, ?, ?, ?)`,
        [lot.insertId, run.insertId, item.product_id, item.variant_id, item.quantity, item.cout_revient]);
    }
    await connection.query('UPDATE inventory_count_sessions SET is_closed = 1, closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP) WHERE id = ?', [session.id]);
    const [[mismatch]] = await connection.query(`SELECT COUNT(*) AS n FROM inventory_count_stock_baselines b
      JOIN product_snapshot ps ON ps.id = b.snapshot_id JOIN products p ON p.id = b.product_id
      LEFT JOIN product_variants v ON v.id = b.variant_id
      WHERE b.run_id = ? AND (ps.quantite <> b.quantity OR
        CASE WHEN b.variant_id IS NULL THEN p.quantite ELSE v.stock_quantity END <> b.quantity)`, [run.insertId]);
    if (Number(mismatch.n)) throw new Error('Contrôle du stock après reprise échoué.');
    await connection.commit();
    return { ...result, applied: true, run_id: run.insertId };
  } catch (error) { await connection.rollback(); throw error; }
  finally { connection.release(); }
}
