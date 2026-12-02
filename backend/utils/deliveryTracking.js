/**
 * Livraisons : point de livraison de chaque bon, suivi du camion par la direction et lien de suivi pour le client.
 *
 *  - Point de livraison : les commandes en ligne gardent le leur dans ecommerce_orders (shipping_lat / shipping_lng) ;
 *    les autres bons (et leurs contacts) n'en ont pas, il est enregistré dans delivery_bon_locations.
 *  - Saisie : un point choisi sur la carte, des coordonnées « 35.76, -5.83 » ou un lien Google Maps collé.
 *  - Lien client : /suivi-livraison/<jeton>, un jeton par bon et par tournée (signé, rien à stocker). Il ne montre
 *    que ce bon, et seulement pendant que sa tournée est en cours et qu'il n'a pas encore de résultat.
 */
import crypto from 'node:crypto';
import { getJwtSecret } from '../middleware/auth.js';
import { arrivalEstimate, etaRange, firstName, isLivePosition, routableAge } from './orderTracking.js';
import { roadRoute } from './roadRoute.js';

/** A position older than this is shown as "last known", not live. */
export const LIVE_MINUTES = 15;

const err = (message, status = 400) => Object.assign(new Error(message), { status });

const coordsOk = (lat, lng) =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
const round7 = (n) => Math.round(n * 1e7) / 1e7;
const pair = (lat, lng) => {
  const a = Number(lat);
  const b = Number(lng);
  return coordsOk(a, b) ? { lat: round7(a), lng: round7(b) } : null;
};

/**
 * Coordinates from what an employee typed or pasted: { lat, lng }, "35.7595, -5.8340", "35.7595 -5.8340", or a
 * Google Maps link (…/@35.75,-5.83,17z, ?q=35.75,-5.83, query= / destination= / ll=, or !3d35.75!4d-5.83).
 * Returns null when nothing usable is found. Short links (maps.app.goo.gl) are resolved by resolveMapsLink first.
 */
export function parseCoordinates(input) {
  if (input && typeof input === 'object') return pair(input.lat ?? input.latitude, input.lng ?? input.lon ?? input.longitude);
  let text = String(input ?? '').trim();
  if (!text || text.length > 4000) return null;
  try {
    text = decodeURIComponent(text);
  } catch {
    /* keep it as typed */
  }
  const num = '(-?\\d{1,3}(?:\\.\\d+)?)';
  // The place's own pin (!3d…!4d…) is more precise than the map's centre (@…), so it is read first.
  const patterns = [
    new RegExp(`!3d${num}!4d${num}`),
    new RegExp(`[?&](?:q|query|destination|daddr|ll|center|sll)=(?:loc:)?${num}\\s*,\\s*${num}`),
    new RegExp(`@${num},${num}`),
    new RegExp(`^${num}\\s*[,;\\s]\\s*${num}$`),
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const found = pair(m[1], m[2]);
      if (found) return found;
    }
  }
  return null;
}

const SHORT_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl', 'g.co']);

/** True for a short Google Maps link, which only says where it points after a redirect. */
export function isShortMapsLink(text) {
  try {
    const url = new URL(String(text).trim());
    return url.protocol === 'https:' && SHORT_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Coordinates from typed text, following a short Google Maps link's redirects when needed (Google hosts only, so the
 * server never fetches an address someone else chose).
 */
export async function resolveMapsLink(text, fetchImpl = globalThis.fetch) {
  const direct = parseCoordinates(text);
  if (direct || !isShortMapsLink(text)) return direct;
  let url = String(text).trim();
  for (let hop = 0; hop < 5; hop += 1) {
    const host = new URL(url).hostname;
    if (!SHORT_HOSTS.has(host) && !/(^|\.)google\.[a-z.]+$/.test(host)) return null;
    const res = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000) });
    const next = res.headers.get('location');
    if (!next) return null;
    url = new URL(next, url).toString();
    const found = parseCoordinates(url);
    if (found) return found;
  }
  return null;
}

