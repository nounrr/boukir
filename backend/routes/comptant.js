import { canChangeValidatedBonStatus, hasFullBonEdit } from '../utils/operationPermissions.js';
import { assertCommercialCancellation } from '../utils/commercialCancellation.js';
import { ensureCommercialProfitSchema, loadCommercialProfitPrices, saveCommercialProfitPrices, commercialProfitOwner } from '../utils/commercialProfit.js';
import { allocateDuplicateSaleItems } from '../utils/duplicateSaleStock.js';
import {saveBonFreeLines,copyBonFreeLines} from '../utils/bonFreeLines.js';
import { ensureComptantPaymentCompletionSchema, trackComptantPaymentCompletion } from '../utils/comptantPaymentCompletion.js';
import { saveBonGerantNumber } from '../utils/bonContactNumbers.js';
import { validateSalePrices } from '../utils/employeeSalePrice.js';
import express from 'express';
import pool from '../db/pool.js';
import { forbidRoles } from '../middleware/auth.js';
import { verifyToken } from '../middleware/auth.js';
import { resolveRemiseTarget } from '../utils/remiseTarget.js';
import { syncBonItemRemises } from '../utils/syncBonItemRemises.js';
import {
  buildComptantRemiseClientName,
  findComptantRemiseClientForBon,
  findOrCreateComptantRemiseClient,
} from '../utils/comptantRemiseClient.js';
import {
  comptantRemisePaymentGroupId,
  syncComptantRemisePayment,
} from '../utils/comptantRemisePayment.js';
import { applyStockDeltas, reconcileBonStockSnapshots, attachLatestStockLots, bonMovesStock, buildStockDeltaMaps, decrementSnapshotQuantities, mergeStockDeltaMaps, toCurrentStockItems } from '../utils/stock.js';
import { computeMouvementCalc } from '../utils/mouvementCalc.js';
import { insertBonLivraisons, validateBonItems } from '../utils/bonItems.js';
import { normalizeComptantModePaiement } from '../utils/paymentModes.js';
import { loadComptantPaymentVerificationAccess } from '../utils/comptantPaymentVerificationPermissions.js';
import {
  authorizeLowPrice,
  BonAuthorizationError,
  bonAuthorizationErrorPayload,
  isStatusCounted,
  recordBonExceptionAuthorizationUsage,
  reserveBonExceptionAuthorizations,
} from '../utils/bonExceptionAuthorization.js';

const router = express.Router();
router.use(async (_req, _res, next) => { try { await ensureCommercialProfitSchema(pool); next(); } catch (error) { next(error); } });

const averageSnapshotCoutRevientExpr = (itemAlias) => `COALESCE((
  SELECT SUM(COALESCE(ci_avg.cout_revient, 0) * ci_avg.quantite) / NULLIF(SUM(ci_avg.quantite), 0)
  FROM product_snapshot ps_avg
  JOIN inventory_cost_quantities ci_avg ON ci_avg.product_snapshot_id = ps_avg.id
  WHERE ps_avg.product_id = ${itemAlias}.product_id
    AND ((COALESCE(${itemAlias}.variant_id, ps.variant_id) IS NULL AND ps_avg.variant_id IS NULL)
      OR ps_avg.variant_id <=> COALESCE(${itemAlias}.variant_id, ps.variant_id))
    AND ci_avg.quantite IS NOT NULL
    AND ci_avg.quantite <> 0
    AND ps_avg.cout_revient IS NOT NULL
), p.cout_revient, ps.cout_revient, p.prix_achat, ps.prix_achat, 0)`;

async function ensureComptantPaymentsTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS paiement_boncomptant_nonpaye (
      id INT NOT NULL AUTO_INCREMENT,
      bon_comptant_id INT NOT NULL,
      montant DECIMAL(12,2) NOT NULL,
      date_paiement DATETIME NOT NULL,
      mode_paiement VARCHAR(30) NULL,
      note TEXT NULL,
      statut VARCHAR(50) NOT NULL DEFAULT 'Validé',
      created_by INT NULL,
      updated_by INT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_pbcnp_bon_id (bon_comptant_id),
      CONSTRAINT fk_pbcnp_bon_comptant
        FOREIGN KEY (bon_comptant_id) REFERENCES bons_comptant(id)
        ON DELETE CASCADE
    )
  `);
  const [modeCols] = await pool.query("SHOW COLUMNS FROM paiement_boncomptant_nonpaye LIKE 'mode_paiement'");
  if (!modeCols.length) {
    try {
      await pool.query("ALTER TABLE paiement_boncomptant_nonpaye ADD COLUMN mode_paiement VARCHAR(30) NULL AFTER date_paiement");
    } catch (error) {
      if (error.code !== 'ER_DUP_FIELDNAME') throw error;
    }
  }
  const [statutCols] = await pool.query("SHOW COLUMNS FROM paiement_boncomptant_nonpaye LIKE 'statut'");
  if (!Array.isArray(statutCols) || statutCols.length === 0) {
    await pool.query("ALTER TABLE paiement_boncomptant_nonpaye ADD COLUMN statut VARCHAR(50) NOT NULL DEFAULT 'Validé' AFTER note");
  }
}

async function ensureBonsComptantMontantIgnorerColumn() {
  try {
    const [rows] = await pool.query("SHOW COLUMNS FROM bons_comptant LIKE 'montant_ignorer'");
    if (!Array.isArray(rows) || rows.length === 0) {
      await pool.query("ALTER TABLE bons_comptant ADD COLUMN montant_ignorer DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER montant_total");
    }
  } catch (error) {
    console.error('ensureBonsComptantMontantIgnorerColumn:', error);
    throw error;
  }
}

// Initialisé une seule fois au démarrage. Les anciens appels exécutaient
// CREATE TABLE + SHOW COLUMNS sur chaque requête, ce qui est particulièrement
// coûteux lorsque MySQL est distant en production.
async function ensureBonsComptantModePaiementColumn() {
  const [rows] = await pool.query("SHOW COLUMNS FROM bons_comptant LIKE 'mode_paiement'");
  if (!Array.isArray(rows) || rows.length === 0) {
    try {
      await pool.query("ALTER TABLE bons_comptant ADD COLUMN mode_paiement VARCHAR(30) NOT NULL DEFAULT 'Espèces' AFTER montant_ignorer");
    } catch (error) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }
  }
}

const comptantSchemaReady = (async () => {
  await Promise.all([
    ensureComptantPaymentsTable(),
    ensureComptantPaymentCompletionSchema(),
    ensureBonsComptantMontantIgnorerColumn(),
  ]);
  await ensureBonsComptantModePaiementColumn();
})();
comptantSchemaReady.catch((error) => {
  console.error('Initialisation schéma comptant:', error);
});

const normalizeSqlDateTime = (value) => {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return `${s.replace('T', ' ')}:00`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s} 00:00:00`;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ');
};

const parseBooleanFlag = (value) => (
  value === true ||
  value === 1 ||
  value === '1' ||
  (typeof value === 'string' && value.toLowerCase() === 'true')
);

function computeComptantRemiseTotal(items) {
  const total = (Array.isArray(items) ? items : []).reduce((sum, item) => {
    const qte = Number(item?.quantite || 0);
    const prixUnitaire = Number(item?.prix_unitaire || 0);
    const remiseMontant = Number(item?.remise_montant || 0);
    const remisePourcentage = Number(item?.remise_pourcentage || 0);
    const remiseUnitaire = remiseMontant !== 0
      ? remiseMontant
      : (remisePourcentage !== 0 ? (prixUnitaire * remisePourcentage) / 100 : 0);
    return sum + (qte * remiseUnitaire);
  }, 0);
  return Math.max(0, Math.round(total * 100) / 100);
}

async function sumComptantBonPayments(db, bonComptantId) {
  const [rows] = await db.execute(
    `SELECT COALESCE(SUM(montant), 0) AS total
       FROM paiement_boncomptant_nonpaye
      WHERE bon_comptant_id = ?
        AND LOWER(COALESCE(statut, '')) NOT LIKE 'annul%'`,
    [bonComptantId]
  );
  return Number(rows?.[0]?.total || 0);
}

const roundMoney = (value) => Number((Number(value || 0)).toFixed(2));

const sumPaymentPayloadAmounts = (payments = []) => (
  (Array.isArray(payments) ? payments : []).reduce((sum, payment) => {
    const montant = Number(payment?.montant || 0);
    return sum + (Number.isFinite(montant) && montant > 0 ? montant : 0);
  }, 0)
);

async function assertComptantPaymentsWithinTotal(db, bonComptantId, montantTotal, incomingPayments = [], options = {}) {
  const totalBon = roundMoney(montantTotal);
  const dejaPaye = bonComptantId ? await sumComptantBonPayments(db, bonComptantId) : 0;
  const montantEntrant = sumPaymentPayloadAmounts(incomingPayments);
  const totalPaye = roundMoney(dejaPaye + montantEntrant);
  const reste = Math.max(0, roundMoney(totalBon - dejaPaye));

  if (totalPaye > totalBon + 0.000001) {
    throw Object.assign(
      new Error(`Le total paye (${totalPaye.toFixed(2)} DH) depasse le montant total du bon (${totalBon.toFixed(2)} DH). Reste autorise: ${reste.toFixed(2)} DH`),
      { statusCode: 400 }
    );
  }

  if (options.requireFullPayment && montantEntrant > 0 && totalPaye < totalBon - 0.000001) {
    throw Object.assign(
      new Error(`Le paiement doit etre egal au reste (${reste.toFixed(2)} DH). Montant saisi: ${montantEntrant.toFixed(2)} DH`),
      { statusCode: 400 }
    );
  }
}

