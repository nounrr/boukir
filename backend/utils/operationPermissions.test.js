import test from 'node:test';
import assert from 'node:assert/strict';
import { canChangeValidatedBonStatus, canReopenValidatedBon, hasDelegatedCommandeCreate, hasDelegatedCommandeEdit, hasFullBonEdit, enforceOperationPermissions, normalizeOperationPermissions, operationForRequest, OPERATION_PERMISSIONS } from './operationPermissions.js';
import { normalizePagePermissions, parsePagePermissionUpdate, PAGE_PERMISSION_COLUMNS } from './pagePermissionsRegistry.js';

test('operation rights preserve existing access and allow explicit revocation, with PDG and client rules', () => {
  assert.equal(OPERATION_PERMISSIONS.length, 28);
  assert.equal(new Set(OPERATION_PERMISSIONS.map(p => p.column)).size, 28);
  const { bon_edition_complete, commande_creer_modifier, bon_reouvrir, ...existing } = normalizeOperationPermissions({ role: 'Employé' });
  assert.equal(bon_edition_complete, false);
  assert.equal(commande_creer_modifier, false);
  assert.equal(bon_reouvrir, false);
  assert.ok(Object.values(existing).every(Boolean));
  const employee = { role: 'Employé', autor_charge_regler: 0, autor_import_produits: '0' };
  assert.equal(normalizeOperationPermissions(employee).charge_regler, false);
  assert.equal(normalizeOperationPermissions(employee).import_produits, false);
  assert.equal(normalizePagePermissions(employee).charge_actions.charge_regler, false);
  assert.equal(normalizePagePermissions(employee).product_actions.produit_creer, true);
  assert.equal(normalizeOperationPermissions({ role: 'PDG', autor_charge_regler: 0 }).charge_regler, true);
  assert.ok(Object.values(normalizeOperationPermissions({ role: 'PDG', type_compte: 'Client' })).every(v => !v));
  assert.ok(Object.values(normalizeOperationPermissions(null)).every(v => !v));
});

test('delegated command rights and reopening are independent of cancellation', () => {
  const employee = { role: 'Employé', autor_commande_creer_modifier: 1, autor_bon_reouvrir: 1, autor_bon_annuler: 0 };
  const request = (path, body, method = 'PATCH', user = employee) => enforceOperationPermissions(
    { path, body, method, user }, { status: code => ({ json: () => code }) }, () => 200);
  assert.equal(hasDelegatedCommandeCreate(employee), true);
  assert.equal(hasDelegatedCommandeEdit(employee), true);
  assert.equal(hasDelegatedCommandeCreate({ ...employee, autor_bon_creer: 0 }), false);
  assert.equal(hasDelegatedCommandeEdit({ ...employee, autor_bon_modifier: 0 }), false);
  assert.equal(hasDelegatedCommandeCreate({ ...employee, role: 'Commercial' }), false);
  assert.equal(request('/api/commandes/4', {}, 'PUT'), 200);
  assert.equal(request('/api/sorties/4', {}, 'PUT'), 403);
  assert.equal(canReopenValidatedBon(employee, 'Validé', 'En attente'), true);
  assert.equal(canChangeValidatedBonStatus(employee, 'Validé', 'En attente'), true);
  assert.equal(canChangeValidatedBonStatus(employee, 'Validé', 'Annulé'), false);
  assert.equal(canChangeValidatedBonStatus({ role: 'Employé' }, 'Validé', 'En attente'), false);
  for (const route of ['commandes','sorties','comptant','charges','avoirs_client','avoirs_fournisseur']) {
    assert.equal(request(`/api/${route}/5/statut`, { statut: 'Annulé' }), 403);
    assert.equal(request(`/api/${route}/5/statut`, { statut: 'En attente' }), 200);
  }
  assert.equal(request('/api/ecommerce/orders/5/status', { status: 'cancelled' }, 'PUT'), 403);
  assert.equal(request('/api/commandes/5/statut', { statut: 'Annulé' }, 'PATCH', { role: 'PDG', autor_bon_annuler: 0 }), 200);
});

test('full edit is opt-in, independent of charges and respects revocation', () => {
  const user = { role: 'Employé', autor_bon_edition_complete: 1, autor_charge_modifier: 0 };
  assert.equal(hasFullBonEdit(user), true);
  assert.equal(hasFullBonEdit({ ...user, autor_bon_modifier: 0 }), false);
  assert.equal(hasFullBonEdit({ ...user, role: 'Commercial' }), false);
  assert.equal(hasFullBonEdit({ ...user, type_compte: 'Client' }), false);
  assert.equal(normalizeOperationPermissions(user).charge_modifier, false);
  assert.equal(normalizePagePermissions(user).bon_actions.bon_edition_complete, true);
  assert.deepEqual(parsePagePermissionUpdate({ permissions: { 'bon_actions.bon_edition_complete': true } }, user).columns,
    [{ column: 'autor_bon_edition_complete', value: true }]);
});

