import { formatDateTimeWithHour } from '../utils/dateUtils';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Loader2, Plus, Save, Search, Trash2, X } from 'lucide-react';
import { useEditEcommerceBonOrderMutation, useGetEcommerceBonOrderQuery, useGetEcommercePickupLocationsQuery } from '../store/api/bonsApi';
import { useSearchBonProductsQuery } from '../store/api/productsApi';
import { ecommercePaymentLabel, ecommerceStatusLabel } from '../utils/ecommerceOrderWorkflow';

const money = (value: number) => new Intl.NumberFormat('fr-MA', { style: 'currency', currency: 'MAD' }).format(value || 0);
const round = (value: number) => Math.round(value * 100) / 100;
const buildDraft = (order: any) => ({
  customer_name: order.customer_name || '', customer_phone: order.customer_phone || '', customer_email: order.customer_email || '',
  shipping_address: Object.fromEntries(['line1', 'line2', 'city', 'state', 'postal_code', 'country'].map(key => [key, order.shipping_address?.[key] || (key === 'country' ? 'MA' : '')])),
  delivery_method: order.delivery_method || 'delivery', pickup_location_id: order.pickup_location_id || '',
  shipping_cost: Number(order.shipping_cost || 0), admin_notes: order.admin_notes || '', expected_updated_at: order.updated_at, expected_edit_version: order.edit_version,
  items: (order.items || []).map((item: any) => ({ ...item, order_item_id: item.id, quantity: Number(item.quantity), unit_price: Number(item.unit_price), is_indisponible: Boolean(Number(item.is_indisponible)), units: [] })),
});