async function syncComptantBonReste(db, bonId, montantTotal, requiresVerification = true, completionActorId = null) {
  const montantPaye = await sumComptantBonPayments(db, bonId);
  const reste = Math.max(0, roundMoney(roundMoney(montantTotal) - montantPaye));
  // Les règlements soumis à vérification restent dans Non payé une fois complets.
  const nonPaye = Number(reste > 0 || (requiresVerification && montantPaye > 0));
  await db.execute(
    'UPDATE bons_comptant SET reste = ?, non_paye = ?, updated_at = NOW() WHERE id = ?',
    [reste, nonPaye, bonId]
  );
  await trackComptantPaymentCompletion(db, bonId, reste, montantTotal, completionActorId);
  return { reste, non_paye: nonPaye };
}

async function adaptComptantPaymentsToBonTotal(db, bonComptantId, montantTotal, updatedBy = null) {
  const totalBon = roundMoney(montantTotal);
  const totalPaye = roundMoney(await sumComptantBonPayments(db, bonComptantId));
  let excedent = roundMoney(totalPaye - totalBon);
  if (excedent <= 0) return { adjusted: false, totalPaye };

  // Conserver les paiements les plus anciens et retirer l'excedent des plus
  // recents. Un paiement entierement absorbe est annule afin de garder son
  // historique sans qu'il soit encore compte dans la caisse.
  const [payments] = await db.execute(
    `SELECT id, montant
       FROM paiement_boncomptant_nonpaye
      WHERE bon_comptant_id = ?
        AND LOWER(COALESCE(statut, '')) NOT LIKE 'annul%'
        AND COALESCE(montant, 0) > 0
      ORDER BY created_at DESC, id DESC
      FOR UPDATE`,
    [bonComptantId]
  );

  for (const payment of payments) {
    if (excedent <= 0) break;
    const montantPaiement = roundMoney(payment.montant);

    if (montantPaiement <= excedent + 0.000001) {
      await db.execute(
        `UPDATE paiement_boncomptant_nonpaye
            SET statut = 'Annule', updated_by = ?, updated_at = NOW()
          WHERE id = ?`,
        [updatedBy, payment.id]
      );
      excedent = Math.max(0, roundMoney(excedent - montantPaiement));
      continue;
    }

    const montantAjuste = roundMoney(montantPaiement - excedent);
    await db.execute(
      `UPDATE paiement_boncomptant_nonpaye
          SET montant = ?, updated_by = ?, updated_at = NOW()
        WHERE id = ?`,
      [montantAjuste, updatedBy, payment.id]
    );
    excedent = 0;
  }

  return {
    adjusted: true,
    totalPaye: roundMoney(await sumComptantBonPayments(db, bonComptantId)),
  };
}

/* =========================
   GET /comptant (liste)
   ========================= */
router.get('/', async (_req, res) => {
  try {
    const [rows] = await pool.execute(`
      SELECT
  bc.*,
  COALESCE(bc.client_nom, c.nom_complet) AS client_nom,
        v.nom         AS vehicule_nom,
        COALESCE((
          SELECT JSON_ARRAYAGG(
            JSON_OBJECT(
              'id', ci.id,
              'product_id', ci.product_id,
              'variant_id', ci.variant_id,
              'unit_id', ci.unit_id,
              'designation', p.designation,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'quantite', ci.quantite,
              'prix_unitaire', ci.prix_unitaire,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'cout_revient', ${averageSnapshotCoutRevientExpr('ci')},
              'remise_pourcentage', ci.remise_pourcentage,
              'remise_montant', COALESCE(NULLIF(ci.remise_montant, 0), (
                SELECT COALESCE(SUM(ir.prix_remise), 0)
                FROM item_remises ir
                WHERE ir.bon_type = 'Comptant'
                  AND ir.bon_id = bc.id
                  AND ir.product_id = ci.product_id
                  AND COALESCE(ir.statut, '') NOT LIKE 'Annul%'
              )),
              'legacy_remise_client_id', (
                SELECT ir.client_remise_id
                FROM item_remises ir
                WHERE ir.bon_type = 'Comptant'
                  AND ir.bon_id = bc.id
                  AND ir.product_id = ci.product_id
                  AND COALESCE(ir.statut, '') NOT LIKE 'Annul%'
                LIMIT 1
              ),
              'total', ci.total,
              'product_snapshot_id', ci.product_snapshot_id
            )
          )
          FROM comptant_items ci
          LEFT JOIN products p ON p.id = ci.product_id
          LEFT JOIN product_snapshot ps ON ps.id = ci.product_snapshot_id
          WHERE ci.bon_comptant_id = bc.id
        ), JSON_ARRAY()) AS items
      FROM bons_comptant bc
  LEFT JOIN contacts  c ON c.id = bc.client_id
      LEFT JOIN vehicules v ON v.id = bc.vehicule_id
      ORDER BY bc.created_at DESC
    `);

    const ids = rows.map(r => r.id);
    let byBonId = new Map();
    if (ids.length) {
      const [livs] = await pool.query(
        `SELECT l.*, v.nom AS vehicule_nom, e.nom_complet AS chauffeur_nom
           FROM livraisons l
           LEFT JOIN vehicules v ON v.id = l.vehicule_id
           LEFT JOIN employees e ON e.id = l.user_id
          WHERE l.bon_type = 'Comptant' AND l.bon_id IN (?)`,
        [ids]
      );
      byBonId = livs.reduce((acc, r) => {
        const arr = acc.get(r.bon_id) || [];
        arr.push(r);
        acc.set(r.bon_id, arr);
        return acc;
      }, new Map());
    }
    let data = rows.map(r => ({
      ...r,
      // numero no longer stored in DB; compute for display
      numero: `COM${String(r.id).padStart(2, '0')}`,
      items: typeof r.items === 'string' ? JSON.parse(r.items) : (r.items || []),
      livraisons: byBonId.get(r.id) || []
    }));
    data = data.map(b => {
      const legacyRemiseId = (b.items || []).find(it => it?.legacy_remise_client_id)?.legacy_remise_client_id;
      if (!legacyRemiseId || b.remise_id) return b;
      return { ...b, remise_is_client: 0, remise_id: legacyRemiseId };
    });

    // Optionnel: calcul serveur (profit/mouvement) si demandé
    const includeCalc = String((_req.query?.includeCalc ?? '')).toLowerCase();
    if (includeCalc === '1' || includeCalc === 'true') {
      data = data.map(b => {
        let profit = 0;
        let totalRemise = 0;
        let costBase = 0;
        const items = (b.items || []).map(it => {
          const q = Number(it?.quantite || 0);
          const pv = Number(it?.prix_unitaire || 0);
          const isService = it?.est_service === true || it?.est_service === 1 || it?.est_service === '1';
          const isNonCalcule =
            it?.rappel_non_calcule === true ||
            it?.rappel_non_calcule === 1 ||
            it?.rappel_non_calcule === '1';
          const isExcluded = isService || isNonCalcule;
          const cost = isService ? 0 : (it?.cout_revient ?? it?.prix_achat ?? 0);
          const remise = isExcluded ? 0 : Number(it?.remise_montant || 0) * q;
          const itemProfit = isExcluded ? 0 : (pv - Number(cost || 0)) * q;
          profit += itemProfit;
          totalRemise += remise;
          if (!isExcluded) costBase += Number(cost || 0) * q;
          return { ...it, profit: itemProfit - remise };
        });
        const totalBon = Number(b?.montant_total || 0);
        const profitNet = profit - totalRemise;
        const marginPct = costBase > 0 ? (profitNet / costBase) * 100 : null;
        const mouvement_calc = computeMouvementCalc({ type: 'Comptant', items });
        return { ...b, items, calc: { profitBon: profitNet, totalRemiseBon: totalRemise, netTotalBon: totalBon - totalRemise, marginPct }, mouvement_calc };
      });
    }

    res.json(data);
  } catch (error) {
    console.error('Erreur GET /comptant:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  }
});

/* =========================
   GET /comptant/:id (détail)
   ========================= */
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const [rows] = await pool.execute(`
      SELECT
  bc.*,
  COALESCE(bc.client_nom, c.nom_complet) AS client_nom,
        v.nom         AS vehicule_nom,
        COALESCE((
          SELECT JSON_ARRAYAGG(
            JSON_OBJECT(
              'id', ci.id,
              'product_id', ci.product_id,
              'variant_id', ci.variant_id,
              'unit_id', ci.unit_id,
              'designation', p.designation,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'quantite', ci.quantite,
              'prix_unitaire', ci.prix_unitaire,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'cout_revient', ${averageSnapshotCoutRevientExpr('ci')},
              'remise_pourcentage', ci.remise_pourcentage,
              'remise_montant', COALESCE(NULLIF(ci.remise_montant, 0), (
                SELECT COALESCE(SUM(ir.prix_remise), 0)
                FROM item_remises ir
                WHERE ir.bon_type = 'Comptant'
                  AND ir.bon_id = bc.id
                  AND ir.product_id = ci.product_id
                  AND COALESCE(ir.statut, '') NOT LIKE 'Annul%'
              )),
              'legacy_remise_client_id', (
                SELECT ir.client_remise_id
                FROM item_remises ir
                WHERE ir.bon_type = 'Comptant'
                  AND ir.bon_id = bc.id
                  AND ir.product_id = ci.product_id
                  AND COALESCE(ir.statut, '') NOT LIKE 'Annul%'
                LIMIT 1
              ),
              'total', ci.total,
              'product_snapshot_id', ci.product_snapshot_id
            )
          )
          FROM comptant_items ci
          LEFT JOIN products p ON p.id = ci.product_id
          LEFT JOIN product_snapshot ps ON ps.id = ci.product_snapshot_id
          WHERE ci.bon_comptant_id = bc.id
        ), JSON_ARRAY()) AS items
      FROM bons_comptant bc
  LEFT JOIN contacts  c ON c.id = bc.client_id
      LEFT JOIN vehicules v ON v.id = bc.vehicule_id
      WHERE bc.id = ?
      LIMIT 1
    `, [id]);

    if (rows.length === 0) return res.status(404).json({ message: 'Bon comptant non trouvé' });

    const r = rows[0];
    const [livs] = await pool.query(
      `SELECT l.*, v.nom AS vehicule_nom, e.nom_complet AS chauffeur_nom
         FROM livraisons l
         LEFT JOIN vehicules v ON v.id = l.vehicule_id
         LEFT JOIN employees e ON e.id = l.user_id
        WHERE l.bon_type = 'Comptant' AND l.bon_id = ?`,
      [id]
    );
    const parsedItems = typeof r.items === 'string' ? JSON.parse(r.items) : (r.items || []);
    const legacyRemiseId = parsedItems.find(it => it?.legacy_remise_client_id)?.legacy_remise_client_id;
    const data = {
      ...r,
      ...(legacyRemiseId && !r.remise_id ? { remise_is_client: 0, remise_id: legacyRemiseId } : {}),
      numero: `COM${String(r.id).padStart(2, '0')}`,
      items: parsedItems,
      livraisons: livs
    };

    // Optional: include mouvement calculation when requested
    const includeCalc = String((req.query?.includeCalc ?? '')).toLowerCase();
    if (includeCalc === '1' || includeCalc === 'true') {
      data.mouvement_calc = computeMouvementCalc({ type: 'Comptant', items: data.items });
    }

    res.json(data);
  } catch (error) {
    console.error('Erreur GET /comptant/:id:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  }
});

/* =========================
   POST /comptant (création)
   ========================= */
/* =========================
   GET /comptant/:id/paiements
   ========================= */
router.get('/paiements/verification-access', verifyToken, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ allowed: await loadComptantPaymentVerificationAccess(req.user) });
  } catch (error) { next(error); }
});

