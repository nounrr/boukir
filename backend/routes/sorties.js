import { canChangeValidatedBonStatus, hasFullBonEdit } from '../utils/operationPermissions.js';
import { assertCommercialCancellation } from '../utils/commercialCancellation.js';
import { commercialBonInput } from '../utils/commercialBonInput.js';
import { assertCommercialBonEditable } from '../utils/commercialSales.js';
import { ensureCommercialProfitSchema, loadCommercialProfitPrices, saveCommercialProfitPrices, commercialProfitOwner } from '../utils/commercialProfit.js';
import { commercialFlag, commercialBonMetadata, saveCommercialBonMetadata, ensureCommercialSalesSchema, requireCommercialBonAccess } from '../utils/commercialSales.js';
import { allocateDuplicateSaleItems } from '../utils/duplicateSaleStock.js';
import {saveBonFreeLines,copyBonFreeLines} from '../utils/bonFreeLines.js';
import { historyItemPurchasePriceExpr } from '../utils/historyPurchasePrice.js';
import { saveBonGerantNumber } from '../utils/bonContactNumbers.js';
import { validateSalePrices } from '../utils/employeeSalePrice.js';
import express from 'express';
import pool from '../db/pool.js';
import { forbidRoles } from '../middleware/auth.js';
import { verifyToken } from '../middleware/auth.js';
import { resolveRemiseTarget } from '../utils/remiseTarget.js';
import { syncBonItemRemises } from '../utils/syncBonItemRemises.js';
import { applyStockDeltas, reconcileBonStockSnapshots, attachLatestStockLots, bonMovesStock, buildStockDeltaMaps, decrementSnapshotQuantities, mergeStockDeltaMaps, toCurrentStockItems } from '../utils/stock.js';
import { computeMouvementCalc } from '../utils/mouvementCalc.js';
import { insertBonLivraisons, validateBonItems } from '../utils/bonItems.js';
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
router.use(async (req, res, next) => {
  try {
    await ensureCommercialSalesSchema();
    const segment = decodeURIComponent(req.path.split('/')[1] || '');
    const id = Number(segment);
    if (Number.isSafeInteger(id) && id > 0) await requireCommercialBonAccess(pool, id, req.user);
    next();
  } catch (error) { res.status(error.status || 500).json({ message: error.message }); }
});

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

/* =========================
   GET /sorties (liste)
   ========================= */
router.get('/', async (req, res) => {
  try {
    const [rows] = await pool.execute(`
      SELECT
        bs.*,
        c.nom_complet AS client_nom,
        f.nom_complet AS fournisseur_nom,
        v.nom         AS vehicule_nom,
        COALESCE((
          SELECT JSON_ARRAYAGG(
            JSON_OBJECT(
              'id', si.id,
              'product_id', si.product_id,
              'variant_id', si.variant_id,
              'unit_id', si.unit_id,
              'designation', p.designation,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'quantite', si.quantite,
              'prix_unitaire', si.prix_unitaire,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'prix_achat_unite', ${historyItemPurchasePriceExpr('si')},
              'cout_revient', ${averageSnapshotCoutRevientExpr('si')},
              'remise_pourcentage', si.remise_pourcentage,
              'remise_montant', COALESCE(NULLIF(si.remise_montant, 0), (
                SELECT COALESCE(SUM(ir.prix_remise), 0)
                FROM item_remises ir
                WHERE ir.bon_type = 'Sortie'
                  AND ir.bon_id = bs.id
                  AND ir.product_id = si.product_id
                  AND COALESCE(ir.statut, '') NOT LIKE 'Annul%'
              )),
              'legacy_remise_client_id', (
                SELECT ir.client_remise_id
                FROM item_remises ir
                WHERE ir.bon_type = 'Sortie'
                  AND ir.bon_id = bs.id
                  AND ir.product_id = si.product_id
                  AND COALESCE(ir.statut, '') NOT LIKE 'Annul%'
                LIMIT 1
              ),
              'total', si.total,
              'montant_ligne', si.total,
              'product_snapshot_id', si.product_snapshot_id
            )
          )
          FROM sortie_items si
          LEFT JOIN products p ON p.id = si.product_id
          LEFT JOIN product_snapshot ps ON ps.id = si.product_snapshot_id
          WHERE si.bon_sortie_id = bs.id
        ), JSON_ARRAY()) AS items
      FROM bons_sortie bs
      LEFT JOIN contacts  c ON c.id = bs.client_id
      LEFT JOIN contacts  f ON f.id = bs.fournisseur_id
      LEFT JOIN vehicules v ON v.id = bs.vehicule_id
      WHERE ${req.user?.is_commercial_account || (req.user?.role === 'PDG' && req.user?.type_compte == null) ? '1=1' : 'COALESCE(bs.is_commercial, 0) = 0'}
      ORDER BY bs.created_at DESC
    `);

    const ids = rows.map(r => r.id);
    let byBonId = new Map();
    if (ids.length) {
      const [livs] = await pool.query(
        `SELECT l.*, v.nom AS vehicule_nom, e.nom_complet AS chauffeur_nom
           FROM livraisons l
           LEFT JOIN vehicules v ON v.id = l.vehicule_id
           LEFT JOIN employees e ON e.id = l.user_id
          WHERE l.bon_type = 'Sortie' AND l.bon_id IN (?)`,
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
      type: 'Sortie',
      numero: `${commercialFlag(r.is_commercial) ? 'BCL' : 'SOR'}${String(r.id).padStart(2, '0')}`,
      items: typeof r.items === 'string' ? JSON.parse(r.items) : (r.items || []),
      livraisons: byBonId.get(r.id) || []
    }));
    data = data.map(b => {
      const legacyRemiseId = (b.items || []).find(it => it?.legacy_remise_client_id)?.legacy_remise_client_id;
      if (!legacyRemiseId || b.remise_id) return b;
      return { ...b, remise_is_client: 0, remise_id: legacyRemiseId };
    });

    // Optionnel: inclure calcul serveur (profit/mouvement) si demandé
    const includeCalc = String((req.query?.includeCalc ?? '')).toLowerCase();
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
        const mouvement_calc = computeMouvementCalc({ type: 'Sortie', items });
        return { ...b, items, calc: { profitBon: profitNet, totalRemiseBon: totalRemise, netTotalBon: totalBon - totalRemise, marginPct }, mouvement_calc };
      });
    }

    res.json(data);
  } catch (error) {
    console.error('Erreur GET /sorties:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  }
});

