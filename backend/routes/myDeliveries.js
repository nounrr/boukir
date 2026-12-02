import { Router } from 'express';
import jwt from 'jsonwebtoken';

import pool from '../db/pool.js';
import { getJwtSecret } from '../middleware/auth.js';
import { deliveryCatalog } from '../utils/deliveryRuns.js';
import { customerDeliveries } from '../utils/deliveryTracking.js';

/**
 * GET /api/users/auth/deliveries : the signed-in customer's bons on their way right now (any bon type), with the
 * truck, their delivery point and the road left. Polled by the site's floating truck and by the app.
 * A back-office token (it has a role) is not a customer: it gets an empty list.
 */
export function createMyDeliveriesRouter(db = pool, { secret } = {}) {
  const router = Router();
  router.get('/deliveries', async (req, res, next) => {
    try {
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : null;
      let payload = null;
      try {
        payload = token ? jwt.verify(token, secret ?? getJwtSecret()) : null;
      } catch {
        payload = null;
      }
      if (!payload?.id) return res.status(401).json({ message: 'Token manquant ou invalide' });
      res.set('Cache-Control', 'no-store');
      if (payload.role != null && String(payload.role).trim()) return res.json({ deliveries: [] });
      res.json({ deliveries: await customerDeliveries(db, await deliveryCatalog(db), Number(payload.id)) });
    } catch (error) {
      next(error);
    }
  });
  return router;
}

export default createMyDeliveriesRouter();
