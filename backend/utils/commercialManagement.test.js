import test from 'node:test';
import assert from 'node:assert/strict';
import { commercialProjectInput, ensureCommercialRoleSchema } from './commercialManagement.js';
import { commercialPrices } from './commercialPrices.js';

test('commercial projects deduplicate assignments and always include the responsible commercial', () => {
  const data = commercialProjectInput({ commercial_id: '7', nom: ' Chantier ', employee_ids: [8, 7, 8], date_debut: '2026-12-01', date_fin: '2026-12-05' });
  assert.equal(data.nom, 'Chantier');
  assert.deepEqual(data.employee_ids, [7, 8]);
  for (const changes of [{ nom: '' }, { employee_ids: [0] }, { statut: 'invalid' }, { date_debut: '2026-02-30' }, { date_fin: '2026-11-30' }, { commercial_id: 1.5 }, { employee_ids: '7,8' }]) {
    assert.throws(() => commercialProjectInput({ commercial_id: 7, nom: 'Chantier', employee_ids: [8], date_debut: '2026-12-01', ...changes }), { status: 400 });
  }
});

test('role migration preserves custom enum roles and runs once for concurrent calls', async () => {
  const writes = [];
  const db = { query: async sql => { if (sql.startsWith('SHOW COLUMNS')) return [[{ Type: "enum('PDG','Employé','Custom')", Null: 'NO', Default: 'Employé' }]]; writes.push(sql); return [[]]; } };
  await Promise.all([ensureCommercialRoleSchema(db), ensureCommercialRoleSchema(db)]);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /enum\('PDG','Employé','Custom','Commercial'\) NOT NULL DEFAULT 'Employé'/);
});

test('PDG can set zero, decimal and empty commercial prices; others cannot overwrite them', () => {
  const previous = { prix_commercial: 123, prix_commercial_2: 111 };
  assert.deepEqual(commercialPrices({ prix_commercial: '0', prix_commercial_2: '12,3456' }, previous, { role: 'PDG' }), { prix_commercial: 0, prix_commercial_2: 12.3456 });
  assert.deepEqual(commercialPrices({ prix_commercial: '', prix_commercial_2: null }, previous, { role: 'PDG' }), { prix_commercial: null, prix_commercial_2: null });
  for (const user of [{ role: 'Commercial' }, { role: 'ManagerPlus', acces_prix_internes: 1 }, { role: 'PDG', type_compte: 'Client' }, null]) {
    assert.deepEqual(commercialPrices({ prix_commercial: 0, prix_commercial_2: 0 }, previous, user), previous);
  }
  for (const price of [-1, true, Infinity, 'abc', 1000000000000, 0.0000001]) assert.throws(() => commercialPrices({ prix_commercial: price }, previous, { role: 'PDG' }), { status: 400 });
});