router.get('/:id/paiements/verification-info', verifyToken, async (req, res, next) => {
  try {
    if (!(await loadComptantPaymentVerificationAccess(req.user))) return res.status(403).json({ message: 'Vous n’êtes pas autorisé à vérifier les règlements.' });
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ message: 'Bon comptant invalide.' });
    await comptantSchemaReady;
    const [rows] = await pool.execute(`SELECT b.reglement_complete_par AS employee_id,
      e.nom_complet AS employee_name, b.reglement_complete_le AS completed_at
      FROM bons_comptant b LEFT JOIN employees e ON e.id = b.reglement_complete_par WHERE b.id = ?`, [id]);
    if (!rows.length) return res.status(404).json({ message: 'Bon comptant introuvable.' });
    res.set('Cache-Control', 'no-store').json(rows[0]);
  } catch (error) { next(error); }
});

router.post('/:id/paiements/verification', verifyToken, async (req, res, next) => {
  const bonId = Number(req.params.id);
  if (!Number.isSafeInteger(bonId) || bonId <= 0) {
    return res.status(400).json({ message: 'Bon comptant invalide.' });
  }

  let connection;
  try {
    if (!(await loadComptantPaymentVerificationAccess(req.user))) {
      return res.status(403).json({ message: 'Vous n’êtes pas autorisé à vérifier les règlements.' });
    }
    await comptantSchemaReady;
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [[bon]] = await connection.execute(
      'SELECT non_paye, reste, montant_total, statut FROM bons_comptant WHERE id = ? FOR UPDATE',
      [bonId]
    );
    if (!bon) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon comptant introuvable.' });
    }

    const statut = String(bon.statut || '').trim().toLowerCase();
    const montantTotal = roundMoney(bon.montant_total);
    const montantPaye = roundMoney(await sumComptantBonPayments(connection, bonId));
    if (
      statut.startsWith('annul') || statut === 'avoir' ||
      bon.reste == null || Number(bon.reste) !== 0 ||
      montantTotal <= 0 || montantPaye !== montantTotal
    ) {
      await connection.rollback();
      return res.status(409).json({ message: 'Le bon doit être intégralement réglé et actif pour être vérifié.' });
    }

    if (Number(bon.non_paye) === 1) {
      await connection.execute('UPDATE bons_comptant SET non_paye = 0, updated_at = NOW() WHERE id = ?', [bonId]);
    }
    await connection.commit();
    return res.json({ bon: { id: bonId, reste: 0, non_paye: 0, montant_paye: montantPaye } });
  } catch (error) {
    if (connection) await connection.rollback();
    return next(error);
  } finally {
    connection?.release();
  }
});

router.get('/:id/paiements', verifyToken, async (req, res) => {
  try {
    await comptantSchemaReady;
    const bonId = Number(req.params.id);
    if (!Number.isFinite(bonId) || bonId <= 0) {
      return res.status(400).json({ message: 'Bon comptant invalide' });
    }

    const [rows] = await pool.execute(
      `SELECT id, bon_comptant_id, montant, date_paiement, mode_paiement, note, statut, created_by, updated_by, created_at, updated_at
         FROM paiement_boncomptant_nonpaye
        WHERE bon_comptant_id = ?
        ORDER BY date_paiement ASC, id ASC`,
      [bonId]
    );
    res.json(rows);
  } catch (error) {
    console.error('Erreur GET /comptant/:id/paiements:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  }
});

/* =========================
   POST /comptant/:id/paiements
   ========================= */
router.post('/:id/paiements', verifyToken, async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await comptantSchemaReady;
    await connection.beginTransaction();

    const bonId = Number(req.params.id);
    const montant = Number(req.body?.montant || 0);
    const datePaiement = normalizeSqlDateTime(req.body?.date_paiement);
    const modePaiement = normalizeComptantModePaiement(req.body?.mode_paiement);
    const note = req.body?.note ? String(req.body.note) : null;
    const createdBy = req.user?.id ?? null;

    if (!Number.isFinite(bonId) || bonId <= 0) {
      await connection.rollback();
      return res.status(400).json({ message: 'Bon comptant invalide' });
    }
    if (!(montant > 0)) {
      await connection.rollback();
      return res.status(400).json({ message: 'Montant invalide' });
    }
    if (!datePaiement) {
      await connection.rollback();
      return res.status(400).json({ message: 'Date de paiement invalide' });
    }

    const [bonRows] = await connection.execute(
      'SELECT id, montant_total, statut, reste FROM bons_comptant WHERE id = ? FOR UPDATE',
      [bonId]
    );
    if (!Array.isArray(bonRows) || !bonRows.length) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon comptant non trouvé' });
    }

    const bon = bonRows[0];
    const bonStatut = String(bon.statut || '').toLowerCase();
    if (bonStatut.includes('annul') || bonStatut === 'avoir') {
      await connection.rollback();
      return res.status(400).json({ message: 'Impossible d ajouter un paiement sur un bon comptant annulé/avoir' });
    }
    const dejaPaye = await sumComptantBonPayments(connection, bonId);
    const montantDisponible = Math.max(0, Number(bon.montant_total || 0) - dejaPaye);
    if (montant > montantDisponible + 0.000001) {
      await connection.rollback();
      return res.status(400).json({ message: `Le paiement dépasse le reste (${montantDisponible.toFixed(2)} DH)` });
    }

    const [result] = await connection.execute(
      `INSERT INTO paiement_boncomptant_nonpaye
        (bon_comptant_id, montant, date_paiement, note, statut, created_by, mode_paiement)
       VALUES (?, ?, ?, ?, 'Validé', ?, ?)`,
      [bonId, montant, datePaiement, note, createdBy, modePaiement]
    );

    const { reste, non_paye } = await syncComptantBonReste(connection, bonId, bon.montant_total, req.user?.role !== 'PDG', req.user?.id);
    const montantPaye = Math.max(0, Number((Number(bon.montant_total || 0) - reste).toFixed(2)));

    const [rows] = await connection.execute(
      `SELECT id, bon_comptant_id, montant, date_paiement, mode_paiement, note, statut, created_by, updated_by, created_at, updated_at
         FROM paiement_boncomptant_nonpaye
        WHERE id = ? LIMIT 1`,
      [result.insertId]
    );

    await connection.commit();
    res.status(201).json({
      ...rows[0],
      bon: {
        id: bonId,
        montant_total: Number(bon.montant_total || 0),
        montant_paye: montantPaye,
        reste,
        non_paye,
      },
    });
  } catch (error) {
    await connection.rollback();
    if (error?.statusCode === 400) return res.status(400).json({ message: error.message });
    console.error('Erreur POST /comptant/:id/paiements:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message || String(error) });
  } finally {
    connection.release();
  }
});

/* =========================
   PUT /comptant/:id/paiements/:paymentId
   ========================= */
