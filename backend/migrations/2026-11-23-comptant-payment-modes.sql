-- Preserve unknown modes on historical payments. New payments require an explicit mode in the API.
SET @payment_mode_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'paiement_boncomptant_nonpaye'
    AND COLUMN_NAME = 'mode_paiement'
);
SET @payment_mode_sql = IF(
  @payment_mode_exists = 0,
  'ALTER TABLE paiement_boncomptant_nonpaye ADD COLUMN mode_paiement VARCHAR(30) NULL AFTER date_paiement',
  'SELECT 1'
);
PREPARE payment_mode_stmt FROM @payment_mode_sql;
EXECUTE payment_mode_stmt;
DEALLOCATE PREPARE payment_mode_stmt;
