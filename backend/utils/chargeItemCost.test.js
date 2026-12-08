import test from 'node:test';
import assert from 'node:assert/strict';
import { priceChargeProductItemsAtCost } from './chargeItemCost.js';

test('a charge line in another unit is valued at the cost of that unit, automatic price or not', async () => {
  const connection = { async query(sql) {
    if (sql.includes('FROM products')) return [[{ id: 1, cout_revient: 122.4, prix_achat: 120, est_service: 0 }]];
    if (sql.includes('FROM product_units')) return [[
      { id: 7, conversion_factor: '0.0100', is_default: 0, facteur_isNormal: 1 },
      { id: 8, conversion_factor: '50.0000', is_default: 0, facteur_isNormal: 0 },
      { id: 9, conversion_factor: '100.0000', is_default: 1, facteur_isNormal: 1 },
    ]];
    return [[]];
  } };
  const items = await priceChargeProductItemsAtCost(connection, [
    { product_id: 1, unit_id: 7, quantite: 50 }, { product_id: 1, unit_id: 8, quantite: 1 }, { product_id: 1, unit_id: 9, quantite: 1 },
    { product_id: null, designation: 'Transport', prix_unitaire: 30, quantite: 1 },
  ]);
  assert.deepEqual(items.map((item) => item.cout_revient), [1.224, 6120, 122.4, undefined]);
  assert.equal(items[0].total, 61.2);
  assert.equal(items[3].prix_unitaire, 30);
});
