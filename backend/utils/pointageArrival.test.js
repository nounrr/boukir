import test from 'node:test';
import assert from 'node:assert/strict';
import { arrivalDelay, isArrivalTime } from './pointageArrival.js';
import { getPointageArrivalSettings, savePointageArrivalSettings, POINTAGE_ARRIVAL_KEY } from './pointageArrivalSettings.js';
import { summarizePresenceDay } from './pointageDaily.js';

test('arrival before or exactly at 07:30 is on time, later arrivals are late', () => {
  for (const arrival of ['07:00:00', '07:30', '07:30:00', null, 'bad', '24:00:00']) {
    assert.deepEqual(arrivalDelay(arrival), { en_retard: false, retard_minutes: 0 });
  }
  assert.deepEqual(arrivalDelay('07:30:01'), { en_retard: true, retard_minutes: 1 });
  assert.deepEqual(arrivalDelay('08:45:00'), { en_retard: true, retard_minutes: 75 });
  assert.deepEqual(arrivalDelay('08:45:00', '09:00'), { en_retard: false, retard_minutes: 0 });
  assert.deepEqual(arrivalDelay('00:01:00', '00:00'), { en_retard: true, retard_minutes: 1 });
  for (const value of ['24:00', '7:30', '07:60', '07:30:00', null, 730]) assert.equal(isArrivalTime(value), false);
});

test('only the first actual entry determines delay; completion and rescans preserve it', () => {
  const day = '2026-11-20';
  const event = (id, direction, local_time) => ({ id, direction, local_time, occurred_at_utc: `${day}T${local_time}Z` });
  const late = [event(2, 'entree', '09:00:00'), event(3, 'sortie', '17:00:00'), event(1, 'entree', '07:45:00')];
  const summary = summarizePresenceDay(late, day, day, new Date(`${day}T18:00:00Z`));
  assert.equal(summary.statut, 'termine');
  assert.equal(summary.retard_minutes, 15);
  assert.equal(summary.en_retard, true);
  assert.equal(summarizePresenceDay(late, day, day, undefined, '08:00').en_retard, false);
  assert.equal(summarizePresenceDay([event(1, 'sortie', '09:00:00')], day, day).en_retard, false);
});

test('arrival setting defaults to 07:30 and persists a validated time under its own key', async () => {
  let stored = null;
  const writes = [];
  const db = { query: async (sql, params) => {
    if (sql.startsWith('SELECT')) return [stored == null ? [] : [{ setting_value: stored }]];
    if (sql.startsWith('INSERT')) { writes.push(params); stored = params[1]; }
    return [[]];
  } };
  assert.deepEqual(await getPointageArrivalSettings(db), { heure_entree_reference: '07:30' });
  assert.equal(writes.length, 0);
  await savePointageArrivalSettings({ heure_entree_reference: '08:10', device_key: 'ignored' }, db);
  assert.deepEqual(await getPointageArrivalSettings(db), { heure_entree_reference: '08:10' });
  assert.equal(writes[0][0], POINTAGE_ARRIVAL_KEY);
  assert.deepEqual(JSON.parse(writes[0][1]), { heure_entree_reference: '08:10' });
  for (const value of ['bad', '24:00', '7:30', '', null, ['07:30']]) {
    await assert.rejects(savePointageArrivalSettings({ heure_entree_reference: value }, db), error => error.status === 400);
  }
  assert.equal(writes.length, 1);
  stored = '{broken';
  assert.equal((await getPointageArrivalSettings(db)).heure_entree_reference, '07:30');
});

test('HTTP settings enforce PDG access and daily delay filters use the persisted time', async t => {
  const { default: express } = await import('express');
  const { createPointageRouters } = await import('../routes/pointage.js');
  const { pointageLocalDay } = await import('./pointageRequirements.js');
  const day = pointageLocalDay(new Date(Date.now() - 86400000));
  let stored = null, writes = 0;
  const event = (id, employe_id, direction, time) => ({ id, employe_id, direction, local_date: day,
    local_time: time, occurred_at_utc: `${day}T${time}Z` });
  const db = { query: async (sql, params) => {
    if (sql.startsWith('SHOW')) return [[{ Field: 'pointage_obligatoire' }, { Field: 'acces_gestion_absences' }, { Field: 'acces_statistiques_absences' }]];
    if (sql.startsWith('SELECT setting_value')) return [stored == null ? [] : [{ setting_value: stored }]];
    if (sql.startsWith('INSERT INTO app_settings')) { writes++; stored = params[1]; return [[]]; }
    if (sql.includes('FROM employees') && sql.includes('DATE_FORMAT(date_embauche'))
      return [[1, 2].map(id => ({ id, nom_complet: `Employee ${id}`, cin: `TEST${id}`, pointage_obligatoire: 0 }))];
    if (sql.includes('FROM pointage_events p')) return [[event(1, 1, 'entree', '07:45:00'), event(2, 1, 'sortie', '17:00:00'), event(3, 2, 'entree', '07:20:00')]];
    return [[]];
  } };
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    if (req.headers['x-role']) req.user = { id: 1, role: req.headers['x-role'], acces_gestion_absences: 1, _currentUserValidated: true };
    next();
  });
  app.use('/pointage', createPointageRouters(db, () => ({ timezone: 'Africa/Casablanca' })).admin);
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${server.address().port}/pointage`;
  const headers = { 'x-role': 'PDG', 'Content-Type': 'application/json' };
  const body = JSON.stringify({ heure_entree_reference: '08:15' });
  assert.equal((await fetch(`${url}/arrival-settings`)).status, 401);
  assert.equal((await fetch(`${url}/arrival-settings`, { method: 'PUT', headers: { ...headers, 'x-role': 'Manager' }, body })).status, 403);
  assert.equal(writes, 0);
  const daily = async status => (await fetch(`${url}/daily?month=${day.slice(0, 7)}${status ? '&status=' + status : ''}`, { headers })).json();
  const late = await daily('retard');
  assert.equal(late.heure_entree_reference, '07:30');
  assert.equal(late.data.length, 1); assert.equal(late.data[0].statut, 'termine');
  assert.equal(late.data[0].retard_minutes, 15); assert.equal(late.summary.retards, 1);
  assert.equal((await fetch(`${url}/arrival-settings`, { method: 'PUT', headers, body: JSON.stringify({ heure_entree_reference: '25:00' }) })).status, 400);
  assert.equal(writes, 0);
  assert.equal((await fetch(`${url}/arrival-settings`, { method: 'PUT', headers, body })).status, 200);
  assert.equal((await (await fetch(`${url}/arrival-settings`, { headers })).json()).heure_entree_reference, '08:15');
  assert.equal((await daily('retard')).data.length, 0);
  assert.equal((await daily()).summary.retards, 0);
  assert.equal(writes, 1);
});
