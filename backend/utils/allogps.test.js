import assert from 'node:assert/strict';
import test from 'node:test';
process.env.ROUTING_DISABLED = '1'; // no routing service call from tests
import { createAllogpsClient, detailsFrom, plateKey, positionFrom, tokenFrom, vehiclesFrom } from './allogps.js';
import { autoLinks } from './gpsSync.js';

test('AlloGPS: the token is found wherever the login answer puts it', () => {
  assert.equal(tokenFrom({ token: 'a.b.c' }), 'a.b.c');
  assert.equal(tokenFrom({ data: { accessToken: 'x.y.z' } }), 'x.y.z');
  assert.equal(tokenFrom({ message: 'ok' }), null);
});

test('AlloGPS: vehicles are read from agencies, with their key, name and plate', () => {
  const list = { agencies: [
    { name: 'Tanger', vehicles: [{ key: '02c750be', name: 'Camion 1', plate: '12345-A-6' }, { id: 'ff01', matricule: '777 | B | 1' }] },
    { agence: 'Tetouan', cars: [{ imei: '3569', label: 'Fourgon' }] },
  ] };
  assert.deepEqual(vehiclesFrom(list), [
    { key: '02c750be', name: 'Camion 1', plate: '12345-A-6', agency: 'Tanger' },
    { key: 'ff01', name: null, plate: '777 | B | 1', agency: 'Tanger' },
    { key: '3569', name: 'Fourgon', plate: null, agency: 'Tetouan' },
  ]);
});

test('AlloGPS: a position is read whatever the field names, the latest point wins, (0,0) is ignored', () => {
  const { extra, ...core } = positionFrom({ data: { lat: '35.7595', lng: '-5.8340', speed: 42, angle: 90, gps_time: '2026-11-26 10:00:00', ignition: 1, odometer: 123456, address: 'Route de Tétouan', battery: '12.6' } });
  assert.deepEqual(core, { latitude: 35.7595, longitude: -5.834, vitesse_kmh: 42, cap: 90, recorded_at: new Date('2026-11-26T10:00:00'), contact: true });
  assert.equal(extra.kilometrage_km, 123456);
  assert.equal(extra.adresse, 'Route de Tétouan');
  assert.equal(extra.batterie_v, 12.6);
  assert.equal(extra.carburant, null);
  const latest = positionFrom([{ latitude: 35.1, longitude: -5.1, timestamp: 1795000000 }, { latitude: 35.2, longitude: -5.2, timestamp: 1795000600 }]);
  assert.equal(latest.latitude, 35.2);
  assert.equal(positionFrom({ lat: 0, lng: 0 }), null);
  assert.equal(positionFrom({ message: 'no data' }), null);
});

test('AlloGPS: our vehicles are linked by plate, each box to one vehicle only', () => {
  assert.equal(plateKey('12345-A-6'), plateKey('12345 | a | 6'));
  const ours = [{ id: 1, immatriculation: '12345-A-6', gps_key: null }, { id: 2, immatriculation: '99999-B-1', gps_key: null }, { id: 3, immatriculation: '777-B-1', gps_key: 'ff01' }];
  const gps = [{ key: '02c7', name: 'Camion', plate: '12345 A 6' }, { key: 'ff01', name: '777 B 1', plate: null }];
  assert.deepEqual(autoLinks(ours, gps), [{ vehicule_id: 1, gps_key: '02c7' }]);
});

test('AlloGPS: the client logs in, sends the token, and logs in again when it is refused', async () => {
  const calls = [];
  let logins = 0;
  const http = {
    post: async (url) => { calls.push(`POST ${url}`); logins += 1; return { data: { token: `t${logins}` } }; },
    get: async (url, { headers }) => {
      calls.push(`GET ${url} ${headers.Authorization}`);
      if (headers.Authorization === 'Bearer t1') throw Object.assign(new Error('expired'), { response: { status: 401 } });
      return { data: { lat: 35.7, lng: -5.8 } };
    },
  };
  const client = createAllogpsClient({ ALLOGPS_BASE_URL: 'https://gps.test:5556/', ALLOGPS_ACCOUNT_ID: 'BDC_1', ALLOGPS_EMAIL: 'a', ALLOGPS_PASSWORD: 'b' }, http);
  const p = await client.position('abc');
  assert.equal(p.latitude, 35.7);
  assert.deepEqual(calls, ['POST https://gps.test:5556/auth/login', 'GET https://gps.test:5556/gps/abc Bearer t1', 'POST https://gps.test:5556/auth/login', 'GET https://gps.test:5556/gps/abc Bearer t2']);
});

