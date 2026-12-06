export type LatLng = { lat: number; lng: number };
export type MapsListener = { remove: () => void };
export type GoogleMapInstance = {
  setCenter: (point: LatLng) => void;
  fitBounds: (bounds: unknown, padding?: number) => void;
  getZoom: () => number | undefined;
  setZoom: (zoom: number) => void;
};
export type MapOverlay = { setMap: (map: GoogleMapInstance | null) => void; addListener: (event: string, callback: () => void) => MapsListener };
export type GoogleMapsApi = {
  maps: {
    Map: new (element: HTMLElement, options: Record<string, unknown>) => GoogleMapInstance;
    Marker: new (options: Record<string, unknown>) => MapOverlay;
    Polyline: new (options: Record<string, unknown>) => MapOverlay;
    LatLngBounds: new () => { extend: (point: LatLng) => void };
    InfoWindow: new () => { setContent: (content: HTMLElement) => void; open: (options: Record<string, unknown>) => void; close: () => void };
    SymbolPath: { CIRCLE: unknown };
    Point: new (x: number, y: number) => unknown;
    Size: new (width: number, height: number) => unknown;
    event: { clearInstanceListeners: (target: unknown) => void; addListenerOnce: (target: unknown, name: string, callback: () => void) => MapsListener };
    Geocoder: new () => { geocode: (request: { address: string; region?: string }) => Promise<{ results: { geometry: { location: { lat: () => number; lng: () => number } } }[] }> };
  };
};
export const GOOGLE_MAPS_KEY = String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
let pending: Promise<GoogleMapsApi> | null = null;
let authenticationError = false;
const authListeners = new Set<() => void>();
export function onGoogleMapsAuthFailure(listener: () => void) {
  authListeners.add(listener);
  if (authenticationError) listener();
  return () => { authListeners.delete(listener); };
}
/** One script and one callback, shared by every map in the application. */
export function loadGoogleMaps(): Promise<GoogleMapsApi> {
  if (!GOOGLE_MAPS_KEY) return Promise.reject(new Error('Google Maps n’est pas configuré.'));
  if (authenticationError) return Promise.reject(new Error('Google Maps refuse la connexion.'));
  const target = window as unknown as { google?: GoogleMapsApi; __boukirGoogleMapsReady?: () => void; gm_authFailure?: () => void };
  if (target.google?.maps?.Map) return Promise.resolve(target.google);
  if (pending) return pending;
  pending = new Promise<GoogleMapsApi>((resolve, reject) => {
    const previousAuthFailure = target.gm_authFailure;
    let completed = false;
    const script = document.createElement('script');
    const fail = (message: string) => {
      if (completed) return;
      completed = true;
      window.clearTimeout(timeout);
      script.remove();
      pending = null;
      delete target.__boukirGoogleMapsReady;
      reject(new Error(message));
    };
    const timeout = window.setTimeout(() => fail('Google Maps met trop de temps à répondre.'), 20000);
    target.gm_authFailure = () => {
      authenticationError = true;
      authListeners.forEach((listener) => listener());
      previousAuthFailure?.();
      fail('Google Maps refuse la connexion.');
    };
    target.__boukirGoogleMapsReady = () => {
      if (completed) return;
      if (!target.google?.maps?.Map) return fail('Google Maps est indisponible.');
      completed = true;
      window.clearTimeout(timeout);
      delete target.__boukirGoogleMapsReady;
      resolve(target.google);
    };
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GOOGLE_MAPS_KEY)}&v=weekly&language=fr&region=MA&loading=async&callback=__boukirGoogleMapsReady`;
    script.async = true;
    script.onerror = () => fail('Impossible de joindre Google Maps.');
    document.head.appendChild(script);
  });
  return pending;
}
