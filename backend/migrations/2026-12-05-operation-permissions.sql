-- Preserve existing action access; permissions can be revoked from Autorisations.

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_produit_creer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_produit_creer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_produit_modifier');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_produit_modifier TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_produit_archiver');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_produit_archiver TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_stock_corriger');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_stock_corriger TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_categories_gerer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_categories_gerer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_marques_gerer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_marques_gerer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_photos_gerer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_photos_gerer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_noms_corriger');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_noms_corriger TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_images_ameliorer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_images_ameliorer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_depot_transferer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_depot_transferer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_depot_annuler');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_depot_annuler TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_import_produits');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_import_produits TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_import_contacts');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_import_contacts TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_charge_creer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_charge_creer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_charge_modifier');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_charge_modifier TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_charge_supprimer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_charge_supprimer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_charge_regler');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_charge_regler TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_charge_paiement_supprimer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_charge_paiement_supprimer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_bon_creer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_bon_creer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_bon_modifier');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_bon_modifier TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_bon_supprimer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_bon_supprimer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_paiement_creer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_paiement_creer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_paiement_modifier');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_paiement_modifier TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;

SET @permission_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'autor_paiement_supprimer');
SET @permission_sql = IF(@permission_exists = 0, 'ALTER TABLE employees ADD COLUMN autor_paiement_supprimer TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE permission_stmt FROM @permission_sql;
EXECUTE permission_stmt;
DEALLOCATE PREPARE permission_stmt;
