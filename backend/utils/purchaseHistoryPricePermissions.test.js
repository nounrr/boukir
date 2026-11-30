import test from 'node:test';
import assert from 'node:assert/strict';
import { canEditPurchaseHistoryPrices } from './purchaseHistoryPricePermissions.js';

test('PDG peut toujours modifier coût de revient et prix gros', () => {
  assert.equal(canEditPurchaseHistoryPrices({ role: 'PDG' }), true);
});

test('un employé doit avoir le droit ET les prix internes', () => {
  assert.equal(canEditPurchaseHistoryPrices({ role: 'Manager', acces_prix_internes: 1, acces_modif_prix_historique_achat: 1 }), true);
  assert.equal(canEditPurchaseHistoryPrices({ role: 'Manager', acces_prix_internes: 0, acces_modif_prix_historique_achat: 1 }), false);
  assert.equal(canEditPurchaseHistoryPrices({ role: 'Manager', acces_prix_internes: 1, acces_modif_prix_historique_achat: 0 }), false);
});

test('aucun droit pour un compte client ou sans rôle', () => {
  assert.equal(canEditPurchaseHistoryPrices(null), false);
  assert.equal(canEditPurchaseHistoryPrices({ role: 'PDG', type_compte: 'Client' }), false);
  assert.equal(canEditPurchaseHistoryPrices({ acces_modif_prix_historique_achat: 1 }), false);
});
