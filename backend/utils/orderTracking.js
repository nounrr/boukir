/**
 * Where an online order's delivery is, for its customer.
 *
 * An order put in a delivery run travels in that run's vehicle. From the moment the run starts, the customer sees
 * the vehicle (GPS box or driver's phone), their own delivery point, and the road left between the two with the
 * time it takes (utils/roadRoute.js). Nothing is shown before the order leaves, after it is delivered, or when it
 * is sent by a carrier (our truck says nothing about that parcel). A position older than 15 minutes is still shown
 * as the last known one, marked not live, and gets no route.
 */
import { haversineDistanceKm } from './geo.js';
import { roadRoute } from './roadRoute.js';

const LIVE_MINUTES = 15;
/** Streets are not straight lines: the road is about 1.3 times the distance as the crow flies. */
const ROAD_FACTOR = 1.3;
/** Average speed of a delivery truck in town, stops included. */
const CITY_KMH = 25;

const round5 = (n) => Math.max(5, Math.round(n / 5) * 5);
/** "20 to 30 min" rather than a precise minute the estimate cannot promise. */
export function etaRange(minutes) {
  if (minutes <= 10) return [Math.max(1, minutes - 2), minutes + 3];
  return [round5(minutes * 0.8), round5(minutes * 1.25)];
}

/**
 * Distance to the delivery point and a rough arrival time; null without the order's coordinates.
 * Under 150 m the vehicle is "nearby" (it is at the door, or parking).
 */
export function arrivalEstimate(position, destination) {
  const km = position && destination ? haversineDistanceKm({ lat: position.latitude, lng: position.longitude }, destination) : null;
  if (km == null) return null;
  const road = km * ROAD_FACTOR;
  const minutes = Math.max(1, Math.round((road / CITY_KMH) * 60));
  const eta = minutes > 15 ? Math.round(minutes / 5) * 5 : minutes;
  return {
    distance_km: Math.round(road * 10) / 10,
    eta_minutes: eta,
    eta_range: etaRange(eta),
    nearby: km < 0.15,
  };
}

/**
 * A position is live when it is under 15 minutes old. Checked by the database clock (fresh) and by this server's own
 * clock: the GPS sync writes JavaScript dates and the database may run in another time zone, so either agreeing is
 * enough. A time a little in the future (clocks off by a few minutes) still counts as now.
 */
export function isLivePosition(p, now = Date.now()) {
  if (!p) return false;
  if (Number(p.fresh) === 1) return true;
  const t = p.recorded_at instanceof Date ? p.recorded_at.getTime() : Date.parse(String(p.recorded_at ?? ''));
  if (!Number.isFinite(t)) return false;
  const age = now - t;
  return age < LIVE_MINUTES * 60000 && age > -10 * 60000;
}

/** A last known position older than this gets no road: the truck may be anywhere. */
const ROUTE_MAX_AGE_MINUTES = 120;
export function routableAge(p, now = Date.now()) {
  if (!p) return false;
  const t = p.recorded_at instanceof Date ? p.recorded_at.getTime() : Date.parse(String(p.recorded_at ?? ''));
  return Number.isFinite(t) && now - t < ROUTE_MAX_AGE_MINUTES * 60000;
}

export function firstName(full) {
  const name = String(full ?? '').trim().split(/\s+/)[0];
  return name || null;
}

export async function orderTracking(db, orderId, destination = null, { route = roadRoute } = {}) {
  const [[queue]] = await db.query("SELECT * FROM delivery_queue WHERE bon_type = 'Ecommerce' AND bon_id = ? LIMIT 1", [orderId]);
  if (!queue) return { state: 'none' };
  if (queue.status === 'delivered') return { state: 'delivered' };
  if (queue.status !== 'in_progress' || !queue.run_id) return { state: 'waiting' };
  if (queue.delivery_mode === 'shipping') return { state: 'shipping', carrier: queue.carrier ?? null };
  const [[run]] = await db.query(
    "SELECT id, vehicule_id, vehicule_nom, chauffeur_nom, started_at FROM delivery_runs WHERE id = ? AND status = 'in_progress' LIMIT 1",
    [queue.run_id],
  );
  if (!run) return { state: 'waiting' };
  const [[p]] = await db.query(
    `SELECT latitude, longitude, vitesse_kmh, cap, recorded_at,
            recorded_at >= NOW() - INTERVAL ${LIVE_MINUTES} MINUTE AS fresh
       FROM vehicule_positions WHERE vehicule_id = ? LIMIT 1`,
    [run.vehicule_id],
  );
  const position = p
    ? {
        latitude: Number(p.latitude),
        longitude: Number(p.longitude),
        vitesse_kmh: p.vitesse_kmh == null ? null : Number(p.vitesse_kmh),
        cap: p.cap == null ? null : Number(p.cap),
        recorded_at: p.recorded_at,
        live: isLivePosition(p),
      }
    : null;
  // The road left, from where the truck is (or was last seen, under 2 hours ago) to this customer.
  const live = position && (position.live || routableAge(position)) ? position : null;
  const road = live && destination ? await route({ lat: live.latitude, lng: live.longitude }, [destination]).catch(() => null) : null;
  const estimate = arrivalEstimate(live, destination);
  const arrival = road && estimate
    ? { ...estimate, distance_km: road.distance_km, eta_minutes: road.eta_minutes, eta_range: etaRange(road.eta_minutes) }
    : estimate;
  return {
    state: 'on_the_way',
    started_at: run.started_at,
    vehicule: run.vehicule_nom ?? null,
    chauffeur: firstName(run.chauffeur_nom),
    position,
    destination: destination ? { lat: Number(destination.lat), lng: Number(destination.lng) } : null,
    route: road ? { path: road.path, distance_km: road.distance_km, eta_minutes: road.eta_minutes } : null,
    arrival,
  };
}
