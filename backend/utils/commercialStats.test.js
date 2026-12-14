import test from 'node:test';
import assert from 'node:assert/strict';
import { commercialStatsRange, indexCommercialCommissions, getCommercialStats } from './commercialStats.js';

test('calendar ranges include the last day, including leap years', () => {
  assert.deepEqual(commercialStatsRange({ filterType: 'month', month: '2028-02' }), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(commercialStatsRange({ filterType: 'day', date: '2026-12-14' }), { from: '2026-12-14', to: '2026-12-14' });
});

test('FIFO detail shares reconcile to the economic line and credit notes reverse the deduction', () => {
  const sale = { type: 'Sortie', bon_id: 7, date_creation: '2026-12-14 10:00:00', commission: 0.01, minimum_price: 1,
    direction: 1, sources: [{ id: 1, quantity: 1, net_total: 1.03 }, { id: 2, quantity: 1, net_total: 1.03 }] };
  const credit = { ...sale, type: 'Avoir', bon_id: 9, commission: -0.01, direction: -1, sources: [{ id: 3, quantity: 2, net_total: 2.06 }] };
  const result = indexCommercialCommissions([sale, credit, { ...sale, commission: null }]);
  assert.equal(result.byDay.get('2026-12-14'), 0);
  assert.equal(result.byItem.get('Sortie:7:1') + result.byItem.get('Sortie:7:2'), 0.01);
  assert.equal(result.byItem.get('Avoir:9:3'), -0.01);
});

test('statistics use frozen commercial bases, scope dates, and exclude non-counted products and documents', async () => {
  const statements = [];
  const db = { async query(sql, args = []) {
    if (sql.startsWith('SHOW')) return [[{ Field: 'present' }]];
    statements.push({ sql, args });
    assert.match(sql, /COALESCE\(b.isNotCalculated,0\) <> 1/);
    assert.match(sql, /COALESCE\(p.est_service,0\) <> 1/);
    assert.match(sql, /COALESCE\(p.rappel_non_calcule,0\) <> 1/);
    assert.deepEqual(args, ['2026-12-14 00:00:00', '2026-12-14']);
    return [sql.includes('FROM sortie_items i') ? [{ id: 1, product_id: 5, quantity: 2, prix_unitaire: 150,
      net_total: 300, commercial_base_price: 100, commercial_unit_factor: 1, purchase_price: 999,
      bon_id: 7, date_creation: '2026-12-14', commercial_id: 11 }] : []];
  } };
  const result = await getCommercialStats(db, { filterType: 'day', date: '2026-12-14' });
  assert.equal(statements.length, 4);
  assert.equal(result.byDay.get('2026-12-14'), 20);
  assert.equal(result.byItem.get('Sortie:7:1'), 20);
});
