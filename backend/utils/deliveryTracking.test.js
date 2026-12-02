import test from 'node:test';
process.env.ROUTING_DISABLED = '1'; // no routing service call from tests
import assert from 'node:assert/strict';
import express from 'express';
import {
  isShortMapsLink,
  itemIdFromToken,
  parseCoordinates,
  publicTracking,
  resolveMapsLink,
  runTracking,
  saveBonLocation,
  bonLocations,
  trackingToken,
  resetTrackingSchemaCache,
  parseDeliveryMode,
} from './deliveryTracking.js';
import { arrivalEstimate } from './orderTracking.js';
import { createPublicDeliveryTrackingRouter } from '../routes/deliveryTrackingPublic.js';
import { createDeliveryRouter } from '../routes/deliveryRuns.js';

const SECRET = 'x'.repeat(40);

test('coordinates are read from typed pairs and every usual Google Maps link', () => {
  assert.deepEqual(parseCoordinates('35.7595, -5.8340'), { lat: 35.7595, lng: -5.834 });
  assert.deepEqual(parseCoordinates('35.7595 -5.8340'), { lat: 35.7595, lng: -5.834 });
  assert.deepEqual(parseCoordinates({ lat: '35.1', lng: '-5.2' }), { lat: 35.1, lng: -5.2 });
  assert.deepEqual(parseCoordinates('https://www.google.com/maps/@35.7712,-5.8034,17z'), { lat: 35.7712, lng: -5.8034 });
  assert.deepEqual(parseCoordinates('https://www.google.com/maps?q=35.7712,-5.8034'), { lat: 35.7712, lng: -5.8034 });
  assert.deepEqual(parseCoordinates('https://www.google.com/maps/search/?api=1&query=35.7712%2C-5.8034'), { lat: 35.7712, lng: -5.8034 });
  assert.deepEqual(parseCoordinates('https://www.google.com/maps/dir/?api=1&destination=35.7712,-5.8034'), { lat: 35.7712, lng: -5.8034 });
  // The place's pin wins over the map's centre.
  assert.deepEqual(
    parseCoordinates('https://www.google.com/maps/place/Boukir/@35.70,-5.80,15z/data=!3m1!4b1!4m6!3m5!3d35.7654321!4d-5.8123456'),
    { lat: 35.7654321, lng: -5.8123456 },
  );
  for (const bad of ['', 'Tanger centre', '0,0', '95, 10', '10, 200', null, { lat: 'a', lng: 1 }]) assert.equal(parseCoordinates(bad), null);
});

test('short Google links are followed on Google hosts only', async () => {
  assert.equal(isShortMapsLink('https://maps.app.goo.gl/abc'), true);
  assert.equal(isShortMapsLink('https://evil.example/abc'), false);
  const hops = [];
  const fakeFetch = async (url) => {
    hops.push(url);
    const location = url.includes('goo.gl') ? 'https://www.google.com/maps/place/X/@35.5,-5.5,17z' : null;
    return { headers: { get: () => location } };
  };
  assert.deepEqual(await resolveMapsLink('https://maps.app.goo.gl/abc', fakeFetch), { lat: 35.5, lng: -5.5 });
  assert.equal(hops.length, 1);
  // A redirect off Google is not followed.
  const offsite = async () => ({ headers: { get: () => 'https://evil.example/next' } });
  assert.equal(await resolveMapsLink('https://maps.app.goo.gl/abc', offsite), null);
  assert.equal(await resolveMapsLink('https://evil.example/abc', fakeFetch), null);
});

test('remaining distance and time grow with the distance and say "nearby" at the door', () => {
  const dest = { lat: 35.7595, lng: -5.834 };
  const far = arrivalEstimate({ latitude: 35.7, longitude: -5.9 }, dest);
  const close = arrivalEstimate({ latitude: 35.758, longitude: -5.833 }, dest);
  assert.ok(far.distance_km > 9 && far.distance_km < 15, String(far.distance_km));
  assert.ok(far.eta_minutes > close.eta_minutes);
  assert.equal(close.nearby, false);
  assert.equal(arrivalEstimate({ latitude: 35.7595, longitude: -5.8341 }, dest).nearby, true);
  assert.equal(arrivalEstimate({ latitude: 35.7, longitude: -5.9 }, null), null);
});

