import { calculatePurchaseIncrease } from './purchasePriceIncrease.js';
import { fillMissingSnapshotPrices } from './missingSnapshotPrices.js';

export const REVIEW_PRICE_FIELDS = ['sale_price', 'sale_price_2', 'cost_price', 'wholesale_price'];
const CATALOG_FIELDS = ['prix_achat', 'prix_vente', 'prix_vente_2', 'cout_revient', 'prix_gros'];
export const parseReviewJson = value => typeof value === 'string' ? JSON.parse(value) : value;
const fail = (message, statusCode = 409, code = 'PURCHASE_REVIEW_CONFLICT', review_id) => {
  throw Object.assign(new Error(message), { statusCode, code, review_id });
};

export function validateReviewPrices(prices, purchasePrice, { allowWholesaleEdit = true, wholesalePrice = 0, wholesalePercentage = 0 } = {}) {
  if (!prices || typeof prices !== 'object' || Array.isArray(prices)) fail('Prix proposés requis.', 400, 'INVALID_REVIEW_PRICES');
  const result = {};
  for (const field of REVIEW_PRICE_FIELDS) {
    if (field === 'wholesale_price' && !allowWholesaleEdit) { result[field] = Number(wholesalePrice || 0); continue; }
    const raw = prices[field];
    if (raw == null || typeof raw === 'boolean' || (typeof raw !== 'string' && typeof raw !== 'number') || String(raw).trim() === '') fail('Tous les prix doivent être renseignés.', 400, 'INVALID_REVIEW_PRICES');
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n >= 1e12) fail('Les prix doivent être des nombres positifs ou nuls.', 400, 'INVALID_REVIEW_PRICES');
    result[field] = Number(n.toFixed(6));
  }
  for (const [field, target] of [['sale_price', 'sale_percentage'], ['cost_price', 'cost_percentage'], ['wholesale_price', 'wholesale_percentage']]) {
    if (field === 'wholesale_price' && !allowWholesaleEdit) { result[target] = Number(wholesalePercentage || 0); continue; }
    const pct = Number(((result[field] / Number(purchasePrice) - 1) * 100).toFixed(2));
    if (!Number.isFinite(pct) || Math.abs(pct) > 999.99) fail('Un prix proposé dépasse le pourcentage accepté pour ce lot (999,99 %).', 400, 'INVALID_REVIEW_PRICES');
    result[target] = pct;
  }
  return result;
}

export function sameCatalogPrices(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  return CATALOG_FIELDS.every(key => (a[key] == null && b[key] == null) ||
    (a[key] != null && b[key] != null && Number(a[key]) === Number(b[key])));
}

export function reviewPurchaseIsCurrent(review, snapshots) {
  const samePrice = snapshot => Math.abs(Number(snapshot?.prix_achat)-Number(review.purchase_price)) < 0.0000005;
  const source = snapshots.filter(snapshot=>Number(snapshot.bon_commande_id)===Number(review.bon_commande_id));
  // Repeated purchases at the same PA do not invalidate a pending price review.
  // Its source lot must still be unchanged, and a different latest PA must block it.
  return source.length > 0 && source.every(samePrice) && snapshots.length > 0 && samePrice(snapshots[0]);
}