router.put('/:id/paiements/:paymentId', verifyToken, async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await comptantSchemaReady;
    await connection.beginTransaction();

    const bonId = Number(req.params.id);
    const paymentId = Number(req.params.paymentId);
    const montant = Number(req.body?.montant || 0);
    const datePaiement = normalizeSqlDateTime(req.body?.date_paiement);
    const modePaiement = normalizeComptantModePaiement(req.body?.mode_paiement);
    const note = req.body?.note ? String(req.body.note) : null;
    const updatedBy = req.user?.id ?? null;

    if (!Number.isFinite(bonId) || bonId <= 0 || !Number.isFinite(paymentId) || paymentId <= 0) {
      await connection.rollback();
      return res.status(400).json({ message: 'Identifiant invalide' });
    }
    if (!(montant > 0)) {
      await connection.rollback();
      return res.status(400).json({ message: 'Montant invalide' });
    }
    if (!datePaiement) {
      await connection.rollback();
      return res.status(400).json({ message: 'Date de paiement invalide' });
    }

    const [bonRows] = await connection.execute(
      'SELECT id, montant_total, statut, reste FROM bons_comptant WHERE id = ? FOR UPDATE',
      [bonId]
    );
    if (!Array.isArray(bonRows) || !bonRows.length) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon comptant non trouve' });
    }

    const bon = bonRows[0];
    const bonStatut = String(bon.statut || '').toLowerCase();
    if (bonStatut.includes('annul') || bonStatut === 'avoir') {
      await connection.rollback();
      return res.status(400).json({ message: 'Impossible de modifier un paiement sur un bon comptant annule/avoir' });
    }

    const [paymentRows] = await connection.execute(
      `SELECT id, statut
         FROM paiement_boncomptant_nonpaye
        WHERE id = ? AND bon_comptant_id = ?
        FOR UPDATE`,
      [paymentId, bonId]
    );
    if (!Array.isArray(paymentRows) || !paymentRows.length) {
      await connection.rollback();
      return res.status(404).json({ message: 'Paiement non trouve' });
    }
    if (String(paymentRows[0].statut || '').toLowerCase().startsWith('annul')) {
      await connection.rollback();
      return res.status(400).json({ message: 'Impossible de modifier un paiement annule' });
    }

    const [otherPaymentRows] = await connection.execute(
      `SELECT COALESCE(SUM(montant), 0) AS total
         FROM paiement_boncomptant_nonpaye
        WHERE bon_comptant_id = ?
          AND id <> ?
          AND LOWER(COALESCE(statut, '')) NOT LIKE 'annul%'`,
      [bonId, paymentId]
    );
    const autresPaiements = Number(otherPaymentRows?.[0]?.total || 0);
    const montantDisponible = Math.max(0, Number(bon.montant_total || 0) - autresPaiements);
    if (montant > montantDisponible + 0.000001) {
      await connection.rollback();
      return res.status(400).json({ message: `Le paiement depasse le montant disponible (${montantDisponible.toFixed(2)} DH)` });
    }

    await connection.execute(
      `UPDATE paiement_boncomptant_nonpaye
          SET montant = ?, date_paiement = ?, note = ?, mode_paiement = ?, updated_by = ?, updated_at = NOW()
        WHERE id = ? AND bon_comptant_id = ?`,
      [montant, datePaiement, note, modePaiement, updatedBy, paymentId, bonId]
    );

    const { reste, non_paye } = await syncComptantBonReste(connection, bonId, bon.montant_total, req.user?.role !== 'PDG', Number(bon.reste) > 0 ? req.user?.id : null);
    const montantTotal = Number(bon.montant_total || 0);
    const montantPaye = Math.max(0, Number((montantTotal - reste).toFixed(2)));
    const [updatedRows] = await connection.execute(
      `SELECT id, bon_comptant_id, montant, date_paiement, mode_paiement, note, statut, created_by, updated_by, created_at, updated_at
         FROM paiement_boncomptant_nonpaye
        WHERE id = ? LIMIT 1`,
      [paymentId]
    );

    await connection.commit();
    return res.json({
      ...updatedRows[0],
      bon: {
        id: bonId,
        montant_total: montantTotal,
        montant_paye: montantPaye,
        reste,
        non_paye,
      },
    });
  } catch (error) {
    await connection.rollback();
    if (error?.statusCode === 400) return res.status(400).json({ message: error.message });
    console.error('Erreur PUT /comptant/:id/paiements/:paymentId:', error);
    return res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message || String(error) });
  } finally {
    connection.release();
  }
});

/* =========================
   DELETE /comptant/:id/paiements/:paymentId
   ========================= */
router.delete('/:id/paiements/:paymentId', verifyToken, async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await comptantSchemaReady;
    await connection.beginTransaction();

    const bonId = Number(req.params.id);
    const paymentId = Number(req.params.paymentId);
    if (!Number.isFinite(bonId) || !Number.isFinite(paymentId)) {
      await connection.rollback();
      return res.status(400).json({ message: 'Identifiant invalide' });
    }

    const [bonRows] = await connection.execute(
      'SELECT montant_total FROM bons_comptant WHERE id = ? FOR UPDATE',
      [bonId]
    );
    if (!Array.isArray(bonRows) || !bonRows.length) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon comptant non trouvé' });
    }

    const [deleted] = await connection.execute(
      'DELETE FROM paiement_boncomptant_nonpaye WHERE id = ? AND bon_comptant_id = ?',
      [paymentId, bonId]
    );
    if (!deleted.affectedRows) {
      await connection.rollback();
      return res.status(404).json({ message: 'Paiement non trouvé' });
    }
    const { reste, non_paye } = await syncComptantBonReste(connection, bonId, bonRows[0].montant_total);
    const montantTotal = Number(bonRows[0].montant_total || 0);
    const montantPaye = Math.max(0, Number((montantTotal - reste).toFixed(2)));

    await connection.commit();
    res.json({
      success: true,
      id: paymentId,
      bon: {
        id: bonId,
        montant_total: montantTotal,
        montant_paye: montantPaye,
        reste,
        non_paye,
      },
    });
  } catch (error) {
    await connection.rollback();
    console.error('Erreur DELETE /comptant/:id/paiements/:paymentId:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message || String(error) });
  } finally {
    connection.release();
  }
});

