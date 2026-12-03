/**
 * The road a delivery truck still has to drive: from where it is now, through the stops left, in order.
 * Times are OSRM's car times x1.3 (a truck in town).
 * Computed here once for everyone who follows the delivery (customer site, app, back-office), by OSRM
 * (OpenStreetMap roads; ROUTING_URL, the public demo server by default — set your own for heavy use).
 *
 * A route is reused while the truck has moved less than 200 m and for at most 3 minutes, so pages that refresh
 * every 15 s do not ask the routing service each time. When it does not answer, callers get null and draw a
 * straight dashed line instead.
 */
import { haversineDistanceKm } from './geo.js';

const DEFAULT_URL = 'https://router.project-osrm.org';
const REUSE_METERS = 200;
const REUSE_MS = 3 * 60000;
const TIMEOUT_MS = 6000;
const MAX_CACHE = 300;
/** OSRM times are a car's; a loaded delivery truck in town is slower. */
const TRUCK_FACTOR = 1.3;

const cache = new Map(); // key: stops -> { from, at, route }
const round6 = (n) => Math.round(Number(n) * 1e6) / 1e6;
const valid = (p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));

export function resetRouteCache() {
  cache.clear();
}

/** OSRM's answer as { path: [[lat, lng], ...], distance_km, eta_minutes, legs: [{ distance_km, eta_minutes }] }. */
export function routeFromOsrm(body) {
  const r = body?.routes?.[0];
  const coords = r?.geometry?.coordinates;
  if (body?.code !== 'Ok' || !Array.isArray(coords) || coords.length < 2) return null;
  const km = (m) => Math.round((Number(m) || 0) / 100) / 10;
  const min = (s) => Math.max(1, Math.round(((Number(s) || 0) * TRUCK_FACTOR) / 60));
  return {
    path: coords.map(([lng, lat]) => [round6(lat), round6(lng)]),
    distance_km: km(r.distance),
    eta_minutes: min(r.duration),
    legs: (r.legs || []).map((l) => ({ distance_km: km(l.distance), eta_minutes: min(l.duration) })),
  };
}

/**
 * The driving route from `from` through `stops` ({lat, lng}), or null (no stop, no answer, bad points).
 * Options: fetchImpl and now, for tests; env for ROUTING_URL / ROUTING_DISABLED.
 */
export async function roadRoute(from, stops, { fetchImpl = globalThis.fetch, now = Date.now(), env = process.env } = {}) {
  const list = (stops || []).filter(valid);
  if (!valid(from) || !list.length || env.ROUTING_DISABLED === '1' || typeof fetchImpl !== 'function') return null;
  const key = list.map((s) => `${round6(s.lat)},${round6(s.lng)}`).join(';');
  const hit = cache.get(key);
  if (hit && now - hit.at < REUSE_MS && haversineDistanceKm(hit.from, from) * 1000 < REUSE_METERS) return hit.route;

  const base = String(env.ROUTING_URL || DEFAULT_URL).replace(/\/+$/, '');
  const coords = [from, ...list].map((p) => `${round6(p.lng)},${round6(p.lat)}`).join(';');
  const url = `${base}/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`;
  let route = null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    const res = await fetchImpl(url, { signal: ctrl.signal, headers: { 'User-Agent': 'BoukirDiamond-Delivery/1.0' } });
    clearTimeout(timer);
    if (res.ok) route = routeFromOsrm(await res.json());
  } catch {
    route = null;
  }
  // A failure is remembered too (for the same short time), so a down service is not asked every 15 s.
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
  cache.set(key, { from: { lat: Number(from.lat), lng: Number(from.lng) }, at: now, route });
  return route;
}
