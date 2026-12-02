import test from 'node:test';
import assert from 'node:assert/strict';
import { resetRouteCache, roadRoute, routeFromOsrm } from './roadRoute.js';

const osrm = (coords, legs) => ({ code: 'Ok', routes: [{ distance: 5432, duration: 610, geometry: { coordinates: coords }, legs }] });

test('road route: OSRM answer read as lat/lng path, km and minutes, legs kept', () => {
  const r = routeFromOsrm(osrm([[-5.83, 35.75], [-5.82, 35.76]], [{ distance: 2000, duration: 200 }, { distance: 3432, duration: 410 }]));
  assert.deepEqual(r.path, [[35.75, -5.83], [35.76, -5.82]]);
  assert.equal(r.distance_km, 5.4);
  assert.equal(r.eta_minutes, 13); // 610 s x1.3 (truck)
  assert.deepEqual(r.legs, [{ distance_km: 2, eta_minutes: 4 }, { distance_km: 3.4, eta_minutes: 9 }]);
  assert.equal(routeFromOsrm({ code: 'NoRoute' }), null);
});

test('road route: asked once, reused while the truck has moved less than 200 m for 3 min, failures give null', async () => {
  resetRouteCache();
  const urls = [];
  const fetchImpl = async (url) => (urls.push(url), { ok: true, json: async () => osrm([[-5.83, 35.75], [-5.82, 35.76]], [{ distance: 5432, duration: 610 }]) });
  const env = { ROUTING_URL: 'https://osrm.test/' };
  const stop = [{ lat: 35.76, lng: -5.82 }];
  const a = await roadRoute({ lat: 35.75, lng: -5.83 }, stop, { fetchImpl, env, now: 0 });
  assert.equal(a.distance_km, 5.4);
  assert.equal(urls[0], 'https://osrm.test/route/v1/driving/-5.83,35.75;-5.82,35.76?overview=full&geometries=geojson&steps=false');
  await roadRoute({ lat: 35.7505, lng: -5.83 }, stop, { fetchImpl, env, now: 60000 }); // ~55 m, 1 min: reused
  assert.equal(urls.length, 1);
  await roadRoute({ lat: 35.755, lng: -5.83 }, stop, { fetchImpl, env, now: 70000 }); // ~550 m: asked again
  await roadRoute({ lat: 35.755, lng: -5.83 }, stop, { fetchImpl, env, now: 70000 + 4 * 60000 }); // 4 min later: asked again
  assert.equal(urls.length, 3);
  resetRouteCache();
  assert.equal(await roadRoute({ lat: 35.75, lng: -5.83 }, stop, { fetchImpl: async () => { throw new Error('down'); }, env, now: 0 }), null);
  assert.equal(await roadRoute({ lat: 35.75, lng: -5.83 }, [], { fetchImpl, env }), null);
  assert.equal(await roadRoute({ lat: 35.75, lng: -5.83 }, stop, { fetchImpl, env: { ROUTING_DISABLED: '1' } }), null);
});
