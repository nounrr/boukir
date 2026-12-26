import { enforceCostFloor } from '../../shared/pricePolicy.js';
import { calculatePurchaseIncrease } from './purchasePriceIncrease.js';
import { fillMissingSnapshotPrices } from './missingSnapshotPrices.js';
import { belowCost, pricesBelowCost } from './priceFloor.js';
import { normalizePurchaseCost } from '../../shared/productCost.js';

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
  const reference = { ...p, variant_name: variant?.variant_name ?? null, parent_prices: { prix_vente: p.prix_vente, prix_vente_2: p.prix_vente_2, prix_gros: p.prix_gros } };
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

const REVIEW_TO_CATALOG = { sale_price: 'prix_vente', sale_price_2: 'prix_vente_2', cost_price: 'cout_revient', wholesale_price: 'prix_gros' };

// Catalogue as it stands once a set of review prices has been applied.
const catalogAfterReview = (purchasePrice, prices) => ({
  prix_achat: Number(purchasePrice),
  ...Object.fromEntries(REVIEW_PRICE_FIELDS.map(key => [REVIEW_TO_CATALOG[key], Number(prices[key] || 0)])),
});

// A pending review with applied_prices is an automatic increase waiting to be checked.
export const isAutoApplied = row => row.status === 'pending' && row.applied_prices != null;

const priceRate = (price, purchase) => price == null || !(Number(purchase) > 0) ? 0
  : Math.max(-999.99, Math.min(999.99, Number(((Number(price) / Number(purchase) - 1) * 100).toFixed(2))));

async function writeCatalogPrices(db, { productId, variantId, bonId }, prices) {
  const set = 'prix_vente=?,prix_vente_2=?,cout_revient=?,prix_gros=?,prix_vente_pourcentage=?,cout_revient_pourcentage=?,prix_gros_pourcentage=?';
  const values = purchase => [prices.prix_vente ?? 0, prices.prix_vente_2 ?? 0, prices.cout_revient ?? 0, prices.prix_gros ?? 0,
    priceRate(prices.prix_vente, purchase), priceRate(prices.cout_revient, purchase), priceRate(prices.prix_gros, purchase)];
  const own = [prices.prix_achat ?? 0, ...values(prices.prix_achat)];
  if (variantId) await db.query(`UPDATE product_variants SET prix_achat=?,${set} WHERE id=? AND product_id=?`, [...own, variantId, productId]);
  else await db.query(`UPDATE products SET prix_achat=?,${set} WHERE id=?`, [...own, productId]);
  // The lot keeps the purchase price of its own bon.
  const [lots] = await db.query('SELECT id,prix_achat FROM product_snapshot WHERE bon_commande_id=? AND product_id=? AND variant_id <=> ? FOR UPDATE', [bonId, productId, variantId || null]);
  for (const lot of lots) await db.query(`UPDATE product_snapshot SET ${set} WHERE id=?`, [...values(lot.prix_achat), lot.id]);
}

// The PVs and the wholesale price take the percentage of the purchase increase. An automatic
// increase never lowers a price already set higher in the catalogue; the cost follows the purchase.
export function automaticIncreasePrices(increase, catalog) {
  const highest = (raised, current) => Number(raised) > 0 ? Math.max(Number(raised), Number(current) || 0) : Number(current) || 0;
  return {
    sale_price: highest(increase.sale_price, catalog.prix_vente),
    sale_price_2: highest(increase.sale_price_2, catalog.prix_vente_2),
    cost_price: normalizePurchaseCost(increase.purchase_price, increase.cost_price, increase.cost_percentage > 0 ? increase.cost_percentage : 2).cost,
    wholesale_price: highest(increase.wholesale_price, catalog.prix_gros),
  };
}

// Withdraws pending reviews. Prices raised automatically return to their previous values,
// unless somebody has changed the product since.
export async function cancelPendingPurchaseReviews(db, bonId, keep = () => false) {
  const [pending] = await db.query("SELECT * FROM purchase_price_reviews WHERE bon_commande_id=? AND status='pending' FOR UPDATE", [bonId]);
  for (const row of pending) {
    if (keep(row)) continue;
    if (isAutoApplied(row)) {
      const current = await loadReviewCatalog(db, row.product_id, row.variant_id, true);
      if (current && sameCatalogPrices(current.catalog, catalogAfterReview(row.purchase_price, parseReviewJson(row.applied_prices)))) {
        await writeCatalogPrices(db, { productId: row.product_id, variantId: row.variant_id, bonId }, parseReviewJson(row.catalog_prices));
      }
    }
    await db.query("UPDATE purchase_price_reviews SET status='cancelled',applied_prices=NULL,revision=revision+1,decided_at=NOW() WHERE id=?", [row.id]);
  }
}

