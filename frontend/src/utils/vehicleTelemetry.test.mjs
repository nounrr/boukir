import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const source = readFileSync(new URL('./vehicleTelemetry.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { vehicleTelemetry, odometerKm } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const now = Date.parse('2026-11-30T15:00:00Z');

test('zero speed and engine off are measured values; absent values stay unknown', () => {
  const stopped = vehicleTelemetry({ vitesse_kmh: 0, contact: false, recorded_at: '2026-11-30T14:59:30Z' }, false, now);
  assert.equal(stopped.speed, 0);
  assert.equal(stopped.engine, 'Éteint');
  assert.equal(stopped.live, true);
  assert.equal(stopped.angle, -90);
  const absent = vehicleTelemetry({ vitesse_kmh: null, contact: null, recorded_at: '2026-11-30T14:59:30Z' }, false, now);
  assert.equal(absent.speed, null);
  assert.equal(absent.angle, null);
  assert.equal(absent.engine, 'Non transmis');
  assert.equal(odometerKm(0), '0');
  assert.equal(odometerKm(null), null);
});
test('stale, failed and invalid-time readings are never marked live', () => {
  const position = { vitesse_kmh: 45, contact: true, recorded_at: '2026-11-30T14:40:00Z' };
  assert.equal(vehicleTelemetry(position, false, now).live, false);
  assert.equal(vehicleTelemetry(position, false, now).speedLabel, 'Dernière vitesse');
  assert.equal(vehicleTelemetry({ ...position, recorded_at: '2026-11-30T14:59:30Z' }, true, now).live, false);
  assert.equal(vehicleTelemetry({ ...position, recorded_at: 'bad' }, false, now).live, false);
  assert.equal(vehicleTelemetry({ ...position, recorded_at: '2026-12-01T15:00:00Z' }, false, now).live, false);
});
test('instrument scale clamps the needle without falsifying the numeric speed', () => {
  const value = vehicleTelemetry({ vitesse_kmh: 230, recorded_at: '2026-11-30T14:59:30Z' }, false, now);
  assert.equal(value.speed, 230);
  assert.equal(value.angle, 90);
  for (const bad of [-1, NaN, Infinity]) assert.equal(vehicleTelemetry({ vitesse_kmh: bad, recorded_at: '2026-11-30T14:59:30Z' }, false, now).speed, null);
  assert.equal(odometerKm(-1), null);
  assert.equal(odometerKm(NaN), null);
});
