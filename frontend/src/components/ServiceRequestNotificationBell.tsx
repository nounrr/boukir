import { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, RefreshCw, Volume2, VolumeX, Wrench, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useServiceRequestActivity } from '../hooks/useServiceRequestActivity';
import { useReadAllServiceRequestActivityMutation, useReadServiceRequestActivityMutation } from '../store/api/serviceRequestActivityApi';
import type { ServiceRequestActivityEvent } from '../store/api/serviceRequestActivityApi';

const labels: Record<string, string> = {
  CREATED: 'Nouvelle demande de service', status_changed: 'Statut de la demande modifié',
  qualified: 'Informations de la demande modifiées', qualification_updated: 'Informations de la demande modifiées',
  internal_note_added: 'Nouvelle note interne', shared_instruction_added: 'Nouvelle instruction',
  contact_logged: 'Échange client enregistré', attachments_added: 'Pièces jointes ajoutées',
  customer_contact_recorded: 'Échange client enregistré',
  MaalemAssigned: 'Maalem affecté', MaalemReassigned: 'Maalem réaffecté', MaalemUnassigned: 'Maalem retiré',
  InterventionScheduled: 'Rendez-vous fixé', ScheduleUpdated: 'Rendez-vous modifié',
  MissionReleased: 'Mission prête à démarrer', MaalemEnRoute: 'Maalem en route',
  MaalemArrived: 'Maalem arrivé sur place', WorkStarted: 'Travaux commencés',
  ProgressUpdated: 'Progression mise à jour', ReportUpdated: 'Compte rendu du Maalem',
  WorkCompleted: 'Travaux déclarés terminés', InterventionClosed: 'Intervention clôturée', PhotosAdded: 'Photos ajoutées',
};

function description(event: ServiceRequestActivityEvent) {
  if (event.event_type === 'ProgressUpdated' && event.new_value?.progress_percent != null) return `Avancement : ${event.new_value.progress_percent} %`;
  if (event.event_type === 'ReportUpdated') {
    const value = event.new_value;
    const message = value?.incomplete_reason || value?.maalem_observations || value?.work_summary;
    return typeof message === 'string' ? message : 'Consulter le compte rendu';
  }
  return null;
}

export default function ServiceRequestNotificationBell() {
  const activity = useServiceRequestActivity();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const container = useRef<HTMLDivElement>(null);
  const [read, readState] = useReadServiceRequestActivityMutation();
  const [readAll, readAllState] = useReadAllServiceRequestActivityMutation();
  useEffect(() => {
    if (!open) return;
    const click = (event: PointerEvent) => { if (!container.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); container.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', click);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', click); document.removeEventListener('keydown', key); };
  }, [open]);
  if (!activity.enabled) return null;
  return <div ref={container} className="relative">
    <button type="button" onClick={() => { setOpen(!open); if (!open) activity.refresh(); }}
      aria-label={`Demandes de service : ${activity.unreadCount} notification(s) non lue(s)`}
      aria-expanded={open} aria-controls="service-request-notifications" title="Notifications des demandes de service"
      className="relative rounded-lg p-2 text-blue-700 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
      <Wrench className="h-5 w-5" aria-hidden="true" />
      {activity.unreadCount > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold text-white">{activity.unreadCount > 99 ? '99+' : activity.unreadCount}</span>}
    </button>
    {open && <section id="service-request-notifications" aria-label="Notifications des demandes de service"
      className="fixed left-3 right-3 top-16 z-50 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:absolute sm:left-auto sm:right-0 sm:top-11 sm:w-[390px]">
      <div className="flex items-center justify-between gap-2 border-b bg-slate-50 px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Bell className="h-4 w-4" />Demandes de service</h2>
        <button type="button" onClick={() => setOpen(false)} aria-label="Fermer les notifications" className="rounded p-1 hover:bg-slate-200"><X className="h-4 w-4" /></button>
      </div>
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2 text-xs">
        <button type="button" onClick={activity.toggleSound} aria-pressed={activity.soundEnabled && !activity.soundBlocked}
          className="flex items-center gap-1.5 rounded px-2 py-1.5 text-slate-600 hover:bg-slate-100">
          {activity.soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          {activity.soundBlocked ? 'Activer le son' : activity.soundEnabled ? 'Son activé' : 'Son désactivé'}
        </button>
        <button type="button" disabled={!activity.unreadCount || readAllState.isLoading} onClick={async () => {
          setError(''); try { await readAll().unwrap(); } catch { setError('Impossible de marquer les notifications comme lues.'); }
        }} className="flex items-center gap-1 rounded px-2 py-1.5 text-blue-700 hover:bg-blue-50 disabled:opacity-40"><CheckCheck className="h-4 w-4" />Tout marquer lu</button>
      </div>
      {(error || activity.failed) && <p role="alert" className="px-4 py-3 text-xs text-red-700">{error || 'Notifications indisponibles.'}<button type="button" onClick={activity.refresh} className="ml-2 underline">Réessayer</button></p>}
      <div className="max-h-[min(65vh,520px)] overflow-y-auto">
        {activity.loading && <p className="flex items-center gap-2 p-4 text-sm text-slate-500"><RefreshCw className="h-4 w-4 animate-spin" />Chargement…</p>}
        {!activity.loading && !activity.failed && activity.events.length === 0 && <p className="p-6 text-center text-sm text-slate-500">Aucune activité pour le moment.</p>}
        {activity.events.map((event) => <button type="button" key={`${event.source}:${event.id}`} disabled={readState.isLoading}
          onClick={async () => {
            setError('');
            try {
              if (!event.read_at) await read({ source: event.source, id: event.id }).unwrap();
              setOpen(false);
              navigate(`/service-requests/${event.request_id}${event.source === 'intervention' ? '?tab=maalem' : ''}`);
            } catch { setError('Impossible d’ouvrir cette notification. Réessayez.'); }
          }} className={`block w-full border-b px-4 py-3 text-left transition hover:bg-blue-50 ${!event.read_at ? 'bg-blue-50/60' : 'bg-white'}`}>
          <div className="flex items-start justify-between gap-2"><span className="text-xs font-semibold text-blue-700">{event.request_number}</span>{!event.read_at && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-blue-600" aria-label="Non lue" />}</div>
          <p className="mt-1 text-sm font-semibold text-slate-800">{labels[event.event_type] || event.event_type.replaceAll('_', ' ')}</p>
          {description(event) && <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-xs text-slate-600">{description(event)}</p>}
          <p className="mt-1 text-xs text-slate-500">{event.actor_name} · {new Date(event.created_at).toLocaleString('fr-MA')}</p>
        </button>)}
      </div>
      <p className="px-4 py-2 text-[11px] text-slate-500">50 dernières activités · {activity.unreadCount} non lue(s) au total</p>
    </section>}
  </div>;
}
