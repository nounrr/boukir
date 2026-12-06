import { useEffect, useRef, useState } from 'react';
import GpsMap, { type GpsMapPoint } from '../GpsMap';
import { addBoukirMapLandmark, BOUKIR_STORE } from '../../utils/boukirMapLandmark';

/**
 * A delivery run on Google Maps, like the customer sees it on the site: the truck, each customer as a numbered pin
 * (the order of the road), the road left as a thick blue line, the path already driven in gold, and the distance and
 * time left in a chip. Frames everything until the user moves the map. Falls back to the OpenStreetMap map when the
 * back office has no Google key or Google refuses it.
 */
export type RouteStop = { id: string; lat: number; lng: number; label: string; info: string; order?: number; state: 'todo' | 'delivered' | 'failed' };
export type RouteTruck = { lat: number; lng: number; label: string; info: string; live: boolean };

type LatLngLiteral = { lat: number; lng: number };
type GMap = { fitBounds: (b: unknown, padding?: Record<string, number>) => void; setZoom: (z: number) => void; setCenter: (p: LatLngLiteral) => void; addListener: (n: string, fn: () => void) => void };
type Overlay = { setMap: (m: GMap | null) => void; addListener?: (n: string, fn: () => void) => void };
type Maps = {
  Map: new (el: HTMLElement, opts: Record<string, unknown>) => GMap;
  Marker: new (opts: Record<string, unknown>) => Overlay;
  Polyline: new (opts: Record<string, unknown>) => Overlay;
  InfoWindow: new (opts?: Record<string, unknown>) => { setContent: (c: string | Node) => void; open: (o: Record<string, unknown>) => void; close: () => void };
  LatLngBounds: new () => { extend: (p: LatLngLiteral) => void };
  Point: new (x: number, y: number) => unknown;
  Size: new (w: number, h: number) => unknown;
};

const KEY = String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
let loading: Promise<Maps> | null = null;
let refused = false;
const refusedListeners = new Set<() => void>();