/* =========================
   GET /sorties/:id (détail)
   ========================= */
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const [rows] = await pool.execute(`
      SELECT
        bs.*,
        c.nom_complet AS client_nom,
        f.nom_complet AS fournisseur_nom,
        v.nom         AS vehicule_nom,
        COALESCE((
          SELECT JSON_ARRAYAGG(
            JSON_OBJECT(
              'id', si.id,
              'product_id', si.product_id,
              'variant_id', si.variant_id,
              'unit_id', si.unit_id,
              'designation', p.designation,
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'quantite', si.quantite,
              'prix_unitaire', si.prix_unitaire,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'prix_achat_unite', ${historyItemPurchasePriceExpr('si')},
              'cout_revient', ${averageSnapshotCoutRevientExpr('si')},
              'remise_pourcentage', si.remise_pourcentage,
              'remise_montant', COALESCE(NULLIF(si.remise_montant, 0), (
                SELECT COALESCE(SUM(ir.prix_remise), 0)
                FROM item_remises ir
                WHERE ir.bon_type = 'Sortie'
                  AND ir.bon_id = bs.id
                  AND ir.product_id = si.product_id
                  AND COALESCE(ir.statut, '') NOT LIKE 'Annul%'
              )),
              'legacy_remise_client_id', (
                SELECT ir.client_remise_id
                FROM item_remises ir
                WHERE ir.bon_type = 'Sortie'
                  AND ir.bon_id = bs.id
                  AND ir.product_id = si.product_id
                  AND COALESCE(ir.statut, '') NOT LIKE 'Annul%'
                LIMIT 1
              ),
              'total', si.total,
              'montant_ligne', si.total,
              'product_snapshot_id', si.product_snapshot_id
            )
          )
          FROM sortie_items si
          LEFT JOIN products p ON p.id = si.product_id
          LEFT JOIN product_snapshot ps ON ps.id = si.product_snapshot_id
          WHERE si.bon_sortie_id = bs.id
        ), JSON_ARRAY()) AS items
      FROM bons_sortie bs
      LEFT JOIN contacts  c ON c.id = bs.client_id
      LEFT JOIN contacts  f ON f.id = bs.fournisseur_id
      LEFT JOIN vehicules v ON v.id = bs.vehicule_id
      WHERE bs.id = ?
      LIMIT 1
    `, [id]);

    if (rows.length === 0) return res.status(404).json({ message: 'Bon de sortie non trouvé' });

    const r = rows[0];
    const [livs] = await pool.query(
      `SELECT l.*, v.nom AS vehicule_nom, e.nom_complet AS chauffeur_nom
         FROM livraisons l
         LEFT JOIN vehicules v ON v.id = l.vehicule_id
         LEFT JOIN employees e ON e.id = l.user_id
        WHERE l.bon_type = 'Sortie' AND l.bon_id = ?`,
      [id]
    );
    const parsedItems = typeof r.items === 'string' ? JSON.parse(r.items) : (r.items || []);
    const legacyRemiseId = parsedItems.find(it => it?.legacy_remise_client_id)?.legacy_remise_client_id;
    const data = {
      ...r,
      ...(legacyRemiseId && !r.remise_id ? { remise_is_client: 0, remise_id: legacyRemiseId } : {}),
      type: 'Sortie',
      numero: `${commercialFlag(r.is_commercial) ? 'BCL' : 'SOR'}${String(r.id).padStart(2, '0')}`,
      items: parsedItems,
      livraisons: livs
    };

    // Optional: include mouvement calculation when requested
    const includeCalc = String((req.query?.includeCalc ?? '')).toLowerCase();
    if (includeCalc === '1' || includeCalc === 'true') {
      data.mouvement_calc = computeMouvementCalc({ type: 'Sortie', items: data.items });
    }

    res.json(data);
  } catch (error) {
    console.error('Erreur GET /sorties/:id:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  }
});

