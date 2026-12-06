import { useEffect, useRef, useState } from 'react';
import type { GoogleMapInstance, GoogleMapsApi, MapOverlay } from '../utils/googleMaps';
import { loadGoogleMaps, onGoogleMapsAuthFailure } from '../utils/googleMaps';
import { addBoukirMapLandmark, BOUKIR_STORE } from '../utils/boukirMapLandmark';

export type GpsMapPoint = { id: string | number; label: string; lat: number; lng: number; color: string; info: string; small?: boolean; clickable?: boolean };
type Coordinate = [number, number];
const coordinate = (value: Coordinate) => ({ lat: value[0], lng: value[1] });
const validCoordinate = ([lat, lng]: Coordinate) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** Recorded GPS positions on Google Maps; never substitutes a different map provider. */
export default function GpsMap({ points, trail = [], trailSegments, road = [], roadDashed = false, fitTrail = true, frameKey = 'all', height = 420, onPick }: {
  points: GpsMapPoint[];
  trail?: Coordinate[];
  trailSegments?: Coordinate[][];
  road?: Coordinate[];
  roadDashed?: boolean;
  fitTrail?: boolean;
  frameKey?: string;
  height?: number;
  onPick?: (id: string | number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<GoogleMapInstance | null>(null);
  const api = useRef<GoogleMapsApi | null>(null);
  const framed = useRef<string | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const payload = JSON.stringify({ points, trail, trailSegments, road, roadDashed, fitTrail, frameKey });

  useEffect(() => {
    let alive = true;
    let removeStore: (() => void) | undefined;
    setReady(false);
    setError('');
    const offAuth = onGoogleMapsAuthFailure(() => { if (alive) { setError('Google Maps refuse la connexion. Réessayez dans quelques instants.'); setReady(false); } });
    loadGoogleMaps().then((google) => {
      if (!alive || !box.current) return;
      api.current = google;
      map.current = new google.maps.Map(box.current, { center: BOUKIR_STORE.position, zoom: 12, streetViewControl: false, mapTypeControl: true, fullscreenControl: true, gestureHandling: 'cooperative' });
      removeStore = addBoukirMapLandmark(google.maps, map.current);
      framed.current = null;
      setReady(true);
    }).catch((reason: unknown) => { if (alive) setError(reason instanceof Error ? reason.message : 'Impossible de charger Google Maps.'); });
    return () => {
      alive = false;
      offAuth();
      removeStore?.();
      if (map.current && api.current) api.current.maps.event.clearInstanceListeners(map.current);
      map.current = null;
      api.current = null;
    };
  }, [attempt]);

  useEffect(() => {
    const google = api.current;
    const currentMap = map.current;
    if (!ready || !google || !currentMap) return;
    const data = JSON.parse(payload) as { points: GpsMapPoint[]; trail: Coordinate[]; trailSegments?: Coordinate[][]; road: Coordinate[]; roadDashed: boolean; fitTrail: boolean; frameKey: string };
    const bounds = new google.maps.LatLngBounds();
    const overlays: MapOverlay[] = [];
    const popup = new google.maps.InfoWindow();
    let count = 0;
    const extend = (position: { lat: number; lng: number }) => { bounds.extend(position); count += 1; };
    extend(BOUKIR_STORE.position);
    const addMarker = (position: { lat: number; lng: number }, options: Record<string, unknown>, info: string, onClick?: () => void, includeInBounds = true) => {
      const marker = new google.maps.Marker({ map: currentMap, position, ...options });
      marker.addListener('click', () => {
        const content = document.createElement('div'); content.textContent = info; content.style.cssText = 'max-width:260px;color:#0f172a;font:13px system-ui;line-height:1.5';
        popup.setContent(content); popup.open({ map: currentMap, anchor: marker }); onClick?.();
      });
      overlays.push(marker); if (includeInBounds) extend(position);
    };
    const line = data.trail.filter(validCoordinate);
    const road = data.road.filter(validCoordinate).map(coordinate);
    if (road.length > 1) {
      road.forEach(extend);
      overlays.push(new google.maps.Polyline({
        map: currentMap, path: road, strokeColor: '#2563eb', strokeWeight: 5,
        strokeOpacity: data.roadDashed ? 0 : 0.9,
        icons: data.roadDashed ? [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, scale: 3 }, repeat: '14px' }] : undefined,
      }));
    }
    const fitTrail = data.fitTrail || !data.points.length;
    const segments = data.trailSegments ?? [line];
    for (const segment of segments) {
      const valid = segment.filter(validCoordinate);
      if (fitTrail) valid.forEach((point) => extend(coordinate(point)));
      if (valid.length > 1) overlays.push(new google.maps.Polyline({ map: currentMap, path: valid.map(coordinate), strokeColor: road.length ? '#D4A017' : '#2563eb', strokeOpacity: 0.95, strokeWeight: 5, geodesic: false, zIndex: 2 }));
    }
    if (line.length) {
      addMarker(coordinate(line[0]), { icon: { path: google.maps.SymbolPath.CIRCLE, scale: 14, fillColor: '#2563eb', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 }, title: 'Départ du trajet', label: { text: 'D', color: '#fff', fontWeight: '700' }, zIndex: 20 }, 'Départ du trajet enregistré', undefined, fitTrail);
      if (line.length > 1) addMarker(coordinate(line[line.length - 1]), { icon: { path: google.maps.SymbolPath.CIRCLE, scale: 14, fillColor: '#15803d', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 }, title: 'Arrivée du trajet', label: { text: 'A', color: '#fff', fontWeight: '700' }, zIndex: 21 }, 'Arrivée du trajet enregistré', undefined, fitTrail);
    }
    for (const point of data.points) {
      if (!validCoordinate([point.lat, point.lng])) continue;
      addMarker({ lat: point.lat, lng: point.lng }, {
        title: point.label || point.info,
        icon: { path: google.maps.SymbolPath.CIRCLE, scale: point.small ? 5 : 9, fillColor: point.color, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2, labelOrigin: new google.maps.Point(0, -23) },
        label: !point.small && point.label ? { text: point.label, color: '#0f172a', fontSize: '11px', fontWeight: '700' } : undefined,
        zIndex: point.small ? 5 : 30,
      }, point.info, point.clickable ? () => pick.current?.(point.id) : undefined);
    }
    let zoomListener: { remove: () => void } | undefined;
    if (count && framed.current !== data.frameKey) {
      framed.current = data.frameKey;
      currentMap.fitBounds(bounds, 55);
      zoomListener = google.maps.event.addListenerOnce(currentMap, 'idle', () => { if ((currentMap.getZoom() ?? 0) > 16) currentMap.setZoom(16); });
    }
    return () => { zoomListener?.remove(); popup.close(); overlays.forEach((overlay) => { google.maps.event.clearInstanceListeners(overlay); overlay.setMap(null); }); };
  }, [ready, payload]);

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-100" style={{ height }}>
      <div ref={box} className="h-full w-full" role="region" aria-label="Carte Google Maps des véhicules" />
      {!ready && !error && <div role="status" className="absolute inset-0 flex items-center justify-center bg-slate-50 text-sm text-slate-600">Chargement de Google Maps…</div>}
      {error && <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-50 p-5 text-center"><p className="max-w-md text-sm text-slate-700">{error}</p><button type="button" onClick={() => setAttempt((value) => value + 1)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">Réessayer Google Maps</button></div>}
    </div>
  );
}
