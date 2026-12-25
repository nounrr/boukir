import pool from '../db/pool.js';
import { hasProductSnapshotTable } from './ecommerceOfferPrice.js';
import { hasManualUnitPrice } from './unitPrice.js';

/**
 * Avantages des clients e-commerce :
 *  - une remise par défaut (1 DH pour 100 DH d'articles) quand le produit n'a pas la sienne ;
 *  - le prix de vente 2, acquis définitivement après un chiffre d'affaires en ligne donné.
 * Les deux chiffres sont modifiables par le PDG.
 */
export const ECOMMERCE_PROGRAM_KEY = 'ecommerce_client_program';
export const DEFAULT_ECOMMERCE_PROGRAM = Object.freeze({ remisePer100: 1, prix2Threshold: 10000 });

const inRange = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

export function normalizeEcommerceProgram(input) {
  return {
    remisePer100: inRange(input?.remisePer100, 0, 100) ? input.remisePer100 : DEFAULT_ECOMMERCE_PROGRAM.remisePer100,
    prix2Threshold: inRange(input?.prix2Threshold, 1, 1e8) ? input.prix2Threshold : DEFAULT_ECOMMERCE_PROGRAM.prix2Threshold,
  };
}

let schemaReady;
/** À appeler hors transaction : un ALTER TABLE valide la transaction en cours. */
export function ensureEcommerceProgramSchema(db = pool) {
  schemaReady ??= (async () => {
    const add = async (table, column, definition) => {
      const [rows] = await db.query(
        'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1',
        [table, column]
      );
      if (rows.length) return;
      try { await db.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`); }
      catch (error) { if (error?.code !== 'ER_DUP_FIELDNAME') throw error; }
    };
    await add('contacts', 'ecommerce_prix2_at', 'DATETIME NULL');
    await add('ecommerce_orders', 'created_in_store', 'TINYINT(1) NOT NULL DEFAULT 0');
    await add('ecommerce_orders', 'created_by', 'INT NULL');
    await db.query(`CREATE TABLE IF NOT EXISTS app_settings (
      setting_key VARCHAR(100) NOT NULL PRIMARY KEY,
      setting_value LONGTEXT NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
  })().catch((error) => { schemaReady = undefined; throw error; });
  return schemaReady;
}

export async function getEcommerceProgram(db = pool) {
  let rows;
  try {
    [rows] = await db.query('SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1', [ECOMMERCE_PROGRAM_KEY]);
  } catch (error) {
    if (error?.code !== 'ER_NO_SUCH_TABLE') throw error;
  }
  let saved = null;
  try { saved = JSON.parse(rows?.[0]?.setting_value ?? 'null'); } catch { /* valeurs par défaut */ }
  return normalizeEcommerceProgram(saved);
}

// Une commande compte une fois livrée ou payée, hors livraison et code promo, moins ses avoirs validés.
// Les bons créés au magasin (created_in_store) ne comptent jamais.
const countedOrder = `o.user_id = c.id AND o.created_in_store = 0
  AND o.status NOT IN ('cancelled', 'refunded') AND COALESCE(o.payment_status, '') <> 'refunded'
  AND (o.status = 'delivered' OR o.payment_status = 'paid')`;
/** Chiffre d'affaires en ligne du contact `c`. */
export const ONLINE_TURNOVER_SQL = `GREATEST(0, COALESCE((
    SELECT SUM(GREATEST(0, o.subtotal - COALESCE(o.promo_discount_amount, 0))) FROM ecommerce_orders o WHERE ${countedOrder}
  ), 0) - COALESCE((
    SELECT SUM(ABS(a.montant_total)) FROM avoirs_ecommerce a JOIN ecommerce_orders o ON o.id = a.ecommerce_order_id
    WHERE a.statut IN ('Validé', 'Appliqué') AND ${countedOrder}
  ), 0))`;
/** Compte créé sur le site (et non par le back-office). */
export const ECOMMERCE_CLIENT_SQL = "c.type = 'Client' AND c.source = 'ecommerce' AND c.deleted_at IS NULL";

export async function saveEcommerceProgram(input, db = pool) {
  const remisePer100 = Number(input?.remisePer100);
  const prix2Threshold = Number(input?.prix2Threshold);
  const invalid = (message) => { throw Object.assign(new Error(message), { status: 400 }); };
  if (input?.remisePer100 === '' || input?.remisePer100 == null || !inRange(remisePer100, 0, 100)) invalid('La remise doit être comprise entre 0 et 100 DH pour 100 DH.');
  if (!inRange(prix2Threshold, 1, 1e8)) invalid('Le chiffre d’affaires doit être supérieur à 0.');
  // Un client qui a déjà atteint l'ancien seuil garde son prix 2.
  const { prix2Threshold: previous } = await getEcommerceProgram(db);
  await db.query(
    `UPDATE contacts c SET c.ecommerce_prix2_at = NOW()
     WHERE ${ECOMMERCE_CLIENT_SQL} AND c.ecommerce_prix2_at IS NULL AND ${ONLINE_TURNOVER_SQL} >= ?`, [previous]
  );
  const settings = { remisePer100, prix2Threshold };
  await db.query(
    `INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = CURRENT_TIMESTAMP`,
    [ECOMMERCE_PROGRAM_KEY, JSON.stringify(settings)]
  );
  return settings;
}

/** Le jeton d'un employé peut porter le même numéro qu'un contact : il n'a pas de prix client. */
export const ecommerceCustomerId = (user) => (user?.id && !user.role ? Number(user.id) : null);

/** Où en est le client par rapport au prix de vente 2. Le droit est enregistré dès que le seuil est atteint. */
export async function getClientOffer(db, contactId) {
  const none = { eligible: false, prix2: false };
  if (!contactId) return none;
  const [[client]] = await db.query(
    `SELECT c.ecommerce_prix2_at, IF(c.ecommerce_prix2_at IS NULL, ${ONLINE_TURNOVER_SQL}, 0) AS turnover
     FROM contacts c WHERE c.id = ? AND ${ECOMMERCE_CLIENT_SQL} LIMIT 1`, [contactId]
  );
  if (!client) return none;
  if (client.ecommerce_prix2_at) return { eligible: true, prix2: true };
  const { prix2Threshold: threshold } = await getEcommerceProgram(db);
  const turnover = Number(client.turnover);
  if (turnover < threshold) return { eligible: true, prix2: false, threshold, turnover, remaining: Math.round((threshold - turnover) * 100) / 100 };
  await db.query('UPDATE contacts SET ecommerce_prix2_at = NOW() WHERE id = ? AND ecommerce_prix2_at IS NULL', [contactId]);
  return { eligible: true, prix2: true };
}

/** Vrai si le client paie le prix de vente 2. */
export const hasEcommercePrix2 = async (db, contactId) => (await getClientOffer(db, contactId)).prix2;

// ── Prix ────────────────────────────────────────────────────────────────────

const positive = (value) => (Number(value) > 0 ? Number(value) : null);
const same = (a, b) => Math.abs(Number(a) - Number(b)) < 0.0001;
const afterPromo = (price, promo) => (Number(promo) > 0 ? Number(price) * (1 - Number(promo) / 100) : Number(price));
/** Prix 2 seulement s'il est meilleur que le prix public (promotion comprise) : jamais les deux cumulés. */
const betterPrix2 = (price, prix2, promo) => {
  const net = afterPromo(price, promo);
  return prix2 && net > 0 && prix2 < net - 0.0001 ? prix2 : null;
};

async function loadPrices(db, productIds) {
  const snapshots = await hasProductSnapshotTable(db);
  // Même lot que le prix de vente 1 affiché par la boutique.
  const price = (column, scope, fallback) => (snapshots ? `COALESCE((
    SELECT NULLIF(ps.${column}, 0) FROM product_snapshot ps
    WHERE ${scope} AND COALESCE(ps.en_validation, 0) <> 0
    ORDER BY CASE WHEN ps.quantite > 0 THEN 0 ELSE 1 END, ps.created_at ASC, ps.id ASC LIMIT 1), ${fallback})` : fallback);
  const base = 'ps.product_id = p.id AND ps.variant_id IS NULL';
  const [products] = await db.query(
    `SELECT p.id, p.is_obligatoire_variant, ${price('prix_vente', base, 'p.prix_vente')} AS pv1, ${price('prix_vente_2', base, 'p.prix_vente_2')} AS pv2
     FROM products p WHERE p.id IN (?)`, [productIds]
  );
  const [variants] = await db.query(
    `SELECT pv.id, pv.product_id, ${price('prix_vente', 'ps.variant_id = pv.id', 'pv.prix_vente')} AS pv1, ${price('prix_vente_2', 'ps.variant_id = pv.id', 'pv.prix_vente_2')} AS pv2
     FROM product_variants pv WHERE pv.product_id IN (?) AND COALESCE(pv.is_deleted, 0) = 0`, [productIds]
  );
  const [units] = await db.query(
    'SELECT id, product_id, prix_vente, prix_vente_2, conversion_factor, facteur_isNormal, is_default FROM product_units WHERE product_id IN (?)', [productIds]
  );
  const byId = (rows) => new Map(rows.map((row) => [Number(row.id), row]));
  return { products: byId(products), variants: byId(variants), units: byId(units) };
}

/** Lignes de panier / commande : la suite du calcul (unité, promotion, total) reste inchangée. */
export function applyPrix2ToRow(row, prices) {
  const promo = Number(row.pourcentage_promo || 0);
  const variantPrice = row.variant_id ? (row.snapshot_variant_price ?? row.variant_price) : null;
  if (variantPrice != null) {
    const price = betterPrix2(variantPrice, positive(prices.variants.get(Number(row.variant_id))?.pv2), promo);
    if (price) Object.assign(row, { variant_price: price, snapshot_variant_price: price, pourcentage_promo: 0 });
    return row;
  }
  const unit = prices.units.get(Number(row.unit_id));
  if (!row.variant_id && hasManualUnitPrice(unit)) {
    const price = betterPrix2(unit.prix_vente, positive(unit.prix_vente_2), promo);
    if (price) Object.assign(row, { unit_prix_vente: price, pourcentage_promo: 0 });
    return row;
  }
  const publicPrice = Number(row.snapshot_base_price ?? row.base_price);
  const price = betterPrix2(publicPrice, positive(prices.products.get(Number(row.product_id))?.pv2), promo);
  if (price) Object.assign(row, { base_price: price, snapshot_base_price: price, pourcentage_promo: 0 });
  return row;
}

export async function applyClientPrix2ToRows(db, contactId, rows) {
  if (!rows?.length || !(await hasEcommercePrix2(db, contactId))) return rows;
  const prices = await loadPrices(db, [...new Set(rows.map((row) => Number(row.product_id)))]);
  rows.forEach((row) => applyPrix2ToRow(row, prices));
  return rows;
}

/** Produit tel que renvoyé par les listes, la fiche, la recherche et les suggestions de la boutique. */
export function applyPrix2ToProduct(product, prices) {
  const promo = Number(product.pourcentage_promo || 0);
  const stored = prices.products.get(Number(product.id));
  if (!stored) return product;
  const variants = Array.isArray(product.variants) ? product.variants : (product.variants?.all ?? []);
  const mandatory = Number(stored.is_obligatoire_variant) === 1;
  // Une variante obligatoire donne son prix au produit ; certaines listes ne disent pas laquelle.
  let source = stored;
  if (mandatory) {
    source = variants[0]
      ? prices.variants.get(Number(variants[0].id))
      : [...prices.variants.values()].find((row) => Number(row.product_id) === Number(product.id) && same(row.pv1, product.prix_vente));
  }
  const publicPrice = Number(product.prix_vente);
  const better = betterPrix2(publicPrice, positive(source?.pv2), promo);
  const variantPrices = variants.map((variant) => betterPrix2(variant.prix_vente, positive(prices.variants.get(Number(variant.id))?.pv2), promo));
  const units = Array.isArray(product.units) ? product.units : [];
  const manual = units.map((unit) => {
    const row = prices.units.get(Number(unit.id));
    return hasManualUnitPrice(row) && same(unit.prix_vente, row.prix_vente) ? row : null;
  });
  const manualPrices = manual.map((row) => row && betterPrix2(row.prix_vente, positive(row.prix_vente_2), promo));
  if (!better && !variantPrices.some(Boolean) && !manualPrices.some(Boolean)) return product;

  // Dès qu'un prix change, tout le produit passe en prix nets : la promotion est déjà déduite des autres.
  // `prix_ancien` garde le prix public, à afficher barré sur la fiche produit.
  const price = better ?? afterPromo(publicPrice, promo);
  const reprice = (target, before, now) => {
    target.prix_vente = now;
    target.prix_ancien = Number(before) > now + 0.0001 ? Number(before) : null;
  };
  variants.forEach((variant, index) => reprice(variant, variant.prix_vente, variantPrices[index] ?? afterPromo(variant.prix_vente, promo)));
  units.forEach((unit, index) => {
    const factor = positive(unit.conversion_factor) ?? 1;
    if (manual[index]) reprice(unit, unit.prix_vente, manualPrices[index] ?? afterPromo(unit.prix_vente, promo));
    else reprice(unit, publicPrice * factor, price * factor);
  });
  reprice(product, publicPrice, price);
  Object.assign(product, { prix_promo: null, pourcentage_promo: 0, has_promo: false, prix_client: true });
  return product;
}

function collectProducts(value, found = []) {
  if (Array.isArray(value)) value.forEach((entry) => collectProducts(entry, found));
  else if (value && typeof value === 'object' && !(value instanceof Date)) {
    if (value.id && 'prix_vente' in value && 'pourcentage_promo' in value) found.push(value);
    Object.values(value).forEach((entry) => { if (entry && typeof entry === 'object') collectProducts(entry, found); });
  }
  return found;
}

/** Les listes montrent directement le prix du client : seule la fiche produit rappelle l'ancien prix. */
function withoutOldPrice(product) {
  const variants = Array.isArray(product.variants) ? product.variants : (product.variants?.all ?? []);
  [product, ...variants, ...(product.units ?? [])].forEach((entry) => { delete entry.prix_ancien; });
}

export async function applyClientPrix2(db, contactId, payload) {
  if (!contactId) return payload;
  const products = collectProducts(payload);
  if (!products.length || !(await hasEcommercePrix2(db, contactId))) return payload;
  const prices = await loadPrices(db, [...new Set(products.map((product) => Number(product.id)))]);
  products.forEach((product) => {
    applyPrix2ToProduct(product, prices);
    if (product !== payload) withoutOldPrice(product);
  });
  return payload;
}

/** Remplace les prix publics par ceux du client connecté dans toutes les réponses JSON d'un routeur. */
export async function clientPrix2Responses(req, res, next) {
  const contactId = ecommerceCustomerId(req.user);
  if (!contactId) return next();
  try { await ensureEcommerceProgramSchema(); } catch (error) { return next(error); }
  const json = res.json.bind(res);
  res.json = (body) => {
    applyClientPrix2(pool, contactId, body)
      .catch((error) => console.error('Prix 2 client e-commerce :', error))
      .then(() => json(body));
    return res;
  };
  return next();
}