/* =========================
   POST /sorties (création)
   ========================= */
router.post('/', forbidRoles('ChefChauffeur'), async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const accessId = Number(req.params?.id);
    if (Number.isSafeInteger(accessId) && accessId > 0) await requireCommercialBonAccess(connection, accessId, req.user);

    const {
      date_creation,
      client_id,
      fournisseur_id,
      vehicule_id,
      lieu_chargement,   // ⚠️ correspond exactement à ta colonne
  adresse_livraison,
      montant_total,
      statut = 'Brouillon',
      items: rawItems = [],
      created_by,
      livraisons,
      vendre_au_fournisseur
    } = req.body || {};
    const phone = req.body?.phone ?? null;
    const isNotCalculated = req.body?.isNotCalculated === true ? true : null;
    const normalizedDateCreation = normalizeSqlDateTime(date_creation);

    const remise_is_client = req.body?.remise_is_client;
    const remise_id = req.body?.remise_id;
    const remise_client_nom = req.body?.remise_client_nom;

  if (!normalizedDateCreation || !montant_total || !created_by) {
      await connection.rollback();
      return res.status(400).json({ message: 'Champs requis manquants' });
    }

    const vendreAuFournisseur = vendre_au_fournisseur === true || vendre_au_fournisseur === 1 || vendre_au_fournisseur === '1' ? 1 : 0;
    const cId  = vendreAuFournisseur ? null : (client_id ?? null);
    const fId  = vendreAuFournisseur ? (fournisseur_id ?? null) : null;
    if (vendreAuFournisseur && !fId) {
      await connection.rollback();
      return res.status(400).json({ message: 'Fournisseur requis' });
    }
    if (!vendreAuFournisseur && !cId) {
      await connection.rollback();
      return res.status(400).json({ message: 'Client requis' });
    }
    const commercialMetadata = await commercialBonMetadata(connection, req.body, null, req.user, cId, vendreAuFournisseur);
    const exceptionReservation = await reserveBonExceptionAuthorizations({
      db: connection,
      user: req.user,
      clientId: cId,
      amount: montant_total,
      bonType: 'Sortie',
      requested: req.body?.use_exception_authorization,
    });
    const vId  = vehicule_id ?? null;
    const lieu = lieu_chargement ?? null;
    const st   = statut ?? 'Brouillon';

    const resolved = await resolveRemiseTarget({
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
    let items = rawItems;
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
      db: connection, user: req.user, bonType: 'Sortie', clientId: cId, requested: req.body?.use_price_authorization,
      refusal: await validateSalePrices(connection, items, { role: req.user?.role, allowLowPrice: hasFullBonEdit(req.user), type: 'Sortie' }),
    });
    if (priceCheck.refusal) {
      await connection.rollback();
      return res.status(400).json(priceCheck.refusal);
    }

    const [sortieResult] = await connection.execute(`
      INSERT INTO bons_sortie (
        date_creation, client_id, fournisseur_id, vendre_au_fournisseur, phone, vehicule_id,
        lieu_chargement, adresse_livraison, montant_total, statut, created_by, isNotCalculated,
        remise_is_client, remise_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      normalizedDateCreation,
      cId,
      fId,
      vendreAuFournisseur,
      phone,
      vId,
      lieu,
      adresse_livraison ?? null,
      montant_total,
      st,
      created_by,
      isNotCalculated,
      resolved.remise_is_client,
      resolved.remise_id,
    ]);

    const sortieId = sortieResult.insertId;
    await recordBonExceptionAuthorizationUsage({ db: connection, reservation: priceCheck.reservation, user: req.user, bonType: 'Sortie', bonId: sortieId });
    await recordBonExceptionAuthorizationUsage({
      db: connection,
      reservation: exceptionReservation,
      user: req.user,
      bonType: 'Sortie',
      bonId: sortieId,
    });

    // Optional livraisons insert (multi vehicules + chauffeur)
    await insertBonLivraisons(connection, 'Sortie', sortieId, livraisons);

    // Si la remise est destinée à un autre client-remise (remise_is_client = 0 + remise_id),
    // on ne persiste PAS la remise sur sortie_items: elle sera stockée uniquement dans item_remises.
    const remiseExterne = Number(resolved.remise_is_client) === 0
      && Number.isFinite(Number(resolved.remise_id))
      && Number(resolved.remise_id) > 0;

    if (items.length) {
      const itemValues = items.map((it) => [
        sortieId,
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
        INSERT INTO sortie_items (
          bon_sortie_id, product_id, quantite, prix_unitaire,
          remise_pourcentage, remise_montant, total, variant_id, unit_id, product_snapshot_id, is_indisponible
        ) VALUES ?
      `, [itemValues]);
    }

    if (remiseExterne) {
      const recomputed = (Array.isArray(items) ? items : []).reduce(
        (s, r) => s + (Number(r?.quantite || 0) * Number(r?.prix_unitaire || 0)),
        0
      ) + (req.freeBon?.total || 0);
      await connection.execute('UPDATE bons_sortie SET montant_total = ? WHERE id = ?', [recomputed, sortieId]);
    }

    // Si la remise est destinée à un autre client (remise_id renseigné), refléter dans item_remises
    // en utilisant les VALEURS ORIGINALES (avant neutralisation) de remise_montant/remise_pourcentage.
    await syncBonItemRemises({
      db: connection,
      bonId: sortieId,
      bonType: 'Sortie',
      remiseIsClient: resolved.remise_is_client,
      remiseId: resolved.remise_id,
      items,
    });

    // Stock: Sortie => retire du stock dès la création (même "En attente")
    // Sauf si statut = "Annulé".
    if (st !== 'Annulé') {
      const stockItems = await toCurrentStockItems(connection, items);
      const deltas = buildStockDeltaMaps(stockItems, -1);
      await applyStockDeltas(connection, deltas, req.user?.id ?? created_by ?? null);
      await decrementSnapshotQuantities(connection, stockItems);
    }

  await saveCommercialBonMetadata(connection, sortieId, commercialMetadata);
  await saveBonGerantNumber(connection, 'bons_sortie', sortieId, req.body?.numero_gerant, req.user);
    await saveCommercialProfitPrices(connection, 'Sortie', sortieId);
    await saveBonFreeLines(connection,'Sortie',sortieId,req);
    await connection.commit();
  const numero = `${commercialMetadata.is_commercial ? 'BCL' : 'SOR'}${String(sortieId).padStart(2, '0')}`;
  res.status(201).json({ message: 'Bon créé avec succès', id: sortieId, numero, ...commercialMetadata });
  } catch (error) {
    await connection.rollback();
    if (error instanceof BonAuthorizationError) {
      return res.status(error.statusCode).json(bonAuthorizationErrorPayload(error));
    }
    if (error.status) return res.status(error.status).json({ message: error.message });
    console.error('Erreur POST /sorties:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message || String(error) });
  } finally {
    connection.release();
  }
});

