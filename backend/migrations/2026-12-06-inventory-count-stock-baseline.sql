-- Deploy before the backend code using inventory_cost_quantities.
-- This migration changes no stock. Application is an explicit maintenance task.
CREATE TABLE IF NOT EXISTS inventory_count_stock_runs (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 session_id BIGINT UNSIGNED NOT NULL,
 applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY uniq_count_stock_session (session_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS inventory_count_stock_baselines (
 snapshot_id INT NOT NULL PRIMARY KEY,
 run_id BIGINT UNSIGNED NOT NULL,
 product_id INT NOT NULL,
 variant_id INT NULL,
 quantity DECIMAL(18,3) NOT NULL,
 average_cost DECIMAL(18,6) NOT NULL,
 KEY idx_count_stock_entity (product_id, variant_id, snapshot_id)
) ENGINE=InnoDB;

-- Baseline weights stay immutable when the remaining lot stock is consumed.
-- Purchases after the baseline are expressed in the same base unit as the count.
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
   AND NOT EXISTS (SELECT 1 FROM bons_commande bc
     WHERE bc.id = ps.bon_commande_id AND bc.statut = 'Annulé');