test('order tracking: the vehicle, the delivery point and the road left are shown as soon as the run starts', async () => {
  const { orderTracking, firstName } = await import('./orderTracking.js');
  const fake = (queue, run, pos) => ({ query: async (sql) => (/delivery_queue/.test(sql) ? [[queue].filter(Boolean)] : /delivery_runs/.test(sql) ? [[run].filter(Boolean)] : [[pos].filter(Boolean)]) });
  assert.deepEqual(await orderTracking(fake(null), 1), { state: 'none' });
  assert.deepEqual(await orderTracking(fake({ status: 'waiting' }), 1), { state: 'waiting' });
  assert.deepEqual(await orderTracking(fake({ status: 'delivered' }), 1), { state: 'delivered' });
  assert.deepEqual(await orderTracking(fake({ status: 'in_progress', run_id: 7, delivery_mode: 'shipping', carrier: 'CTM' }), 1), { state: 'shipping', carrier: 'CTM' });
  const run = { id: 7, vehicule_id: 3, vehicule_nom: 'Camion 1', chauffeur_nom: 'Karim El Amrani', started_at: 'x' };
  const pos = { latitude: '35.7', longitude: '-5.8', vitesse_kmh: '30', cap: null, recorded_at: 'y', fresh: 1 };
  const asked = [];
  const route = async (from, stops) => (asked.push([from, stops]), { path: [[35.7, -5.8], [35.75, -5.82]], distance_km: 9.4, eta_minutes: 17, legs: [] });
  // Far away (about 8 km): shown at once, with the road left and the time it takes.
  const far = await orderTracking(fake({ status: 'in_progress', run_id: 7 }, run, pos), 1, { lat: 35.76, lng: -5.83 }, { route });
  assert.equal(far.state, 'on_the_way');
  assert.equal(far.chauffeur, 'Karim');
  assert.equal(far.position.latitude, 35.7);
  assert.equal(far.position.live, true);
  assert.deepEqual(far.destination, { lat: 35.76, lng: -5.83 });
  assert.equal(far.route.distance_km, 9.4);
  assert.equal(far.arrival.eta_minutes, 17);
  assert.deepEqual(asked[0], [{ lat: 35.7, lng: -5.8 }, [{ lat: 35.76, lng: -5.83 }]]);
  // No answer from the routing service: still the truck and an estimate.
  const noRoad = await orderTracking(fake({ status: 'in_progress', run_id: 7 }, run, pos), 1, { lat: 35.76, lng: -5.83 }, { route: async () => null });
  assert.equal(noRoad.route, null);
  assert.ok(noRoad.arrival.distance_km > 5);
  // The database clock says "old" but the position is 4 minutes old by ours (time zones differ): live, with its road.
  const tz = await orderTracking(fake({ status: 'in_progress', run_id: 7 }, run, { ...pos, fresh: 0, recorded_at: new Date(Date.now() - 4 * 60000) }), 1, { lat: 35.76, lng: -5.83 }, { route });
  assert.equal(tz.position.live, true);
  assert.equal(tz.route.distance_km, 9.4);
  // 30 minutes old: the last known position, still with the road and a time from there.
  const old = await orderTracking(fake({ status: 'in_progress', run_id: 7 }, run, { ...pos, fresh: 0, recorded_at: new Date(Date.now() - 30 * 60000) }), 1, { lat: 35.76, lng: -5.83 }, { route });
  assert.equal(old.position.live, false);
  assert.equal(old.route.distance_km, 9.4);
  assert.equal(old.arrival.eta_minutes, 17);
  // 3 hours old: shown, but no road (the truck may be anywhere).
  const stale = await orderTracking(fake({ status: 'in_progress', run_id: 7 }, run, { ...pos, fresh: 0, recorded_at: new Date(Date.now() - 180 * 60000) }), 1, { lat: 35.76, lng: -5.83 }, { route });
  assert.equal(stale.position.live, false);
  assert.equal(stale.route, null);
  assert.equal(stale.arrival, null);
  assert.equal(firstName('  '), null);
});

