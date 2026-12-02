/**
 * Customer alerts during a delivery (app notification and live on the site, no extra cost), for every bon type:
 *   - when the run leaves with the customer's bon: "your order is on its way";
 *   - when the vehicle comes within about 5 minutes of the delivery point: "the driver arrives in ~X min" (once).
 * The vehicle's position comes from the GPS box or the driver's phone; the order's delivery point from checkout.
 */
import pool from '../db/pool.js';
import { contactLocale, notifyCustomer } from './customerNotify.js';
import { arrivalEstimate } from './orderTracking.js';
import { deliveryCatalog } from './deliveryRuns.js';
import { bonLocations, ownerColumn } from './deliveryTracking.js';

/** "Arriving" alert when the estimated road distance is under this (about 5 minutes in town). */
export const ARRIVING_KM = 2;

const COPY = {
  fr: { gone: ['Votre commande est en route', (n) => `La commande ${n} vient de partir. Suivez le camion en direct sur le site ou dans l'app.`], near: ['Le livreur arrive', (n, m) => `Commande ${n} : arrivée dans ~${m} min. Préparez-vous à la recevoir.`] },
  en: { gone: ['Your order is on its way', (n) => `Order ${n} has just left. Follow the truck live on the site or in the app.`], near: ['The driver is arriving', (n, m) => `Order ${n}: arriving in ~${m} min. Get ready to receive it.`] },
  es: { gone: ['Su pedido está en camino', (n) => `El pedido ${n} acaba de salir. Siga al repartidor en la app.`], near: ['El repartidor llega', (n, m) => `Pedido ${n}: llega en ~${m} min. Prepárese para recibirlo.`] },
  ar: { gone: ['طلبك في الطريق', (n) => `انطلق الطلب ${n} الآن. تابع السائق في التطبيق.`], near: ['السائق يقترب', (n, m) => `الطلب ${n}: الوصول خلال ~${m} دقيقة. استعد لاستلامه.`] },
  zh: { gone: ['您的订单正在配送中', (n) => `订单 ${n} 已出发，可在应用中查看司机位置。`], near: ['司机即将到达', (n, m) => `订单 ${n}：约 ${m} 分钟后到达，请准备收货。`] },
};

export function deliveryMessage({ kind, number, minutes, locale }) {
  const lang = COPY[String(locale || 'fr').slice(0, 2).toLowerCase()] ? String(locale).slice(0, 2).toLowerCase() : 'fr';
  const [title, body] = COPY[lang][kind === 'arriving' ? 'near' : 'gone'];
  return { title, body: body(number, minutes) };
}

let columnReady = null;
function ensureAlertColumn(db) {
  if (!columnReady) {
    columnReady = (async () => {
      const [[col]] = await db.query(`SELECT COUNT(*) AS n FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'delivery_queue' AND COLUMN_NAME = 'near_notified_at'`);
      if (!Number(col.n)) await db.query('ALTER TABLE delivery_queue ADD COLUMN near_notified_at DATETIME NULL');
    })().catch((error) => {
      columnReady = null;
      throw error;
    });
  }
  return columnReady;
}

/**
 * The bons of a run (any type: online order, bon de sortie, comptant…) with their customer account and delivery
 * point. A bon reaches its customer through the order's account or the bon's client contact; carrier parcels are left
 * out (our truck says nothing about them).
 */
async function runBons(db, where, params) {
  const catalog = await deliveryCatalog(db);
  const [rows] = await db.query(
    `SELECT q.id AS queue_id, q.near_notified_at, q.bon_type, q.bon_id, q.numero, q.delivery_mode
       FROM delivery_queue q WHERE ${where}`,
    params,
  );
  const bons = rows.filter((r) => r.delivery_mode !== 'shipping');
  if (!bons.length) return [];
  const owners = {};
  for (const type of new Set(bons.map((r) => r.bon_type))) {
    const config = catalog.find((c) => c.type === type);
    const col = ownerColumn(config);
    if (!col) continue;
    const [found] = await db.query(`SELECT id, ${col} AS contact_id FROM ${config.table} WHERE id IN (?)`, [bons.filter((r) => r.bon_type === type).map((r) => r.bon_id)]);
    for (const f of found) owners[`${type}:${f.id}`] = f.contact_id;
  }
  const points = await bonLocations(db, catalog, bons.map((r) => ({ bon_type: r.bon_type, bon_id: r.bon_id })));
  return bons.map((r) => {
    const key = `${r.bon_type}:${r.bon_id}`;
    const p = points[key];
    return {
      queue_id: r.queue_id,
      near_notified_at: r.near_notified_at,
      key,
      order_id: r.bon_type === 'Ecommerce' ? r.bon_id : null,
      number: r.numero,
      contact_id: owners[key] ?? null,
      destination: p?.lat != null ? { lat: p.lat, lng: p.lng } : null,
    };
  });
}

/** Where a tap on the notification opens: the online order's page, else the customer's live deliveries. */
const hrefOf = (o) => (o.order_id ? `/orders/${o.order_id}` : '/deliveries');

/** A run just left: each bon's customer is told at once (app notification and live on the site); no link to send. */
export async function notifyDeparture(runId, { db = pool, notify = notifyCustomer, localeOf = contactLocale } = {}) {
  const bons = await runBons(db, 'q.run_id = ?', [runId]);
  const told = new Set();
  for (const o of bons) {
    // One message per customer and bon.
    if (!o.contact_id || told.has(`${o.contact_id}:${o.key}`)) continue;
    told.add(`${o.contact_id}:${o.key}`);
    const locale = await localeOf(o.contact_id, db);
    await notify(o.contact_id, { kind: 'order', ...deliveryMessage({ kind: 'departed', number: o.number, locale }), href: hrefOf(o), data: { order_id: o.order_id, bon: o.key, delivery: 'departed' } });
  }
  return bons.length;
}

/** A new position for a vehicle: customers it is now close to get one "arriving" alert. */
export async function checkArrivals(vehiculeId, position, { db = pool, notify = notifyCustomer, localeOf = contactLocale } = {}) {
  await ensureAlertColumn(db);
  const orders = await runBons(
    db,
    "q.status = 'in_progress' AND q.near_notified_at IS NULL AND q.run_id IN (SELECT id FROM delivery_runs WHERE vehicule_id = ? AND status = 'in_progress')",
    [vehiculeId],
  );
  let sent = 0;
  for (const o of orders) {
    const arrival = arrivalEstimate(position, o.destination);
    if (!arrival || arrival.distance_km > ARRIVING_KM || !o.contact_id) continue;
    // Marked first: two positions arriving together never send the alert twice.
    const [mark] = await db.query('UPDATE delivery_queue SET near_notified_at = NOW() WHERE id = ? AND near_notified_at IS NULL', [o.queue_id]);
    if (!mark.affectedRows) continue;
    const locale = await localeOf(o.contact_id, db);
    await notify(o.contact_id, { kind: 'order', ...deliveryMessage({ kind: 'arriving', number: o.number, minutes: arrival.eta_minutes, locale }), href: hrefOf(o), data: { order_id: o.order_id, bon: o.key, delivery: 'arriving' } });
    sent += 1;
  }
  return sent;
}