/* =========================
   PUT /sorties/:id (mise à jour)
   ========================= */
router.put('/:id', async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const accessId = Number(req.params?.id);
    if (Number.isSafeInteger(accessId) && accessId > 0) await requireCommercialBonAccess(connection, accessId, req.user);

    const { id } = req.params;
    const userRole = req.user?.role;
    const delegated = hasFullBonEdit(req.user) && !['PDG', 'Manager', 'ManagerPlus'].includes(userRole);
    const isChefChauffeur = userRole === 'ChefChauffeur' && !delegated;

    const [exists] = await connection.execute('SELECT date_creation, client_id, fournisseur_id, vendre_au_fournisseur, vehicule_id, phone, lieu_chargement, adresse_livraison, montant_total, statut, isNotCalculated, remise_is_client, remise_id, is_commercial, commercial_id, commercial_projet_id, commercial_price_tier FROM bons_sortie WHERE id = ? FOR UPDATE', [id]);
    if (!Array.isArray(exists) || exists.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon de sortie non trouvé' });
    }
    const oldBon = exists[0];
    const oldStatut = oldBon.statut;

    assertCommercialBonEditable(oldBon, req.user);
    if (userRole === 'Commercial') {
      if ([false, 0, '0'].includes(req.user.autor_bon_modifier)) throw Object.assign(new Error('La modification de bons est désactivée pour ce compte.'), { status: 403 });
      const [[freeLines]] = await connection.query("SELECT bon_id FROM bon_free_lines WHERE bon_type = 'Sortie' AND bon_id = ?", [id]);
      if (freeLines) throw Object.assign(new Error('Ce bon contient des lignes libres ; sa modification nécessite un responsable.'), { status: 409 });
      const input = await commercialBonInput(connection, req.user, req.body);
      req.body = { ...input, date_creation: oldBon.date_creation, statut: oldStatut,
        vehicule_id: oldBon.vehicule_id, phone: oldBon.phone, lieu_chargement: oldBon.lieu_chargement,
        isNotCalculated: oldBon.isNotCalculated, remise_is_client: oldBon.remise_is_client, remise_id: oldBon.remise_id };
      req.freeBon = undefined;
    }

    let {
      date_creation,
      client_id,
      fournisseur_id,
      vehicule_id,
      lieu_chargement,   // ⚠️ même nom que la colonne
  adresse_livraison,
      montant_total,
      statut,
    items = [],
    livraisons,
    vendre_au_fournisseur
    } = req.body || {};
    let phone = req.body?.phone ?? null;
    let isNotCalculated = req.body?.isNotCalculated === true ? true : null;

    const remise_is_client = req.body?.remise_is_client;
    const remise_id = req.body?.remise_id;
    const remise_client_nom = req.body?.remise_client_nom;



    if (delegated) statut = oldStatut;
    if ((delegated || isChefChauffeur) && (String(oldStatut) === 'Validé' || String(oldStatut) === 'Annulé')) {
      await connection.rollback();
      return res.status(403).json({ message: 'Accès refusé: modification interdite sur un bon validé/annulé' });
    }

    const [oldItemsStock] = await connection.execute(
      'SELECT product_id, variant_id, unit_id, quantite, prix_unitaire, remise_pourcentage, remise_montant, product_snapshot_id FROM sortie_items WHERE bon_sortie_id = ? ORDER BY id ASC',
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
      date_creation = oldBon.date_creation;
      client_id = oldBon.client_id;
      fournisseur_id = oldBon.fournisseur_id;
      vendre_au_fournisseur = oldBon.vendre_au_fournisseur;
      vehicule_id = oldBon.vehicule_id;
      phone = oldBon.phone;
      lieu_chargement = oldBon.lieu_chargement;
      adresse_livraison = oldBon.adresse_livraison;
      statut = oldStatut;
      isNotCalculated = oldBon.isNotCalculated;
      // Lock remises
      req.body.remise_is_client = oldBon.remise_is_client;
      req.body.remise_id = oldBon.remise_id;
      // Lock livraisons
      livraisons = undefined;
    }

    const priceCheck = await authorizeLowPrice({
      db: connection, user: req.user, bonType: 'Sortie', bonId: id, clientId: client_id, requested: req.body?.use_price_authorization,
      refusal: await validateSalePrices(connection, items, { role: userRole, allowLowPrice: true, type: 'Sortie', existingItems: oldItemsStock }),
    });
    if (priceCheck.refusal) {
      await connection.rollback();
      return res.status(400).json(priceCheck.refusal);
    }
    await recordBonExceptionAuthorizationUsage({ db: connection, reservation: priceCheck.reservation, user: req.user, bonType: 'Sortie', bonId: id });

    const normalizedDateCreation = normalizeSqlDateTime(date_creation);
    const vendreAuFournisseur = vendre_au_fournisseur === true || vendre_au_fournisseur === 1 || vendre_au_fournisseur === '1' ? 1 : 0;
    const cId  = vendreAuFournisseur ? null : (client_id ?? null);
    const fId  = vendreAuFournisseur ? (fournisseur_id ?? null) : null;
    const vId  = vehicule_id ?? null;
    const lieu = lieu_chargement ?? null;
    const st   = statut ?? null;

    if (!normalizedDateCreation || montant_total == null || !statut) {
      await connection.rollback();
      return res.status(400).json({ message: 'Champs requis manquants' });
    }
    if (vendreAuFournisseur && !fId) {
      await connection.rollback();
      return res.status(400).json({ message: 'Fournisseur requis' });
    }
    if (!vendreAuFournisseur && !cId) {
      await connection.rollback();
      return res.status(400).json({ message: 'Client requis' });
    }
    const commercialMetadata = await commercialBonMetadata(connection, req.body, oldBon, req.user, cId, vendreAuFournisseur);
    const exceptionReservation = await reserveBonExceptionAuthorizations({
      db: connection,
      user: req.user,
      clientId: cId,
      amount: montant_total,
      bonType: 'Sortie',
      bonId: Number(id),
      existingBon: oldBon,
      existingItems: oldItemsStock, items, status: statut, freeLines: req.freeBon,
      requested: req.body?.use_exception_authorization,
    });

    const resolved = isChefChauffeur
      ? { remise_is_client: oldBon.remise_is_client ?? null, remise_id: oldBon.remise_id ?? null }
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

    await connection.execute(`
      UPDATE bons_sortie SET
        date_creation = ?, client_id = ?, fournisseur_id = ?, vendre_au_fournisseur = ?, phone = ?,
        vehicule_id = ?, lieu_chargement = ?, adresse_livraison = ?, montant_total = ?, statut = ?, isNotCalculated = ?,
        remise_is_client = ?, remise_id = ?
      WHERE id = ?
    `, [
      normalizedDateCreation,
      cId,
      fId,
      vendreAuFournisseur,
      phone,
      vId,
      lieu,
      adresse_livraison ?? null,
      montant_total,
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
      bonType: 'Sortie',
      bonId: Number(id),
    });

    const profitPricesBefore = await loadCommercialProfitPrices(connection, 'Sortie', id);
    await connection.execute('DELETE FROM sortie_items WHERE bon_sortie_id = ?', [id]);
    if (Array.isArray(livraisons)) {
      await connection.execute('DELETE FROM livraisons WHERE bon_type = \"Sortie\" AND bon_id = ?', [id]);
      for (const l of livraisons) {
        const vehiculeId2 = Number(l?.vehicule_id);
        const userId2 = l?.user_id != null ? Number(l.user_id) : null;
        if (!vehiculeId2) continue;
        await connection.execute(
          `INSERT INTO livraisons (bon_type, bon_id, vehicule_id, user_id) VALUES ('Sortie', ?, ?, ?)`,
          [Number(id), vehiculeId2, userId2]
        );
      }
    }

    items = await attachLatestStockLots(connection, items, oldItemsStock);
    const remiseExterneUpd = Number(resolved.remise_is_client) === 0
      && Number.isFinite(Number(resolved.remise_id))
      && Number(resolved.remise_id) > 0;

    for (const it of items) {
      const {
        product_id,
        quantite,
        prix_unitaire,
        variant_id,
        unit_id
      } = it;
      const remise_pourcentage = remiseExterneUpd ? 0 : (it.remise_pourcentage ?? 0);
      const remise_montant = remiseExterneUpd ? 0 : (it.remise_montant ?? 0);
      const total = remiseExterneUpd
        ? Number(quantite || 0) * Number(prix_unitaire || 0)
        : it.total;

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
        INSERT INTO sortie_items (
          bon_sortie_id, product_id, quantite, prix_unitaire,
          remise_pourcentage, remise_montant, total, variant_id, unit_id, product_snapshot_id, is_indisponible
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [id, product_id, quantite, prix_unitaire, remise_pourcentage, remise_montant, total, variant_id || null, unit_id || null, it.product_snapshot_id || null, it.is_indisponible ? 1 : 0]);
    }

    if (remiseExterneUpd) {
      const recomputed = (Array.isArray(items) ? items : []).reduce(
        (s, r) => s + (Number(r?.quantite || 0) * Number(r?.prix_unitaire || 0)),
        0
      ) + (req.freeBon?.total || 0);
      await connection.execute('UPDATE bons_sortie SET montant_total = ? WHERE id = ?', [recomputed, id]);
    }

    // Resync item_remises avec la nouvelle cible de remise + les nouvelles lignes.
    await syncBonItemRemises({
      db: connection,
      bonId: id,
      bonType: 'Sortie',
      remiseIsClient: resolved.remise_is_client,
      remiseId: resolved.remise_id,
      items,
    });

    // Stock: Sortie => effet = -quantite au stock
    // On annule l'effet des anciens items (si pas Annulé), puis on applique les nouveaux (si pas Annulé)
    const oldStockItems = await toCurrentStockItems(connection, oldItemsStock, { bonTable: 'bons_sortie', bonId: id });
    const newStockItems = await toCurrentStockItems(connection, items, { bonTable: 'bons_sortie', bonId: id });
    const previousMoves = bonMovesStock(oldStatut);
    const nextMoves = bonMovesStock(st);
    const deltas = buildStockDeltaMaps([], 1);
    if (previousMoves) mergeStockDeltaMaps(deltas, buildStockDeltaMaps(oldStockItems, +1));
    if (nextMoves) mergeStockDeltaMaps(deltas, buildStockDeltaMaps(newStockItems, -1));
    await reconcileBonStockSnapshots(connection, oldStockItems, newStockItems, { multiplier: -1, previousMoves, nextMoves });
    await applyStockDeltas(connection, deltas, req.user?.id ?? null);

    await saveCommercialBonMetadata(connection, id, commercialMetadata);
    await saveBonGerantNumber(connection, 'bons_sortie', id, req.body?.numero_gerant, req.user);
    await saveCommercialProfitPrices(connection, 'Sortie', id, profitPricesBefore);
    await saveBonFreeLines(connection,'Sortie',id,req);
    await connection.commit();
    res.json({ message: 'Bon de sortie mis à jour avec succès' });
  } catch (error) {
    await connection.rollback();
    if (error instanceof BonAuthorizationError) {
      return res.status(error.statusCode).json(bonAuthorizationErrorPayload(error));
    }
    if (error.status) return res.status(error.status).json({ message: error.message });
    console.error('Erreur PUT /sorties/:id:', error);
    const status = error?.statusCode && Number.isFinite(Number(error.statusCode)) ? Number(error.statusCode) : 500;
    const msg = status === 500 ? 'Erreur du serveur' : (error?.message || 'Erreur');
    res.status(status).json({ message: msg, error: status === 500 ? (error?.sqlMessage || error?.message || String(error)) : undefined });
  } finally {
    connection.release();
  }
});

