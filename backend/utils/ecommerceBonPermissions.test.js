import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessEcommerceBons, loadEcommerceBonsAccess } from './ecommerceBonPermissions.js';
import { getPagePermissionCatalog, normalizePagePermissions, parsePagePermissionUpdate } from './pagePermissionsRegistry.js';

test('la page Autorisations propose l’accès aux bons e-commerce', () => {
  const group = getPagePermissionCatalog().find((entry) => entry.key === 'ecommerce_bons');
  assert.ok(group);
  assert.equal(normalizePagePermissions({ role: 'PDG' }).ecommerce_bons.view, true);
  assert.equal(normalizePagePermissions({ role: 'Employé' }).ecommerce_bons.view, false);
  assert.equal(normalizePagePermissions({ role: 'Employé', acces_bons_ecommerce: 1 }).ecommerce_bons.view, true);
  const update = parsePagePermissionUpdate({ permissions: { 'ecommerce_bons.view': true } }, { role: 'Manager' });
  assert.deepEqual(update.columns, [{ column: 'acces_bons_ecommerce', value: true }]);
});

test('accès par rôle ou par autorisation, jamais pour un compte client', () => {
  assert.equal(canAccessEcommerceBons({ role: 'PDG' }), true);
  assert.equal(canAccessEcommerceBons({ role: 'ChefChauffeur' }), true);
  assert.equal(canAccessEcommerceBons({ role: 'Manager' }), false);
  assert.equal(canAccessEcommerceBons({ role: 'Manager', acces_bons_ecommerce: 1 }), true);
  assert.equal(canAccessEcommerceBons({ role: 'Manager', type_compte: 'Client', acces_bons_ecommerce: 1 }), false);
});

test('lit le droit en base quand le jeton ne le porte pas', async () => {
  let value = 1;
  const db = { query: async (sql) => sql.startsWith('SHOW') ? [[{ Field: 'acces_bons_ecommerce' }]] : [[{ role: 'Employé', acces_bons_ecommerce: value }]] };
  assert.equal(await loadEcommerceBonsAccess({ id: 5, role: 'Employé' }, db), true);
  value = 0;
  assert.equal(await loadEcommerceBonsAccess({ id: 5, role: 'Employé' }, db), false);
});
