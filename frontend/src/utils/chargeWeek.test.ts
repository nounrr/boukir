import test from 'node:test';
import assert from 'node:assert/strict';
import { getChargeWeek, getChargeOverviewPeriods, msUntilNextWeek, startOfLocalWeek } from './chargeWeek.ts';

// Dates construites en heure locale, comme dans le navigateur.
const local = (y: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s);

test('les cartes semaine et mois respectent le comptage et s’arrêtent au jour courant', () => {
  const periods = getChargeOverviewPeriods(local(2026, 12, 14, 15));
  assert.equal(periods[0].from, '2026-12-14');
  assert.equal(periods[1].from, '2026-12-08');
  assert.ok(periods.every(period => period.to === '2026-12-14'));
});

test('les cartes changent de mois et d’année sans perdre le lundi de la semaine', () => {
  const periods = getChargeOverviewPeriods(local(2027, 1, 2));
  assert.equal(periods[0].from, '2026-12-28');
  assert.equal(periods[1].from, '2027-01-01');
  assert.ok(periods.every(period => period.to === '2027-01-02'));
});

test('lundi 00:00 ouvre une nouvelle semaine ; la semaine passée part aux archives', () => {
  const week = getChargeWeek(local(2026, 12, 7, 0, 0, 0)); // lundi
  assert.deepEqual(week, { weekStart: '2026-12-07', weekEnd: '2026-12-13', archiveEnd: '2026-12-06' });
});

test('dimanche 23:59 appartient encore à la semaine qui a commencé le lundi précédent', () => {
  const week = getChargeWeek(local(2026, 12, 6, 23, 59, 59)); // dimanche
  assert.deepEqual(week, { weekStart: '2026-11-30', weekEnd: '2026-12-06', archiveEnd: '2026-11-29' });
});

test('milieu de semaine et changement de mois / d’année', () => {
  assert.equal(getChargeWeek(local(2026, 12, 9, 15, 30)).weekStart, '2026-12-07'); // mercredi
  assert.deepEqual(getChargeWeek(local(2027, 1, 2, 10)), { weekStart: '2026-12-28', weekEnd: '2027-01-03', archiveEnd: '2026-12-27' });
});

test('la bascule est programmée pour le prochain lundi 00:00', () => {
  const sundayLate = local(2026, 12, 13, 23, 59, 0);
  assert.equal(msUntilNextWeek(sundayLate), 60_000);
  const monday = local(2026, 12, 7, 0, 0, 0);
  assert.equal(new Date(monday.getTime() + msUntilNextWeek(monday)).getTime(), local(2026, 12, 14).getTime());
  assert.equal(startOfLocalWeek(local(2026, 12, 13, 23, 59, 59)).getTime(), local(2026, 12, 7).getTime());
});