/* =========================
   PATCH /sorties/:id/statut
   ========================= */
// PATCH /sorties/:id/statut
router.patch('/:id/statut', verifyToken, async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const accessId = Number(req.params?.id);
    if (Number.isSafeInteger(accessId) && accessId > 0) await requireCommercialBonAccess(connection, accessId, req.user);
    const { id } = req.params;
    const { statut } = req.body;

    if (!statut) {
      await connection.rollback();
      return res.status(400).json({ message: 'Statut requis' });
    }

    const userRole = req.user?.role;
    const isChefChauffeur = userRole === 'ChefChauffeur';

    const valides = ['Brouillon', 'En attente', 'Validé', 'Livré', 'Annulé'];
    if (!valides.includes(statut)) {
      await connection.rollback();
      return res.status(400).json({ message: 'Statut invalide' });
    }

    const [oldRows] = await connection.execute(
      'SELECT statut, client_id, montant_total, is_commercial, commercial_id, created_by FROM bons_sortie WHERE id = ? FOR UPDATE',
      [id]
    );
    if (!Array.isArray(oldRows) || oldRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon de sortie non trouvé' });
    }
    const oldStatut = oldRows[0].statut;
    if (!canChangeValidatedBonStatus(req.user, oldStatut, statut)) {
      await connection.rollback();
      return res.status(403).json({ message: 'Vous ne pouvez pas changer le statut de ce bon validé.' });
    }
    assertCommercialCancellation(req.user, oldRows[0], statut, 'Sortie');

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

    // Seul le role PDG et ManagerPlus peut mettre un bon en 'Validé'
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
          amount: oldRows[0].montant_total, bonType: 'Sortie', bonId: Number(id),
          requested: req.body.use_exception_authorization,
        })
      : null;
    const [result] = await connection.execute(
      'UPDATE bons_sortie SET statut = ?, updated_at = NOW() WHERE id = ?',
      [statut, id]
    );
    if (result.affectedRows === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon de sortie non trouvé' });
    }

    // Stock: Sortie => effet = -quantite tant que le bon n'est ni Annulé ni devenu Avoir
    const enteringCancelled = bonMovesStock(oldStatut) && !bonMovesStock(statut);
    const leavingCancelled = !bonMovesStock(oldStatut) && bonMovesStock(statut);
    if (enteringCancelled || leavingCancelled) {
      const [itemRows] = await connection.execute(
        'SELECT product_id, variant_id, unit_id, quantite, product_snapshot_id FROM sortie_items WHERE bon_sortie_id = ?',
        [id]
      );
      const itemsStock = await toCurrentStockItems(connection, itemRows, { bonTable: 'bons_sortie', bonId: id });
      const deltas = buildStockDeltaMaps(itemsStock, enteringCancelled ? +1 : -1);
      await applyStockDeltas(connection, deltas, req.user?.id ?? null);
      // Restore/deduct snapshot quantities on cancel/uncancel
      for (const sit of itemsStock) {
        if (sit.product_snapshot_id) {
          if (enteringCancelled) {
            await connection.execute('UPDATE product_snapshot SET quantite = quantite + ? WHERE id = ?', [Number(sit.quantite) || 0, sit.product_snapshot_id]);
          } else {
            await connection.execute('UPDATE product_snapshot SET quantite = quantite - ? WHERE id = ?', [Number(sit.quantite) || 0, sit.product_snapshot_id]);
          }
        }
      }
    }

    const [rows] = await connection.execute(`
      SELECT bs.*, c.nom_complet AS client_nom, v.nom AS vehicule_nom
      FROM bons_sortie bs
      LEFT JOIN contacts c ON c.id = bs.client_id
      LEFT JOIN vehicules v ON v.id = bs.vehicule_id
      WHERE bs.id = ?
    `, [id]);

    await recordBonExceptionAuthorizationUsage({
      db: connection, reservation, user: req.user, bonType: 'Sortie', bonId: Number(id),
    });
    await connection.commit();
    res.json({ success: true, message: `Statut mis à jour: ${statut}`, data: rows[0] });
  } catch (error) {
    await connection.rollback();
    if (error instanceof BonAuthorizationError) {
      return res.status(error.statusCode).json(bonAuthorizationErrorPayload(error));
    }
    console.error('PATCH /sorties/:id/statut', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  } finally {
    connection.release();
  }
});


