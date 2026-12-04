import { unitCostFactor } from '../../shared/unitCostFactor.js';

const parseNumeric = (value, fallback = 0) => {
  if (value == null || value === '') return fallback;
  const normalized = typeof value === 'string' ? value.replace(',', '.') : value;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : fallback;
};

const toPositiveIds = (items, field) => Array.from(new Set(
  items
    .map((item) => Number(item?.[field]))
    .filter((id) => Number.isFinite(id) && id > 0)
));

const indexRowsById = (rows = []) => new Map(
  rows.map((row) => [Number(row.id), row])
);

// A product line in a charge is valued at cost so it never creates a sale profit.
// Free-form charge lines keep their manually entered amount.
export const priceChargeProductItemsAtCost = async (connection, items = []) => {
  const productItems = items.filter((item) => item.product_id);
  if (productItems.length === 0) return items;

  const productIds = toPositiveIds(productItems, 'product_id');
  const variantIds = toPositiveIds(productItems, 'variant_id');
  const snapshotIds = toPositiveIds(productItems, 'product_snapshot_id');
  const unitIds = toPositiveIds(productItems, 'unit_id');

  const [productRows] = productIds.length
    ? await connection.query('SELECT id, prix_achat, cout_revient, est_service FROM products WHERE id IN (?)', [productIds])
    : [[]];
  const [variantRows] = variantIds.length
    ? await connection.query('SELECT id, prix_achat, cout_revient FROM product_variants WHERE id IN (?)', [variantIds])
    : [[]];
  const [snapshotRows] = snapshotIds.length
    ? await connection.query('SELECT id, prix_achat, cout_revient FROM product_snapshot WHERE id IN (?)', [snapshotIds])
    : [[]];
  const [unitRows] = unitIds.length
    ? await connection.query(
        'SELECT id, conversion_factor, is_default, facteur_isNormal FROM product_units WHERE id IN (?)',
        [unitIds]
      )
    : [[]];

  const productsById = indexRowsById(productRows);
  const variantsById = indexRowsById(variantRows);
  const snapshotsById = indexRowsById(snapshotRows);
  const unitsById = indexRowsById(unitRows);

  return items.map((item) => {
    if (!item.product_id) return item;

    const product = productsById.get(Number(item.product_id));
    const variant = variantsById.get(Number(item.variant_id));
    const snapshot = snapshotsById.get(Number(item.product_snapshot_id));
    const unit = unitsById.get(Number(item.unit_id));
    const isService = Number(product?.est_service || 0) === 1;

    const baseCost = isService ? 0 : parseNumeric(snapshot?.cout_revient, 0)
      || parseNumeric(snapshot?.prix_achat, 0)
      || parseNumeric(variant?.cout_revient, 0)
      || parseNumeric(variant?.prix_achat, 0)
      || parseNumeric(product?.cout_revient, 0)
      || parseNumeric(product?.prix_achat, 0)
      || parseNumeric(item.cout_revient, 0)
      || parseNumeric(item.prix_achat, 0);
    const conversionFactor = unitCostFactor(unit);
    const cost = Number((baseCost * conversionFactor).toFixed(4));

    return {
      ...item,
      est_service: isService ? 1 : 0,
      prix_achat: isService ? 0 : item.prix_achat,
      cout_revient: cost,
      prix_unitaire: cost,
      total: Number((parseNumeric(item.quantite, 0) * cost).toFixed(4)),
    };
  });
};