router.post('/', forbidRoles('ChefChauffeur'), async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await comptantSchemaReady;
    await connection.beginTransaction();

  const {
      date_creation,
  client_id,
  client_nom,
      vehicule_id,
      lieu_chargement,
      adresse_livraison,
      montant_total,
      montant_ignorer = 0,
      mode_paiement,
      statut = 'Brouillon',
    items: rawItems = [],
    created_by,
    livraisons,
    paiements_non_payes = []
    } = req.body || {};

    let items = rawItems;
    const isNotCalculated = req.body?.isNotCalculated === true ? true : null;
    const phone = req.body?.phone ?? null;
    const normalizedDateCreation = normalizeSqlDateTime(date_creation);
    const nonPayeRequested = parseBooleanFlag(req.body?.non_paye);

    const remise_is_client = req.body?.remise_is_client;
    const remise_id = req.body?.remise_id;
    const remise_client_nom = req.body?.remise_client_nom;

  // Validation champs requis (détaillée)
  const missing = [];
  if (!normalizedDateCreation) missing.push('date_creation');
  if (!(typeof montant_total === 'number' ? montant_total > 0 : !!montant_total)) missing.push('montant_total');
  if (!created_by) missing.push('created_by');
  if (missing.length) {
      await connection.rollback();
      return res.status(400).json({ message: 'Champs requis manquants', missing });
    }

    const modePaiement = normalizeComptantModePaiement(mode_paiement, { required: !nonPayeRequested });
    let cId  = client_id ?? null;
    let effectiveClientNom = String(client_nom || '').trim() || null;
    const comptantRemiseTotal = computeComptantRemiseTotal(items);
    const wantsDirectComptantRemise = parseBooleanFlag(remise_is_client) && comptantRemiseTotal > 0;
    const exceptionReservation = await reserveBonExceptionAuthorizations({
      db: connection,
      user: req.user,
      clientId: cId,
      amount: Number(montant_total || 0) + Number(montant_ignorer || 0),
      bonType: 'Comptant',
      requested: req.body?.use_exception_authorization,
    });
    const vId  = vehicule_id ?? null;
    const lieu = lieu_chargement ?? null;
    const st   = statut ?? 'Brouillon';
    const montantIgnorer = Number.isFinite(Number(montant_ignorer)) ? Number(montant_ignorer) : 0;

    const usesAutomaticComptantRemiseClient = wantsDirectComptantRemise && !cId;
    let automaticRemiseClient = null;
    const resolved = usesAutomaticComptantRemiseClient
      ? { remise_is_client: 0, remise_id: null }
      : await resolveRemiseTarget({
          db: connection,
          clientId: cId,
          remiseIsClient: remise_is_client,
          remiseId: remise_id,
          remiseClientNom: remise_client_nom,
        });
    if (resolved?.error) {
      await connection.rollback();
      return res.status(400).json({ message: resolved.error });
    }
    const itemValidationError = await validateBonItems(connection, items);
    if (itemValidationError) {
      await connection.rollback();
      return res.status(400).json(itemValidationError);
    }

    if (req.body?.allocate_stock_snapshots === true && st !== 'Annulé') {
      items = await allocateDuplicateSaleItems(connection, items, req.body?.duplicate_source_type);
    }
    items = await attachLatestStockLots(connection, items);

    const priceCheck = await authorizeLowPrice({
      db: connection, user: req.user, bonType: 'Comptant', clientId: cId, requested: req.body?.use_price_authorization,
      refusal: await validateSalePrices(connection, items, { role: req.user?.role, allowLowPrice: hasFullBonEdit(req.user), type: 'Comptant' }),
    });
    if (priceCheck.refusal) {
      await connection.rollback();
      return res.status(400).json(priceCheck.refusal);
    }

    const [comptantResult] = await connection.execute(`
      INSERT INTO bons_comptant (
        date_creation, client_id, client_nom, phone, vehicule_id,
        lieu_chargement, adresse_livraison, montant_total, montant_ignorer, mode_paiement, reste, non_paye, statut, created_by, isNotCalculated,
        remise_is_client, remise_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      normalizedDateCreation,
      cId,
      effectiveClientNom,
      phone,
      vId,
      lieu,
      adresse_livraison ?? null,
      montant_total,
      montantIgnorer,
      modePaiement,
      nonPayeRequested ? (req.body.reste || 0) : 0,
      nonPayeRequested ? 1 : 0,
      st,
      created_by,
      isNotCalculated,
      resolved.remise_is_client,
      resolved.remise_id,
    ]);

    const comptantId = comptantResult.insertId;
    await recordBonExceptionAuthorizationUsage({ db: connection, reservation: priceCheck.reservation, user: req.user, bonType: 'Comptant', bonId: comptantId });
    await recordBonExceptionAuthorizationUsage({
      db: connection,
      reservation: exceptionReservation,
      user: req.user,
      bonType: 'Comptant',
      bonId: comptantId,
    });

    if (usesAutomaticComptantRemiseClient) {
      automaticRemiseClient = await findOrCreateComptantRemiseClient(connection, {
        bonId: comptantId,
        clientNom: effectiveClientNom,
      });
      effectiveClientNom = automaticRemiseClient.name;
      resolved.remise_is_client = 0;
      resolved.remise_id = automaticRemiseClient.id;
      await connection.execute(
        `UPDATE bons_comptant
         SET client_id = NULL, client_nom = ?, remise_is_client = 0, remise_id = ?
         WHERE id = ?`,
        [automaticRemiseClient.name, automaticRemiseClient.id, comptantId]
      );
    }
    if (wantsDirectComptantRemise && cId && !effectiveClientNom) {
      effectiveClientNom = buildComptantRemiseClientName({ bonId: comptantId });
      await connection.execute('UPDATE bons_comptant SET client_nom = ? WHERE id = ?', [effectiveClientNom, comptantId]);
    }

    await insertBonLivraisons(connection, 'Comptant', comptantId, livraisons);

    const remiseExterne = Number(resolved.remise_is_client) === 0
      && Number.isFinite(Number(resolved.remise_id))
      && Number(resolved.remise_id) > 0;
    let montantTotalForPayments = Number(montant_total || 0);

    if (items.length) {
      const itemValues = items.map((it) => [
        comptantId,
        it.product_id,
        it.quantite,
        it.prix_unitaire,
        remiseExterne ? 0 : (it.remise_pourcentage ?? 0),
        remiseExterne ? 0 : (it.remise_montant ?? 0),
        remiseExterne
          ? Number(it.quantite || 0) * Number(it.prix_unitaire || 0)
          : it.total,
        it.variant_id || null,
        it.unit_id || null,
        it.product_snapshot_id || null,
        it.is_indisponible ? 1 : 0,
      ]);
      await connection.query(`
        INSERT INTO comptant_items (
          bon_comptant_id, product_id, quantite, prix_unitaire,
          remise_pourcentage, remise_montant, total, variant_id, unit_id, product_snapshot_id, is_indisponible
        ) VALUES ?
      `, [itemValues]);
    }

    if (remiseExterne) {
      const recomputed = (Array.isArray(items) ? items : []).reduce(
        (s, r) => s + (Number(r?.quantite || 0) * Number(r?.prix_unitaire || 0)),
        0
      ) + (req.freeBon?.total || 0);
      await connection.execute('UPDATE bons_comptant SET montant_total = ? WHERE id = ?', [recomputed, comptantId]);
      montantTotalForPayments = recomputed;
    }

    await syncBonItemRemises({
      db: connection,
      bonId: comptantId,
      bonType: 'Comptant',
      remiseIsClient: resolved.remise_is_client,
      remiseId: resolved.remise_id,
      items,
    });

    if (wantsDirectComptantRemise && cId && !resolved.remise_id) {
      resolved.remise_id = cId;
      await connection.execute('UPDATE bons_comptant SET remise_id = ? WHERE id = ?', [cId, comptantId]);
    }
    await syncComptantRemisePayment(connection, {
      bonId: comptantId,
      contactId: cId,
      contactName: effectiveClientNom || buildComptantRemiseClientName({ bonId: comptantId }),
      remiseIsClient: resolved.remise_is_client,
      remiseAccountId: automaticRemiseClient?.id,
      remiseAccountName: automaticRemiseClient?.name,
      remiseTotal: comptantRemiseTotal,
      bonStatut: st,
      createdBy: req.user?.id ?? created_by ?? null,
    });

    const initialNonPayePayments = nonPayeRequested && Array.isArray(paiements_non_payes)
      ? paiements_non_payes
      : [];

    if (initialNonPayePayments.length) {
      await assertComptantPaymentsWithinTotal(connection, null, montantTotalForPayments, initialNonPayePayments);
      const paymentValues = [];
      for (const paiement of initialNonPayePayments) {
        const montantPaiement = Number(paiement?.montant || 0);
        const datePaiement = normalizeSqlDateTime(paiement?.date_paiement || normalizedDateCreation);
        const notePaiement = paiement?.note ? String(paiement.note) : null;
        const paymentMode = normalizeComptantModePaiement(paiement?.mode_paiement);
        if (!(montantPaiement > 0) || !datePaiement) {
          await connection.rollback();
          return res.status(400).json({ message: 'Paiement initial invalide' });
        }
        paymentValues.push([comptantId, montantPaiement, datePaiement, notePaiement, 'Validé', req.user?.id ?? null, paymentMode]);
      }
      await connection.query(
        `INSERT INTO paiement_boncomptant_nonpaye
          (bon_comptant_id, montant, date_paiement, note, statut, created_by, mode_paiement)
         VALUES ?`,
        [paymentValues]
      );
    }

    if (nonPayeRequested) {
      await syncComptantBonReste(connection, comptantId, montantTotalForPayments, req.user?.role !== 'PDG', req.user?.id);
    } else {
      await connection.execute('UPDATE bons_comptant SET reste = 0, non_paye = 0 WHERE id = ?', [comptantId]);
    }

    // Stock: Comptant => retire du stock dès la création (même "En attente")
    // Sauf si statut = "Annulé".
    if (st !== 'Annulé') {
      const stockItems = await toCurrentStockItems(connection, items);
      const deltas = buildStockDeltaMaps(stockItems, -1);
      await applyStockDeltas(connection, deltas, req.user?.id ?? created_by ?? null);
      await decrementSnapshotQuantities(connection, stockItems);
    }

  await saveBonGerantNumber(connection, 'bons_comptant', comptantId, req.body?.numero_gerant, req.user);
    await saveCommercialProfitPrices(connection, 'Comptant', comptantId);
    await saveBonFreeLines(connection,'Comptant',comptantId,req);
    await connection.commit();
  const numero = `COM${String(comptantId).padStart(2, '0')}`;
  res.status(201).json({ message: 'Bon comptant créé avec succès', id: comptantId, numero });
  } catch (error) {
    await connection.rollback();
    if (error instanceof BonAuthorizationError) {
      return res.status(error.statusCode).json(bonAuthorizationErrorPayload(error));
    }
    console.error('Erreur POST /comptant:', error);
    const status = error?.statusCode && Number.isFinite(Number(error.statusCode)) ? Number(error.statusCode) : 500;
    const msg = status === 500 ? 'Erreur du serveur' : (error?.message || 'Erreur');
    res.status(status).json({ message: msg, error: status === 500 ? (error?.sqlMessage || error?.message || String(error)) : undefined });
  } finally {
    connection.release();
  }
});

/* =========================
   PUT /comptant/:id (mise à jour)
   ========================= */
router.put('/:id', async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await comptantSchemaReady;
    await connection.beginTransaction();

    const { id } = req.params;
    const userRole = req.user?.role;
    const delegated = hasFullBonEdit(req.user) && !['PDG', 'Manager', 'ManagerPlus'].includes(userRole);
    const isChefChauffeur = userRole === 'ChefChauffeur' && !delegated;

    let {
      date_creation,
  client_id,
  client_nom,
      vehicule_id,
      lieu_chargement,
      adresse_livraison,
      montant_total,
      montant_ignorer = 0,
      mode_paiement,
      statut,
    items = [],
    livraisons,
    paiements_non_payes
    } = req.body || {};
    let phone = req.body?.phone ?? null;
    let isNotCalculated = req.body?.isNotCalculated === true ? true : null;

    const remise_is_client = req.body?.remise_is_client;
    const remise_id = req.body?.remise_id;
    const remise_client_nom = req.body?.remise_client_nom;

    const [exists] = await connection.execute('SELECT date_creation, client_id, client_nom, phone, vehicule_id, lieu_chargement, adresse_livraison, montant_total, montant_ignorer, mode_paiement, non_paye, statut, isNotCalculated, remise_is_client, remise_id FROM bons_comptant WHERE id = ? FOR UPDATE', [id]);
    if (!Array.isArray(exists) || exists.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon comptant non trouvé' });
    }
    const oldBon = exists[0];
    const oldStatut = oldBon.statut;

    if (delegated) statut = oldStatut;
    if ((delegated || isChefChauffeur) && (String(oldStatut) === 'Validé' || String(oldStatut) === 'Annulé')) {
      await connection.rollback();
      return res.status(403).json({ message: 'Accès refusé: modification interdite sur un bon validé/annulé' });
    }

    const [oldItemsStock] = await connection.execute(
      'SELECT product_id, variant_id, unit_id, quantite, prix_unitaire, remise_pourcentage, remise_montant, product_snapshot_id FROM comptant_items WHERE bon_comptant_id = ? ORDER BY id ASC',
      [id]
    );

    if (isChefChauffeur) {
      const incomingItems = Array.isArray(items) ? items : [];
      if (!Array.isArray(oldItemsStock) || oldItemsStock.length === 0) {
        await connection.rollback();
        return res.status(400).json({ message: 'Bon invalide: aucun item existant' });
      }
      if (incomingItems.length !== oldItemsStock.length) {
        await connection.rollback();
        return res.status(403).json({ message: 'Accès refusé: modification des lignes interdite (ajout/suppression)' });
      }

      const sanitizedItems = oldItemsStock.map((oldIt, idx) => {
        const inc = incomingItems[idx] || {};
        const sameProduct = Number(inc.product_id) === Number(oldIt.product_id);
        const sameVariant = (inc.variant_id == null || inc.variant_id === '' ? null : Number(inc.variant_id)) === (oldIt.variant_id == null ? null : Number(oldIt.variant_id));
        const sameUnit = (inc.unit_id == null || inc.unit_id === '' ? null : Number(inc.unit_id)) === (oldIt.unit_id == null ? null : Number(oldIt.unit_id));
        if (!sameProduct || !sameVariant || !sameUnit) {
          throw Object.assign(new Error('Accès refusé: modification des produits/variantes/unités interdite'), { statusCode: 403 });
        }
        const q = Number(inc.quantite);
        if (!Number.isFinite(q) || q <= 0) {
          throw Object.assign(new Error('Quantité invalide'), { statusCode: 400 });
        }
        const pu = Number(oldIt.prix_unitaire) || 0;
        return {
          product_id: oldIt.product_id,
          variant_id: oldIt.variant_id ?? null,
          unit_id: oldIt.unit_id ?? null,
          quantite: q,
          prix_unitaire: pu,
          remise_pourcentage: oldIt.remise_pourcentage ?? 0,
          remise_montant: oldIt.remise_montant ?? 0,
          total: q * pu,
        };
      });

      items = sanitizedItems;
      montant_total = sanitizedItems.reduce((s, r) => s + (Number(r.total) || 0), 0) + (req.freeBon?.total || 0);
      montant_ignorer = oldBon.montant_ignorer;
      mode_paiement = oldBon.mode_paiement;
      date_creation = oldBon.date_creation;
      client_id = oldBon.client_id;
      client_nom = oldBon.client_nom;
      vehicule_id = oldBon.vehicule_id;
      phone = oldBon.phone;
      lieu_chargement = oldBon.lieu_chargement;
      adresse_livraison = oldBon.adresse_livraison;
      statut = oldStatut;
      isNotCalculated = oldBon.isNotCalculated;
      // lock livraisons
      livraisons = undefined;
    }

    const priceCheck = await authorizeLowPrice({
      db: connection, user: req.user, bonType: 'Comptant', bonId: id, clientId: client_id, requested: req.body?.use_price_authorization,
      refusal: await validateSalePrices(connection, items, { role: userRole, allowLowPrice: true, type: 'Comptant', existingItems: oldItemsStock }),
    });
    if (priceCheck.refusal) {
      await connection.rollback();
      return res.status(400).json(priceCheck.refusal);
    }
    await recordBonExceptionAuthorizationUsage({ db: connection, reservation: priceCheck.reservation, user: req.user, bonType: 'Comptant', bonId: id });

    const normalizedDateCreation = normalizeSqlDateTime(date_creation);
    const comptantRemiseTotal = computeComptantRemiseTotal(items);
    const wantsDirectComptantRemise = parseBooleanFlag(remise_is_client) && comptantRemiseTotal > 0;
    let cId  = client_id ?? (wantsDirectComptantRemise ? oldBon.client_id : null);
    let effectiveClientNom = String(client_nom || oldBon.client_nom || '').trim() || null;
    const usesAutomaticComptantRemiseClient = wantsDirectComptantRemise && !cId;
    let automaticRemiseClient = null;
    if (usesAutomaticComptantRemiseClient) {
      automaticRemiseClient = await findOrCreateComptantRemiseClient(connection, {
        bonId: id,
        clientNom: effectiveClientNom,
      });
      effectiveClientNom = automaticRemiseClient.name;
    }
    if (wantsDirectComptantRemise && !effectiveClientNom) {
      effectiveClientNom = buildComptantRemiseClientName({ bonId: id });
    }
    const exceptionReservation = await reserveBonExceptionAuthorizations({
      db: connection,
      user: req.user,
      clientId: cId,
      amount: Number(montant_total || 0) + Number(montant_ignorer || 0),
      bonType: 'Comptant',
      bonId: Number(id),
      existingBon: oldBon,
      existingItems: oldItemsStock, items, status: statut, freeLines: req.freeBon,
      requested: req.body?.use_exception_authorization,
    });
    const vId  = vehicule_id ?? null;
    const lieu = lieu_chargement ?? null;
    const st   = statut ?? null;
    const montantIgnorer = Number.isFinite(Number(montant_ignorer)) ? Number(montant_ignorer) : 0;
    const nonPayeRequested = parseBooleanFlag(req.body?.non_paye);
    const modePaiement = normalizeComptantModePaiement(mode_paiement ?? oldBon.mode_paiement, { required: !nonPayeRequested });

    // Validation minimale (détaillée)
    const missingPut = [];
    if (!normalizedDateCreation) missingPut.push('date_creation');
    if (!(typeof montant_total === 'number' ? true : montant_total != null)) missingPut.push('montant_total');
    if (!statut) missingPut.push('statut');
    if (missingPut.length) {
      await connection.rollback();
      return res.status(400).json({ message: 'Champs requis manquants', missing: missingPut });
    }

    const resolved = isChefChauffeur
      ? { remise_is_client: oldBon.remise_is_client ?? null, remise_id: oldBon.remise_id ?? null }
      : automaticRemiseClient
      ? { remise_is_client: 0, remise_id: automaticRemiseClient.id }
      : await resolveRemiseTarget({
          db: connection,
          clientId: cId,
          remiseIsClient: remise_is_client,
          remiseId: remise_id,
          remiseClientNom: remise_client_nom,
        });
    if (resolved?.error) {
      await connection.rollback();
      return res.status(400).json({ message: resolved.error });
    }
    if (wantsDirectComptantRemise && cId) {
      resolved.remise_is_client = 1;
      resolved.remise_id = cId;
    }
    if (!automaticRemiseClient && Number(resolved.remise_is_client) === 0) {
      automaticRemiseClient = await findComptantRemiseClientForBon(connection, {
        bonId: id,
        remiseId: resolved.remise_id,
      });
    }

    items = await attachLatestStockLots(connection, items, oldItemsStock);
    const remiseExterneUpd = Number(resolved.remise_is_client) === 0
      && Number.isFinite(Number(resolved.remise_id))
      && Number(resolved.remise_id) > 0;
    const montantTotalForPayments = remiseExterneUpd
      ? (Array.isArray(items) ? items : []).reduce(
          (s, r) => s + (Number(r?.quantite || 0) * Number(r?.prix_unitaire || 0)),
          0
        )
      : Number(montant_total || 0);

    await connection.execute(`
      UPDATE bons_comptant SET
        date_creation = ?, client_id = ?, client_nom = ?, phone = ?,
        vehicule_id = ?, lieu_chargement = ?, adresse_livraison = ?, montant_total = ?, montant_ignorer = ?, mode_paiement = ?, reste = ?, non_paye = ?, statut = ?, isNotCalculated = ?,
        remise_is_client = ?, remise_id = ?
      WHERE id = ?
    `, [
      normalizedDateCreation,
      cId,
      effectiveClientNom,
      phone,
      vId,
      lieu,
      adresse_livraison ?? null,
      montantTotalForPayments,
      montantIgnorer,
      modePaiement,
      nonPayeRequested ? (req.body.reste || 0) : 0,
      nonPayeRequested ? 1 : 0,
      st,
      isNotCalculated,
      resolved.remise_is_client,
      resolved.remise_id,
      id,
    ]);
    await recordBonExceptionAuthorizationUsage({
      db: connection,
      reservation: exceptionReservation,
      user: req.user,
      bonType: 'Comptant',
      bonId: Number(id),
    });

    const existingPaymentTotal = await sumComptantBonPayments(connection, id);
    const wasUnpaid = Number(oldBon.non_paye) === 1;
    const shouldPreservePaymentHistory = wasUnpaid || nonPayeRequested || existingPaymentTotal > 0;
    const paymentsNeedAdjustment = existingPaymentTotal > montantTotalForPayments + 0.000001;
    if (paymentsNeedAdjustment) {
      await adaptComptantPaymentsToBonTotal(
        connection,
        id,
        montantTotalForPayments,
        req.user?.id ?? null
      );
    }
    const nextNonPayePayments = shouldPreservePaymentHistory && Array.isArray(paiements_non_payes)
      ? paiements_non_payes
      : [];

    if (shouldPreservePaymentHistory) {
      await assertComptantPaymentsWithinTotal(connection, id, montantTotalForPayments, nextNonPayePayments);
    }

    if (nextNonPayePayments.length) {
      for (const paiement of nextNonPayePayments) {
        const montantPaiement = Number(paiement?.montant || 0);
        const datePaiement = normalizeSqlDateTime(paiement?.date_paiement || normalizedDateCreation);
        const notePaiement = paiement?.note ? String(paiement.note) : null;
        const paymentMode = normalizeComptantModePaiement(paiement?.mode_paiement);
        const createdBy = req.user?.id ?? null;

        if (!(montantPaiement > 0) || !datePaiement) {
          await connection.rollback();
          return res.status(400).json({ message: 'Paiement invalide' });
        }

        await connection.execute(
          `INSERT INTO paiement_boncomptant_nonpaye
            (bon_comptant_id, montant, date_paiement, note, statut, created_by, mode_paiement)
           VALUES (?, ?, ?, ?, 'Validé', ?, ?)`,
          [id, montantPaiement, datePaiement, notePaiement, createdBy, paymentMode]
        );
      }
    }

    if (shouldPreservePaymentHistory) {
      const pdgCompletesPayment = req.user?.role === 'PDG' && (paymentsNeedAdjustment || nextNonPayePayments.length > 0);
      const requiresVerification = !pdgCompletesPayment && (wasUnpaid || paymentsNeedAdjustment || nextNonPayePayments.length > 0);
      await syncComptantBonReste(connection, id, montantTotalForPayments, requiresVerification, Number(oldBon.reste) > 0 || nextNonPayePayments.length ? req.user?.id : null);
    } else {
      await connection.execute('DELETE FROM paiement_boncomptant_nonpaye WHERE bon_comptant_id = ?', [id]);
      await connection.execute('UPDATE bons_comptant SET reste = 0, non_paye = 0 WHERE id = ?', [id]);
    }

    const profitPricesBefore = await loadCommercialProfitPrices(connection, 'Comptant', id);
    await connection.execute('DELETE FROM comptant_items WHERE bon_comptant_id = ?', [id]);
    if (Array.isArray(livraisons)) {
      await connection.execute('DELETE FROM livraisons WHERE bon_type = \"Comptant\" AND bon_id = ?', [id]);
      for (const l of livraisons) {
        const vehiculeId2 = Number(l?.vehicule_id);
        const userId2 = l?.user_id != null ? Number(l.user_id) : null;
        if (!vehiculeId2) continue;
        await connection.execute(
          `INSERT INTO livraisons (bon_type, bon_id, vehicule_id, user_id) VALUES ('Comptant', ?, ?, ?)`,
          [Number(id), vehiculeId2, userId2]
        );
      }
    }

    for (const it of items) {
      const {
        product_id,
        quantite,
        prix_unitaire,
        variant_id,
        unit_id
      } = it || {};
      const remise_pourcentage = remiseExterneUpd ? 0 : (it?.remise_pourcentage ?? 0);
      const remise_montant = remiseExterneUpd ? 0 : (it?.remise_montant ?? 0);
      const total = remiseExterneUpd
        ? Number(quantite || 0) * Number(prix_unitaire || 0)
        : it?.total;

      if (!product_id || quantite == null || prix_unitaire == null || total == null) {
        await connection.rollback();
        return res.status(400).json({ message: 'Item invalide: champs requis manquants' });
      }

      const [productRows] = await connection.execute(
        'SELECT has_variants, is_obligatoire_variant FROM products WHERE id = ?',
        [product_id]
      );
      const p = Array.isArray(productRows) ? productRows[0] : null;
      if (!p) {
        await connection.rollback();
        return res.status(400).json({ message: `Produit introuvable (id=${product_id})` });
      }
      const requiresVariant = Number(p.has_variants) === 1 && Number(p.is_obligatoire_variant) === 1;
      if (requiresVariant && !variant_id) {
        await connection.rollback();
        return res.status(400).json({ message: `Variante obligatoire pour le produit (id=${product_id})` });
      }

      await connection.execute(`
        INSERT INTO comptant_items (
          bon_comptant_id, product_id, quantite, prix_unitaire,
          remise_pourcentage, remise_montant, total, variant_id, unit_id, product_snapshot_id, is_indisponible
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [id, product_id, quantite, prix_unitaire, remise_pourcentage, remise_montant, total, variant_id || null, unit_id || null, it.product_snapshot_id || null, it.is_indisponible ? 1 : 0]);
    }

    if (remiseExterneUpd) {
      const recomputed = (Array.isArray(items) ? items : []).reduce(
        (s, r) => s + (Number(r?.quantite || 0) * Number(r?.prix_unitaire || 0)),
        0
      ) + (req.freeBon?.total || 0);
      await connection.execute('UPDATE bons_comptant SET montant_total = ? WHERE id = ?', [recomputed, id]);
    }

    await syncBonItemRemises({
      db: connection,
      bonId: id,
      bonType: 'Comptant',
      remiseIsClient: resolved.remise_is_client,
      remiseId: resolved.remise_id,
      items,
    });

    await syncComptantRemisePayment(connection, {
      bonId: id,
      contactId: cId,
      contactName: effectiveClientNom || buildComptantRemiseClientName({ bonId: id }),
      remiseIsClient: resolved.remise_is_client,
      remiseAccountId: automaticRemiseClient?.id,
      remiseAccountName: automaticRemiseClient?.name,
      remiseTotal: comptantRemiseTotal,
      bonStatut: st,
      createdBy: req.user?.id ?? null,
    });

    // Stock: Comptant => effet = -quantite au stock
    // On annule l'effet des anciens items (si pas Annulé), puis on applique les nouveaux (si pas Annulé)
    const oldStockItems = await toCurrentStockItems(connection, oldItemsStock, { bonTable: 'bons_comptant', bonId: id });
    const newStockItems = await toCurrentStockItems(connection, items, { bonTable: 'bons_comptant', bonId: id });
    const previousMoves = bonMovesStock(oldStatut);
    const nextMoves = bonMovesStock(st);
    const deltas = buildStockDeltaMaps([], 1);
    if (previousMoves) mergeStockDeltaMaps(deltas, buildStockDeltaMaps(oldStockItems, +1));
    if (nextMoves) mergeStockDeltaMaps(deltas, buildStockDeltaMaps(newStockItems, -1));
    await reconcileBonStockSnapshots(connection, oldStockItems, newStockItems, { multiplier: -1, previousMoves, nextMoves });
    await applyStockDeltas(connection, deltas, req.user?.id ?? null);

    await saveBonGerantNumber(connection, 'bons_comptant', id, req.body?.numero_gerant, req.user);
    await saveCommercialProfitPrices(connection, 'Comptant', id, profitPricesBefore);
    await saveBonFreeLines(connection,'Comptant',id,req);
    await connection.commit();
    res.json({ message: 'Bon comptant mis à jour avec succès' });
  } catch (error) {
    await connection.rollback();
    if (error instanceof BonAuthorizationError) {
      return res.status(error.statusCode).json(bonAuthorizationErrorPayload(error));
    }
    console.error('Erreur PUT /comptant/:id:', error);
    const status = error?.statusCode && Number.isFinite(Number(error.statusCode)) ? Number(error.statusCode) : 500;
    const msg = status === 500 ? 'Erreur du serveur' : (error?.message || 'Erreur');
    res.status(status).json({ message: msg, error: status === 500 ? (error?.sqlMessage || error?.message || String(error)) : undefined });
  } finally {
    connection.release();
  }
});

