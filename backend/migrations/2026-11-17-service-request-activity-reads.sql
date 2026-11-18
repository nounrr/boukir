CREATE TABLE IF NOT EXISTS service_request_activity_reads (
  employee_id INT NOT NULL,
  source ENUM('request', 'intervention') NOT NULL,
  event_id BIGINT UNSIGNED NOT NULL,
  read_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (employee_id, source, event_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
