import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessEcommerceBons, loadEcommerceBonsAccess } from './ecommerceBonPermissions.js';
import { getPagePermissionCatalog, normalizePagePermissions, parsePagePermissionUpdate } from './pagePermissionsRegistry.js';
import { loadEcommerceOrderNotificationsAccess } from './ecommerceBonPermissions.js';

test('notifications managers : permission actuelle obligatoire, même pour ManagerPlus', async () => {
  let permission = 1;
  const db = { query: async sql => sql.startsWith('SHOW') ? [[{ Field: 'acces_bons_ecommerce' }]] : [[{ role: 'Manager', acces_bons_ecommerce: permission }]] };
  for (const role of ['Manager', 'ManagerPlus']) {
    permission = 1;
    assert.equal(await loadEcommerceOrderNotificationsAccess({ id: 5, role }, db), true);
    permission = 0;
    assert.equal(await loadEcommerceOrderNotificationsAccess({ id: 5, role }, db), false);
  }
  assert.equal(await loadEcommerceOrderNotificationsAccess({ role: 'Employé', acces_bons_ecommerce: 1 }, db), false);
  assert.equal(await loadEcommerceOrderNotificationsAccess({ role: 'Manager', type_compte: 'Client', acces_bons_ecommerce: 1 }, db), false);
});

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

test('l’autorisation « Bons Ecommerce » donne la gestion complète (CRUD)', async () => {
  const { loadEcommerceBonsFullAccess } = await import('./ecommerceBonPermissions.js');
  assert.equal(await loadEcommerceBonsFullAccess({ role: 'PDG' }), true);
  assert.equal(await loadEcommerceBonsFullAccess({ role: 'ManagerPlus' }), true);
  assert.equal(await loadEcommerceBonsFullAccess({ role: 'Employé', acces_bons_ecommerce: 1 }), true);
  assert.equal(await loadEcommerceBonsFullAccess({ role: 'ChefChauffeur', acces_bons_ecommerce: 0 }), false);
  assert.equal(await loadEcommerceBonsFullAccess({ role: 'Manager', type_compte: 'Client', acces_bons_ecommerce: 1 }), false);
  const db = { query: async (sql) => sql.startsWith('SHOW') ? [[{ Field: 'acces_bons_ecommerce' }]] : [[{ acces_bons_ecommerce: 1 }]] };
  assert.equal(await loadEcommerceBonsFullAccess({ id: 7, role: 'Manager' }, db), true);
});
