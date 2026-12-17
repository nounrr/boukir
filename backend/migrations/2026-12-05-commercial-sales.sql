-- Bon commercial is a Sortie subtype: same stock movements and client ledger.

SET @commercial_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contacts' AND COLUMN_NAME = 'is_commercial');
SET @commercial_sql = IF(@commercial_exists = 0, 'ALTER TABLE contacts ADD COLUMN is_commercial TINYINT(1) NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE commercial_stmt FROM @commercial_sql;
EXECUTE commercial_stmt;
DEALLOCATE PREPARE commercial_stmt;

SET @commercial_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contacts' AND COLUMN_NAME = 'commercial_id');
SET @commercial_sql = IF(@commercial_exists = 0, 'ALTER TABLE contacts ADD COLUMN commercial_id INT NULL', 'SELECT 1');
PREPARE commercial_stmt FROM @commercial_sql;
EXECUTE commercial_stmt;
DEALLOCATE PREPARE commercial_stmt;

SET @commercial_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bons_sortie' AND COLUMN_NAME = 'is_commercial');
SET @commercial_sql = IF(@commercial_exists = 0, 'ALTER TABLE bons_sortie ADD COLUMN is_commercial TINYINT(1) NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE commercial_stmt FROM @commercial_sql;
EXECUTE commercial_stmt;
DEALLOCATE PREPARE commercial_stmt;

SET @commercial_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bons_sortie' AND COLUMN_NAME = 'commercial_id');
SET @commercial_sql = IF(@commercial_exists = 0, 'ALTER TABLE bons_sortie ADD COLUMN commercial_id INT NULL', 'SELECT 1');
PREPARE commercial_stmt FROM @commercial_sql;
EXECUTE commercial_stmt;
DEALLOCATE PREPARE commercial_stmt;

SET @commercial_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bons_sortie' AND COLUMN_NAME = 'commercial_projet_id');
SET @commercial_sql = IF(@commercial_exists = 0, 'ALTER TABLE bons_sortie ADD COLUMN commercial_projet_id INT NULL', 'SELECT 1');
PREPARE commercial_stmt FROM @commercial_sql;
EXECUTE commercial_stmt;
DEALLOCATE PREPARE commercial_stmt;

SET @commercial_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bons_sortie' AND COLUMN_NAME = 'commercial_price_tier');
SET @commercial_sql = IF(@commercial_exists = 0, 'ALTER TABLE bons_sortie ADD COLUMN commercial_price_tier VARCHAR(20) NOT NULL DEFAULT ''commercial''', 'SELECT 1');
PREPARE commercial_stmt FROM @commercial_sql;
EXECUTE commercial_stmt;
DEALLOCATE PREPARE commercial_stmt;
