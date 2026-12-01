import { Router } from 'express';
import pool from '../db/pool.js';
import { deliveryCatalog } from '../utils/deliveryRuns.js';
import { publicTracking } from '../utils/deliveryTracking.js';

/**
 * Suivi de livraison pour le client, sans compte : GET /api/delivery-tracking/public/:token.
 * Le jeton (signé par le serveur) ne vaut que pour un bon d'une tournée, et seulement tant qu'elle est en cours.
 */
export function createPublicDeliveryTrackingRouter(db = pool, { secret } = {}) {
  const router = Router();
  router.get('/:token', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.set('X-Robots-Tag', 'noindex');
      res.json(await publicTracking(db, req.params.token, { catalog: await deliveryCatalog(db), secret }));
    } catch (error) {
      if (error.status) return res.status(error.status).json({ message: error.message });
      next(error);
    }
  });
  return router;
}

export default createPublicDeliveryTrackingRouter();