/* =========================
   DELETE /comptant/:id
   ========================= */
router.delete('/:id', async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const { id } = req.params;

    const [exists] = await connection.execute('SELECT statut FROM bons_comptant WHERE id = ? FOR UPDATE', [id]);
    if (!Array.isArray(exists) || exists.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon comptant non trouvé' });
    }

    const oldStatut = exists[0].statut;
    if (bonMovesStock(oldStatut)) {
      const [itemRows] = await connection.execute(
        'SELECT product_id, variant_id, unit_id, quantite, product_snapshot_id FROM comptant_items WHERE bon_comptant_id = ?',
        [id]
      );
      const itemsStock = await toCurrentStockItems(connection, itemRows, { bonTable: 'bons_comptant', bonId: id });
      // Delete should restore stock
      const deltas = buildStockDeltaMaps(itemsStock, +1);
      await applyStockDeltas(connection, deltas, null);
      // Restore snapshot quantities
      for (const sit of itemsStock) {
        if (sit.product_snapshot_id) {
          await connection.execute('UPDATE product_snapshot SET quantite = quantite + ? WHERE id = ?', [Number(sit.quantite) || 0, sit.product_snapshot_id]);
        }
      }
    }

    await connection.execute('DELETE FROM livraisons WHERE bon_type = "Comptant" AND bon_id = ?', [id]);
    await connection.execute('DELETE FROM payments WHERE payment_group_id = ?', [comptantRemisePaymentGroupId(id)]);
    await connection.execute('DELETE FROM comptant_items WHERE bon_comptant_id = ?', [id]);
    await connection.execute('DELETE FROM bons_comptant WHERE id = ?', [id]);

    await saveBonFreeLines(connection,'Comptant',id,req);
    await connection.commit();
    res.json({ success: true, id: Number(id) });
  } catch (error) {
    await connection.rollback();
    console.error('Erreur DELETE /comptant/:id:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message || String(error) });
  } finally {
    connection.release();
  }
});

