import assert from 'node:assert/strict';
import test from 'node:test';
import { convertStockUnitPrices } from './stockUnitPrices.ts';

const basePrices = { prix_achat: 50, cout_revient: 55, prix_gros: 60, prix_vente: 100, prix_vente_2: 80 };

test('unit prices automatically scale both sale prices and purchase costs', () => {
  assert.deepEqual(convertStockUnitPrices(basePrices, 0.1), {
    prix_achat: 5, cout_revient: 5.5, prix_gros: 6, prix_vente: 10, prix_vente_2: 8, prix_vente_3: 7.76,
  });
});

test('PV2 can be adapted independently of PV1 and purchase costs', () => {
  assert.deepEqual(convertStockUnitPrices(basePrices, 0.1, null, 9), {
    prix_achat: 5, cout_revient: 5.5, prix_gros: 6, prix_vente: 10, prix_vente_2: 9, prix_vente_3: 8.73,
  });
  assert.equal(convertStockUnitPrices(basePrices, 0.1, 12, 9).prix_vente_2, 9);
  assert.equal(convertStockUnitPrices(basePrices, 0.1, 12, null).prix_vente_2, 8);
});

test('PV2 preserves a manual zero and falls back for invalid overrides', () => {
  assert.equal(convertStockUnitPrices(basePrices, 2, null, 0).prix_vente_2, 0);
  for (const invalid of [NaN, Infinity, -1]) {
    assert.equal(convertStockUnitPrices(basePrices, 2, null, invalid).prix_vente_2, 160);
  }
});
