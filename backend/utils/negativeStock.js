// Stock below zero for the given products / variants, from the validated purchase lots (product_snapshot).
// Used to warn the team after a bon is saved; never throws to the caller's response.
const getPool = async () => (await import('../db/pool.js')).default;

export async function negativeStockOf(keys, dbArg) {
  if (!Array.isArray(keys) || !keys.length) return [];
  const db = dbArg ?? (await getPool());
  const where = keys.map(() => '(ps.product_id = ? AND ps.variant_id <=> ?)').join(' OR ');
  const params = keys.flatMap((key) => [key.product_id, key.variant_id ?? null]);
  const [rows] = await db.query(
    `SELECT ps.product_id, ps.variant_id, MAX(p.designation) AS designation, MAX(pv.variant_name) AS variant_name, SUM(ps.quantite) AS quantite
       FROM product_snapshot ps
       JOIN products p ON p.id = ps.product_id
       LEFT JOIN product_variants pv ON pv.id = ps.variant_id
      WHERE ps.en_validation = 1 AND (${where})
      GROUP BY ps.product_id, ps.variant_id
     HAVING SUM(ps.quantite) < 0`,
    params
  );
  return rows.map((row) => ({
    product_id: Number(row.product_id),
    variant_id: row.variant_id == null ? null : Number(row.variant_id),
    designation: [row.designation, row.variant_name].filter(Boolean).join(' – '),
    quantite: Number(row.quantite),
  }));
}
