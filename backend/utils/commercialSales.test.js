import test from 'node:test';
import assert from 'node:assert/strict';
import { commercialBonMetadata, saveCommercialBonMetadata, requireCommercialBonAccess, commercialClientInput, canEditCommercialBon, assertCommercialBonEditable } from './commercialSales.js';

const pdg = { id: 1, role: 'PDG' };
const body = { is_commercial: 1, commercial_id: 11, commercial_projet_id: 55, commercial_price_tier: 'commercial2' };
function database() {
  const writes = [];
  return { writes, async query(sql, args) {
    if (sql.includes('FROM employees')) return [[11, 12].includes(args[0]) ? [{ id: args[0] }] : []];
    if (sql.includes('FROM contacts')) return [args[0] === 101 ? [{ id: 101 }] : []];
    if (sql.includes('FROM commercial_projets')) return [args[0] === 55 && [11, 12].includes(args[1]) ? [{ id: 55 }] : []];
    if (sql.includes('SELECT is_commercial')) return [[{ is_commercial: Number(args[0] === 7) }]];
    assert.fail(sql);
  }, async execute(sql, args) { writes.push({ sql, args }); return [{ affectedRows: 1 }]; } };
}

test('commercial sale metadata checks real commercial client, active owner and assigned project', async () => {
  const db = database();
  const result = await commercialBonMetadata(db, body, null, pdg, 101, false);
  assert.deepEqual(result, { is_commercial: 1, commercial_id: 11, commercial_projet_id: 55, commercial_price_tier: 'commercial2' });
  assert.equal((await commercialBonMetadata(db, { ...body, commercial_id: 12 }, null, pdg, 101, false)).commercial_id, 12);
  for (const [changes, client, supplier] of [[{ commercial_id: 13 }, 101, false], [{ commercial_projet_id: 99 }, 101, false], [{ commercial_price_tier: 'bad' }, 101, false], [{}, 102, false], [{}, 101, true]]) {
    await assert.rejects(commercialBonMetadata(db, { ...body, ...changes }, null, pdg, client, supplier), { status: 400 });
  }
  await saveCommercialBonMetadata(db, 7, result);
  assert.equal(db.writes.length, 1);
  assert.match(db.writes[0].sql, /^UPDATE bons_sortie SET/);
  assert.deepEqual(db.writes[0].args, [1, 11, 55, 'commercial2', 7]);
});

test('commercial nature persists on ordinary edits and cannot be cleared or used by another role', async () => {
  const db = database();
  const previous = { is_commercial: 1, commercial_id: 11, commercial_projet_id: 55, commercial_price_tier: 'commercial2' };
  assert.deepEqual(await commercialBonMetadata(db, {}, previous, pdg, 101, false), previous);
  await assert.rejects(commercialBonMetadata(db, { is_commercial: 0 }, previous, pdg, 101, false), { status: 400 });
  for (const user of [{ role: 'Commercial' }, { role: 'ManagerPlus' }, { role: 'PDG', type_compte: 'Client' }]) {
    await assert.rejects(commercialBonMetadata(db, body, null, user, 101, false), { status: 403 });
    await assert.rejects(requireCommercialBonAccess(db, 7, user), { status: user.role === 'Commercial' ? 404 : 403 });
  }
  await requireCommercialBonAccess(db, 7, pdg);
  await requireCommercialBonAccess(db, 8, { role: 'Employé' });
  const noDatabase = { query: () => assert.fail('normal Sortie must not query commercial data') };
  assert.equal((await commercialBonMetadata(noDatabase, {}, null, { role: 'Employé' }, 101, false)).is_commercial, 0);
});

test('commercial client input is a bounded real client with optional owner and validated email', () => {
  assert.deepEqual(commercialClientInput({ nom_complet: ' Client A ', telephone: ' 0600000000 ', commercial_id: '11' }), { nom_complet: 'Client A', telephone: '0600000000', email: null, adresse: null, commercial_id: 11 });
  assert.equal(commercialClientInput({ nom_complet: 'Client A', commercial_id: null }).commercial_id, null);
  for (const input of [{ nom_complet: '' }, { nom_complet: 'A', email: 'invalid' }, { nom_complet: 'A', commercial_id: -1 }, { nom_complet: 'A', telephone: '1'.repeat(51) }]) assert.throws(() => commercialClientInput(input), { status: 400 });
});


test('commercial bon editing is restricted to its owner before validation', () => {
  const user = { id: 11, role: 'Commercial' };
  const bon = { is_commercial: 1, commercial_id: 11, statut: 'En attente' };
  for (const statut of ['Brouillon', 'En attente']) {
    assert.equal(canEditCommercialBon({ ...bon, statut }), true);
    assert.doesNotThrow(() => assertCommercialBonEditable({ ...bon, statut }, user));
  }
  for (const statut of ['Validé', 'Annulé', 'Livré', 'Avoir', '', null]) {
    assert.equal(canEditCommercialBon({ ...bon, statut }), false);
    assert.throws(() => assertCommercialBonEditable({ ...bon, statut }, user), { status: 403 });
  }
  for (const changes of [{ commercial_id: 12 }, { is_commercial: 0 }]) {
    assert.throws(() => assertCommercialBonEditable({ ...bon, ...changes }, user), { status: 404 });
  }
  assert.throws(() => assertCommercialBonEditable(bon, { ...user, type_compte: 'client' }), { status: 404 });
  assert.doesNotThrow(() => assertCommercialBonEditable({ ...bon, statut: 'Validé' }, { id: 1, role: 'PDG' }));
});