test('tracking tokens are bound to one run item and cannot be forged', () => {
  const token = trackingToken(42, SECRET);
  assert.equal(itemIdFromToken(token, SECRET), 42);
  assert.equal(itemIdFromToken(token, 'y'.repeat(40)), null);
  assert.equal(itemIdFromToken(token.replace(/^42-/, '43-'), SECRET), null);
  for (const bad of ['', '42', '0-' + 'a'.repeat(43), '42-short', null]) assert.equal(itemIdFromToken(bad, SECRET), null);
});

/** A tiny fake MySQL: answers by matching the SQL text. */
function fakeDb(state) {
  const calls = [];
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (/CREATE TABLE/.test(sql)) return [[]];
      if (/TABLE_NAME = 'delivery_queue'/.test(sql)) return [[{ COLUMN_NAME: 'delivery_mode' }, { COLUMN_NAME: 'carrier' }]];
      if (/FROM delivery_run_items i\s+JOIN delivery_queue q ON q.id = i.queue_id\s+JOIN delivery_runs r/.test(sql)) {
        const item = state.items.find((i) => i.id === params[0]);
        if (!item) return [[]];
        const run = state.runs.find((r) => r.id === item.run_id);
        const q = state.queue.find((x) => x.id === item.queue_id);
        return [[{ id: item.id, outcome: item.outcome, bon_type: q.bon_type, bon_id: q.bon_id, numero: q.numero, delivery_mode: q.delivery_mode ?? 'own', carrier: q.carrier ?? null, run_id: run.id, status: run.status, vehicule_id: run.vehicule_id, vehicule_nom: run.vehicule_nom, chauffeur_nom: run.chauffeur_nom, started_at: run.started_at }]];
      }
      if (/FROM delivery_bon_locations/.test(sql)) return [state.locations.filter((l) => params.some((_, k) => k % 2 === 0 && params[k] === l.bon_type && params[k + 1] === l.bon_id))];
      if (/FROM ecommerce_orders WHERE id IN/.test(sql)) return [state.orders.filter((o) => params[0].includes(o.id))];
      if (/FROM vehicule_positions WHERE/.test(sql)) return [[state.position]];
      if (/FROM vehicule_positions_historique/.test(sql)) return [state.trail];
      if (/SELECT \* FROM delivery_runs WHERE id/.test(sql)) return [state.runs.filter((r) => r.id === params[0])];
      if (/FROM delivery_run_items i JOIN delivery_queue q/.test(sql)) {
        return [state.items.filter((i) => i.run_id === params[0]).map((i) => ({ ...state.queue.find((q) => q.id === i.queue_id), id: i.id, queue_id: i.queue_id, outcome: i.outcome }))];
      }
      if (/SELECT id FROM bons_sortie WHERE id/.test(sql)) return [[state.bons.includes(params[0]) ? { id: params[0] } : undefined].filter(Boolean)];
      if (/SELECT id FROM ecommerce_orders WHERE id/.test(sql)) return [state.orders.filter((o) => o.id === params[0])];
      if (/INSERT INTO delivery_bon_locations/.test(sql)) {
        state.locations = state.locations.filter((l) => !(l.bon_type === params[0] && l.bon_id === params[1]));
        state.locations.push({ bon_type: params[0], bon_id: params[1], latitude: params[2], longitude: params[3] });
        return [{ affectedRows: 1 }];
      }
      if (/UPDATE ecommerce_orders SET shipping_lat/.test(sql)) {
        Object.assign(state.orders.find((o) => o.id === params[2]), { shipping_lat: params[0], shipping_lng: params[1] });
        return [{ affectedRows: 1 }];
      }
      if (/adresse_livraison FROM/.test(sql)) return [[]];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
}

const catalog = [
  { type: 'Sortie', table: 'bons_sortie', cols: new Set(['id', 'livre']) },
  { type: 'Ecommerce', table: 'ecommerce_orders', cols: new Set(['id', 'shipping_lat', 'shipping_lng']) },
];

