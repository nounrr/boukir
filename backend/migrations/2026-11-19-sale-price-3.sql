-- Generated prices cover existing and future rows, including direct MySQL edits.
-- Existing prices and stock quantities are preserved.
ALTER TABLE products ADD COLUMN prix_vente_3 DECIMAL(18,6)
 GENERATED ALWAYS AS (ROUND(COALESCE(prix_vente_2, 0) * 0.97, 6)) STORED AFTER prix_vente_2;
ALTER TABLE product_variants ADD COLUMN prix_vente_3 DECIMAL(18,6)
 GENERATED ALWAYS AS (ROUND(COALESCE(prix_vente_2, 0) * 0.97, 6)) STORED AFTER prix_vente_2;
ALTER TABLE product_snapshot ADD COLUMN prix_vente_3 DECIMAL(18,6)
 GENERATED ALWAYS AS (ROUND(COALESCE(prix_vente_2, 0) * 0.97, 6)) STORED AFTER prix_vente_2;
