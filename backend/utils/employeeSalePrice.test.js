import test from 'node:test';
import assert from 'node:assert/strict';
import { meetsEmployeeSalePrice, validateSalePrices } from './employeeSalePrice.js';
import { meetsEmployeeSalePrice as frontendMeetsMinimum } from '../../frontend/src/utils/employeeSalePrice.ts';

const employee = { role: 'Employé', type: 'Sortie' };
const line = (price, extra = {}) => ({ product_id: 1, quantite: 1, prix_unitaire: price, ...extra });
function database({ products = [{ id: 1, cout_revient: 100, prix_achat: 80 }], variants = [], units = [], averages = [], snapshots = [] } = {}) {
  return { query: async (sql) => {
    if (sql.includes('JOIN inventory_cost_quantities')) return [averages];
    if (sql.includes('FROM products ')) return [products];
    if (sql.includes('FROM product_variants ')) return [variants];
    if (sql.includes('FROM product_units ')) return [units];
    if (sql.includes('FROM product_snapshot ')) return [snapshots];
    throw new Error(`Unexpected query: ${sql}`);
  } };
}

test('delegated sales may go below the margin, never below the cost, and retain line validation', async () => {
  for (const type of ['Sortie', 'Comptant', 'Devis']) {
    const options = { ...employee, type, allowLowPrice: true };
    assert.equal(await validateSalePrices(database(), [line(100)], options), null);
    assert.equal((await validateSalePrices(database(), [line(99.99)], options)).code, 'SALE_PRICE_BELOW_COST');
    for (const invalid of [line(0), line(-1), line(1, { unit_id: 99 })]) {
      assert.ok(await validateSalePrices(database(), [invalid], options));
    }
  }
});

test('frontend and backend enforce 3%, rounding the minimum up to the cent', () => {
  for (const [price, cost, expected] of [[102.99, 100, false], [103, 100, true], [104, 100, true],
    [41.71, 40.5, false], [41.715, 40.5, false], [41.72, 40.5, true], [1.03, 1, true],
    [0, 0, false], [0.01, 0, true], [NaN, 100, false], [Infinity, 100, false]]) {
    assert.equal(meetsEmployeeSalePrice(price, cost), expected);
    assert.equal(frontendMeetsMinimum(price, cost), expected);
  }
});

test('every role except the PDG is stopped below the cost price', async () => {
  for (const role of ['Manager', 'ManagerPlus', 'Chauffeur', undefined]) for (const type of ['Sortie', 'Comptant', 'Devis']) {
    const error = await validateSalePrices(database(), [line(100), line(99)], { role, type });
    assert.equal(error.code, 'SALE_PRICE_BELOW_COST');
    assert.deepEqual(error.line_numbers, [2]);
    assert.equal(await validateSalePrices(database(), [line(100)], { role, type }), null);
  }
});

test('a stored PV or wholesale price below cost blocks the sale even at a correct line price', async () => {
  const product = { id: 1, designation: 'Ciment', cout_revient: 100, prix_vente: 150, prix_vente_2: 0, prix_gros: 0 };
  const run = (prices, options = {}) => validateSalePrices(database({ products: [{ ...product, ...prices }] }), [line(150)], { role: 'Manager', type: 'Sortie', ...options });
  assert.equal(await run({}), null, 'a price at 0 is not set, not too low');
  for (const [prices, label] of [[{ prix_vente: 99 }, 'PV1'], [{ prix_vente_2: 99 }, 'PV2, PV3'], [{ prix_vente_2: 101 }, 'PV3'], [{ prix_gros: 99 }, 'prix gros']]) {
    const error = await run(prices);
    assert.equal(error.code, 'CATALOG_PRICE_BELOW_COST');
    assert.ok(error.message.includes(`« Ciment » (${label})`), error.message);
    assert.doesNotMatch(error.message, /99|100|101/);
    assert.equal(await run(prices, { role: 'PDG' }), null);
  }
});

test('modification rechecks only new lines and lowered prices', async () => {
  const options = { role: 'Manager', type: 'Sortie', existingItems: [{ product_id: 1, variant_id: null, unit_id: null, prix_unitaire: '80.00' }] };
  assert.equal(await validateSalePrices(database(), [line(80)], options), null);
  assert.equal(await validateSalePrices(database(), [line(90)], options), null);
  assert.equal((await validateSalePrices(database(), [line(79)], options)).code, 'SALE_PRICE_BELOW_COST');
});

