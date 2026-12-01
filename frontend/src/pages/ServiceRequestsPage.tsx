import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, Bell, CalendarDays, Check, CheckCircle2, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, CircleDot,
  Clock3, LockKeyhole, ExternalLink, FileText, Filter, HardHat, Loader2, MapPin, MessageCircle, Paperclip, Phone, RefreshCw, RotateCcw,
  MessageSquareWarning, Save, Search, SlidersHorizontal, Star, UserRound, Wallet, Wrench, X, XCircle,
} from 'lucide-react';
import { useAuth } from '../hooks/redux';
import { ServiceInterventionPanel } from '../components/service-requests/ServiceInterventionPanel';
import { ServiceRequestMaalemFollowup } from '../components/ServiceRequestMaalemFollowup';
import { ClientAmountCard, MaalemAmountCard } from '../components/service-requests/ServicePaymentPanel';
import { money, PAYMENT_METHOD_LABELS } from '../components/service-requests/servicePaymentLabels';

import { serviceRequestDashboardKpiFilters } from './serviceRequestDashboardPresets';
import {
  type BackofficeServiceRequest,
  type MaalemEarning,
  type ServiceBilling,
  type ServiceRequestFilters,
  type ServiceRequestDashboardResponse,
  type ServiceRequestPriority,
  type ServiceRequestStatus,
  useAddServiceRequestAttachmentsMutation,
  useAddServiceRequestContactMutation,
  useAddServiceRequestNoteMutation,
  useAssignServiceRequestMaalemMutation,
  useGetBackofficeServiceRequestQuery,
  useGetBackofficeServiceRequestsQuery,
  useGetServiceRequestDashboardQuery,
  useGetServiceRequestFiltersQuery,
  useGetAssignmentCandidatesQuery,
  useGetServiceRequestPaymentsQuery,
  useTransitionServiceRequestMutation,
  useRetryServiceRequestNotificationMutation,
  useUnassignServiceRequestMaalemMutation,
  useUpdateServiceRequestQualificationMutation,
} from '../store/api/serviceRequestsApi';

const statusLabels: Record<ServiceRequestStatus, string> = {
  new: 'Nouvelle', to_contact: 'À contacter', processing: 'En traitement',
  waiting_customer: 'En attente client', confirmed: 'Confirmée', assigned: 'Maalem affecté',
  scheduled: 'Planifiée', to_do: 'À faire', en_route: 'En route', arrived: 'Arrivé',
  work_in_progress: 'Travaux en cours', completed: 'Terminée par le Maalem', closed: 'Clôturée', cancelled: 'Annulée',
};
const sourceLabels = { selected_maalem: 'Maalem choisi', selected_service: 'Service choisi', quick_request: 'Demande rapide' };
const priorityLabels: Record<ServiceRequestPriority, string> = { low: 'Basse', normal: 'Normale', high: 'Haute', urgent: 'Urgente' };
const reviewInvitationLabels = {
  scheduled: 'Programmée', sent: 'Envoyée', failed: 'Échouée', suspended: 'Suspendue',
  expired: 'Expirée', review_received: 'Avis reçu',
} as const;
const nextStatuses: Record<ServiceRequestStatus, ServiceRequestStatus[]> = {
  new: ['confirmed', 'to_contact'], to_contact: ['confirmed', 'processing'], processing: ['waiting_customer', 'confirmed', 'cancelled'],
  waiting_customer: ['confirmed', 'processing', 'cancelled'], confirmed: [], assigned: [], scheduled: [], to_do: [],
  en_route: [], arrived: [], work_in_progress: [], completed: [], closed: [], cancelled: [],
};

function dateTime(value?: string | null) {
  return value ? new Intl.DateTimeFormat('fr-MA', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
}

function statusClass(status: ServiceRequestStatus) {
  return ({
    new: 'bg-blue-50 text-blue-700', to_contact: 'bg-violet-50 text-violet-700', processing: 'bg-amber-50 text-amber-700',
    waiting_customer: 'bg-orange-50 text-orange-700', confirmed: 'bg-emerald-50 text-emerald-700', assigned: 'bg-cyan-50 text-cyan-700',
    scheduled: 'bg-indigo-50 text-indigo-700', to_do: 'bg-sky-50 text-sky-700', en_route: 'bg-purple-50 text-purple-700',
    arrived: 'bg-fuchsia-50 text-fuchsia-700', work_in_progress: 'bg-amber-50 text-amber-700', completed: 'bg-lime-50 text-lime-700',
    closed: 'bg-slate-100 text-slate-700', cancelled: 'bg-red-50 text-red-700',
  } as const)[status];
}

function messageFromError(error: unknown) {
  const candidate = error as { data?: { message?: string; errors?: Record<string, string> }; error?: string };
  const details = candidate?.data?.errors ? Object.values(candidate.data.errors).join(' · ') : '';
  return [candidate?.data?.message || candidate?.error || 'Une erreur est survenue', details].filter(Boolean).join(' — ');
}

const inputClass = 'h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-200 disabled:bg-gray-50 disabled:text-gray-500';
const textareaClass = 'w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-200 disabled:bg-gray-50 disabled:text-gray-500';

type DashboardMetrics = ServiceRequestDashboardResponse['metrics'];
type QuickView = NonNullable<ServiceRequestFilters['quick_view']>;

const quickViews: Array<{ value: QuickView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { value: 'to_process', label: 'À traiter', icon: CircleDot },
  { value: 'today', label: "Aujourd’hui", icon: CalendarDays },
  { value: 'overdue', label: 'En retard', icon: AlertTriangle },
  { value: 'in_progress', label: 'En cours', icon: Wrench },
  { value: 'to_close', label: 'À clôturer', icon: CheckCheck },
  { value: 'finished', label: 'Terminées', icon: CheckCircle2 },
  { value: 'complaints', label: 'Réclamations', icon: MessageSquareWarning },
];

const kpis: Array<{
  key: keyof DashboardMetrics;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: 'blue' | 'cyan' | 'amber' | 'red' | 'slate';
  filters: Partial<ServiceRequestFilters>;
}> = [
  { key: 'new_requests', label: 'Nouvelles', hint: 'À prendre en charge', icon: CircleDot, tone: 'blue', filters: serviceRequestDashboardKpiFilters.new_requests },
  { key: 'to_contact', label: 'À contacter', hint: 'Contact client requis', icon: Phone, tone: 'amber', filters: serviceRequestDashboardKpiFilters.to_contact },
  { key: 'processing', label: 'En traitement', hint: 'Qualification en cours', icon: Wrench, tone: 'blue', filters: serviceRequestDashboardKpiFilters.processing },
  { key: 'waiting_customer', label: 'Attente client', hint: 'Réponse attendue', icon: Clock3, tone: 'amber', filters: serviceRequestDashboardKpiFilters.waiting_customer },
  { key: 'confirmed_without_maalem', label: 'Sans Maalem', hint: 'Confirmées à affecter', icon: UserRound, tone: 'cyan', filters: serviceRequestDashboardKpiFilters.confirmed_without_maalem },
  { key: 'assigned_without_schedule', label: 'À planifier', hint: 'Affectées sans date', icon: CalendarDays, tone: 'cyan', filters: serviceRequestDashboardKpiFilters.assigned_without_schedule },
  { key: 'scheduled_today', label: "Prévues aujourd’hui", hint: 'Interventions du jour', icon: CalendarDays, tone: 'blue', filters: serviceRequestDashboardKpiFilters.scheduled_today },
  { key: 'in_progress', label: 'En cours terrain', hint: 'Interventions actives', icon: HardHat, tone: 'blue', filters: serviceRequestDashboardKpiFilters.in_progress },
  { key: 'overdue', label: 'En retard', hint: 'Action prioritaire', icon: AlertTriangle, tone: 'red', filters: serviceRequestDashboardKpiFilters.overdue },
  { key: 'completed_to_verify', label: 'À vérifier', hint: 'Déclarées terminées', icon: CheckCheck, tone: 'amber', filters: serviceRequestDashboardKpiFilters.completed_to_verify },
  { key: 'closed', label: 'Clôturées', hint: 'Dossiers finalisés', icon: CheckCircle2, tone: 'slate', filters: serviceRequestDashboardKpiFilters.closed },
  { key: 'cancelled', label: 'Annulées', hint: 'Demandes annulées', icon: XCircle, tone: 'red', filters: serviceRequestDashboardKpiFilters.cancelled },
];

const kpiTone = {
  blue: 'bg-blue-50 text-blue-700',
  cyan: 'bg-cyan-50 text-cyan-700',
  amber: 'bg-amber-50 text-amber-700',
  red: 'bg-red-50 text-red-700',
  slate: 'bg-gray-100 text-gray-600',
};

/** Les indicateurs suivent le parcours d'une demande : traiter, organiser, intervenir, clôturer. */
const kpiGroups: Array<{ title: string; hint: string; keys: Array<keyof DashboardMetrics> }> = [
  { title: 'À traiter', hint: 'Avant l’accord du client', keys: ['new_requests', 'to_contact', 'processing', 'waiting_customer'] },
  { title: 'À organiser', hint: 'Maalem et rendez-vous', keys: ['confirmed_without_maalem', 'assigned_without_schedule'] },
  { title: 'Sur le terrain', hint: 'Interventions', keys: ['scheduled_today', 'in_progress', 'overdue'] },
  { title: 'Fin de dossier', hint: 'Contrôle et clôture', keys: ['completed_to_verify', 'closed', 'cancelled'] },
];

function shortDate(value?: string | null) {
  if (!value) return '—';
  const [date] = value.split('T');
  return new Intl.DateTimeFormat('fr-MA', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(`${date}T12:00:00`));
}

function KpiCard({ kpi, value, loading, selected, onClick }: {
  kpi: (typeof kpis)[number]; value: number; loading: boolean; selected: boolean; onClick: () => void;
}) {
  const { label, hint, icon: Icon, tone } = kpi;
  const alert = tone === 'red' && kpi.key === 'overdue' && value > 0;
  return <button type="button" onClick={onClick} aria-pressed={selected} aria-label={`${label} : ${value}`} title={hint}
    className={`group flex w-full min-w-0 items-center gap-2.5 rounded-lg border px-2 py-1.5 text-left transition duration-200 focus:outline-none focus:ring-2 focus:ring-blue-500 ${selected ? 'border-blue-500 bg-blue-50' : alert ? 'border-red-200 bg-red-50 hover:border-red-300' : 'border-transparent hover:border-gray-200 hover:bg-gray-50'}`}>
    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${kpiTone[tone]}`}><Icon className="h-3.5 w-3.5" /></span>
    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-gray-700 group-hover:text-gray-950">{label}</span>
    <span className={`text-base font-bold tabular-nums ${alert ? 'text-red-700' : value === 0 ? 'text-gray-400' : 'text-gray-950'}`}>{loading ? <span className="inline-block h-4 w-6 animate-pulse rounded bg-gray-200" /> : value}</span>
  </button>;
}

function StatusPill({ status }: { status: ServiceRequestStatus }) {
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ${statusClass(status)}`}><span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />{statusLabels[status]}</span>;
}