function scenario() {
  resetTrackingSchemaCache();
  return {
    runs: [
      { id: 1, status: 'in_progress', vehicule_id: 7, vehicule_nom: 'Camion A', chauffeur_nom: 'Karim Alaoui', started_at: '2026-12-01 08:00:00', ended_at: null },
      { id: 2, status: 'completed', vehicule_id: 8, vehicule_nom: 'Camion B', chauffeur_nom: null, started_at: '2026-11-30 08:00:00', ended_at: '2026-11-30 12:00:00' },
    ],
    queue: [
      { id: 10, bon_type: 'Sortie', bon_id: 5, numero: 'SOR05', contact_nom: 'Client A' },
      { id: 11, bon_type: 'Ecommerce', bon_id: 9, numero: 'ORD09', contact_nom: 'Client B' },
      { id: 12, bon_type: 'Sortie', bon_id: 6, numero: 'SOR06', contact_nom: 'Client C' },
    ],
    items: [
      { id: 100, run_id: 1, queue_id: 10, outcome: null },
      { id: 101, run_id: 1, queue_id: 11, outcome: 'delivered' },
      { id: 102, run_id: 2, queue_id: 12, outcome: 'delivered' },
    ],
    locations: [{ bon_type: 'Sortie', bon_id: 5, latitude: '35.7595000', longitude: '-5.8340000' }],
    orders: [{ id: 9, shipping_lat: '35.77', shipping_lng: '-5.80', delivery_method: 'delivery', shipping_address_line1: '1 rue X', shipping_city: 'Tanger' }],
    bons: [5, 6],
    position: { latitude: '35.7000000', longitude: '-5.9000000', vitesse_kmh: '40', cap: null, recorded_at: '2026-12-01 09:00:00', fresh: 1 },
    trail: [
      { latitude: '35.68', longitude: '-5.95', vitesse_kmh: '0', recorded_at: '2026-12-01 08:01:00' },
      { latitude: '35.70', longitude: '-5.90', vitesse_kmh: '40', recorded_at: '2026-12-01 09:00:00' },
    ],
  };
}

test('a bon without coordinates gets them saved; an online order keeps them in its own row', async () => {
  const state = scenario();
  const db = fakeDb(state);
  let found = await bonLocations(db, catalog, [{ bon_type: 'Sortie', bon_id: 6 }, { bon_type: 'Ecommerce', bon_id: 9 }]);
  assert.deepEqual(found['Sortie:6'], { lat: null, lng: null, address: null });
  assert.deepEqual(found['Ecommerce:9'], { lat: 35.77, lng: -5.8, address: '1 rue X, Tanger' });
  await saveBonLocation(db, catalog, { bon_type: 'Sortie', bon_id: 6 }, { lat: 35.1, lng: -5.1 }, 3);
  await saveBonLocation(db, catalog, { bon_type: 'Ecommerce', bon_id: 9 }, { lat: 35.2, lng: -5.2 }, 3);
  found = await bonLocations(db, catalog, [{ bon_type: 'Sortie', bon_id: 6 }, { bon_type: 'Ecommerce', bon_id: 9 }]);
  assert.equal(found['Sortie:6'].lat, 35.1);
  assert.equal(found['Ecommerce:9'].lat, 35.2);
  await assert.rejects(saveBonLocation(db, catalog, { bon_type: 'Sortie', bon_id: 999 }, { lat: 1, lng: 1 }, 3), /introuvable/);
});

test('the customer sees only their own bon, only while the run is in progress', async () => {
  const state = scenario();
  const db = fakeDb(state);
  const live = await publicTracking(db, trackingToken(100, SECRET), { catalog, secret: SECRET });
  assert.equal(live.state, 'on_the_way');
  assert.equal(live.numero, 'SOR05');
  assert.equal(live.chauffeur, 'Karim');
  assert.deepEqual(live.destination, { lat: 35.7595, lng: -5.834 });
  assert.ok(live.arrival.distance_km > 0 && live.arrival.eta_minutes > 0);
  // Nothing about the other bons or the truck's path.
  const text = JSON.stringify(live);
  for (const other of ['ORD09', 'SOR06', 'Client', 'trail', 'Alaoui']) assert.ok(!text.includes(other), other);

  // A bon already delivered, or a finished run: the link only says it is over.
  assert.deepEqual(await publicTracking(db, trackingToken(101, SECRET), { catalog, secret: SECRET }), { state: 'ended', numero: 'ORD09', delivered: true });
  assert.equal((await publicTracking(db, trackingToken(102, SECRET), { catalog, secret: SECRET })).state, 'ended');
  // A forged or unknown token is refused.
  await assert.rejects(publicTracking(db, trackingToken(100, 'z'.repeat(40)), { catalog, secret: SECRET }), (e) => e.status === 404);
  await assert.rejects(publicTracking(db, trackingToken(555, SECRET), { catalog, secret: SECRET }), (e) => e.status === 404);

  // A stale position is shown as last known, without an arrival estimate.
  state.position.fresh = 0;
  const stale = await publicTracking(db, trackingToken(100, SECRET), { catalog, secret: SECRET });
  assert.equal(stale.position.live, false);
  assert.equal(stale.arrival, null);
});