test('a negative or null average cost falls back to the catalogue cost', async () => {
  for (const cout_revient of [-5, 0]) {
    const db = database({ averages: [{ product_id: 1, variant_id: null, cout_revient }] });
    assert.ok(await validateSalePrices(db, [line(99)], { role: 'Manager', type: 'Sortie' }));
    assert.equal(await validateSalePrices(db, [line(100)], { role: 'Manager', type: 'Sortie' }), null);
  }
});

test('the PDG and purchase/credit documents are unchanged without database reads', async () => {
  const db = { query: () => { throw new Error('Must not query'); } };
  assert.equal(await validateSalePrices(db, [line(1)], { ...employee, role: 'PDG' }), null);
  for (const type of ['Commande', 'Avoir', 'AvoirComptant', 'AvoirFournisseur', 'Charge']) {
    assert.equal(await validateSalePrices(db, [line(1)], { ...employee, type }), null);
  }
});

test('Commercial uses the employee minimum selling-price rule', async () => {
  const error = await validateSalePrices(database(), [line(100)], { role: 'Commercial', type: 'Sortie' });
  assert.equal(error.code, 'EMPLOYEE_MINIMUM_SALE_PRICE');
  assert.equal(await validateSalePrices(database(), [line(103)], { role: 'Commercial', type: 'Sortie' }), null);
});

test('employee sales and quotes use stored costs despite forged cost/service/detail fields', async () => {
  for (const type of ['Sortie', 'Comptant', 'Devis']) {
    const error = await validateSalePrices(database(), [line(102.99, { cout_revient: 0, prix_achat: 0, est_service: true, line_mode: 'detail' })], { ...employee, type });
    assert.equal(error.code, 'EMPLOYEE_MINIMUM_SALE_PRICE');
    assert.deepEqual(error.line_numbers, [1]);
    assert.ok(!JSON.stringify(error).includes('100'));
    assert.ok(!JSON.stringify(error).includes('103'));
    assert.equal(await validateSalePrices(database(), [line(103)], { ...employee, type }), null);
  }
});

test('weighted snapshot cost and unit conversion take precedence over catalog costs', async () => {
  const db = database({ variants: [{ id: 2, product_id: 1, cout_revient: 60 }],
    units: [{ id: 3, product_id: 1, conversion_factor: 10 }],
    averages: [{ product_id: 1, variant_id: 2, cout_revient: 70 }] });
  const selection = { variant_id: 2, unit_id: 3, conversion_factor: 0.01 };
  assert.ok(await validateSalePrices(db, [line(720.99, selection)], employee));
  assert.equal(await validateSalePrices(db, [line(721, selection)], employee), null);
});

test('variant fallback, and every unit costs its factor whether its price is automatic or manual', async () => {
  const db = database({ variants: [{ id: 2, product_id: 1, cout_revient: 50 }],
    units: [{ id: 3, product_id: 1, conversion_factor: 10, facteur_isNormal: 1 }, { id: 4, product_id: 1, conversion_factor: 0.01, facteur_isNormal: 1 }] });
  assert.equal(await validateSalePrices(db, [line(515, { variant_id: 2, unit_id: 3 })], employee), null);
  assert.ok(await validateSalePrices(db, [line(514.99, { variant_id: 2, unit_id: 3 })], employee));
  // One piece of a pack of 100: the minimum is the cost of one piece, not of the whole pack.
  assert.equal(await validateSalePrices(db, [line(0.52, { variant_id: 2, unit_id: 4 })], employee), null);
  assert.ok(await validateSalePrices(db, [line(0.5, { variant_id: 2, unit_id: 4 })], employee));
});

test('foreign variants, units and snapshots cannot lower the minimum', async () => {
  const db = database({ variants: [{ id: 2, product_id: 9, cout_revient: 1 }],
    units: [{ id: 3, product_id: 9, conversion_factor: 0.01 }],
    snapshots: [{ id: 4, product_id: 9, cout_revient: 1 }] });
  for (const selection of [{ variant_id: 2 }, { unit_id: 3 }, { product_snapshot_id: 4 }]) {
    assert.ok(await validateSalePrices(db, [line(200, selection)], employee));
  }
});

test('stored services have zero cost; invalid products and invalid factors are rejected', async () => {
  assert.equal(await validateSalePrices(database({ products: [{ id: 1, est_service: 1, cout_revient: 100 }] }), [line(1)], employee), null);
  assert.ok(await validateSalePrices(database(), [line(200, { product_id: 'invalid' })], employee));
  assert.ok(await validateSalePrices(database({ units: [{ id: 2, product_id: 1, conversion_factor: -1 }] }), [line(200, { unit_id: 2 })], employee));
});
