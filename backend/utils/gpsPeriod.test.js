import test from 'node:test';
import assert from 'node:assert/strict';
import { gpsPeriod } from './gpsPeriod.js';

test('Moroccan offsets become UTC database boundaries, including cross-day ranges', () => {
  assert.deepEqual(gpsPeriod('2026-11-29T23:30:00+01:00', '2026-11-30T15:20:59.999+01:00'), {
    from: '2026-11-29T22:30:00.000Z', to: '2026-11-30T14:20:59.999Z',
    sqlFrom: '2026-11-29 22:30:00.000', sqlTo: '2026-11-30 14:20:59.999',
  });
  assert.equal(gpsPeriod('2026-02-20T09:00:00Z', '2026-02-20T10:00:00Z').sqlFrom, '2026-02-20 09:00:00.000');
});

test('period bounds reject invalid dates, missing offsets, reversed/empty ranges and excessive durations', () => {
  for (const [from, to] of [
    [undefined, undefined], [[], '2026-11-30T12:00:00Z'],
    ['2026-02-30T09:00:00Z', '2026-03-01T10:00:00Z'],
    ['2026-11-30T09:00', '2026-11-30T12:00'],
    ['2026-11-30T25:00:00Z', '2026-12-01T12:00:00Z'],
    ['2026-11-30T09:00:00+15:00', '2026-11-30T12:00:00Z'],
    ['2026-11-30T12:00:00Z', '2026-11-30T12:00:00Z'],
    ['2026-11-30T13:00:00Z', '2026-11-30T12:00:00Z'],
    ['2026-10-01T12:00:00Z', '2026-11-30T12:00:00Z'],
  ]) assert.ok(gpsPeriod(from, to).error, JSON.stringify({ from, to }));
  assert.ok(!gpsPeriod('2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z').error);
});
