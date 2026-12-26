// The shop reads the price and stock of a variant by variant_id alone. The (product_id, variant_id) index cannot
// serve that: without this one, MySQL reads the whole table again for every variant.
export async function ensureProductSnapshotIndexes(db) {
  const [tables] = await db.query("SHOW TABLES LIKE 'product_snapshot'");
  if (!tables.length) return;
  const [indexes] = await db.query("SHOW INDEX FROM product_snapshot WHERE Column_name = 'variant_id' AND Seq_in_index = 1");
  if (indexes.length) return;
  try {
    await db.query('CREATE INDEX idx_product_snapshot_variant ON product_snapshot (variant_id)');
  } catch (error) {
    if (error?.code !== 'ER_DUP_KEYNAME') throw error;
  }
}