let schemaReady = new WeakMap();
export function ensureTrackingSchema(db) {
  if (!schemaReady.has(db)) {
    const p = (async () => {
      await db.query(
        `CREATE TABLE IF NOT EXISTS delivery_bon_locations (
          bon_type VARCHAR(50) NOT NULL,
          bon_id INT NOT NULL,
          latitude DECIMAL(10,7) NOT NULL,
          longitude DECIMAL(10,7) NOT NULL,
          updated_by INT NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (bon_type, bon_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      );
      // How each bon reaches its customer: our own truck, or a carrier (out of town…).
      const [cols] = await db.query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'delivery_queue' AND COLUMN_NAME IN ('delivery_mode', 'carrier')`,
      );
      const has = new Set(cols.map((c) => c.COLUMN_NAME));
      if (!has.has('delivery_mode')) await db.query("ALTER TABLE delivery_queue ADD COLUMN delivery_mode VARCHAR(20) NOT NULL DEFAULT 'own'");
      if (!has.has('carrier')) await db.query('ALTER TABLE delivery_queue ADD COLUMN carrier VARCHAR(100) NULL');
    })()
      .catch((error) => {
        schemaReady.delete(db);
        throw error;
      });
    schemaReady.set(db, p);
  }
  return schemaReady.get(db);
}
/** Delivery modes: "own" (our truck, followed live by the customer) or "shipping" (a carrier: out of town…). */
export const DELIVERY_MODES = Object.freeze(['own', 'shipping']);

/** { delivery_mode, carrier } from a request; the carrier's name only goes with shipping. */
export function parseDeliveryMode(input) {
  const mode = input?.delivery_mode == null || input.delivery_mode === '' ? 'own' : String(input.delivery_mode);
  if (!DELIVERY_MODES.includes(mode)) throw err('Mode de livraison invalide.');
  const carrier = mode === 'shipping' ? String(input?.carrier ?? '').trim().replace(/\s+/g, ' ') : '';
  if (carrier.length > 100) throw err('Nom du transporteur trop long (100 caractères maximum).');
  return { delivery_mode: mode, carrier: carrier || null };
}

/** Tests use fresh fake databases. */
export function resetTrackingSchemaCache() {
  schemaReady = new WeakMap();
}

const ecommercePoint = (o) => {
  if (!o || o.delivery_method === 'pickup') return null;
  return pair(o.shipping_lat ?? o.shipping_latitude, o.shipping_lng ?? o.shipping_longitude);
};
const ecommerceAddress = (o) =>
  [o?.shipping_address_line1 ?? o?.shipping_address, o?.shipping_address_line2, o?.shipping_city].filter(Boolean).join(', ') || null;

/**
 * The delivery point of each bon: { "Sortie:12": { lat, lng, address } | { lat: null, lng: null, address } }.
 * `catalog` comes from deliveryCatalog (it tells which bon tables have an adresse_livraison column).
 */
export async function bonLocations(db, catalog, bons) {
  await ensureTrackingSchema(db);
  const out = {};
  if (!bons.length) return out;
  for (const b of bons) out[`${b.bon_type}:${b.bon_id}`] = { lat: null, lng: null, address: null };
  const ecommerce = bons.filter((b) => b.bon_type === 'Ecommerce').map((b) => b.bon_id);
  const others = bons.filter((b) => b.bon_type !== 'Ecommerce');
  if (ecommerce.length && catalog.some((c) => c.type === 'Ecommerce')) {
    // SELECT *: the delivery point's columns are not on every database.
    const [rows] = await db.query('SELECT * FROM ecommerce_orders WHERE id IN (?)', [ecommerce]);
    for (const o of rows) {
      const p = ecommercePoint(o);
      out[`Ecommerce:${o.id}`] = { lat: p?.lat ?? null, lng: p?.lng ?? null, address: ecommerceAddress(o) };
    }
  }
  if (others.length) {
    const [rows] = await db.query(
      `SELECT bon_type, bon_id, latitude, longitude FROM delivery_bon_locations WHERE (bon_type, bon_id) IN (${others.map(() => '(?, ?)').join(', ')})`,
      others.flatMap((b) => [b.bon_type, b.bon_id]),
    );
    for (const r of rows) Object.assign(out[`${r.bon_type}:${r.bon_id}`], { lat: Number(r.latitude), lng: Number(r.longitude) });
    for (const config of catalog.filter((c) => c.type !== 'Ecommerce' && c.cols.has('adresse_livraison'))) {
      const ids = others.filter((b) => b.bon_type === config.type).map((b) => b.bon_id);
      if (!ids.length) continue;
      const [addr] = await db.query(`SELECT id, adresse_livraison FROM ${config.table} WHERE id IN (?)`, [ids]);
      for (const a of addr) if (a.adresse_livraison) out[`${config.type}:${a.id}`].address = String(a.adresse_livraison);
    }
  }
  return out;
}

