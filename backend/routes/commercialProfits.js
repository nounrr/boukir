import { Router } from 'express';
import pool from '../db/pool.js';
import { ensureCommercialProfitSchema, getCommercialProfitReport } from '../utils/commercialProfit.js';
import { buildChargePeriod } from '../utils/chargePeriod.js';

export function createCommercialProfitsRouter(db = pool) {
  const router = Router();
  router.use((req, res, next) => req.user?.type_compte == null && ['PDG', 'Commercial'].includes(req.user?.role)
    ? next() : res.status(403).json({ message: 'Les profits commerciaux sont réservés au PDG et au commercial concerné.' }));
  router.get('/', async (req, res, next) => {
    let connection;
    try {
      const own = req.user.role === 'Commercial';
      const raw = req.query.commercial_id;
      const commercialId = own ? Number(req.user.id) : raw == null || raw === '' ? null : Number(raw);
      if (commercialId !== null && (!Number.isSafeInteger(commercialId) || commercialId <= 0)) return res.status(400).json({ message: 'Commercial invalide.' });
      if (own && raw != null && Number(raw) !== commercialId) return res.status(403).json({ message: 'Vous ne pouvez consulter que vos propres profits.' });
      buildChargePeriod({ from: req.query.from, to: req.query.to });
      const page = Number(req.query.page || 1), limit = Number(req.query.limit || 100);
      if (!Number.isSafeInteger(page) || page <= 0 || !Number.isSafeInteger(limit) || limit <= 0 || limit > 200) return res.status(400).json({ message: 'Pagination invalide.' });
      await ensureCommercialProfitSchema(db);
      connection = await db.getConnection();
      await connection.query('SET TRANSACTION READ ONLY');
      await connection.beginTransaction();
      const report = await getCommercialProfitReport(connection, { commercialId, from: req.query.from, to: req.query.to, page, limit, alertsOnly: req.query.alerts_only === '1' });
      await connection.commit();
      res.set('Cache-Control', 'no-store').json(report);
    } catch (error) { if (connection) await connection.rollback().catch(() => {}); if (error.statusCode) return res.status(error.statusCode).json({ message: error.message }); next(error); }
    finally { connection?.release(); }
  });
  return router;
}
export default createCommercialProfitsRouter();
