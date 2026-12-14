import pool from '../db/pool.js';
import { commercialBasePrice, calculateCommercialProfit, roundCommercialMoney } from '../../shared/commercialProfit.js';
import { unitCostFactor } from '../../shared/unitCostFactor.js';

export const COMMERCIAL_PROFIT_DOCUMENTS = Object.freeze({
  Sortie: { header: 'bons_sortie', items: 'sortie_items', fk: 'bon_sortie_id', prefix: 'BCL', direction: 1 },
  Comptant: { header: 'bons_comptant', items: 'comptant_items', fk: 'bon_comptant_id', prefix: 'COM', direction: 1 },
  Avoir: { header: 'avoirs_client', items: 'avoir_client_items', fk: 'avoir_client_id', prefix: 'AVC', direction: -1 },
  AvoirComptant: { header: 'avoirs_comptant', items: 'avoir_comptant_items', fk: 'avoir_comptant_id', prefix: 'AVCC', direction: -1 },
});
const ready = new WeakMap();
export function ensureCommercialProfitSchema(db = pool) {
  if (!ready.has(db)) ready.set(db, (async () => {
    const fields = Object.values(COMMERCIAL_PROFIT_DOCUMENTS).flatMap(doc => [
      [doc.items, 'commercial_base_price', 'DECIMAL(24,12) NULL'],
      [doc.items, 'commercial_unit_factor', 'DECIMAL(24,12) NULL'],
      ...(doc.header === 'bons_sortie' ? [] : [[doc.header, 'commercial_profit_owner_id', 'INT NULL']]),
      ...(doc.direction === -1 ? [[doc.header, 'bon_origine_id', 'INT NULL'], [doc.header, 'bon_origine_type', 'VARCHAR(20) NULL']] : []),
    ]);
    for (const [table, column, definition] of fields) {
      const [found] = await db.query(`SHOW COLUMNS FROM ${table} LIKE ?`, [column]);
      if (found.length) continue;
      try { await db.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`); }
      catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
    }
  })().catch(error => { ready.delete(db); throw error; }));
  return ready.get(db);
}

const config = type => {
  const doc = COMMERCIAL_PROFIT_DOCUMENTS[type];
  if (!doc) throw new Error('Type de profit commercial invalide');
  return doc;
};
const entityKey = row => `${Number(row.product_id)}:${Number(row.variant_id || 0)}`;
const unitKey = row => `${entityKey(row)}:${Number(row.unit_id || 0)}`;

export async function loadCommercialProfitPrices(connection, type, bonId) {
  const doc = config(type);
  const [rows] = await connection.query(`SELECT product_id, variant_id, unit_id, commercial_base_price, commercial_unit_factor FROM ${doc.items} WHERE ${doc.fk}=? ORDER BY id`, [bonId]);
  return rows;
}

export async function commercialProfitOwner(connection, type, bonId) {
  const doc = config(type);
  const [[row]] = await connection.query(`SELECT ${type === 'Sortie' ? 'CASE WHEN b.is_commercial=1 THEN b.commercial_id END' : "COALESCE(b.commercial_profit_owner_id, CASE WHEN e.role='Commercial' THEN b.created_by END)"} AS commercial_id
    FROM ${doc.header} b LEFT JOIN employees e ON e.id=b.created_by WHERE b.id=?`, [bonId]);
  return Number(row?.commercial_id) || null;
}

// Called inside the existing bon transaction. Existing prices survive quantity,
// price, unit and FIFO-allocation edits; request bodies cannot supply this floor.
export async function saveCommercialProfitPrices(connection, type, bonId, previous = [], ownerOverride = null) {
  const doc = config(type);
  const owner = ownerOverride || await commercialProfitOwner(connection, type, bonId);
  if (!owner) return;
  if (type !== 'Sortie') await connection.query(`UPDATE ${doc.header} SET commercial_profit_owner_id=? WHERE id=?`, [owner, bonId]);
  const baseByEntity = new Map(previous.map(row => [entityKey(row), row.commercial_base_price]));
  const factorByUnit = new Map(previous.map(row => [unitKey(row), row.commercial_unit_factor]));
  const [rows] = await connection.query(`SELECT i.id, i.product_id, i.variant_id, i.unit_id,
    COALESCE(v.prix_achat,p.prix_achat) purchase_price, u.product_id unit_product_id, u.is_default, u.conversion_factor
    FROM ${doc.items} i LEFT JOIN products p ON p.id=i.product_id
    LEFT JOIN product_variants v ON v.id=i.variant_id AND v.product_id=i.product_id
    LEFT JOIN product_units u ON u.id=i.unit_id AND u.product_id=i.product_id WHERE i.${doc.fk}=? ORDER BY i.id`, [bonId]);
  for (const row of rows) {
    // Legacy prices cannot be reconstructed reliably: leave them explicitly
    // unfrozen, rather than relabel today's catalogue price as historical.
    const base = baseByEntity.has(entityKey(row)) ? baseByEntity.get(entityKey(row)) : commercialBasePrice(row.purchase_price);
    const factor = factorByUnit.get(unitKey(row)) ?? (Number(row.unit_product_id) === Number(row.product_id) ? unitCostFactor(row) : 1);
    await connection.query(`UPDATE ${doc.items} SET commercial_base_price=?, commercial_unit_factor=? WHERE id=?`, [base ?? null, factor, row.id]);
  }
}

export async function getCommercialProfitReport(db, { commercialId = null, from = null, to = null, page = 1, limit = 100, alertsOnly = false, allLines = false, statsOnly = false } = {}) {
  const lines = [];
  for (const [type, doc] of Object.entries(COMMERCIAL_PROFIT_DOCUMENTS)) {
    const defaultOwner = "COALESCE(b.commercial_profit_owner_id, CASE WHEN creator.role='Commercial' THEN b.created_by END)";
    const owner = type === 'Sortie' ? 'CASE WHEN b.is_commercial=1 THEN b.commercial_id END'
      : doc.direction === -1 ? `CASE WHEN b.bon_origine_type='sortie' AND b.bon_origine_id IS NOT NULL THEN CASE WHEN origin_sortie.is_commercial=1 THEN origin_sortie.commercial_id END
        WHEN b.bon_origine_type='comptant' AND b.bon_origine_id IS NOT NULL THEN COALESCE(origin_cash.commercial_profit_owner_id,CASE WHEN origin_creator.role='Commercial' THEN origin_cash.created_by END)
        ELSE ${defaultOwner} END` : defaultOwner;
    const originJoins = doc.direction === -1 ? `LEFT JOIN bons_sortie origin_sortie ON b.bon_origine_type='sortie' AND origin_sortie.id=b.bon_origine_id
      LEFT JOIN bons_comptant origin_cash ON b.bon_origine_type='comptant' AND origin_cash.id=b.bon_origine_id LEFT JOIN employees origin_creator ON origin_creator.id=origin_cash.created_by` : '';
    const clauses = [`${owner} IS NOT NULL`, "LOWER(COALESCE(b.statut,'')) NOT LIKE 'annul%'", "LOWER(COALESCE(b.statut,'')) NOT IN ('supprimé','supprime','refusé','refuse','brouillon')"];
    if (statsOnly) clauses.push("COALESCE(b.isNotCalculated,0) <> 1", "COALESCE(p.est_service,0) <> 1", "COALESCE(p.rappel_non_calcule,0) <> 1", "LOWER(TRIM(COALESCE(b.statut,''))) IN ('validé','valide','en attente','pending','livré','paye','payé','facturé','appliqué')");
    const params = [];
    if (commercialId) { clauses.push(`${owner}=?`); params.push(commercialId); }
    if (from) { clauses.push('b.date_creation>=?'); params.push(from + ' 00:00:00'); }
    if (to) { clauses.push('b.date_creation<DATE_ADD(?,INTERVAL 1 DAY)'); params.push(to); }
    if (doc.direction === -1) {
      // A generated credit note cancels its original commission once. If the
      // original is cancelled/deleted, neither side contributes a commission.
      clauses.push(`(b.bon_origine_id IS NULL OR (b.bon_origine_type='sortie' AND EXISTS (SELECT 1 FROM bons_sortie origin WHERE origin.id=b.bon_origine_id AND LOWER(COALESCE(origin.statut,'')) NOT LIKE 'annul%')) OR (b.bon_origine_type='comptant' AND EXISTS (SELECT 1 FROM bons_comptant origin WHERE origin.id=b.bon_origine_id AND LOWER(COALESCE(origin.statut,'')) NOT LIKE 'annul%')))`);
    }
    const [rows] = await db.query(`SELECT i.id, i.product_id, i.variant_id, i.unit_id, i.quantite quantity, i.prix_unitaire, i.total net_total, i.remise_pourcentage, i.remise_montant,
      i.commercial_base_price, i.commercial_unit_factor, b.id bon_id, b.date_creation, DATE_FORMAT(b.date_creation,'%Y-%m-%d') stats_day, b.statut,
      ${owner} commercial_id, commercial.nom_complet commercial_name,
      p.designation, v.variant_name, COALESCE(u.unit_name,p.base_unit) unit_name,
      COALESCE(v.prix_achat,p.prix_achat) purchase_price, u.product_id unit_product_id, u.conversion_factor, u.is_default
      FROM ${doc.items} i JOIN ${doc.header} b ON b.id=i.${doc.fk}
      LEFT JOIN employees creator ON creator.id=b.created_by ${originJoins} LEFT JOIN employees commercial ON commercial.id=(${owner})
      LEFT JOIN products p ON p.id=i.product_id LEFT JOIN product_variants v ON v.id=i.variant_id AND v.product_id=i.product_id
      LEFT JOIN product_units u ON u.id=i.unit_id AND u.product_id=i.product_id WHERE ${clauses.join(' AND ')}`, params);
    // FIFO may store one product across multiple stock lots. Calculate and
    // round its commercial share once per sale price/reference, not per lot.
    const economicLines = new Map();
    for (const row of rows) {
      const key = JSON.stringify([row.bon_id, row.product_id, row.variant_id || 0, row.unit_id || 0,
        row.commercial_base_price, row.commercial_unit_factor, Number(row.prix_unitaire), Number(row.remise_pourcentage || 0), Number(row.remise_montant || 0)]);
      const previous = economicLines.get(key);
      if (!previous) economicLines.set(key, { ...row, quantity: Number(row.quantity), net_total: Number(row.net_total), source_line_count: 1, source_rows: [{ id: row.id, quantity: Number(row.quantity), net_total: Number(row.net_total) }] });
      else {
        previous.quantity = Number((previous.quantity + Number(row.quantity)).toFixed(12));
        previous.net_total = Number((previous.net_total + Number(row.net_total)).toFixed(12));
        previous.source_line_count++;
        previous.source_rows.push({ id: row.id, quantity: Number(row.quantity), net_total: Number(row.net_total) });
      }
    }
    for (const row of economicLines.values()) {
      if (Math.abs(row.quantity) < 1e-12 && Math.abs(row.net_total) < 1e-8) continue;
      const frozen = row.commercial_base_price != null;
      const base = frozen ? Number(row.commercial_base_price) : commercialBasePrice(row.purchase_price);
      const factor = row.commercial_unit_factor == null ? (Number(row.unit_product_id) === Number(row.product_id) ? unitCostFactor(row) : 1) : Number(row.commercial_unit_factor);
      const { profit: commission, ...priceDetails } = calculateCommercialProfit({ quantity: row.quantity, netTotal: row.net_total, basePrice: base, unitFactor: factor, direction: doc.direction });
      // Return only sale prices, the commercial floor and the employee's share;
      // no purchase-price or internal-margin fields leave this utility.
      lines.push({ id: `${type}:${row.id}`, item_id: row.id, source_line_count: row.source_line_count, type, bon_id: row.bon_id, numero: `${doc.prefix}${String(row.bon_id).padStart(2, '0')}`,
        product_id: row.product_id, variant_id: row.variant_id, designation: row.designation, variant_name: row.variant_name,
        unit_name: row.unit_name, quantity: Number(row.quantity), net_total: Number(row.net_total), date_creation: row.date_creation, statut: row.statut,
        commercial_id: Number(row.commercial_id), commercial_name: row.commercial_name, base_price: base, frozen_reference: frozen,
        direction: doc.direction, movement: roundCommercialMoney(Number(row.net_total) * doc.direction), commission, ...priceDetails, ...(allLines ? { sources: row.source_rows, stats_day: row.stats_day } : {}) });
    }
  }
  lines.sort((a, b) => new Date(b.date_creation) - new Date(a.date_creation) || b.bon_id - a.bon_id || b.item_id - a.item_id);
  const alerts = lines.filter(line => line.below_minimum);
  const byCommercial = new Map();
  for (const line of lines) {
    const row = byCommercial.get(line.commercial_id) || { id: line.commercial_id, name: line.commercial_name, commission: 0, alerts: 0 };
    row.commission += line.commission ?? 0; row.alerts += Number(line.below_minimum); byCommercial.set(row.id, row);
  }
  const selected = alertsOnly ? alerts : lines;
  return {
    rate: 0.2, calculated_at: new Date().toISOString(), summary: { movement: roundCommercialMoney(lines.reduce((sum, line) => sum + line.movement, 0)), commission: roundCommercialMoney(lines.reduce((sum, line) => sum + (line.commission ?? 0), 0)), lines: lines.length,
      negative_count: alerts.length, missing_base_count: lines.filter(line => line.commission == null).length, legacy_count: lines.filter(line => !line.frozen_reference && line.commission != null).length },
    commercials: [...byCommercial.values()].map(row => ({ ...row, commission: roundCommercialMoney(row.commission) })),
    lines: allLines ? selected : selected.slice((page - 1) * limit, page * limit), total: selected.length, page, limit,
  };
}
