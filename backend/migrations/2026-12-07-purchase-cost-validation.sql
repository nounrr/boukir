-- Pending purchases increase stock quantity at creation, but only validated
-- purchases participate in average costs. Keep inventory baseline weights.
CREATE OR REPLACE VIEW inventory_cost_quantities AS
 SELECT b.snapshot_id AS product_snapshot_id, b.quantity AS quantite, b.average_cost AS cout_revient
 FROM inventory_count_stock_baselines b
 WHERE NOT EXISTS (SELECT 1 FROM inventory_count_stock_baselines newer
   WHERE newer.product_id = b.product_id AND newer.variant_id <=> b.variant_id
     AND newer.snapshot_id > b.snapshot_id)
 UNION ALL
 SELECT ci.product_snapshot_id,
   ci.quantite * CASE WHEN EXISTS (SELECT 1 FROM inventory_count_stock_baselines b
     WHERE b.product_id = ps.product_id AND b.variant_id <=> ps.variant_id)
     THEN COALESCE(NULLIF(pu.conversion_factor, 0), 1) ELSE 1 END AS quantite,
   ps.cout_revient
 FROM commande_items ci
 JOIN product_snapshot ps ON ps.id = ci.product_snapshot_id
 LEFT JOIN product_units pu ON pu.id = ci.unit_id AND pu.product_id = ci.product_id
 WHERE NOT EXISTS (SELECT 1 FROM inventory_count_stock_baselines b
   WHERE b.product_id = ps.product_id AND b.variant_id <=> ps.variant_id
     AND ps.id <= b.snapshot_id)
   AND COALESCE(ps.en_validation, 1) <> 0
   AND NOT EXISTS (SELECT 1 FROM bons_commande bc
     WHERE bc.id = ps.bon_commande_id AND COALESCE(bc.statut, '') <> 'Validé');
