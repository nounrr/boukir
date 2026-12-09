import logoGold from '../components/logo-gold.png';

// Same store position as backend/utils/geo.js and the ecommerce contact page.
export const BOUKIR_STORE = {
  name: 'Boukir Diamond',
  position: { lat: 35.7532036, lng: -5.8421462 },
  address: 'Ikamat Redouan 1, Azib Haj Kaddour, locaux 1 et 2, Tanger',
  mapsUrl: 'https://www.google.com/maps/search/?api=1&query=35.7532036,-5.8421462',
  logo: logoGold,
} as const;

type LandmarkMaps = {
  Marker: new (options: Record<string, unknown>) => {
    addListener?: (event: string, callback: () => void) => unknown;
    setMap: (map: null) => void;
  };
  Point: new (x: number, y: number) => unknown;
  Size: new (width: number, height: number) => unknown;
  InfoWindow: new () => {
    setContent: (content: HTMLElement) => void;
    open: (options: Record<string, unknown>) => void;
    close: () => void;
  };
};

/** One permanent store marker per map, independent of GPS polling and vehicle clicks. */
export function addBoukirMapLandmark(maps: LandmarkMaps, map: unknown) {
  const marker = new maps.Marker({
    map, position: BOUKIR_STORE.position, title: `${BOUKIR_STORE.name} — Magasin`,
    icon: {
      url: BOUKIR_STORE.logo, scaledSize: new maps.Size(56, 50),
      anchor: new maps.Point(28, 50), labelOrigin: new maps.Point(28, -10),
    },
    label: { text: BOUKIR_STORE.name, color: '#713f12', fontSize: '13px', fontWeight: '700', className: 'boukir-map-label' },
    zIndex: 100,
  });
  const popup = new maps.InfoWindow();
  const listener = marker.addListener?.('click', () => {
    const content = document.createElement('div');
    content.style.cssText = 'max-width:260px;color:#0f172a;font:13px system-ui;line-height:1.5';
    const logo = document.createElement('img');
    logo.src = BOUKIR_STORE.logo; logo.alt = BOUKIR_STORE.name; logo.width = 56; logo.height = 50;
    logo.style.objectFit = 'contain';
    const title = document.createElement('strong'); title.textContent = BOUKIR_STORE.name;
    const address = document.createElement('p'); address.textContent = BOUKIR_STORE.address;
    const link = document.createElement('a');
    link.href = BOUKIR_STORE.mapsUrl; link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.textContent = 'Ouvrir dans Google Maps'; link.style.color = '#1d4ed8';
    content.append(logo, document.createElement('br'), title, address, link);
    popup.setContent(content); popup.open({ map, anchor: marker });
  });
  return () => {
    if (listener && typeof listener === 'object' && 'remove' in listener && typeof listener.remove === 'function') listener.remove();
    popup.close(); marker.setMap(null);
  };
}