test('the direction sees the path since departure, remaining distance and the links of undelivered bons', async () => {
  const state = scenario();
  const db = fakeDb(state);
  const t = await runTracking(db, catalog, 1, { secret: SECRET });
  assert.equal(t.trail.length, 2);
  const historyCall = db.calls.find((c) => /vehicule_positions_historique/.test(c.sql));
  assert.deepEqual(historyCall.params, [7, '2026-12-01 08:00:00', null]);
  assert.equal(t.position.latitude, 35.7);
  const [open, done] = t.items;
  assert.ok(open.arrival.distance_km > 0);
  assert.equal(itemIdFromToken(open.tracking_token, SECRET), 100);
  assert.equal(done.tracking_token, null);
  assert.equal(done.arrival, null);
  // A finished run: whole path from departure to return, no live position, no links.
  const ended = await runTracking(db, catalog, 2, { secret: SECRET });
  assert.equal(ended.position, null);
  assert.equal(ended.items[0].tracking_token, null);
  await assert.rejects(runTracking(db, catalog, 404, { secret: SECRET }), (e) => e.status === 404);
});

test('public tracking route answers without login and refuses bad tokens', async () => {
  const state = scenario();
  const db = fakeDb(state);
  // deliveryCatalog reads information_schema: give it the two tables.
  const original = db.query.bind(db);
  db.query = async (sql, params) => {
    if (/information_schema\.COLUMNS/.test(sql) && !/delivery_queue/.test(sql)) {
      return [[...['id', 'livre'].map((c) => ({ TABLE_NAME: 'bons_sortie', COLUMN_NAME: c })), ...['id', 'shipping_lat', 'shipping_lng'].map((c) => ({ TABLE_NAME: 'ecommerce_orders', COLUMN_NAME: c }))]];
    }
    return original(sql, params);
  };
  const app = express();
  app.use('/t', createPublicDeliveryTrackingRouter(db, { secret: SECRET }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const base = `http://127.0.0.1:${server.address().port}/t/`;
    const ok = await fetch(base + trackingToken(100, SECRET));
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.equal((await ok.json()).state, 'on_the_way');
    assert.equal((await fetch(base + 'nope')).status, 404);
    assert.equal((await fetch(base + trackingToken(100, 'q'.repeat(40)))).status, 404);
  } finally {
    server.close();
  }
});

test('the location route refuses text without coordinates and saves a pasted link', async () => {
  const state = scenario();
  const db = fakeDb(state);
  const original = db.query.bind(db);
  db.query = async (sql, params) => {
    if (/information_schema\.COLUMNS/.test(sql) && !/delivery_queue/.test(sql)) return [[{ TABLE_NAME: 'bons_sortie', COLUMN_NAME: 'id' }, { TABLE_NAME: 'bons_sortie', COLUMN_NAME: 'adresse_livraison' }]];
    if (/delivery_access|FROM employees WHERE id = \?/.test(sql)) return [[{ id: 1, role: 'PDG', employee_id: 1 }]];
    if (/^\s*(CREATE TABLE|SELECT COUNT\(\*\) AS strict)/.test(sql)) return [[{ strict: 0 }]];
    return original(sql, params);
  };
  const app = express();
  app.use(express.json());
  app.use('/d', createDeliveryRouter(db, (req, _res, next) => { req.user = { id: 1, role: 'PDG' }; next(); }, { resolveLink: async (t) => parseCoordinates(t), trackingSecret: SECRET }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const put = (body) => fetch(`http://127.0.0.1:${server.address().port}/d/locations`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await put({ bon_type: 'Sortie', bon_id: 6, text: 'Tanger centre' })).status, 400);
    assert.equal((await put({ bon_type: 'Sortie', bon_id: 6, lat: 200, lng: 1 })).status, 400);
    const saved = await put({ bon_type: 'Sortie', bon_id: 6, text: 'https://www.google.com/maps/@35.71,-5.81,17z' });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { lat: 35.71, lng: -5.81 });
    assert.equal(state.locations.find((l) => l.bon_id === 6).latitude, 35.71);
  } finally {
    server.close();
  }
});

test('a bon is delivered by our truck unless a carrier is chosen', () => {
  assert.deepEqual(parseDeliveryMode({}), { delivery_mode: 'own', carrier: null });
  assert.deepEqual(parseDeliveryMode({ delivery_mode: 'own', carrier: 'CTM' }), { delivery_mode: 'own', carrier: null });
  assert.deepEqual(parseDeliveryMode({ delivery_mode: 'shipping', carrier: '  CTM   Messagerie ' }), { delivery_mode: 'shipping', carrier: 'CTM Messagerie' });
  assert.deepEqual(parseDeliveryMode({ delivery_mode: 'shipping' }), { delivery_mode: 'shipping', carrier: null });
  assert.throws(() => parseDeliveryMode({ delivery_mode: 'drone' }), /Mode de livraison invalide/);
  assert.throws(() => parseDeliveryMode({ delivery_mode: 'shipping', carrier: 'x'.repeat(101) }), /trop long/);
});