export default function EcommerceBonEditModal({ id, onClose, onSaved }: { id: number; onClose: () => void; onSaved: () => void }) {
  const { currentData, isFetching, isError, refetch } = useGetEcommerceBonOrderQuery(id, { refetchOnMountOrArgChange: true });
  const order = currentData?.order;
  const [save, { isLoading: isSaving }] = useEditEcommerceBonOrderMutation();
  const [draft, setDraft] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);
  const { data: pickups } = useGetEcommercePickupLocationsQuery();
  useEffect(() => {
    if (order && !initialized.current && !isFetching) { setDraft(buildDraft(order)); initialized.current = true; }
  }, [order, isFetching]);
  useEffect(() => { const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250); return () => window.clearTimeout(timer); }, [search]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; before?.focus(); };
  }, []);
  const { data: results, isFetching: isSearching } = useSearchBonProductsQuery({ q: debouncedSearch, limit: 20 }, { skip: debouncedSearch.length < 1 });
  const options = useMemo(() => (results?.data || []).flatMap((product: any) => {
    const variants = Array.isArray(product.variants) ? product.variants.filter((v: any) => !Number(v.is_deleted)) : [];
    const base = { product, variant: null as any };
    return [...(product.is_obligatoire_variant || product.isObligatoireVariant ? [] : [base]), ...variants.map((variant: any) => ({ product, variant }))];
  }), [results]);
  const locked = Boolean(order && (!['pending', 'confirmed', 'processing'].includes(order.status)));
  const lockedItems = locked || order?.payment_status === 'paid' || order?.payment_method === 'card' || Boolean(order?.remise_earned_at);
  const patch = (key: string, value: any) => setDraft((old: any) => ({ ...old, [key]: value }));
  const patchItem = (index: number, changes: any) => setDraft((old: any) => ({ ...old, items: old.items.map((item: any, i: number) => i === index ? { ...item, ...changes } : item) }));
  const subtotal = round((draft?.items || []).reduce((sum: number, item: any) => sum + Number(item.quantity || 0) * Number(item.unit_price || 0), 0));
  const total = round(subtotal + Number(order?.tax_amount || 0) + (draft?.delivery_method === 'pickup' ? 0 : Number(draft?.shipping_cost || 0)) - Number(order?.promo_discount_amount || 0));
  const inputClass = 'mt-1 block w-full rounded-md border border-gray-300 bg-white px-2 py-2 text-sm text-gray-900 disabled:bg-gray-100';
  const close = () => { if (!isSaving) onClose(); };
  return <div className="fixed inset-0 z-[11000] flex items-center justify-center bg-black bg-opacity-50 p-1 sm:p-2" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="ecommerce-edit-title" className="flex max-h-[96vh] w-full max-w-none flex-col overflow-hidden rounded-lg bg-white shadow-lg" onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
      if (event.key === 'Tab') {
        const elements = dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)');
        if (elements?.length) { const first = elements[0], last = elements[elements.length - 1];
          if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      }
    }}>
      <header className="sticky top-0 z-10 flex items-center justify-between rounded-t-lg bg-blue-600 px-4 py-3 sm:px-6"><div><h2 id="ecommerce-edit-title" className="truncate text-base font-semibold text-white sm:text-lg">Modifier un bon e-commerce {order?.order_number || ''}</h2><p className="mt-1 text-xs text-white/80">{ecommerceStatusLabel(order?.status)}</p></div><button type="button" disabled={isSaving} onClick={close} aria-label="Fermer" className="rounded p-1 text-white/80 hover:text-white focus:outline-none focus:ring-2 focus:ring-white/50"><X size={20} /></button></header>
      {isError ? <div role="alert" className="p-6 text-red-700">Impossible de charger le bon. <button type="button" className="underline" onClick={() => refetch()}>Réessayer</button></div> : !draft ? <div role="status" className="flex gap-2 p-8"><Loader2 className="animate-spin" />Chargement du bon…</div> : <form className="flex min-h-0 flex-1 flex-col" onSubmit={async event => {
        event.preventDefault(); if (isSaving || locked) return; setError('');
        try { await save({ id, data: draft }).unwrap(); onSaved(); }
        catch (failure) { setError((failure as { data?: { message?: string } })?.data?.message || 'Impossible d’enregistrer le bon.'); }
      }}>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6">
          {locked && <p role="alert" className="rounded bg-amber-50 p-3 text-sm text-amber-900">Ce bon est déjà en livraison ou clôturé.</p>}
          {lockedItems && !locked && <p className="rounded bg-blue-50 p-3 text-sm text-blue-900">Le paiement verrouille les articles et le total. Vous pouvez corriger les coordonnées et la note.</p>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
            <label className="block text-sm font-medium text-gray-700">Date et heure du bon<input readOnly value={formatDateTimeWithHour(order?.created_at || order?.updated_at)} className={`${inputClass} bg-gray-50`} /></label>
            <label className="block text-sm font-medium text-gray-700">Client<input required maxLength={255} value={draft.customer_name} disabled={isSaving || locked} onChange={event => patch('customer_name', event.target.value)} className={inputClass} /></label>
            <label className="block text-sm font-medium text-gray-700">Statut<input readOnly value={ecommerceStatusLabel(order?.status)} className={`${inputClass} bg-gray-50`} /></label>
          </div>
          <section className="mt-6 space-y-3"><h3 className="text-md font-medium">Produits</h3>
            {!lockedItems && <div className="relative"><label className="text-sm text-gray-700">Ajouter un produit du catalogue<div className="relative"><Search className="absolute left-3 top-3 h-4 w-4 text-gray-400" /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Référence ou désignation…" className={`${inputClass} pl-9`} /></div></label>
              {debouncedSearch && <div className="max-h-48 overflow-auto rounded-md border border-gray-200 bg-white shadow"><p className="px-3 py-1 text-xs text-gray-500">{isSearching ? 'Recherche…' : `${options.length} résultat(s)`}</p>{options.map(({ product, variant }: any) => <button type="button" key={`${product.id}:${variant?.id || ''}`} className="flex w-full items-center justify-between gap-2 px-2 py-2 text-left text-sm hover:bg-blue-50" onClick={() => {
                const item = { product_id: Number(product.id), variant_id: variant?.id || null, unit_id: null, order_item_id: null, product_name: product.designation, variant_name: variant?.variant_name || '', unit_name: product.base_unit || 'u', base_unit_name: product.base_unit || 'u', base_unit_price: Number(variant?.prix_vente || product.prix_vente || 0), units: product.units || [], quantity: 1, unit_price: Number(variant?.prix_vente || product.prix_vente || 0), is_indisponible: false };
                patch('items', [...draft.items, item]); setSearch(''); setDebouncedSearch('');
              }}><span>#{product.id} · {product.designation}{variant ? ` · ${variant.variant_name}` : ''}</span><Plus size={16} /></button>)}</div>}
            </div>}
            <div className="responsive-table-container max-h-[58vh] overflow-x-auto rounded-lg border border-gray-200 bg-white shadow-sm"><table className="min-w-full divide-y divide-gray-200 text-left text-sm table-mobile-compact"><thead className="sticky top-0 z-10 bg-gray-50 text-xs uppercase tracking-wider text-gray-500 shadow-sm"><tr>{['Produit (Réf - Désignation)', 'Variante', 'Unité', 'Qté', 'Prix unitaire', 'Total', 'Indisponible', ''].map((label, index) => <th key={index} className="whitespace-nowrap px-2 py-2">{label}</th>)}</tr></thead><tbody>{draft.items.map((item: any, index: number) => <tr key={item.order_item_id || `new-${index}`} className="border-t">
              <td className="min-w-48 px-2 py-2"><p className="font-medium">#{item.product_id} · {item.product_name}</p></td><td className="px-2 py-2 text-gray-600">{item.variant_name || '—'}</td>
              <td className="px-2 py-2">{item.units?.length ? <select aria-label={`Unité ${index + 1}`} disabled={isSaving || lockedItems} value={item.unit_id || ''} className={inputClass} onChange={event => {
                const unit = item.units.find((u: any) => Number(u.id) === Number(event.target.value));
                patchItem(index, { unit_id: unit?.id || null, unit_name: unit?.unit_name || item.base_unit_name, unit_price: unit ? Number(unit.prix_vente || item.base_unit_price * Number(unit.conversion_factor || 1)) : item.base_unit_price });
              }}><option value="">Unité de base</option>{item.units.map((unit: any) => <option key={unit.id} value={unit.id}>{unit.unit_name}</option>)}</select> : item.unit_name || 'u'}</td>
              <td className="px-2 py-2"><input aria-label={`Quantité ${index + 1}`} required type="number" min="0.001" max="1000000" step="0.001" disabled={isSaving || lockedItems} value={item.quantity} onChange={event => patchItem(index, { quantity: event.target.value })} className={`${inputClass} w-28`} /></td>
              <td className="px-2 py-2"><input aria-label={`Prix unitaire ${index + 1}`} required type="number" min="0" max="100000000" step="0.0001" disabled={isSaving || lockedItems} value={item.unit_price} onChange={event => patchItem(index, { unit_price: event.target.value })} className={`${inputClass} w-28`} /></td>
              <td className="whitespace-nowrap px-2 py-2 font-semibold">{money(Number(item.quantity) * Number(item.unit_price))}</td>
              <td className="px-2 py-2"><input type="checkbox" aria-label={`Indisponible ${index + 1}`} disabled={isSaving || lockedItems} checked={item.is_indisponible} onChange={event => patchItem(index, { is_indisponible: event.target.checked })} /></td>
              <td className="px-2 py-2"><button type="button" aria-label={`Supprimer la ligne ${index + 1}`} disabled={isSaving || lockedItems || draft.items.length === 1} onClick={() => patch('items', draft.items.filter((_: any, i: number) => i !== index))} className="p-2 text-red-600 disabled:opacity-30"><Trash2 size={16} /></button></td>
            </tr>)}</tbody></table></div>
          </section>
          <details className="group rounded-lg border border-gray-200 bg-white" onInvalidCapture={event => { event.currentTarget.open = true; }}>
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg bg-gray-50 px-4 py-3 text-sm font-semibold text-gray-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 [&::-webkit-details-marker]:hidden">
              <span>Autres détails</span><ChevronDown size={18} className="shrink-0 transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-5 border-t border-gray-200 p-4">
              <section aria-label="Informations complémentaires du bon">
                <h3 className="mb-2 text-sm font-medium text-gray-700">Informations du bon</h3>
                <dl className="grid gap-3 text-sm sm:grid-cols-2 md:grid-cols-4">
                  <div><dt className="text-gray-500">Référence</dt><dd className="mt-1 font-semibold text-gray-900">{order?.order_number}</dd></div>
                  <div><dt className="text-gray-500">Mode de paiement</dt><dd className="mt-1 font-semibold text-gray-900">{({ cash_on_delivery: 'Paiement à la livraison', card: 'Carte bancaire', solde: 'Solde client', pay_in_store: 'Paiement en magasin', bank_transfer: 'Virement bancaire' } as Record<string, string>)[order?.payment_method] || order?.payment_method || '—'}</dd></div>
                  <div><dt className="text-gray-500">Statut du paiement</dt><dd className="mt-1 font-semibold text-gray-900">{ecommercePaymentLabel(order?.payment_status)}</dd></div>
                  <div><dt className="text-gray-500">Remise client utilisée</dt><dd className="mt-1 font-semibold text-gray-900">{money(Number(order?.remise_used_amount || 0))}</dd></div>
                </dl>
                {order?.customer_notes && <div className="mt-3 rounded-md bg-gray-50 p-3"><p className="text-xs font-medium text-gray-500">Note du client</p><p className="mt-1 whitespace-pre-wrap text-sm text-gray-800">{order.customer_notes}</p></div>}
              </section>
              <fieldset disabled={isSaving || locked} className="grid gap-4 sm:grid-cols-2"><legend className="mb-2 text-sm font-medium text-gray-700">Coordonnées complémentaires</legend>
                <label className="text-sm font-medium text-gray-700">Téléphone<input required maxLength={50} value={draft.customer_phone} onChange={event => patch('customer_phone', event.target.value)} className={inputClass} /></label>
                <label className="text-sm font-medium text-gray-700">Email<input type="email" maxLength={255} value={draft.customer_email} onChange={event => patch('customer_email', event.target.value)} className={inputClass} /></label>
              </fieldset>
          <fieldset disabled={isSaving || locked} className="grid gap-3 sm:grid-cols-3"><legend className="mb-2 font-semibold">Livraison</legend>
            <label className="text-sm text-gray-700">Mode<select disabled={lockedItems || isSaving} value={draft.delivery_method} onChange={event => patch('delivery_method', event.target.value)} className={inputClass}><option value="delivery">Livraison</option><option value="pickup">Retrait sur place</option></select></label>
            {draft.delivery_method === 'pickup' && <label className="text-sm text-gray-700">Point de retrait<select required value={draft.pickup_location_id} onChange={event => patch('pickup_location_id', event.target.value)} className={inputClass}><option value="">Choisir…</option>{(pickups?.pickup_locations || []).map((location: any) => <option key={location.id} value={location.id}>{location.name} · {location.city}</option>)}</select></label>}
            {([['line1', 'Adresse'], ['line2', 'Complément'], ['city', 'Ville'], ['state', 'Région'], ['postal_code', 'Code postal'], ['country', 'Pays']] as const).map(([key, label]) => <label key={key} className="text-sm text-gray-700">{label}<input value={draft.shipping_address[key]} required={draft.delivery_method === 'delivery' && (key === 'line1' || key === 'city')} onChange={event => patch('shipping_address', { ...draft.shipping_address, [key]: event.target.value })} className={inputClass} /></label>)}
            <label className="text-sm text-gray-700">Frais de livraison (DH)<input required type="number" min="0" max="1000000" step="0.01" disabled={lockedItems || draft.delivery_method === 'pickup'} value={draft.delivery_method === 'pickup' ? 0 : draft.shipping_cost} onChange={event => patch('shipping_cost', event.target.value)} className={inputClass} /></label>
            <label className="text-sm text-gray-700 sm:col-span-3">Note interne<textarea maxLength={5000} value={draft.admin_notes} onChange={event => patch('admin_notes', event.target.value)} className={inputClass} rows={2} /></label>
          </fieldset>
            </div>
          </details>
          <div className="flex flex-wrap justify-end gap-5 rounded-lg bg-gray-50 p-4 text-sm"><span>Sous-total : <strong>{money(subtotal)}</strong></span>{Number(order?.promo_discount_amount) > 0 && <span>Code promo : −{money(Number(order.promo_discount_amount))}</span>}{Number(order?.tax_amount) > 0 && <span>Taxes : {money(Number(order.tax_amount))}</span>}<span>Total : <strong className="text-lg">{money(total)}</strong></span></div>
          {error && <p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        </div>
        <footer className="flex justify-end gap-3 border-t border-gray-200 px-4 py-4 sm:px-6"><button type="button" disabled={isSaving} onClick={close} className="rounded-md border px-4 py-2 text-sm font-semibold">Annuler</button><button type="submit" disabled={isSaving || locked || !draft.items.length} className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60">{isSaving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}Mettre à jour</button></footer>
      </form>}
    </div>
  </div>;
}
