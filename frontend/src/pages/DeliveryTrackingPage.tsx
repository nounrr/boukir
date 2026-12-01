import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Clock3, MapPin, Navigation, Truck } from 'lucide-react';
import GpsMap, { type GpsMapPoint } from '../components/GpsMap';

type Tracking =
  | { state: 'ended'; numero: string; delivered: boolean }
  | { state: 'shipping'; numero: string; carrier: string | null }
  | {
      state: 'on_the_way';
      numero: string;
      started_at: string;
      started_minutes?: number | null;
      vehicule: string | null;
      chauffeur: string | null;
      position: { latitude: number; longitude: number; vitesse_kmh: number | null; recorded_at: string; live: boolean } | null;
      destination: { lat: number; lng: number } | null;
      arrival: { distance_km: number; eta_minutes: number; eta_range: [number, number]; nearby: boolean } | null;
    };

const REFRESH_MS = 15000;
const clock = (d: Date) => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/** Public page behind a customer's tracking link: where the truck is, the delivery point, distance and time left. */
export default function DeliveryTrackingPage() {
  const { token = '' } = useParams();
  const [data, setData] = useState<Tracking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const res = await fetch(`/api/delivery-tracking/public/${encodeURIComponent(token)}`, { cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        if (!alive) return;
        if (!res.ok) {
          setError(body?.message || 'Lien de suivi invalide.');
          return;
        }
        setError(null);
        setData(body as Tracking);
        setCheckedAt(new Date());
        // Nothing left to follow once the delivery is over.
        if ((body as Tracking).state === 'on_the_way') timer = setTimeout(load, REFRESH_MS);
      } catch {
        if (!alive) return;
        setError('Connexion impossible, nouvel essai dans quelques secondes…');
        timer = setTimeout(load, REFRESH_MS);
      }
    };
    void load();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [token]);

  const points: GpsMapPoint[] = [];
  if (data?.state === 'on_the_way') {
    if (data.destination) points.push({ id: 'dest', label: 'Votre adresse', lat: data.destination.lat, lng: data.destination.lng, color: '#f97316', info: 'Point de livraison' });
    if (data.position) points.push({ id: 'truck', label: 'Livreur', lat: data.position.latitude, lng: data.position.longitude, color: data.position.live ? '#2563eb' : '#64748b', info: data.vehicule || 'Véhicule de livraison' });
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900">
      <div className="mx-auto max-w-2xl space-y-4">
        <header className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-blue-600 text-white"><Truck size={22} /></span>
          <div>
            <h1 className="text-lg font-bold">Suivi de votre livraison</h1>
            {data && <p className="text-sm text-slate-600">Bon {data.numero}</p>}
          </div>
        </header>

        {error && !data && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {!data && !error && <p className="text-sm text-slate-500">Chargement…</p>}

        {data?.state === 'shipping' && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 text-center">
            <p className="font-semibold">Commande expédiée{data.carrier ? ` par ${data.carrier}` : ' par transporteur'}.</p>
            <p className="mt-1 text-sm text-slate-600">Le suivi en direct n’est disponible que pour les livraisons Boukir.</p>
          </section>
        )}

        {data?.state === 'ended' && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 text-center">
            <CheckCircle2 className="mx-auto mb-2 text-teal-600" size={36} />
            <p className="font-semibold">{data.delivered ? 'Votre livraison a été effectuée.' : 'Cette tournée de livraison est terminée.'}</p>
            <p className="mt-1 text-sm text-slate-600">Le suivi n’est plus disponible pour ce lien.</p>
          </section>
        )}

        {data?.state === 'on_the_way' && (
          <>
            <section className="grid grid-cols-2 gap-3" aria-live="polite">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="flex items-center gap-1.5 text-xs text-slate-500"><Clock3 size={14} /> Temps restant estimé</p>
                <p className="mt-1 text-2xl font-bold text-blue-700">
                  {data.arrival ? (data.arrival.nearby ? 'Il arrive' : `~${data.arrival.eta_minutes} min`) : '—'}
                </p>
                {data.arrival && !data.arrival.nearby && (
                  <p className="text-xs text-slate-500">
                    entre {data.arrival.eta_range[0]} et {data.arrival.eta_range[1]} min · vers {clock(new Date(Date.now() + data.arrival.eta_minutes * 60000))}
                  </p>
                )}
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="flex items-center gap-1.5 text-xs text-slate-500"><Navigation size={14} /> Distance restante</p>
                <p className="mt-1 text-2xl font-bold">{data.arrival ? `${data.arrival.distance_km} km` : '—'}</p>
                <p className="text-xs text-slate-500">par la route, estimation</p>
              </div>
            </section>
            {!data.destination && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                Votre point de livraison n’est pas encore localisé : le temps restant s’affichera dès qu’il le sera.
              </p>
            )}
            {!data.position?.live && (
              <p className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-600">
                {data.position ? 'Position du véhicule momentanément indisponible : dernière position connue affichée.' : 'Position du véhicule en attente du GPS.'}
              </p>
            )}
            {points.length > 0 && <GpsMap points={points} frameKey="client" height={380} />}
            <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
              <p className="flex items-center gap-2"><Truck size={15} className="text-slate-400" /> {data.started_minutes != null ? `En route depuis ${data.started_minutes < 60 ? `${data.started_minutes} min` : `${Math.floor(data.started_minutes / 60)} h ${String(data.started_minutes % 60).padStart(2, '0')}`}` : 'En route'}{data.vehicule ? ` · ${data.vehicule}` : ''}{data.chauffeur ? ` · livreur : ${data.chauffeur}` : ''}</p>
              <p className="mt-1 flex items-center gap-2"><MapPin size={15} className="text-slate-400" /> Mise à jour automatique{checkedAt ? ` · ${clock(checkedAt)}` : ''}</p>
              {error && <p className="mt-1 text-xs text-amber-700">{error}</p>}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
