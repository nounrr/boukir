import { formatDateTimeWithHour } from '../utils/dateUtils';
import { useEffect, useMemo, useState } from 'react';
import BonFormModal from './BonFormModal';
import { useEditEcommerceBonOrderMutation, useGetEcommerceBonOrderQuery, useGetEcommercePickupLocationsQuery } from '../store/api/bonsApi';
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
  const [error, setError] = useState('');
  const { data: pickups } = useGetEcommercePickupLocationsQuery();
  const [original, setOriginal] = useState<any>(null);
  useEffect(() => {
    if (order && !original && !isFetching) {
      setOriginal(order);
      setDraft(buildDraft(order));
    }
  }, [order, original, isFetching]);
  const initialValues = useMemo(() => original && ({
    id, type: 'Ecommerce', numero: original.order_number, date_creation: original.created_at,
    items: buildDraft(original).items.map((item: any) => ({
      ...item, designation: item.product_name, quantite: item.quantity, prix_unitaire: item.unit_price,
      unite: item.unit_name || item.base_unit, product_reference: item.reference || String(item.product_id),
    })),
  }), [original, id]);
  if (!draft) return <div role="dialog" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
    <div className="rounded bg-white p-6">{isError ? <button onClick={() => refetch()}>Impossible de charger le bon. Réessayer</button> : 'Chargement du bon…'}
      <button onClick={onClose} className="ml-4 text-blue-700">Fermer</button></div></div>;
  const locked = Boolean(order && (!['pending', 'confirmed', 'processing'].includes(order.status)));
  const lockedItems = locked || order?.payment_status === 'paid' || order?.payment_method === 'card' || Boolean(order?.remise_earned_at);
  const patch = (key: string, value: any) => setDraft((old: any) => ({ ...old, [key]: value }));
  const pickup = draft.delivery_method === 'pickup';
  const shipping = pickup ? 0 : Number(draft.shipping_cost || 0);
  const inputClass = 'mt-1 block w-full rounded-md border border-gray-300 bg-white px-2 py-2 text-sm text-gray-900 disabled:bg-gray-100';
  const header = <>
    {error && <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p>}
          {locked && <p role="alert" className="rounded bg-amber-50 p-3 text-sm text-amber-900">Ce bon est déjà en livraison ou clôturé.</p>}
          {lockedItems && !locked && <p className="rounded bg-blue-50 p-3 text-sm text-blue-900">Le paiement verrouille les articles et le total. Vous pouvez corriger les coordonnées et la note.</p>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
            <label className="block text-sm font-medium text-gray-700">Date et heure du bon<input readOnly value={formatDateTimeWithHour(order?.created_at || order?.updated_at)} className={`${inputClass} bg-gray-50`} /></label>
            <label className="block text-sm font-medium text-gray-700">Client<input required maxLength={255} value={draft.customer_name} disabled={isSaving || locked} onChange={event => patch('customer_name', event.target.value)} className={inputClass} /></label>
            <label className="block text-sm font-medium text-gray-700">Statut<input readOnly value={ecommerceStatusLabel(order?.status)} className={`${inputClass} bg-gray-50`} /></label>
          </div>
    <details className="rounded border p-3" open>
      <summary className="cursor-pointer text-sm font-semibold">Coordonnées, livraison et paiement</summary>
      <div className="mt-3 space-y-3">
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
            <label className="text-sm text-gray-700 sm:col-span-3">Note interne<textarea maxLength={5000} value={draft.admin_notes} onChange={event => patch('admin_notes', event.target.value)} className={inputClass} rows={2} /></label>
          </fieldset>
            </div>
          </details>
  </>;
  return <BonFormModal isOpen currentTab="Ecommerce" initialValues={initialValues}
    onClose={() => { if (!isSaving) onClose(); }}
    ecommerceMode={{
      title: 'Modifier un bon e-commerce ' + original.order_number, header, lockedItems, locked,
      deliveryRow: <label className="flex items-center justify-between gap-3 text-sm font-semibold">
        {pickup ? 'Retrait sur place' : 'Livraison'}
        <span><input aria-label="Frais de livraison" type="number" min="0" max="1000000" step="0.01"
          className="w-32 rounded border p-2 text-right" required disabled={lockedItems || pickup}
          value={pickup ? 0 : draft.shipping_cost} onChange={event => patch('shipping_cost', event.target.value)} /> DH</span>
      </label>,
      summary: rows => {
        const subtotal = round(rows.reduce((sum, row) => sum + round(row.quantite * row.prix_unitaire), 0));
        const total = round(subtotal + Number(original.tax_amount || 0) + shipping - Number(original.promo_discount_amount || 0));
        return <div className="flex flex-wrap justify-end gap-5 rounded-lg bg-gray-50 p-4 text-sm"><span>Sous-total : <strong>{money(subtotal)}</strong></span>{Number(order?.promo_discount_amount) > 0 && <span>Code promo : −{money(Number(order.promo_discount_amount))}</span>}{Number(order?.tax_amount) > 0 && <span>Taxes : {money(Number(order.tax_amount))}</span>}<span>Total : <strong className="text-lg">{money(total)}</strong></span></div>;
      },
      onSubmit: async rows => {
        setError('');
        const items = rows.map(row => {
          const old = draft.items.find((item: any) => item.order_item_id === row.order_item_id);
          const retained = old && ['product_id', 'variant_id', 'unit_id'].every(key => Number(old[key] || 0) === Number(row[key] || 0));
          return {
            order_item_id: retained ? old.order_item_id : null, product_id: Number(row.product_id),
            variant_id: Number(row.variant_id) || null, unit_id: Number(row.unit_id) || null,
            quantity: row.quantite, unit_price: row.prix_unitaire, is_indisponible: !!row.is_indisponible,
          };
        });
        try {
          if (!lockedItems && (!items.length || items.some((item, i) => !item.product_id || !(item.quantity > 0) ||
            rows[i].missingPrice || !(item.unit_price >= 0)))) throw new Error('Vérifiez les produits, quantités et prix.');
          await save({ id, data: { ...draft, shipping_cost: shipping, items: lockedItems ? draft.items : items } }).unwrap();
          onSaved();
        } catch (failure: any) {
          const message = failure?.data?.message || failure?.message || 'Impossible d’enregistrer le bon.';
          setError(message);
          throw failure;
        }
      },
    }} />;
}