test('document PUT requires the grant for employees and leaves other operations independent', () => {
  const check = (path, grant, method = 'PUT') => enforceOperationPermissions({
    path, method, user: { role: 'Employé', autor_bon_edition_complete: grant, autor_charge_modifier: 0 }
  }, { status: code => ({ json: () => code }) }, () => 200);
  for (const route of ['commandes', 'sorties', 'comptant', 'devis', 'avoirs_client', 'avoirs_comptant', 'avoirs_fournisseur', 'bons_vehicule']) {
    assert.equal(check(`/api/${route}/4`, 1), 200);
    assert.equal(check(`/api/${route}/4`, 0), 403);
  }
  assert.equal(check('/api/charges/4', 1), 403);
  assert.equal(check('/api/comptant/4/paiements/1', 0), 200);
});

test('operation routing separates payment deletion, charge settlement, stock changes and imports', () => {
  for (const [method, path, expected] of [
    ['POST', '/api/charges/7/paiements', 'charge_regler'],
    ['POST', '/API/CHARGES/%37/PAIEMENTS', 'charge_regler'],
    ['POST', '/api/charges/7e0/paiements', 'charge_regler'],
    ['PUT', '/api/products/%37', 'produit_modifier'],
    ['DELETE', '/api/charges/7/paiements/3', 'charge_paiement_supprimer'],
    ['POST', '/api/charges/', 'charge_creer'],
    ['PATCH', '/api/charges/7/inclus-en-caisse', 'charge_modifier'],
    ['DELETE', '/api/charges/7', 'charge_supprimer'],
    ['POST', '/api/bons', 'bon_creer'],
    ['PATCH', '/api/bons/Comptant/7/saisie', 'bon_modifier'],
    ['POST', '/api/comptant/7/paiements', 'bon_modifier'],
    ['DELETE', '/api/comptant/7/paiements/3', 'bon_supprimer'],
    ['POST', '/api/import/products-excel', 'import_produits'],
    ['POST', '/api/import/contacts-excel', 'import_contacts'],
    ['PATCH', '/api/products/7/stock', 'stock_corriger'],
    ['PUT', '/api/products/7', 'produit_modifier'],
    ['DELETE', '/api/products/7', 'produit_archiver'],
    ['PATCH', '/api/stock-depot/transferts/7/annuler', 'depot_annuler'],
    ['POST', '/api/payments/multi-client-cheque', 'paiement_creer'],
    ['GET', '/api/products', null], ['GET', '/api/charges/7/paiements', null],
    ['POST', '/api/ecommerce/orders', null], ['POST', '/api/auth/login', null],
  ]) assert.equal(operationForRequest(method, path), expected, `${method} ${path}`);
});

test('API middleware rejects a revoked action before its handler, while reads and PDG continue', () => {
  let status, payload, calls = 0;
  const res = { status(value) { status = value; return this; }, json(value) { payload = value; } };
  enforceOperationPermissions({ method: 'POST', path: '/api/charges/7/paiements', user: { role: 'Employé', autor_charge_regler: 0 } }, res, () => calls++);
  assert.equal(status, 403);
  assert.equal(payload.permission, 'charge_regler');
  assert.equal(calls, 0);
  enforceOperationPermissions({ method: 'GET', path: '/api/charges/7/paiements', user: { role: 'Employé', autor_charge_regler: 0 } }, res, () => calls++);
  enforceOperationPermissions({ method: 'POST', path: '/api/charges/7/paiements', user: { role: 'PDG', autor_charge_regler: 0 } }, res, () => calls++);
  assert.equal(calls, 2);
});

test('central permissions map existing delivery grants to their original storage and validate updates', () => {
  assert.equal(PAGE_PERMISSION_COLUMNS.includes('acces_livraisons'), false);
  assert.equal(normalizePagePermissions({ role: 'Employé', acces_livraisons: 1 }).delivery.access, true);
  const parsed = parsePagePermissionUpdate({ permissions: { 'delivery.access': true, 'charge_actions.charge_regler': false } }, { role: 'Employé' });
  assert.equal(parsed.valid, true);
  assert.deepEqual(parsed.columns, [{ column: 'autor_charge_regler', value: false }]);
  assert.deepEqual(parsed.external, [{ storage: 'delivery', value: true }]);
  assert.equal(parsePagePermissionUpdate({ permissions: { 'charge_actions.charge_regler': 1 } }, { role: 'Employé' }).valid, false);
  assert.equal(parsePagePermissionUpdate({ permissions: { 'unknown.action': true } }, { role: 'Employé' }).valid, false);
});
