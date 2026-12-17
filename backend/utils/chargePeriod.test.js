import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChargePeriod, chargePeriodJoins, isInChargePeriod } from './chargePeriod.js';

const week = buildChargePeriod({ from: '2026-12-07' });          // semaine en cours (depuis lundi)
const archives = buildChargePeriod({ to: '2026-12-06' });        // jusqu'au dimanche inclus

test('bornes SQL : lundi 00:00 inclus, archives jusqu’au dimanche 23:59:59', () => {
  assert.deepEqual(week, { from: '2026-12-07', to: null, start: '2026-12-07 00:00:00', endExclusive: null });
  assert.deepEqual(archives, { from: null, to: '2026-12-06', start: null, endExclusive: '2026-12-07 00:00:00' });
});

test('lundi 00:00:00 est dans la semaine, pas dans les archives', () => {
  assert.equal(isInChargePeriod('2026-12-07 00:00:00', week), true);
  assert.equal(isInChargePeriod('2026-12-07 00:00:00', archives), false);
});

test('dimanche 23:59:59 est archivé, pas dans la semaine', () => {
  assert.equal(isInChargePeriod('2026-12-06 23:59:59', week), false);
  assert.equal(isInChargePeriod('2026-12-06 23:59:59', archives), true);
  assert.equal(isInChargePeriod('2026-12-06T23:59:00', archives), true);
});

test('chaque date appartient à exactement une des deux pages', () => {
  for (const date of ['2025-01-01 08:00:00', '2026-12-06 00:00:00', '2026-12-06 23:59:59', '2026-12-07 00:00:00', '2026-12-09 12:00:00']) {
    assert.equal(Number(isInChargePeriod(date, week)) + Number(isInChargePeriod(date, archives)), 1, date);
  }
});

test('dates invalides refusées, absence de période = pas de filtre', () => {
  assert.equal(buildChargePeriod({}), null);
  assert.throws(() => buildChargePeriod({ from: '2026-13-01' }), /invalides/);
  assert.throws(() => buildChargePeriod({ to: "2026-12-06' OR 1=1" }), /invalides/);
  assert.throws(() => buildChargePeriod({ from: '2026-12-08', to: '2026-12-07' }), /début/);
});

test('SQL : bornes passées en paramètres, solde initial seulement dans les archives', () => {
  const weekSql = chargePeriodJoins(week);
  assert.ok(weekSql.sql.includes('date_creation >= ?'));
  assert.ok(!weekSql.sql.includes('2026-12-07'));
  assert.ok(weekSql.params.every(p => p === '2026-12-07 00:00:00'));
  assert.equal(weekSql.params.length, 6);
  assert.ok(!weekSql.totalExpr.includes('c.solde'));
  const archiveSql = chargePeriodJoins(archives);
  assert.ok(archiveSql.sql.includes('date_paiement < ?'));
  assert.ok(archiveSql.totalExpr.includes('COALESCE(c.solde, 0)'));
  assert.deepEqual(archiveSql.visibleParams, ['2026-12-07 00:00:00']);
});
