import { useEffect, useState } from 'react';
import { Clock, Loader2 } from 'lucide-react';
import { useGetPointageArrivalSettingsQuery, useSavePointageArrivalSettingsMutation } from '../../store/api/pointageApi';

export default function PointageArrivalSettings({ canConfigure }: { canConfigure: boolean }) {
  const { data, isLoading, isError, refetch } = useGetPointageArrivalSettingsQuery();
  const [save, { isLoading: isSaving }] = useSavePointageArrivalSettingsMutation();
  const [time, setTime] = useState('07:30');
  const [feedback, setFeedback] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => { if (data) setTime(data.heure_entree_reference); }, [data]);
  if (isError) return <p role="alert" className="rounded-xl border border-red-200 bg-white p-4 text-sm text-red-700">Impossible de charger l’heure d’arrivée. <button type="button" onClick={() => refetch()} className="underline">Réessayer</button></p>;
  return <form className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="Heure d’arrivée attendue" onSubmit={async event => {
    event.preventDefault();
    if (!canConfigure || !data || isSaving || !time) return;
    setFeedback(''); setFailed(false);
    try {
      const result = await save({ heure_entree_reference: time }).unwrap();
      setTime(result.heure_entree_reference);
      setFeedback('Heure d’arrivée enregistrée. Les retards sont recalculés.');
    } catch (error) {
      setFailed(true);
      setFeedback((error as { data?: { message?: string } })?.data?.message || 'Enregistrement impossible. Réessayez.');
    }
  }}>
    <div className="max-w-2xl"><h3 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Clock size={16} />Heure d’arrivée attendue</h3>
      <p className="mt-1 text-sm text-slate-600">Toute première entrée après cette heure est signalée en retard, même après la sortie. Heure locale de la pointeuse.</p>
      {feedback && <p role={failed ? 'alert' : 'status'} className={`mt-2 text-sm ${failed ? 'text-red-700' : 'text-emerald-700'}`}>{feedback}</p>}
    </div>
    <div className="flex items-end gap-2"><label className="text-xs font-semibold text-slate-600">Arrivée au plus tard à
      <input type="time" required step="60" value={time} disabled={!canConfigure || isLoading || isSaving || !data}
        onChange={event => { setTime(event.target.value); setFeedback(''); }}
        className="mt-1.5 block h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-900 disabled:bg-slate-50" />
    </label>{canConfigure && <button type="submit" disabled={isLoading || isSaving || !data || !time || time === data.heure_entree_reference}
      className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-50">{(isLoading || isSaving) && <Loader2 size={14} className="animate-spin" />}Enregistrer</button>}</div>
  </form>;
}