/* =========================
   DELETE /sorties/:id
   ========================= */
router.delete('/:id', async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const accessId = Number(req.params?.id);
    if (Number.isSafeInteger(accessId) && accessId > 0) await requireCommercialBonAccess(connection, accessId, req.user);

    const { id } = req.params;

    const [exists] = await connection.execute('SELECT statut FROM bons_sortie WHERE id = ? FOR UPDATE', [id]);
    if (!Array.isArray(exists) || exists.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon de sortie non trouvé' });
    }

    const oldStatut = exists[0].statut;
    if (bonMovesStock(oldStatut)) {
      const [itemRows] = await connection.execute(
        'SELECT product_id, variant_id, unit_id, quantite, product_snapshot_id FROM sortie_items WHERE bon_sortie_id = ?',
        [id]
      );
      const itemsStock = await toCurrentStockItems(connection, itemRows, { bonTable: 'bons_sortie', bonId: id });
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

    await connection.execute('DELETE FROM livraisons WHERE bon_type = "Sortie" AND bon_id = ?', [id]);
    await connection.execute('DELETE FROM sortie_items WHERE bon_sortie_id = ?', [id]);
    await connection.execute('DELETE FROM bons_sortie WHERE id = ?', [id]);

    await saveBonFreeLines(connection,'Sortie',id,req);
    await connection.commit();
    res.json({ success: true, id: Number(id) });
  } catch (error) {
    await connection.rollback();
    console.error('Erreur DELETE /sorties/:id:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message || String(error) });
  } finally {
    connection.release();
  }
});

