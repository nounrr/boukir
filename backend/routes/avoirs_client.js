import { canChangeValidatedBonStatus, hasFullBonEdit } from '../utils/operationPermissions.js';
import { assertCommercialCancellation } from '../utils/commercialCancellation.js';
import { ensureCommercialProfitSchema, loadCommercialProfitPrices, saveCommercialProfitPrices, commercialProfitOwner } from '../utils/commercialProfit.js';
import { allocateDuplicateReturnItems } from '../utils/duplicateSaleStock.js';
import { validateBonItems } from '../utils/bonItems.js';
import {saveBonFreeLines} from '../utils/bonFreeLines.js';
import { historyItemPurchasePriceExpr } from '../utils/historyPurchasePrice.js';
import { saveBonGerantNumber } from '../utils/bonContactNumbers.js';
import express from 'express';
import pool from '../db/pool.js';
import { forbidRoles } from '../middleware/auth.js';
import { verifyToken } from '../middleware/auth.js';
import { applyStockDeltas, reconcileBonStockSnapshots, attachLatestStockLots, buildStockDeltaMaps, mergeStockDeltaMaps, toCurrentStockItems } from '../utils/stock.js';
import { computeMouvementCalc } from '../utils/mouvementCalc.js';

const router = express.Router();
router.use(async (_req, _res, next) => { try { await ensureCommercialProfitSchema(pool); next(); } catch (error) { next(error); } });

// S'assure que les colonnes inclus_en_caisse / inclus_en_caisse_at existent sur avoirs_client
async function ensureInclusEnCaisseColumn() {
  try {
    const [cols] = await pool.query(
      "SHOW COLUMNS FROM avoirs_client LIKE 'inclus_en_caisse'"
    );
    if (!Array.isArray(cols) || cols.length === 0) {
      await pool.query(
        "ALTER TABLE avoirs_client ADD COLUMN inclus_en_caisse TINYINT(1) NOT NULL DEFAULT 0 AFTER statut"
      );
    }
    const [colsAt] = await pool.query(
      "SHOW COLUMNS FROM avoirs_client LIKE 'inclus_en_caisse_at'"
    );
    if (!Array.isArray(colsAt) || colsAt.length === 0) {
      await pool.query(
        "ALTER TABLE avoirs_client ADD COLUMN inclus_en_caisse_at DATETIME NULL AFTER inclus_en_caisse"
      );
    }
  } catch (e) {
    console.error('ensureInclusEnCaisseColumn avoirs_client:', e?.sqlMessage || e?.message || e);
  }
}
ensureInclusEnCaisseColumn();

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

