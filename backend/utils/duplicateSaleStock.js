import { stockSnapshotEligibilitySql } from './stockSnapshotEligibility.js';
import { loadReviewCatalog } from './purchasePriceReviews.js';

async function duplicateBaseItems(connection,items,sourceType) {
  if (sourceType !== 'Commande') return items;
  const ids=[...new Set(items.map(item=>Number(item.unit_id)).filter(id=>id>0))];
  if (!ids.length) return items;
  const [units]=await connection.query('SELECT id,product_id,conversion_factor FROM product_units WHERE id IN (?)',[ids]);
  return items.map(item=>{
    const unit=units.find(unit=>Number(unit.id)===Number(item.unit_id)&&Number(unit.product_id)===Number(item.product_id));
    const factor=Number(unit?.conversion_factor);
    if (!Number.isFinite(factor)||factor<=0) return item;
    return {...item,unit_id:null,quantite:Number((Number(item.quantite)*factor).toFixed(6)),
      prix_unitaire:Number((Number(item.prix_unitaire)/factor).toFixed(6)),
      remise_montant:Number((Number(item.remise_montant||0)/factor).toFixed(6))};
  });
}

// Once the first lot exists, Stock displays the sum of lots instead of the
// catalogue quantity. Keep the opening balance independent of the new bon.
export async function preserveDuplicateOpeningStock(connection, items) {
  const identities = new Map();
  for (const item of items) {
    if (item.product_id) identities.set(`${item.product_id}:${item.variant_id || 0}`, item);
  }
  for (const { product_id, variant_id } of identities.values()) {
    const variant = variant_id || null;
    const current = await loadReviewCatalog(connection, product_id, variant, true);
    if (!current || !current.stockQuantity) continue;
    const [lots] = await connection.query(`SELECT ps.id FROM product_snapshot ps
      WHERE ps.product_id=? AND ps.variant_id <=> ? AND ${stockSnapshotEligibilitySql('ps')}
      LIMIT 1 FOR UPDATE`, [product_id, variant]);
    if (lots.length) continue;
    const p = current.reference;
    await connection.query(`INSERT INTO product_snapshot
      (product_id,variant_id,prix_achat,prix_vente,prix_vente_2,cout_revient,
       cout_revient_pourcentage,prix_gros,prix_gros_pourcentage,prix_vente_pourcentage,
       quantite,en_validation,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,NOW())`,
      [product_id,variant,p.prix_achat,p.prix_vente,p.prix_vente_2,p.cout_revient,
       p.cout_revient_pourcentage || 0,p.prix_gros,p.prix_gros_pourcentage || 0,
       p.prix_vente_pourcentage || 0,current.stockQuantity]);
  }
}

// Returns are new incoming stock. Retain a valid source lot (even exhausted),
// otherwise select a matching lot or create a catalogue-priced return lot.
export async function allocateDuplicateReturnItems(connection, items, sourceType) {
  items=await duplicateBaseItems(connection,items,sourceType);
  await preserveDuplicateOpeningStock(connection, items);
  const result = [];
  const chosen = new Map();
  for (const item of items) {
    const key = `${item.product_id}:${item.variant_id || 0}`;
    const [lots] = await connection.query(`SELECT ps.id FROM product_snapshot ps
      WHERE ps.product_id=? AND ps.variant_id <=> ? AND ps.en_validation=1
        AND ${stockSnapshotEligibilitySql('ps')}
      ORDER BY (ps.id=?) DESC,ps.created_at,ps.id FOR UPDATE`,
    [item.product_id,item.variant_id || null,item.product_snapshot_id || 0]);
    let id = lots[0]?.id ?? chosen.get(key) ?? null;
    if (!id) {
      const current = await loadReviewCatalog(connection,item.product_id,item.variant_id,true);
      if (current) {
        const p = current.reference;
        const [insert] = await connection.query(`INSERT INTO product_snapshot
          (product_id,variant_id,prix_achat,prix_vente,prix_vente_2,cout_revient,cout_revient_pourcentage,
           prix_gros,prix_gros_pourcentage,prix_vente_pourcentage,quantite,en_validation,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,0,1,NOW())`,
        [item.product_id,item.variant_id || null,p.prix_achat,p.prix_vente,p.prix_vente_2,p.cout_revient,
          p.cout_revient_pourcentage || 0,p.prix_gros,p.prix_gros_pourcentage || 0,p.prix_vente_pourcentage || 0]);
        id = insert.insertId;chosen.set(key,id);
      }
    }
    result.push({...item,product_snapshot_id:id,is_indisponible:0});
  }
  return result;
}

