import { useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, Search } from 'lucide-react';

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
      geocode: (req: { address: string; region?: string; bounds?: { north: number; south: number; east: number; west: number } }) => Promise<{
        results: { formatted_address?: string; geometry: { location: { lat: () => number; lng: () => number } } }[];
      }>;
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

type Place = { label: string; lat: number; lng: number };

/**
 * Places matching what was typed: Google's search when the back office has its key (Moroccan addresses, shops,
 * districts), and the server's OpenStreetMap search (always there, near the map's centre). Google first.
 */
async function searchPlaces(q: string, near: LatLng, signal: AbortSignal): Promise<Place[]> {
  const out: Place[] = [];
  const w = window as unknown as { google?: PickerMaps };
  if (w.google?.maps?.Geocoder) {
    const box = { north: near.lat + 0.4, south: near.lat - 0.4, east: near.lng + 0.4, west: near.lng - 0.4 };
    const found = await new w.google.maps.Geocoder().geocode({ address: q, region: 'MA', bounds: box }).catch(() => null);
    for (const r of found?.results ?? []) out.push({ label: r.formatted_address || q, lat: r.geometry.location.lat(), lng: r.geometry.location.lng() });
  }
  try {
    const url = `/api/nominatim/search?${new URLSearchParams({ q, countrycodes: 'ma', limit: '6', lat: String(near.lat), lng: String(near.lng) })}`;
    const res = await fetch(url, { signal });
    const list = res.ok ? ((await res.json()) as { display_name?: string; lat?: string; lon?: string }[]) : [];
    for (const r of Array.isArray(list) ? list : []) {
      const lat = Number(r.lat);
      const lng = Number(r.lon);
      if (Number.isFinite(lat) && Number.isFinite(lng) && r.display_name) out.push({ label: r.display_name, lat, lng });
    }
  } catch {
    /* Google's answers, if any, are enough */
  }
  // The same place twice (Google and OpenStreetMap agree): keep the first.
  return out.filter((p, i) => out.findIndex((o) => Math.abs(o.lat - p.lat) < 0.0003 && Math.abs(o.lng - p.lng) < 0.0003) === i).slice(0, 8);
}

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
  const [query, setQuery] = useState('');
  const [places, setPlaces] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const searchAbort = useRef<AbortController | null>(null);

  // Search as the user types (after a short pause): the list of places, a click puts the pin there.
  useEffect(() => {
    const q = query.trim();
    searchAbort.current?.abort();
    if (q.length < 3) {
      setPlaces([]);
      setSearching(false);
      setSearched(false);
      return;
    }
    const abort = new AbortController();
    searchAbort.current = abort;
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchPlaces(q, lastPicked.current ?? value ?? DEFAULT_CENTER, abort.signal)
        .then((list) => {
          if (abort.signal.aborted) return;
          setPlaces(list);
          setSearched(true);
        })
        .finally(() => !abort.signal.aborted && setSearching(false));
    }, 450);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  const choosePlace = (p: Place) => {
    const point = { lat: p.lat, lng: p.lng };
    setPlaces([]);
    setSearched(false);
    setQuery(p.label);
    // The pin and the map go there, like a point given from outside, and the point is picked.
    if (marker.current && map.current) {
      marker.current.setPosition(point);
      marker.current.setMap(map.current);
      map.current.setCenter(point);
      map.current.setZoom(17);
    }
    if (frameReady) frame.current?.contentWindow?.postMessage({ pickerSet: point }, '*');
    pick.current(point);
  };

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

  const searchBar = (
    <div className="relative">
      <Search size={16} className="pointer-events-none absolute left-3 top-2.5 text-slate-400" aria-hidden />
      <input
        type="search"
        className="w-full rounded-md border border-slate-300 py-2 pl-9 pr-9 text-sm"
        placeholder="Rechercher une adresse, un quartier, un magasin… (comme sur Google Maps)"
        aria-label="Rechercher un lieu"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (places[0]) choosePlace(places[0]);
          }
        }}
        autoComplete="off"
      />
      {searching && <Loader2 size={16} className="absolute right-3 top-2.5 animate-spin text-slate-400" aria-hidden />}
      {(places.length > 0 || (searched && !searching)) && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg" role="listbox" aria-label="Lieux trouvés">
          {places.length ? (
            places.map((p, i) => (
              <li key={`${p.lat},${p.lng},${i}`}>
                <button type="button" role="option" aria-selected={false} className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-slate-50" onClick={() => choosePlace(p)}>
                  <MapPin size={14} className="mt-0.5 shrink-0 text-blue-600" aria-hidden />
                  <span>{p.label}</span>
                </button>
              </li>
            ))
          ) : (
            <li className="px-3 py-2 text-slate-500">Aucun lieu trouvé. Essayez un autre nom, ou cliquez sur la carte.</li>
          )}
        </ul>
      )}
    </div>
  );

  return (
    <div className="space-y-2">
      {searchBar}
      {googleFailed ? (
        <iframe ref={frame} title="Choisir le point de livraison" srcDoc={LEAFLET_PAGE} className="w-full rounded-xl border border-slate-200" style={{ height }} />
      ) : (
        <div ref={box} className="w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100" style={{ height }} role="application" aria-label="Carte : cliquez pour choisir le point de livraison" />
      )}
    </div>
  );
}