// autoApply raises the catalogue immediately and leaves the review pending for checking.
// Historical imports leave it off: they only create proposals.
export async function syncPurchasePriceReviews(db, bonId, { enroll = false, autoApply = false } = {}) {
  const [[bon]] = await db.query('SELECT statut FROM bons_commande WHERE id=?', [bonId]);
  const validated = bon?.statut === 'Validé';
  if (validated) await fillMissingSnapshotPrices(db, bonId);
  if (enroll && validated) await db.query('INSERT IGNORE INTO purchase_price_review_bons (bon_commande_id) VALUES (?)', [bonId]);
  const [enrolled] = await db.query('SELECT bon_commande_id FROM purchase_price_review_bons WHERE bon_commande_id=?', [bonId]);
  if (!enrolled.length) return;
  const [pending] = await db.query("SELECT * FROM purchase_price_reviews WHERE bon_commande_id=? AND status='pending' FOR UPDATE", [bonId]);
  const sameEntity = (item, row) => Number(item.product_id) === Number(row.product_id) && Number(item.variant_id || 0) === Number(row.variant_key);
  const candidates = [];
  if (validated) {
    for (const item of await loadReviewBonItems(db, bonId)) {
      const current = await loadReviewCatalog(db, item.product_id, item.variant_id, true);
      if (!current) continue;
      // Without an earlier lot the catalogue is the reference: use it as it was before this bon raised it.
      const raised = pending.find(row => isAutoApplied(row) && sameEntity(item, row));
      const fallback = raised ? { ...current.reference, ...parseReviewJson(raised.catalog_prices) } : current.reference;
      const previous = await loadPreviousReviewReference(db, item.product_id, item.variant_id, bonId, fallback);
      const increase = calculatePurchaseIncrease(previous, item.prix_unitaire);
      if (increase) candidates.push({ item, increase });
    }
  }
  await cancelPendingPurchaseReviews(db, bonId, row => candidates.some(({ item, increase }) =>
    sameEntity(item, row) && sameBuyPrice(increase.purchase_price, row.purchase_price)));
  if (validated) await fillMissingSnapshotPrices(db, bonId);
  for (const { item, increase } of candidates) {
    const [existing] = await db.query('SELECT id,status FROM purchase_price_reviews WHERE bon_commande_id=? AND product_id=? AND variant_key=? AND purchase_price=? FOR UPDATE', [bonId, item.product_id, item.variant_id || 0, increase.purchase_price]);
    // Revalidating/refreshing never duplicates or silently resets a decision.
    if (existing.length && existing[0].status !== 'cancelled') continue;
    const { catalog } = await loadReviewCatalog(db, item.product_id, item.variant_id, true);
    // A bon dated before a purchase at another price must not bring its older price back.
    const apply = autoApply && !(await loadNewerDifferentPurchase(db, item.product_id, item.variant_id, bonId, increase.purchase_price));
    let proposed = Object.fromEntries(REVIEW_PRICE_FIELDS.map(key => [key, increase[key]]));
    if (apply) {
      await writeCatalogPrices(db, { productId: item.product_id, variantId: item.variant_id, bonId }, catalogAfterReview(increase.purchase_price, automaticIncreasePrices(increase, catalog)));
      // Keep the prices as stored (columns may round), so that later comparisons recognise them.
      const stored = (await loadReviewCatalog(db, item.product_id, item.variant_id, true)).catalog;
      proposed = Object.fromEntries(REVIEW_PRICE_FIELDS.map(key => [key, stored[REVIEW_TO_CATALOG[key]]]));
    }
    const values = [increase.previous_purchase_price, JSON.stringify(increase), JSON.stringify(catalog), JSON.stringify(proposed), apply ? JSON.stringify(proposed) : null];
    if (existing.length) {
      await db.query("UPDATE purchase_price_reviews SET previous_purchase_price=?,reference_prices=?,catalog_prices=?,proposed_prices=?,applied_prices=?,status='pending',revision=revision+1,decided_at=NULL,decided_by=NULL WHERE id=?", [...values, existing[0].id]);
    } else {
      await db.query(`INSERT INTO purchase_price_reviews (bon_commande_id,product_id,variant_id,variant_key,purchase_price,previous_purchase_price,reference_prices,catalog_prices,proposed_prices,applied_prices) VALUES (?,?,?,?,?,?,?,?,?,?)`, [bonId, item.product_id, item.variant_id, item.variant_id || 0, increase.purchase_price, ...values]);
    }
  }
}

