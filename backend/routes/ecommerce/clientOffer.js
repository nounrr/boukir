import { Router } from 'express';
import pool from '../../db/pool.js';
import { ecommerceCustomerId, ensureEcommerceProgramSchema, getClientOffer } from '../../utils/ecommerceClientProgram.js';

const router = Router();

/** Carte « vos prix baissent » du site et de l'application : seuil, chiffre d'affaires en ligne et reste à acheter. */
router.get('/', async (req, res, next) => {
  try {
    await ensureEcommerceProgramSchema();
    res.json(await getClientOffer(pool, ecommerceCustomerId(req.user)));
  } catch (error) { next(error); }
});

export default router;
