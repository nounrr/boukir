SET @charge_column_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bons_charge' AND COLUMN_NAME = 'non_paye');
SET @charge_column_sql = IF(@charge_column_exists = 0, 'ALTER TABLE bons_charge ADD COLUMN non_paye TINYINT(1) NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE charge_column_stmt FROM @charge_column_sql;
EXECUTE charge_column_stmt;
DEALLOCATE PREPARE charge_column_stmt;

SET @charge_column_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bons_charge' AND COLUMN_NAME = 'reste');
SET @charge_column_sql = IF(@charge_column_exists = 0, 'ALTER TABLE bons_charge ADD COLUMN reste DECIMAL(12,2) NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE charge_column_stmt FROM @charge_column_sql;
EXECUTE charge_column_stmt;
DEALLOCATE PREPARE charge_column_stmt;

SET @charge_column_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bons_charge' AND COLUMN_NAME = 'montant_paye');
SET @charge_column_sql = IF(@charge_column_exists = 0, 'ALTER TABLE bons_charge ADD COLUMN montant_paye DECIMAL(12,2) NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE charge_column_stmt FROM @charge_column_sql;
EXECUTE charge_column_stmt;
DEALLOCATE PREPARE charge_column_stmt;

CREATE TABLE IF NOT EXISTS paiement_charge_nonpaye (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bon_charge_id INT NOT NULL,
  montant DECIMAL(12,2) NOT NULL,
  date_paiement DATETIME NOT NULL,
  mode_paiement VARCHAR(30) NOT NULL,
  note TEXT NULL,
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_charge_payment_date (date_paiement),
  CONSTRAINT fk_charge_payment_bon FOREIGN KEY (bon_charge_id) REFERENCES bons_charge(id) ON DELETE CASCADE
);