/* =========================
   PATCH /comptant/:id/statut
   ========================= */
// PATCH /comptant/:id/statut
router.patch('/:id/statut', verifyToken, async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const { id } = req.params;
    const { statut } = req.body;

    if (!statut) {
      await connection.rollback();
      return res.status(400).json({ message: 'Statut requis' });
    }

    const valides = ['Brouillon', 'En attente', 'Validé', 'Livré', 'Annulé'];
    if (!valides.includes(statut)) {
      await connection.rollback();
      return res.status(400).json({ message: 'Statut invalide' });
    }

    const userRole = req.user?.role;
    const isChefChauffeur = userRole === 'ChefChauffeur';

    const [oldRows] = await connection.execute(
      'SELECT statut, client_id, montant_total, created_by FROM bons_comptant WHERE id = ? FOR UPDATE',
      [id]
    );
    if (!Array.isArray(oldRows) || oldRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon comptant non trouvé' });
    }
    const oldStatut = oldRows[0].statut;
    if (!canChangeValidatedBonStatus(req.user, oldStatut, statut)) {
      await connection.rollback();
      return res.status(403).json({ message: 'Vous ne pouvez pas changer le statut de ce bon validé.' });
    }
    assertCommercialCancellation(req.user, oldRows[0], statut, 'Comptant');

    if (isChefChauffeur) {
      const allowed = new Set(['En attente', 'Annulé']);
      if (String(oldStatut) === 'Validé') {
        await connection.rollback();
        return res.status(403).json({ message: 'Accès refusé: bon déjà validé' });
      }
      if (!allowed.has(statut)) {
        await connection.rollback();
        return res.status(403).json({ message: 'Accès refusé: Chef Chauffeur peut فقط En attente / Annulé' });
      }
    }

    // PDG-only for validation
    const lower = String(statut).toLowerCase();
    if (!isChefChauffeur && (lower === 'validé' || lower === 'valid') && userRole !== 'PDG' && userRole !== 'ManagerPlus') {
      await connection.rollback();
      return res.status(403).json({ message: 'Rôle PDG requis pour valider' });
    }
    if (oldStatut === statut) {
      await connection.rollback();
      return res.status(200).json({ success: true, message: 'Aucun changement de statut', data: { id: Number(id), statut } });
    }

    const reservation = !isStatusCounted(oldStatut) && isStatusCounted(statut)
      ? await reserveBonExceptionAuthorizations({
          db: connection, user: req.user, clientId: oldRows[0].client_id,
          amount: oldRows[0].montant_total, bonType: 'Comptant', bonId: Number(id),
          requested: req.body.use_exception_authorization,
        })
      : null;
    const [result] = await connection.execute(
      'UPDATE bons_comptant SET statut = ?, updated_at = NOW() WHERE id = ?',
      [statut, id]
    );
    if (result.affectedRows === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon comptant non trouvé' });
    }

    // Stock: Comptant => effet = -quantite quand pas Annulé
    // Si on passe en Annulé => on restaure (+). Si on sort de Annulé => on retire (-).
    const oldIsCancelled = String(oldStatut || '').toLowerCase().includes('annul');
    const newIsCancelled = String(statut || '').toLowerCase().includes('annul');
    const enteringCancelled = !oldIsCancelled && newIsCancelled;
    const leavingCancelled = oldIsCancelled && !newIsCancelled;
    if (enteringCancelled || leavingCancelled) {
      await comptantSchemaReady;
      await connection.execute(
        'UPDATE paiement_boncomptant_nonpaye SET statut = ?, updated_by = ?, updated_at = NOW() WHERE bon_comptant_id = ?',
        [enteringCancelled ? 'Annulé' : 'Validé', req.user?.id ?? null, id]
      );
      await connection.execute(
        'UPDATE payments SET statut = ?, updated_by = ?, updated_at = NOW() WHERE payment_group_id = ?',
        [enteringCancelled ? 'Annulé' : 'Validé', req.user?.id ?? null, comptantRemisePaymentGroupId(id)]
      );
    }
    // Stock moves only while the bon is neither cancelled nor turned into an avoir.
    const stockGivenBack = bonMovesStock(oldStatut) && !bonMovesStock(statut);
    const stockTakenAgain = !bonMovesStock(oldStatut) && bonMovesStock(statut);
    if (stockGivenBack || stockTakenAgain) {
      const [itemRows] = await connection.execute(
        'SELECT product_id, variant_id, unit_id, quantite, product_snapshot_id FROM comptant_items WHERE bon_comptant_id = ?',
        [id]
      );
      const itemsStock = await toCurrentStockItems(connection, itemRows, { bonTable: 'bons_comptant', bonId: id });
      const deltas = buildStockDeltaMaps(itemsStock, stockGivenBack ? +1 : -1);
      await applyStockDeltas(connection, deltas, req.user?.id ?? null);
      // Restore/deduct snapshot quantities on cancel/uncancel
      for (const sit of itemsStock) {
        if (sit.product_snapshot_id) {
          if (stockGivenBack) {
            await connection.execute('UPDATE product_snapshot SET quantite = quantite + ? WHERE id = ?', [Number(sit.quantite) || 0, sit.product_snapshot_id]);
          } else {
            await connection.execute('UPDATE product_snapshot SET quantite = quantite - ? WHERE id = ?', [Number(sit.quantite) || 0, sit.product_snapshot_id]);
          }
        }
      }
    }

    await recordBonExceptionAuthorizationUsage({
      db: connection, reservation, user: req.user, bonType: 'Comptant', bonId: Number(id),
    });
    await connection.commit();
    res.json({ success: true, message: `Statut mis à jour: ${statut}`, data: { id: Number(id), statut } });
  } catch (error) {
    await connection.rollback();
    if (error instanceof BonAuthorizationError) {
      return res.status(error.statusCode).json(bonAuthorizationErrorPayload(error));
    }
    console.error('PATCH /comptant/:id/statut', error);
    res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : 'Erreur du serveur', error: error.statusCode ? undefined : (error?.sqlMessage || error?.message) });
  } finally {
    connection.release();
  }
});


