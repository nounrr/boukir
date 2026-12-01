// Prices are expressed in the product's current base unit. A recorded zero is
// a price, not a missing source. Product and variant snapshots never mix.
export async function enrichCountItems(db, sessionId, items, showInternalPrices) {
  if (!items.length) return items;
  const priceSelect = showInternalPrices ? `,
    CASE WHEN ps.id IS NOT NULL THEN ps.prix_achat
      WHEN ci.id IS NOT NULL THEN ci.prix_unitaire / COALESCE(NULLIF(pu.conversion_factor, 0), 1)
      ELSE p.prix_achat END AS prix_achat,
    CASE WHEN ps.id IS NOT NULL THEN 'snapshot' WHEN ci.id IS NOT NULL THEN 'commande'
      ELSE 'product' END AS prix_achat_source,
    COALESCE(ps.id, ci.bon_commande_id) AS prix_achat_source_id` : '';
  const priceJoins = showInternalPrices ? `
    LEFT JOIN product_snapshot ps ON ps.id = (
      SELECT s.id FROM product_snapshot s
      WHERE s.product_id = e.product_id AND s.variant_id <=> e.variant_id
      ORDER BY s.created_at DESC, s.id DESC LIMIT 1)
    LEFT JOIN commande_items ci ON ps.id IS NULL AND ci.id = (
      SELECT i.id FROM commande_items i JOIN bons_commande b ON b.id = i.bon_commande_id
      WHERE i.product_id = e.product_id AND i.variant_id <=> e.variant_id
      ORDER BY b.date_creation DESC, b.id DESC, i.id DESC LIMIT 1)
    LEFT JOIN product_units pu ON pu.id = ci.unit_id AND pu.product_id = e.product_id` : '';
  const [details] = await db.query(`SELECT e.entity_key, p.base_unit,
      COALESCE(NULLIF(pv.image_url, ''), p.image_url) AS image_url ${priceSelect}
    FROM (SELECT DISTINCT entity_key, product_id, variant_id FROM inventory_count_entries
      WHERE session_id = ? AND entity_key IN (${items.map(() => '?').join(',')})) e
    LEFT JOIN products p ON p.id = e.product_id
    LEFT JOIN product_variants pv ON pv.id = e.variant_id AND pv.product_id = e.product_id
    ${priceJoins}`, [sessionId, ...items.map(item => item.entity_key)]);
  const byKey = new Map(details.map(row => [row.entity_key, row]));
  return items.map(item => {
    const row = byKey.get(item.entity_key);
    const base = { ...item, image_url: row?.image_url || null, base_unit: row?.base_unit || 'u' };
    if (!showInternalPrices) return base;
    return { ...base, prix_achat: row?.prix_achat == null ? null : Number(row.prix_achat),
      prix_achat_source: row?.prix_achat_source || null,
      prix_achat_source_id: row?.prix_achat_source_id == null ? null : Number(row.prix_achat_source_id) };
  });
}
