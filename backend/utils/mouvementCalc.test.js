import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMouvementCalc } from './mouvementCalc.js';
import { buildContactLedger } from './contactLedger.js';

const product = { id: 1, product_id: 1, quantite: 2, prix_unitaire: 100, cout_revient: 60 };
const detail = { id: 2, line_mode: 'detail', product_id: null, quantite: 1, prix_unitaire: 500, cout_revient: 0 };

test('a detail line never adds mouvement, whatever the bon type', () => {
  for (const type of ['Sortie', 'Comptant', 'Commande', 'Devis', 'Avoir', 'AvoirComptant', 'AvoirFournisseur', 'AvoirEcommerce', 'Vehicule', 'Charge', 'AvoirCharge']) {
    assert.deepEqual(computeMouvementCalc({ type, items: [product, detail] }), computeMouvementCalc({ type, items: [product] }), type);
    assert.equal(computeMouvementCalc({ type, items: [detail] }).profit, 0, type);
  }
  // Charge lines are stored without line_mode: the missing product identifies them.
  assert.equal(computeMouvementCalc({ type: 'Charge', items: [{ product_id: null, quantite: 1, prix_unitaire: 500 }] }).profit, 0);
  // Items given without any product identity (shipping rules) and ecommerce lines keep their profit.
  assert.equal(computeMouvementCalc({ type: 'Ecommerce', items: [{ product_id: null, quantite: 1, prix_unitaire: 5 }] }).profit, 5);
  assert.equal(computeMouvementCalc({ type: 'Sortie', items: [{ quantite: 1, prix_unitaire: 5 }] }).profit, 5);
});

test('a detail line stays in the contact balance but not in its mouvement', () => {
  const bon = { id: 1, statut: 'Validé', date_creation: '2026-12-20', montant_total: 700, items: [product, detail] };
  const ledger = buildContactLedger({ solde: 0 }, { charges: [bon] }, [], { ledger: 'charge' });
  assert.match(JSON.stringify(ledger), /"ledgerBalance":700/);
  assert.match(JSON.stringify(ledger), /"totalBenefice":80\b/);
});
