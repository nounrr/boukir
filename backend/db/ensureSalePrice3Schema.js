export const SALE_PRICE_3_EXPRESSION = 'ROUND(COALESCE(prix_vente_2, 0) * 0.97, 6)';
export const SALE_PRICE_3_TABLES = ['products', 'product_variants', 'product_snapshot'];

export async function ensureSalePrice3Schema(db) {
  const [columns] = await db.query(`SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name, EXTRA AS extra
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('products', 'product_variants', 'product_snapshot')
    AND COLUMN_NAME IN ('prix_vente_2', 'prix_vente_3')`);
  for (const table of SALE_PRICE_3_TABLES) {
    const own = columns.filter(column => column.table_name === table);
    if (!own.some(column => column.column_name === 'prix_vente_2')) continue;
    const existing = own.find(column => column.column_name === 'prix_vente_3');
    if (existing) {
      if (!String(existing.extra).includes('STORED GENERATED')) throw new Error(`${table}.prix_vente_3 doit être une colonne calculée.`);
      continue;
    }
    try {
      await db.query(`ALTER TABLE \`${table}\` ADD COLUMN prix_vente_3 DECIMAL(18,6) GENERATED ALWAYS AS (${SALE_PRICE_3_EXPRESSION}) STORED AFTER prix_vente_2`);
    } catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
  }
}
