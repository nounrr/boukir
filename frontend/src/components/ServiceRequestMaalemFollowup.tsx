import { AlertTriangle, CheckCircle2, Clock3, HardHat, Loader2, MessageCircle, RefreshCw } from 'lucide-react';
import {
  type AdminInterventionResponse,
  useGetAdminServiceInterventionQuery,
} from '../store/api/serviceRequestsApi';

const statusLabels: Record<string, string> = {
  assigned: 'Maalem affecté', scheduled: 'Planifiée', to_do: 'À faire', en_route: 'En route',
  arrived: 'Arrivé sur place', work_in_progress: 'Travaux en cours', completed: 'Terminée par le Maalem',
  closed: 'Clôturée', cancelled: 'Annulée',
};
const eventLabels: Record<string, string> = {
  InterventionScheduled: 'Intervention planifiée', ScheduleUpdated: 'Rendez-vous modifié',
  MissionReleased: 'Mission disponible pour le Maalem', MaalemEnRoute: 'Maalem en route',
  MaalemArrived: 'Arrivée sur place', WorkStarted: 'Travaux démarrés',
  ProgressUpdated: 'Progression mise à jour', ReportUpdated: 'Compte rendu du Maalem',
  WorkCompleted: 'Travaux déclarés terminés', PhotosAdded: 'Photos ajoutées',
  InterventionClosed: 'Intervention clôturée',
};
type HistoryEvent = NonNullable<AdminInterventionResponse['history']>[number];

