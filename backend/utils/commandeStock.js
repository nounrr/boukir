import { applyStockDeltas, buildStockDeltaMaps, mergeStockDeltaMaps } from './stock.js';

// Commande quantities are entered in the selected unit; stock is stored in base units.
export async function buildCommandeStockDeltaMaps(connection, items = [], multiplier = 1, { bonId } = {}) {
  // A physical count replaces the effects of older purchases. Editing,
  // cancelling or deleting those documents must not move that counted stock.
  if (Number(bonId) > 0 && items.length) {
    const ids = [...new Set(items.map(item => Number(item.product_id)).filter(id => id > 0))];
    const [counted] = ids.length ? await connection.query(`SELECT DISTINCT b.product_id,b.variant_id
      FROM inventory_count_stock_baselines b
      JOIN inventory_count_stock_runs r ON r.id=b.run_id
      JOIN bons_commande bc ON bc.id=?
      WHERE b.product_id IN (?) AND bc.created_at <= r.applied_at`, [bonId, ids]) : [[]];
    const keys = new Set(counted.map(row => `${Number(row.product_id)}:${Number(row.variant_id || 0)}`));
    items = items.filter(item => !keys.has(`${Number(item.product_id)}:${Number(item.variant_id || 0)}`));
  }
  const unitIds = [...new Set(items.map((item) => Number(item?.unit_id))
    .filter((id) => Number.isInteger(id) && id > 0))];
  const units = unitIds.length
    ? (await connection.query('SELECT id, product_id, conversion_factor FROM product_units WHERE id IN (?)', [unitIds]))[0]
    : [];
  const unitById = new Map(units.map((unit) => [Number(unit.id), unit]));

  const baseUnitItems = items.map((item) => {
    const unit = unitById.get(Number(item?.unit_id));
    const factor = unit && Number(unit.product_id) === Number(item?.product_id)
      ? Number(unit.conversion_factor)
      : 1;
    return {
      ...item,
      quantite: Number(item?.quantite) * (Number.isFinite(factor) && factor > 0 ? factor : 1),
    };
  });
  return buildStockDeltaMaps(baseUnitItems, multiplier);
}

// Changing a purchase quantity changes its remaining lot by the delta. The
// already-consumed portion must never be put back by a metadata/quantity edit.
export async function updateRemainingCommandeSnapshots(connection, snapshots, previousItems, items, options = {}) {
  const deltas=await buildCommandeStockDeltaMaps(connection,items,+1,options);
  mergeStockDeltaMaps(deltas,await buildCommandeStockDeltaMaps(connection,previousItems,-1,options));
  const seen=new Set();
  for(const snapshot of snapshots){
    const key=`${snapshot.product_id}:${snapshot.variant_id || 0}`;
    if(seen.has(key))continue;
    seen.add(key);
    const delta=snapshot.variant_id ? deltas.variantDeltas.get(Number(snapshot.variant_id)) : deltas.productDeltas.get(Number(snapshot.product_id));
    if(delta)await connection.query('UPDATE product_snapshot SET quantite=quantite+? WHERE id=?',[delta,snapshot.id]);
  }
}

// A purchase (bon de commande) puts its goods in stock only once it is validated:
// "En attente" / "Brouillon" bons are orders, not goods on the shelf, and
// "Annulé" never counts. stock_applique records whether this bon's quantities
// are currently in the catalogue stock, so every status change moves the stock
// exactly once. NULL = bon created before this rule, when every non-cancelled
// bon was added to stock at creation.
export const COMMANDE_STOCK_STATUS = 'Validé';

export function commandeCountsInStock(statut) {
  return statut === COMMANDE_STOCK_STATUS;
}

export function commandeStockApplied(bon) {
  const flag = bon?.stock_applique;
  if (flag === null || flag === undefined) return bon?.statut !== 'Annulé';
  return Number(flag) === 1;
}

// DDL commits implicitly: call it outside any transaction (module load).
export async function ensureCommandeStockAppliedColumn(db) {
  const [cols] = await db.query("SHOW COLUMNS FROM bons_commande LIKE 'stock_applique'");
  if (Array.isArray(cols) && cols.length > 0) return;
  try {
    await db.query('ALTER TABLE bons_commande ADD COLUMN stock_applique TINYINT(1) NULL DEFAULT NULL AFTER statut');
  } catch (error) {
    if (error?.code !== 'ER_DUP_FIELDNAME') throw error; // added meanwhile by another caller
  }
}

// Bons created before this rule while pending ("En attente", "Brouillon") had
// their goods added to the catalogue stock at creation. Lists them with the
// quantities still counted, so the deploy can take them out (dry run first).
export async function findLegacyPendingCommandes(db) {
  const [bons] = await db.query(`SELECT id, statut, date_creation FROM bons_commande
    WHERE stock_applique IS NULL AND statut NOT IN ('Validé', 'Annulé') ORDER BY id`);
  if (!bons.length) return [];
  const [items] = await db.query(`SELECT bon_commande_id, product_id, variant_id, unit_id, quantite
    FROM commande_items WHERE bon_commande_id IN (?) ORDER BY id`, [bons.map((bon) => bon.id)]);
  return bons.map((bon) => ({ ...bon, items: items.filter((item) => Number(item.bon_commande_id) === Number(bon.id)) }));
}

// Inside the caller's transaction: takes each bon's goods out of the catalogue
// stock and marks it as not in stock, so validating it later adds them once.
export async function releaseLegacyPendingCommandes(connection, bons, employeeId = null) {
  for (const bon of bons) {
    const [[current]] = await connection.query('SELECT statut, stock_applique FROM bons_commande WHERE id = ? FOR UPDATE', [bon.id]);
    if (!current || current.stock_applique !== null || ['Validé', 'Annulé'].includes(current.statut)) continue;
    await applyStockDeltas(connection, await buildCommandeStockDeltaMaps(connection, bon.items, -1), employeeId);
    await connection.query('UPDATE bons_commande SET stock_applique = 0 WHERE id = ?', [bon.id]);
  }
}