// A purchase cannot be validated while a PV or the wholesale price of one of its products is
// below the cost price. Call after syncPurchasePriceReviews, which raises the prices first.
export async function assertCommandePricesAboveCost(db, bonId, { only = () => true, showAmounts = false } = {}) {
  const errors = [];
  for (const item of await loadReviewBonItems(db, bonId)) {
    if (!only(item)) continue;
    const current = await loadReviewCatalog(db, item.product_id, item.variant_id, true);
    if (!current) continue;
    const { reference } = current;
    const [lots] = await db.query('SELECT id,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros FROM product_snapshot WHERE bon_commande_id=? AND product_id=? AND variant_id <=> ? FOR UPDATE', [bonId, item.product_id, item.variant_id]);
    const cost = Math.max(Number(item.prix_unitaire) || 0, Number(reference.cout_revient) || Number(lots[0]?.cout_revient) || 0);
    const prices = {
      prix_vente: Number(reference.prix_vente) || Number(reference.parent_prices.prix_vente) || 0,
      prix_vente_2: Number(reference.prix_vente_2) || Number(reference.parent_prices.prix_vente_2) || 0,
      prix_gros: Number(reference.prix_gros) || Number(reference.parent_prices.prix_gros) || Number(lots[0]?.prix_gros) || 0,
    };
    const low = pricesBelowCost(prices, cost);
    if (!(prices.prix_vente > 0) && cost > 0 && !Number(reference.non_stockable)) low.unshift({ label: 'PV1', price: 0 });
    if (low.length) {
      const name = [reference.designation, reference.variant_name].filter(Boolean).join(' – ') || `produit ${item.product_id}`;
      errors.push(`« ${name} » : ${low.map(({ label, price }) => showAmounts ? `${label} ${price}` : label).join(', ')}${showAmounts ? ` (coût ${Number(cost.toFixed(4))})` : ''}`);
      continue;
    }
    // The lot was created with the bon: bring over prices corrected in the catalogue since then.
    for (const lot of lots) {
      const stale = ['prix_vente', 'prix_vente_2', 'prix_gros'].filter(field => prices[field] > 0 && belowCost(lot[field], cost));
      if (enforceCostFloor && stale.length) await db.query(`UPDATE product_snapshot SET ${stale.map(field => `${field}=?`).join(',')} WHERE id=?`, [...stale.map(field => prices[field]), lot.id]);
    }
  }
  if (errors.length) fail(`Validation impossible : ${enforceCostFloor ? "prix de vente ou prix gros inférieur au coût de revient" : "PV1 manquant"} — ${errors.join(' ; ')}. Corrigez la fiche produit puis validez de nouveau.`, 409, 'COMMANDE_PRICE_BELOW_COST');
}

export function reviewResponse(row) {
  const ref = parseReviewJson(row.reference_prices);
  const chosen = parseReviewJson(row.applied_prices || row.proposed_prices);
  const {reference_prices,catalog_prices,proposed_prices,applied_prices,...safe} = row;
  if (isAutoApplied(row)) {
    // Prices already raised: show the catalogue prices they replaced.
    const before = parseReviewJson(catalog_prices);
    for (const key of REVIEW_PRICE_FIELDS) ref[`previous_${key}`] = Number(before[REVIEW_TO_CATALOG[key]]) || 0;
  }
  return {...safe,auto_applied:isAutoApplied(row),numero:'CMD'+String(row.bon_commande_id).padStart(2,'0'),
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
    let expectedCatalog = requested.catalog_prices ?? (isAutoApplied(row)
      ? catalogAfterReview(row.purchase_price, parseReviewJson(row.applied_prices)) : parseReviewJson(row.catalog_prices));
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
    const low=pricesBelowCost({prix_vente:prices.sale_price,prix_vente_2:prices.sale_price_2,prix_gros:prices.wholesale_price},Math.max(prices.cost_price,Number(row.purchase_price)));
    if (low.length) fail(`${current.reference.designation || 'Produit'} : ${low.map(({label})=>label).join(', ')} inférieur au coût de revient. Corrigez ces prix avant de valider.`,400,'REVIEW_PRICE_BELOW_COST',Number(row.id));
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
