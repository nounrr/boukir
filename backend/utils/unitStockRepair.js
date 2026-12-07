// Repair for lines sold or returned in another unit before the server converted
// them: 3 ML of a 50 m roll took 3 rolls off the lot instead of 0.06. Each line
// still in effect gets the missing part back: sign × quantity × (factor − 1).
// Charges, purchases and e-commerce orders always converted and are not touched.
const SOURCES = [
  { type: 'Sortie', lines: 'sortie_items', bons: 'bons_sortie', key: 'bon_sortie_id', sign: -1 },
  { type: 'Comptant', lines: 'comptant_items', bons: 'bons_comptant', key: 'bon_comptant_id', sign: -1 },
  { type: 'AvoirClient', lines: 'avoir_client_items', bons: 'avoirs_client', key: 'avoir_client_id', sign: 1 },
  { type: 'AvoirComptant', lines: 'avoir_comptant_items', bons: 'avoirs_comptant', key: 'avoir_comptant_id', sign: 1 },
  { type: 'AvoirFournisseur', lines: 'avoir_fournisseur_items', bons: 'avoirs_fournisseur', key: 'avoir_fournisseur_id', sign: -1 },
];
const LOG_TABLE = 'stock_unit_repair_log';
const round = (value) => Number(Number(value).toFixed(12));

// A sale turned into an avoir still counts: its stock came back through the
// avoir lines, which count too. Only cancelled documents moved nothing.
const inEffectSql = (alias) => `LOWER(COALESCE(${alias}.statut, '')) NOT LIKE '%annul%'`;

// DDL commits implicitly in MySQL: call it before beginTransaction, never inside.
export async function ensureUnitStockRepairLog(connection) {
  await connection.query(`CREATE TABLE IF NOT EXISTS ${LOG_TABLE} (
    id INT AUTO_INCREMENT PRIMARY KEY,
    line_type VARCHAR(30) NOT NULL,
    line_id INT NOT NULL,
    product_snapshot_id INT NULL,
    product_id INT NULL,
    variant_id INT NULL,
    correction DECIMAL(24,12) NOT NULL,
    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_line (line_type, line_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

// since: lots created from this moment are repaired (the stock reset of the count).
// until: documents created from this moment already ran on the converting server.
export async function findUnitStockRepairs(connection, { since, until }) {
  if (!since || !until) throw new Error('since and until are required');
  const [[logTable]] = await connection.query(
    'SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [LOG_TABLE]
  );
  const repairs = [];
  for (const source of SOURCES) {
    const [rows] = await connection.query(`
      SELECT i.id line_id, b.id bon_id, b.statut, b.created_at bon_created_at,
             i.product_id, i.variant_id, i.unit_id, pu.unit_name, pu.conversion_factor,
             i.quantite, i.product_snapshot_id, ps.quantite lot_quantite
        FROM ${source.lines} i
        JOIN ${source.bons} b ON b.id = i.${source.key}
        JOIN product_units pu ON pu.id = i.unit_id AND pu.product_id = i.product_id
        JOIN product_snapshot ps ON ps.id = i.product_snapshot_id
       WHERE ${inEffectSql('b')}
         AND ps.created_at >= ? AND b.created_at < ?
         AND pu.conversion_factor > 0 AND pu.conversion_factor <> 1 AND COALESCE(pu.is_default, 0) = 0
         AND i.quantite <> 0
         ${Number(logTable.n) ? `AND NOT EXISTS (SELECT 1 FROM ${LOG_TABLE} l WHERE l.line_type = ? AND l.line_id = i.id)` : ''}
       ORDER BY b.created_at, i.id`,
    Number(logTable.n) ? [since, until, source.type] : [since, until]);
    for (const row of rows) {
      const quantity = Number(row.quantite);
      const factor = Number(row.conversion_factor);
      repairs.push({
        type: source.type,
        line_id: Number(row.line_id),
        bon_id: Number(row.bon_id),
        statut: row.statut,
        bon_created_at: row.bon_created_at,
        product_id: Number(row.product_id),
        variant_id: row.variant_id ? Number(row.variant_id) : null,
        unit_name: row.unit_name,
        quantite: quantity,
        factor,
        product_snapshot_id: Number(row.product_snapshot_id),
        correction: round(source.sign * quantity * (factor - 1)),
      });
    }
  }
  return repairs;
}

// Applies the repairs in the caller's transaction and logs each line, so a
// second run never repairs the same line twice. The log table must exist.
export async function applyUnitStockRepairs(connection, repairs) {
  const lots = new Map();
  const productsDelta = new Map();
  const variantsDelta = new Map();
  for (const repair of repairs) {
    lots.set(repair.product_snapshot_id, round((lots.get(repair.product_snapshot_id) || 0) + repair.correction));
    const target = repair.variant_id ? variantsDelta : productsDelta;
    const id = repair.variant_id || repair.product_id;
    target.set(id, round((target.get(id) || 0) + repair.correction));
  }
  const ids = (map) => [...map.keys()].sort((a, b) => a - b);
  if (productsDelta.size) await connection.query('SELECT id FROM products WHERE id IN (?) FOR UPDATE', [ids(productsDelta)]);
  if (variantsDelta.size) await connection.query('SELECT id FROM product_variants WHERE id IN (?) FOR UPDATE', [ids(variantsDelta)]);
  if (lots.size) await connection.query('SELECT id FROM product_snapshot WHERE id IN (?) FOR UPDATE', [ids(lots)]);
  for (const id of ids(lots)) {
    await connection.query('UPDATE product_snapshot SET quantite = quantite + ? WHERE id = ?', [lots.get(id), id]);
  }
  for (const id of ids(productsDelta)) {
    await connection.query('UPDATE products SET quantite = COALESCE(quantite, 0) + ? WHERE id = ?', [productsDelta.get(id), id]);
  }
  for (const id of ids(variantsDelta)) {
    await connection.query('UPDATE product_variants SET stock_quantity = COALESCE(stock_quantity, 0) + ? WHERE id = ?', [variantsDelta.get(id), id]);
  }
  for (const repair of repairs) {
    await connection.query(
      `INSERT INTO ${LOG_TABLE} (line_type, line_id, product_snapshot_id, product_id, variant_id, correction) VALUES (?, ?, ?, ?, ?, ?)`,
      [repair.type, repair.line_id, repair.product_snapshot_id, repair.product_id, repair.variant_id, repair.correction]
    );
  }
  return { lots: lots.size, products: productsDelta.size, variants: variantsDelta.size, lines: repairs.length };
}