test('order tracking: distance and arrival time to the delivery point', async () => {
  const { arrivalEstimate } = await import('./orderTracking.js');
  assert.equal(arrivalEstimate(null, { lat: 1, lng: 1 }), null);
  assert.equal(arrivalEstimate({ latitude: 35.76, longitude: -5.81 }, null), null);
  const far = arrivalEstimate({ latitude: 35.7672, longitude: -5.8102 }, { lat: 35.7395, lng: -5.8902 });
  assert.ok(far.distance_km > 8 && far.distance_km < 11, String(far.distance_km));
  assert.equal(far.eta_minutes % 5, 0);
  assert.equal(far.nearby, false);
  assert.deepEqual(arrivalEstimate({ latitude: 35.7672, longitude: -5.8102 }, { lat: 35.7675, lng: -5.8103 }), { distance_km: 0, eta_minutes: 1, eta_range: [1, 4], nearby: true });
  assert.deepEqual(far.eta_range, [far.eta_minutes >= 20 ? Math.max(5, Math.round((far.eta_minutes * 0.8) / 5) * 5) : 0, Math.max(5, Math.round((far.eta_minutes * 1.25) / 5) * 5)]);
});

test('delivery alerts: departure for every bon type, one "arriving" alert when close', async () => {
  const { notifyDeparture, checkArrivals, deliveryMessage } = await import('./deliveryAlerts.js');
  const { resetTrackingSchemaCache } = await import('./deliveryTracking.js');
  resetTrackingSchemaCache();
  const sent = [];
  const notify = async (id, msg) => sent.push([id, msg.title, msg.body, msg.href]);
  const localeOf = async () => 'fr';
  // An online order (its account, its checkout point), a bon de sortie (its client, a point set by the team) and a
  // parcel sent by a carrier (no alert).
  const queue = [
    { queue_id: 5, near_notified_at: null, bon_type: 'Ecommerce', bon_id: 9, numero: 'BD-9', delivery_mode: 'own' },
    { queue_id: 6, near_notified_at: null, bon_type: 'Sortie', bon_id: 4, numero: 'SOR04', delivery_mode: 'own' },
    { queue_id: 7, near_notified_at: null, bon_type: 'Sortie', bon_id: 8, numero: 'SOR08', delivery_mode: 'shipping' },
  ];
  const columns = [
    ...['id', 'order_number', 'user_id', 'shipping_lat', 'shipping_lng'].map((c) => ({ TABLE_NAME: 'ecommerce_orders', COLUMN_NAME: c })),
    ...['id', 'numero', 'client_id'].map((c) => ({ TABLE_NAME: 'bons_sortie', COLUMN_NAME: c })),
  ];
  let marked = 0;
  const db = {
    query: async (sql) => {
      if (/TABLE_NAME, COLUMN_NAME/.test(sql)) return [columns];
      if (/COUNT\(\*\) AS n/.test(sql)) return [[{ n: 1 }]];
      if (/information_schema/.test(sql)) return [[{ COLUMN_NAME: 'delivery_mode' }, { COLUMN_NAME: 'carrier' }]];
      if (/UPDATE delivery_queue/.test(sql)) return [{ affectedRows: marked++ < 2 ? 1 : 0 }];
      if (/FROM delivery_queue/.test(sql)) return [queue];
      if (/user_id AS contact_id/.test(sql)) return [[{ id: 9, contact_id: 42 }]];
      if (/client_id AS contact_id/.test(sql)) return [[{ id: 4, contact_id: 77 }]];
      if (/FROM ecommerce_orders/.test(sql)) return [[{ id: 9, shipping_lat: '35.7672', shipping_lng: '-5.8102', delivery_method: 'delivery' }]];
      if (/FROM delivery_bon_locations/.test(sql)) return [[{ bon_type: 'Sortie', bon_id: 4, latitude: '35.7680', longitude: '-5.8105' }]];
      return [[]];
    },
  };
  assert.equal(await notifyDeparture(1, { db, notify, localeOf }), 2);
  assert.deepEqual(sent[0], [42, 'Votre commande est en route', "La commande BD-9 vient de partir. Suivez le camion en direct sur le site ou dans l'app.", '/orders/9']);
  // The bon de sortie's client is told too; the tap opens their live deliveries.
  assert.deepEqual([sent[1][0], sent[1][3]], [77, '/deliveries']);
  sent.length = 0;
  // Far away: nothing. Close: one alert each; the same position again: no second alert.
  assert.equal(await checkArrivals(3, { latitude: 35.9, longitude: -5.5 }, { db, notify, localeOf }), 0);
  assert.equal(await checkArrivals(3, { latitude: 35.7690, longitude: -5.8110 }, { db, notify, localeOf }), 2);
  assert.equal(await checkArrivals(3, { latitude: 35.7690, longitude: -5.8110 }, { db, notify, localeOf }), 0);
  assert.match(sent[0][2], /BD-9 : arrivée dans ~1 min/);
  assert.equal(deliveryMessage({ kind: 'arriving', number: 'X', minutes: 4, locale: 'ar' }).title, 'السائق يقترب');
});

