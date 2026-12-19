import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument, parseSociete, parseContact, lineAmounts, assertSource, DOCUMENT_TYPES } from './gestionFactures.js';
import { canManageInvoices } from './gestionFacturesPermissions.js';
import { getPagePermissionCatalog, parsePagePermissionUpdate } from './pagePermissionsRegistry.js';

const item = { product_id: 6, reference_impression: 'CLIENT-REF-A', designation: 'Article', quantite: '2,5', prix_unitaire: '12,50', remise_pct: 10, tva_pct: 20 };
const body = { type: 'vente', contact_id: 1, date_document: '2026-12-15', items: [item] };
test('invoice management has a dedicated revocable permission, independent of archival access', () => {
  assert.equal(canManageInvoices({ role: 'PDG' }), true);
  assert.equal(canManageInvoices({ role: 'Employé', acces_factures: 1 }), false);
  assert.equal(canManageInvoices({ role: 'Employé', acces_gestion_factures: 1 }), true);
  assert.equal(canManageInvoices({ role: 'Commercial', acces_gestion_factures: 1 }), true);
  assert.equal(canManageInvoices({ role: 'Commercial', acces_gestion_factures: 0 }), false);
  assert.equal(canManageInvoices({ role: 'PDG', type_compte: 'Client' }), false);
  assert.ok(getPagePermissionCatalog().some(group => group.key === 'gestion_factures'));
  assert.deepEqual(parsePagePermissionUpdate({ permissions: { 'gestion_factures.manage': true } }, { role: 'Employé' }).columns, [{ column: 'acces_gestion_factures', value: true }]);
});
test('invoice arithmetic rounds each line in cents and accepts comma decimals', () => {
  const doc = parseDocument(body);
  assert.equal(doc.items[0].quantite, 2.5);
  assert.equal(doc.total_ht, 28.13); assert.equal(doc.total_tva, 5.63); assert.equal(doc.total_ttc, 33.76);
  assert.deepEqual(lineAmounts({ quantite: 1, prix_unitaire: 1.005, remise_pct: 0, tva_pct: 20 }), { total_ht: 1.01, total_tva: 0.2, total_ttc: 1.21 });
  assert.equal(doc.items[0].reference_impression, 'CLIENT-REF-A');
});
test('all six types have explicit stock direction, delivery and quote never move stock', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(DOCUMENT_TYPES).map(([key, v]) => [key, v.stock])), { achat: 1, vente: -1, avoir_achat: -1, avoir_vente: 1, livraison: 0, devis: 0 });
});
test('validation rejects non-finite values, bad dates, blank print refs and fake ids', () => {
  for (const patch of [{ quantite: 0 }, { quantite: -1 }, { prix_unitaire: 'Infinity' }, { tva_pct: 101 }, { remise_pct: -5 }, { product_id: '6x' }, { reference_impression: '' }]) assert.throws(() => parseDocument({ ...body, items: [{ ...item, ...patch }] }));
  for (const patch of [{ type: '__proto__' }, { date_document: '2026-02-30' }, { date_echeance: '2026-12-14' }, { items: [] }, { type: 'avoir_vente' }]) assert.throws(() => parseDocument({ ...body, ...patch }));
});
test('company and contacts require identity and separate client/supplier types', () => {
  const company = { raison_sociale: 'Société', adresse: 'Rue 1', ville: 'Tanger', ice: '123456789012345', if_fiscal: '123', taxe_professionnelle: '456', rc: '789', rc_ville: 'Tanger' };
  assert.equal(parseSociete(company).ice, company.ice);
  assert.throws(() => parseSociete({ ...company, ice: '123' }));
  assert.throws(() => parseSociete({ ...company, adresse: '' }));
  assert.equal(parseContact({ type: 'client', nom: 'Particulier', adresse: 'Rue' }).professionnel, 0);
  assert.throws(() => parseContact({ type: 'client', nom: 'Pro', adresse: 'Rue', professionnel: true }));
  assert.throws(() => parseContact({ type: 'both', nom: 'Tiers', adresse: 'Rue' }));
});
test('partial credits cannot exceed quantity cumulatively, even with MySQL decimal strings', () => {
  const original = { id: 10, product_id: 6, quantite: '5.0000', prix_unitaire: '12.5000', remise_pct: '10.00', tva_pct: '20.00' };
  const doc = { type: 'avoir_vente', contact_id: 1, items: [{ ...original, source_item_id: 10, quantite: '3.0000' }] };
  const source = { type: 'vente', statut: 'valide', contact_id: 1 };
  assertSource(doc, source, [original], new Map([[10, 2]]));
  assert.throws(() => assertSource(doc, source, [original], new Map([[10, 3]])));
  assert.throws(() => assertSource({ ...doc, items: [...doc.items, ...doc.items] }, source, [original]));
  assert.throws(() => assertSource({ ...doc, items: [{ ...doc.items[0], prix_unitaire: 100 }] }, source, [original]));
  assert.throws(() => assertSource(doc, { ...source, contact_id: 2 }, [original]));
  assert.throws(() => assertSource(doc, { ...source, type: 'achat' }, [original]));
});