async function unitFactors(connection, items) {
  const ids=[...new Set(items.map(item=>Number(item.unit_id)).filter(id=>Number.isInteger(id)&&id>0))];
  const [units]=ids.length
    ? await connection.query('SELECT id,product_id,conversion_factor FROM product_units WHERE id IN (?)',[ids])
    : [[]];
  return item=>{
    const unit=units.find(unit=>Number(unit.id)===Number(item.unit_id)&&Number(unit.product_id)===Number(item.product_id));
    const factor=Number(unit?.conversion_factor);
    return Number.isFinite(factor)&&factor>0 ? factor : 1;
  };
}

// A duplicated sale is a new stock movement. Allocate its own lots instead of
// blindly reusing the source sale's (possibly exhausted) snapshot allocation.
// Line quantities stay in their chosen unit; lot capacity is compared in base units.
export async function allocateDuplicateSaleItems(connection, items, sourceType) {
  items=await duplicateBaseItems(connection,items,sourceType);
  const productIds = [...new Set(items.map(item => Number(item.product_id)).filter(id => id > 0))].sort((a, b) => a - b);
  if (!productIds.length) return items;
  const [snapshots] = await connection.query(`SELECT ps.id,ps.product_id,ps.variant_id,ps.quantite
    FROM product_snapshot ps JOIN products p ON p.id=ps.product_id
    WHERE ps.product_id IN (?) AND ps.quantite>0
      AND COALESCE(p.est_service,0)=0 AND ${stockSnapshotEligibilitySql('ps')}
    ORDER BY ps.product_id,ps.variant_id,ps.created_at,ps.id FOR UPDATE`, [productIds]);
  const available = new Map(snapshots.map(snapshot => [Number(snapshot.id), Number(snapshot.quantite)]));
  // Lots hold base units; a line keeps the quantity typed in its own unit.
  const factors = await unitFactors(connection, items);
  return items.flatMap(item => {
    const quantity = Number(item.quantite);
    if (!Number.isFinite(quantity) || quantity <= 0) return [{ ...item, product_snapshot_id: null }];
    const lots = snapshots.filter(snapshot => Number(snapshot.product_id) === Number(item.product_id)
      && Number(snapshot.variant_id || 0) === Number(item.variant_id || 0));
    if (!lots.length) return [{ ...item, product_snapshot_id: null }];
    const factor = factors(item);
    const allocations = [];
    let remaining = quantity;
    for (const lot of lots) {
      const lotUnits = Number(((available.get(Number(lot.id)) || 0) / factor).toFixed(6));
      const take = Math.min(remaining, lotUnits);
      if (take <= 0) continue;
      allocations.push({ quantity: take, id: Number(lot.id) });
      available.set(Number(lot.id), Number((available.get(Number(lot.id)) - take * factor).toFixed(12)));
      remaining = Math.max(0, Number((remaining - take).toFixed(6)));
      if (!remaining) break;
    }
    if (remaining > 0) allocations.push({ quantity: remaining, id: null });
    let allocatedTotal = 0;
    return allocations.map((allocation, index) => {
      // Keep the exact source total, including discounts and rounding.
      const total = index === allocations.length - 1 ? Number((Number(item.total) - allocatedTotal).toFixed(6))
        : Number((Number(item.total) * allocation.quantity / quantity).toFixed(6));
      allocatedTotal += total;
      return { ...item, quantite: allocation.quantity, total,
        product_snapshot_id: allocation.id, is_indisponible: allocation.id ? 0 : 1 };
    });
  });
}
