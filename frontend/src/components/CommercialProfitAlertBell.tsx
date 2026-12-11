import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, X } from 'lucide-react';
import { useAuth } from '../hooks/redux';
import { useGetCommercialProfitsQuery } from '../store/api/commercialProfitsApi';

export default function CommercialProfitAlertBell() {
  const { user, token, passwordChangeRequired } = useAuth();
  const enabled = user?.role === 'PDG' && Boolean(token) && !passwordChangeRequired;
  const [open, setOpen] = useState(false);
  const query = useGetCommercialProfitsQuery({ alerts_only: '1', limit: 10 }, { skip: !enabled, pollingInterval: 30000, refetchOnFocus: true, refetchOnReconnect: true });
  if (!enabled) return null;
  const count = query.currentData?.summary.negative_count || 0;
  return <div className="relative"><button type="button" aria-label={`Profits commerciaux : ${count} vente(s) sous le prix minimal`} aria-expanded={open} title="Alertes des profits commerciaux" onClick={() => { setOpen(!open); if (!open) void query.refetch(); }} className={`relative rounded-lg p-2 ${count ? 'text-red-700 hover:bg-red-50' : 'text-slate-500 hover:bg-slate-100'}`}><AlertTriangle className="h-5 w-5" />{count > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">{count > 99 ? '99+' : count}</span>}</button>
    {open && <section className="fixed left-3 right-3 top-16 z-50 rounded-xl border border-red-200 bg-white p-4 shadow-xl sm:absolute sm:left-auto sm:right-0 sm:top-11 sm:w-96" aria-label="Alertes des profits commerciaux"><div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-bold text-red-800">Ventes sous le prix minimal</h2><button onClick={() => setOpen(false)} aria-label="Fermer les alertes" className="rounded p-1 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
      {query.isError ? <p role="alert" className="text-sm text-red-700">Alertes indisponibles. <button className="underline" onClick={() => void query.refetch()}>Réessayer</button></p> : !count ? <p className="text-sm text-slate-500">Aucune vente sous le prix minimal.</p> : <div className="max-h-80 space-y-3 overflow-y-auto">{query.currentData?.lines.map(line => <Link key={line.id} to={`/profits-commerciaux?commercial_id=${line.commercial_id}&alerts=1`} onClick={() => setOpen(false)} className="block rounded-lg bg-red-50 p-3 text-sm hover:bg-red-100"><p className="font-semibold text-slate-900">{line.designation} · {line.numero}</p><p className="mt-1 text-xs text-slate-600">{line.commercial_name}</p><p className="mt-1 font-semibold text-red-800">Prix de vente minimal : {new Intl.NumberFormat('fr-MA', { maximumFractionDigits: 6 }).format(line.minimum_price || 0)} DH / {line.unit_name}</p>{!line.frozen_reference && <p className="mt-1 text-xs text-amber-800">À vérifier : estimation avec le prix de base actuel.</p>}</Link>)}</div>}
      <Link to="/profits-commerciaux" onClick={() => setOpen(false)} className="mt-4 block text-sm font-semibold text-indigo-700 hover:underline">Consulter tous les profits commerciaux</Link>
    </section>}
  </div>;
}