/* =========== GET / (liste) =========== */
router.get('/', async (_req, res) => {
  try {
    const [rows] = await pool.execute(`
      SELECT
        ac.*,
        c.nom_complet AS client_nom,
        f.nom_complet AS fournisseur_nom,
        COALESCE((
          SELECT JSON_ARRAYAGG(
            JSON_OBJECT(
              'id', i.id,
              'product_id', i.product_id,
              'variant_id', i.variant_id,
              'unit_id', i.unit_id,
              'designation', p.designation,
              'product_is_deleted', COALESCE(p.is_deleted, 0),
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'quantite', i.quantite,
              'prix_unitaire', i.prix_unitaire,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'prix_achat_unite', ${historyItemPurchasePriceExpr('i')},
              'cout_revient', ${averageSnapshotCoutRevientExpr('i')},
              'remise_pourcentage', i.remise_pourcentage,
              'remise_montant', i.remise_montant,
              'total', i.total,
              'product_snapshot_id', i.product_snapshot_id
            )
          )
          FROM avoir_client_items i
          LEFT JOIN products p ON p.id = i.product_id
          LEFT JOIN product_snapshot ps ON ps.id = i.product_snapshot_id
          WHERE i.avoir_client_id = ac.id
        ), JSON_ARRAY()) AS items
      FROM avoirs_client ac
      LEFT JOIN contacts c ON c.id = ac.client_id
      LEFT JOIN contacts f ON f.id = ac.fournisseur_id
      ORDER BY ac.created_at DESC
    `);

    let data = rows.map(r => ({
      ...r,
      // numero is no longer stored; compute display value AVC + zero-padded id
      numero: `AVC${String(r.id).padStart(2, '0')}`,
      items: typeof r.items === 'string' ? JSON.parse(r.items) : (r.items || [])
    }));

    const includeCalc = String((_req.query?.includeCalc ?? '')).toLowerCase();
    if (includeCalc === '1' || includeCalc === 'true') {
      data = data.map(b => ({
        ...b,
        mouvement_calc: computeMouvementCalc({ type: 'Avoir', items: b.items })
      }));
    }

    res.json(data);
  } catch (error) {
    console.error('GET /avoirs_client error:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  }
});

/* =============== GET /:id (détail) =============== */
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const [rows] = await pool.execute(`
      SELECT
        ac.*,
        c.nom_complet AS client_nom,
        f.nom_complet AS fournisseur_nom,
        COALESCE((
          SELECT JSON_ARRAYAGG(
            JSON_OBJECT(
              'id', i.id,
              'product_id', i.product_id,
              'variant_id', i.variant_id,
              'unit_id', i.unit_id,
              'designation', p.designation,
              'product_is_deleted', COALESCE(p.is_deleted, 0),
              'est_service', p.est_service,
              'rappel_non_calcule', p.rappel_non_calcule,
              'quantite', i.quantite,
              'prix_unitaire', i.prix_unitaire,
              'prix_achat', COALESCE(ps.prix_achat, p.prix_achat),
              'prix_achat_unite', ${historyItemPurchasePriceExpr('i')},
              'cout_revient', ${averageSnapshotCoutRevientExpr('i')},
              'remise_pourcentage', i.remise_pourcentage,
              'remise_montant', i.remise_montant,
              'total', i.total,
              'product_snapshot_id', i.product_snapshot_id
            )
          )
          FROM avoir_client_items i
          LEFT JOIN products p ON p.id = i.product_id
          LEFT JOIN product_snapshot ps ON ps.id = i.product_snapshot_id
          WHERE i.avoir_client_id = ac.id
        ), JSON_ARRAY()) AS items
      FROM avoirs_client ac
      LEFT JOIN contacts c ON c.id = ac.client_id
      LEFT JOIN contacts f ON f.id = ac.fournisseur_id
      WHERE ac.id = ?
      LIMIT 1
    `, [id]);

    if (rows.length === 0) return res.status(404).json({ message: 'Avoir client non trouvé' });

    const r = rows[0];
    const data = {
      ...r,
      numero: `AVC${String(r.id).padStart(2, '0')}`,
      items: typeof r.items === 'string' ? JSON.parse(r.items) : (r.items || [])
    };

    const includeCalc = String((req.query?.includeCalc ?? '')).toLowerCase();
    if (includeCalc === '1' || includeCalc === 'true') {
      data.mouvement_calc = computeMouvementCalc({ type: 'Avoir', items: data.items });
    }

    res.json(data);
  } catch (error) {
    console.error('GET /avoirs_client/:id error:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  }
});

/* =================== POST / (création) =================== */
router.post('/', forbidRoles('ChefChauffeur'), async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const {
      date_creation,
      client_id,
      fournisseur_id,
      vendre_au_fournisseur,
      lieu_chargement,
      adresse_livraison,
      montant_total,
      statut = 'En attente',            // ✅ aligné avec l'ENUM
      created_by,
      items: rawItems = []
    } = req.body || {};
    let items = rawItems;
    const phone = req.body?.phone ?? null;
    const isNotCalculated = req.body?.isNotCalculated === true ? true : null;

    if (!date_creation || !montant_total || !created_by) {
      await connection.rollback();
      return res.status(400).json({ message: 'Champs requis manquants' });
    }

    const vendreAuFournisseur = vendre_au_fournisseur === true || vendre_au_fournisseur === 1 || vendre_au_fournisseur === '1' ? 1 : 0;
    const cId = vendreAuFournisseur ? null : (client_id ?? null);
    const fId = vendreAuFournisseur ? (fournisseur_id ?? null) : null;
    if (vendreAuFournisseur && !fId) {
      await connection.rollback();
      return res.status(400).json({ message: 'Fournisseur requis' });
    }
    if (!vendreAuFournisseur && !cId) {
      await connection.rollback();
      return res.status(400).json({ message: 'Client requis' });
    }
    const lieu = lieu_chargement ?? null;
    const st = statut ?? 'En attente';

    if (req.body?.allocate_stock_snapshots === true && statut !== 'Annulé') {
      const invalid = await validateBonItems(connection,items);
      if (invalid) { await connection.rollback(); return res.status(400).json(invalid); }
      items = await allocateDuplicateReturnItems(connection,items,req.body?.duplicate_source_type);
    }

    items = await attachLatestStockLots(connection, items);
    const [resAvoir] = await connection.execute(`
      INSERT INTO avoirs_client (
        date_creation, client_id, fournisseur_id, vendre_au_fournisseur, phone,
        lieu_chargement, adresse_livraison, montant_total, statut, created_by, isNotCalculated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [date_creation, cId, fId, vendreAuFournisseur, phone, lieu, adresse_livraison ?? null, montant_total, st, created_by, isNotCalculated]);

    const avoirId = resAvoir.insertId;
    const finalNumero = `AVC${String(avoirId).padStart(2, '0')}`;

    for (const it of items) {
      const {
        product_id,
        quantite,
        prix_unitaire,
        remise_pourcentage = 0,
        remise_montant = 0,
        total,
        variant_id,
        unit_id
      } = it;

      if (!product_id || quantite == null || prix_unitaire == null || total == null) {
        await connection.rollback();
        return res.status(400).json({ message: 'Item invalide: champs requis manquants' });
      }

      await connection.execute(`
        INSERT INTO avoir_client_items (
          avoir_client_id, product_id, quantite, prix_unitaire,
          remise_pourcentage, remise_montant, total, variant_id, unit_id, product_snapshot_id, is_indisponible
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [avoirId, product_id, quantite, prix_unitaire, remise_pourcentage, remise_montant, total, variant_id || null, unit_id || null, it.product_snapshot_id || null, it.is_indisponible ? 1 : 0]);
    }

    // Stock: AvoirClient => inverse de Sortie/Comptant => ajoute au stock dès la création
    // Sauf si statut = "Annulé".
    if (st !== 'Annulé') {
      const stockItems = await toCurrentStockItems(connection, items);
      const deltas = buildStockDeltaMaps(stockItems, +1);
      await applyStockDeltas(connection, deltas, req.user?.id ?? created_by ?? null);
      // Restore snapshot quantities (avoir = return to stock)
      for (const item of stockItems) {
        if (item.product_snapshot_id) {
          await connection.execute(
            'UPDATE product_snapshot SET quantite = quantite + ? WHERE id = ?',
            [Number(item.quantite) || 0, item.product_snapshot_id]
          );
        }
      }
    }

    await saveBonGerantNumber(connection, 'avoirs_client', avoirId, req.body?.numero_gerant, req.user);
    await saveCommercialProfitPrices(connection, 'Avoir', avoirId);
    await saveBonFreeLines(connection,'Avoir',avoirId,req);
    await connection.commit();
    res.status(201).json({ message: 'Avoir client créé avec succès', id: avoirId, numero: finalNumero });
  } catch (error) {
    await connection.rollback();
    console.error('POST /avoirs_client error:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  } finally {
    connection.release();
  }
});