test('AlloGPS: every value of an answer is listed, the last point of a list, never a token', () => {
  const details = detailsFrom({ token: 'abc', data: { speed: 42, sensors: { fuel: 30 }, points: [{ lat: 1 }, { lat: 2 }] } });
  assert.deepEqual(details, [
    { champ: 'data.speed', valeur: '42' },
    { champ: 'data.sensors.fuel', valeur: '30' },
    { champ: 'data.points.lat', valeur: '2' },
  ]);
});

test('AlloGPS: a server process that does not read AlloGPS shows the reading saved by the one that does', async () => {
  const { currentGpsState } = await import('./gpsSync.js');
  const saved = { lastSyncAt: '2026-11-26T10:00:00.000Z', lastError: null, vehicles: [{ key: 'A1', name: 'Camion' }], live: { A1: { position: { latitude: 35.7 } } }, updated: 1 };
  const db = { query: async (sql) => (/FROM gps_etat/.test(sql) ? [[{ data: JSON.stringify(saved) }]] : [[{ n: 1 }]]) };
  const state = await currentGpsState(db, Date.parse('2026-11-26T10:00:30Z'));
  assert.equal(state.vehicles[0].name, 'Camion');
  assert.equal(state.live.A1.position.latitude, 35.7);
  assert.ok(state.lastSyncAt instanceof Date);
});

test('AlloGPS: provider TLS name is scoped to login, requests and auth retry with verification enabled', async () => {
  const configs = [];
  let count = 0;
  const http = {
    post: async (_url, _body, config) => { configs.push(config); return { data: { token: 'token' } }; },
    get: async (_url, config) => {
      configs.push(config);
      if (++count === 1) throw Object.assign(new Error('expired'), { response: { status: 401 } });
      return { data: [] };
    },
  };
  const before = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  const client = createAllogpsClient({ ALLOGPS_BASE_URL: 'https://gps.test:5556', ALLOGPS_ACCOUNT_ID: 'account', ALLOGPS_TLS_SERVERNAME: 'certificate.gps.test' }, http);
  await client.listRaw();
  assert.equal(configs.length, 4);
  const agent = configs[0].httpsAgent;
  for (const config of configs) {
    assert.equal(config.httpsAgent, agent);
    assert.equal(config.httpsAgent.options.servername, 'certificate.gps.test');
    assert.equal(config.httpsAgent.options.rejectUnauthorized, true);
  }
  assert.equal(process.env.NODE_TLS_REJECT_UNAUTHORIZED, before);
  agent.destroy();
});

test('AlloGPS: default transport retains normal HTTPS hostname verification', async () => {
  const configs = [];
  const http = {
    post: async (_url, _body, config) => { configs.push(config); return { data: { token: 'token' } }; },
    get: async (_url, config) => { configs.push(config); return { data: [] }; },
  };
  await createAllogpsClient({ ALLOGPS_BASE_URL: 'https://gps.test', ALLOGPS_ACCOUNT_ID: 'account' }, http).listRaw();
  assert.equal(configs.length, 2);
  for (const config of configs) assert.equal(config.httpsAgent, undefined);
});
