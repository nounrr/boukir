import { unitCostFactor } from '../../shared/unitCostFactor.js';
import { belowCost, pricesBelowCost } from './priceFloor.js';
const SALE_TYPES = new Set(['Sortie', 'Comptant', 'Devis']);

export function meetsEmployeeSalePrice(price, cost) {
  const salePrice = Number(price);
  const costPrice = Number(cost);
  const minimum = Math.ceil((costPrice * 1.03 - 1e-9) * 100) / 100;
  return Number.isFinite(salePrice) && Number.isFinite(costPrice)
    && salePrice > 0 && costPrice >= 0
    && salePrice + 1e-9 >= minimum;
}

const lineKey = (item) => [item?.product_id, item?.variant_id, item?.unit_id].map((id) => Number(id) || 0).join(':');

// Nobody except the PDG sells below the cost price, nor a product whose stored PV or
// wholesale price is below it. Employees and commercials also keep a 3% margin, unless
// allowLowPrice lifts that margin (never the cost itself).
// existingItems (modification of a bon): lines already sold at that price or lower are not rechecked.
// Resolve costs and conversion factors from the database, never from the request.
export async function validateSalePrices(connection, rawItems, { role, type, allowLowPrice = false, existingItems = [] }) {
  if (role === 'PDG' || !SALE_TYPES.has(type)) return null;
  const isEmployee = ['Employé', 'Commercial'].includes(role);
  const needsMargin = isEmployee && !allowLowPrice;
  const acceptedPrices = new Map();
  for (const item of existingItems) {
    const price = Number(item.prix_unitaire);
    acceptedPrices.set(lineKey(item), Math.min(price, acceptedPrices.get(lineKey(item)) ?? price));
  }
  const alreadyAccepted = (item) => acceptedPrices.has(lineKey(item))
    && !belowCost(item?.prix_unitaire, acceptedPrices.get(lineKey(item)));
  const items = Array.isArray(rawItems) ? rawItems : [];
  if (!items.length) return null;
  const productIds = [...new Set(items.map((item) => Number(item?.product_id))
    .filter((id) => Number.isInteger(id) && id > 0))];
  if (!productIds.length) return !isEmployee ? null : { code: 'EMPLOYEE_MINIMUM_SALE_PRICE', message: 'Produit invalide. Contactez un responsable.' };
  const [products] = await connection.query(
    'SELECT id, designation, est_service, cout_revient, prix_achat, prix_vente, prix_vente_2, prix_gros FROM products WHERE id IN (?)', [productIds]
  );
  const [variants] = await connection.query(
    'SELECT id, product_id, variant_name, cout_revient, prix_achat, prix_vente, prix_vente_2, prix_gros FROM product_variants WHERE product_id IN (?)', [productIds]
  );
  const [units] = await connection.query(
    'SELECT id, product_id, conversion_factor, is_default, facteur_isNormal FROM product_units WHERE product_id IN (?)', [productIds]
  );
  const [averages] = await connection.query(
    `SELECT ps.product_id, ps.variant_id,
       SUM(ci.cout_revient * ci.quantite) / NULLIF(SUM(ci.quantite), 0) AS cout_revient
     FROM product_snapshot ps
     JOIN inventory_cost_quantities ci ON ci.product_snapshot_id = ps.id
     WHERE ps.product_id IN (?) AND ci.quantite IS NOT NULL AND ci.quantite <> 0
       AND ps.cout_revient IS NOT NULL
     GROUP BY ps.product_id, ps.variant_id`, [productIds]
  );
  const snapshotIds = items.map((item) => Number(item?.product_snapshot_id)).filter((id) => id > 0);
  const [snapshots] = snapshotIds.length
    ? await connection.query('SELECT id, product_id, variant_id, cout_revient, prix_achat FROM product_snapshot WHERE id IN (?)', [snapshotIds])
    : [[]];
  const key = (productId, variantId) => `${Number(productId)}:${Number(variantId) || 0}`;
  const productMap = new Map(products.map((row) => [Number(row.id), row]));
  const variantMap = new Map(variants.map((row) => [Number(row.id), row]));
  const unitMap = new Map(units.map((row) => [Number(row.id), row]));
  const snapshotMap = new Map(snapshots.map((row) => [Number(row.id), row]));
  const averageMap = new Map(averages.filter((row) => Number(row.cout_revient) > 0)
    .map((row) => [key(row.product_id, row.variant_id), Number(row.cout_revient)]));
  const invalidRows = [];
  // Only a price that is too low can be authorized, never an unreadable line.
  let authorizable = true;
  const belowCostRows = [];
  const catalogErrors = [];
  for (const [index, item] of items.entries()) {
    if (alreadyAccepted(item)) continue;
    const productId = Number(item?.product_id);
    if (!isEmployee && !productMap.has(productId)) continue; // Reported by the line validation.
    const product = productMap.get(productId);
    const variant = variantMap.get(Number(item?.variant_id));
    const unit = unitMap.get(Number(item?.unit_id));
    const snapshot = snapshotMap.get(Number(item?.product_snapshot_id));
    if (!product
      || (item?.variant_id && (!variant || Number(variant.product_id) !== productId))
      || (item?.unit_id && (!unit || Number(unit.product_id) !== productId))
      || (needsMargin && item?.product_snapshot_id && (!snapshot || key(snapshot.product_id, snapshot.variant_id) !== key(productId, item.variant_id)))) {
      authorizable = false;
      invalidRows.push(index + 1);
      continue;
    }
    // An unreadable factor blocks the line rather than letting it pass at the base cost.
    const factor = unit && Number(unit.is_default) !== 1 && !(Number(unit.conversion_factor) > 0) ? NaN : unitCostFactor(unit);
    const fallbackCost = Number(variant?.cout_revient) || Number(variant?.prix_achat)
      || Number(product.cout_revient) || Number(product.prix_achat)
      || Number(snapshot?.cout_revient) || Number(snapshot?.prix_achat) || 0;
    const baseCost = Number(product.est_service) === 1 ? 0
      : (averageMap.get(key(productId, item.variant_id)) ?? fallbackCost);
    const price = Number(item.prix_unitaire);
    if (!Number.isFinite(factor) || factor <= 0 || !Number.isFinite(price) || price < 0 || (isEmployee && price === 0)) authorizable = false;
    if (!Number.isFinite(factor) || factor <= 0
      || (isEmployee && !meetsEmployeeSalePrice(item.prix_unitaire, needsMargin ? baseCost * factor : 0))) {
      invalidRows.push(index + 1);
      continue;
    }
    if (!Number.isFinite(Number(item.prix_unitaire)) || belowCost(item.prix_unitaire, baseCost * factor)) {
      belowCostRows.push(index + 1);
      continue;
    }
    const stored = (field) => Number(variant?.[field]) || Number(product[field]) || 0;
    const low = pricesBelowCost({
      prix_vente: stored('prix_vente'), prix_vente_2: stored('prix_vente_2'), prix_gros: stored('prix_gros'),
    }, baseCost);
    if (low.length) {
      const name = [product.designation, variant?.variant_name].filter(Boolean).join(' – ') || `produit ${productId}`;
      catalogErrors.push({ line: index + 1, text: `ligne ${index + 1} « ${name} » (${low.map(({ label }) => label).join(', ')})` });
    }
  }
  if (!invalidRows.length && belowCostRows.length) {
    return {
      code: 'SALE_PRICE_BELOW_COST',
      message: `Prix de vente inférieur au coût de revient (lignes ${belowCostRows.join(', ')}).`,
      line_numbers: belowCostRows,
      authorizable,
    };
  }
  if (!invalidRows.length && catalogErrors.length) {
    return {
      code: 'CATALOG_PRICE_BELOW_COST',
      message: `La fiche produit a un prix inférieur au coût de revient : ${catalogErrors.map(({ text }) => text).join(' ; ')}. Corrigez la fiche produit.`,
      line_numbers: catalogErrors.map(({ line }) => line),
      authorizable,
    };
  }
  return invalidRows.length ? {
    code: 'EMPLOYEE_MINIMUM_SALE_PRICE',
    message: `Prix de vente inférieur au minimum autorisé (lignes ${invalidRows.join(', ')}). Contactez un responsable.`,
    line_numbers: invalidRows,
    authorizable,
  } : null;
}
