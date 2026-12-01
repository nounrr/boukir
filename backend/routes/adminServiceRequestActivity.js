import { Router } from 'express';
import pool from '../db/pool.js';

const router = Router();

// Both histories are append-only. Read receipts are per employee and per event,
// so a delayed transaction or another employee reading cannot hide an update.
const activitySql = `
  SELECT 'request' AS source, h.id, h.request_id, sr.request_number,
    h.event_type, h.old_status, h.new_status, h.old_value, h.new_value,
    h.actor_type, h.actor_name, h.created_at, receipt.read_at
  FROM service_request_history h
  JOIN service_requests sr ON sr.id = h.request_id AND sr.deleted_at IS NULL
  LEFT JOIN service_request_activity_reads receipt
    ON receipt.employee_id = ? AND receipt.source = 'request' AND receipt.event_id = h.id
  UNION ALL
  SELECT 'intervention' AS source, h.id, si.service_request_id AS request_id, sr.request_number,
    h.event_type, h.old_status, h.new_status, h.old_value, h.new_value,
    h.actor_type, h.actor_name, h.created_at, receipt.read_at
  FROM service_intervention_history h
  JOIN service_interventions si ON si.id = h.intervention_id
  JOIN service_requests sr ON sr.id = si.service_request_id AND sr.deleted_at IS NULL
  LEFT JOIN service_request_activity_reads receipt
    ON receipt.employee_id = ? AND receipt.source = 'intervention' AND receipt.event_id = h.id`;

function parseJson(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
}

router.get('/activity', async (req, res, next) => {
  try {
    const employeeId = Number(req.user.id);
    const [[rows], [counts]] = await Promise.all([
      pool.query(`SELECT * FROM (${activitySql}) activity
        ORDER BY created_at DESC, source, id DESC LIMIT 50`, [employeeId, employeeId]),
      pool.query(`SELECT COUNT(*) AS unread_count FROM (${activitySql}) activity
        WHERE read_at IS NULL`, [employeeId, employeeId]),
    ]);
    res.json({ unread_count: Number(counts[0]?.unread_count || 0), events: rows.map((row) => ({
      ...row, id: Number(row.id), request_id: Number(row.request_id),
      old_value: parseJson(row.old_value), new_value: parseJson(row.new_value),
    })) });
  } catch (error) { next(error); }
});

router.post('/activity/read', async (req, res, next) => {
  try {
    const { source, id } = req.body || {};
    if (!['request', 'intervention'].includes(source) || !Number.isSafeInteger(id) || id <= 0) {
      return res.status(422).json({ message: 'Notification invalide' });
    }
    // Select from the authorized feed instead of accepting arbitrary receipts.
    await pool.query(`INSERT IGNORE INTO service_request_activity_reads (employee_id, source, event_id)
      SELECT ?, source, id FROM (${activitySql}) activity WHERE source = ? AND id = ?`,
    [Number(req.user.id), Number(req.user.id), Number(req.user.id), source, id]);
    res.json({ success: true });
  } catch (error) { next(error); }
});

router.post('/activity/read-all', async (req, res, next) => {
  try {
    // This statement only marks committed events visible now. A later commit
    // stays unread, even if its auto-increment ID is lower than an earlier one.
    await pool.query(`INSERT IGNORE INTO service_request_activity_reads (employee_id, source, event_id)
      SELECT ?, source, id FROM (${activitySql}) activity WHERE read_at IS NULL`,
    [Number(req.user.id), Number(req.user.id), Number(req.user.id)]);
    res.json({ success: true });
  } catch (error) { next(error); }
});

export default router;
