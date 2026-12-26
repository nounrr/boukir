import { enforceCostFloor } from '../../../shared/pricePolicy.js';
import { useAuth } from '../hooks/redux';
import { useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, CheckCheck, ChevronLeft, ChevronRight, Clock3, ImageOff, Loader2, RefreshCw, Search, TrendingUp } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { useCanViewInternalPrices } from '../hooks/useCanViewInternalPrices';
import { useApplyPurchasePriceReviewsMutation, useDismissPurchasePriceReviewsMutation, useGetPurchasePriceReviewAccessQuery, useGetPurchasePriceReviewsQuery, type PurchasePriceReview, type PurchaseReviewDecision, type PurchaseReviewCatalog } from '../store/api/purchasePriceReviewsApi';
import { parsePurchaseReviewPrice, purchaseReviewDecision, purchaseReviewDraft, purchaseReviewPricesBelowCost, purchaseReviewPv3, type PurchaseReviewDraft } from '../utils/purchasePriceReview';
import { showSuccess } from '../utils/notifications';
import { toBackendUrl } from '../utils/url';

const money = (value: number) => Number(value).toLocaleString('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const blocked = (row: PurchasePriceReview) => Number(row.apply_blocked) === 1;
const date = (value?: string | null) => {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleDateString('fr-MA');
};
const statuses = {
  pending: { label: 'À examiner', color: 'bg-amber-100 text-amber-900' },
  applied: { label: 'Appliqué', color: 'bg-emerald-100 text-emerald-900' },
  dismissed: { label: 'Ignoré', color: 'bg-slate-100 text-slate-700' },
  cancelled: { label: 'Annulé', color: 'bg-red-50 text-red-800' },
  superseded: { label: 'Remplacé', color: 'bg-slate-100 text-slate-700' },
};
const priceColumns = [
  { key: 'sale_price', old: 'previous_sale_price', label: 'Prix vente 1' },
  { key: 'sale_price_2', old: 'previous_sale_price_2', label: 'Prix vente 2' },
  { key: 'cost_price', old: 'previous_cost_price', label: 'Coût de revient' },
  { key: 'wholesale_price', old: 'previous_wholesale_price', label: 'Prix gros' },
] as const;
const button = 'inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';
type DraftEntry = { revision: number; values: PurchaseReviewDraft };
type Confirmation = { action: 'apply'; items: PurchaseReviewDecision[] } | { action: 'dismiss'; items: { id: number; revision: number }[] };

export default function PurchasePriceReviewsPage() {
  const isPDG = useAuth().user?.role === 'PDG';
  const visiblePriceColumns = priceColumns.filter(column => isPDG || column.key !== 'wholesale_price');
  const internalPrices = useCanViewInternalPrices();
  const access = useGetPurchasePriceReviewAccessQuery();
  const [tab, setTab] = useState<'pending' | 'history'>('pending');
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [drafts, setDrafts] = useState<Record<number, DraftEntry>>({});
  const [selected, setSelected] = useState<Record<number, number>>({});
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const submitting = useRef(false);
  const list = useGetPurchasePriceReviewsQuery({ status: tab, page, limit: 25, search }, {
    skip: !internalPrices || access.data?.allowed !== true,
    refetchOnFocus: true,
  });
  const [apply, applyState] = useApplyPurchasePriceReviewsMutation();
  const [dismiss, dismissState] = useDismissPurchasePriceReviewsMutation();
  const busy = applyState.isLoading || dismissState.isLoading;
  const canDecide = access.data?.can_validate === true && tab === 'pending';
  const rows = list.currentData?.data ?? [];
  const total = list.currentData?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / 25));
  const selectedRows = useMemo(() => rows.filter(row => selected[row.id] !== undefined), [rows, selected]);
  const eligibleRows = rows.filter(row => !blocked(row));
  const allSelected = eligibleRows.length > 0 && eligibleRows.every(row => selected[row.id] !== undefined);
  const draftFor = (row: PurchasePriceReview) => drafts[row.id]?.values ?? purchaseReviewDraft(row);
  const stale = (row: PurchasePriceReview) => (drafts[row.id] && drafts[row.id].revision !== row.revision)
    || (selected[row.id] !== undefined && selected[row.id] !== row.revision);
  const resetSelection = () => { setSelected({}); setError(''); setConflict(false); };
  const changeView = (value: 'pending' | 'history') => { setTab(value); setPage(1); resetSelection(); };
  const refresh = () => {
    if (Object.keys(drafts).length) {
      setConfirmation(null);
      setError('Les saisies manuelles ont été conservées. Pour reprendre les propositions du serveur, utilisez « Réinitialiser les saisies ».');
    } else setError('');
    setSelected({}); setConflict(false); void list.refetch();
  };
  const prepare = (action: 'apply' | 'dismiss') => {
    setError('');
    if (!selectedRows.length || !canDecide || busy) return;
    if (selectedRows.some(stale)) { setConflict(true); setError('Une proposition a changé. Réinitialisez les saisies puis sélectionnez-la de nouveau.'); return; }
    try {
      if (action === 'apply') {
        if (selectedRows.some(blocked)) throw new Error('Une proposition ne correspond plus au dernier prix d’achat. Vous pouvez l’ignorer ; sélectionnez les propositions applicables pour valider les prix.');
        const keys = selectedRows.map(row => `${row.product_id}:${row.variant_id ?? 'base'}`);
        if (new Set(keys).size !== keys.length) throw new Error('Plusieurs bons concernent le même produit ou la même variante. Sélectionnez seulement la proposition du bon le plus récent.');
        const low = selectedRows.find(row => Object.entries(purchaseReviewPricesBelowCost(row, draftFor(row))).some(([key, isLow]) => isLow && (isPDG || key !== 'wholesale_price')));
        if (low) throw new Error(`${low.designation} : un PV ou le prix gros est inférieur au coût de revient. Corrigez les montants en rouge.`);
        setConfirmation({ action, items: selectedRows.map(row => purchaseReviewDecision(row, draftFor(row), { allowWholesaleEdit: isPDG })) });
      } else setConfirmation({ action, items: selectedRows.map(({ id, revision }) => ({ id, revision })) });
    } catch (err) { setError(err instanceof Error ? err.message : 'Vérifiez les prix saisis.'); }
  };
  const confirm = async () => {
    if (!confirmation || busy || submitting.current) return;
    submitting.current = true;
    try {
      const result = confirmation.action === 'apply' ? await apply({ items: confirmation.items }).unwrap() : await dismiss({ items: confirmation.items }).unwrap();
      const changed = confirmation.items.map(item => item.id);
      setDrafts(current => Object.fromEntries(Object.entries(current).filter(([id]) => !changed.includes(Number(id)))));
      setSelected({}); setError(''); setConflict(false); setConfirmation(null);
      void showSuccess(`${result.count} proposition${result.count > 1 ? 's' : ''} ${confirmation.action === 'apply' ? 'appliquée' : 'ignorée'}${result.count > 1 ? 's' : ''}.`);
    } catch (err: unknown) {
      const failure = err as { status?: number; data?: { message?: string; code?: string; review_id?: number; current_catalog_prices?: PurchaseReviewCatalog } };
      const currentCatalog = failure.data?.current_catalog_prices;
      if (failure.status === 409 && failure.data?.code === 'CATALOG_PRICE_CONFLICT' && currentCatalog && confirmation.action === 'apply') {
        setConfirmation({ action: 'apply', items: confirmation.items.map(item => item.id === failure.data?.review_id ? { ...item, catalog_prices: currentCatalog } : item) });
        return;
      }
      setConfirmation(null); setConflict(failure.status === 409);
      setError((failure.data?.message || 'La décision n’a pas pu être enregistrée. Réessayez.') + (failure.data?.review_id ? ` (Proposition #${failure.data.review_id})` : ''));
    } finally { submitting.current = false; }
  };

  if (access.isLoading) return <div className="flex items-center gap-3 p-8 text-slate-600" role="status"><Loader2 className="h-5 w-5 animate-spin" />Vérification des accès…</div>;
  if (access.isError) return <div className="space-y-3 p-6" role="alert"><p className="text-red-800">Impossible de vérifier votre accès.</p><button className={`${button} border-slate-300 bg-white`} onClick={() => void access.refetch()}>Réessayer</button></div>;
  if (!internalPrices || !access.data?.allowed) return <div className="rounded-xl border border-slate-200 bg-white p-8"><h1 className="text-xl font-bold text-slate-900">Hausses des prix d’achat</h1><p className="mt-3 text-slate-600">Votre compte ne dispose pas de l’accès à cette page et aux prix internes.</p></div>;

  return <main className="space-y-5 pb-28">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500"><TrendingUp className="h-4 w-4" />Contrôle des prix</div><h1 className="text-2xl font-bold tracking-tight text-slate-950">Hausses des prix d’achat</h1><p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">Retrouvez ici les hausses d’achat des bons validés, y compris la reprise des bons de ce mois. À la validation du bon, les prix de vente et le prix gros augmentent du même pourcentage que l’achat : vérifiez ici les prix modifiés et corrigez-les si besoin.</p></div>
      <button className={`${button} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`} disabled={busy || list.isFetching} onClick={refresh}><RefreshCw className={`h-4 w-4 ${list.isFetching ? 'animate-spin' : ''}`} />Actualiser</button>
    </header>
    <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950"><AlertCircle className="mt-0.5 h-5 w-5 shrink-0" /><p>Tous les montants sont en DH par unité de base.{enforceCostFloor && ' Aucun PV ni prix gros ne peut être inférieur au coût de revient.'} Votre validation met à jour la fiche produit ou variante et le lot de ce bon. Les anciens lots sont conservés. Le PV3 reste calculé à −3 % du PV2.</p></div>
    {!access.data.can_validate && <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">Consultation seule : un responsable autorisé doit valider et appliquer les nouveaux prix.</div>}
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm" aria-label="Propositions de prix">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-4 pt-4">
        <div className="flex gap-5" role="tablist" aria-label="État des propositions">
          {([['pending', 'À examiner', Clock3], ['history', 'Historique', CheckCheck]] as const).map(([key, label, Icon]) => <button key={key} role="tab" aria-selected={tab === key} disabled={busy} onClick={() => changeView(key)} className={`flex items-center gap-2 border-b-2 px-1 pb-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${tab === key ? 'border-emerald-700 text-emerald-800' : 'border-transparent text-slate-500 hover:text-slate-900'}`}><Icon className="h-4 w-4" />{label}</button>)}
        </div>
        <form className="mb-4 flex max-w-full gap-2" onSubmit={event => { event.preventDefault(); setSearch(searchInput.trim()); setPage(1); resetSelection(); }}><label className="relative min-w-0"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><input aria-label="Rechercher un produit, une référence ou un bon" value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder="Produit, référence, bon…" className="w-full rounded-lg border-slate-300 py-2 pl-9 text-sm focus:border-emerald-600 focus:ring-emerald-600 sm:w-64" /></label><button type="submit" disabled={busy} className={`${button} border-slate-300 bg-slate-50 text-slate-700`}>Chercher</button></form>
      </div>
      {error && <div role="alert" className="m-4 space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900"><p>{error}</p>{conflict && <button className="font-semibold underline" disabled={busy} onClick={refresh}>Recharger les propositions</button>}</div>}
      {Object.keys(drafts).length > 0 && tab === 'pending' && <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-600"><span>Vos saisies sont locales jusqu’à « Valider et appliquer ».</span><button disabled={busy} onClick={() => { setDrafts({}); resetSelection(); }} className="font-semibold text-slate-800 underline">Réinitialiser les saisies</button></div>}
      {list.isError ? <div className="p-10 text-center" role="alert"><AlertCircle className="mx-auto h-7 w-7 text-red-600" /><p className="mt-3 text-sm text-red-800">Impossible de charger les propositions.</p><button className={`${button} mt-4 border-slate-300 bg-white`} onClick={() => void list.refetch()}>Réessayer</button></div>
        : list.isFetching && !list.currentData ? <div className="flex items-center justify-center gap-3 p-16 text-slate-600" role="status"><Loader2 className="h-5 w-5 animate-spin" />Chargement des propositions…</div>
        : rows.length === 0 ? <div className="px-6 py-16 text-center"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-700"><CheckCheck className="h-6 w-6" /></div><h2 className="mt-4 text-base font-semibold text-slate-900">{search ? 'Aucun résultat' : tab === 'pending' ? 'Aucune hausse à examiner' : 'Aucune décision enregistrée'}</h2><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500">{search ? 'Essayez un autre produit, une référence ou un numéro de bon.' : tab === 'pending' ? 'Les produits dont le prix d’achat augmente apparaîtront ici après la validation des prochains bons de commande.' : 'Les propositions appliquées, ignorées ou annulées apparaîtront ici.'}</p></div>
        : <div className="overflow-x-auto" aria-busy={list.isFetching}><table className="no-mobile-scroll w-full min-w-[1180px] table-fixed border-collapse text-left text-sm" style={{ display: 'table', overflow: 'visible', tableLayout: 'fixed' }}>
          <caption className="sr-only">Comparaison des anciens prix et des nouveaux prix proposés, en DH par unité de base</caption>
          <thead className="bg-slate-50 text-xs font-semibold text-slate-600"><tr>{canDecide && <th className="sticky left-0 z-20 w-8 min-w-8 max-w-8 bg-slate-50 px-2 py-3"><input type="checkbox" aria-label="Sélectionner toutes les propositions de cette page" checked={allSelected} disabled={busy || !eligibleRows.length} onChange={event => setSelected(event.target.checked ? Object.fromEntries(eligibleRows.map(row => [row.id, row.revision])) : {})} className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600" /></th>}<th className={`sticky z-20 w-36 min-w-36 max-w-36 bg-slate-50 px-3 py-3 shadow-[2px_0_3px_-2px_rgba(15,23,42,0.3)] sm:w-[200px] sm:min-w-[200px] sm:max-w-[200px] lg:w-[230px] lg:min-w-[230px] lg:max-w-[230px] ${canDecide ? 'left-8' : 'left-0'}`}>Produit / bon</th><th className="min-w-[140px] px-3 py-3">Prix d’achat</th>{visiblePriceColumns.map(column => <th key={column.key} className="min-w-[145px] px-3 py-3">{column.label}</th>)}<th className="min-w-[115px] px-3 py-3">PV3 calculé</th>{tab === 'history' && <th className="min-w-[160px] px-4 py-3">Décision</th>}</tr></thead>
          <tbody className="divide-y divide-slate-100">{rows.map(row => {
            const draft = canDecide ? draftFor(row) : purchaseReviewDraft(row); const pv3 = purchaseReviewPv3(row, draft, canDecide); const belowCost = purchaseReviewPricesBelowCost(row, draft); const isStale = canDecide && stale(row); const status = statuses[row.status];
            return <tr key={row.id} className={selected[row.id] !== undefined ? 'bg-emerald-50/60' : 'hover:bg-slate-50/60'}>
              {canDecide && <td className={`sticky left-0 z-10 w-8 min-w-8 max-w-8 px-2 py-4 align-top ${selected[row.id] !== undefined ? 'bg-emerald-50' : 'bg-white'}`}><input type="checkbox" aria-label={`Sélectionner ${row.designation} ${row.numero}`} checked={selected[row.id] !== undefined} disabled={busy || isStale} onChange={event => setSelected(current => { const next = { ...current }; if (event.target.checked) next[row.id] = row.revision; else delete next[row.id]; return next; })} className="mt-1 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600" /></td>}
              <td style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }} className={`sticky z-10 w-36 min-w-36 max-w-36 px-3 py-4 align-top shadow-[2px_0_3px_-2px_rgba(15,23,42,0.3)] sm:w-[200px] sm:min-w-[200px] sm:max-w-[200px] lg:w-[230px] lg:min-w-[230px] lg:max-w-[230px] ${canDecide ? 'left-8' : 'left-0'} ${selected[row.id] !== undefined ? 'bg-emerald-50' : 'bg-white'}`}><div className="flex gap-3"><div className="hidden h-10 w-10 sm:flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-white">{row.image_url ? <img src={toBackendUrl(row.image_url)} alt="" className="h-full w-full object-contain" loading="lazy" /> : <ImageOff className="h-4 w-4 text-slate-400" />}</div><div className="min-w-0"><div className="font-semibold leading-5 text-slate-900">{row.designation}</div>{row.variant_label && <div className="mt-0.5 text-xs text-slate-600">{row.variant_label}</div>}<div className="mt-1 text-xs text-slate-500">Réf. {row.reference || row.product_id} · {row.base_unit || 'u'}</div><div className="mt-2 text-xs font-semibold text-slate-700">{row.numero || `CMD${row.bon_commande_id}`} <span className="font-normal text-slate-500">· {date(row.date_creation)}</span></div><div className="mt-0.5 text-xs text-slate-500">{row.fournisseur_nom || 'Fournisseur non renseigné'}</div>{tab === 'pending' && <span className={`mt-2 inline-flex rounded-md px-1.5 py-0.5 text-xs font-semibold ${row.auto_applied ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-100 text-slate-700'}`}>{row.auto_applied ? 'Prix déjà augmentés, à vérifier' : 'Proposition non appliquée'}</span>}{row.latest_purchase_bon_id && Number(row.latest_purchase_bon_id) !== Number(row.bon_commande_id) && <div className="mt-2 text-xs text-slate-600">Dernier achat : CMD{row.latest_purchase_bon_id} · {money(Number(row.latest_purchase_price))} DH</div>}{blocked(row) && tab === 'pending' && (row.newer_purchase ? <div className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-xs leading-5 text-amber-900">Achat plus récent : {row.newer_purchase.numero} à {money(row.newer_purchase.purchase_price)} DH. Traitez plutôt la proposition la plus récente, ou ignorez celle-ci.</div> : <div className="mt-2 text-xs font-semibold text-amber-800">Proposition périmée : prix d’achat du bon modifié ou bon non validé. Vous pouvez l’ignorer.</div>)}{isStale && <div className="mt-2 text-xs font-semibold text-red-700">Proposition modifiée : réinitialisez les saisies.</div>}</div></div></td>
              <td className="px-3 py-4 align-top tabular-nums"><div className="text-xs text-slate-500">{money(row.previous_purchase_price)}</div><div className="mt-1 flex items-center gap-1.5 font-semibold text-slate-900"><ArrowRight className="h-3.5 w-3.5 text-amber-600" />{money(row.purchase_price)}</div><span className="mt-2 inline-flex rounded-md bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900">+{Number(row.percentage).toLocaleString('fr-MA', { maximumFractionDigits: 2 })} %</span></td>
              {visiblePriceColumns.map(column => <td key={column.key} className="px-3 py-4 align-top"><div className="mb-1.5 text-xs tabular-nums text-slate-500">Avant : {money(row[column.old])}</div>{canDecide ? <input aria-label={`${column.label}, ${row.designation}, ${row.numero}`} value={draft[column.key]} onChange={event => setDrafts(current => ({ ...current, [row.id]: { revision: current[row.id]?.revision ?? row.revision, values: { ...draftFor(row), [column.key]: event.target.value } } }))} inputMode="decimal" disabled={busy || isStale || blocked(row)} aria-invalid={parsePurchaseReviewPrice(draft[column.key]) === null || (column.key !== 'cost_price' && belowCost[column.key])} className="w-full min-w-0 rounded-md border-slate-300 px-2 py-2 text-right text-sm font-semibold tabular-nums text-slate-900 focus:border-emerald-600 focus:ring-emerald-600 disabled:bg-slate-100 aria-[invalid=true]:border-red-500" /> : <div className="py-2 font-semibold tabular-nums text-slate-900">{money(row[column.key])}</div>}{column.key !== 'cost_price' && belowCost[column.key] && <div className="mt-1 text-xs font-semibold text-red-700">Inférieur au coût</div>}</td>)}
              <td className="px-3 py-4 align-top"><div className="mb-1.5 text-xs text-slate-500">PV2 − 3 %</div><div className="py-2 font-semibold tabular-nums text-slate-700">{pv3 === null ? '—' : money(pv3)}</div><div className={`text-[11px] ${belowCost.pv3 ? 'font-semibold text-red-700' : 'text-slate-500'}`}>{belowCost.pv3 ? 'Inférieur au coût' : 'Lecture seule'}</div></td>
              {tab === 'history' && <td className="px-4 py-4 align-top"><span className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold ${status.color}`}>{status.label}</span><div className="mt-2 text-xs text-slate-600">{row.decided_by_name || '—'}</div><div className="mt-1 text-xs text-slate-500">{date(row.decided_at)}</div></td>}
            </tr>;
          })}</tbody>
        </table></div>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm text-slate-600"><span>{total} proposition{total > 1 ? 's' : ''}{tab === 'pending' ? ' à examiner' : ' dans l’historique'} · page {page} / {pages}</span><div className="flex gap-2"><button aria-label="Page précédente" className={`${button} border-slate-300 bg-white`} disabled={page <= 1 || busy || list.isFetching} onClick={() => { setPage(value => value - 1); resetSelection(); }}><ChevronLeft className="h-4 w-4" /></button><button aria-label="Page suivante" className={`${button} border-slate-300 bg-white`} disabled={page >= pages || busy || list.isFetching} onClick={() => { setPage(value => value + 1); resetSelection(); }}><ChevronRight className="h-4 w-4" /></button></div></div>
    </section>
    {canDecide && <div className="sticky bottom-16 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-300 bg-white p-4 shadow-lg sm:bottom-4"><div><div className="text-sm font-bold text-slate-900">{selectedRows.length} proposition{selectedRows.length > 1 ? 's' : ''} sélectionnée{selectedRows.length > 1 ? 's' : ''}</div><div className="mt-1 text-xs text-slate-500">Vérifiez les montants, puis validez. « Ignorer » laisse les prix actuels tels quels.</div></div><div className="flex flex-wrap gap-2"><button className={`${button} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`} disabled={!selectedRows.length || busy || list.isFetching || conflict} onClick={() => prepare('dismiss')}>Ignorer</button><button className={`${button} border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800`} disabled={!selectedRows.length || busy || list.isFetching || conflict || selectedRows.some(blocked)} onClick={() => prepare('apply')}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCheck className="h-4 w-4" />}Valider et appliquer</button></div></div>}
    <Dialog open={confirmation !== null} onOpenChange={open => { if (!open && !busy) setConfirmation(null); }}><DialogContent className="w-[calc(100%-2rem)] max-w-lg rounded-xl"><DialogHeader><DialogTitle>{confirmation?.action === 'apply' ? 'Valider et appliquer ces prix ?' : 'Ignorer ces propositions ?'}</DialogTitle><DialogDescription>{confirmation?.items.length} proposition{(confirmation?.items.length ?? 0) > 1 ? 's' : ''} sélectionnée{(confirmation?.items.length ?? 0) > 1 ? 's' : ''}.</DialogDescription></DialogHeader><p className="text-sm leading-6 text-slate-700">{confirmation?.action === 'apply' ? 'Les prix saisis seront appliqués à la fiche produit ou variante et au lot du bon concerné. Les anciens lots ne seront pas modifiés. Le prix d’achat du bon reste celui de l’achat et le PV3 est recalculé à partir du PV2.' : 'Ces lignes seront déplacées dans l’historique sans rien changer : les prix déjà augmentés restent en place.'}</p>{confirmation?.action === 'apply' && confirmation.items.some(item => item.catalog_prices) && <div role="alert" className="max-h-72 space-y-3 overflow-y-auto rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><p className="font-semibold">La fiche a changé. Vérifiez les prix actuels ci-dessous avant de confirmer leur remplacement. Vos saisies sont conservées.</p>{confirmation.items.filter(item => item.catalog_prices).map(item => {
      const row = rows.find(row => row.id === item.id);
      const current = item.catalog_prices!;
      const fields = [['Prix vente 1', current.prix_vente, item.prices.sale_price], ['Prix vente 2', current.prix_vente_2, item.prices.sale_price_2], ['Coût de revient', current.cout_revient, item.prices.cost_price], ['Prix gros', current.prix_gros, item.prices.wholesale_price]] as const;
      return <div key={item.id}><p className="font-semibold">{row?.designation || `Proposition #${item.id}`}</p><p className="mt-1">Achat actuel : {current.prix_achat == null ? '—' : money(current.prix_achat)} DH → achat du bon : {row ? money(row.purchase_price) : '—'} DH</p><table className="mt-2 w-full text-right"><thead><tr><th className="text-left">Prix en DH</th><th>Actuel</th><th>À appliquer</th></tr></thead><tbody>{fields.filter(([label]) => isPDG || label !== 'Prix gros').map(([label, before, after]) => <tr key={label}><th className="text-left font-normal">{label}</th><td>{before == null ? '—' : money(before)}</td><td className="font-semibold">{money(after ?? 0)}</td></tr>)}</tbody></table></div>;
    })}</div>}<DialogFooter><button className={`${button} border-slate-300 bg-white text-slate-700`} disabled={busy} onClick={() => setConfirmation(null)}>Revenir</button><button className={`${button} border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800`} disabled={busy} onClick={() => void confirm()}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{confirmation?.action === 'apply' ? (confirmation.items.some(item => item.catalog_prices) ? 'Confirmer les prix vérifiés' : 'Confirmer et lancer') : 'Confirmer'}</button></DialogFooter></DialogContent></Dialog>
  </main>;
}
