import { useEffect, useMemo, useState } from 'react';
import BonFormModal from './BonFormModal';
import {
  useCreateInStoreEcommerceBonMutation, useGetInStoreEcommerceClientsQuery, type InStoreEcommerceClient,
} from '../store/api/bonsApi';

const money = (value: number) => new Intl.NumberFormat('fr-MA', { style: 'currency', currency: 'MAD' }).format(value || 0);
const round = (value: number) => Math.round(value * 100) / 100;
const nameOf = (client: InStoreEcommerceClient) => client.nom_complet || [client.prenom, client.nom].filter(Boolean).join(' ') || `Client #${client.id}`;
const inputClass = 'mt-1 block w-full rounded-md border border-gray-300 bg-white px-2 py-2 text-sm text-gray-900';

function ClientPicker({ onPick }: { onPick: (client: InStoreEcommerceClient) => void }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const { currentData, isFetching, isError, refetch } = useGetInStoreEcommerceClientsQuery(query);
  const clients = currentData?.clients || [];
  // Entrée choisit un client ici : elle ne doit pas valider le bon.
  return <div onKeyDown={event => { if (event.key === 'Enter') event.stopPropagation(); }}>
    <label className="block text-sm font-medium text-gray-700">Client e-commerce
      <input autoFocus type="search" value={search} onChange={event => setSearch(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (clients.length === 1 && query === search.trim()) onPick(clients[0]); } }}
        placeholder="Téléphone, e-mail ou nom d’utilisateur…" className={inputClass} /></label>
    <div aria-busy={isFetching} className="mt-2 max-h-56 overflow-y-auto rounded-md border border-gray-200">
      {isError ? <p role="alert" className="p-3 text-sm text-red-700">Recherche impossible. <button type="button" onClick={() => refetch()} className="underline">Réessayer</button></p>
        : !currentData ? <p className="p-3 text-sm text-gray-500">Recherche…</p>
        : clients.length === 0 ? <p className="p-3 text-sm text-gray-500">Aucun client inscrit sur le site ne correspond.</p>
        : clients.map(client => <button key={client.id} type="button" onClick={() => onPick(client)}
          className="flex w-full flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-3 py-2 text-left text-sm last:border-0 hover:bg-blue-50 focus:bg-blue-50 focus:outline-none">
          <span className="font-medium text-gray-900">{nameOf(client)}</span>
          <span className="text-xs text-gray-600">{[client.telephone, client.email].filter(Boolean).join(' · ') || '—'}</span>
        </button>)}
    </div>
  </div>;
}

/** Bon e-commerce saisi au magasin pour un client du site. Il ne compte pas dans son chiffre d'affaires en ligne. */
export default function EcommerceBonCreateModal({ onClose, onSaved }: { onClose: () => void; onSaved: (number: string) => void }) {
  const [create, { isLoading }] = useCreateInStoreEcommerceBonMutation();
  const [client, setClient] = useState<InStoreEcommerceClient | null>(null);
  // Tarif des lignes déjà saisies : passer à un client d'un autre tarif vide le bon, sinon il garderait les anciens prix.
  const [prix2, setPrix2] = useState(false);
  const pickClient = (picked: InStoreEcommerceClient) => { setClient(picked); setPrix2(picked.prix2); };
  const [payment, setPayment] = useState('paid');
  const [delivered, setDelivered] = useState(true);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const initialValues = useMemo(() => ({ type: 'Ecommerce', items: [] }), []);

  const header = <>
    {error && <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p>}
    {!client ? <ClientPicker onPick={pickClient} /> : <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-blue-200 bg-blue-50 p-3 text-sm">
      <div><p className="font-semibold text-gray-900">{nameOf(client)}</p>
        <p className="text-gray-600">{[client.telephone, client.email].filter(Boolean).join(' · ')}</p>
        {client.prix2 && <p className="mt-1 font-medium text-emerald-700">Ce client a le prix de vente 2.</p>}</div>
      <button type="button" disabled={isLoading} onClick={() => { setClient(null); if (payment === 'solde') setPayment('paid'); }} title="Les lignes sont vidées si le nouveau client n’a pas le même tarif" className="text-blue-700 underline">Changer de client</button>
    </div>}
    <fieldset disabled={isLoading} className="grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-medium text-gray-700">Règlement
        <select value={payment} onChange={event => setPayment(event.target.value)} className={inputClass}>
          <option value="paid">Payé au magasin</option><option value="pending">À payer</option>
          {client?.is_solde && <option value="solde">Sur le solde du client</option>}
        </select></label>
      <label className="text-sm font-medium text-gray-700">Note interne
        <input maxLength={5000} value={notes} onChange={event => setNotes(event.target.value)} className={inputClass} /></label>
      <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" checked={delivered} onChange={event => setDelivered(event.target.checked)} />Marchandise remise au client</label>
    </fieldset>
    <p className="text-xs text-gray-500">Bon créé au magasin : il ne compte pas dans le chiffre d’affaires en ligne du client.</p>
  </>;

  return <BonFormModal key={prix2 ? 'prix2' : 'prix1'} isOpen currentTab="Ecommerce" initialValues={initialValues} onClose={() => { if (!isLoading) onClose(); }}
    ecommerceMode={{
      title: 'Nouveau bon e-commerce', header, locked: false, lockedItems: !client, prix2,
      deliveryRow: <span className="text-sm font-semibold">Retrait au magasin</span>,
      summary: rows => <div className="flex justify-end rounded-lg bg-gray-50 p-4 text-sm"><span>Total : <strong className="text-lg">{money(round(rows.reduce((sum, row) => sum + round(row.quantite * row.prix_unitaire), 0)))}</strong></span></div>,
      onSubmit: async rows => {
        setError('');
        try {
          if (!client) throw new Error('Choisissez le client e-commerce.');
          if (!rows.length || rows.some(row => !row.product_id || !(row.quantite > 0) || row.missingPrice || !(row.prix_unitaire >= 0))) throw new Error('Vérifiez les produits, quantités et prix.');
          const { order } = await create({
            client_id: client.id, payment, delivered, admin_notes: notes,
            items: rows.map(row => ({ product_id: Number(row.product_id), variant_id: Number(row.variant_id) || null, unit_id: Number(row.unit_id) || null,
              quantity: row.quantite, unit_price: row.prix_unitaire, is_indisponible: !!row.is_indisponible })),
          }).unwrap();
          onSaved(order.order_number);
        } catch (failure: any) {
          setError(failure?.data?.message || failure?.message || 'Impossible de créer le bon.');
          throw failure;
        }
      },
    }} />;
}
