import { useId, useState, type ReactNode, type FormEvent } from 'react';
import { CalendarDays, Clock3, Navigation, RefreshCw } from 'lucide-react';
import GpsMap, { type GpsMapPoint } from './GpsMap';
import VehicleCockpit from './VehicleCockpit';
import { useAuth } from '../hooks/redux';
import { useGetVehiclePeriodQuery, type VehiclePeriod } from '../store/api/gpsApi';
import { duration } from '../utils/gpsFormat';
import { gpsDateTime, gpsPeriod, moroccoInput, periodDefaults, splitGpsTrail } from '../utils/gpsPeriod';
const VIEWERS = ['PDG', 'ManagerPlus', 'Manager', 'ChefChauffeur'];

/** Same period controls in the vehicle modal and the complete GPS detail screen. */
export default function VehicleTripPanel({ vehicleId, showStatistics = true, renderDetails }: { vehicleId: number; showStatistics?: boolean; renderDetails?: (data: VehiclePeriod) => ReactNode }) {
  const { user } = useAuth();
  if (!VIEWERS.includes(String(user?.role ?? ''))) return null;
  return <TripContent key={vehicleId} vehicleId={vehicleId} showStatistics={showStatistics} renderDetails={renderDetails} />;
}
function TripContent({ vehicleId, showStatistics, renderDetails }: { vehicleId: number; showStatistics: boolean; renderDetails?: (data: VehiclePeriod) => ReactNode }) {
  const inputId = useId();
  const [draft, setDraft] = useState(periodDefaults);
  const [applied, setApplied] = useState(periodDefaults);
  const [formError, setFormError] = useState('');
  const checked = gpsPeriod(draft.from, draft.to);
  const queryRange = gpsPeriod(applied.from, applied.to);
  const invalid = Boolean(checked.error);
  const dirty = draft.from !== applied.from || draft.to !== applied.to;
  const request = useGetVehiclePeriodQuery({ id: vehicleId, from: queryRange.from ?? '', to: queryRange.to ?? '' }, { skip: vehicleId <= 0 || Boolean(queryRange.error), refetchOnMountOrArgChange: true });
  const data = !dirty && !invalid && !request.isFetching && !request.isError ? request.currentData : undefined;
  const now = moroccoInput();
  const oldest = moroccoInput(new Date(Date.now() - 30 * 86400000)).slice(0, 10) + 'T00:00';
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (checked.error) { setFormError(checked.error); return; }
    setFormError('');
    if (!dirty) void request.refetch();
    else setApplied({ ...draft });
  };
  const today = () => { const range = periodDefaults(); setDraft(range); setApplied(range); setFormError(''); if (range.from === applied.from && range.to === applied.to) void request.refetch(); };
  const error = (request.error as { status?: number; data?: { message?: string } } | undefined);
  const points: GpsMapPoint[] = data ? data.stats.stops.map((stop, index) => ({ id: `stop-${index}`, label: '', lat: stop.latitude, lng: stop.longitude, color: '#64748b', small: true, info: `Arrêt du ${gpsDateTime(stop.from)} au ${gpsDateTime(stop.to)} · ${duration(stop.minutes)}` })) : [];

  return (
    <section aria-label="Trajet du véhicule par période" className="min-w-0 space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div><p className="mb-1 text-[10px] font-bold uppercase tracking-[0.15em] text-blue-700">Historique</p><h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><Navigation className="h-5 w-5 text-blue-600" /> Trajet sur la période</h2><p className="mt-1 text-xs text-slate-600">Heure du Maroc · Historique conservé 30 jours</p></div>
          <button type="button" onClick={today} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><CalendarDays className="h-4 w-4" /> Aujourd’hui</button>
        </div>
        <form onSubmit={submit} className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <label htmlFor={`${inputId}-from`} className="min-w-0 text-sm font-medium text-slate-700">Début — date et heure<input id={`${inputId}-from`} type="datetime-local" step="60" required min={oldest} max={draft.to || now} value={draft.from} onChange={(event) => { setDraft((old) => ({ ...old, from: event.target.value })); setFormError(''); }} className="mt-1.5 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100" /></label>
          <label htmlFor={`${inputId}-to`} className="min-w-0 text-sm font-medium text-slate-700">Fin — date et heure<input id={`${inputId}-to`} type="datetime-local" step="60" required min={draft.from || oldest} max={now} value={draft.to} onChange={(event) => { setDraft((old) => ({ ...old, to: event.target.value })); setFormError(''); }} className="mt-1.5 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100" /></label>
          <button type="submit" disabled={request.isFetching} className="inline-flex min-h-11 items-center justify-center gap-2 self-end rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"><RefreshCw className={`h-4 w-4 ${request.isFetching ? 'animate-spin' : ''}`} /> Afficher le trajet</button>
        </form>
        {(formError || checked.error) && <p role="alert" className="mt-3 text-sm font-medium text-red-700">{formError || checked.error}</p>}
      </div>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4" aria-label="Carte et bilan du trajet">
      {invalid ? <p role="status" className="flex min-h-52 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-5 text-center text-sm text-slate-600">Choisissez une période valide pour afficher le trajet sur la carte.</p> : dirty ? <p role="status" className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-800">Cliquez sur « Afficher le trajet » pour charger la période choisie.</p> : request.isFetching ? <div role="status" className="flex h-72 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-600"><Clock3 className="mr-2 h-4 w-4 animate-pulse" /> Chargement du trajet…</div> : request.isError ? <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"><p>{error?.status === 403 ? 'Le GPS est réservé à la direction et au chef chauffeur.' : error?.status === 404 ? 'Véhicule introuvable.' : error?.data?.message || 'Le trajet n’a pas pu être chargé.'}</p><button type="button" onClick={() => void request.refetch()} className="mt-2 font-semibold underline">Réessayer</button></div> : null}
      {data && <>
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 px-4 py-3"><div><p className="font-semibold text-slate-900">{[data.vehicule.nom, data.vehicule.immatriculation].filter(Boolean).join(' · ')}</p><p className="mt-1 text-xs text-slate-600">Du {gpsDateTime(queryRange.from)} au {gpsDateTime(queryRange.to)}</p></div><span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{data.points.length.toLocaleString('fr-FR')} points GPS</span></div>
          {data.points.length ? <GpsMap points={points} trail={data.points.map((point) => [point.latitude, point.longitude])} trailSegments={splitGpsTrail(data.points)} frameKey={`${vehicleId}-${queryRange.from}-${queryRange.to}`} height={500} /> : <div role="status" className="flex min-h-52 flex-col items-center justify-center gap-2 bg-slate-50 px-5 py-8 text-center"><Navigation className="h-7 w-7 text-slate-400" /><p className="font-semibold text-slate-800">Aucun point GPS sur cette période</p><p className="max-w-lg text-sm text-slate-600">Essayez une autre période. Le trajet apparaît uniquement lorsque le boîtier ou le téléphone a enregistré des positions.</p></div>}
          {data.points.length > 0 && <div className="flex flex-wrap gap-x-5 gap-y-2 px-4 py-3 text-xs text-slate-600"><span><b className="text-blue-700">D</b> Départ · {gpsDateTime(data.stats.first_at)}</span><span><b className="text-green-700">A</b> Arrivée · {gpsDateTime(data.stats.last_at)}</span><span>Tracé des positions enregistrées ; interruptions du signal non reliées.</span></div>}
        </div>
        {showStatistics && <section aria-label="Bilan du trajet" className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3"><h3 className="text-sm font-semibold text-slate-900">Bilan du trajet sélectionné</h3><span className="text-xs text-slate-500">{data.stats.stops.length} arrêt{data.stats.stops.length === 1 ? '' : 's'} de 5 min ou plus</span></div>
          <dl className="grid min-w-0 grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">{[['Distance parcourue', `${data.stats.distance_km.toLocaleString('fr-FR')} km`], ['Vitesse moyenne', data.stats.avg_kmh == null ? '—' : `${Math.round(data.stats.avg_kmh)} km/h`], ['Vitesse maximale', data.stats.max_kmh == null ? '—' : `${data.stats.max_kmh} km/h`], ['Conduite', duration(data.stats.driving_minutes)], ['À l’arrêt', duration(data.stats.stopped_minutes)]].map(([label, value], index) => <div key={label} className={`min-w-0 px-4 py-4 ${index === 0 ? 'bg-sky-50/70' : ''}`}><dt className="text-xs text-slate-500">{label}</dt><dd className={`mt-1 break-words text-lg font-semibold tabular-nums ${index === 0 ? 'text-blue-800' : 'text-slate-900'}`}>{value}</dd></div>)}</dl>
        </section>}
        {renderDetails?.(data)}
      </>}
      </div>
      <aside className="min-w-0" aria-label="Compteur et état du véhicule"><VehicleCockpit vehicleId={vehicleId} initial={request.data} compact /></aside>
      </div>
    </section>
  );
}
