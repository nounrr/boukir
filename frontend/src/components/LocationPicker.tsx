import { useEffect, useRef, useState } from 'react';

type LatLng = { lat: number; lng: number };
type MapsEvent = { latLng?: { lat: () => number; lng: () => number } | null };
type PickerMaps = {
  maps: {
    Map: new (el: HTMLElement, opts: Record<string, unknown>) => {
      setCenter: (p: LatLng) => void;
      setZoom: (z: number) => void;
      addListener: (name: string, fn: (e: MapsEvent) => void) => void;
    };
    Marker: new (opts: Record<string, unknown>) => {
      setPosition: (p: LatLng) => void;
      setMap: (m: unknown) => void;
      addListener: (name: string, fn: (e: MapsEvent) => void) => void;
    };
    Geocoder: new () => {
      geocode: (req: { address: string; region?: string }) => Promise<{ results: { geometry: { location: { lat: () => number; lng: () => number } } }[] }>;
    };
  };
};

const KEY = String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
let loading: Promise<PickerMaps> | null = null;

/**
 * Loads the Maps JavaScript API, or reuses it when another map of the back office already loaded it (or is loading
 * it): the script is never added twice.
 */
function loadGoogleMaps(): Promise<PickerMaps> {
  const w = window as unknown as { google?: PickerMaps; __boukirPickerMapsReady?: () => void };
  if (w.google?.maps?.Map) return Promise.resolve(w.google);
  if (loading) return loading;
  loading = new Promise<PickerMaps>((resolve, reject) => {
    const done = (ok: boolean) => {
      if (ok && w.google?.maps?.Map) return resolve(w.google);
      loading = null;
      reject(new Error('Google Maps indisponible'));
    };
    if (document.querySelector('script[src*="maps.googleapis.com/maps/api/js"]')) {
      // Another map is loading the script: wait for it (20 s at most).
      let tries = 0;
      const timer = window.setInterval(() => {
        tries += 1;
        if (w.google?.maps?.Map || tries > 80) {
          window.clearInterval(timer);
          done(Boolean(w.google?.maps?.Map));
        }
      }, 250);
      return;
    }
    w.__boukirPickerMapsReady = () => done(true);
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY)}&v=weekly&language=fr&region=MA&loading=async&callback=__boukirPickerMapsReady`;
    script.async = true;
    script.onerror = () => done(false);
    document.head.appendChild(script);
  });
  return loading;
}

/** Tanger, where the depot is: the map opens there when the bon has neither a point nor an address Google knows. */
const DEFAULT_CENTER: LatLng = { lat: 35.7595, lng: -5.834 };

/* Fallback without a Google key: an OpenStreetMap (Leaflet) map in a frame, a click sends the point back. */
const LEAFLET_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#map{height:100%;margin:0;cursor:crosshair}</style></head><body><div id="map"></div><script>
var map = L.map('map').setView([35.7595, -5.834], 13), marker = null;
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(map);
function place(p, move) { if (!marker) marker = L.marker(p).addTo(map); else marker.setLatLng(p); if (move) map.setView(p, 16); }
map.on('click', function (e) { place(e.latlng, false); parent.postMessage({ pickerPick: { lat: e.latlng.lat, lng: e.latlng.lng } }, '*'); });
window.addEventListener('message', function (e) { var d = e.data; if (d && d.pickerSet) place([d.pickerSet.lat, d.pickerSet.lng], true); });
parent.postMessage({ pickerReady: true }, '*');
</script></body></html>`;

/**
 * Map to choose a delivery point: a click (or dragging the pin) gives the point. Google Maps when the back office has
 * its key, OpenStreetMap otherwise. `value` moves the pin when it changes from outside (a pasted link, say).
 */
export default function LocationPicker({ value, address, onPick, height = 320 }: { value: LatLng | null; address?: string | null; onPick: (p: LatLng) => void; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const marker = useRef<InstanceType<PickerMaps['maps']['Marker']> | null>(null);
  const map = useRef<InstanceType<PickerMaps['maps']['Map']> | null>(null);
  // A point picked on the map comes back as `value`: it must not re-centre or re-zoom the map.
  const lastPicked = useRef<LatLng | null>(null);
  const pick = useRef<(p: LatLng) => void>(() => undefined);
  pick.current = (p: LatLng) => {
    lastPicked.current = p;
    onPick(p);
  };
  const [googleFailed, setGoogleFailed] = useState(!KEY);
  const [frameReady, setFrameReady] = useState(false);
  const initial = useRef({ value, address });

  // Google map, built once.
  useEffect(() => {
    if (googleFailed || !box.current) return;
    let alive = true;
    const el = box.current;
    loadGoogleMaps()
      .then(async (google) => {
        let center = initial.current.value;
        if (!center && initial.current.address) {
          const found = await new google.maps.Geocoder().geocode({ address: initial.current.address, region: 'MA' }).catch(() => null);
          const loc = found?.results[0]?.geometry.location;
          if (loc) center = { lat: loc.lat(), lng: loc.lng() };
        }
        if (!alive) return;
        const m = new google.maps.Map(el, { center: center ?? DEFAULT_CENTER, zoom: center ? 16 : 13, mapTypeControl: true, streetViewControl: false, fullscreenControl: true, clickableIcons: false });
        map.current = m;
        const mk = new google.maps.Marker({ map: initial.current.value ? m : null, position: initial.current.value ?? DEFAULT_CENTER, draggable: true });
        marker.current = mk;
        const choose = (e: MapsEvent) => {
          if (!e.latLng) return;
          const p = { lat: e.latLng.lat(), lng: e.latLng.lng() };
          mk.setPosition(p);
          mk.setMap(m);
          pick.current(p);
        };
        m.addListener('click', choose);
        mk.addListener('dragend', choose);
      })
      .catch(() => alive && setGoogleFailed(true));
    return () => {
      alive = false;
    };
  }, [googleFailed]);

  // A point given from outside moves the pin.
  useEffect(() => {
    if (!value) return;
    if (lastPicked.current && lastPicked.current.lat === value.lat && lastPicked.current.lng === value.lng) return;
    if (marker.current && map.current) {
      marker.current.setPosition(value);
      marker.current.setMap(map.current);
      map.current.setCenter(value);
    }
    if (frameReady) frame.current?.contentWindow?.postMessage({ pickerSet: value }, '*');
  }, [value?.lat, value?.lng, frameReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!googleFailed) return;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const d = e.data as { pickerReady?: boolean; pickerPick?: LatLng };
      if (d?.pickerReady) setFrameReady(true);
      if (d?.pickerPick) pick.current(d.pickerPick);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [googleFailed]);

  return googleFailed ? (
    <iframe ref={frame} title="Choisir le point de livraison" srcDoc={LEAFLET_PAGE} className="w-full rounded-xl border border-slate-200" style={{ height }} />
  ) : (
    <div ref={box} className="w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100" style={{ height }} role="application" aria-label="Carte : cliquez pour choisir le point de livraison" />
  );
}
