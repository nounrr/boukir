import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeComptantModePaiement } from './paymentModes.js';

test('comptant preserves TPE on creation and edit, and requires an explicit payment mode', () => {
  for (const mode of ['TPE', 'Virement', 'Espèces']) assert.equal(normalizeComptantModePaiement(mode), mode);
  for (const mode of [undefined, null, '', '  ']) assert.throws(() => normalizeComptantModePaiement(mode), { statusCode: 400 });
  for (const mode of ['invalid', 'Carte', 'Chèque', 1]) assert.throws(() => normalizeComptantModePaiement(mode), { statusCode: 400 });
});

test('unpaid bon headers allow an absent mode while actual payments still require one', () => {
  for (const mode of [undefined, null, '', '  ']) {
    assert.equal(normalizeComptantModePaiement(mode, { required: false }), 'Espèces');
    assert.throws(() => normalizeComptantModePaiement(mode), { statusCode: 400 });
  }
  assert.equal(normalizeComptantModePaiement('TPE', { required: false }), 'TPE');
  assert.throws(() => normalizeComptantModePaiement('invalid', { required: false }), { statusCode: 400 });
});
