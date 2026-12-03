import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const source = readFileSync(new URL('./gpsPeriod.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { moroccoInput, moroccoInstant, gpsPeriod, gpsDateTime, splitGpsTrail } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

test('period inputs always represent Morocco, independent of the workstation timezone', () => {
  assert.equal(moroccoInput(new Date('2026-11-30T14:00:00Z')), '2026-11-30T15:00');
  assert.equal(new Date(moroccoInstant('2026-11-30T15:00')).toISOString(), '2026-11-30T14:00:00.000Z');
  assert.equal(new Date(moroccoInstant('2026-03-01T15:00')).toISOString(), '2026-03-01T15:00:00.000Z');
  assert.match(gpsDateTime('2026-11-30T14:00:00Z'), /15:00/);
});
test('invalid dates and skipped clock times are rejected, repeated minutes include both offsets', () => {
  for (const input of ['2026-02-30T12:00', '2026-11-30T24:00', '2026-11-30T15:61', '2026-03-22T02:30', 'bad']) assert.equal(moroccoInstant(input), null);
  assert.equal(moroccoInstant('2026-02-15T02:30', true) - moroccoInstant('2026-02-15T02:30'), 3600000);
});
test('ranges include the entire last minute and reject inverted or oversized periods', () => {
  assert.deepEqual(gpsPeriod('2026-11-30T15:00', '2026-11-30T16:00'), { from: '2026-11-30T14:00:00.000Z', to: '2026-11-30T15:00:59.999Z' });
  assert.ok(gpsPeriod('2026-11-30T16:00', '2026-11-30T15:00').error);
  assert.ok(gpsPeriod('2026-10-01T00:00', '2026-11-30T12:00').error);
});
test('route segments do not invent a route across more than fifteen minutes of missing fixes', () => {
  const points = [
    { latitude: 35, longitude: -5, recorded_at: '2026-11-30T10:00:00Z' },
    { latitude: 35.1, longitude: -5, recorded_at: '2026-11-30T10:01:00Z' },
    { latitude: 35.2, longitude: -5, recorded_at: '2026-11-30T11:00:00Z' },
  ];
  assert.deepEqual(splitGpsTrail(points), [[[35, -5], [35.1, -5]], [[35.2, -5]]]);
});