/* =========================
   POST /sorties/:id/mark-avoir
   Créer un avoir client depuis un bon de sortie et marquer le bon en "Avoir"
   ========================= */
router.post('/:id/mark-avoir', async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const accessId = Number(req.params?.id);
    if (Number.isSafeInteger(accessId) && accessId > 0) await requireCommercialBonAccess(connection, accessId, req.user);

    const { id } = req.params;
    const { created_by } = req.body || {};

    if (!created_by) {
      await connection.rollback();
      return res.status(400).json({ message: 'created_by requis' });
    }

    // Charger le bon de sortie
    const [rows] = await connection.execute(
      'SELECT * FROM bons_sortie WHERE id = ? LIMIT 1 FOR UPDATE',
      [id]
    );
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Bon de sortie non trouvé' });
    }
    const bs = rows[0];
    // The stock of a cancelled bon, or of one already turned into an avoir, was already given back.
    if (!bonMovesStock(bs.statut)) {
      await connection.rollback();
      return res.status(409).json({ message: bs.statut === 'Avoir' ? 'Ce bon a déjà été transformé en avoir.' : 'Un bon annulé ne peut pas devenir un avoir : son stock a déjà été remis.' });
    }
    const vendreAuFournisseur = bs.vendre_au_fournisseur === true || bs.vendre_au_fournisseur === 1 || String(bs.vendre_au_fournisseur) === '1' ? 1 : 0;
    const avoirClientId = vendreAuFournisseur ? null : (bs.client_id ?? null);
    const avoirFournisseurId = vendreAuFournisseur ? (bs.fournisseur_id ?? null) : null;

    // Créer l'avoir client (numero temporaire -> av{id})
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
         date_creation, client_id, fournisseur_id, vendre_au_fournisseur, bon_origine_id, bon_origine_type,
         lieu_chargement, montant_total, statut, created_by
       ) VALUES (?, ?, ?, ?, ?, 'sortie', ?, ?, 'En attente', ?)`;
      insertValues = [today, avoirClientId, avoirFournisseurId, vendreAuFournisseur, bs.id, bs.lieu_chargement ?? null, bs.montant_total, created_by];
    } else if (hasBonOrigineId) {
      insertQuery = `INSERT INTO avoirs_client (
         date_creation, client_id, fournisseur_id, vendre_au_fournisseur, bon_origine_id,
         lieu_chargement, montant_total, statut, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'En attente', ?)`;
      insertValues = [today, avoirClientId, avoirFournisseurId, vendreAuFournisseur, bs.id, bs.lieu_chargement ?? null, bs.montant_total, created_by];
    } else if (hasBonOrigineType) {
      insertQuery = `INSERT INTO avoirs_client (
         date_creation, client_id, fournisseur_id, vendre_au_fournisseur, bon_origine_type,
         lieu_chargement, montant_total, statut, created_by
       ) VALUES (?, ?, ?, ?, 'sortie', ?, ?, 'En attente', ?)`;
      insertValues = [today, avoirClientId, avoirFournisseurId, vendreAuFournisseur, bs.lieu_chargement ?? null, bs.montant_total, created_by];
    } else {
      insertQuery = `INSERT INTO avoirs_client (
         date_creation, client_id, fournisseur_id, vendre_au_fournisseur,
         lieu_chargement, montant_total, statut, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, 'En attente', ?)`;
      insertValues = [today, avoirClientId, avoirFournisseurId, vendreAuFournisseur, bs.lieu_chargement ?? null, bs.montant_total, created_by];
    }

    const [insAvoir] = await connection.execute(insertQuery, insertValues);
    const avoirId = insAvoir.insertId;
    const finalNumero = `AVC${String(avoirId).padStart(2, '0')}`;

    // Copier les items
    const [items] = await connection.execute(
      'SELECT * FROM sortie_items WHERE bon_sortie_id = ?',
      [id]
    );
    for (const it of items) {
      await connection.execute(
        `INSERT INTO avoir_client_items (
           avoir_client_id, product_id, quantite, prix_unitaire,
           remise_pourcentage, remise_montant, total, variant_id, unit_id, product_snapshot_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        ]
      );
    }

    // Stock: création d'un avoir (client) depuis sortie => on remet le stock (+)
    const stockItems = await toCurrentStockItems(connection, items);
    const deltas = buildStockDeltaMaps(stockItems, +1);
    await applyStockDeltas(connection, deltas, created_by ?? null);
    // Restore snapshot quantities
    for (const it of stockItems) {
      if (it.product_snapshot_id) {
        await connection.execute('UPDATE product_snapshot SET quantite = quantite + ? WHERE id = ?', [Number(it.quantite) || 0, it.product_snapshot_id]);
      }
    }

    // Marquer le bon de sortie comme "Avoir"
    await connection.execute(
      'UPDATE bons_sortie SET statut = "Avoir", updated_at = NOW() WHERE id = ?',
      [id]
    );

    await saveCommercialProfitPrices(connection, 'Avoir', avoirId, items, await commercialProfitOwner(connection, 'Sortie', id));
    await copyBonFreeLines(connection,'Sortie',id,'Avoir',avoirId);
    await connection.commit();
  return res.json({ success: true, avoir_id: avoirId, numero: finalNumero });
  } catch (error) {
    await connection.rollback();
    console.error('Erreur POST /sorties/:id/mark-avoir:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  } finally {
    connection.release();
  }
});

export default router;
