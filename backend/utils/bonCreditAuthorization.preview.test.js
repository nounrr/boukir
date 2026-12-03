import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { hasPlafondAuthorization, projectBonCreditBalance } from '../../frontend/src/utils/bonCreditAuthorization.ts';
import { isOnlyBonReduction } from '../../shared/bonReduction.js';

const source = fs.readFileSync(new URL('../../frontend/src/components/BonFormModal.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('BonFormModal.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let declaration;
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'checkClientCreditLimitRealTime') declaration = node;
  ts.forEachChild(node, visit);
}
visit(ast);
assert.ok(declaration, 'test the actual form precheck used by product, quantity and price inputs');
const js = ts.transpileModule(`const ${declaration.getText(ast)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function preview({ latest = {}, cached = {}, balance = 3072, role = 'Employé', fail = false, existing = null, limit = 6000 } = {}) {
  const errors = [];
  let reads = 0;
  const check = vm.runInNewContext(`${js};checkClientCreditLimitRealTime;`, {
    loadClientForExistingBon: async id => ({ id, nom_complet: 'Client test' }),
    getContactCreditLimit: () => ({ amount: limit, label: 'plafond', details: `Plafond : ${limit} DH` }),
    getContactTotalCumule: () => balance,
    user: { id: 31, role },
    myBonAuthorizations: cached,
    refetchMyBonAuthorizations: () => ({ unwrap: async () => {
      reads++;
      if (fail) throw new Error('unavailable');
      return latest;
    } }),
    hasPlafondAuthorization,
    projectBonCreditBalance,
    isOnlyBonReduction,
    isEditMode: Boolean(existing?.id),
    initialValues: existing,
    showError: message => errors.push(message),
    console: { warn() {} },
  });
  return { check, errors, reads: () => reads };
}
const values = { type: 'Sortie', client_id: '798', items: [{ quantite: 44444, prix_unitaire: 460 }] };

test('an over-limit client can reduce quantity, price or remove a line without a quota lookup',async()=>{
 const items=[{product_id:1,quantite:10,prix_unitaire:10},{product_id:2,quantite:5,prix_unitaire:20}];
 for(const type of ['Sortie','Comptant']){
  const existing={id:5,type,client_id:798,statut:'Validé',montant_total:200,items};
  for(const next of [[{...items[0],quantite:8},items[1]],[{...items[0],prix_unitaire:9},items[1]],[items[0]]]){
   const form=preview({balance:20000,limit:1000,existing});
   assert.equal(await form.check({type,client_id:798,statut:'Validé',items:next}),true);
   assert.equal(form.reads(),0);assert.deepEqual(form.errors,[]);
  }
  for(const next of [[{...items[0],quantite:11}],[{...items[0],quantite:1,prix_unitaire:11}],[{product_id:3,quantite:1,prix_unitaire:1}]]){
   const form=preview({balance:20000,limit:1000,existing});
   assert.equal(await form.check({type,client_id:798,statut:'Validé',items:next}),false);
   assert.equal(form.reads(),1);
  }
 }
});

test('a client-specific quota permits the exact screenshot case with no global quota', async () => {
  const latest = { bon_plafond_autorisations: 0, plafond_par_client: { 798: 1 } };
  const form = preview({ latest });
  assert.equal(await form.check(values), true);
  assert.equal(form.reads(), 1);
  assert.deepEqual(form.errors, []);
  assert.equal(latest.plafond_par_client[798], 1, 'preview does not consume the permission');
});

test('global quotas and already-over-limit clients can also proceed to backend confirmation', async () => {
  const form = preview({ latest: { bon_plafond_autorisations: 1 }, balance: 7000 });
  assert.equal(await form.check(values), true);
  assert.deepEqual(form.errors, []);
});

test('a quota for another client must not allow this client', async () => {
  const form = preview({ latest: { bon_plafond_autorisations: 0, plafond_par_client: { 799: 1 } } });
  assert.equal(await form.check(values), false);
  assert.equal(form.errors.length, 1);
  assert.match(form.errors[0], /MODIFICATION BLOQUÉE/);
});

test('a fresh grant is recognised and a spent/revoked cached quota is refused', async () => {
  const grant = preview({ cached: { plafond_par_client: {} }, latest: { plafond_par_client: { 798: 1 } } });
  assert.equal(await grant.check(values), true);
  const spent = preview({ cached: { plafond_par_client: { 798: 1 } }, latest: { plafond_par_client: {} } });
  assert.equal(await spent.check(values), false);
});

test('a failed authorization lookup does not use a stale grant', async () => {
  const form = preview({ cached: { plafond_par_client: { 798: 1 } }, fail: true });
  assert.equal(await form.check(values), false);
  assert.match(form.errors[0], /Impossible de vérifier les autorisations/);
});

test('ordinary sales and PDG do not require a quota lookup; cash inputs use the same check', async () => {
  const ordinary = preview();
  assert.equal(await ordinary.check({ ...values, items: [{ quantite: 1, prix_unitaire: 460 }] }), true);
  assert.equal(ordinary.reads(), 0);
  const pdg = preview({ role: 'PDG' });
  assert.equal(await pdg.check(values), true);
  assert.equal(pdg.reads(), 0);
  const cash = preview({ latest: { plafond_par_client: { 798: 1 } } });
  assert.equal(await cash.check({ ...values, type: 'Comptant' }), true);
});

test('quota lookup rejects missing/invalid clients and malformed balances', () => {
  assert.equal(hasPlafondAuthorization({ plafond_par_client: { 798: 1 } }, 798), true);
  assert.equal(hasPlafondAuthorization({ bon_plafond_autorisations: 1 }, ''), false);
  assert.equal(hasPlafondAuthorization({ bon_plafond_autorisations: NaN }, 798), false);
  assert.equal(hasPlafondAuthorization({ plafond_par_client: { 798: -1 } }, 798), false);
  assert.equal(hasPlafondAuthorization(undefined, 798), false);
});

test('editing client 486 replaces its existing 32888 DH rather than counting it twice', async () => {
  const existing = { id: 10, client_id: 486, statut: 'Validé', montant_total: 32888 };
  const edited = { type: 'Sortie', client_id: '486', items: [{ quantite: 1, prix_unitaire: 33888 }] };
  const form = preview({ existing, balance: 60000, limit: 70000 });
  assert.equal(projectBonCreditBalance(60000, 33888, 486, 'Sortie', existing), 61000);
  assert.equal(await form.check(edited), true);
  assert.equal(form.reads(), 0);
  assert.deepEqual(form.errors, []);
  assert.equal(await form.check({ ...edited, items: [{ quantite: 1, prix_unitaire: 32888 }] }), true);
  assert.equal(await form.check({ ...edited, items: [{ quantite: 1, prix_unitaire: 45000 }] }), false);
});

test('changing client, creating a new bon and reactivating an excluded bon never deduct another debt', () => {
  const existing = { id: 10, client_id: 486, statut: 'Validé', montant_total: 32888 };
  assert.equal(projectBonCreditBalance(60000, 1000, 487, 'Sortie', existing), 61000);
  assert.equal(projectBonCreditBalance(60000, 1000, 486, 'Sortie'), 61000);
  assert.equal(projectBonCreditBalance(60000, 1000, 486, 'Sortie', { ...existing, statut: 'Annulé' }), 61000);
  assert.equal(projectBonCreditBalance(60000, 1000, 486, 'Comptant', existing), 61000);
});
