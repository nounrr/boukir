CREATE TABLE IF NOT EXISTS commercial_mises_disposition (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    commercial_id INT NOT NULL,
    date_remise DATE NOT NULL,
    note TEXT NULL,
    created_by INT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_commercial_remise_owner (commercial_id, date_remise),
    CONSTRAINT fk_commercial_remise_owner FOREIGN KEY (commercial_id) REFERENCES employees(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS commercial_mise_disposition_items (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    remise_id INT NOT NULL,
    product_id INT NOT NULL,
    variant_id INT NULL,
    unit_id INT NULL,
    designation VARCHAR(255) NOT NULL,
    variant_name VARCHAR(255) NULL,
    unit_name VARCHAR(255) NULL,
    quantite DECIMAL(18,6) NOT NULL,
    CONSTRAINT fk_commercial_remise_item FOREIGN KEY (remise_id) REFERENCES commercial_mises_disposition(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
