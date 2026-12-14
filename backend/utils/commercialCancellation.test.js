import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCommercialCancellation } from './commercialCancellation.js';

test('commercials may cancel their own pending documents but may not validate, reopen or cancel another owner', () => {
  const user = { id: 11, role: 'Commercial' };
  for (const type of ['Sortie', 'Comptant', 'Charge', 'Avoir']) {
    const bon = { is_commercial: 1, commercial_id: 11, created_by: 11, statut: 'En attente' };
    assert.doesNotThrow(() => assertCommercialCancellation(user, bon, 'Annulé', type));
    for (const statut of ['Validé', 'Livré', 'Appliqué', 'Avoir']) {
      assert.throws(() => assertCommercialCancellation(user, { ...bon, statut }, 'Annulé', type), { statusCode: 403 });
    }
    assert.throws(() => assertCommercialCancellation(user, { ...bon, commercial_id: 12, created_by: 12 }, 'Annulé', type), { statusCode: 404 });
    for (const target of ['Validé', 'En attente', 'Livré']) assert.throws(() => assertCommercialCancellation(user, bon, target, type), { statusCode: 403 });
    assert.doesNotThrow(() => assertCommercialCancellation({ role: 'PDG' }, { ...bon, statut: 'Validé' }, 'Annulé', type));
  }
});
