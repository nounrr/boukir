import { stockSnapshotEligibilitySql } from './stockSnapshotEligibility.js';
import { unitCostFactor } from '../../shared/unitCostFactor.js';
const invalid = message => Object.assign(new Error(message), { status: 400 });
const positiveId = value => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw invalid('Identifiant invalide.');
  return id;
};
const ownClients = "type = 'Client' AND is_commercial = 1 AND commercial_id = ? AND deleted_at IS NULL AND archived_at IS NULL";
const ownProjects = '(cp.commercial_id = ? OR EXISTS (SELECT 1 FROM commercial_projet_employees ce WHERE ce.projet_id = cp.id AND ce.employee_id = ?))';
export async function commercialCatalog(db, { search = '', page = 1, ids } = {}) {
  const conditions = ['COALESCE(p.is_deleted, 0) = 0'];
  const values = [];
  if (ids) { conditions.push('p.id IN (?)'); values.push(ids); }
  if (search) { conditions.push('p.designation LIKE ?'); values.push(`%${String(search).slice(0, 180)}%`); }
  const [rows] = await db.query(`SELECT p.id, p.designation, p.categorie_id, p.brand_id, p.has_variants, p.is_obligatoire_variant,
    COALESCE((SELECT SUM(ps.quantite) FROM product_snapshot ps WHERE ps.product_id = p.id AND ${stockSnapshotEligibilitySql('ps')}), p.quantite, 0) AS quantite,
    COALESCE(p.prix_vente, 0) AS prix_unitaire
    FROM products p WHERE ${conditions.join(' AND ')} ORDER BY p.designation, p.id LIMIT ? OFFSET ?`, [...values, ids ? ids.length : 51, ids ? 0 : (page - 1) * 50]);
  const products = ids ? rows : rows.slice(0, 50);
  if (products.length) {
    const productIds = products.map(p => p.id);
    const [variants] = await db.query(`SELECT pv.id, pv.product_id, pv.variant_name,
      COALESCE((SELECT SUM(ps.quantite) FROM product_snapshot ps WHERE ps.product_id = pv.product_id AND ps.variant_id = pv.id AND ${stockSnapshotEligibilitySql('ps')}), 0) AS quantite,
      COALESCE(pv.prix_vente, p.prix_vente, 0) AS prix_unitaire
      FROM product_variants pv JOIN products p ON p.id = pv.product_id WHERE pv.product_id IN (?) AND COALESCE(pv.is_deleted, 0) = 0 ORDER BY pv.id`, [productIds]);
    const [units] = await db.query('SELECT id, product_id, unit_name, conversion_factor, is_default, facteur_isNormal FROM product_units WHERE product_id IN (?) ORDER BY id', [productIds]);
    for (const product of products) {
      product.variants = variants.filter(v => Number(v.product_id) === Number(product.id));
      product.units = units.filter(u => Number(u.product_id) === Number(product.id));
    }
  }
  return { products, page, hasMore: !ids && rows.length > 50 };
}

// Rebuild every writable field: callers cannot supply prices, totals, ownership,
// supplier IDs, stock snapshots, discounts, validation status or creator IDs.
export async function commercialBonInput(db, user, body = {}) {
  const clientId = positiveId(body.client_id);
  const [[client]] = await db.query(`SELECT id FROM contacts WHERE id = ? AND ${ownClients}`, [clientId, user.id]);
  if (!client) throw Object.assign(new Error('Client commercial introuvable.'), { status: 404 });
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100) throw invalid('Sélectionnez entre 1 et 100 lignes de produits.');
  const ids = [...new Set(body.items.map(item => positiveId(item?.product_id)))];
  const { products } = await commercialCatalog(db, { ids });
  const items = body.items.map(item => {
    const product = products.find(p => Number(p.id) === Number(item.product_id));
    if (!product) throw invalid('Produit indisponible.');
    const variantId = item.variant_id == null || item.variant_id === '' ? null : positiveId(item.variant_id);
    const unitId = item.unit_id == null || item.unit_id === '' ? null : positiveId(item.unit_id);
    const variant = product.variants.find(v => Number(v.id) === variantId);
    const unit = product.units.find(u => Number(u.id) === unitId);
    if ((variantId && !variant) || (Number(product.has_variants) === 1 && Number(product.is_obligatoire_variant) === 1 && !variant)) throw invalid('Sélectionnez une variante valide.');
    if (unitId && (!unit || (Number(unit.is_default) !== 1 && !(Number(unit.conversion_factor) > 0)))) throw invalid('Unité invalide.');
    const quantity = Number(item.quantite);
    if (typeof item.quantite === 'boolean' || !Number.isFinite(quantity) || quantity <= 0 || quantity >= 1e10) throw invalid('Quantité invalide.');
    const price = Number(variant?.prix_unitaire ?? product.prix_unitaire) * unitCostFactor(unit);
    const total = Number((quantity * price).toFixed(6));
    if (!Number.isFinite(total) || price <= 0 || total >= 1e12) throw invalid('Tarif commercial indisponible. Contactez un responsable.');
    return { product_id: Number(product.id), variant_id: variantId, unit_id: unitId, quantite: quantity, prix_unitaire: price, total, remise_pourcentage: 0, remise_montant: 0 };
  });
  const projectId = body.commercial_projet_id == null || body.commercial_projet_id === '' ? null : positiveId(body.commercial_projet_id);
  if (projectId) {
    const [[project]] = await db.query(`SELECT cp.id FROM commercial_projets cp WHERE cp.id = ? AND ${ownProjects}`, [projectId, user.id, user.id]);
    if (!project) throw Object.assign(new Error('Projet commercial introuvable.'), { status: 404 });
  }
  const address = body.adresse_livraison;
  if (address != null && (typeof address !== 'string' || address.length > 500)) throw invalid('Adresse de livraison invalide.');
  const total = Number(items.reduce((sum, item) => sum + item.total, 0).toFixed(6));
  if (total <= 0 || total >= 1e12) throw invalid('Montant total invalide.');
  return { client_id: clientId, commercial_id: Number(user.id), is_commercial: 1, commercial_projet_id: projectId, commercial_price_tier: 'vente', adresse_livraison: address?.trim() || null,
    date_creation: new Date().toISOString(), statut: 'En attente' /* statut accepté par bons_sortie */, created_by: Number(user.id), montant_total: total, items };
}