function OverduePill() {
  return <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-red-100 px-2.5 py-1 text-[11px] font-bold text-red-700"><AlertTriangle className="h-3 w-3" />En retard</span>;
}

export default function ServiceRequestsPage() {
  const [filters, setFilters] = useState<ServiceRequestFilters>({ page: 1, limit: 25 });
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [indicatorsOpen, setIndicatorsOpen] = useState(true);
  const { data, isLoading, isFetching, isError, refetch } = useGetBackofficeServiceRequestsQuery(filters, {
    refetchOnMountOrArgChange: true,
    refetchOnFocus: true,
    pollingInterval: 60_000,
  });
  const dashboard = useGetServiceRequestDashboardQuery(undefined, { refetchOnFocus: true, pollingInterval: 60_000 });
  const { data: options } = useGetServiceRequestFiltersQuery();
  const set = (key: keyof ServiceRequestFilters, value: string | number | boolean | undefined) => setFilters((current) => ({
    ...current,
    page: 1,
    [key]: value === '' || value === undefined ? undefined : value,
  }));
  const page = filters.page || 1;
  const limit = data?.limit || filters.limit || 25;
  const total = data?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const firstShown = total === 0 ? 0 : (page - 1) * limit + 1;
  const lastShown = Math.min(total, page * limit);
  const activeAdvancedCount = Object.entries(filters).filter(([key, value]) => !['page', 'limit', 'q', 'quick_view'].includes(key) && value !== undefined && value !== '').length;
  const activeFilterChips = useMemo(() => {
    const names: Partial<Record<keyof ServiceRequestFilters, string>> = {
      q: 'Recherche', request_number: 'SRV', client: 'Client', phone: 'Téléphone', status: 'Statut', source: 'Origine',
      service_id: 'Service', category_id: 'Catégorie', requested_maalem_id: 'Maalem souhaité', assigned_maalem_id: 'Maalem affecté',
      city: 'Ville', created_from: 'Créées depuis', created_to: 'Créées avant', planned_date: 'Planifiées le', planned_from: 'Planifiées depuis',
      planned_to: 'Planifiées avant', overdue: 'Retard', assigned: 'Affectation', planned: 'Planification', handled_by_employee_id: 'Responsable', quick_view: 'Vue',
    };
    const quickViewLabels = Object.fromEntries(quickViews.map((view) => [view.value, view.label]));
    const optionName = (items: Array<{ id: number; nom?: string; name?: string }> | undefined, value: unknown) => items?.find((item) => item.id === Number(value))?.nom || items?.find((item) => item.id === Number(value))?.name || String(value);
    return Object.entries(filters).filter(([key, value]) => !['page', 'limit'].includes(key) && value !== undefined && value !== '').map(([rawKey, value]) => {
      const key = rawKey as keyof ServiceRequestFilters;
      let displayValue = String(value);
      if (key === 'status') displayValue = statusLabels[value as ServiceRequestStatus] || displayValue;
      if (key === 'source') displayValue = sourceLabels[value as keyof typeof sourceLabels] || displayValue;
      if (key === 'quick_view') displayValue = quickViewLabels[String(value)] || displayValue;
      if (key === 'service_id') displayValue = optionName(options?.services, value);
      if (key === 'category_id') displayValue = optionName(options?.categories, value);
      if (key === 'requested_maalem_id' || key === 'assigned_maalem_id') displayValue = optionName(options?.maalems, value);
      if (key === 'handled_by_employee_id') displayValue = optionName(options?.employees, value);
      if (key === 'overdue') displayValue = value ? 'En retard' : 'À l’heure';
      if (key === 'assigned') displayValue = value ? 'Avec affectation' : 'Sans affectation';
      if (key === 'planned') displayValue = value ? 'Avec planification' : 'Sans planification';
      return { key, label: names[key] || rawKey, value: displayValue };
    });
  }, [filters, options]);

  const applyPreset = (preset: Partial<ServiceRequestFilters>) => setFilters({ page: 1, limit: filters.limit || 25, ...preset });
  const refreshAll = () => { void refetch(); void dashboard.refetch(); };
  const hasAnyFilter = activeAdvancedCount > 0 || Boolean(filters.q) || Boolean(filters.quick_view);
  const metrics = dashboard.data?.metrics;
  const isKpiSelected = (kpi: (typeof kpis)[number]) => {
    const entries = Object.entries(kpi.filters);
    // Un indicateur est actif seulement si la vue correspond exactement à ses filtres (ni plus, ni moins).
    const others = Object.entries(filters).filter(([key, value]) => !['page', 'limit', 'q'].includes(key) && value !== undefined && value !== '').length;
    return entries.every(([key, value]) => filters[key as keyof ServiceRequestFilters] === value) && others === entries.length;
  };
  const columns = ['Demande', 'Client', 'Besoin', 'Maalem', 'Rendez-vous', 'Statut', 'Suivi'];

  return (
    <div className="space-y-5 p-4 sm:p-6">
      {/* En-tête */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3.5">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-sm"><Wrench className="h-6 w-6" /></span>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-gray-950">Demandes de service</h1>
            <p className="mt-0.5 text-sm text-gray-500">Vérifier la demande, confirmer avec le client, puis affecter un Maalem et suivre l’intervention.</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <p className="hidden text-right text-xs text-gray-500 sm:block">Dernière mise à jour<br /><span className="font-medium text-gray-700">{dashboard.data ? dateTime(dashboard.data.generated_at) : '—'}</span></p>
          <button type="button" onClick={refreshAll} disabled={isFetching || dashboard.isFetching} className="inline-flex h-10 items-center gap-2 rounded-xl border border-gray-300 bg-white px-3.5 text-sm font-semibold text-gray-700 shadow-sm transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60">
            <RefreshCw className={`h-4 w-4 ${(isFetching || dashboard.isFetching) ? 'animate-spin' : ''}`} /> Actualiser
          </button>
        </div>
      </header>

      {/* Indicateurs, regroupés par étape du parcours */}
      <section aria-label="Résumé opérationnel" className="rounded-2xl border border-gray-200 bg-gray-50 p-3 sm:p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-bold text-gray-900"><CircleDot className="h-4 w-4 text-blue-600" />Où en sont les demandes</h2>
          <button type="button" onClick={() => setIndicatorsOpen((open) => !open)} aria-expanded={indicatorsOpen} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-100 hover:text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500">{indicatorsOpen ? 'Réduire' : 'Afficher les indicateurs'}<ChevronDown className={`h-3.5 w-3.5 transition ${indicatorsOpen ? 'rotate-180' : ''}`} /></button>
        </div>
        {dashboard.isError && <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">Les indicateurs ne sont pas disponibles. La liste reste utilisable.</p>}
        {indicatorsOpen && <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {kpiGroups.map((group, index) => {
            const items = kpis.filter((kpi) => group.keys.includes(kpi.key));
            const groupTotal = items.reduce((sum, kpi) => sum + (metrics?.[kpi.key] ?? 0), 0);
            return <div key={group.title} className="rounded-xl border border-gray-200 bg-white p-3">
              <div className="mb-2 flex items-center justify-between gap-2 border-b border-gray-100 pb-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">{index + 1}</span>
                  <div className="min-w-0"><h3 className="truncate text-sm font-bold text-gray-900">{group.title}</h3><p className="truncate text-[11px] text-gray-500">{group.hint}</p></div>
                </div>
                <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-bold tabular-nums text-gray-700" title="Total du groupe">{dashboard.isLoading ? '…' : groupTotal}</span>
              </div>
              <div className="space-y-0.5">
                {items.map((kpi) => <KpiCard key={kpi.key} kpi={kpi} value={metrics?.[kpi.key] ?? 0} loading={dashboard.isLoading} selected={isKpiSelected(kpi)} onClick={() => applyPreset(isKpiSelected(kpi) ? {} : kpi.filters)} />)}
              </div>
            </div>;
          })}
        </div>}
      </section>

      {/* File des demandes : vues, recherche, filtres et tableau dans un seul bloc */}
      <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-bold text-gray-900">File des demandes</h2>
            <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-bold tabular-nums text-blue-700">{total} résultat{total > 1 ? 's' : ''}</span>
            {isFetching && !isLoading && <span className="inline-flex items-center gap-1.5 text-xs text-blue-600"><Loader2 className="h-3.5 w-3.5 animate-spin" />Mise à jour</span>}
          </div>
          <nav aria-label="Vues rapides" className="max-w-full overflow-x-auto">
            <div className="flex min-w-max gap-1 rounded-xl bg-gray-100 p-1">
              <button type="button" aria-pressed={!filters.quick_view} onClick={() => set('quick_view', undefined)} className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold transition focus:outline-none focus:ring-2 focus:ring-blue-500 ${!filters.quick_view ? 'bg-white text-gray-950 shadow-sm' : 'text-gray-600 hover:text-gray-950'}`}>Toutes</button>
              {quickViews.map(({ value, label, icon: Icon }) => <button key={value} type="button" aria-pressed={filters.quick_view === value} onClick={() => applyPreset(filters.quick_view === value ? {} : { quick_view: value })} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-semibold transition focus:outline-none focus:ring-2 focus:ring-blue-500 ${filters.quick_view === value ? 'bg-blue-700 text-white shadow-sm' : 'text-gray-600 hover:text-gray-950'}`}><Icon className="h-3.5 w-3.5" />{label}</button>)}
            </div>
          </nav>
        </div>

        <div className="flex flex-col gap-2.5 border-b border-gray-100 px-4 py-3 lg:flex-row lg:items-center">
          <label className="relative flex-1"><span className="sr-only">Recherche rapide</span><Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" /><input className={`${inputClass} rounded-xl pl-10 pr-9`} placeholder="Rechercher un n° SRV, client, téléphone ou Maalem…" value={filters.q || ''} onChange={(e) => set('q', e.target.value)} />{filters.q && <button type="button" aria-label="Effacer la recherche" onClick={() => set('q', undefined)} className="absolute right-2.5 top-2.5 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>}</label>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setAdvancedOpen((open) => !open)} aria-expanded={advancedOpen} className={`inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl border px-3.5 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-blue-200 lg:flex-none ${advancedOpen || activeAdvancedCount > 0 ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}><SlidersHorizontal className="h-4 w-4" />Filtres{activeAdvancedCount > 0 && <span className="rounded-full bg-blue-700 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">{activeAdvancedCount}</span>}<ChevronDown className={`h-4 w-4 transition ${advancedOpen ? 'rotate-180' : ''}`} /></button>
            <button type="button" onClick={() => applyPreset({})} disabled={!hasAnyFilter} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium text-gray-500 hover:bg-gray-50 hover:text-gray-800 disabled:opacity-40"><RotateCcw className="h-4 w-4" />Réinitialiser</button>
          </div>
        </div>

        {advancedOpen && <div className="space-y-4 border-b border-gray-100 bg-gray-50 p-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-gray-500"><Filter className="h-3.5 w-3.5" />Filtres combinables</div>
          <fieldset className="rounded-xl border border-gray-200 bg-white p-3.5"><legend className="px-1.5 text-sm font-bold text-slate-800">Demande et client</legend><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Numéro SRV"><input className={inputClass} placeholder="Ex. SRV-2026-001" value={filters.request_number || ''} onChange={(e) => set('request_number', e.target.value)} /></Field>
            <Field label="Nom du client"><input className={inputClass} placeholder="Nom ou raison sociale" value={filters.client || ''} onChange={(e) => set('client', e.target.value)} /></Field>
            <Field label="Téléphone"><input className={inputClass} placeholder="Numéro autorisé" value={filters.phone || ''} onChange={(e) => set('phone', e.target.value)} /></Field>
            <Field label="Statut administratif"><select className={inputClass} value={filters.status || ''} onChange={(e) => set('status', e.target.value)}><option value="">Tous les statuts</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
            <Field label="Origine"><select className={inputClass} value={filters.source || ''} onChange={(e) => set('source', e.target.value)}><option value="">Toutes les origines</option>{Object.entries(sourceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
            <Field label="Service"><select className={inputClass} value={filters.service_id || ''} onChange={(e) => set('service_id', Number(e.target.value) || undefined)}><option value="">Tous les services</option>{options?.services.map((item) => <option key={item.id} value={item.id}>{item.nom}</option>)}</select></Field>
            <Field label="Catégorie Maalem"><select className={inputClass} value={filters.category_id || ''} onChange={(e) => set('category_id', Number(e.target.value) || undefined)}><option value="">Toutes les catégories</option>{options?.categories.map((item) => <option key={item.id} value={item.id}>{item.nom}</option>)}</select></Field>
            <Field label="Ville"><select className={inputClass} value={filters.city || ''} onChange={(e) => set('city', e.target.value)}><option value="">Toutes les villes</option>{options?.cities.map((city) => <option key={city} value={city}>{city}</option>)}</select></Field>
          </div></fieldset>
          <fieldset className="rounded-xl border border-gray-200 bg-white p-3.5"><legend className="px-1.5 text-sm font-bold text-slate-800">Affectation et responsabilité</legend><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Maalem souhaité"><select className={inputClass} value={filters.requested_maalem_id || ''} onChange={(e) => set('requested_maalem_id', Number(e.target.value) || undefined)}><option value="">Tous</option>{options?.maalems.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
            <Field label="Maalem affecté"><select className={inputClass} value={filters.assigned_maalem_id || ''} onChange={(e) => set('assigned_maalem_id', Number(e.target.value) || undefined)}><option value="">Tous</option>{options?.maalems.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
            <Field label="Responsable Back-office"><select className={inputClass} value={filters.handled_by_employee_id || ''} onChange={(e) => set('handled_by_employee_id', Number(e.target.value) || undefined)}><option value="">Tous les responsables</option>{options?.employees.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
            <Field label="État d’affectation"><select className={inputClass} value={filters.assigned === undefined ? '' : String(filters.assigned)} onChange={(e) => set('assigned', e.target.value === '' ? undefined : e.target.value === 'true')}><option value="">Toutes</option><option value="true">Avec affectation</option><option value="false">Sans affectation</option></select></Field>
          </div></fieldset>
          <fieldset className="rounded-xl border border-gray-200 bg-white p-3.5"><legend className="px-1.5 text-sm font-bold text-slate-800">Dates et pilotage</legend><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
            <Field label="État de planification"><select className={inputClass} value={filters.planned === undefined ? '' : String(filters.planned)} onChange={(e) => set('planned', e.target.value === '' ? undefined : e.target.value === 'true')}><option value="">Toutes</option><option value="true">Avec planification</option><option value="false">Sans planification</option></select></Field>
            <Field label="Retard calculé"><select className={inputClass} value={filters.overdue === undefined ? '' : String(filters.overdue)} onChange={(e) => set('overdue', e.target.value === '' ? undefined : e.target.value === 'true')}><option value="">Tous</option><option value="true">En retard</option><option value="false">À l’heure</option></select></Field>
            <Field label="Créées du"><input className={inputClass} type="date" value={filters.created_from || ''} onChange={(e) => set('created_from', e.target.value)} /></Field>
            <Field label="Créées au"><input className={inputClass} type="date" value={filters.created_to || ''} onChange={(e) => set('created_to', e.target.value)} /></Field>
            <Field label="Date planifiée"><input className={inputClass} type="date" value={filters.planned_date || ''} onChange={(e) => set('planned_date', e.target.value)} /></Field>
            <Field label="Planifiées du"><input className={inputClass} type="date" value={filters.planned_from || ''} onChange={(e) => set('planned_from', e.target.value)} /></Field>
            <Field label="Planifiées au"><input className={inputClass} type="date" value={filters.planned_to || ''} onChange={(e) => set('planned_to', e.target.value)} /></Field>
          </div></fieldset>
        </div>}

        {activeFilterChips.length > 0 && <div aria-label="Filtres actifs" aria-live="polite" className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-4 py-2.5">
          <span className="mr-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">Filtres actifs</span>
          {activeFilterChips.map((chip) => <button key={chip.key} type="button" onClick={() => set(chip.key, undefined)} aria-label={`Retirer le filtre ${chip.label}`} className="group inline-flex max-w-full items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 hover:border-blue-300 hover:bg-blue-100 focus:outline-none focus:ring-2 focus:ring-blue-200"><span className="text-blue-500">{chip.label} :</span><span className="max-w-44 truncate">{chip.value}</span><X className="h-3.5 w-3.5 text-blue-400 group-hover:text-blue-700" /></button>)}
          <button type="button" onClick={() => applyPreset({})} className="px-2 py-1 text-xs font-semibold text-slate-500 hover:text-slate-800">Tout effacer</button>
        </div>}

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1000px] text-left text-[13px]">
            <thead className="bg-gray-50 text-[11px] uppercase tracking-wide text-gray-500"><tr>{columns.map((title) => <th key={title} scope="col" className="whitespace-nowrap px-4 py-2.5 font-bold">{title}</th>)}<th scope="col" className="w-10 px-2 py-2.5"><span className="sr-only">Ouvrir</span></th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading && <tr><td colSpan={8} className="px-4 py-16 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-blue-600" /><p className="mt-2 text-slate-500">Chargement de la file opérationnelle…</p></td></tr>}
              {isError && <tr><td colSpan={8} className="px-4 py-14 text-center"><AlertTriangle className="mx-auto h-7 w-7 text-red-500" /><p className="mt-2 font-medium text-red-700">Impossible de charger les demandes.</p><button type="button" onClick={() => void refetch()} className="mt-3 rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50">Réessayer</button></td></tr>}
              {!isLoading && !isError && data?.requests.length === 0 && <tr><td colSpan={8} className="px-4 py-16 text-center"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-gray-100"><Search className="h-5 w-5 text-slate-400" /></span><p className="mt-3 font-semibold text-slate-700">Aucune demande dans cette vue</p><p className="text-sm text-slate-500">Modifiez les filtres ou réinitialisez la recherche.</p>{hasAnyFilter && <button type="button" onClick={() => applyPreset({})} className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-700 hover:bg-gray-50"><RotateCcw className="h-3.5 w-3.5" />Réinitialiser</button>}</td></tr>}
              {data?.requests.map((request) => <RequestRow key={request.id} request={request} />)}
            </tbody>
          </table>
        </div>
        <div className="divide-y divide-slate-100 md:hidden">
          {isLoading && <div className="px-4 py-14 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-blue-600" /><p className="mt-2 text-sm text-slate-500">Chargement de la file…</p></div>}
          {isError && <div className="px-4 py-12 text-center"><AlertTriangle className="mx-auto h-7 w-7 text-red-500" /><p className="mt-2 text-sm font-medium text-red-700">Impossible de charger les demandes.</p><button type="button" onClick={() => void refetch()} className="mt-3 rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-700">Réessayer</button></div>}
          {!isLoading && !isError && data?.requests.length === 0 && <div className="px-4 py-14 text-center"><Search className="mx-auto h-7 w-7 text-slate-300" /><p className="mt-2 font-medium text-slate-700">Aucune demande dans cette vue</p><p className="text-sm text-slate-500">Modifiez ou effacez les filtres.</p></div>}
          {data?.requests.map((request) => <RequestMobileCard key={request.id} request={request} />)}
        </div>
        <div className="flex flex-col gap-3 border-t border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-600 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3"><span className="tabular-nums">{total === 0 ? 'Aucune demande' : `${firstShown}–${lastShown} sur ${total}`}</span><select aria-label="Nombre de lignes par page" className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs" value={filters.limit || 25} onChange={(e) => set('limit', Number(e.target.value))}><option value={10}>10 / page</option><option value={25}>25 / page</option><option value={50}>50 / page</option></select></div>
          <div className="flex items-center gap-2"><button aria-label="Page précédente" disabled={page <= 1} onClick={() => setFilters((f) => ({ ...f, page: (f.page || 1) - 1 }))} className="rounded-lg border border-gray-300 bg-white p-2 hover:bg-gray-50 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button><span className="min-w-28 text-center tabular-nums">Page {page} / {totalPages}</span><button aria-label="Page suivante" disabled={page >= totalPages} onClick={() => setFilters((f) => ({ ...f, page: (f.page || 1) + 1 }))} className="rounded-lg border border-gray-300 bg-white p-2 hover:bg-gray-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button></div>
        </div>
      </section>
    </div>
  );
}

/** Money and what the Maalem / client said, at a glance in the list. */
function RequestFlags({ request }: { request: BackofficeServiceRequest }) {
  const payment = request.client_payment_status;
  const flags: Array<{ label: string; cls: string }> = [];
  if (request.has_maalem_problem && request.status !== 'closed') flags.push({ label: 'Problème Maalem', cls: 'bg-red-600 text-white' });
  if (request.client_verdict === 'complaint') flags.push({ label: 'Réclamation client', cls: 'bg-red-100 text-red-800' });
  if (request.client_verdict === 'validated') flags.push({ label: 'Validé par le client', cls: 'bg-emerald-100 text-emerald-800' });
  if (request.client_amount != null) {
    const amount = `${new Intl.NumberFormat('fr-MA', { maximumFractionDigits: 2 }).format(request.client_amount)} DH`;
    flags.push(payment === 'paid'
      ? { label: `Payé · ${amount}`, cls: 'bg-emerald-100 text-emerald-800' }
      : payment === 'declared'
        ? { label: `Paiement annoncé · ${amount}`, cls: 'bg-blue-100 text-blue-800' }
        : { label: `À payer · ${amount}`, cls: 'bg-amber-100 text-amber-800' });
  }
  if (!flags.length) return null;
  return <div className="mt-1.5 flex flex-wrap gap-1">{flags.map((flag) => <span key={flag.label} className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${flag.cls}`}>{flag.label}</span>)}</div>;
}