/** Saves a bon's delivery point (an online order keeps it in its own row when the columns exist). */
export async function saveBonLocation(db, catalog, bon, point, userId) {
  await ensureTrackingSchema(db);
  const config = catalog.find((c) => c.type === bon.bon_type);
  if (!config) throw err('Type de bon indisponible.');
  const [[exists]] = await db.query(`SELECT id FROM ${config.table} WHERE id = ?`, [bon.bon_id]);
  if (!exists) throw err('Bon introuvable.', 404);
  if (bon.bon_type === 'Ecommerce' && config.cols.has('shipping_lat') && config.cols.has('shipping_lng')) {
    await db.query('UPDATE ecommerce_orders SET shipping_lat = ?, shipping_lng = ? WHERE id = ?', [point.lat, point.lng, bon.bon_id]);
    return;
  }
  await db.query(
    `INSERT INTO delivery_bon_locations (bon_type, bon_id, latitude, longitude, updated_by) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE latitude = VALUES(latitude), longitude = VALUES(longitude), updated_by = VALUES(updated_by)`,
    [bon.bon_type, bon.bon_id, point.lat, point.lng, userId ?? null],
  );
}

/* ---------- Lien de suivi client ---------- */

const sign = (itemId, secret) => crypto.createHmac('sha256', secret).update(`delivery-track:${itemId}`).digest('base64url');

/** The tracking token of one bon in one run (delivery_run_items.id): "<id>-<signature>". */
export function trackingToken(itemId, secret = getJwtSecret()) {
  return `${itemId}-${sign(itemId, secret)}`;
}

/** The run item a token stands for, or null when it was not signed by this server. */
export function itemIdFromToken(token, secret = getJwtSecret()) {
  const m = /^([1-9]\d{0,9})-([A-Za-z0-9_-]{43})$/.exec(String(token ?? ''));
  if (!m) return null;
  const expected = Buffer.from(sign(m[1], secret));
  const given = Buffer.from(m[2]);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given) ? Number(m[1]) : null;
}

const positionOf = (p) =>
  p
    ? {
        latitude: Number(p.latitude),
        longitude: Number(p.longitude),
        vitesse_kmh: p.vitesse_kmh == null ? null : Number(p.vitesse_kmh),
        cap: p.cap == null ? null : Number(p.cap),
        recorded_at: p.recorded_at,
        live: isLivePosition(p),
      }
    : null;

/**
 * What a customer's tracking link shows. Only the bon behind the token, only while its run is in progress and the
 * bon has no result yet: { state: 'on_the_way', ... } or { state: 'ended' }. Never another bon, customer or the
 * truck's past path.
 */
export async function publicTracking(db, token, { catalog, secret, route = roadRoute } = {}) {
  const itemId = itemIdFromToken(token, secret);
  if (!itemId) throw err('Lien de suivi invalide.', 404);
  await ensureTrackingSchema(db);
  const [[item]] = await db.query(
    `SELECT i.id, i.outcome, q.bon_type, q.bon_id, q.numero, q.delivery_mode, q.carrier, r.id AS run_id, r.status, r.vehicule_id, r.vehicule_nom,
            r.chauffeur_nom, r.started_at, TIMESTAMPDIFF(MINUTE, r.started_at, NOW()) AS started_minutes
       FROM delivery_run_items i
       JOIN delivery_queue q ON q.id = i.queue_id
       JOIN delivery_runs r ON r.id = i.run_id
      WHERE i.id = ?`,
    [itemId],
  );
  if (!item) throw err('Lien de suivi invalide.', 404);
  if (item.status !== 'in_progress' || item.outcome) return { state: 'ended', numero: item.numero, delivered: item.outcome === 'delivered' };
  // Sent by a carrier: our truck's position says nothing about this parcel.
  if (item.delivery_mode === 'shipping') return { state: 'shipping', numero: item.numero, carrier: item.carrier ?? null };
  return { numero: item.numero, ...(await liveBonTracking(db, catalog, item, { route })) };
}

/**
 * Where the truck carrying one bon is, for its customer, from the moment the run leaves: the truck, the customer's
 * delivery point and the road left between them. `item`: bon_type, bon_id, vehicule_id, vehicule_nom, chauffeur_nom,
 * started_at, started_minutes. Used by the tracking link and by the signed-in customer's deliveries (site and app).
 */
