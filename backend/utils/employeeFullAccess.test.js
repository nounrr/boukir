import test from 'node:test';
import assert from 'node:assert/strict';
import { hasFullEmployeeAccess } from './employeePagePermissions.js';

const all = {
  acces_page_employes: 1, acces_documents_employes: 1, acces_salaires_employes: 1,
  acces_details_salaires_employes: 1, acces_archives_employes: 1, acces_modification_employes: 1,
};

test('toutes les autorisations Employés = gestion complète (CRUD)', () => {
  assert.equal(hasFullEmployeeAccess({ role: 'PDG' }), true);
  assert.equal(hasFullEmployeeAccess({ role: 'Employé', ...all }), true);
  assert.equal(hasFullEmployeeAccess({ role: 'Employé', ...all, acces_archives_employes: 0 }), false);
  assert.equal(hasFullEmployeeAccess({ role: 'ManagerPlus' }), false);
  assert.equal(hasFullEmployeeAccess({ role: 'Employé', type_compte: 'Client', ...all }), false);
});
