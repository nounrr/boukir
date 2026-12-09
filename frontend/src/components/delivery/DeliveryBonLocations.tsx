import { useRef, useState } from 'react';
import { ArrowRight, ExternalLink, MapPin, MapPinOff, Pencil, Plus } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import LocationPicker from '../LocationPicker';
import { showSuccess } from '../../utils/notifications';
import { useDeliveryLocationsQuery, useSetDeliveryLocationMutation, type DeliveryBon, type DeliveryModeChoice, type DeliveryPoint } from '../../store/api/deliveryRunsApi';
import { DeliveryModeFields } from './DeliveryMode';

const OWN: DeliveryModeChoice = { delivery_mode: 'own', carrier: null };

const keyOf = (b: Pick<DeliveryBon, 'bon_type' | 'bon_id'>) => `${b.bon_type}:${b.bon_id}`;
const errorText = (e: unknown) => {
  const data = (e as { data?: { message?: string } })?.data;
  return data?.message || 'Enregistrement impossible.';
};
const coords = (p: { lat: number; lng: number }) => `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;

/** Add or change a bon's delivery point: a point on the map, or a pasted Google Maps link / coordinates. */
export function BonLocationDialog({ bon, point, onClose, onContinue }: { bon: DeliveryBon; point: DeliveryPoint | undefined; onClose: () => void; onContinue?: () => void }) {
  const current = point?.lat != null && point.lng != null ? { lat: point.lat, lng: point.lng } : null;
  const [picked, setPicked] = useState<{ lat: number; lng: number } | null>(current);
  const title = useRef<HTMLHeadingElement>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [save, state] = useSetDeliveryLocationMutation();
  const changed = text.trim() !== '' || (picked != null && (picked.lat !== current?.lat || picked.lng !== current?.lng));

  return (
    <Dialog open onOpenChange={(open) => !open && !state.isLoading && onClose()}>
      <DialogContent className="max-h-[92vh] w-[calc(100%_-_1.5rem)] max-w-2xl overflow-y-auto rounded-xl p-4 sm:p-6"
        onOpenAutoFocus={(event) => { event.preventDefault(); title.current?.focus(); }}>
        <DialogHeader className="pr-6 text-left">
          <DialogTitle ref={title} tabIndex={-1} className="flex items-center gap-2 break-all outline-none">
            <MapPin size={20} className="text-blue-600" />
            {onContinue ? 'Livrer' : current ? 'Modifier le point de livraison' : 'Ajouter le point de livraison'} · {bon.numero}
          </DialogTitle>
          <DialogDescription>
            {bon.contact_nom || 'Sans contact'}
            {onContinue && ` · ${bon.bon_type}`}{point?.address ? ` · ${point.address}` : ''}
          </DialogDescription>
        </DialogHeader>
        <form
          className="min-w-0 space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            if (!changed) { onContinue?.(); return; }
            try {
              const body = text.trim() ? { text: text.trim() } : picked ? { lat: picked.lat, lng: picked.lng } : null;
              if (!body) return;
              const saved = await save({ bon_type: bon.bon_type, bon_id: bon.bon_id, ...body }).unwrap();
              setPicked(saved);
              void showSuccess(`Point de livraison enregistré (${coords(saved)})`);
              if (onContinue) onContinue();
              else onClose();
            } catch (err) {
              setError(errorText(err));
            }
          }}
        >
          {onContinue && <h3 className="text-sm font-semibold text-slate-800">Destination</h3>}
          <LocationPicker value={picked} address={point?.address} onPick={(p) => { setPicked(p); setText(''); }} />
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600" aria-live="polite">
            {picked ? <>Point choisi : <strong className="tabular-nums">{coords(picked)}</strong></> : 'Position GPS à renseigner sur la carte ou avec un lien.'}
            {(picked || point?.address) && (
              <a className="inline-flex items-center gap-1 font-semibold text-blue-700 underline"
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(picked ? coords(picked) : point?.address ?? '')}`}
                target="_blank" rel="noreferrer">Ouvrir dans Maps <ExternalLink size={12} /></a>
            )}
          </p>
          <label className="block space-y-1 text-sm">
            <span>Ou collez un lien Google Maps / des coordonnées</span>
            <input
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              placeholder="https://maps.app.goo.gl/…  ou  35.7595, -5.8340"
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoComplete="off"
            />
          </label>
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm" onClick={onClose} disabled={state.isLoading}>
              Annuler
            </button>
            <button type="submit" className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={(!onContinue && !changed) || state.isLoading}>
              {state.isLoading ? 'Enregistrement…' : onContinue ? 'Continuer' : 'Enregistrer le point'}{onContinue && <ArrowRight size={15} />}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Load this bon's saved point before mounting the picker so the pin starts at its destination. */
