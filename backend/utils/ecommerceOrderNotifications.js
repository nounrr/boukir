import pool from '../db/pool.js';
import { getIO } from '../socket/socketServer.js';

export const ecommerceOrderNotificationSchema = [
  `CREATE TABLE IF NOT EXISTS ecommerce_order_notifications (
    order_id INT NOT NULL PRIMARY KEY,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    KEY idx_order_notification_created (created_at, order_id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS ecommerce_order_notification_reads (
    employee_id INT NOT NULL,
    order_id INT NOT NULL,
    read_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (employee_id, order_id)
  ) ENGINE=InnoDB`,
];

let schemaReady;
export function ensureEcommerceOrderNotificationSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      for (const sql of ecommerceOrderNotificationSchema) await pool.query(sql);
    })().catch(error => { schemaReady = undefined; throw error; });
  }
  return schemaReady;
}

// The event is inserted in the same transaction as the order, for guests and
// registered customers alike. Rolling back checkout also rolls back the alert.
export async function recordEcommerceOrderNotification(connection, orderId) {
  await connection.query('INSERT IGNORE INTO ecommerce_order_notifications (order_id) VALUES (?)', [orderId]);
}

// Only call after commit. No customer information is broadcast over the socket;
// authenticated employees reload the durable feed, also recovered by polling.
export function emitEcommerceOrderCreated(orderId) {
  try { getIO().to('ecommerce-order-notifications').emit('ecommerce-order:created', { order_id: orderId }); }
  catch { /* A separate HTTP worker or test may not have a socket server. */ }
}
