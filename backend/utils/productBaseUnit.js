// All catalogue, historical prices and base quantities change in one caller-owned transaction.
const invalid = (message) => Object.assign(new Error(message), { status: 400, statusCode: 400 });
export async function applyBaseUnitConversion(connection, {
  id, oldBaseUnit, baseUnit, sourceUnitId, sourceFactor, updatedBy = null, now = new Date(),
}) {
  const factor = Number(sourceFactor);
  if (!Number.isFinite(factor) || factor <= 0) {
    throw invalid('Le facteur de cette unité doit être supérieur à zéro.');
  }
  if (oldBaseUnit.toLocaleLowerCase('fr') === baseUnit.toLocaleLowerCase('fr') && factor !== 1) {
    throw invalid('La nouvelle unité doit avoir un nom différent de l’ancienne unité de base.');
  }
  const oldBaseFactor = 1 / factor;
  if (!Number.isFinite(oldBaseFactor) || oldBaseFactor < 1e-12 || oldBaseFactor >= 1e12) {
    throw invalid('Le facteur de conversion dépasse la précision disponible.');
  }

  const [allUnits] = await connection.query(
    'SELECT id, conversion_factor FROM product_units WHERE product_id = ? FOR UPDATE',
    [id]
  );
  const rebasedFactors = allUnits.map((unit) => ({
    id: Number(unit.id),
    factor: Number(unit.id) === sourceUnitId ? 1 : Number(unit.conversion_factor) / factor,
  }));
  if (rebasedFactors.some((unit) => (
    !Number.isFinite(unit.factor) || unit.factor < 1e-12 || unit.factor >= 1e12
  ))) {
    throw invalid('La conversion produit un facteur hors limites. Corrigez les facteurs des unités avant de continuer.');
  }

  await connection.query(
    `UPDATE products SET
       base_unit = ?,
       kg = kg * ?,
       quantite = quantite / ?,
       stock_partage_ecom_qty = stock_partage_ecom_qty / ?,
       prix_achat = prix_achat * ?,
       cout_revient = cout_revient * ?,
       prix_gros = prix_gros * ?,
       prix_commercial = prix_commercial * ?,
       prix_commercial_2 = prix_commercial_2 * ?,
       prix_vente = prix_vente * ?,
       prix_vente_2 = prix_vente_2 * ?,
       updated_by = ?, updated_at = ?
     WHERE id = ?`,
    [baseUnit, factor, factor, factor, factor, factor, factor, factor, factor, factor, factor, updatedBy, now, id]
  );
  await connection.query(
    `UPDATE product_variants SET
       stock_quantity = stock_quantity / ?,
       prix_achat = prix_achat * ?,
       cout_revient = cout_revient * ?,
       prix_gros = prix_gros * ?,
       prix_commercial = prix_commercial * ?,
       prix_commercial_2 = prix_commercial_2 * ?,
       prix_vente = prix_vente * ?,
       prix_vente_2 = prix_vente_2 * ?,
       updated_at = ?
     WHERE product_id = ?`,
    [factor, factor, factor, factor, factor, factor, factor, factor, now, id]
  );
  await connection.query(
    `UPDATE product_snapshot SET
       quantite = quantite / ?,
       prix_achat = prix_achat * ?,
       cout_revient = cout_revient * ?,
       prix_gros = prix_gros * ?,
       prix_vente = prix_vente * ?,
       prix_vente_2 = prix_vente_2 * ?
     WHERE product_id = ?`,
    [factor, factor, factor, factor, factor, factor, id]
  );

  const [stockTables] = await connection.query(
    `SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND
     ((TABLE_NAME = 'depot_stock_snapshots' AND COLUMN_NAME = 'quantite') OR
      (TABLE_NAME = 'transfert_stock_items' AND COLUMN_NAME = 'quantite_base'))`
  );
  for (const { table_name: table, column_name: column } of stockTables) {
    await connection.query(`UPDATE \`${table}\` SET \`${column}\` = \`${column}\` / ? WHERE product_id = ?`, [factor, id]);
  }

  for (const unit of rebasedFactors) {
    await connection.query(
      `UPDATE product_units
       SET conversion_factor = ?, is_default = ?, updated_at = ?
       WHERE id = ? AND product_id = ?`,
      [unit.factor, unit.id === sourceUnitId ? 1 : 0, now, unit.id, id]
    );
  }

  // The former base remains selectable after the conversion. Existing bon
  // lines with a NULL unit_id were entered in that base unit. Pin them to
  // its new unit row so their displayed unit and stock conversion survive.
  if (oldBaseUnit.toLocaleLowerCase('fr') !== baseUnit.toLocaleLowerCase('fr')) {
    const [oldBaseRows] = await connection.query(
      `SELECT id FROM product_units
       WHERE product_id = ? AND LOWER(TRIM(unit_name)) = LOWER(?) AND id <> ?
       LIMIT 1`,
      [id, oldBaseUnit, sourceUnitId]
    );
    let oldBaseUnitId;
    if (oldBaseRows.length > 0) {
      oldBaseUnitId = oldBaseRows[0].id;
      await connection.query(
        `UPDATE product_units
         SET conversion_factor = ?, prix_vente = NULL, facteur_isNormal = 1,
             is_default = 0, updated_at = ?
         WHERE id = ? AND product_id = ?`,
        [oldBaseFactor, now, oldBaseUnitId, id]
      );
    } else {
      const [inserted] = await connection.query(
        `INSERT INTO product_units
           (product_id, unit_name, conversion_factor, prix_vente, facteur_isNormal, is_default, created_at, updated_at)
         VALUES (?, ?, ?, NULL, 1, 0, ?, ?)`,
        [id, oldBaseUnit, oldBaseFactor, now, now]
      );
      oldBaseUnitId = inserted.insertId;
    }

    // All tables that store product/unit selections must be covered, not
    // just the main sale and purchase bons (returns and charges also replay
    // their quantities to calculate stock). Identifiers come from the
    // database schema, never from the request.
    const [unitItemTables] = await connection.query(
      `SELECT c.TABLE_NAME AS table_name
       FROM information_schema.COLUMNS c
       JOIN information_schema.TABLES t
         ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
        AND t.TABLE_TYPE = 'BASE TABLE'
       JOIN information_schema.COLUMNS p
         ON p.TABLE_SCHEMA = c.TABLE_SCHEMA AND p.TABLE_NAME = c.TABLE_NAME
        AND p.COLUMN_NAME = 'product_id'
       WHERE c.TABLE_SCHEMA = DATABASE() AND c.COLUMN_NAME = 'unit_id'
         AND c.TABLE_NAME <> 'product_units'`
    );
    for (const { table_name: tableName } of unitItemTables) {
      const escapedTableName = String(tableName).replaceAll('`', '``');
      await connection.query(
        `UPDATE \`${escapedTableName}\` SET unit_id = ? WHERE product_id = ? AND unit_id IS NULL`,
        [oldBaseUnitId, id]
      );
    }
  }

  return factor;
}
