import assert from 'node:assert/strict';
import test from 'node:test';
import { canReceiveEcommerceOrderNotifications as allowed } from './ecommerceOrderNotificationAccess.js';

test('notification basket requires the ecommerce permission for both manager roles', () => {
  for (const role of ['Manager', 'ManagerPlus']) {
    for (const flag of [undefined, false, 0, '0', 'false']) assert.equal(allowed({ role, ecommerce_bons_access: flag }), false);
    for (const flag of [true, 1, '1']) assert.equal(allowed({ role, ecommerce_bons_access: flag }), true);
    assert.equal(allowed({ role, ecommerce_bons_access: true }, false), false, 'explicit server permission overrides a cached client value');
  }
  for (const role of ['PDG', 'ChefChauffeur']) assert.equal(allowed({ role }), true);
  for (const role of ['Employé', 'Commercial', 'Chauffeur']) assert.equal(allowed({ role, ecommerce_bons_access: true }), false);
  for (const role of ['PDG', 'ChefChauffeur', 'Manager', 'ManagerPlus']) assert.equal(allowed({ role, type_compte: 'Client', ecommerce_bons_access: true }), false);
  assert.equal(allowed(null), false);
});
