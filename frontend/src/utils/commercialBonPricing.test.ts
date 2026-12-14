import { canEditOwnCommercialBon } from './commercialBonPermissions.ts';
import { isCommercialPage } from './commercialPages.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { commercialBonUnitPrice } from './commercialBonPricing.ts';
import { displayBonNumero, getBonNumeroDisplay } from './numero.ts';

test('commercial tariffs inherit only when null, retain zero and convert units', () => {
  const product = { prix_commercial: 100, prix_commercial_2: 90, prix_gros: 80, prix_vente: 150 };
  assert.equal(commercialBonUnitPrice(product, { prix_commercial: 70 }, 'commercial', 3), 210);
  assert.equal(commercialBonUnitPrice(product, { prix_commercial: null }, 'commercial', 3), 300);
  assert.equal(commercialBonUnitPrice(product, { prix_commercial: 0 }, 'commercial', 3), 0);
  assert.equal(commercialBonUnitPrice(product, {}, 'commercial2', 2), 180);
  assert.equal(commercialBonUnitPrice(product, {}, 'gros', 2), 160);
  assert.equal(commercialBonUnitPrice({ prix_vente: 150 }, { prix_vente: 140 }, 'commercial', 2), 280);
  assert.equal(commercialBonUnitPrice(product, {}, 'vente', 2), 300);
});

test('BCL display numbering preserves Sortie identity and ordinary documents', () => {
  assert.equal(getBonNumeroDisplay({ type: 'Sortie', id: 17, is_commercial: 1 }), 'BCL17');
  assert.equal(displayBonNumero({ type: 'Sortie', id: 7, is_commercial: true }), 'BCL07');
  assert.equal(getBonNumeroDisplay({ type: 'Sortie', id: 17, numero: 'BCL17' }), 'BCL17');
  assert.equal(getBonNumeroDisplay({ type: 'Sortie', id: 17 }), 'SOR17');
  assert.equal(getBonNumeroDisplay({ type: 'Sortie', id: 17, vendre_au_fournisseur: 1 }), 'SORF17');
});


test('commercial edit UI allows only an owned pending sale and its edit route', () => {
  const user = { id: 11, role: 'Commercial' as const, cin: 'test' };
  const bon = { is_commercial: 1, commercial_id: 11, statut: 'En attente' };
  assert.equal(canEditOwnCommercialBon(user, bon), true);
  for (const changes of [{ commercial_id: 12 }, { is_commercial: 0 }, { statut: 'Validé' }, { statut: 'Annulé' }]) {
    assert.equal(canEditOwnCommercialBon(user, { ...bon, ...changes }), false);
  }
  assert.equal(isCommercialPage('/bons/edit/Commercial/7'), true);
  assert.equal(isCommercialPage('/bons/edit/Sortie/7'), false);
  assert.equal(isCommercialPage('/bons/edit/Charge/7'), false);
});