function record(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try { return record(JSON.parse(value)); } catch { return {}; }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function text(value: unknown) { return typeof value === 'string' ? value.trim() : ''; }
function percent(value: unknown): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(100, Math.max(0, parsed)) : null;
}
function booleanLabel(value: unknown) {
  return value === true || value === 1 || value === '1' ? 'Oui' : 'Non';
}
function dateTime(value: string | null) {
  if (!value || Number.isNaN(new Date(value).getTime())) return '—';
  return new Intl.DateTimeFormat('fr-MA', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function ReportFields({ value }: { value: Record<string, unknown> }) {
  const summary = text(value.work_summary);
  const observations = text(value.maalem_observations);
  const incomplete = text(value.incomplete_reason);
  return <dl className="space-y-3 text-sm">
    {summary && <div><dt className="font-semibold text-slate-600">Travaux réalisés</dt><dd className="mt-1 whitespace-pre-wrap break-words text-slate-800">{summary}</dd></div>}
    {observations && <div><dt className="font-semibold text-slate-600">Message / observations du Maalem</dt><dd className="mt-1 whitespace-pre-wrap break-words text-slate-800">{observations}</dd></div>}
    {value.work_finished != null && <div className="flex flex-wrap gap-x-2"><dt className="font-semibold text-slate-600">Travaux entièrement terminés :</dt><dd>{booleanLabel(value.work_finished)}</dd></div>}
    {value.additional_intervention_required != null && <div className="flex flex-wrap gap-x-2"><dt className="font-semibold text-slate-600">Intervention supplémentaire nécessaire :</dt><dd>{booleanLabel(value.additional_intervention_required)}</dd></div>}
    {incomplete && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3"><dt className="flex items-center gap-2 font-semibold text-amber-900"><AlertTriangle className="h-4 w-4 shrink-0" />Problème / motif des travaux incomplets</dt><dd className="mt-1 whitespace-pre-wrap break-words text-amber-900">{incomplete}</dd></div>}
  </dl>;
}

function TimelineEvent({ event }: { event: HistoryEvent }) {
  const previous = record(event.old_value);
  const value = record(event.new_value);
  const oldProgress = percent(previous.progress_percent);
  const newProgress = percent(value.progress_percent);
  const isProblem = Boolean(text(value.incomplete_reason));
  const done = event.event_type === 'WorkCompleted' || event.event_type === 'InterventionClosed';
  const EventIcon = isProblem ? AlertTriangle : done ? CheckCircle2 : event.event_type === 'ReportUpdated' ? MessageCircle : Clock3;
  const photoCount = Array.isArray(value.photo_ids) ? value.photo_ids.length : null;
  const photoPhase = ({ BEFORE: 'Avant les travaux', DURING: 'Pendant les travaux', AFTER: 'Après les travaux' } as Record<string, string>)[text(value.phase)];
  const oldStatus = event.old_status ? statusLabels[event.old_status] || event.old_status : null;
  const newStatus = event.new_status ? statusLabels[event.new_status] || event.new_status : null;
  return <li className="relative border-l-2 border-slate-200 pb-6 pl-7 last:pb-0">
    <span className={`absolute -left-[14px] top-0 flex h-6 w-6 items-center justify-center rounded-full ring-4 ring-white ${isProblem ? 'bg-amber-100 text-amber-800' : done ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700'}`}><EventIcon className="h-3.5 w-3.5" aria-hidden="true" /></span>
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
      <h4 className="text-sm font-bold text-slate-900">{eventLabels[event.event_type] || 'Mise à jour de l’intervention'}</h4>
      <time dateTime={event.created_at} className="text-xs text-slate-500">{dateTime(event.created_at)}</time>
    </div>
    <p className="mt-1 text-xs text-slate-500">{event.actor_name || (event.actor_type === 'MAALEM' ? 'Maalem' : 'Back-office')}{event.actor_type === 'MAALEM' ? ' · Maalem' : event.actor_type === 'EMPLOYEE' ? ' · Back-office' : ''}</p>
    {newStatus && oldStatus !== newStatus && <p className="mt-2 text-sm text-slate-700">{oldStatus && <>{oldStatus}<span aria-hidden="true"> → </span><span className="sr-only"> vers </span></>}<strong>{newStatus}</strong></p>}
    {newProgress != null && <p className="mt-2 text-sm text-blue-800">Progression : {oldProgress != null && oldProgress !== newProgress ? `${oldProgress} % → ` : ''}<strong>{newProgress} %</strong></p>}
    {event.event_type === 'ReportUpdated' && <div className="mt-3 rounded-lg bg-slate-50 p-3"><ReportFields value={value} /></div>}
    {event.event_type === 'PhotosAdded' && <p className="mt-2 text-sm text-slate-700">{photoCount == null ? 'Photos ajoutées' : `${photoCount} photo${photoCount > 1 ? 's' : ''} ajoutée${photoCount > 1 ? 's' : ''}`}{photoPhase ? ` · ${photoPhase}` : ''}</p>}
    {(event.event_type === 'InterventionScheduled' || event.event_type === 'ScheduleUpdated') && (text(value.planned_date) || text(value.planned_time_slot)) && <p className="mt-2 text-sm text-slate-700">{[text(value.planned_date), text(value.planned_time_slot)].filter(Boolean).join(' · ')}</p>}
  </li>;
}

export function ServiceRequestMaalemFollowup({ requestId }: { requestId: number }) {
  const query = useGetAdminServiceInterventionQuery(requestId, {
    skip: !Number.isSafeInteger(requestId) || requestId <= 0,
    pollingInterval: 15_000,
    skipPollingIfUnfocused: true,
    refetchOnFocus: true,
    refetchOnMountOrArgChange: true,
  });
  const intervention = query.currentData?.intervention;
  const events = [...(query.currentData?.history || [])].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime() || b.id - a.id);
  const progress = percent(intervention?.progress_percent) ?? 0;
  const done = intervention?.status === 'completed' || intervention?.status === 'closed';
  const hasReport = Boolean(intervention && (intervention.work_summary || intervention.maalem_observations || intervention.incomplete_reason || intervention.work_finished != null));

  return <section className="space-y-5" aria-label="Suivi du Maalem">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="flex items-center gap-2 font-bold text-slate-900"><HardHat className="h-5 w-5 text-blue-600" />Suivi du Maalem</h2><p className="mt-1 text-sm text-slate-500">Avancement, messages et problèmes signalés pendant l’intervention.</p></div>
      <button type="button" disabled={query.isFetching} onClick={() => void query.refetch()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`} />Actualiser</button>
    </div>
    {(query.isLoading || (query.isFetching && !query.currentData)) && <p role="status" className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" />Chargement du suivi…</p>}
    {query.isError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">Impossible d’actualiser le suivi du Maalem. Utilisez « Actualiser » pour réessayer.</p>}
    {!query.isLoading && !query.isFetching && !query.isError && !intervention && <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6"><h3 className="font-semibold text-slate-800">Aucune intervention enregistrée</h3><p className="mt-2 text-sm text-slate-500">Les étapes, messages et comptes rendus apparaîtront ici dès la création de l’intervention.</p></div>}
    {intervention && <>
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Maalem affecté</p><p className="mt-1 font-bold text-slate-900">{intervention.current_maalem_name || 'Non affecté actuellement'}</p></div><span className={`rounded-md px-3 py-1.5 text-xs font-bold ${done ? 'bg-emerald-50 text-emerald-800' : intervention.status === 'work_in_progress' ? 'bg-amber-50 text-amber-800' : 'bg-blue-50 text-blue-800'}`}>{statusLabels[intervention.status] || intervention.status}</span></div>
        <div className="mt-5 flex items-center justify-between gap-3 text-sm"><span className="font-semibold text-slate-700">Avancement déclaré</span><strong className="tabular-nums text-blue-800">{progress} %</strong></div>
        <div role="progressbar" aria-label="Avancement déclaré par le Maalem" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${done ? 'bg-emerald-600' : 'bg-blue-600'}`} style={{ width: `${progress}%` }} /></div>
        <dl className="mt-5 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3">{[{ label: 'Arrivée sur place', value: intervention.arrived_at }, { label: 'Travaux démarrés', value: intervention.started_at }, { label: 'Déclarée terminée', value: intervention.completed_at }].map((item) => <div key={item.label}><dt className="text-xs font-semibold text-slate-500">{item.label}</dt><dd className="mt-1 text-sm text-slate-800">{dateTime(item.value)}</dd></div>)}</dl>
        {done && intervention.status !== 'closed' && <p className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Le Maalem a déclaré l’intervention terminée. La vérification et la clôture du Back-office restent à effectuer.</p>}
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><h3 className="mb-5 flex items-center gap-2 border-b border-slate-100 pb-3 font-bold text-slate-900"><Clock3 className="h-5 w-5 text-blue-600" />Historique de l’intervention</h3>{events.length ? <ol className="ml-3">{events.map((event) => <TimelineEvent key={event.id} event={event} />)}</ol> : <p className="text-sm text-slate-500">Aucune mise à jour enregistrée pour le moment.</p>}</section>
        <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><h3 className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 font-bold text-slate-900"><MessageCircle className="h-5 w-5 text-blue-600" />Dernier compte rendu</h3>{hasReport ? <ReportFields value={intervention as unknown as Record<string, unknown>} /> : <p className="text-sm text-slate-500">Le Maalem n’a pas encore transmis de compte rendu.</p>}</section>
      </div>
    </>}
  </section>;
}