/* =================== PUT /:id (mise à jour) =================== */
router.put('/:id', async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const { id } = req.params;
    const userRole = req.user?.role;
    const delegated = hasFullBonEdit(req.user) && !['PDG', 'Manager', 'ManagerPlus'].includes(userRole);
    const isChefChauffeur = userRole === 'ChefChauffeur' && !delegated;

    let {
      date_creation,
      client_id,
      fournisseur_id,
      vendre_au_fournisseur,
      lieu_chargement,
      adresse_livraison,
      montant_total,
      statut,
      items = []
    } = req.body || {};
    let phone = req.body?.phone ?? null;
    let isNotCalculated = req.body?.isNotCalculated === true ? true : null;

    const [exists] = await connection.execute('SELECT date_creation, client_id, fournisseur_id, vendre_au_fournisseur, phone, lieu_chargement, adresse_livraison, montant_total, statut, isNotCalculated FROM avoirs_client WHERE id = ? FOR UPDATE', [id]);
    if (!Array.isArray(exists) || exists.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Avoir client non trouvé' });
    }
    const oldBon = exists[0];
    const oldStatut = oldBon.statut;

    if (delegated) statut = oldStatut;
    if ((delegated || isChefChauffeur) && (String(oldStatut) === 'Validé' || String(oldStatut) === 'Annulé')) {
      await connection.rollback();
      return res.status(403).json({ message: 'Accès refusé: modification interdite sur un avoir validé/annulé' });
    }

    const [oldItemsStock] = await connection.execute(
      'SELECT product_id, variant_id, unit_id, quantite, prix_unitaire, remise_pourcentage, remise_montant, product_snapshot_id FROM avoir_client_items WHERE avoir_client_id = ? ORDER BY id ASC',
      [id]
    );

    if (isChefChauffeur) {
      const incomingItems = Array.isArray(items) ? items : [];
      if (!Array.isArray(oldItemsStock) || oldItemsStock.length === 0) {
        await connection.rollback();
        return res.status(400).json({ message: 'Avoir invalide: aucun item existant' });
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
      phone = oldBon.phone;
      lieu_chargement = oldBon.lieu_chargement;
      adresse_livraison = oldBon.adresse_livraison;
      statut = oldStatut;
      isNotCalculated = oldBon.isNotCalculated;
    }

    const vendreAuFournisseur = vendre_au_fournisseur === true || vendre_au_fournisseur === 1 || vendre_au_fournisseur === '1' ? 1 : 0;
    const cId = vendreAuFournisseur ? null : (client_id ?? null);
    const fId = vendreAuFournisseur ? (fournisseur_id ?? null) : null;
    if (!isChefChauffeur && vendreAuFournisseur && !fId) {
      await connection.rollback();
      return res.status(400).json({ message: 'Fournisseur requis' });
    }
    if (!isChefChauffeur && !vendreAuFournisseur && !cId) {
      await connection.rollback();
      return res.status(400).json({ message: 'Client requis' });
    }
    const lieu = lieu_chargement ?? null;
    const st = statut ?? null;

    // Recalculate strict total from items to ensure consistency
    if (!isChefChauffeur && Array.isArray(items)) {
      montant_total = items.reduce((sum, item) => sum + (Number(item.total) || 0), 0) + (req.freeBon?.total || 0);
    }

    await connection.execute(`
      UPDATE avoirs_client SET
        date_creation = ?, client_id = ?, fournisseur_id = ?, vendre_au_fournisseur = ?, phone = ?,
        lieu_chargement = ?, adresse_livraison = ?, montant_total = ?, statut = ?, isNotCalculated = ?
      WHERE id = ?
    `, [date_creation, cId, fId, vendreAuFournisseur, phone, lieu, adresse_livraison ?? null, montant_total, st, isNotCalculated, id]);
    items = await attachLatestStockLots(connection, items, oldItemsStock);

    // ✅ bonne colonne FK pour purge des items
    const profitPricesBefore = await loadCommercialProfitPrices(connection, 'Avoir', id);
    await connection.execute('DELETE FROM avoir_client_items WHERE avoir_client_id = ?', [id]);

    for (const it of items) {
      const {
        product_id,
        quantite,
        prix_unitaire,
        remise_pourcentage = 0,
        remise_montant = 0,
        total,
        variant_id,
        unit_id
      } = it;

      if (!product_id || quantite == null || prix_unitaire == null || total == null) {
        await connection.rollback();
        return res.status(400).json({ message: 'Item invalide: champs requis manquants' });
      }

      await connection.execute(`
        INSERT INTO avoir_client_items (
          avoir_client_id, product_id, quantite, prix_unitaire,
          remise_pourcentage, remise_montant, total, variant_id, unit_id, product_snapshot_id, is_indisponible
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [id, product_id, quantite, prix_unitaire, remise_pourcentage, remise_montant, total, variant_id || null, unit_id || null, it.product_snapshot_id || null, it.is_indisponible ? 1 : 0]);
    }

    // Stock: AvoirClient => effet = +quantite au stock
    // On annule l'effet des anciens items (si pas Annulé), puis on applique les nouveaux (si pas Annulé)
    const oldStockItems = await toCurrentStockItems(connection, oldItemsStock, { bonTable: 'avoirs_client', bonId: id });
    const newStockItems = await toCurrentStockItems(connection, items, { bonTable: 'avoirs_client', bonId: id });
    const previousMoves = oldStatut !== 'Annulé';
    const nextMoves = st !== 'Annulé';
    const deltas = buildStockDeltaMaps([], 1);
    if (previousMoves) mergeStockDeltaMaps(deltas, buildStockDeltaMaps(oldStockItems, -1));
    if (nextMoves) mergeStockDeltaMaps(deltas, buildStockDeltaMaps(newStockItems, +1));
    await reconcileBonStockSnapshots(connection, oldStockItems, newStockItems, { multiplier: 1, previousMoves, nextMoves });
    await applyStockDeltas(connection, deltas, req.user?.id ?? null);

    await saveBonGerantNumber(connection, 'avoirs_client', id, req.body?.numero_gerant, req.user);
    await saveCommercialProfitPrices(connection, 'Avoir', id, profitPricesBefore);
    await saveBonFreeLines(connection,'Avoir',id,req);
    await connection.commit();
    res.json({ message: 'Avoir client mis à jour avec succès' });
  } catch (error) {
    await connection.rollback();
    console.error('PUT /avoirs_client/:id error:', error);
    const status = error?.statusCode && Number.isFinite(Number(error.statusCode)) ? Number(error.statusCode) : 500;
    const msg = status === 500 ? 'Erreur du serveur' : (error?.message || 'Erreur');
    res.status(status).json({ message: msg, error: status === 500 ? (error?.sqlMessage || error?.message) : undefined });
  } finally {
    connection.release();
  }
});

/* ========== PATCH /:id/statut (changer) ========== */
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

    // ✅ valeurs autorisées pour les avoirs
    const valides = ['En attente', 'Validé', 'Appliqué', 'Annulé'];
    if (!valides.includes(statut)) {
      await connection.rollback();
      return res.status(400).json({ message: 'Statut invalide' });
    }

    const userRole = req.user?.role;
    const isChefChauffeur = userRole === 'ChefChauffeur';

    const [oldRows] = await connection.execute(
      'SELECT statut, created_by FROM avoirs_client WHERE id = ? FOR UPDATE',
      [id]
    );
    if (!Array.isArray(oldRows) || oldRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Avoir client non trouvé' });
    }
    const oldStatut = oldRows[0].statut;
    if (!canChangeValidatedBonStatus(req.user, oldStatut, statut)) {
      await connection.rollback();
      return res.status(403).json({ message: 'Vous ne pouvez pas changer le statut de ce bon validé.' });
    }
    assertCommercialCancellation(req.user, oldRows[0], statut, 'Avoir');

    if (isChefChauffeur) {
      const allowed = new Set(['En attente', 'Annulé']);
      if (String(oldStatut) === 'Validé') {
        await connection.rollback();
        return res.status(403).json({ message: 'Accès refusé: avoir déjà validé' });
      }
      if (!allowed.has(statut)) {
        await connection.rollback();
        return res.status(403).json({ message: 'Accès refusé: Chef Chauffeur peut فقط En attente / Annulé' });
      }
    }

    // Seul PDG/ManagerPlus peut valider (sauf ChefChauffeur qui ne valide pas)
    const lower = String(statut).toLowerCase();
    if (!isChefChauffeur && (lower === 'validé' || lower === 'valid') && userRole !== 'PDG' && userRole !== 'ManagerPlus') {
      await connection.rollback();
      return res.status(403).json({ message: 'Rôle PDG requis pour valider' });
    }
    if (oldStatut === statut) {
      await connection.rollback();
      return res.status(200).json({ success: true, message: 'Aucun changement de statut', data: { id: Number(id), statut } });
    }

    const [result] = await connection.execute(
      'UPDATE avoirs_client SET statut = ?, updated_at = NOW() WHERE id = ?',
      [statut, id]
    );

    if (result.affectedRows === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Avoir client non trouvé' });
    }

    // Stock: AvoirClient => effet = +quantite quand pas Annulé
    // Si on passe en Annulé => on retire (-). Si on sort de Annulé => on remet (+).
    const enteringCancelled = oldStatut !== 'Annulé' && statut === 'Annulé';
    const leavingCancelled = oldStatut === 'Annulé' && statut !== 'Annulé';
    if (enteringCancelled || leavingCancelled) {
      const [itemRows] = await connection.execute(
        'SELECT product_id, variant_id, unit_id, quantite, product_snapshot_id FROM avoir_client_items WHERE avoir_client_id = ?',
        [id]
      );
      const itemsStock = await toCurrentStockItems(connection, itemRows, { bonTable: 'avoirs_client', bonId: id });
      const deltas = buildStockDeltaMaps(itemsStock, enteringCancelled ? -1 : +1);
      await applyStockDeltas(connection, deltas, req.user?.id ?? null);
      // Snapshot: cancel avoir = deduct snapshot, uncancel = restore snapshot
      for (const sit of itemsStock) {
        if (sit.product_snapshot_id) {
          if (enteringCancelled) {
            await connection.execute('UPDATE product_snapshot SET quantite = quantite - ? WHERE id = ?', [Number(sit.quantite) || 0, sit.product_snapshot_id]);
          } else {
            await connection.execute('UPDATE product_snapshot SET quantite = quantite + ? WHERE id = ?', [Number(sit.quantite) || 0, sit.product_snapshot_id]);
          }
        }
      }
    }

    const [rows] = await connection.execute(`
      SELECT ac.*, c.nom_complet AS client_nom, f.nom_complet AS fournisseur_nom
      FROM avoirs_client ac
      LEFT JOIN contacts c ON c.id = ac.client_id
      LEFT JOIN contacts f ON f.id = ac.fournisseur_id
      WHERE ac.id = ?
    `, [id]);

    await connection.commit();
    res.json({ success: true, message: `Statut mis à jour: ${statut}`, data: rows[0] });
  } catch (error) {
    await connection.rollback();
    console.error('PATCH /avoirs_client/:id/statut error:', error);
    res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : 'Erreur du serveur', error: error.statusCode ? undefined : (error?.sqlMessage || error?.message) });
  } finally {
    connection.release();
  }
});

/* =================== DELETE /:id =================== */
// PATCH /avoirs_client/:id/inclus-en-caisse - Basculer l'inclusion en caisse
router.patch('/:id/inclus-en-caisse', verifyToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ message: 'ID invalide' });
    }
    const value = req.body?.inclus_en_caisse ? 1 : 0;
    const [result] = await pool.execute(
      `UPDATE avoirs_client
          SET inclus_en_caisse = ?,
              inclus_en_caisse_at = CASE WHEN ? = 1 THEN NOW() ELSE NULL END,
              updated_at = NOW()
        WHERE id = ?`,
      [value, value, id]
    );
    if (!result || result.affectedRows === 0) {
      return res.status(404).json({ message: 'Avoir client non trouvé' });
    }
    res.json({ success: true, id, inclus_en_caisse: value });
  } catch (error) {
    console.error('PATCH /avoirs_client/:id/inclus-en-caisse error:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  }
});

router.delete('/:id', async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const { id } = req.params;

    const [exists] = await connection.execute('SELECT statut FROM avoirs_client WHERE id = ? FOR UPDATE', [id]);
    if (!Array.isArray(exists) || exists.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: 'Avoir client non trouvé' });
    }

    const oldStatut = exists[0].statut;
    if (oldStatut !== 'Annulé') {
      const [itemRows] = await connection.execute(
        'SELECT product_id, variant_id, unit_id, quantite, product_snapshot_id FROM avoir_client_items WHERE avoir_client_id = ?',
        [id]
      );
      const itemsStock = await toCurrentStockItems(connection, itemRows, { bonTable: 'avoirs_client', bonId: id });
      // Delete should reverse: remove stock
      const deltas = buildStockDeltaMaps(itemsStock, -1);
      await applyStockDeltas(connection, deltas, null);
      // Deduct snapshot quantities (reverse avoir)
      for (const sit of itemsStock) {
        if (sit.product_snapshot_id) {
          await connection.execute('UPDATE product_snapshot SET quantite = quantite - ? WHERE id = ?', [Number(sit.quantite) || 0, sit.product_snapshot_id]);
        }
      }
    }

    // ✅ bonne colonne FK
    await connection.execute('DELETE FROM avoir_client_items WHERE avoir_client_id = ?', [id]);
    await connection.execute('DELETE FROM avoirs_client WHERE id = ?', [id]);

    await saveBonFreeLines(connection,'Avoir',id,req);
    await connection.commit();
    res.json({ success: true, id: Number(id) });
  } catch (error) {
    await connection.rollback();
    console.error('DELETE /avoirs_client/:id error:', error);
    res.status(500).json({ message: 'Erreur du serveur', error: error?.sqlMessage || error?.message });
  } finally {
    connection.release();
  }
});

export default router;
