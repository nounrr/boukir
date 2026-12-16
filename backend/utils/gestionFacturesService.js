import { DOCUMENT_TYPES, assertSource, fail, positiveId } from './gestionFactures.js';
import { unitCostFactor } from '../../shared/unitCostFactor.js';
import { applyStockDeltas, buildStockDeltaMaps, attachLatestStockLots, toCurrentStockItems, reconcileBonStockSnapshots } from './stock.js';

export async function transaction(db, callback) {
  const connection = await db.getConnection();
  try { await connection.beginTransaction(); const result = await callback(connection); await connection.commit(); return result; }
  catch (error) { await connection.rollback(); throw error; }
  finally { connection.release(); }
}
export async function company(db, id, lock = false) {
  const [[row]] = await db.query(`SELECT * FROM gf_societes WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [positiveId(id)]);
  if (!row) fail('Société introuvable.', 404);
  return row;
}
export async function document(db, societeId, id, lock = false) {
  const [[row]] = await db.query(`SELECT * FROM gf_documents WHERE societe_id = ? AND id = ?${lock ? ' FOR UPDATE' : ''}`, [positiveId(societeId), positiveId(id)]);
  if (!row) fail('Document introuvable dans cette société.', 404);
  for (const key of ['date_document', 'date_echeance']) if (row[key] instanceof Date) {
    const d = row[key]; row[key] = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return row;
}
async function lines(db, id) {
  const [rows] = await db.query('SELECT * FROM gf_document_items WHERE document_id = ? ORDER BY position,id', [id]);
  return rows;
}
export async function getDocumentDetail(db, societeId, id) {
  const row = await document(db, societeId, id);
  const societe = row.societe_snapshot ? JSON.parse(row.societe_snapshot) : await company(db, societeId);
  const [[contact]] = row.contact_snapshot ? [[JSON.parse(row.contact_snapshot)]] : await db.query('SELECT * FROM gf_contacts WHERE societe_id = ? AND id = ?', [societeId, row.contact_id]);
  let source_numero = null;
  if (row.source_document_id) source_numero = (await document(db, societeId, row.source_document_id)).numero;
  const { societe_snapshot: _s, contact_snapshot: _c, ...result } = row;
  return { ...result, societe, contact, items: await lines(db, row.id), source_numero };
}
async function checkContact(db, societeId, doc) {
  const [[row]] = await db.query('SELECT * FROM gf_contacts WHERE societe_id = ? AND id = ? FOR UPDATE', [societeId, doc.contact_id]);
  if (!row || row.type !== DOCUMENT_TYPES[doc.type].contact) fail('Choisissez un tiers du bon type dans cette société.');
  return row;
}
async function checkSource(db, societeId, doc, id = 0) {
  id = Number(id) || 0;
  if (!doc.source_document_id) return;
  if (Number(doc.source_document_id) === Number(id)) fail('Un document ne peut pas être sa propre origine.');
  const source = await document(db, societeId, doc.source_document_id, true);
  if (String(doc.date_document) < String(source.date_document)) fail('Le document doit être daté au plus tôt à la date de son origine.');
  const original = await lines(db, source.id);
  const [used] = await db.query(`SELECT i.source_item_id, SUM(i.quantite) quantite, SUM(i.total_ht) total_ht, SUM(i.total_ttc) total_ttc
    FROM gf_document_items i JOIN gf_documents d ON d.id=i.document_id
    WHERE d.source_document_id=? AND d.statut='valide' AND d.type IN ('avoir_achat','avoir_vente') AND d.id<>? GROUP BY i.source_item_id`, [source.id, id]);
  assertSource(doc, source, original, new Map(used.map(row => [Number(row.source_item_id), Number(row.quantite)])));
  if (DOCUMENT_TYPES[doc.type].source) {
    for (const item of original) {
      const selected = doc.items.filter(row => Number(row.source_item_id) === Number(item.id));
      const previous = used.find(row => Number(row.source_item_id) === Number(item.id));
      for (const field of ['total_ht', 'total_ttc']) if (selected.reduce((sum, row) => sum + Number(row[field]), 0) + Number(previous?.[field] || 0) > Number(item[field]) + 0.0001) fail('Le montant cumulé des avoirs dépasse la facture d’origine.');
    }
  } else {
    const [[other]] = await db.query("SELECT id FROM gf_documents WHERE source_document_id=? AND type='vente' AND statut<>'annule' AND id<>? LIMIT 1", [source.id, id]);
    if (other) fail('Ce document possède déjà une facture de vente.', 409);
  }
  return original;
}
async function hydrateItems(db, items) {
  const productIds = [...new Set(items.map(row => Number(row.product_id)))].sort((a, b) => a - b);
  const [products] = await db.query('SELECT * FROM products WHERE id IN (?) AND COALESCE(is_deleted,0)=0 ORDER BY id FOR UPDATE', [productIds]);
  const [variants] = await db.query('SELECT * FROM product_variants WHERE product_id IN (?) AND COALESCE(is_deleted,0)=0 ORDER BY id FOR UPDATE', [productIds]);
  const [units] = await db.query('SELECT id,product_id,unit_name,is_default,conversion_factor FROM product_units WHERE product_id IN (?)', [productIds]);
  return items.map(item => {
    const product = products.find(row => Number(row.id) === Number(item.product_id));
    if (!product) fail('Produit supprimé ou introuvable.');
    const available = variants.filter(row => Number(row.product_id) === Number(item.product_id));
    const variant = available.find(row => Number(row.id) === Number(item.variant_id));
    if ((item.variant_id && !variant) || (!item.variant_id && available.length)) fail('Choisissez une variante valide pour ce produit.');
    const unit = units.find(row => Number(row.id) === Number(item.unit_id) && Number(row.product_id) === Number(item.product_id));
    if (item.unit_id && !unit) fail('Unité incompatible avec le produit.');
    const stock_factor = unitCostFactor(unit);
    if (!Number.isFinite(stock_factor) || stock_factor <= 0 || stock_factor > 1e8 || item.quantite * stock_factor > 999999999999) fail('Conversion de quantité trop élevée.');
    return { ...item, unit_name: unit?.unit_name || '', stock_factor, stockable: Number(product.est_service) || Number(product.non_stockable) ? 0 : 1 };
  });
}
export async function saveDocument(db, societeId, id, data, userId) {
  return transaction(db, async conn => {
    // Company lock serializes validations, source conversion and credit limits within one company.
    await company(conn, societeId, true);
    if (id) {
      const previous = await document(conn, societeId, id, true);
      if (previous.statut !== 'brouillon') fail('Un document validé ou annulé ne peut plus être modifié.', 409);
      if (previous.type !== data.type) fail('Le type d’un document existant ne peut pas être modifié.');
    }
    await checkContact(conn, societeId, data);
    await checkSource(conn, societeId, data, id);
    const items = await hydrateItems(conn, data.items);
    const { items: _items, ...header } = data;
    if (id) {
      await conn.query('UPDATE gf_documents SET ?, updated_by=? WHERE id=? AND societe_id=?', [header, userId, id, societeId]);
      await conn.query('DELETE FROM gf_document_items WHERE document_id=?', [id]);
    } else {
      const [result] = await conn.query('INSERT INTO gf_documents SET ?', [{ ...header, societe_id: societeId, created_by: userId }]);
      id = result.insertId;
    }
    for (let position = 0; position < items.length; position++) await conn.query('INSERT INTO gf_document_items SET ?', [{ ...items[position], position, document_id: id }]);
    return { id: Number(id) };
  });
}

async function applyDocumentStock(conn, doc, items, action, userId) {
  const sign = DOCUMENT_TYPES[doc.type].stock;
  if (!sign) return;
  let moving = items.filter(item => Number(item.stockable)).map(item => ({ ...item, unit_id: null, quantite: Number((Number(item.quantite) * Number(item.stock_factor)).toFixed(12)) }));
  if (!moving.length) return;
  const ids = [...new Set(moving.map(row => Number(row.product_id)))].sort((a, b) => a - b);
  // Lock before reading count baselines, so a concurrent count cannot land between the read and the reversal.
  await conn.query('SELECT id FROM products WHERE id IN (?) ORDER BY id FOR UPDATE', [ids]);
  if (action === 'annuler' && moving.length) {
    // A physical inventory supersedes the original movement; cancelling it must not undo the count.
    const [absorbed] = await conn.query(`SELECT DISTINCT b.product_id,b.variant_id,b.snapshot_id FROM inventory_count_stock_baselines b
      JOIN inventory_count_stock_runs r ON r.id=b.run_id WHERE b.product_id IN (?) AND r.applied_at>=DATE_FORMAT(?,'%Y-%m-%d %H:%i:%s')`, [moving.map(row => row.product_id), doc.validated_at]);
    // Count timestamps have second precision, document validation has microseconds.
    // The newer baseline lot distinguishes a count after this movement from a sale just after a count in the same second.
    moving = moving.filter(item => !absorbed.some(row => Number(row.product_id) === Number(item.product_id)
      && Number(row.variant_id || 0) === Number(item.variant_id || 0) && Number(row.snapshot_id) > Number(item.product_snapshot_id || 0)));
  }
  if (!moving.length) return;
  if (action === 'valider') {
    moving = await attachLatestStockLots(conn, moving);
    // Seed a legacy article's initial lot without discarding its catalogue quantity.
    const seeded = new Map();
    for (const item of moving) {
      const key = `${item.product_id}:${item.variant_id || 0}`;
      if (!item.product_snapshot_id) {
        if (!seeded.has(key)) {
          const [[p]] = await conn.query('SELECT * FROM products WHERE id=?', [item.product_id]);
          const [[v]] = item.variant_id ? await conn.query('SELECT * FROM product_variants WHERE id=? FOR UPDATE', [item.variant_id]) : [[]];
          const [result] = await conn.query('INSERT INTO product_snapshot SET ?', [{ product_id: item.product_id, variant_id: item.variant_id,
            prix_achat: v?.prix_achat ?? p.prix_achat, prix_vente: v?.prix_vente ?? p.prix_vente, prix_vente_2: v?.prix_vente_2 ?? p.prix_vente_2,
            cout_revient: v?.cout_revient ?? p.cout_revient, prix_gros: v?.prix_gros ?? p.prix_gros,
            quantite: Number(v ? v.stock_quantity : p.quantite) || 0, bon_commande_id: null, en_validation: 1 }]);
          seeded.set(key, result.insertId);
        }
        item.product_snapshot_id = seeded.get(key);
      }
      await conn.query('UPDATE gf_document_items SET product_snapshot_id=? WHERE id=?', [item.product_snapshot_id, item.id]);
    }
  } else moving = await toCurrentStockItems(conn, moving);
  const delta = action === 'valider' ? sign : -sign;
  await applyStockDeltas(conn, buildStockDeltaMaps(moving, delta), userId);
  await reconcileBonStockSnapshots(conn, [], moving, { multiplier: delta });
  for (const item of moving) await conn.query('INSERT INTO gf_stock_events SET ?', [{ document_id: doc.id, item_id: item.id, action,
    product_id: item.product_id, variant_id: item.variant_id, product_snapshot_id: item.product_snapshot_id, delta: Number((item.quantite * delta).toFixed(12)), created_by: userId }]);
}
export async function transitionDocument(db, societeId, id, action, userId) {
  return transaction(db, async conn => {
    const societe = await company(conn, societeId, true);
    const doc = await document(conn, societeId, id, true);
    if (action === 'valider' && doc.statut === 'valide') return { id: doc.id, numero: doc.numero };
    if (action === 'annuler' && doc.statut === 'annule') return { id: doc.id };
    if (action === 'valider' && doc.statut !== 'brouillon') fail('Seul un brouillon peut être validé.', 409);
    if (action === 'annuler' && doc.statut !== 'valide') fail('Seul un document validé peut être annulé.', 409);
    let items = await lines(conn, id);
    if (action === 'valider') {
      if (!items.length) fail('Document sans lignes.');
      const contact = await checkContact(conn, societeId, doc);
      const sourceItems = await checkSource(conn, societeId, { ...doc, items }, id);
      if (['achat', 'vente', 'avoir_achat', 'avoir_vente'].includes(doc.type) && !doc.mode_paiement) fail('Renseignez le mode de paiement avant validation.');
      const [[later]] = await conn.query("SELECT id FROM gf_documents WHERE societe_id=? AND type=? AND numero IS NOT NULL AND date_document>? LIMIT 1", [societeId, doc.type, doc.date_document]);
      if (later) fail('Une date plus récente a déjà été numérotée dans cette série.');
      const hydrated = await hydrateItems(conn, items);
      if (DOCUMENT_TYPES[doc.type].source) for (const item of hydrated) {
        const original = sourceItems.find(row => Number(row.id) === Number(item.source_item_id));
        item.stock_factor = Number(original.stock_factor); item.stockable = Number(original.stockable); item.unit_name = original.unit_name;
      }
      // Freeze unit conversion, stockability and printed unit at the time stock is moved.
      items = hydrated;
      for (const item of items) await conn.query('UPDATE gf_document_items SET stock_factor=?,stockable=?,unit_name=? WHERE id=?', [item.stock_factor, item.stockable, item.unit_name, item.id]);
      const year = String(doc.date_document).slice(0, 4);
      await conn.query('INSERT IGNORE INTO gf_sequences (societe_id,type,annee,dernier) VALUES (?,?,?,0)', [societeId, doc.type, year]);
      const [[sequence]] = await conn.query('SELECT dernier FROM gf_sequences WHERE societe_id=? AND type=? AND annee=? FOR UPDATE', [societeId, doc.type, year]);
      const next = Number(sequence.dernier) + 1;
      const numero = `${DOCUMENT_TYPES[doc.type].prefix}-${year}-${String(next).padStart(6, '0')}`;
      await conn.query('UPDATE gf_sequences SET dernier=? WHERE societe_id=? AND type=? AND annee=?', [next, societeId, doc.type, year]);
      await applyDocumentStock(conn, doc, items, action, userId);
      await conn.query("UPDATE gf_documents SET statut='valide',numero=?,societe_snapshot=?,contact_snapshot=?,validated_by=?,validated_at=NOW(6) WHERE id=?", [numero, JSON.stringify(societe), JSON.stringify(contact), userId, id]);
      return { id: doc.id, numero };
    }
    const [[dependent]] = await conn.query("SELECT id FROM gf_documents WHERE source_document_id=? AND statut<>'annule' LIMIT 1", [id]);
    if (dependent) fail('Annulez ou supprimez d’abord les documents rattachés à celui-ci.', 409);
    await applyDocumentStock(conn, doc, items, action, userId);
    await conn.query("UPDATE gf_documents SET statut='annule',cancelled_by=?,cancelled_at=NOW(6) WHERE id=?", [userId, id]);
    return { id: doc.id };
  });
}
