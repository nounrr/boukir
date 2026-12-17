import { useAuth } from '../hooks/redux';
import { canPerformOperation } from '../utils/operationPermissions';
import { useState } from 'react';
import { useCreateChargePaymentMutation, useDeleteChargePaymentMutation, useGetChargePaymentsQuery } from '../store/api/chargePaymentsApi';
import { showConfirmation, showError, showSuccess } from '../utils/notifications';

export default function ChargePaymentsModal({ bon, onClose, onUpdated }: { bon: any; onClose: () => void; onUpdated: () => void }) {
  const { user } = useAuth();
  const { data: payments = [], isFetching, isError } = useGetChargePaymentsQuery(Number(bon.id));
  const [create, { isLoading: creating }] = useCreateChargePaymentMutation();
  const [remove, { isLoading: deleting }] = useDeleteChargePaymentMutation();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(() => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [mode, setMode] = useState('');
  const [note, setNote] = useState('');
  const paid = payments.reduce((sum, p) => sum + Number(p.montant), 0);
  const remaining = Math.max(0, Math.round((Number(bon.montant_total) - paid) * 100) / 100);
  const busy = creating || deleting;
  const cancelled = String(bon.statut).toLowerCase().startsWith('annul');
  const money = (value: number) => value.toLocaleString('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="charge-payments-title">
    <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl">
      <div className="mb-4 flex justify-between gap-4">
        <div><h2 id="charge-payments-title" className="text-lg font-semibold">Paiements de la charge</h2><p className="text-sm text-gray-500">{bon.numero || `CHG${bon.id}`} · {bon.client_nom}</p></div>
        <button type="button" aria-label="Fermer" onClick={onClose} disabled={busy} className="rounded px-3 py-1 hover:bg-gray-100">✕</button>
      </div>
      {isError ? <p role="alert" className="text-red-600">Impossible de charger les paiements.</p> : isFetching ? <p role="status">Chargement des paiements…</p> : <>
        <div className="mb-4 grid grid-cols-3 gap-2 rounded-lg bg-rose-50 p-3 text-sm">
          <div>Total<p className="font-semibold">{money(Number(bon.montant_total))} DH</p></div>
          <div>Payé<p className="font-semibold">{money(paid)} DH</p></div>
          <div>Reste à payer<p className="font-semibold text-rose-700">{money(remaining)} DH</p></div>
        </div>
        {remaining > 0 && !cancelled && canPerformOperation(user, 'charge_regler') && <form className="mb-5 grid gap-3 sm:grid-cols-2" onSubmit={async event => {
          event.preventDefault();
          if (busy) return;
          try {
            const value = Number(amount.replace(',', '.'));
            if (!Number.isFinite(value) || value <= 0 || value > remaining) { showError('Le montant doit être positif et ne pas dépasser le reste.'); return; }
            const result = await create({ id: Number(bon.id), montant: value, date_paiement: date.replace('T', ' ') + ':00', mode_paiement: mode, note }).unwrap();
            setAmount(''); setNote(''); onUpdated();
            showSuccess(Number(result.bon.reste) === 0 ? 'Charge réglée. Elle figure maintenant dans les charges payées.' : 'Paiement enregistré.');
          } catch (error: any) { showError(error?.data?.message || 'Erreur lors du paiement.'); }
        }}>
          <label className="text-sm">Montant (DH)<input required inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} className="mt-1 w-full rounded border p-2" /></label>
          <label className="text-sm">Date de paiement<input required type="datetime-local" value={date} onChange={e => setDate(e.target.value)} className="mt-1 w-full rounded border p-2" /></label>
          <label className="text-sm">Mode de paiement<select required value={mode} onChange={e => setMode(e.target.value)} className="mt-1 w-full rounded border p-2"><option value="">Choisir un mode</option>{['Espèces', 'Virement', 'TPE'].map(m => <option key={m}>{m}</option>)}</select></label>
          <label className="text-sm">Note<input value={note} onChange={e => setNote(e.target.value)} className="mt-1 w-full rounded border p-2" /></label>
          <button disabled={busy} className="rounded bg-rose-600 px-4 py-2 text-white disabled:opacity-50">Enregistrer le paiement</button>
        </form>}
        <h3 className="mb-2 font-medium">Historique des paiements</h3>
        {!payments.length && <p className="text-sm text-gray-500">Aucun paiement enregistré.</p>}
        <ul className="divide-y">{payments.map(payment => <li key={payment.id} className="flex items-center justify-between gap-3 py-3 text-sm">
          <div><strong>{money(Number(payment.montant))} DH</strong> · {payment.mode_paiement}<p className="text-gray-500">{new Date(payment.date_paiement).toLocaleString('fr-MA')}</p>{payment.note && <p>{payment.note}</p>}</div>
          {canPerformOperation(user, 'charge_paiement_supprimer') && <button disabled={busy} className="text-red-600 disabled:opacity-50" onClick={async () => {
            const answer = await showConfirmation('Supprimer ce paiement ?', 'Le reste à payer sera recalculé.');
            if (!answer.isConfirmed) return;
            try { await remove({ id: Number(bon.id), paymentId: Number(payment.id) }).unwrap(); onUpdated(); showSuccess('Paiement supprimé.'); }
            catch (error: any) { showError(error?.data?.message || 'Suppression impossible.'); }
          }}>Supprimer</button>}
        </li>)}</ul>
      </>}
    </div>
  </div>;
}
