CREATE TABLE IF NOT EXISTS ecommerce_order_notifications (
  order_id INT NOT NULL PRIMARY KEY,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    KEY idx_order_notification_created (created_at, order_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS ecommerce_order_notification_reads (
  employee_id INT NOT NULL,
  order_id INT NOT NULL,
  read_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (employee_id, order_id)
) ENGINE=InnoDB;