function initials(name?: string | null) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] || '?').slice(0, 2)).toUpperCase();
}

function PriorityBadge({ priority }: { priority: ServiceRequestPriority }) {
  if (priority !== 'high' && priority !== 'urgent') return null;
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${priority === 'urgent' ? 'bg-red-600 text-white' : 'bg-orange-100 text-orange-800'}`}>{priorityLabels[priority]}</span>;
}

function RequestMobileCard({ request }: { request: BackofficeServiceRequest }) {
  const administrativeStatus = request.administrative_status || request.status;
  const operationalStatus = request.operational_status || request.intervention_status;
  const client = request.requester_name || request.contact_account_name;
  return <Link to={`/service-requests/${request.id}`} className={`block p-4 transition focus:outline-none focus:ring-2 focus:ring-inset focus:ring-blue-300 ${request.is_overdue ? 'bg-red-50/40 active:bg-red-50' : 'active:bg-blue-50'}`}>
    <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm font-bold text-blue-700">{request.request_number}</span><PriorityBadge priority={request.priority} /></div><div className="mt-0.5 text-[11px] text-slate-500">Créée {shortDate(request.created_at)} · {sourceLabels[request.request_source]}</div><RequestFlags request={request} /></div>{request.is_overdue ? <OverduePill /> : <ChevronRight className="h-5 w-5 shrink-0 text-slate-300" />}</div>
    <div className="mt-3 flex items-center gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-bold text-blue-700">{initials(client)}</span><div className="min-w-0"><p className="truncate text-base font-bold text-slate-900">{client || 'Client non renseigné'}</p><p className="truncate text-sm text-slate-600">{request.qualified_service_name || request.initial_service_name || 'Service non défini'}{request.qualified_category_name ? ` · ${request.qualified_category_name}` : ''}</p></div></div>
    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl bg-slate-50 p-3 text-xs">
      <div><dt className="text-slate-400">Maalem affecté</dt><dd className={`mt-0.5 truncate font-semibold ${request.current_assigned_maalem_name ? 'text-cyan-700' : 'text-amber-700'}`}>{request.current_assigned_maalem_name || 'Non affecté'}</dd></div>
      <div><dt className="text-slate-400">Rendez-vous</dt><dd className="mt-0.5 font-semibold text-slate-700">{request.planned_date ? `${shortDate(request.planned_date)}${request.planned_time_slot ? ` · ${request.planned_time_slot}` : ''}` : 'À planifier'}</dd></div>
      <div><dt className="text-slate-400">Ville</dt><dd className="mt-0.5 truncate font-medium text-slate-700">{request.city || '—'}</dd></div>
      <div><dt className="text-slate-400">Maalem souhaité</dt><dd className="mt-0.5 truncate font-medium text-slate-700">{request.requested_maalem_name || '—'}</dd></div>
    </dl>
    <div className="mt-3 flex flex-wrap items-center gap-1.5"><StatusPill status={administrativeStatus} />{operationalStatus && operationalStatus !== administrativeStatus && <StatusPill status={operationalStatus} />}<span className="ml-auto text-[10px] text-slate-400">Màj {dateTime(request.updated_at)}</span></div>
  </Link>;
}

function RequestRow({ request }: { request: BackofficeServiceRequest }) {
  const navigate = useNavigate();
  const administrativeStatus = request.administrative_status || request.status;
  const operationalStatus = request.operational_status || request.intervention_status;
  const client = request.requester_name || request.contact_account_name;
  const phone = request.requester_phone || request.contact_account_phone;
  const wishedOther = request.requested_maalem_name && request.requested_maalem_name !== request.current_assigned_maalem_name;
  const open = () => navigate(`/service-requests/${request.id}`);
  return <tr role="link" tabIndex={0} onClick={open} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } }} className={`group cursor-pointer align-top transition hover:bg-blue-50/50 focus:bg-blue-50 focus:outline-none ${request.is_overdue ? 'bg-red-50/30' : ''}`}>
    <td className={`border-l-[3px] px-4 py-3 ${request.is_overdue ? 'border-red-500' : 'border-transparent'}`}>
      <div className="flex flex-wrap items-center gap-2"><Link onClick={(event) => event.stopPropagation()} className="whitespace-nowrap font-mono font-bold text-blue-700 hover:underline" to={`/service-requests/${request.id}`}>{request.request_number}</Link><PriorityBadge priority={request.priority} /></div>
      <div className="mt-1 whitespace-nowrap text-[11px] text-slate-500">Créée le {shortDate(request.created_at)}</div>
      <RequestFlags request={request} />
    </td>
    <td className="max-w-56 px-4 py-3"><div className="flex items-center gap-2.5"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-50 text-[11px] font-bold text-blue-700">{initials(client)}</span><div className="min-w-0"><div className="truncate font-semibold text-slate-800">{client || '—'}</div><div className="mt-0.5 truncate text-[11px] text-slate-500">{phone || 'sans téléphone'} · {sourceLabels[request.request_source]}</div></div></div></td>
    <td className="max-w-56 px-4 py-3"><div className="truncate font-medium text-slate-800">{request.qualified_service_name || request.initial_service_name || '—'}</div><div className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-slate-500"><MapPin className="h-3 w-3 shrink-0 text-slate-400" /><span className="truncate">{request.city || 'Ville non renseignée'}{request.qualified_category_name ? ` · ${request.qualified_category_name}` : ''}</span></div></td>
    <td className="max-w-48 px-4 py-3">{request.current_assigned_maalem_name
      ? <div className="flex items-center gap-1.5 font-semibold text-cyan-700"><HardHat className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{request.current_assigned_maalem_name}</span></div>
      : <span className="inline-flex whitespace-nowrap rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-700">Non affecté</span>}
      {wishedOther && <div className="mt-1 truncate text-[11px] text-slate-500">Souhaité : {request.requested_maalem_name}</div>}</td>
    <td className="whitespace-nowrap px-4 py-3">{request.planned_date
      ? <><div className="flex items-center gap-1.5 font-medium text-slate-800"><CalendarDays className="h-3.5 w-3.5 text-slate-400" />{shortDate(request.planned_date)}</div><div className="mt-0.5 text-[11px] text-slate-500">{request.planned_time_slot || 'Créneau à préciser'}</div></>
      : <span className="text-[12px] text-slate-400">À planifier</span>}</td>
    <td className="px-4 py-3"><div className="flex flex-col items-start gap-1"><StatusPill status={administrativeStatus} />{operationalStatus && operationalStatus !== administrativeStatus && <StatusPill status={operationalStatus} />}{request.is_overdue && <OverduePill />}</div></td>
    <td className="whitespace-nowrap px-4 py-3"><div className="text-slate-600">{dateTime(request.updated_at)}</div><div className="mt-0.5 flex max-w-36 items-center gap-1 truncate text-[11px] text-slate-500"><UserRound className="h-3 w-3 shrink-0" /><span className="truncate">{request.handled_by_name || 'Non attribuée'}</span></div></td>
    <td className="px-2 py-3 align-middle"><ChevronRight className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-blue-600" /></td>
  </tr>;
}

export function ServiceRequestDetailPage() {
  const id = Number(useParams().id);
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const { token } = useAuth();
  const { data, isLoading, error, refetch } = useGetBackofficeServiceRequestQuery(id, { skip: !Number.isInteger(id) });
  const { data: options } = useGetServiceRequestFiltersQuery();
  const [updateQualification, qualificationState] = useUpdateServiceRequestQualificationMutation();
  const [addNote, noteState] = useAddServiceRequestNoteMutation();
  const [addContact, contactState] = useAddServiceRequestContactMutation();
  const [transition, transitionState] = useTransitionServiceRequestMutation();
  const [retryNotification, retryNotificationState] = useRetryServiceRequestNotificationMutation();
  const [addAttachments, attachmentState] = useAddServiceRequestAttachmentsMutation();
  const request = data?.request;
  const [feedback, setFeedback] = useState('');
  const [activeTab, setActiveTab] = useState<'info' | 'organize' | 'maalem' | 'followup'>('info');
  const [organizationStep, setOrganizationStep] = useState<'confirmation' | 'assignment' | 'appointment' | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [clientAgreed, setClientAgreed] = useState(false);
  useEffect(() => { setActiveTab(requestedTab === 'maalem' ? 'maalem' : 'info'); setOrganizationStep(null); setReviewed(false); setClientAgreed(false); setSelectedMaalemId(null); }, [id, requestedTab]);
  const [qualification, setQualification] = useState<Record<string, string | number>>({});
  const [note, setNote] = useState({ visibility: 'INTERNAL' as 'INTERNAL' | 'SHARED', body: '' });
  const [contact, setContact] = useState({ channel: 'WHATSAPP', contacted_at: new Date().toISOString().slice(0, 16), result: '', internal_observation: '' });
  const [assignmentSearch, setAssignmentSearch] = useState('');
  const [assignmentCity, setAssignmentCity] = useState('');
  const [assignmentCategoryId, setAssignmentCategoryId] = useState('');
  const [compatibleOnly, setCompatibleOnly] = useState(true);
  const [selectedMaalemId, setSelectedMaalemId] = useState<number | null>(null);
  const [assignmentReason, setAssignmentReason] = useState('');
  const [compatibilityOverride, setCompatibilityOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const assignmentEnabled = Boolean(request && ['confirmed', 'assigned', 'scheduled', 'to_do', 'en_route', 'arrived', 'work_in_progress'].includes(request.status));
  const candidatesQuery = useGetAssignmentCandidatesQuery({
    id,
    q: assignmentSearch || undefined,
    city: assignmentCity || undefined,
    category_id: Number(assignmentCategoryId) || undefined,
    compatible_only: compatibleOnly,
  }, { skip: !assignmentEnabled });
  const [assignMaalem, assignState] = useAssignServiceRequestMaalemMutation();
  const [unassignMaalem, unassignState] = useUnassignServiceRequestMaalemMutation();
  // Money: the client amount (required to confirm) and what the Maalem receives (required to assign).
  const payments = useGetServiceRequestPaymentsQuery(id, { skip: !Number.isInteger(id), refetchOnMountOrArgChange: true });
  const billing = payments.data?.billing ?? null;
  const [maalemAmount, setMaalemAmount] = useState('');
  const refreshAll = () => Promise.all([refetch(), payments.refetch()]);

  useEffect(() => {
    if (!request) return;
    setQualification({ qualified_service_id: request.qualified_service_id || request.service_id || '', qualified_category_id: request.qualified_category_id || '',
      qualified_description: request.qualified_description || request.problem_description || '', requester_name: request.requester_name || request.contact_account_name || '',
      requester_phone: request.requester_phone || request.contact_account_phone || '', city: request.city || '', intervention_address: request.intervention_address || '',
      latitude: request.latitude ?? '', longitude: request.longitude ?? '', desired_date: request.desired_date?.slice(0, 10) || '', desired_time_slot: request.desired_time_slot || '',
      priority: request.priority, handled_by_employee_id: request.handled_by_employee_id || '' });
  }, [request]);

  const editable = request && !['confirmed', 'assigned', 'scheduled', 'to_do', 'en_route', 'arrived', 'work_in_progress', 'completed', 'closed', 'cancelled'].includes(request.status);
  const selectedCandidate = candidatesQuery.data?.candidates.find((candidate) => candidate.id === selectedMaalemId);
  const whatsappUrl = useMemo(() => {
    const phone = String(request?.requester_phone || request?.contact_account_phone || '').replace(/\D/g, '').replace(/^0/, '212');
    return phone ? `https://wa.me/${phone}` : '';
  }, [request]);

  async function action(run: () => Promise<unknown>, success: string) {
    setFeedback('');
    try { await run(); setFeedback(success); await refreshAll(); }
    catch (mutationError) { setFeedback(messageFromError(mutationError)); }
  }

  const terminal = Boolean(request && ['completed', 'closed', 'cancelled'].includes(request.status));
  const confirmed = Boolean(request && (request.confirmed_at || ['confirmed', 'assigned', 'scheduled', 'to_do', 'en_route', 'arrived', 'work_in_progress', 'completed', 'closed'].includes(request.status)));
  const organizeUnlocked = reviewed || confirmed || terminal;
  const currentOrganizationStep = !confirmed ? 'confirmation' : !request?.current_assignment_id ? 'assignment' : 'appointment';
  const visibleOrganizationStep = !confirmed ? 'confirmation' : organizationStep === 'confirmation' ? 'confirmation' : !request?.current_assignment_id ? 'assignment' : organizationStep || currentOrganizationStep;
  async function saveAndContinue() {
    const missing = [
      !String(qualification.requester_phone || '').trim() && 'Téléphone',
      !String(qualification.qualified_description || '').trim() && 'Description',
      !String(qualification.city || '').trim() && 'Ville',
      !String(qualification.intervention_address || '').trim() && (qualification.latitude === '' || qualification.longitude === '') && 'Adresse ou coordonnées GPS',
      !qualification.qualified_service_id && !qualification.qualified_category_id && 'Service ou catégorie',
    ].filter(Boolean);
    if (missing.length) { setFeedback(`À compléter : ${missing.join(', ')}.`); return; }
    await action(async () => { await updateQualification({ id, body: qualification }).unwrap(); setReviewed(true); setActiveTab('organize'); }, 'Informations enregistrées. Confirmez l’accord du client.');
  }

  async function openAttachment(attachmentId: number, name: string) {
    const response = await fetch(`/api/admin/service-requests/${id}/attachments/${attachmentId}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) return setFeedback('Impossible d’ouvrir la pièce jointe.');
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a'); anchor.href = url; anchor.target = '_blank'; anchor.download = name; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  if (isLoading) return <div className="p-8 text-slate-500">Chargement du dossier…</div>;
  if (!request || error) return <div className="p-8 text-red-600">{messageFromError(error)}</div>;

  const currentEarning = payments.data?.earnings.find((earning) => earning.assignment_id === request.current_assignment_id && earning.state !== 'void') ?? null;
  const nextAction = terminal ? null : !organizeUnlocked ? 'Vérifier les informations du client' : !confirmed ? 'Confirmer avec le client' : !request.current_assignment_id ? 'Affecter un Maalem' : !request.planned_date ? 'Convenir du rendez-vous' : 'Suivre l’intervention';
  const openNextAction = () => { if (!organizeUnlocked) { setActiveTab('info'); return; } setOrganizationStep(null); setActiveTab('organize'); };
  const followupCount = data.notes.length + data.contacts.length;

  return <div className="space-y-6 p-4 sm:p-6">
    <RequestHero request={request} billing={billing} earning={currentEarning} confirmed={confirmed} terminal={terminal} whatsappUrl={whatsappUrl} nextAction={nextAction} onNextAction={openNextAction} />
    {feedback && <div role="status" className={`rounded-lg border px-4 py-3 text-sm ${feedback.includes('enregistr') || feedback.includes('mise à jour') || feedback.includes('succès') || feedback.includes('désaffecté') ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>{feedback}</div>}
    <div role="tablist" aria-label="Détail de la demande" className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
      {([{ key: 'info', title: 'Informations', icon: FileText }, { key: 'organize', title: 'Organiser', icon: organizeUnlocked ? CheckCircle2 : LockKeyhole }, { key: 'maalem', title: 'Suivi du Maalem', icon: HardHat }, { key: 'followup', title: 'Suivi et historique', icon: Clock3, count: followupCount }] as const).map(({ key, title, icon: Icon, ...tab }) => <button key={key} type="button" id={`request-tab-${key}`} role="tab" aria-selected={activeTab === key} aria-controls={`request-panel-${key}`} disabled={key === 'organize' && !organizeUnlocked} onClick={() => { setActiveTab(key); if (key === 'organize') setOrganizationStep(null); }} onKeyDown={(event) => { if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return; event.preventDefault(); const tabs = Array.from(event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')); const index = tabs.indexOf(event.currentTarget); const target = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1] : tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]; target.focus(); target.click(); }} className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:text-slate-400 ${activeTab === key ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'}`}><Icon className="h-4 w-4 shrink-0" />{title}{'count' in tab && tab.count > 0 && <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none ${activeTab === key ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'}`}>{tab.count}</span>}</button>)}
    </div>

    {!organizeUnlocked && activeTab === 'info' && <p className="flex items-center gap-2 text-sm text-slate-500"><LockKeyhole className="h-4 w-4 shrink-0" />Vérifiez les informations puis enregistrez pour organiser la demande.</p>}
    <div id="request-panel-info" role="tabpanel" aria-labelledby="request-tab-info" hidden={activeTab !== 'info'}>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]"><div className="min-w-0 space-y-5"><Panel title="Vérifier les informations" icon={<Save className="h-5 w-5" />}>
          <p className="mb-5 text-sm text-slate-500">Vérifiez le besoin et les coordonnées du client avant de passer à la confirmation.</p><div className="grid gap-3 sm:grid-cols-2">
            <Field label="Service qualifié"><select disabled={!editable} className={inputClass} value={qualification.qualified_service_id} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, qualified_service_id: Number(e.target.value) || '' }); }}><option value="">Aucun</option>{options?.services.map((item) => <option key={item.id} value={item.id}>{item.nom}</option>)}</select></Field>
            <Field label="Catégorie Maalem"><select disabled={!editable} className={inputClass} value={qualification.qualified_category_id} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, qualified_category_id: Number(e.target.value) || '' }); }}><option value="">Aucune</option>{options?.categories.map((item) => <option key={item.id} value={item.id}>{item.nom}</option>)}</select></Field>
            <div className="sm:col-span-2"><Field label="Description qualifiée"><textarea disabled={!editable} rows={4} className={textareaClass} value={qualification.qualified_description} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, qualified_description: e.target.value }); }} /></Field></div>
            <Field label="Client / demandeur"><input disabled={!editable} className={inputClass} value={qualification.requester_name} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, requester_name: e.target.value }); }} /></Field>
            <Field label="Téléphone utile"><input disabled={!editable} className={inputClass} value={qualification.requester_phone} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, requester_phone: e.target.value }); }} /></Field>
            <Field label="Ville"><input disabled={!editable} className={inputClass} value={qualification.city} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, city: e.target.value }); }} /></Field>
            <Field label="Adresse"><input disabled={!editable} className={inputClass} value={qualification.intervention_address} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, intervention_address: e.target.value }); }} /></Field>

            <Field label="Date souhaitée"><input disabled={!editable} type="date" className={inputClass} value={qualification.desired_date} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, desired_date: e.target.value }); }} /></Field>
            <Field label="Créneau"><input disabled={!editable} className={inputClass} value={qualification.desired_time_slot} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, desired_time_slot: e.target.value }); }} /></Field>
            <Field label="Priorité"><select disabled={!editable} className={inputClass} value={qualification.priority} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, priority: e.target.value }); }}>{Object.entries(priorityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
            <Field label="Responsable"><select disabled={!editable} className={inputClass} value={qualification.handled_by_employee_id} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, handled_by_employee_id: Number(e.target.value) || '' }); }}><option value="">Non attribuée</option>{options?.employees.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
            <details className="sm:col-span-2 rounded-lg border border-slate-200 p-3"><summary className="cursor-pointer text-sm font-semibold text-slate-600">Coordonnées GPS (facultatif)</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">            <Field label="Latitude"><input disabled={!editable} type="number" step="any" className={inputClass} value={qualification.latitude} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, latitude: e.target.value }); }} /></Field>
            <Field label="Longitude"><input disabled={!editable} type="number" step="any" className={inputClass} value={qualification.longitude} onChange={(e) => { setReviewed(false); setQualification({ ...qualification, longitude: e.target.value }); }} /></Field></div></details>
          </div>
          {editable && <button disabled={qualificationState.isLoading} onClick={() => void saveAndContinue()} className="mt-4 flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"><Save className="h-4 w-4" /> Enregistrer et continuer</button>}
        </Panel></div><aside className="min-w-0 space-y-5"><Panel title="Demande initiale" icon={<FileText className="h-5 w-5" />}><dl className="grid gap-4 sm:grid-cols-2"><Fact label="Origine" value={sourceLabels[request.request_source]} /><Fact label="Service initial" value={request.initial_service_name} /><Fact label="Maalem souhaité" value={request.requested_maalem_name} /><Fact label="Créée le" value={dateTime(request.created_at)} /><div className="sm:col-span-2"><Fact label="Description initiale" value={request.problem_description} /></div></dl></Panel><Panel title="Pièces jointes" icon={<Paperclip className="h-5 w-5" />}><div className="space-y-2">{data.attachments.map((item) => <button key={item.id} onClick={() => void openAttachment(item.id, item.original_name)} className="flex w-full items-center justify-between rounded-lg border p-3 text-left text-sm hover:bg-slate-50"><span className="truncate">{item.original_name}</span><ExternalLink className="h-4 w-4 shrink-0" /></button>)}{data.attachments.length === 0 && <p className="text-sm text-slate-500">Aucune pièce jointe.</p>}</div>{editable && <label className="mt-3 block cursor-pointer rounded-lg border border-dashed p-3 text-center text-sm font-medium text-blue-700"><input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={(e) => { const files = Array.from(e.target.files || []); if (files.length) void action(() => addAttachments({ id, files }).unwrap(), 'Pièces jointes ajoutées.'); e.target.value = ''; }} />{attachmentState.isLoading ? 'Envoi…' : 'Ajouter des fichiers'}</label>}</Panel></aside></div>
      {!editable && <button type="button" onClick={() => { setOrganizationStep(null); setActiveTab('organize'); }} className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-800">Voir l’organisation<ChevronRight className="h-4 w-4" /></button>}
    </div>
    <div id="request-panel-organize" role="tabpanel" aria-labelledby="request-tab-organize" hidden={activeTab !== 'organize'} className="mx-auto max-w-4xl space-y-5">
      <nav aria-label="Organisation de la demande" className="rounded-lg border border-slate-200 bg-white px-4 py-3">
        <ol className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          {([{ key: 'confirmation', label: 'Confirmation', complete: confirmed, enabled: true }, { key: 'assignment', label: 'Affectation', complete: Boolean(request.current_assignment_id), enabled: confirmed }, { key: 'appointment', label: 'Rendez-vous', complete: Boolean(request.planned_date), enabled: Boolean(request.current_assignment_id) }] as const).map(({ key, label, complete, enabled }, index) => <li key={key} className="flex min-w-0 flex-1 items-center gap-3"><button type="button" disabled={!enabled} onClick={() => setOrganizationStep(key)} aria-current={visibleOrganizationStep === key ? 'step' : undefined} className={`inline-flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:text-slate-400 ${visibleOrganizationStep === key ? 'bg-blue-50 text-blue-800' : 'text-slate-600 hover:bg-slate-50'}`}>{complete ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> : enabled ? <CircleDot className="h-4 w-4 shrink-0" /> : <LockKeyhole className="h-4 w-4 shrink-0" />}{label}</button>{index < 2 && <ChevronRight className="hidden h-4 w-4 shrink-0 text-slate-300 sm:block" />}</li>)}
        </ol>
      </nav>
      {confirmed && <div className="grid items-start gap-5 lg:grid-cols-2">
        <ClientAmountCard requestId={id} billing={billing} cancelled={request.status === 'cancelled'} onChanged={refreshAll} />
        <MaalemAmountCard requestId={id} earnings={payments.data?.earnings ?? []} currentAssignmentId={request.current_assignment_id} currentMaalemName={request.current_assigned_maalem_name} onChanged={refreshAll} />
      </div>}
      {confirmed && visibleOrganizationStep !== 'confirmation' && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800"><p className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 shrink-0" />Client confirmé{request.confirmed_by_name ? ` · ${request.confirmed_by_name}` : ''}</p><button type="button" onClick={() => setOrganizationStep('confirmation')} className="font-semibold underline underline-offset-2">Voir</button></div>}
      {visibleOrganizationStep === 'confirmation' && <>{!confirmed && !terminal && <ClientAmountCard requestId={id} billing={billing} cancelled={false} onChanged={refreshAll} />}      <Panel title="Confirmation avec le client" icon={<Phone className="h-5 w-5" />}>
        {confirmed ? <div className="flex items-center gap-3 rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800"><CheckCircle2 className="h-5 w-5 shrink-0" /><div><p className="font-semibold">Demande confirmée</p><p className="mt-1 text-xs">{dateTime(request.confirmed_at)}{request.confirmed_by_name ? ` · ${request.confirmed_by_name}` : ''}</p></div></div> : terminal ? <p className="text-sm text-slate-600">Cette demande est {statusLabels[request.status].toLowerCase()}.</p> : <div className="grid gap-5 lg:grid-cols-2"><div><div className="grid grid-cols-2 gap-2">{whatsappUrl && <a href={whatsappUrl} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-md bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700"><MessageCircle className="h-4 w-4" /> WhatsApp</a>}<a href={`tel:${request.requester_phone || request.contact_account_phone || ''}`} className="flex items-center justify-center gap-2 rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800"><Phone className="h-4 w-4" /> Appeler</a></div><p className="mt-2 text-xs text-gray-500">L’ouverture WhatsApp n’envoie aucun message automatiquement.</p></div><div className="space-y-4"><label className="flex items-start gap-3 text-sm text-slate-700"><input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-slate-300" checked={clientAgreed} onChange={(event) => setClientAgreed(event.target.checked)} />Le client a confirmé le besoin et les coordonnées d’intervention.</label>{!billing && <p className="text-xs font-medium text-amber-800">Saisissez d’abord le montant à recevoir du client.</p>}<button type="button" disabled={!clientAgreed || !billing || !organizeUnlocked || transitionState.isLoading} onClick={() => void action(async () => { await transition({ id, status: 'confirmed' }).unwrap(); setOrganizationStep('assignment'); }, 'Confirmation enregistrée. Choisissez maintenant le Maalem.')} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"><CheckCircle2 className="h-4 w-4" />{transitionState.isLoading ? 'Confirmation…' : 'Confirmer la demande'}</button></div></div>}
      </Panel>{confirmed && <button type="button" onClick={() => setOrganizationStep(request.current_assignment_id ? 'appointment' : 'assignment')} className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-800">{request.current_assignment_id ? 'Voir le rendez-vous' : 'Choisir le Maalem'}<ChevronRight className="h-4 w-4" /></button>}</>}
      {visibleOrganizationStep === 'assignment' && <div className="space-y-4"><Panel title="Affectation Maalem" icon={<HardHat className="h-5 w-5" />}>
          <div className="grid gap-3 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-2">
            <Fact label="Maalem souhaité" value={request.requested_maalem_name} />
            <Fact label="Maalem affecté" value={request.current_assigned_maalem_name} />
          </div>
          {assignmentEnabled ? <details open={!request.current_assignment_id}><summary className="mt-4 cursor-pointer text-sm font-semibold text-blue-700">{request.current_assignment_id ? 'Modifier l’affectation' : 'Choisir un Maalem'}</summary>
            <div className="mt-4 space-y-3 border-t pt-4">
              <div className="relative"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" /><input className={`${inputClass} pl-9`} placeholder="Rechercher par nom" value={assignmentSearch} onChange={(event) => setAssignmentSearch(event.target.value)} /></div>
              <div className="grid grid-cols-2 gap-2"><input className={inputClass} placeholder="Ville / zone" value={assignmentCity} onChange={(event) => setAssignmentCity(event.target.value)} /><select className={inputClass} value={assignmentCategoryId} onChange={(event) => setAssignmentCategoryId(event.target.value)}><option value="">Toutes catégories</option>{options?.categories.map((item) => <option key={item.id} value={item.id}>{item.nom}</option>)}</select></div>
              <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={compatibleOnly} onChange={(event) => { setCompatibleOnly(event.target.checked); setSelectedMaalemId(null); }} /> Afficher uniquement les Maalems compatibles</label>
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {candidatesQuery.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">Impossible de charger les Maalems. <button type="button" className="underline" onClick={() => void candidatesQuery.refetch()}>Réessayer</button></p>}
                {candidatesQuery.isFetching && <p className="py-4 text-center text-sm text-slate-500">Recherche…</p>}
                {!candidatesQuery.isFetching && candidatesQuery.data?.candidates.length === 0 && <p className="py-4 text-center text-sm text-slate-500">Aucun Maalem trouvé.</p>}
                {candidatesQuery.data?.candidates.map((candidate) => <button type="button" key={candidate.id} onClick={() => { setSelectedMaalemId(candidate.id); if (candidate.compatible) { setCompatibilityOverride(false); setOverrideReason(''); } }} className={`w-full rounded-lg border p-3 text-left ${selectedMaalemId === candidate.id ? 'border-blue-500 bg-blue-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                  <div className="flex items-start justify-between gap-2"><span className="font-semibold text-slate-800">{candidate.name}</span><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${candidate.compatible ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>{candidate.compatible ? 'Compatible' : 'Dérogation requise'}</span></div>
                  <p className="mt-1 text-xs text-slate-500">{candidate.category_name || 'Sans catégorie'} · {candidate.city || 'Ville non renseignée'}</p>
                  <p className="mt-1 text-xs text-slate-600">{candidate.active_missions} mission(s) active(s) · disponibilité déclarée : {candidate.declared_availability || 'non renseignée'}</p>
                </button>)}
              </div>
              <p className="text-[11px] leading-4 text-slate-500">{candidatesQuery.data?.availability_notice || 'Aucune disponibilité calendaire n’est garantie.'}</p>
              <textarea aria-label="Motif de l’affectation" className={textareaClass} rows={2} placeholder={request.current_assignment_id ? 'Motif obligatoire de réaffectation' : 'Note d’affectation (facultative)'} value={assignmentReason} onChange={(event) => setAssignmentReason(event.target.value)} />
              {selectedCandidate && !selectedCandidate.compatible && <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3"><label className="flex items-center gap-2 text-sm font-medium text-amber-900"><input type="checkbox" checked={compatibilityOverride} onChange={(event) => setCompatibilityOverride(event.target.checked)} /> Autoriser une dérogation explicite</label>{compatibilityOverride && <textarea className={textareaClass} rows={2} placeholder="Justification obligatoire de la dérogation" value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} />}</div>}
              <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Montant que recevra le Maalem (DH) *</span><input inputMode="decimal" className={inputClass} placeholder="Ex. 800" value={maalemAmount} onChange={(event) => setMaalemAmount(event.target.value)} /></label>
              <button disabled={!selectedCandidate || !maalemAmount.trim() || (Boolean(request.current_assignment_id) && !assignmentReason.trim()) || assignState.isLoading || Boolean(selectedCandidate && !selectedCandidate.compatible && (!compatibilityOverride || !overrideReason.trim()))} onClick={() => {
                const startedReassignment = ['en_route', 'arrived', 'work_in_progress'].includes(request.status);
                if (startedReassignment && !window.confirm('L’intervention a déjà commencé. Confirmer cette réaffectation exceptionnelle et historisée ?')) return;
                void action(async () => {
                await assignMaalem({ id, maalem_profile_id: selectedMaalemId!, expected_current_assignment_id: request.current_assignment_id, reason: assignmentReason.trim() || 'Affectation après confirmation avec le client', compatibility_override: compatibilityOverride, compatibility_override_reason: overrideReason || undefined, started_reassignment: startedReassignment, maalem_amount: maalemAmount }).unwrap();
                await candidatesQuery.refetch();
                setSelectedMaalemId(null); setAssignmentReason(''); setMaalemAmount(''); setCompatibilityOverride(false); setOverrideReason(''); setOrganizationStep('appointment');
              }, request.current_assignment_id ? 'Maalem réaffecté avec succès.' : 'Maalem affecté avec succès.');
              }} className="w-full rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-50">{request.current_assignment_id ? 'Réaffecter ce Maalem' : 'Affecter ce Maalem'}</button>
              {request.current_assignment_id && request.status === 'assigned' && <button disabled={unassignState.isLoading} onClick={() => { const reason = window.prompt('Motif obligatoire de la désaffectation'); if (!reason?.trim()) return; void action(async () => { await unassignMaalem({ id, expected_current_assignment_id: request.current_assignment_id!, reason }).unwrap(); await candidatesQuery.refetch(); setOrganizationStep('assignment'); }, 'Maalem désaffecté ; la demande reste confirmée.'); }} className="w-full rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">Désaffecter le Maalem</button>}
            </div>
          </details> : <p className="mt-4 text-sm text-slate-500">{terminal ? 'Aucune modification d’affectation n’est disponible pour ce dossier.' : 'Confirmez la demande avec le client pour choisir un Maalem.'}</p>}
</Panel>{request.current_assignment_id && <button type="button" onClick={() => setOrganizationStep('appointment')} className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-800">Voir le rendez-vous<ChevronRight className="h-4 w-4" /></button>}</div>}
      {visibleOrganizationStep === 'appointment' && <><div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-white px-4 py-3"><div><p className="text-sm font-semibold text-slate-800">{request.current_assigned_maalem_name || 'Maalem affecté'}</p><p className="mt-1 text-xs text-slate-500">Affectation visible dans son compte</p></div><button type="button" onClick={() => setOrganizationStep('assignment')} className="text-sm font-semibold text-blue-700 underline underline-offset-2">Voir l’affectation</button></div><ServiceInterventionPanel request={request} options={options} onChanged={refreshAll} notes={data.notes} review={data.review} /></>}
    </div>
    <div id="request-panel-maalem" role="tabpanel" aria-labelledby="request-tab-maalem" hidden={activeTab !== 'maalem'}>
      {activeTab === 'maalem' && <ServiceRequestMaalemFollowup requestId={id} />}
    </div>
    <div id="request-panel-followup" role="tabpanel" aria-labelledby="request-tab-followup" hidden={activeTab !== 'followup'}>
      <div className="grid items-start gap-5 xl:grid-cols-2"><div className="min-w-0 space-y-5"><Panel title="Notes et instructions" icon={<MessageCircle className="h-5 w-5" />}><div className="space-y-3">{data.notes.map((item) => <div key={item.id} className={`rounded-lg border p-3 ${item.visibility === 'INTERNAL' ? 'border-amber-200 bg-amber-50' : 'border-blue-200 bg-blue-50'}`}><div className="flex justify-between text-xs font-semibold"><span>{item.visibility === 'INTERNAL' ? 'Note interne — privée' : 'Instruction partageable'}</span><span>{dateTime(item.created_at)}</span></div><p className="mt-2 whitespace-pre-wrap text-sm">{item.body}</p><p className="mt-2 text-xs text-slate-500">{item.actor_name}</p></div>)}</div>
          <div className="mt-4 border-t pt-4"><select className={inputClass} value={note.visibility} onChange={(e) => setNote({ ...note, visibility: e.target.value as 'INTERNAL' | 'SHARED' })}><option value="INTERNAL">Note interne (jamais partagée)</option><option value="SHARED">Instruction partageable au Maalem</option></select><textarea className={`${textareaClass} mt-3`} rows={3} placeholder="Ajouter une information…" value={note.body} onChange={(e) => setNote({ ...note, body: e.target.value })} /><button disabled={!note.body.trim() || noteState.isLoading} onClick={() => void action(async () => { await addNote({ id, ...note }).unwrap(); setNote({ ...note, body: '' }); }, 'Note enregistrée.')} className="mt-3 rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">Ajouter</button></div>
        </Panel><Panel title="Contacter le client" icon={<Phone className="h-5 w-5" />}>
          <div className="mt-4 space-y-3 border-t pt-4"><select className={inputClass} value={contact.channel} onChange={(e) => setContact({ ...contact, channel: e.target.value })}><option value="WHATSAPP">WhatsApp</option><option value="PHONE">Téléphone</option><option value="OTHER">Autre</option></select><input className={inputClass} type="datetime-local" value={contact.contacted_at} onChange={(e) => setContact({ ...contact, contacted_at: e.target.value })} /><input className={inputClass} placeholder="Résultat de l’échange *" value={contact.result} onChange={(e) => setContact({ ...contact, result: e.target.value })} /><textarea className={textareaClass} rows={2} placeholder="Observation interne" value={contact.internal_observation} onChange={(e) => setContact({ ...contact, internal_observation: e.target.value })} /><button disabled={!contact.result.trim() || contactState.isLoading} onClick={() => void action(async () => { await addContact({ id, ...contact, contacted_at: new Date(contact.contacted_at).toISOString() }).unwrap(); setContact({ ...contact, result: '', internal_observation: '' }); }, 'Échange enregistré.')} className="w-full rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">Enregistrer l’échange</button></div>
          <div className="mt-4 space-y-2 border-t pt-4">{data.contacts.map((item) => <div key={item.id} className="rounded-lg bg-slate-50 p-3 text-xs"><p className="font-semibold">{item.channel} — {item.result}</p><p className="mt-1 text-slate-500">{item.employee_name} · {dateTime(item.contacted_at)}</p>{item.internal_observation && <p className="mt-2 text-slate-700">{item.internal_observation}</p>}</div>)}</div>
        </Panel><Panel title="Historique" icon={<Clock3 className="h-5 w-5" />}><ol className="ml-1.5 space-y-4 border-l-2 border-slate-100 pl-5">{data.history.map((event) => <li key={event.id} className="relative"><div className="absolute -left-[27px] top-1 h-3 w-3 rounded-full border-2 border-white bg-blue-500 ring-2 ring-blue-100" aria-hidden="true" /><p className="text-sm font-semibold text-slate-800">{historyLabel(event.event_type)}</p><p className="text-xs text-slate-500">{event.actor_name || 'Système'} · {dateTime(event.created_at)}</p>{event.old_status && event.new_status && event.old_status !== event.new_status && <p className="mt-1.5 flex flex-wrap items-center gap-1.5"><AnyStatusPill status={event.old_status} /><ChevronRight className="h-3 w-3 text-slate-400" /><AnyStatusPill status={event.new_status} /></p>}</li>)}{data.history.length === 0 && <li className="text-sm text-slate-500">Aucun événement.</li>}</ol></Panel></div><div className="min-w-0 space-y-5"><Panel title="Historique des affectations" icon={<HardHat className="h-5 w-5" />}>          <div className="mt-5 border-t pt-4"><h3 className="mb-3 text-sm font-bold text-slate-800">Historique des affectations</h3><div className="space-y-3">{data.assignments.map((assignment) => <div key={assignment.id} className={`rounded-lg border p-3 text-xs ${assignment.is_current ? 'border-cyan-200 bg-cyan-50' : 'border-slate-200'}`}><div className="flex justify-between gap-2"><span className="font-bold text-slate-800">{assignment.maalem_name}</span><span className={assignment.is_current ? 'font-semibold text-cyan-700' : 'text-slate-500'}>{assignment.is_current ? 'Courante' : 'Clôturée'}</span></div><p className="mt-1 text-slate-600">Affecté par {assignment.assigned_by_name} · {dateTime(assignment.assigned_at)}</p><p className="mt-1"><strong>Motif :</strong> {assignment.assignment_reason}</p>{assignment.compatibility_override && <p className="mt-1 text-amber-800"><strong>Dérogation :</strong> {assignment.compatibility_override_reason}</p>}{assignment.unassigned_at && <div className="mt-2 border-t pt-2 text-slate-600"><p>Clôturée par {assignment.unassigned_by_name} · {dateTime(assignment.unassigned_at)}</p><p><strong>Motif :</strong> {assignment.unassignment_reason}</p></div>}</div>)}{data.assignments.length === 0 && <p className="text-sm text-slate-500">Aucune affectation enregistrée.</p>}</div></div>
        </Panel><Panel title="Notifications opérationnelles" icon={<Bell className="h-5 w-5" />}>
          <div className="space-y-3">{data.notifications.map((item) => <div key={item.id} className="rounded-lg border border-slate-200 p-3 text-xs">
            <div className="flex items-start justify-between gap-2"><div><p className="font-bold text-slate-800">{item.title}</p><p className="mt-0.5 text-slate-500">{item.recipient_name || item.recipient_type} · {item.channel} · {item.locale.toUpperCase()}</p></div><span className={`rounded-full px-2 py-0.5 font-semibold ${item.status === 'failed' ? 'bg-red-100 text-red-700' : item.status === 'sent' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>{item.status}</span></div>
            <p className="mt-2 whitespace-pre-wrap text-slate-600">{item.body}</p><p className="mt-2 text-slate-500">{dateTime(item.created_at)} · {item.attempts} tentative(s)</p>
            {item.last_error && <p className="mt-1 break-words text-red-700">{item.last_error}</p>}
            {item.channel === 'WHATSAPP' && item.status === 'failed' && <button disabled={retryNotificationState.isLoading} onClick={() => void action(() => retryNotification({ requestId: id, notificationId: item.id }).unwrap(), 'Notification relancée.')} className="mt-2 inline-flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 font-semibold text-red-700 disabled:opacity-50"><RotateCcw className="h-3.5 w-3.5" /> Relancer</button>}
          </div>)}{data.notifications.length === 0 && <p className="text-sm text-slate-500">Aucune notification opérationnelle.</p>}</div>
        </Panel><Panel title="Invitation à donner un avis" icon={<Star className="h-5 w-5" />}>
          {!data.review_invitation ? (
            <div className="rounded-lg border border-dashed border-slate-200 p-3 text-sm text-slate-500">Non programmée</div>
          ) : (
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500">État</span>
                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${data.review_invitation.status === 'review_received' ? 'bg-emerald-100 text-emerald-700' : data.review_invitation.status === 'failed' ? 'bg-red-100 text-red-700' : data.review_invitation.status === 'expired' || data.review_invitation.status === 'suspended' ? 'bg-slate-100 text-slate-700' : 'bg-amber-100 text-amber-800'}`}>
                  {reviewInvitationLabels[data.review_invitation.status]}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-xs">
                <Fact label="Prévue" value={dateTime(data.review_invitation.scheduled_at)} />
                <Fact label="Expire" value={dateTime(data.review_invitation.expires_at)} />
                <Fact label="Dernier envoi" value={dateTime(data.review_invitation.last_sent_at)} />
                <Fact label="Ouverture" value={dateTime(data.review_invitation.opened_at)} />
                <Fact label="Relances" value={`${data.review_invitation.reminder_count} / ${data.review_invitation.max_reminders}`} />
                <Fact label="Avis soumis" value={dateTime(data.review_invitation.submitted_at)} />
              </dl>
              {data.review_invitation.last_error && <p className="break-words rounded-md bg-red-50 p-2 text-xs text-red-700">{data.review_invitation.last_error}</p>}
              <p className="text-xs text-slate-500">Consultation uniquement : aucun avis ne peut être publié depuis le Back-office.</p>
            </div>
          )}
        </Panel><Panel title="Workflow" icon={<CheckCircle2 className="h-5 w-5" />}><div className="space-y-2">{nextStatuses[request.status].filter((status) => status !== 'confirmed').map((status) => <button key={status} disabled={transitionState.isLoading} onClick={() => { const reason = status === 'cancelled' ? window.prompt("Motif interne obligatoire de l’annulation") : undefined; if (status === 'cancelled' && !reason?.trim()) return; const publicReason = status === 'cancelled' ? window.prompt('Motif partageable avec le client (facultatif)') || undefined : undefined; void action(() => transition({ id, status, reason: reason || undefined, public_reason: publicReason }).unwrap(), `Demande passée au statut « ${statusLabels[status]} ».`); }} className={`flex w-full items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${status === 'cancelled' ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-700 hover:bg-blue-800'}`}>{status === 'cancelled' ? <XCircle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}{statusLabels[status]}</button>)}{nextStatuses[request.status].length === 0 && <p className="text-sm text-gray-500">{['completed', 'closed', 'cancelled'].includes(request.status) ? 'Aucune action administrative supplémentaire.' : 'La confirmation et l’organisation se font dans l’onglet Organiser.'}</p>}</div>{request.cancellation_reason && <div className="mt-3 rounded-md bg-red-50 p-3 text-sm text-red-800"><strong>Motif interne :</strong> {request.cancellation_reason}{request.cancellation_public_reason && <p className="mt-1"><strong>Motif partagé :</strong> {request.cancellation_public_reason}</p>}</div>}</Panel></div></div>
    </div>
  </div>;
}

function Panel({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) { return <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><h2 className="mb-4 flex items-center gap-2.5 border-b border-slate-100 pb-3 text-[15px] font-bold text-slate-900"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700 [&>svg]:h-4 [&>svg]:w-4">{icon}</span>{title}</h2>{children}</section>; }
function Fact({ label, value }: { label: string; value?: React.ReactNode | null }) { return <div><dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt><dd className="mt-1 whitespace-pre-wrap text-sm font-medium text-slate-800">{value || '—'}</dd></div>; }

const HISTORY_LABELS: Record<string, string> = {
  CREATED: 'Demande créée', status_changed: 'Statut modifié', qualification_updated: 'Informations mises à jour',
  internal_note_added: 'Note interne ajoutée', shared_instruction_added: 'Instruction pour le Maalem ajoutée',
  customer_contact_recorded: 'Échange avec le client enregistré', attachments_added: 'Pièces jointes ajoutées',
  MaalemAssigned: 'Maalem affecté', MaalemReassigned: 'Maalem réaffecté', MaalemUnassigned: 'Maalem désaffecté',
  MaalemReassignedAfterStart: 'Maalem réaffecté après le début', InterventionScheduled: 'Rendez-vous planifié',
  ScheduleUpdated: 'Rendez-vous modifié', MaalemEnRoute: 'Maalem en route', MaalemArrived: 'Maalem arrivé',
  InterventionClosed: 'Intervention clôturée', CLIENT_VALIDATED: 'Travaux validés par le client', CLIENT_COMPLAINT: 'Réclamation du client',
  client_payment_method_chosen: 'Mode de paiement choisi par le client',
};
/** A readable French label for a history event; unknown codes are spelled out ("SomeEvent" / "some_event" → "Some event"). */
function historyLabel(type: string) {
  if (HISTORY_LABELS[type]) return HISTORY_LABELS[type];
  const words = type.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ').toLowerCase().trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
function AnyStatusPill({ status }: { status: string }) {
  return status in statusLabels ? <StatusPill status={status as ServiceRequestStatus} /> : <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">{status}</span>;
}

/** The request's journey; the index reached tells how far it went (0 = received). */
const LIFECYCLE = ['Reçue', 'Confirmée', 'Maalem affecté', 'Rendez-vous', 'Intervention', 'Terminée', 'Clôturée'] as const;
function reachedStep(request: BackofficeServiceRequest, confirmed: boolean) {
  if (request.status === 'closed') return 6;
  if (request.status === 'completed') return 5;
  if (['en_route', 'arrived', 'work_in_progress'].includes(request.status)) return 4;
  if (request.planned_date) return 3;
  if (request.current_assignment_id) return 2;
  return confirmed ? 1 : 0;
}

/** Top of the request file: who, what, which Maalem, when, how much — and what to do next. */
function RequestHero({ request, billing, earning, confirmed, terminal, whatsappUrl, nextAction, onNextAction }: {
  request: BackofficeServiceRequest; billing: ServiceBilling | null; earning: MaalemEarning | null; confirmed: boolean; terminal: boolean;
  whatsappUrl: string; nextAction: string | null; onNextAction: () => void;
}) {
  const client = request.requester_name || request.contact_account_name;
  const phone = request.requester_phone || request.contact_account_phone;
  const email = request.requester_email || request.contact_account_email;
  const service = request.qualified_service_name || request.initial_service_name || request.qualified_category_name;
  const category = request.qualified_category_name && request.qualified_category_name !== service ? request.qualified_category_name : null;
  const wishedOther = request.requested_maalem_name && request.requested_maalem_name !== request.current_assigned_maalem_name;
  const operational = request.operational_status;
  const cancelled = request.status === 'cancelled';
  const reached = reachedStep(request, confirmed);
  // On a narrow screen the step bar scrolls: bring the current step into view.
  const stepsRef = React.useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = stepsRef.current;
    const step = list?.children[Math.min(reached + 1, LIFECYCLE.length - 1)] as HTMLElement | undefined;
    if (list && step && list.scrollWidth > list.clientWidth) list.scrollLeft = step.offsetLeft - (list.clientWidth - step.offsetWidth) / 2;
  }, [reached]);
  const paymentState = !billing ? null : billing.status === 'paid'
    ? { label: `Payé${billing.method ? ` · ${PAYMENT_METHOD_LABELS[billing.method]}` : ''}`, cls: 'text-emerald-700' }
    : billing.status === 'declared'
      ? { label: `Annoncé${billing.method ? ` · ${PAYMENT_METHOD_LABELS[billing.method]}` : ''}`, cls: 'text-blue-700' }
      : { label: 'À payer', cls: 'text-amber-700' };
  const tiles: Array<{ label: string; icon: React.ComponentType<{ className?: string }>; value: React.ReactNode; sub: React.ReactNode; warn?: boolean }> = [
    { label: 'Client', icon: UserRound, value: client || 'Non renseigné', sub: phone || email || 'Sans téléphone' },
    { label: 'Besoin', icon: Wrench, value: service || 'À préciser', sub: [request.city || 'Ville à renseigner', category].filter(Boolean).join(' · ') },
    { label: 'Maalem', icon: HardHat, value: request.current_assigned_maalem_name || 'Non affecté', warn: confirmed && !terminal && !request.current_assigned_maalem_name,
      sub: earning ? `Reçoit ${money(earning.amount)}` : wishedOther ? `Souhaité : ${request.requested_maalem_name}` : request.current_assigned_maalem_name ? 'Montant à saisir' : '—' },
    { label: 'Rendez-vous', icon: CalendarDays, value: request.planned_date ? shortDate(request.planned_date) : 'À planifier',
      sub: request.planned_date ? request.planned_time_slot || 'Créneau à préciser' : request.desired_date ? `Souhaité le ${shortDate(request.desired_date)}${request.desired_time_slot ? ` · ${request.desired_time_slot}` : ''}` : 'Pas de date souhaitée' },
    { label: 'Paiement client', icon: Wallet, value: billing ? money(billing.amount) : 'Montant à saisir', warn: !billing && !terminal,
      sub: paymentState ? <span className={`font-semibold ${paymentState.cls}`}>{paymentState.label}</span> : 'Requis pour confirmer' },
  ];

  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 bg-gradient-to-r from-slate-50 to-white px-4 py-4 sm:px-5">
      <div className="flex min-w-0 items-start gap-3">
        <Link to="/service-requests" aria-label="Retour aux demandes" className="mt-0.5 rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"><ArrowLeft className="h-5 w-5" /></Link>
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-blue-700">Dossier de demande · {sourceLabels[request.request_source]}</p>
          <h1 className="mt-1 font-mono text-2xl font-bold tracking-tight text-slate-950">{request.request_number}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <StatusPill status={request.status} />
            {operational && operational !== request.status && <StatusPill status={operational} />}
            <PriorityBadge priority={request.priority} />
            {request.is_overdue && <OverduePill />}
            {request.has_maalem_problem && request.status !== 'closed' && <span className="whitespace-nowrap rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white">Problème Maalem</span>}
            {request.client_verdict === 'complaint' && <span className="whitespace-nowrap rounded-full bg-red-100 px-2.5 py-1 text-[11px] font-bold text-red-800">Réclamation client</span>}
            {request.client_verdict === 'validated' && <span className="whitespace-nowrap rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800">Validé par le client</span>}
          </div>
          <p className="mt-2 text-xs text-slate-500">Créée le {dateTime(request.created_at)} · {request.handled_by_name ? `suivie par ${request.handled_by_name}` : 'non attribuée'}</p>
        </div>
      </div>
      {phone && <div className="flex gap-2">
        {whatsappUrl && <a href={whatsappUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-400"><MessageCircle className="h-4 w-4" />WhatsApp</a>}
        <a href={`tel:${phone}`} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"><Phone className="h-4 w-4" />Appeler</a>
      </div>}
    </div>

    <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
      {cancelled
        ? <p className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2.5 text-sm text-red-800"><XCircle className="mt-0.5 h-4 w-4 shrink-0" /><span><strong>Demande annulée.</strong>{request.cancellation_reason ? ` ${request.cancellation_reason}` : ''}</span></p>
        : <ol ref={stepsRef} aria-label="Avancement de la demande" className="relative flex overflow-x-auto pb-1">
          {LIFECYCLE.map((label, index) => {
            const done = index <= reached;
            const current = !terminal && index === reached + 1;
            return <li key={label} aria-current={current ? 'step' : undefined} className="flex min-w-[84px] flex-1 flex-col items-center text-center">
              <div className="flex w-full items-center">
                <span className={`h-0.5 flex-1 ${index === 0 ? 'invisible' : done ? 'bg-emerald-400' : 'bg-slate-200'}`} />
                <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-bold ${done ? 'border-emerald-500 bg-emerald-500 text-white' : current ? 'border-blue-600 bg-white text-blue-700 ring-4 ring-blue-100' : 'border-slate-200 bg-white text-slate-400'}`}>{done ? <Check className="h-3.5 w-3.5" /> : index + 1}</div>
                <span className={`h-0.5 flex-1 ${index === LIFECYCLE.length - 1 ? 'invisible' : index < reached ? 'bg-emerald-400' : 'bg-slate-200'}`} />
              </div>
              <span className={`mt-1.5 text-[11px] font-semibold ${done ? 'text-emerald-700' : current ? 'text-blue-700' : 'text-slate-400'}`}>{label}</span>
            </li>;
          })}
        </ol>}
    </div>

    <dl className="grid grid-cols-2 gap-px bg-slate-100 xl:grid-cols-5">
      {tiles.map(({ label, icon: Icon, value, sub, warn }, index) => <div key={label} className={`flex min-w-0 gap-3 bg-white p-3 sm:p-4 ${index === 0 ? 'col-span-2 xl:col-span-1' : ''}`}>
        <span className={`hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg sm:flex ${warn ? 'bg-amber-50 text-amber-700' : 'bg-blue-50 text-blue-700'}`}><Icon className="h-4 w-4" /></span>
        <div className="min-w-0">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
          <dd className={`mt-0.5 truncate text-sm font-bold ${warn ? 'text-amber-700' : 'text-slate-900'}`} title={typeof value === 'string' ? value : undefined}>{value}</dd>
          <dd className="mt-0.5 truncate text-xs text-slate-500">{sub}</dd>
        </div>
      </div>)}
    </dl>

    {nextAction && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-blue-100 bg-blue-50/60 px-4 py-3 sm:px-5">
      <p className="flex items-center gap-2 text-sm text-blue-900"><CircleDot className="h-4 w-4 shrink-0 text-blue-700" /><span><span className="font-semibold">Prochaine action :</span> {nextAction}</span></p>
      <button type="button" onClick={onNextAction} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-500">Y aller<ChevronRight className="h-4 w-4" /></button>
    </div>}
  </section>;
}
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">{label}</span>{children}</label>; }