test('a shipped bon shows no truck to its customer and gets no tracking link', async () => {
  const state = scenario();
  state.queue[0].delivery_mode = 'shipping';
  state.queue[0].carrier = 'CTM';
  const db = fakeDb(state);
  assert.deepEqual(await publicTracking(db, trackingToken(100, SECRET), { catalog, secret: SECRET }), { state: 'shipping', numero: 'SOR05', carrier: 'CTM' });
  const t = await runTracking(db, catalog, 1, { secret: SECRET });
  assert.equal(t.items[0].delivery_mode, 'shipping');
  assert.equal(t.items[0].carrier, 'CTM');
  assert.equal(t.items[0].tracking_token, null);
  assert.equal(t.items[0].arrival, null);
});

test("a signed-in customer sees each of their own bons on its way, any bon type, and nobody else's", async () => {
  const { customerDeliveries, resetTrackingSchemaCache } = await import('./deliveryTracking.js');
  resetTrackingSchemaCache();
  const catalog = [
    { type: 'Ecommerce', table: 'ecommerce_orders', cols: new Set(['id', 'user_id', 'shipping_lat', 'shipping_lng']) },
    { type: 'Sortie', table: 'bons_sortie', cols: new Set(['id', 'client_id']) },
    { type: 'Charge', table: 'bons_charge', cols: new Set(['id']) },
  ];
  const run = { vehicule_id: 3, vehicule_nom: 'Camion 1', chauffeur_nom: 'Ali Driver', started_at: '2026-12-02 09:00:00', started_minutes: 5 };
  const rows = [
    { item_id: 1, bon_type: 'Sortie', bon_id: 4, numero: 'SOR04', delivery_mode: 'own', ...run },
    { item_id: 2, bon_type: 'Sortie', bon_id: 5, numero: 'SOR05', delivery_mode: 'own', ...run },
    { item_id: 3, bon_type: 'Ecommerce', bon_id: 9, numero: 'BD-9', delivery_mode: 'shipping', carrier: 'Amana', ...run },
    { item_id: 4, bon_type: 'Charge', bon_id: 1, numero: 'CHG01', delivery_mode: 'own', ...run },
  ];
  const asked = [];
  const db = {
    query: async (sql, params) => {
      if (/information_schema/.test(sql)) return [[{ COLUMN_NAME: 'delivery_mode' }, { COLUMN_NAME: 'carrier' }]];
      if (/FROM delivery_queue q/.test(sql)) return [rows];
      if (/FROM bons_sortie WHERE id IN/.test(sql)) { asked.push(params); return [[{ id: 4 }]]; }
      if (/FROM ecommerce_orders WHERE id IN \(\?\) AND user_id/.test(sql)) return [[{ id: 9 }]];
      if (/FROM delivery_bon_locations/.test(sql)) return [[{ bon_type: 'Sortie', bon_id: 4, latitude: '35.7680', longitude: '-5.8105' }]];
      if (/FROM vehicule_positions/.test(sql)) return [[{ latitude: '35.75', longitude: '-5.84', vitesse_kmh: 30, cap: 0, recorded_at: '2026-12-02 09:04:00', fresh: 1 }]];
      return [[]];
    },
  };
  const route = async () => ({ path: [[35.75, -5.84], [35.768, -5.8105]], distance_km: 2.9, eta_minutes: 9, legs: [] });
  const list = await customerDeliveries(db, catalog, 77, { route });
  assert.deepEqual(asked[0], [[4, 5], 77]);
  assert.deepEqual(list.map((d) => [d.key, d.state]), [['Sortie:4', 'on_the_way'], ['Ecommerce:9', 'shipping']]);
  assert.equal(list[0].numero, 'SOR04');
  assert.deepEqual(list[0].destination, { lat: 35.768, lng: -5.8105 });
  assert.equal(list[0].route.distance_km, 2.9);
  assert.equal(list[0].arrival.eta_minutes, 9);
  assert.equal(list[0].chauffeur, 'Ali');
  assert.equal(list[1].order_id, 9);
  assert.deepEqual(await customerDeliveries(db, catalog, null, { route }), []);
});