export async function loadReviewCatalog(db, productId, variantId, lock = false) {
  const [products] = await db.query(`SELECT * FROM products WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [productId]);
  const p = products[0];
  if (!p || Number(p.is_deleted) || Number(p.est_service)) return null;
  let variant;
  if (variantId) {
    const [variants] = await db.query(`SELECT * FROM product_variants WHERE id = ? AND product_id = ?${lock ? ' FOR UPDATE' : ''}`, [variantId, productId]);
    variant = variants[0];
    if (!variant) return null;
  }
  const reference = { ...p };
  for (const key of [...CATALOG_FIELDS, 'cout_revient_pourcentage', 'prix_gros_pourcentage']) reference[key] = variant?.[key] ?? p[key];
  return { reference, stockQuantity: Number(variant ? variant.stock_quantity : p.quantite) || 0, catalog: Object.fromEntries(CATALOG_FIELDS.map(key => [key, reference[key] == null ? null : Number(reference[key])])) };
}

// Purchases are ordered by the bon's own date, never by lot id: a lot id changes when a bon is
// edited, re-validated or imported later, which made older bons look "more recent" (and the other
// way round) and turned valid proposals into stale ones.
export const BON_DATE_SQL = 'COALESCE(bc.date_creation, bc.created_at)';
const BON_ORDER_DESC = `${BON_DATE_SQL} DESC, bc.id DESC, ps.id DESC`;
const sameBuyPrice = (a, b) => Math.abs(Number(a) - Number(b)) < 0.0000005;

async function bonChronology(db, bonId) {
  const [[bon]] = await db.query('SELECT id, COALESCE(date_creation, created_at) AS bon_date FROM bons_commande WHERE id=?', [bonId]);
  return bon || { id: bonId, bon_date: null };
}

// The new bon is excluded even after its snapshots have been inserted/updated.
// Only real validated purchases made before this bon are eligible as the preceding reference.
export async function loadPreviousReviewReference(db, productId, variantId, bonId, fallback) {
  const bon = await bonChronology(db, bonId);
  const before = bon.bon_date == null ? 'bc.id < ?' : `(${BON_DATE_SQL} < ? OR (${BON_DATE_SQL} = ? AND bc.id < ?))`;
  const params = bon.bon_date == null ? [bonId] : [bon.bon_date, bon.bon_date, bonId];
  const [rows] = await db.query(`SELECT ps.* FROM product_snapshot ps
    JOIN bons_commande bc ON bc.id = ps.bon_commande_id
    WHERE ps.product_id = ? AND ps.variant_id <=> ? AND ps.bon_commande_id <> ?
      AND ps.en_validation = 1 AND bc.statut = 'Validé' AND ${before}
    ORDER BY ${BON_ORDER_DESC} LIMIT 1`, [productId, variantId || null, bonId, ...params]);
  return rows[0] || fallback;
}

// Validated purchases of the same product/variant made after this bon at a different price.
// Only these make the proposal outdated: a later purchase at the same price changes nothing.
export async function loadNewerDifferentPurchase(db, productId, variantId, bonId, purchasePrice, lock = false) {
  const bon = await bonChronology(db, bonId);
  const after = bon.bon_date == null ? 'bc.id > ?' : `(${BON_DATE_SQL} > ? OR (${BON_DATE_SQL} = ? AND bc.id > ?))`;
  const params = bon.bon_date == null ? [bonId] : [bon.bon_date, bon.bon_date, bonId];
  const [rows] = await db.query(`SELECT ps.id, ps.prix_achat, ps.bon_commande_id FROM product_snapshot ps
    JOIN bons_commande bc ON bc.id = ps.bon_commande_id
    WHERE ps.product_id = ? AND ps.variant_id <=> ? AND ps.bon_commande_id <> ?
      AND ps.en_validation = 1 AND bc.statut = 'Validé' AND ${after}
    ORDER BY ${BON_ORDER_DESC}${lock ? ' FOR UPDATE' : ''}`, [productId, variantId || null, bonId, ...params]);
  return rows.find(row => !sameBuyPrice(row.prix_achat, purchasePrice)) || null;
}

export async function loadReviewBonItems(db, bonId) {
  const [invalidUnits] = await db.query(`SELECT ci.id FROM commande_items ci
    LEFT JOIN product_units u ON u.id=ci.unit_id AND u.product_id=ci.product_id AND u.conversion_factor>0
    WHERE ci.bon_commande_id=? AND NULLIF(ci.unit_id,0) IS NOT NULL AND u.id IS NULL LIMIT 1`,[bonId]);
  if (invalidUnits.length) fail('Une unité du bon ne correspond pas au produit. Corrigez cette ligne avant validation.',400,'INVALID_PURCHASE_UNIT');
  const [rows] = await db.query(`SELECT ci.product_id, NULLIF(ci.variant_id,0) variant_id,
      AVG(ci.prix_unitaire / COALESCE(u.conversion_factor,1)) prix_unitaire,
      SUM(ci.quantite * COALESCE(u.conversion_factor,1)) quantite
    FROM commande_items ci
    LEFT JOIN product_units u ON u.id=ci.unit_id AND u.product_id=ci.product_id AND u.conversion_factor>0
    WHERE ci.bon_commande_id=? GROUP BY ci.product_id,NULLIF(ci.variant_id,0)
    ORDER BY ci.product_id,NULLIF(ci.variant_id,0)`, [bonId]);
  return rows;
}

// Creation and editing must both record stock in lots. Pending purchase lots
// remain inactive for sale selection until the purchase is validated.
export async function ensureDirectValidatedCommandeSnapshots(db, bonId, { validated = true } = {}) {
  const items = await loadReviewBonItems(db, bonId);
  for (const item of items) {
    const current = await loadReviewCatalog(db, item.product_id, item.variant_id, true);
    if (!current) continue;
    const p = current.reference;
    const pct = value => Math.max(-999.99, Math.min(999.99, Number(value || 0)));
    await db.query(`INSERT INTO product_snapshot
      (product_id,variant_id,prix_achat,prix_vente,prix_vente_2,cout_revient,cout_revient_pourcentage,
       prix_gros,prix_gros_pourcentage,prix_vente_pourcentage,quantite,bon_commande_id,en_validation,created_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE(date_creation,created_at,NOW()) FROM bons_commande WHERE id=?
      AND NOT EXISTS (SELECT 1 FROM product_snapshot WHERE bon_commande_id=? AND product_id=? AND variant_id <=> ?)`,
    [item.product_id,item.variant_id,item.prix_unitaire,p.prix_vente,p.prix_vente_2,p.cout_revient,pct(p.cout_revient_pourcentage),p.prix_gros,pct(p.prix_gros_pourcentage),pct(p.prix_vente_pourcentage),item.quantite,bonId,validated ? 1 : 0,bonId,bonId,item.product_id,item.variant_id]);
  }
  await db.query(`UPDATE commande_items ci JOIN product_snapshot ps ON ps.bon_commande_id=ci.bon_commande_id
    AND ps.product_id=ci.product_id AND ps.variant_id <=> NULLIF(ci.variant_id,0)
    SET ci.product_snapshot_id=ps.id WHERE ci.bon_commande_id=?`, [bonId]);
}

export async function syncPurchasePriceReviews(db, bonId, { enroll = false } = {}) {
  const [[bon]] = await db.query('SELECT statut FROM bons_commande WHERE id=?', [bonId]);
  if (bon?.statut === 'Validé') await fillMissingSnapshotPrices(db, bonId);
  if (enroll && bon?.statut === 'Validé') await db.query('INSERT IGNORE INTO purchase_price_review_bons (bon_commande_id) VALUES (?)', [bonId]);
  const [enrolled] = await db.query('SELECT bon_commande_id FROM purchase_price_review_bons WHERE bon_commande_id=?', [bonId]);
  if (!enrolled.length) return;
  const candidates = [];
  if (bon?.statut === 'Validé') {
    for (const item of await loadReviewBonItems(db, bonId)) {
      const current = await loadReviewCatalog(db, item.product_id, item.variant_id, true);
      if (!current) continue;
      const previous = await loadPreviousReviewReference(db,item.product_id,item.variant_id,bonId,current.reference);
      const increase = calculatePurchaseIncrease(previous,item.prix_unitaire);
      if (increase) candidates.push({ item, current, increase });
    }
  }
  const [pending] = await db.query("SELECT id,product_id,variant_key,purchase_price FROM purchase_price_reviews WHERE bon_commande_id=? AND status='pending' FOR UPDATE",[bonId]);
  for (const row of pending) {
    if (!candidates.some(({item,increase}) => Number(item.product_id)===Number(row.product_id) && Number(item.variant_id||0)===Number(row.variant_key) && Math.abs(increase.purchase_price-Number(row.purchase_price))<0.0000005)) {
      await db.query("UPDATE purchase_price_reviews SET status='cancelled',revision=revision+1,decided_at=NOW() WHERE id=?",[row.id]);
    }
  }
  for (const {item,current,increase} of candidates) {
    const [existing] = await db.query('SELECT id,status FROM purchase_price_reviews WHERE bon_commande_id=? AND product_id=? AND variant_key=? AND purchase_price=? FOR UPDATE',[bonId,item.product_id,item.variant_id||0,increase.purchase_price]);
    // Revalidating/refreshing never duplicates or silently resets a decision.
    if (existing.length && existing[0].status !== 'cancelled') continue;
    const proposed = Object.fromEntries(REVIEW_PRICE_FIELDS.map(key=>[key,increase[key]]));
    const values=[increase.previous_purchase_price,JSON.stringify(increase),JSON.stringify(current.catalog),JSON.stringify(proposed)];
    if (existing.length) {
      await db.query("UPDATE purchase_price_reviews SET previous_purchase_price=?,reference_prices=?,catalog_prices=?,proposed_prices=?,status='pending',revision=revision+1,decided_at=NULL,decided_by=NULL WHERE id=?",[...values,existing[0].id]);
    } else {
      await db.query(`INSERT INTO purchase_price_reviews (bon_commande_id,product_id,variant_id,variant_key,purchase_price,previous_purchase_price,reference_prices,catalog_prices,proposed_prices) VALUES (?,?,?,?,?,?,?,?,?)`,[bonId,item.product_id,item.variant_id,item.variant_id||0,increase.purchase_price,...values]);
    }
  }
}

export function reviewResponse(row) {
  const ref = parseReviewJson(row.reference_prices);
  const chosen = parseReviewJson(row.applied_prices || row.proposed_prices);
  const {reference_prices,catalog_prices,proposed_prices,applied_prices,...safe} = row;
  return {...safe,numero:'CMD'+String(row.bon_commande_id).padStart(2,'0'),
    percentage:(Number(row.purchase_price)/Number(row.previous_purchase_price)-1)*100,
    previous_sale_price:ref.previous_sale_price,previous_sale_price_2:ref.previous_sale_price_2,
    previous_cost_price:ref.previous_cost_price,previous_wholesale_price:ref.previous_wholesale_price,...chosen};
}

export function validateReviewSelection(items, apply = false) {
  if (!Array.isArray(items) || !items.length || items.length>100) fail('Sélectionnez entre 1 et 100 propositions.',400,'INVALID_REVIEW_SELECTION');
  const ids = new Set();
  for (const item of items) {
    if (!Number.isSafeInteger(item?.id) || item.id<=0 || !Number.isSafeInteger(item?.revision) || item.revision<=0 || ids.has(item.id)) fail('Sélection de propositions invalide.',400,'INVALID_REVIEW_SELECTION');
    if (apply && (!item.prices || typeof item.prices!=='object')) fail('Prix proposés requis.',400,'INVALID_REVIEW_PRICES');
    ids.add(item.id);
  }
  return items;
}

export async function decidePurchasePriceReviews(db, items, actorId, apply, { allowWholesaleEdit = true } = {}) {
  validateReviewSelection(items,apply);
  const ids=items.map(item=>item.id).sort((a,b)=>a-b);
  const [hints]=await db.query('SELECT DISTINCT bon_commande_id FROM purchase_price_reviews WHERE id IN (?) ORDER BY bon_commande_id',[ids]);
  for (const hint of hints) await db.query('SELECT id FROM bons_commande WHERE id=? FOR UPDATE',[hint.bon_commande_id]);
  const [rows]=await db.query('SELECT * FROM purchase_price_reviews WHERE id IN (?) ORDER BY product_id,variant_key,id FOR UPDATE',[ids]);
  if (rows.length!==items.length) fail('Une proposition est introuvable. Actualisez la liste.');
  const entities=new Set();
  for (const row of rows) {
    const requested=items.find(item=>item.id===Number(row.id));
    if (row.status!=='pending' || Number(row.revision)!==requested.revision) fail('Une proposition a déjà été traitée ou modifiée. Actualisez la liste.',409,'PURCHASE_REVIEW_CONFLICT',row.id);
    const entity=`${row.product_id}:${row.variant_key}`;
    if (apply && entities.has(entity)) fail('Choisissez uniquement le bon le plus récent pour chaque produit/variante.',409,'DUPLICATE_REVIEW_ENTITY',row.id);
    entities.add(entity);
    const [[bon]]=await db.query('SELECT statut FROM bons_commande WHERE id=?',[row.bon_commande_id]);
    if (bon?.statut!=='Validé') fail('Ce bon n’est plus validé. Actualisez la liste.',409,'PURCHASE_REVIEW_CONFLICT',row.id);
    if (!apply) continue;
    const current=await loadReviewCatalog(db,row.product_id,row.variant_id,true);
    if (!current) fail('Ce produit ou cette variante n’est plus disponible.',409,'PURCHASE_REVIEW_CONFLICT',row.id);
    // A deliberate retry must match the catalogue displayed in the conflict dialog.
    // A further concurrent edit still fails, even after the first acknowledgement.
    let expectedCatalog = requested.catalog_prices ?? parseReviewJson(row.catalog_prices);
    if (!allowWholesaleEdit) expectedCatalog = { ...expectedCatalog, prix_gros: current.catalog.prix_gros };
    if (!sameCatalogPrices(current.catalog,expectedCatalog)) {
      throw Object.assign(new Error('La fiche produit a changé. Vérifiez les prix actuels avant de confirmer vos nouveaux montants.'), {
        statusCode:409,code:'CATALOG_PRICE_CONFLICT',review_id:Number(row.id),current_catalog_prices:current.catalog,
      });
    }
    const [source]=await db.query(`SELECT ps.id,ps.prix_achat FROM product_snapshot ps
      WHERE ps.bon_commande_id=? AND ps.product_id=? AND ps.variant_id <=> ? AND ps.en_validation=1 FOR UPDATE`,[row.bon_commande_id,row.product_id,row.variant_id]);
    if (!source.length || source.some(s=>!sameBuyPrice(s.prix_achat,row.purchase_price))) fail('Le prix d’achat de ce bon a changé depuis la proposition. Actualisez la liste.',409,'PURCHASE_REVIEW_CONFLICT',row.id);
    const newer=await loadNewerDifferentPurchase(db,row.product_id,row.variant_id,row.bon_commande_id,row.purchase_price,true);
    if (newer) fail(`Un achat plus récent (CMD${String(newer.bon_commande_id).padStart(2,'0')}, ${Number(newer.prix_achat)} DH) remplace ce prix. Ignorez cette proposition ou traitez la plus récente.`,409,'PURCHASE_REVIEW_CONFLICT',row.id);
    const prices=validateReviewPrices(requested.prices,row.purchase_price,{ allowWholesaleEdit, wholesalePrice:current.reference.prix_gros, wholesalePercentage:current.reference.prix_gros_pourcentage });
    const values=allowWholesaleEdit
      ? [row.purchase_price,prices.sale_price,prices.sale_price_2,prices.cost_price,prices.wholesale_price,prices.sale_percentage,prices.cost_percentage,prices.wholesale_percentage]
      : [row.purchase_price,prices.sale_price,prices.sale_price_2,prices.cost_price,prices.sale_percentage,prices.cost_percentage];
    const set=allowWholesaleEdit
      ? 'prix_achat=?,prix_vente=?,prix_vente_2=?,cout_revient=?,prix_gros=?,prix_vente_pourcentage=?,cout_revient_pourcentage=?,prix_gros_pourcentage=?'
      : 'prix_achat=?,prix_vente=?,prix_vente_2=?,cout_revient=?,prix_vente_pourcentage=?,cout_revient_pourcentage=?';
    if (row.variant_id) await db.query(`UPDATE product_variants SET ${set} WHERE id=? AND product_id=?`,[...values,row.variant_id,row.product_id]);
    else await db.query(`UPDATE products SET ${set},updated_by=? WHERE id=?`,[...values,actorId,row.product_id]);
    await db.query(`UPDATE product_snapshot SET ${set} WHERE bon_commande_id=? AND product_id=? AND variant_id <=> ? AND en_validation=1`,[...values,row.bon_commande_id,row.product_id,row.variant_id]);
    await db.query("UPDATE purchase_price_reviews SET status='applied',applied_prices=?,decided_by=?,decided_at=NOW(),revision=revision+1 WHERE id=?",[JSON.stringify(prices),actorId,row.id]);
    await db.query("UPDATE purchase_price_reviews SET status='superseded',decided_at=NOW(),decided_by=?,revision=revision+1 WHERE product_id=? AND variant_key=? AND status='pending' AND id<>?",[actorId,row.product_id,row.variant_key,row.id]);
  }
  if (!apply) await db.query("UPDATE purchase_price_reviews SET status='dismissed',decided_by=?,decided_at=NOW(),revision=revision+1 WHERE id IN (?)",[actorId,ids]);
  return rows.length;
}
