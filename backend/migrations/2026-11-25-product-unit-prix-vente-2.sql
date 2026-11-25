-- NULL keeps automatic PV2 conversion for existing units.
SET @unit_pv2_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_units' AND COLUMN_NAME = 'prix_vente_2'
);
SET @unit_pv2_sql = IF(@unit_pv2_exists = 0,
  'ALTER TABLE product_units ADD COLUMN prix_vente_2 DECIMAL(10,2) DEFAULT NULL AFTER prix_vente', 'SELECT 1');
PREPARE unit_pv2_stmt FROM @unit_pv2_sql;
EXECUTE unit_pv2_stmt;
DEALLOCATE PREPARE unit_pv2_stmt;
