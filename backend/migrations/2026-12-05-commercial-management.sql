SET @role_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'role');
SET @role_null = (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'role');
SET @role_default = (SELECT COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'role');
SET @role_sql = IF(@role_type LIKE 'enum(%' AND LOCATE("'Commercial'", @role_type) = 0,
 CONCAT('ALTER TABLE employees MODIFY COLUMN role ', LEFT(@role_type, CHAR_LENGTH(@role_type) - 1), ",'Commercial') ", IF(@role_null = 'NO', 'NOT NULL ', 'NULL '), IF(@role_default IS NULL, IF(@role_null = 'NO', '', 'DEFAULT NULL'), CONCAT('DEFAULT ', QUOTE(@role_default)))), 'SELECT 1');
PREPARE commercial_role_stmt FROM @role_sql;
EXECUTE commercial_role_stmt;
DEALLOCATE PREPARE commercial_role_stmt;

CREATE TABLE IF NOT EXISTS commercial_projets (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    commercial_id INT NOT NULL,
    nom VARCHAR(180) NOT NULL,
    description TEXT NULL,
    client_nom VARCHAR(180) NULL,
    adresse VARCHAR(500) NULL,
    statut VARCHAR(30) NOT NULL DEFAULT 'À préparer',
    date_debut DATE NULL, date_fin DATE NULL,
    created_by INT NULL, updated_by INT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_commercial_projets_owner (commercial_id),
    CONSTRAINT fk_commercial_projet_owner FOREIGN KEY (commercial_id) REFERENCES employees(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS commercial_projet_employees (
    projet_id INT NOT NULL, employee_id INT NOT NULL,
    PRIMARY KEY (projet_id, employee_id), KEY idx_commercial_assignment_employee (employee_id),
    CONSTRAINT fk_commercial_assignment_project FOREIGN KEY (projet_id) REFERENCES commercial_projets(id) ON DELETE CASCADE,
    CONSTRAINT fk_commercial_assignment_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

SET @price_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'prix_commercial');
SET @price_sql = IF(@price_exists = 0, 'ALTER TABLE products ADD COLUMN prix_commercial DECIMAL(18,6) NULL DEFAULT NULL', 'SELECT 1');
PREPARE commercial_price_stmt FROM @price_sql;
EXECUTE commercial_price_stmt;
DEALLOCATE PREPARE commercial_price_stmt;

SET @price_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'prix_commercial_2');
SET @price_sql = IF(@price_exists = 0, 'ALTER TABLE products ADD COLUMN prix_commercial_2 DECIMAL(18,6) NULL DEFAULT NULL', 'SELECT 1');
PREPARE commercial_price_stmt FROM @price_sql;
EXECUTE commercial_price_stmt;
DEALLOCATE PREPARE commercial_price_stmt;

SET @price_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'prix_commercial');
SET @price_sql = IF(@price_exists = 0, 'ALTER TABLE product_variants ADD COLUMN prix_commercial DECIMAL(18,6) NULL DEFAULT NULL', 'SELECT 1');
PREPARE commercial_price_stmt FROM @price_sql;
EXECUTE commercial_price_stmt;
DEALLOCATE PREPARE commercial_price_stmt;

SET @price_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_variants' AND COLUMN_NAME = 'prix_commercial_2');
SET @price_sql = IF(@price_exists = 0, 'ALTER TABLE product_variants ADD COLUMN prix_commercial_2 DECIMAL(18,6) NULL DEFAULT NULL', 'SELECT 1');
PREPARE commercial_price_stmt FROM @price_sql;
EXECUTE commercial_price_stmt;
DEALLOCATE PREPARE commercial_price_stmt;
