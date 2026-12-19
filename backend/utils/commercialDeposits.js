import pool from '../db/pool.js';

export const COMMERCIAL_DEPOSIT_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS commercial_mises_disposition (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    commercial_id INT NOT NULL,
    date_remise DATE NOT NULL,
    note TEXT NULL,
    created_by INT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_commercial_remise_owner (commercial_id, date_remise),
    CONSTRAINT fk_commercial_remise_owner FOREIGN KEY (commercial_id) REFERENCES employees(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS commercial_mise_disposition_items (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    remise_id INT NOT NULL,
    product_id INT NOT NULL,
    variant_id INT NULL,
    unit_id INT NULL,
    designation VARCHAR(255) NOT NULL,
    variant_name VARCHAR(255) NULL,
    unit_name VARCHAR(255) NULL,
    quantite DECIMAL(18,6) NOT NULL,
    CONSTRAINT fk_commercial_remise_item FOREIGN KEY (remise_id) REFERENCES commercial_mises_disposition(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

const schemaPromises = new WeakMap();
export function ensureCommercialDepositSchema(db = pool) {
  if (!schemaPromises.has(db)) {
    schemaPromises.set(db, (async () => {
      for (const sql of COMMERCIAL_DEPOSIT_SCHEMA) await db.query(sql);
    })().catch(error => {
      schemaPromises.delete(db);
      throw error;
    }));
  }
  return schemaPromises.get(db);
}

const invalid = message => Object.assign(new Error(message), { status: 400 });

export function commercialDepositId(value) {
  const id = Number(value);
  if (typeof value === 'boolean' || !Number.isSafeInteger(id) || id < 1 || id > 2147483647) {
    throw invalid('Identifiant invalide.');
  }
  return id;
}

export async function commercialDepositCatalog(db, { search = '', page = 1, ids } = {}) {
  const conditions = ['COALESCE(p.is_deleted, 0) = 0'];
  const values = [];
  if (ids) {
    conditions.push('p.id IN (?)');
    values.push(ids);
  }
  if (search) {
    conditions.push('p.designation LIKE ?');
    values.push('%' + String(search).slice(0, 180) + '%');
  }
  const [rows] = await db.query(`SELECT p.id, p.designation, p.has_variants, p.is_obligatoire_variant
    FROM products p WHERE ${conditions.join(' AND ')} ORDER BY p.designation, p.id LIMIT ? OFFSET ?`,
    [...values, ids ? ids.length : 51, ids ? 0 : (page - 1) * 50]);
  const products = ids ? rows : rows.slice(0, 50);
  if (products.length) {
    const productIds = products.map(product => product.id);
    const [variants] = await db.query(`SELECT id, product_id, variant_name FROM product_variants
      WHERE product_id IN (?) AND COALESCE(is_deleted, 0) = 0 ORDER BY id`, [productIds]);
    const [units] = await db.query(`SELECT id, product_id, unit_name, is_default, conversion_factor
      FROM product_units WHERE product_id IN (?) ORDER BY id`, [productIds]);
    for (const product of products) {
      product.variants = variants.filter(variant => Number(variant.product_id) === Number(product.id));
      product.units = units.filter(unit => Number(unit.product_id) === Number(product.id));
    }
  }
  return { products, page, hasMore: !ids && rows.length > 50 };
}

export async function commercialDepositInput(db, body = {}) {
  if (!body || typeof body !== 'object') throw invalid('Bon invalide.');
  const commercialId = commercialDepositId(body.commercial_id);
  const date = body.date_remise;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      date < '1000-01-01' || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw invalid('Date de remise invalide.');
  }
  if (body.note != null && (typeof body.note !== 'string' || body.note.length > 2000)) {
    throw invalid('La note doit contenir au maximum 2 000 caractères.');
  }
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100) {
    throw invalid('Ajoutez entre 1 et 100 lignes de produits.');
  }
  const ids = [...new Set(body.items.map(item => commercialDepositId(item?.product_id)))];
  const { products } = await commercialDepositCatalog(db, { ids });
  const items = body.items.map(item => {
    const product = products.find(row => Number(row.id) === Number(item.product_id));
    if (!product) throw invalid('Produit indisponible.');
    const variantId = item.variant_id == null || item.variant_id === '' ? null : commercialDepositId(item.variant_id);
    const unitId = item.unit_id == null || item.unit_id === '' ? null : commercialDepositId(item.unit_id);
    const variant = product.variants.find(row => Number(row.id) === variantId);
    const unit = product.units.find(row => Number(row.id) === unitId);
    if ((variantId && !variant) || (Number(product.has_variants) === 1 && Number(product.is_obligatoire_variant) === 1 && !variant)) {
      throw invalid('Sélectionnez une variante valide.');
    }
    if (unitId && (!unit || (Number(unit.is_default) !== 1 && !(Number(unit.conversion_factor) > 0)))) {
      throw invalid('Unité invalide.');
    }
    const quantity = Number(item.quantite);
    if (!['number', 'string'].includes(typeof item.quantite) || !Number.isFinite(quantity) || quantity <= 0 ||
        quantity >= 1e10 || Number(quantity.toFixed(6)) !== quantity) {
      throw invalid('Quantité invalide (6 décimales maximum).');
    }
    return {
      product_id: Number(product.id),
      variant_id: variantId,
      unit_id: unitId,
      designation: product.designation || 'Produit ' + product.id,
      variant_name: variant?.variant_name || null,
      unit_name: unit?.unit_name || null,
      quantite: quantity,
    };
  });
  return { commercial_id: commercialId, date_remise: date, note: body.note?.trim() || null, items };
}

export async function listCommercialDeposits(db, { commercialId, id } = {}) {
  const clauses = [];
  const values = [];
  if (commercialId) { clauses.push('b.commercial_id = ?'); values.push(commercialId); }
  if (id) { clauses.push('b.id = ?'); values.push(id); }
  const [bons] = await db.query(`SELECT b.id, b.commercial_id, COALESCE(e.nom_complet, e.cin) AS commercial_nom,
    DATE_FORMAT(b.date_remise, '%Y-%m-%d') AS date_remise, b.note
    FROM commercial_mises_disposition b JOIN employees e ON e.id = b.commercial_id
    ${clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''} ORDER BY b.date_remise DESC, b.id DESC`, values);
  if (!bons.length) return [];
  const [items] = await db.query(`SELECT id, remise_id, product_id, variant_id, unit_id, designation, variant_name, unit_name, quantite
    FROM commercial_mise_disposition_items WHERE remise_id IN (?) ORDER BY id`, [bons.map(bon => bon.id)]);
  const byBon = new Map(bons.map(bon => [Number(bon.id), []]));
  for (const { remise_id, ...item } of items) {
    byBon.get(Number(remise_id))?.push({ ...item, quantite: Number(item.quantite) });
  }
  return bons.map(bon => ({
    ...bon,
    numero: 'BMD-' + String(bon.id).padStart(6, '0'),
    items: byBon.get(Number(bon.id)),
  }));
}