export async function liveBonTracking(db, catalog, item, { route = roadRoute } = {}) {
  const locations = await bonLocations(db, catalog, [{ bon_type: item.bon_type, bon_id: item.bon_id }]);
  const loc = locations[`${item.bon_type}:${item.bon_id}`];
  const destination = loc?.lat != null ? { lat: loc.lat, lng: loc.lng } : null;
  const [[p]] = await db.query(
    `SELECT latitude, longitude, vitesse_kmh, cap, recorded_at, recorded_at >= NOW() - INTERVAL ${LIVE_MINUTES} MINUTE AS fresh
       FROM vehicule_positions WHERE vehicule_id = ? LIMIT 1`,
    [item.vehicule_id],
  ).catch(() => [[null]]);
  const position = positionOf(p);
  // The road left from the truck to this customer, shown as soon as the run starts.
  // From the truck, or its last position under 2 hours old: the customer always sees the road and a time.
  const from = position && (position.live || routableAge(position)) ? position : null;
  const road = from && destination ? await route({ lat: position.latitude, lng: position.longitude }, [destination]).catch(() => null) : null;
  const estimate = from ? arrivalEstimate(from, destination) : null;
  return {
    state: 'on_the_way',
    started_at: item.started_at,
    // Counted by the database: its clock and the stored departure share one time zone.
    started_minutes: item.started_minutes == null ? null : Math.max(0, Number(item.started_minutes)),
    vehicule: item.vehicule_nom ?? null,
    chauffeur: firstName(item.chauffeur_nom),
    position,
    destination,
    route: road ? { path: road.path, distance_km: road.distance_km, eta_minutes: road.eta_minutes } : null,
    arrival: road && estimate ? { ...estimate, distance_km: road.distance_km, eta_minutes: road.eta_minutes, eta_range: etaRange(road.eta_minutes) } : estimate,
  };
}

/**
 * The run as the direction follows it: the truck's path from departure to return (or now), its current position,
 * each bon's delivery point with the remaining distance / time, and each bon's customer tracking link.
 */
export async function runTracking(db, catalog, runId, { secret, route = roadRoute } = {}) {
  await ensureTrackingSchema(db);
  const [[run]] = await db.query('SELECT * FROM delivery_runs WHERE id = ?', [runId]);
  if (!run) throw err('Livraison introuvable.', 404);
  const [items] = await db.query(
    `SELECT i.id, i.queue_id, i.outcome, q.bon_type, q.bon_id, q.numero, q.contact_nom, q.delivery_mode, q.carrier
       FROM delivery_run_items i JOIN delivery_queue q ON q.id = i.queue_id WHERE i.run_id = ? ORDER BY i.id`,
    [runId],
  );
  const [trail] = await db.query(
    `SELECT latitude, longitude, vitesse_kmh, recorded_at FROM vehicule_positions_historique
      WHERE vehicule_id = ? AND recorded_at >= ? AND recorded_at <= COALESCE(?, NOW())
      ORDER BY recorded_at ASC LIMIT 5000`,
    [run.vehicule_id, run.started_at, run.ended_at],
  ).catch(() => [[]]);
  let position = null;
  if (run.status === 'in_progress') {
    const [[p]] = await db.query(
      `SELECT latitude, longitude, vitesse_kmh, cap, recorded_at, recorded_at >= NOW() - INTERVAL ${LIVE_MINUTES} MINUTE AS fresh
         FROM vehicule_positions WHERE vehicule_id = ? LIMIT 1`,
      [run.vehicule_id],
    ).catch(() => [[null]]);
    position = positionOf(p);
  }
  const locations = await bonLocations(db, catalog, items.map((i) => ({ bon_type: i.bon_type, bon_id: i.bon_id })));
  const open = run.status === 'in_progress';
  // The road left: from the truck, through each customer still to deliver by our truck, in the run's order.
  const left = open && position && (position.live || routableAge(position))
    ? items
        .filter((i) => !i.outcome && i.delivery_mode !== 'shipping')
        .map((i) => ({ queue_id: i.queue_id, loc: locations[`${i.bon_type}:${i.bon_id}`] }))
        .filter((x) => x.loc?.lat != null)
    : [];
  const road = left.length ? await route({ lat: position.latitude, lng: position.longitude }, left.map((x) => ({ lat: x.loc.lat, lng: x.loc.lng }))).catch(() => null) : null;
  // Distance and time to each stop along that road (the legs add up).
  const onRoad = {};
  if (road?.legs?.length === left.length) {
    let km = 0, min = 0;
    left.forEach((x, k) => {
      km += road.legs[k].distance_km; min += road.legs[k].eta_minutes;
      onRoad[x.queue_id] = { order: k + 1, distance_km: Math.round(km * 10) / 10, eta_minutes: min };
    });
  }
  return {
    run: { id: run.id, status: run.status, vehicule_id: run.vehicule_id, vehicule_nom: run.vehicule_nom, chauffeur_nom: run.chauffeur_nom, started_at: run.started_at, ended_at: run.ended_at },
    position,
    route: road ? { path: road.path, distance_km: road.distance_km, eta_minutes: road.eta_minutes } : null,
    trail: trail.map((t) => ({ latitude: Number(t.latitude), longitude: Number(t.longitude), vitesse_kmh: t.vitesse_kmh == null ? null : Number(t.vitesse_kmh), recorded_at: t.recorded_at })),
    items: items.map((i) => {
      const loc = locations[`${i.bon_type}:${i.bon_id}`] ?? { lat: null, lng: null, address: null };
      const destination = loc.lat != null ? { lat: loc.lat, lng: loc.lng } : null;
      return {
        queue_id: i.queue_id,
        bon_type: i.bon_type,
        bon_id: i.bon_id,
        numero: i.numero,
        contact_nom: i.contact_nom,
        outcome: i.outcome,
        delivery_mode: i.delivery_mode ?? 'own',
        carrier: i.carrier ?? null,
        destination,
        address: loc.address,
        arrival: open && !i.outcome && i.delivery_mode !== 'shipping' && position
          ? (() => {
              const est = arrivalEstimate(position, destination);
              const r = onRoad[i.queue_id];
              return r && est ? { ...est, distance_km: r.distance_km, eta_minutes: r.eta_minutes, eta_range: etaRange(r.eta_minutes), order: r.order } : est;
            })()
          : null,
        // Only bons delivered by our own truck get a live tracking link.
        tracking_token: open && !i.outcome && i.delivery_mode !== 'shipping' ? trackingToken(i.id, secret) : null,
      };
    }),
  };
}

