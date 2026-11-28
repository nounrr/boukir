import React, { useId, useState } from 'react';
import { useSelector } from 'react-redux';
import { Activity, ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import type { RootState } from '../../store';
import { useGetMyStatsDetailsPermissionsQuery, useGetStatsDetailsQuery } from '../../store/api/statsApi';
import { StatsProductClientsTable } from './StatsProductClientsTable';

const numeric = (value: unknown) => Number(value || 0) || 0;
const money = (value: unknown) => `${numeric(value).toFixed(2)} DH`;
const initialTypes = { includeVentes: true, includeCommandes: true, includeAvoirs: true, includeCharges: true };
const typeLabels: Record<keyof typeof initialTypes, string> = {
  includeVentes: 'Ventes', includeCommandes: 'Commandes', includeAvoirs: 'Avoirs', includeCharges: 'Charges',
};

export default function ProductDetailedStats({ productId }: { productId: number }) {
  const id = useId();
  const user = useSelector((state: RootState) => state.auth.user);
  const [open, setOpen] = useState(false);
  const [verified, setVerified] = useState(false);
  const [password, setPassword] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [types, setTypes] = useState(initialTypes);
  const [useClientCondition, setUseClientCondition] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const { data: permissions, isFetching: checkingPermissions, isError: permissionError, refetch: retryPermissions } =
    useGetMyStatsDetailsPermissionsQuery(undefined, { skip: !open });
  const allowed = Boolean(permissions?.consultation || permissions?.gestion);
  const invalidDates = Boolean(dateFrom && dateTo && dateFrom > dateTo);
  const { currentData: data, isFetching, isError, refetch } = useGetStatsDetailsQuery({
    mode: 'produits', selectedProductId: String(productId), page: 1, pageSize: 1,
    dateFrom, dateTo, ...types, useClientCondition,
  }, { skip: !open || !allowed || !verified || invalidDates });

  const verifyPassword = async () => {
    if (verifying || !password.trim()) return;
    setVerifying(true);
    setPasswordError('');
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cin: user?.cin, password }),
      });
      if (response.ok) { setVerified(true); setPassword(''); }
      else setPasswordError('Mot de passe incorrect. Veuillez réessayer.');
    } catch { setPasswordError('Vérification impossible. Veuillez réessayer.'); }
    finally { setVerifying(false); }
  };

  const totals = data?.totals;
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-gray-200 bg-white"
      onKeyDown={(event) => {
        // This section lives inside the product form: Enter must never save it.
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
      }}>
      <button type="button" aria-expanded={open} aria-controls={`${id}-content`}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 bg-gray-50 px-4 py-3 text-left font-semibold text-gray-900 hover:bg-gray-100 focus-visible:outline-blue-600">
        {open ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
        <Activity size={18} className="text-blue-600" /> Statistiques détaillées du produit
      </button>
      {open && <div id={`${id}-content`} className="space-y-4 p-4">
        {checkingPermissions ? <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 size={16} className="animate-spin" /> Vérification de vos accès…</p>
          : permissionError ? <div role="alert" className="text-sm text-red-600">Impossible de vérifier les accès. <button type="button" onClick={() => void retryPermissions()} className="underline">Réessayer</button></div>
          : !allowed ? <p className="text-sm text-gray-600">Ces statistiques sont réservées au PDG et aux employés autorisés à consulter les statistiques détaillées.</p>
          : !verified ? <div className="max-w-md space-y-2">
            <label htmlFor={`${id}-password`} className="block text-sm font-medium text-gray-700">Confirmez votre mot de passe pour consulter les statistiques.</label>
            <div className="flex flex-wrap gap-2">
              <input id={`${id}-password`} type="password" autoComplete="current-password" value={password}
                onChange={(event) => { setPassword(event.target.value); setPasswordError(''); }}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); void verifyPassword(); } }}
                className="min-w-0 flex-1 rounded-md border border-gray-300 px-3 py-2 text-sm" />
              <button type="button" disabled={verifying || !password.trim()} onClick={() => void verifyPassword()}
                className="rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">{verifying ? 'Vérification…' : 'Afficher'}</button>
            </div>
            {passwordError && <p role="alert" className="text-sm text-red-600">{passwordError}</p>}
          </div> : <>
            <div className="flex flex-wrap gap-4">
              <label className="text-sm text-gray-700">Du<input type="date" value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); setExpanded({}); }} className="mt-1 block rounded-md border border-gray-300 px-3 py-2" /></label>
              <label className="text-sm text-gray-700">Au<input type="date" value={dateTo} onChange={(event) => { setDateTo(event.target.value); setExpanded({}); }} className="mt-1 block rounded-md border border-gray-300 px-3 py-2" /></label>
            </div>
            <div className="flex flex-wrap gap-4 text-sm text-gray-700">
              {(Object.keys(typeLabels) as Array<keyof typeof initialTypes>).map((key) => <label key={key} className="flex items-center gap-2">
                <input type="checkbox" checked={types[key]} disabled={types[key] && Object.values(types).filter(Boolean).length === 1}
                  onChange={() => { setTypes((previous) => ({ ...previous, [key]: !previous[key] })); setExpanded({}); }} />{typeLabels[key]}
              </label>)}
              <label className="flex items-center gap-2"><input type="checkbox" checked={useClientCondition} onChange={(event) => { setUseClientCondition(event.target.checked); setExpanded({}); }} />Condition client</label>
            </div>
            {invalidDates ? <p role="alert" className="text-sm text-red-600">La date de début doit précéder la date de fin.</p>
              : isFetching ? <p className="flex items-center gap-2 py-4 text-sm text-gray-500"><Loader2 size={16} className="animate-spin" />Chargement des statistiques…</p>
              : isError ? <p role="alert" className="text-sm text-red-600">Erreur lors du chargement. <button type="button" className="underline" onClick={() => void refetch()}>Réessayer</button></p>
              : !data?.rows.length ? <p className="py-4 text-sm text-gray-500">Aucune donnée pour ce produit sur cette période.</p>
              : <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                  {[
                    ['Ventes', numeric(totals?.totalVentes)], ['Quantité', numeric(totals?.totalQuantite)],
                    ['Montant', money(totals?.totalMontant)], ['Remise', money((totals as typeof totals & { totalRemise?: number })?.totalRemise)],
                    ['Profit (- remise)', money(totals?.totalProfit)],
                  ].map(([label, value]) => <div key={label} className="rounded-lg bg-gray-50 p-3"><p className="text-xs text-gray-500">{label}</p><p className="mt-1 break-words text-base font-semibold text-gray-900">{value}</p></div>)}
                </div>
                <p className="text-xs text-gray-500">Cliquez sur un client pour afficher le détail des bons.</p>
                {data.rows.map((row) => <StatsProductClientsTable key={row.productId} row={row} expanded={expanded} setExpanded={setExpanded} />)}
              </>}
          </>}
      </div>}
    </section>
  );
}