export default router;
/* =========================
   POST /comptant/:id/mark-avoir
   Créer un avoir client depuis un bon comptant et marquer le bon en "Avoir"
   ========================= */
router.post('/:id/mark-avoir', async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const { id } = req.params;
    const { created_by } = req.body || {};

    if (!created_by) {
      await connection.rollback();
      return res.status(400).json({ message: 'created_by requis' });
    }

    const [rows] = await connection.execute('SELECT * FROM bons_comptant WHERE id = ? LIMIT 1 FOR UPDATE', [id]);
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon comptant non trouvé' });
    }
    const bc = rows[0];
    // The stock of a cancelled bon, or of one already turned into an avoir, was already given back.
    if (!bonMovesStock(bc.statut)) {
      await connection.rollback();
      return res.status(409).json({ message: bc.statut === 'Avoir' ? 'Ce bon a déjà été transformé en avoir.' : 'Un bon annulé ne peut pas devenir un avoir : son stock a déjà été remis.' });
    }

  const today = new Date().toISOString().split('T')[0];

    // Vérifier si les colonnes bon_origine_id et bon_origine_type existent
    const [columnsCheck] = await connection.execute(
      "SHOW COLUMNS FROM avoirs_client WHERE Field IN ('bon_origine_id', 'bon_origine_type')"
    );
    const existingColumns = columnsCheck.map(row => row.Field);
    const hasBonOrigineId = existingColumns.includes('bon_origine_id');
    const hasBonOrigineType = existingColumns.includes('bon_origine_type');

    let insertQuery, insertValues;
    if (hasBonOrigineId && hasBonOrigineType) {
      insertQuery = `INSERT INTO avoirs_client (
         date_creation, client_id, bon_origine_id, bon_origine_type,
         lieu_chargement, montant_total, statut, created_by
       ) VALUES (?, ?, ?, 'comptant', ?, ?, 'En attente', ?)`;
      insertValues = [today, bc.client_id ?? null, bc.id, bc.lieu_chargement ?? null, bc.montant_total, created_by];
    } else if (hasBonOrigineId) {
      insertQuery = `INSERT INTO avoirs_client (
         date_creation, client_id, bon_origine_id,
         lieu_chargement, montant_total, statut, created_by
       ) VALUES (?, ?, ?, ?, ?, 'En attente', ?)`;
      insertValues = [today, bc.client_id ?? null, bc.id, bc.lieu_chargement ?? null, bc.montant_total, created_by];
    } else if (hasBonOrigineType) {
      insertQuery = `INSERT INTO avoirs_client (
         date_creation, client_id, bon_origine_type,
         lieu_chargement, montant_total, statut, created_by
       ) VALUES (?, ?, ?, 'comptant', ?, 'En attente', ?)`;
      insertValues = [today, bc.client_id ?? null, bc.lieu_chargement ?? null, bc.montant_total, created_by];
    } else {
      insertQuery = `INSERT INTO avoirs_client (
         date_creation, client_id,
         lieu_chargement, montant_total, statut, created_by
       ) VALUES (?, ?, ?, ?, 'En attente', ?)`;
      insertValues = [today, bc.client_id ?? null, bc.lieu_chargement ?? null, bc.montant_total, created_by];
    }

    const [insAvoir] = await connection.execute(insertQuery, insertValues);
    const avoirId = insAvoir.insertId;
    const finalNumero = `AVC${String(avoirId).padStart(2, '0')}`;

    const [items] = await connection.execute('SELECT * FROM comptant_items WHERE bon_comptant_id = ?', [id]);
    for (const it of items) {
      await connection.execute(
        `INSERT INTO avoir_client_items (
           avoir_client_id, product_id, quantite, prix_unitaire,
           remise_pourcentage, remise_montant, total, variant_id, unit_id, product_snapshot_id, is_indisponible
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          avoirId,
          it.product_id,
          it.quantite,
          it.prix_unitaire,
          it.remise_pourcentage || 0,
          it.remise_montant || 0,
          it.total,
          it.variant_id || null,
          it.unit_id || null,
          it.product_snapshot_id || null,
          it.is_indisponible ? 1 : 0,
        ]
      );
    }

    // Stock: création d'un avoir (client) depuis comptant => on remet le stock (+)
    const stockItems = await toCurrentStockItems(connection, items);
    const deltas = buildStockDeltaMaps(stockItems, +1);
    await applyStockDeltas(connection, deltas, created_by ?? null);
    // Restore snapshot quantities
    for (const it of stockItems) {
      if (it.product_snapshot_id) {
        await connection.execute('UPDATE product_snapshot SET quantite = quantite + ? WHERE id = ?', [Number(it.quantite) || 0, it.product_snapshot_id]);
      }
    }

    await connection.execute('UPDATE bons_comptant SET statut = "Avoir", updated_at = NOW() WHERE id = ?', [id]);
    await connection.execute('DELETE FROM payments WHERE payment_group_id = ?', [comptantRemisePaymentGroupId(id)]);

    await saveCommercialProfitPrices(connection, 'Avoir', avoirId, items, await commercialProfitOwner(connection, 'Comptant', id));
    await copyBonFreeLines(connection,'Comptant',id,'Avoir',avoirId);
    await connection.commit();
  return res.json({ success: true, avoir_id: avoirId, numero: finalNumero });
  } catch (error) {
    await connection.rollback();
    console.error('Erreur POST /comptant/:id/mark-avoir:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  } finally {
    connection.release();
  }
});