function loadMaps(): Promise<Maps> {
  const w = window as unknown as { google?: { maps?: Maps }; __boukirRouteMapInit?: () => void; gm_authFailure?: () => void };
  if (w.google?.maps?.Map && w.google.maps.Polyline) return Promise.resolve(w.google.maps);
  if (!KEY || refused) return Promise.reject(new Error('Google Maps indisponible'));
  if (loading) return loading;
  const previous = w.gm_authFailure;
  w.gm_authFailure = () => {
    refused = true;
    refusedListeners.forEach((fn) => fn());
    previous?.();
  };
  loading = new Promise<Maps>((resolve, reject) => {
    const fail = () => {
      loading = null;
      reject(new Error('Google Maps indisponible'));
    };
    if (document.querySelector('script[src*="maps.googleapis.com/maps/api/js"]')) {
      // Another map of the back office (the delivery point picker) is loading it: wait (20 s at most).
      let tries = 0;
      const timer = window.setInterval(() => {
        tries += 1;
        if (w.google?.maps?.Map) {
          window.clearInterval(timer);
          resolve(w.google.maps);
        } else if (tries > 80) {
          window.clearInterval(timer);
          fail();
        }
      }, 250);
      return;
    }
    const timeout = window.setTimeout(fail, 20000);
    w.__boukirRouteMapInit = () => {
      window.clearTimeout(timeout);
      if (w.google?.maps?.Map) resolve(w.google.maps);
      else fail();
    };
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY)}&v=weekly&language=fr&region=MA&loading=async&callback=__boukirRouteMapInit`;
    script.async = true;
    script.onerror = () => {
      window.clearTimeout(timeout);
      fail();
    };
    document.head.appendChild(script);
  });
  return loading;
}

const svgUrl = (svg: string) => `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
const truckIcon = (color: string) =>
  svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" fill="${color}" stroke="#fff" stroke-width="4"/><g transform="translate(11 13)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1 3h15v13H1z"/><path d="M16 8h5l4 4v4h-9z"/><circle cx="6" cy="18" r="2.6" fill="${color}"/><circle cx="20" cy="18" r="2.6" fill="${color}"/></g></svg>`);
/** A customer: a pin in the stop's colour, with its rank on the road (1 = next) or a tick / cross once done. */
const stopIcon = (color: string, text: string) =>
  svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="52" viewBox="0 0 40 52"><path d="M20 2C10 2 2 10 2 20c0 13 18 30 18 30s18-17 18-30C38 10 30 2 20 2z" fill="${color}" stroke="#fff" stroke-width="3"/><circle cx="20" cy="20" r="11" fill="#fff"/><text x="20" y="25" text-anchor="middle" font-family="Arial,sans-serif" font-size="14" font-weight="700" fill="${color}">${text}</text></svg>`);
const STOP_COLOR = { todo: '#f97316', delivered: '#0d9488', failed: '#e11d48' } as const;

function GoogleRouteMap({
  truck,
  stops,
  road,
  roadDashed,
  trail,
  eta,
  frameKey,
  height,
  onFail,
}: {
  truck: RouteTruck | null;
  stops: RouteStop[];
  road: [number, number][];
  roadDashed: boolean;
  trail: [number, number][];
  eta: string | null;
  frameKey: string;
  height: number;
  onFail: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<GMap | null>(null);
  const maps = useRef<Maps | null>(null);
  const info = useRef<InstanceType<Maps['InfoWindow']> | null>(null);
  const drawn = useRef<Overlay[]>([]);
  const framedFor = useRef<string | null>(null);
  const userMoved = useRef(false);
  const [ready, setReady] = useState(false);
  const fail = useRef(onFail);
  useEffect(() => {
    fail.current = onFail;
  }, [onFail]);

  useEffect(() => {
    let alive = true;
    let removeStore: (() => void) | undefined;
    const onRefused = () => fail.current();
    refusedListeners.add(onRefused);
    loadMaps()
      .then((m) => {
        if (!alive || !box.current) return;
        maps.current = m;
        const g = new m.Map(box.current, { center: BOUKIR_STORE.position, zoom: 13, mapTypeControl: true, streetViewControl: false, fullscreenControl: true, clickableIcons: false });
        removeStore = addBoukirMapLandmark(m, g);
        g.addListener('dragstart', () => (userMoved.current = true));
        map.current = g;
        info.current = new m.InfoWindow();
        setReady(true);
      })
      .catch(() => alive && fail.current());
    return () => {
      alive = false;
      refusedListeners.delete(onRefused);
      removeStore?.();
    };
  }, []);

  const payload = JSON.stringify({ truck, stops, road, roadDashed, trail, frameKey });
  useEffect(() => {
    const m = maps.current;
    const g = map.current;
    if (!ready || !m || !g) return;
    const d = JSON.parse(payload) as { truck: RouteTruck | null; stops: RouteStop[]; road: [number, number][]; roadDashed: boolean; trail: [number, number][]; frameKey: string };
    drawn.current.forEach((o) => o.setMap(null));
    drawn.current = [];
    const bounds = new m.LatLngBounds();
    let count = 0;
    const add = (p: LatLngLiteral) => {
      bounds.extend(p);
      count += 1;
    };
    add(BOUKIR_STORE.position);
    const popup = (o: Overlay, text: string) =>
      o.addListener?.('click', () => {
        const el = document.createElement('div');
        el.textContent = text;
        el.style.font = '13px system-ui, sans-serif';
        info.current?.setContent(el);
        info.current?.open({ map: g, anchor: o });
      });
    // The path already driven (gold), under the road left.
    if (d.trail.length > 1) {
      const path = d.trail.map(([lat, lng]) => ({ lat, lng }));
      drawn.current.push(new m.Polyline({ map: g, path, strokeColor: '#D4A017', strokeOpacity: 0.9, strokeWeight: 4, zIndex: 1 }));
      // A run on the road is framed on the truck, the road left and the customers; a finished one on its whole path.
      if (!d.road.length && !d.truck) path.forEach(add);
      else if (!d.road.length && !d.stops.some((s) => s.state === 'todo')) path.forEach(add);
    }
    if (d.road.length > 1) {
      const path = d.road.map(([lat, lng]) => ({ lat, lng }));
      if (d.roadDashed) {
        drawn.current.push(new m.Polyline({ map: g, path, strokeOpacity: 0, zIndex: 2, icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.9, strokeColor: '#2563eb', scale: 3 }, offset: '0', repeat: '14px' }] }));
      } else {
        drawn.current.push(new m.Polyline({ map: g, path, strokeColor: '#ffffff', strokeWeight: 10, zIndex: 2 }));
        drawn.current.push(new m.Polyline({ map: g, path, strokeColor: '#1d4ed8', strokeWeight: 6, zIndex: 3 }));
      }
      path.forEach(add);
    }
    for (const s of d.stops) {
      const text = s.state === 'delivered' ? '✓' : s.state === 'failed' ? '✕' : s.order ? String(s.order) : '•';
      const mk = new m.Marker({ map: g, position: { lat: s.lat, lng: s.lng }, title: s.label, zIndex: 10, icon: { url: stopIcon(STOP_COLOR[s.state], text), scaledSize: new m.Size(32, 42), anchor: new m.Point(16, 42) } });
      popup(mk, s.info);
      drawn.current.push(mk);
      add({ lat: s.lat, lng: s.lng });
    }
    if (d.truck) {
      const mk = new m.Marker({ map: g, position: { lat: d.truck.lat, lng: d.truck.lng }, title: d.truck.label, zIndex: 20, icon: { url: truckIcon(d.truck.live ? '#111827' : '#64748b'), scaledSize: new m.Size(44, 44), anchor: new m.Point(22, 22) } });
      popup(mk, d.truck.info);
      drawn.current.push(mk);
      add({ lat: d.truck.lat, lng: d.truck.lng });
    }
    // Framed on the first drawing and for another run, never while the user looks somewhere else.
    if (count && (framedFor.current !== d.frameKey || !userMoved.current)) {
      if (framedFor.current !== d.frameKey) userMoved.current = false;
      framedFor.current = d.frameKey;
      g.fitBounds(bounds, { top: 60, right: 40, bottom: 40, left: 40 });
      if (count === 1) g.setZoom(15);
    }
  }, [ready, payload]);

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-slate-200" style={{ height }}>
      <div ref={box} className="h-full w-full bg-slate-100" role="application" aria-label="Carte de la tournée" />
      {eta && <div className="pointer-events-none absolute left-3 top-3 rounded-full bg-[#111827] px-3.5 py-1.5 text-sm font-bold text-white shadow-lg">{eta}</div>}
    </div>
  );
}

/** Google Maps when possible; the OpenStreetMap map (same data) otherwise. */
export default function DeliveryRouteMap(props: {
  truck: RouteTruck | null;
  stops: RouteStop[];
  road: [number, number][];
  roadDashed: boolean;
  trail: [number, number][];
  eta: string | null;
  frameKey: string;
  height: number;
}) {
  const [google, setGoogle] = useState(() => KEY !== '' && !refused);
  if (google) return <GoogleRouteMap {...props} onFail={() => setGoogle(false)} />;
  const points: GpsMapPoint[] = [
    ...props.stops.map((s) => ({ id: s.id, label: s.order && s.state === 'todo' ? `${s.order}. ${s.label}` : s.label, lat: s.lat, lng: s.lng, color: STOP_COLOR[s.state], info: s.info })),
    ...(props.truck ? [{ id: 'truck', label: props.truck.label, lat: props.truck.lat, lng: props.truck.lng, color: props.truck.live ? '#2563eb' : '#64748b', info: props.truck.info }] : []),
  ];
  return (
    <div className="relative">
      <GpsMap points={points} trail={props.trail} road={props.road} roadDashed={props.roadDashed} fitTrail={!props.road.length} frameKey={props.frameKey} height={props.height} />
      {props.eta && <div className="pointer-events-none absolute left-14 top-3 z-[500] rounded-full bg-[#111827] px-3.5 py-1.5 text-sm font-bold text-white shadow-lg">{props.eta}</div>}
    </div>
  );
}
