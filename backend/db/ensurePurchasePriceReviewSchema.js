import pool from './pool.js';

export async function ensurePurchasePriceReviewSchema(db = pool) {
  // Enrollment is event driven; historical imports require the explicit monthly script.
  await db.query(`CREATE TABLE IF NOT EXISTS purchase_price_review_bons (
    bon_commande_id INT NOT NULL PRIMARY KEY,
    enrolled_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS purchase_price_reviews (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    bon_commande_id INT NOT NULL, product_id INT NOT NULL, variant_id INT NULL,
    variant_key INT NOT NULL DEFAULT 0,
    previous_purchase_price DECIMAL(18,6) NOT NULL,
    purchase_price DECIMAL(18,6) NOT NULL,
    reference_prices JSON NOT NULL, catalog_prices JSON NOT NULL,
    proposed_prices JSON NOT NULL, applied_prices JSON NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending', revision INT NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decided_at DATETIME NULL, decided_by INT NULL,
    UNIQUE KEY uq_purchase_review (bon_commande_id,product_id,variant_key,purchase_price),
    KEY idx_purchase_review_status (status,id),
    KEY idx_purchase_review_entity (product_id,variant_key,status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
