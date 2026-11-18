-- Preserve fractional stock when selecting an existing unit (e.g. 3m, 7pcs, 350m).
-- Widening columns preserves all existing values; no catalogue unit is changed here.
ALTER TABLE products
 MODIFY quantite DECIMAL(24,12) NULL DEFAULT 0,
 MODIFY stock_partage_ecom_qty DECIMAL(24,12) NOT NULL DEFAULT 0,
 MODIFY kg DECIMAL(18,6) NULL DEFAULT NULL,
 MODIFY prix_vente_2 DECIMAL(18,6) NOT NULL DEFAULT 0;
ALTER TABLE product_units MODIFY conversion_factor DECIMAL(24,12) NULL DEFAULT 1;
ALTER TABLE product_variants
 MODIFY stock_quantity DECIMAL(24,12) NULL DEFAULT 0,
 MODIFY prix_vente_2 DECIMAL(18,6) NOT NULL DEFAULT 0;
ALTER TABLE product_snapshot
 MODIFY quantite DECIMAL(24,12) NOT NULL DEFAULT 0,
 MODIFY prix_vente_2 DECIMAL(18,6) NOT NULL DEFAULT 0;
ALTER TABLE depot_stock_snapshots MODIFY quantite DECIMAL(24,12) NOT NULL DEFAULT 0;
ALTER TABLE transfert_stock_items MODIFY quantite_base DECIMAL(24,12) NOT NULL;
