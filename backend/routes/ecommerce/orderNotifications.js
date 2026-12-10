import { Router } from 'express';
import pool from '../../db/pool.js';
import { verifyToken } from '../../middleware/auth.js';
import { ensureEcommerceOrderNotificationSchema } from '../../utils/ecommerceOrderNotifications.js';
import { loadEcommerceOrderNotificationsAccess } from '../../utils/ecommerceBonPermissions.js';

const router = Router();
router.use(verifyToken, async (req, res, next) => {
  try {
    if (!req.user?.cin || !(await loadEcommerceOrderNotificationsAccess(req.user))) return res.status(403).json({ message: 'Accès aux notifications e-commerce non autorisé.' });
    next();
  } catch (error) { next(error); }
});

const feed = `FROM ecommerce_order_notifications n
  JOIN ecommerce_orders o ON o.id = n.order_id
  LEFT JOIN ecommerce_order_notification_reads r ON r.order_id = n.order_id AND r.employee_id = ?`;

router.get('/', async (req, res, next) => {
  try {
    await ensureEcommerceOrderNotificationSchema();
    const employeeId = Number(req.user.id);
    const [[rows], [counts]] = await Promise.all([
      pool.query(`SELECT n.order_id, n.created_at, o.order_number, o.customer_name,
        o.total_amount, o.status, r.read_at ${feed}
        ORDER BY n.created_at DESC, n.order_id DESC LIMIT 50`, [employeeId]),
      pool.query(`SELECT COUNT(*) AS unread_count ${feed} WHERE r.read_at IS NULL`, [employeeId]),
    ]);
    res.json({ unread_count: Number(counts[0]?.unread_count || 0), orders: rows.map(row => ({
      ...row, order_id: Number(row.order_id), total_amount: Number(row.total_amount || 0),
    })) });
  } catch (error) { next(error); }
});

router.post('/read', async (req, res, next) => {
  try {
    const orderId = req.body?.order_id;
    if (!Number.isSafeInteger(orderId) || orderId <= 0) return res.status(422).json({ message: 'Notification invalide.' });
    await ensureEcommerceOrderNotificationSchema();
    await pool.query(`INSERT IGNORE INTO ecommerce_order_notification_reads (employee_id, order_id)
      SELECT ?, n.order_id FROM ecommerce_order_notifications n
      JOIN ecommerce_orders o ON o.id = n.order_id WHERE n.order_id = ?`, [Number(req.user.id), orderId]);
    res.json({ success: true });
  } catch (error) { next(error); }
});

router.post('/read-all', async (req, res, next) => {
  try {
    await ensureEcommerceOrderNotificationSchema();
    await pool.query(`INSERT IGNORE INTO ecommerce_order_notification_reads (employee_id, order_id)
      SELECT ?, n.order_id FROM ecommerce_order_notifications n
      JOIN ecommerce_orders o ON o.id = n.order_id`, [Number(req.user.id)]);
    res.json({ success: true });
  } catch (error) { next(error); }
});

export default router;