/** The customer behind a bon: the online order's account, or the bon's client contact. */
export function ownerColumn(config) {
  if (!config) return null;
  if (config.type === 'Ecommerce') return config.cols.has('user_id') ? 'user_id' : null;
  return config.cols.has('client_id') ? 'client_id' : null;
}

/**
 * Every bon of one customer (contacts.id) on its way right now, whatever its type (online order, bon de sortie,
 * comptant…): the site's floating truck and the app show these as soon as the run leaves, with no link to send.
 * [{ key, bon_type, bon_id, numero, order_id, state: 'on_the_way' | 'shipping', ... }]
 */
export async function customerDeliveries(db, catalog, contactId, { route = roadRoute } = {}) {
  if (!contactId) return [];
  await ensureTrackingSchema(db);
  const [rows] = await db.query(
    `SELECT i.id AS item_id, q.bon_type, q.bon_id, q.numero, q.delivery_mode, q.carrier, r.vehicule_id, r.vehicule_nom,
            r.chauffeur_nom, r.started_at, TIMESTAMPDIFF(MINUTE, r.started_at, NOW()) AS started_minutes
       FROM delivery_queue q
       JOIN delivery_runs r ON r.id = q.run_id AND r.status = 'in_progress'
       JOIN delivery_run_items i ON i.run_id = r.id AND i.queue_id = q.id
      WHERE q.status = 'in_progress' AND i.outcome IS NULL
      ORDER BY r.started_at DESC, i.id`,
  );
  if (!rows.length) return [];
  const mine = new Set();
  for (const type of new Set(rows.map((r) => r.bon_type))) {
    const config = catalog.find((c) => c.type === type);
    const owner = ownerColumn(config);
    if (!owner) continue;
    const ids = rows.filter((r) => r.bon_type === type).map((r) => r.bon_id);
    const [owned] = await db.query(`SELECT id FROM ${config.table} WHERE id IN (?) AND ${owner} = ?`, [ids, contactId]);
    for (const o of owned) mine.add(`${type}:${o.id}`);
  }
  const out = [];
  for (const item of rows) {
    const key = `${item.bon_type}:${item.bon_id}`;
    if (!mine.has(key)) continue;
    const base = { key, bon_type: item.bon_type, bon_id: item.bon_id, numero: item.numero, order_id: item.bon_type === 'Ecommerce' ? item.bon_id : null };
    if (item.delivery_mode === 'shipping') out.push({ ...base, state: 'shipping', carrier: item.carrier ?? null });
    else out.push({ ...base, ...(await liveBonTracking(db, catalog, item, { route })) });
  }
  return out;
}
