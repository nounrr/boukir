import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  useGetEcommerceClientsQuery, useGetEcommerceProgramQuery, useSaveEcommerceProgramMutation, type EcommerceClient,
} from '../store/api/ecommerceClientsApi';

const money = (value: number) => new Intl.NumberFormat('fr-MA', { style: 'currency', currency: 'MAD' }).format(Number(value) || 0);
const clientName = (client: EcommerceClient) => client.nom_complet || [client.prenom, client.nom].filter(Boolean).join(' ') || `Client #${client.id}`;
const inputClass = 'mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm';
const buttonClass = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-50';
const PAGE_SIZE = 50;

function ProgramSettings() {
  const { data, isError, refetch } = useGetEcommerceProgramQuery();
  const [save, { isLoading }] = useSaveEcommerceProgramMutation();
  const [remise, setRemise] = useState('');
  const [threshold, setThreshold] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (data) { setRemise(String(data.remisePer100)); setThreshold(String(data.prix2Threshold)); }
  }, [data]);
  if (isError) return <button type="button" onClick={() => void refetch()} className={buttonClass}>Réglages indisponibles. Réessayer</button>;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setMessage(null);
    try {
      await save({ remisePer100: Number(remise), prix2Threshold: Number(threshold) }).unwrap();
      setMessage({ ok: true, text: 'Réglages enregistrés.' });
    } catch (error: any) {
      setMessage({ ok: false, text: error?.data?.message || 'Impossible d’enregistrer les réglages.' });
    }
  };
  return <form onSubmit={submit} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
    <h2 className="font-semibold text-slate-900">Réglages</h2>
    <fieldset disabled={!data || isLoading} className="mt-3 grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <label className="text-sm font-medium text-slate-700">Remise gagnée pour 100 DH d’achat (DH)
        <input type="number" required min="0" max="100" step="0.01" value={remise} onChange={event => setRemise(event.target.value)} className={inputClass} /></label>
      <label className="text-sm font-medium text-slate-700">Chiffre d’affaires en ligne pour le prix 2 (DH)
        <input type="number" required min="1" step="0.01" value={threshold} onChange={event => setThreshold(event.target.value)} className={inputClass} /></label>
      <button type="submit" className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50">{isLoading ? 'Enregistrement…' : 'Enregistrer'}</button>
    </fieldset>
    <p className="mt-3 text-xs text-slate-500">Un produit qui a sa propre remise garde la sienne. Un client qui a obtenu le prix 2 le garde, même si le seuil augmente.</p>
    {message && <p role={message.ok ? 'status' : 'alert'} className={`mt-2 text-sm ${message.ok ? 'text-emerald-700' : 'text-red-700'}`}>{message.text}</p>}
  </form>;
}

/** Remise par défaut et prix de vente 2 des clients inscrits sur le site. */
export default function EcommerceProgramPanel() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const { currentData: data, isError, isFetching, refetch } = useGetEcommerceClientsQuery(
    { tab: 'all', sort: 'turnover', search: query, page, limit: PAGE_SIZE }, { refetchOnMountOrArgChange: true },
  );
  const pages = Math.max(1, data?.pagination.totalPages || 1);
  return <div className="space-y-4">
    <ProgramSettings />
    <section aria-label="Chiffre d’affaires en ligne des clients" className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-4">
        <p className="max-w-xl text-sm text-slate-600">Seules les commandes passées sur le site, livrées ou payées, comptent. Les achats au magasin ne comptent pas.</p>
        <label className="w-full text-xs font-medium text-slate-600 sm:max-w-sm">Rechercher un client
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Nom, téléphone ou e-mail…" className={inputClass} /></label>
      </div>
      {isError ? <div role="alert" className="p-8 text-center text-sm text-slate-600">Impossible de charger les clients. <button type="button" onClick={() => void refetch()} className={buttonClass}>Réessayer</button></div>
        : !data ? <p role="status" className="p-8 text-center text-sm text-slate-500">Chargement des clients…</p>
        : data.data.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">Aucun client trouvé.</p>
        : <div className="overflow-x-auto" aria-busy={isFetching}><table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr>
            <th scope="col" className="px-4 py-3">Client</th><th scope="col" className="px-4 py-3">Coordonnées</th>
            <th scope="col" className="px-4 py-3 text-right">CA en ligne</th><th scope="col" className="px-4 py-3">Prix appliqué</th>
            <th scope="col" className="px-4 py-3 text-right">Solde remise</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{data.data.map(client => <tr key={client.id}>
            <td className="px-4 py-3"><Link to={`/clients/${client.id}`} className="font-semibold text-slate-900 hover:text-blue-700 hover:underline">{clientName(client)}</Link></td>
            <td className="px-4 py-3 text-slate-600">{client.telephone || '—'}<br /><span className="text-xs">{client.email || '—'}</span></td>
            <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">{money(client.online_turnover)}</td>
            <td className="px-4 py-3">{client.prix2
              ? <span className="rounded-md bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800">Prix de vente 2</span>
              : <span className="text-xs text-slate-600">Prix normal · reste {money(data.prix2_threshold - client.online_turnover)}</span>}</td>
            <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{money(client.remise_balance)}</td>
          </tr>)}</tbody></table></div>}
      {data && pages > 1 && <footer className="flex items-center justify-end gap-3 border-t border-slate-200 p-3 text-sm">
        <button type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)} className={buttonClass}>Précédent</button>
        <span>Page {page} / {pages}</span>
        <button type="button" disabled={page >= pages} onClick={() => setPage(value => value + 1)} className={buttonClass}>Suivant</button>
      </footer>}
    </section>
  </div>;
}
