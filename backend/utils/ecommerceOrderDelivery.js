import { validateOrderTransition } from './ecommerceOrderWorkflow.js';
import { awardEcommerceOrderRemise } from './ecommerceOrderRemise.js';

// Called inside the delivery run transaction. A physical delivery may only
// complete an order that has already reached the shipping stage.
export async function completeEcommerceDelivery(db, id, employeeId) {
  const [[order]] = await db.query('SELECT * FROM ecommerce_orders WHERE id = ? FOR UPDATE', [id]);
  if (!order) throw Object.assign(new Error('Commande e-commerce introuvable.'), { status: 404 });
  validateOrderTransition(order.status, 'delivered');
  const paymentStatus = order.payment_method === 'cash_on_delivery' ? 'paid' : order.payment_status;
  await db.query("UPDATE ecommerce_orders SET status = 'delivered', livre = 1, delivered_at = COALESCE(delivered_at, NOW()), payment_status = ?, updated_at = NOW() WHERE id = ?", [paymentStatus, id]);
  if (order.status !== 'delivered') await db.query("INSERT INTO ecommerce_order_status_history (order_id, old_status, new_status, changed_by_type, notes, created_at) VALUES (?, ?, 'delivered', 'admin', ?, NOW())", [id, order.status, `Livraison terminée par employé #${employeeId}`]);
  await awardEcommerceOrderRemise(db, { ...order, status: 'delivered', payment_status: paymentStatus });
}