export function PrepareBonDestination({ bon, onClose, onContinue }: { bon: DeliveryBon; onClose: () => void; onContinue: () => void }) {
  const key = keyOf(bon);
  const query = useDeliveryLocationsQuery(key);
  if (query.currentData && !query.isError) {
    return <BonLocationDialog bon={bon} point={query.currentData[key]} onClose={onClose} onContinue={onContinue} />;
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[calc(100%_-_1.5rem)] max-w-md rounded-xl">
        <DialogHeader>
          <DialogTitle>Livrer · {bon.numero}</DialogTitle>
          <DialogDescription>{bon.contact_nom || 'Sans contact'}</DialogDescription>
        </DialogHeader>
        {query.isError ? (
          <div role="alert" className="space-y-3 text-sm text-rose-700">
            <p>Impossible de charger la destination.</p>
            <button type="button" onClick={query.refetch} className="rounded border px-3 py-2">Réessayer</button>
          </div>
        ) : <p role="status" className="text-sm text-slate-600">Chargement de la destination…</p>}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The selected bons: how each is delivered (our truck or a carrier), whether it has a delivery point, and a button
 * to add or change the point.
 */
export function DeliveryBonLocationList({ bons, modes = {}, onModeChange }: { bons: DeliveryBon[]; modes?: Record<string, DeliveryModeChoice>; onModeChange?: (key: string, value: DeliveryModeChoice) => void }) {
  const keys = bons.map(keyOf).sort().join(',');
  const query = useDeliveryLocationsQuery(keys, { skip: !keys });
  const [editing, setEditing] = useState<DeliveryBon | null>(null);
  if (!bons.length) return null;
  // A carrier does not need our delivery point: only our own deliveries count as missing one.
  const missing = bons.filter((b) => query.data && (modes[keyOf(b)] ?? OWN).delivery_mode === 'own' && query.data[keyOf(b)]?.lat == null).length;
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-slate-700">
        Mode et point de livraison
        {query.data && (missing ? <span className="ml-2 font-normal text-amber-700">{missing} bon(s) sans position</span> : <span className="ml-2 font-normal text-teal-700">tous localisés</span>)}
      </p>
      {query.isError && <p className="text-xs text-rose-700">Positions indisponibles.</p>}
      <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-white" aria-label="Points de livraison des bons">
        {bons.map((b) => {
          const p = query.data?.[keyOf(b)];
          const has = p?.lat != null && p.lng != null;
          const mode = modes[keyOf(b)] ?? OWN;
          return (
            <li key={keyOf(b)} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              {has ? <MapPin size={15} className="text-teal-600" aria-hidden /> : <MapPinOff size={15} className="text-amber-600" aria-hidden />}
              <span className="min-w-0 flex-1">
                <strong>{b.numero}</strong> <span className="text-slate-500">{b.bon_type}</span>
                <span className="block truncate text-xs text-slate-500">
                  {query.isFetching && !p ? 'Vérification…' : has ? (
                    <a className="text-blue-700" href={`https://www.google.com/maps?q=${p.lat},${p.lng}`} target="_blank" rel="noreferrer">
                      {coords({ lat: p.lat as number, lng: p.lng as number })}
                    </a>
                  ) : (
                    <span className={mode.delivery_mode === 'own' ? 'text-amber-700' : 'text-slate-500'}>Pas de coordonnées{p?.address ? ` · ${p.address}` : ''}</span>
                  )}
                </span>
              </span>
              {onModeChange && <DeliveryModeFields value={mode} label={b.numero} onChange={(v) => onModeChange(keyOf(b), v)} />}
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                onClick={() => setEditing(b)}
                disabled={!query.data}
              >
                {has ? <Pencil size={13} /> : <Plus size={13} />}
                {has ? 'Modifier' : 'Ajouter la position'}
              </button>
            </li>
          );
        })}
      </ul>
      {editing && <BonLocationDialog bon={editing} point={query.data?.[keyOf(editing)]} onClose={() => setEditing(null)} />}
    </div>
  );
}
