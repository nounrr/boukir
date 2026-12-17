import pool from '../db/pool.js';

export const COMMERCIAL_PRICE_FIELDS = Object.freeze(['prix_commercial', 'prix_commercial_2']);
const schemaPromises = new WeakMap();
export function ensureCommercialPriceSchema(db = pool) {
  if (!schemaPromises.has(db)) schemaPromises.set(db, (async () => {
    for (const table of ['products', 'product_variants']) {
      for (const column of COMMERCIAL_PRICE_FIELDS) {
        const [columns] = await db.query(`SHOW COLUMNS FROM ${table} LIKE ?`, [column]);
        if (columns.length) continue;
        try { await db.query(`ALTER TABLE ${table} ADD COLUMN ${column} DECIMAL(18,6) NULL DEFAULT NULL`); }
        catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
      }
    }
  })().catch(error => { schemaPromises.delete(db); throw error; }));
  return schemaPromises.get(db);
}

export function commercialPrices(input = {}, existing = {}, user) {
  return Object.fromEntries(COMMERCIAL_PRICE_FIELDS.map(field => {
    if (user?.role !== 'PDG' || user?.type_compte != null || input[field] === undefined) return [field, existing?.[field] == null ? null : Number(existing[field])];
    const raw = input[field];
    if (raw == null || raw === '') return [field, null];
    const value = Number(typeof raw === 'string' ? raw.replace(',', '.') : raw);
    if (typeof raw === 'boolean' || !Number.isFinite(value) || value < 0 || value >= 1e12 || Math.abs(value * 1000000 - Math.round(value * 1000000)) > 0.00001) {
      throw Object.assign(new Error('Les prix commerciaux doivent être positifs ou nuls, avec six décimales maximum.'), { status: 400 });
    }
    return [field, value];
  }));
}

export function validateCommercialVariantPrices(rawVariants, user) {
  if (rawVariants === undefined || rawVariants === null || rawVariants === '') return;
  let variants;
  try { variants = typeof rawVariants === 'string' ? JSON.parse(rawVariants) : rawVariants; }
  catch { throw Object.assign(new Error('Variantes invalides.'), { status: 400 }); }
  if (!Array.isArray(variants)) throw Object.assign(new Error('Variantes invalides.'), { status: 400 });
  for (const variant of variants) {
    if (!variant || typeof variant !== 'object' || Array.isArray(variant)) throw Object.assign(new Error('Variante invalide.'), { status: 400 });
    commercialPrices(variant, {}, user);
  }
}
