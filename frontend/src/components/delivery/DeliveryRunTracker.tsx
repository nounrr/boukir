import { useState } from 'react';
import { Copy, MapPin, Pencil, Route, Truck } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import DeliveryRouteMap, { type RouteStop, type RouteTruck } from './DeliveryRouteMap';
import { BonLocationDialog } from './DeliveryBonLocations';
import { DeliveryModeBadge, DeliveryModeFields } from './DeliveryMode';
import { showSuccess } from '../../utils/notifications';
import { useDeliveryRunTrackingQuery, useSetDeliveryModeMutation, type DeliveryRunTracking } from '../../store/api/deliveryRunsApi';

const time = (s: string | null | undefined) => (s ? new Date(s).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '—');
const minutesAgo = (s: string) => Math.max(0, Math.round((Date.now() - new Date(s).getTime()) / 60000));
/** Path length in km, from consecutive GPS points. */
function pathKm(trail: DeliveryRunTracking['trail']) {
  let km = 0;
  for (let i = 1; i < trail.length; i += 1) {
    const [a, b] = [trail[i - 1], trail[i]];
    const rad = Math.PI / 180;
    const h = Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
    km += 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return km;
}
/**
 * The customer opens the link on the public website: the back office's own domain asks for the staff's client
 * certificate, which customers do not have.
 */
const ECOM_URL = String(import.meta.env.VITE_ECOM_PUBLIC_URL || 'https://boukirdiamond.com').replace(/\/+$/, '');
const trackingUrl = (token: string) => `${ECOM_URL}/fr/suivi-livraison/${token}`;

/**
 * The direction follows a run: truck path since departure (to the return when finished), live position, the road
 * left through the customers still to deliver, and each bon. Shown inline on the deliveries page for the runs on the
 * road, and in a window for a finished run.
 */
export function RunTrackingView({ runId, inProgress, mapHeight = 460 }: { runId: number; inProgress: boolean; mapHeight?: number }) {
  const query = useDeliveryRunTrackingQuery(runId, { pollingInterval: inProgress ? 15000 : 0, refetchOnFocus: true });
  const [editing, setEditing] = useState<DeliveryRunTracking['items'][number] | null>(null);
  const [setMode, modeState] = useSetDeliveryModeMutation();
  const data = query.data;
  // The customers: a numbered pin each (rank on the road left), ticked or crossed once done.
  const stopsOnMap: RouteStop[] = (data?.items || [])
    .filter((i) => i.destination)
    .map((i) => ({
      id: `bon-${i.queue_id}`,
      label: i.numero,
      lat: i.destination!.lat,
      lng: i.destination!.lng,
      order: i.arrival?.order,
      state: i.outcome === 'delivered' ? 'delivered' : i.outcome === 'failed' ? 'failed' : 'todo',
      info: `${i.numero} · ${i.contact_nom || 'Sans contact'}${i.arrival ? ` · ${i.arrival.distance_km} km · ~${i.arrival.eta_minutes} min` : ''}`,
    }));
  const p = data?.position ?? null;
  const lastTrail = data?.trail.length ? data.trail[data.trail.length - 1] : null;
  const truckOnMap: RouteTruck | null = data
    ? p
      ? { lat: p.latitude, lng: p.longitude, label: data.run.vehicule_nom, live: !!p.live, info: `${data.run.vehicule_nom} · ${p.vitesse_kmh != null ? `${Math.round(p.vitesse_kmh)} km/h · ` : ''}il y a ${minutesAgo(p.recorded_at)} min` }
      : lastTrail
        ? { lat: lastTrail.latitude, lng: lastTrail.longitude, label: inProgress ? data.run.vehicule_nom : 'Fin', live: false, info: `Dernier point · ${time(lastTrail.recorded_at)}` }
        : null
    : null;
  const trail = (data?.trail || []).map((t) => [t.latitude, t.longitude] as [number, number]);
  // The road left: the server's (through the stops still to deliver, in order, from the truck or its last known
  // position), else straight dashed lines through them.
  const truck = p ? ([p.latitude, p.longitude] as [number, number]) : null;
  const stops = inProgress && data ? data.items.filter((i) => !i.outcome && i.delivery_mode !== 'shipping' && i.destination) : [];
  const road: [number, number][] =
    truck && data?.route?.path?.length ? [truck, ...data.route.path] : truck && stops.length && inProgress ? [truck, ...stops.map((i) => [i.destination!.lat, i.destination!.lng] as [number, number])] : [];
  const eta = inProgress && data?.route ? `~${data.route.eta_minutes} min · ${data.route.distance_km.toLocaleString('fr-FR')} km · ${stops.length} arrêt${stops.length > 1 ? 's' : ''}` : null;

  return (
    <div className="space-y-2">
    {query.isError && <p role="alert" className="text-sm text-rose-700">Suivi indisponible.</p>}
    {data && (
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-2">
          <DeliveryRouteMap truck={truckOnMap} stops={stopsOnMap} road={road} roadDashed={!data.route} trail={trail} eta={eta} frameKey={`run-${runId}`} height={mapHeight} />
          {road.length > 1 && (
            <p className="text-sm font-medium text-blue-800">
              Itinéraire restant{data.route ? ` : ${data.route.distance_km.toLocaleString('fr-FR')} km · ~${data.route.eta_minutes} min` : ' (lignes droites, itinéraire routier indisponible)'} · {stops.length} arrêt{stops.length > 1 ? 's' : ''}
            </p>
          )}
          <p className="flex flex-wrap gap-3 text-xs text-slate-500">
            <span><span className="mr-1 inline-block h-1 w-5 rounded bg-[#D4A017] align-middle" />déjà parcouru</span>
            <span><span className="mr-1 inline-block h-1 w-5 rounded bg-blue-600 align-middle" />reste à faire</span>
          </p>
          <p className="text-xs text-slate-500">
            {trail.length
              ? `Trajet : ${trail.length} points GPS · ${pathKm(data.trail).toFixed(1)} km depuis le départ.`
              : 'Aucun point GPS enregistré depuis le départ (boîtier AlloGPS non relié ou téléphone du chauffeur éteint).'}
            {data.position && !data.position.live && ` Dernière position il y a ${minutesAgo(data.position.recorded_at)} min.`}
          </p>
        </div>
        <ul className="space-y-2" aria-label="Bons de la tournée">
          {data.items.map((i) => (
            <li key={i.queue_id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
              <div className="flex items-start gap-2">
                <MapPin size={15} className={i.destination ? 'mt-0.5 text-orange-500' : 'mt-0.5 text-slate-300'} aria-hidden />
                <div className="min-w-0 flex-1">
                  <strong>{i.numero}</strong> <span className="text-xs text-slate-500">{i.bon_type}</span>
                  <span className="block truncate text-xs text-slate-600">{i.contact_nom || 'Sans contact'}</span>
                  <span className="my-1 block">
                    {inProgress && !i.outcome ? (
                      <DeliveryModeFields
                        value={{ delivery_mode: i.delivery_mode, carrier: i.carrier }}
                        label={i.numero}
                        disabled={modeState.isLoading}
                        saveCarrierOnBlur
                        onChange={(v) => void setMode({ queue_id: i.queue_id, ...v })}
                      />
                    ) : (
                      <DeliveryModeBadge mode={i.delivery_mode} carrier={i.carrier} />
                    )}
                  </span>
                  {i.outcome ? (
                    <span className={'text-xs font-semibold ' + (i.outcome === 'delivered' ? 'text-teal-700' : 'text-rose-700')}>{i.outcome === 'delivered' ? 'Livré' : 'Non livré'}</span>
                  ) : i.arrival ? (
                    <span className="text-xs font-semibold text-blue-700">
                      {i.arrival.order ? `Arrêt ${i.arrival.order} · ` : ''}
                      {i.arrival.nearby ? 'Sur place' : `${i.arrival.distance_km} km · ~${i.arrival.eta_minutes} min`}
                    </span>
                  ) : !i.destination && i.delivery_mode !== 'shipping' ? (
                    <span className="text-xs text-amber-700">Pas de point de livraison</span>
                  ) : null}
                </div>
              </div>
              {inProgress && !i.outcome && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs" onClick={() => setEditing(i)}>
                    <Pencil size={12} /> {i.destination ? 'Modifier le point' : 'Ajouter le point'}
                  </button>
                  {i.tracking_token && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded border border-blue-200 px-2 py-1 text-xs text-blue-700"
                      onClick={async () => {
                        const url = trackingUrl(i.tracking_token as string);
                        try {
                          await navigator.clipboard.writeText(url);
                          void showSuccess('Lien copié. Facultatif : un client avec un compte voit déjà le camion sur le site et dans l’app.');
                        } catch {
                          window.prompt('Lien de suivi du client', url);
                        }
                      }}
                    >
                      <Copy size={12} /> Lien client
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
          {!inProgress && (
            <li className="flex items-center gap-2 text-xs text-slate-500">
              <Truck size={14} /> Tournée terminée : les liens clients ne fonctionnent plus.
            </li>
          )}
        </ul>
      </div>
    )}
    {editing && (
      <BonLocationDialog
        bon={editing}
        point={editing.destination ? { ...editing.destination, address: editing.address } : { lat: null, lng: null, address: editing.address }}
        onClose={() => setEditing(null)}
      />
    )}
    </div>
  );
}

/** The same view in a window (a finished run's path, or a run opened from the history). */
export default function DeliveryRunTracker({ runId, inProgress, onClose }: { runId: number; inProgress: boolean; onClose: () => void }) {
  const query = useDeliveryRunTrackingQuery(runId, { pollingInterval: inProgress ? 15000 : 0, refetchOnFocus: true });
  const data = query.data;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[94vh] w-[calc(100%-1.5rem)] max-w-5xl overflow-y-auto rounded-xl p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Route size={20} className="text-blue-600" />
            Suivi de la tournée #{runId}
          </DialogTitle>
          <DialogDescription>
            {data ? (
              <>
                {data.run.vehicule_nom}
                {data.run.chauffeur_nom ? ` · ${data.run.chauffeur_nom}` : ''} · départ {time(data.run.started_at)}
                {data.run.ended_at ? ` · retour ${time(data.run.ended_at)}` : ' · en cours, mise à jour toutes les 15 s'}
              </>
            ) : (
              'Chargement…'
            )}
          </DialogDescription>
        </DialogHeader>
        <RunTrackingView runId={runId} inProgress={inProgress} />
      </DialogContent>
    </Dialog>
  );
}
