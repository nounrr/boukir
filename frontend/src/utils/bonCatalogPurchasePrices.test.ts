import assert from 'node:assert/strict';
import test from 'node:test';
import { withBonCatalogPurchasePrices } from './bonCatalogPurchasePrices.ts';

test('7475 uses Stock purchase prices when its catalogue contains zero costs without selecting the pending lot', () => {
  const lot = { id: 16449, prix_achat: 972, cout_revient: 991.44 };
  const catalog = { id: 7475, prix_achat: 0, cout_revient: 0,
    snapshot_display: { mode: 'single_positive', data: lot, latest: lot } };
  const result = withBonCatalogPurchasePrices(catalog);
  assert.equal(result.prix_achat, 972);
  assert.equal(result.cout_revient, 991.44);
  assert.equal(result.snapshot_id, undefined);
  assert.equal(catalog.prix_achat, 0);
  const plainOption = withBonCatalogPurchasePrices({ id: 7475, prix_achat: 0, cout_revient: 0, snapshot_id: null }, result);
  assert.equal(plainOption.prix_achat, 972);
  assert.equal(plainOption.cout_revient, 991.44);
  assert.equal(plainOption.snapshot_id, null);
});

test('preserves existing catalogue costs and isolates variant purchase history', () => {
  const lot = { prix_achat: 972, cout_revient: 991.44 };
  const result = withBonCatalogPurchasePrices({ id: 1, prix_achat: 100, cout_revient: 102,
    snapshot_display: { mode: 'single_positive', data: lot, latest: lot },
    variants: [{ id: 2, prix_achat: 0, cout_revient: 0 }, { id: 3, prix_achat: 50, cout_revient: 51 }] });
  assert.equal(result.prix_achat, 100);
  assert.equal(result.cout_revient, 102);
  assert.equal(result.variants[0].prix_achat, 0);
  assert.equal(result.variants[0].cout_revient, 0);
  assert.equal(result.variants[1].cout_revient, 51);
});
