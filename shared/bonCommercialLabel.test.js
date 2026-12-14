import test from 'node:test';
import assert from 'node:assert/strict';
import { getBonTypeLabel, getCommercialBonLabel } from './bonCommercialLabel.js';

test('commercial names follow the document creator, independently of the viewer', () => {
  const expected = { Comptant: 'Bon comptant commercial', Avoir: 'Avoir commercial', Charge: 'Bon de charge commercial' };
  for (const [type, label] of Object.entries(expected)) {
    assert.equal(getBonTypeLabel({ type, created_by_role: 'Commercial' }), label);
    assert.equal(getBonTypeLabel({ type, created_by_role: 'PDG', role: 'Commercial' }), type);
    assert.equal(getCommercialBonLabel({ type }), '');
  }
});

test('commercial sale markers are retained without reclassifying unrelated document types', () => {
  assert.equal(getBonTypeLabel({ type: 'Sortie', is_commercial: 1 }), 'Bon commercial');
  assert.equal(getBonTypeLabel({ type: 'Sortie', numero: 'BCL07' }), 'Bon commercial');
  assert.equal(getBonTypeLabel({ type: 'Comptant', is_commercial: 1 }), 'Comptant');
  assert.equal(getBonTypeLabel({ type: 'Commande', created_by_role: 'Commercial' }, 'Bon de Commande'), 'Bon de Commande');
});
