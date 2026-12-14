import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, RefreshCw } from 'lucide-react';
import { useAuth } from '../hooks/redux';
import { useGetCommercialProfitsQuery } from '../store/api/commercialProfitsApi';
import { useGetCommercialWorkspaceQuery } from '../store/api/commercialManagementApi';

const money = (value: number | null | undefined) => value == null ? 'Non calculable' : new Intl.NumberFormat('fr-MA', { style: 'currency', currency: 'MAD' }).format(value);
const price = (value: number | null) => value == null ? 'À renseigner' : new Intl.NumberFormat('fr-MA', { maximumFractionDigits: 6, minimumFractionDigits: 2 }).format(value) + ' DH';
const field = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';

export default function CommercialProfitsPage() {
  const { user } = useAuth();
  const isPdg = user?.role === 'PDG';
  const [search] = useSearchParams();
  const [commercial, setCommercial] = useState(search.get('commercial_id') || '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [alertsOnly, setAlertsOnly] = useState(search.get('alerts') === '1');
  const [page, setPage] = useState(1);
  const workspace = useGetCommercialWorkspaceQuery(undefined, { skip: !isPdg });
  const query = useGetCommercialProfitsQuery({ ...(!isPdg ? { commercial_id: Number(user?.id) } : commercial ? { commercial_id: Number(commercial) } : {}),
    ...(from ? { from } : {}), ...(to ? { to } : {}), ...(alertsOnly ? { alerts_only: '1' as const } : {}), page, limit: 50 },
    { skip: !user?.id, pollingInterval: 30000, skipPollingIfUnfocused: true, refetchOnFocus: true, refetchOnReconnect: true });
  const report = query.currentData;
  return <div className="space-y-5">
    <Link className="text-sm font-semibold text-indigo-700 hover:underline" to={isPdg ? '/gestion-commerciale' : '/espace-commercial'}>{isPdg ? 'Gestion commerciale' : 'Mon espace commercial'}</Link>
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-bold text-slate-900">{isPdg ? 'Profits commerciaux' : 'Mes profits commerciaux'}</h1>
      <p className="mt-1 text-sm text-slate-600">Pour chaque produit : (prix de vente net − prix de base) × 20 % × quantité.</p>
      <p className="mt-1 text-xs text-slate-500">Prix de base : tarif d’achat majoré de 8 %, converti dans l’unité vendue. Les avoirs déduisent la part commerciale ; les bons annulés sont exclus.</p></div>
      <button type="button" onClick={() => void query.refetch()} className={field}><RefreshCw className={`mr-2 inline h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`} />Actualiser</button></div>
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
      {isPdg && <label className="text-xs font-medium text-slate-600">Commercial<select value={commercial} onChange={e => { setCommercial(e.target.value); setPage(1); }} className={`${field} mt-1 block min-w-48`}><option value="">Tous les commerciaux</option>{workspace.data?.commerciaux.map(employee => <option key={employee.id} value={employee.id}>{employee.nom_complet || employee.cin}</option>)}</select></label>}
      <label className="text-xs font-medium text-slate-600">Du<input type="date" value={from} onChange={e => { setFrom(e.target.value); setPage(1); }} className={`${field} mt-1 block`} /></label>
      <label className="text-xs font-medium text-slate-600">Au<input type="date" value={to} min={from || undefined} onChange={e => { setTo(e.target.value); setPage(1); }} className={`${field} mt-1 block`} /></label>
      <label className="flex items-center gap-2 py-2 text-sm"><input type="checkbox" checked={alertsOnly} onChange={e => { setAlertsOnly(e.target.checked); setPage(1); }} />Ventes sous le prix minimal</label>
    </div>
    {query.isError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">Impossible de charger les profits. <button className="underline" onClick={() => void query.refetch()}>Réessayer</button></p>}
    {query.isLoading && <p role="status" className="p-8 text-center text-slate-500"><Loader2 className="mr-2 inline h-5 w-5 animate-spin" />Calcul des profits…</p>}
    {report && <>
      <p className="text-xs text-slate-500">Calcul du {new Date(report.calculated_at).toLocaleString('fr-FR')} · montants en dirhams.</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4"><p className="text-sm text-slate-500">Mouvement des ventes et avoirs</p><p className="mt-2 text-2xl font-bold text-blue-800">{money(report.summary.movement)}</p></div>
        <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-sm text-slate-500">Profit commercial calculé</p><p className={`mt-2 text-2xl font-bold ${report.summary.commission < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{money(report.summary.commission)}</p></div>
        <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-sm text-slate-500">Lignes de produits</p><p className="mt-2 text-2xl font-bold text-slate-900">{report.summary.lines}</p></div>
        <button type="button" onClick={() => { setAlertsOnly(true); setPage(1); }} className="rounded-xl border border-red-200 bg-red-50 p-4 text-left"><p className="text-sm text-red-700">Ventes sous le prix minimal</p><p className="mt-2 text-2xl font-bold text-red-800">{report.summary.negative_count}</p></button>
      </div>
      {report.summary.negative_count > 0 && <p role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><AlertTriangle className="h-5 w-5 shrink-0" />{isPdg ? 'Alerte PDG : des produits ont été vendus sous leur prix de base. Le prix de vente minimal est indiqué pour chaque ligne.' : 'Certaines ventes sont sous le prix minimal. Elles sont signalées au PDG et diminuent votre profit.'}</p>}
      {report.summary.missing_base_count > 0 && <p className="text-sm text-amber-800">{report.summary.missing_base_count} ligne(s) sans prix de base renseigné : leur profit n’est pas inclus dans le total.</p>}
      {report.summary.legacy_count > 0 && <p className="text-xs text-slate-500">Les lignes sans prix de base enregistré sur le bon sont estimées avec le prix de base actuel et repérées dans le tableau. Les nouvelles lignes conservent leur référence enregistrée.</p>}
      {isPdg && report.commercials.length > 1 && <div className="flex flex-wrap gap-3">{report.commercials.map(employee => <button key={employee.id} onClick={() => { setCommercial(String(employee.id)); setPage(1); }} className={`${field} text-left`}><span className="block text-xs text-slate-500">{employee.name || `Commercial ${employee.id}`}</span><span className="font-semibold">{money(employee.commission)}</span></button>)}</div>}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr>{isPdg && <th className="p-3">Commercial</th>}<th className="p-3">Bon / produit</th><th className="p-3 text-right">Quantité</th><th className="p-3 text-right">Prix de vente net</th><th className="p-3 text-right">Prix de vente minimal</th><th className="p-3 text-right">Mouvement vente / avoir</th><th className="p-3 text-right">Profit commercial · 20 %</th></tr></thead>
        <tbody>{report.lines.map(line => <tr key={line.id} className={`border-t border-slate-100 ${line.below_minimum ? 'bg-red-50' : ''}`}>
          {isPdg && <td className="p-3 text-slate-600">{line.commercial_name || `Commercial ${line.commercial_id}`}</td>}
          <td className="p-3"><p className="font-semibold text-slate-900">{line.designation || `Produit ${line.product_id}`}{line.variant_name ? ` · ${line.variant_name}` : ''}</p><p className="mt-1 text-xs text-slate-500">Réf. {line.product_id} · {line.numero} · {new Date(line.date_creation).toLocaleDateString('fr-FR')} · {line.statut}{line.direction === -1 ? ' · Avoir déduit' : ''}</p>{!line.frozen_reference && line.minimum_price != null && <p className="mt-1 text-xs text-amber-700">Prix de base actuel (référence non enregistrée)</p>}</td>
          <td className="whitespace-nowrap p-3 text-right tabular-nums">{new Intl.NumberFormat('fr-MA', { maximumFractionDigits: 6 }).format(line.quantity)} {line.unit_name}</td>
          <td className="whitespace-nowrap p-3 text-right tabular-nums">{price(line.sale_unit_price)}</td>
          <td className="whitespace-nowrap p-3 text-right tabular-nums">{price(line.minimum_price)}{line.below_minimum && <span className="mt-1 block text-xs font-semibold text-red-700">Prix inférieur au minimum</span>}</td>
          <td className="whitespace-nowrap p-3 text-right tabular-nums">{money(line.movement)}</td>
          <td className={`whitespace-nowrap p-3 text-right font-semibold tabular-nums ${(line.commission ?? 0) < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{money(line.commission)}</td>
        </tr>)}</tbody></table>{!report.lines.length && <p className="p-8 text-center text-slate-500">Aucune ligne pour ces filtres.</p>}</div>
      <div className="flex items-center justify-between text-sm text-slate-600"><span>{report.total} ligne(s) · page {page}</span><div className="flex gap-2"><button disabled={page === 1} className={`${field} disabled:opacity-40`} onClick={() => setPage(page - 1)}><ChevronLeft className="inline h-4 w-4" /> Précédent</button><button disabled={page * report.limit >= report.total} className={`${field} disabled:opacity-40`} onClick={() => setPage(page + 1)}>Suivant <ChevronRight className="inline h-4 w-4" /></button></div></div>
    </>}
  </div>;
}
