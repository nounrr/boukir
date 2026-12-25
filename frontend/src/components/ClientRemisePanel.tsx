import { useState } from 'react';
import jsPDF from 'jspdf';
import { useGetContactRemiseSettlementsQuery, useWithdrawContactRemiseMutation } from '../store/api/remisesApi';

const money = (amount: number) => Number(amount).toFixed(2) + ' DH';
const active = (status: string) => ['Validé', 'En attente'].includes(status);
const LABELS = {
  sortie: 'Sortie remise (espèces)', paiement: 'Paiement par remise', bon_remise: 'Bon remise',
  bon_sortie: 'Remise acquise (bon sortie)', bon_comptant: 'Remise acquise (bon comptant)', ecommerce: 'Remise acquise (e-commerce)',
};
const localDateTime = () => {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
};

export default function ClientRemisePanel({ contactId, clientName = '', canWithdraw = false, history = false, from = '', to = '', onPay }: {
  contactId: number; clientName?: string; canWithdraw?: boolean; history?: boolean; from?: string; to?: string;
  onPay?: (accountId: number | null) => void;
}) {
  const { data, isFetching, isError, refetch } = useGetContactRemiseSettlementsQuery(contactId, { refetchOnMountOrArgChange: true });
  const [withdraw, saving] = useWithdrawContactRemiseMutation();
  const [open, setOpen] = useState(false), [error, setError] = useState(''), [page, setPage] = useState(1);
  const [showEarned, setShowEarned] = useState(false);
  if (isError) return <div role="alert" className="rounded border border-red-200 p-3 text-sm text-red-700">
    Solde remise indisponible. <button type="button" onClick={() => refetch()} className="underline">Réessayer</button>
  </div>;
  if (!data) return <p role="status" className="p-3 text-sm">Chargement du solde de remise…</p>;
  // Solde après chaque opération, calculé sur l'historique entier avant tout filtre.
  const balances = new Map<number | string, number>();
  [...data.history].reverse().reduce((sum, row) => {
    balances.set(row.id, sum + row.delta);
    return sum + row.delta;
  }, 0);
  const rows = data.history.filter(row => (showEarned || ['sortie', 'paiement'].includes(row.operation) || row.delta < 0) && (!from || row.date_paiement.slice(0, 10) >= from) && (!to || row.date_paiement.slice(0, 10) <= to));
  const pages = Math.max(1, Math.ceil(rows.length / 20)), currentPage = Math.min(page, pages);
  return <section className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
    <div className="flex flex-wrap gap-x-6 gap-y-2">
      <span>Remise acquise <strong>{money(data.earned_total)}</strong></span>
      <span>Utilisée / versée <strong>{money(data.used_total)}</strong></span>
      <span>Remise restante <strong>{money(data.available_total)}</strong></span>
    </div>
    <div className="flex flex-wrap gap-2">
      {onPay && <button type="button" disabled={isFetching || data.available_total <= 0} onClick={() => onPay(data.account_id)}
        className="rounded bg-amber-800 px-3 py-2 text-white disabled:opacity-50">Payer par remise</button>}
      {canWithdraw && <button type="button" disabled={isFetching || data.available_total <= 0} onClick={() => { setOpen(true); setError(''); }}
        className="rounded bg-amber-800 px-3 py-2 text-white disabled:opacity-50">Sortie remise</button>}
      {isFetching && <span role="status">Actualisation…</span>}
    </div>
    {open && <form className="space-y-3 rounded border border-amber-300 bg-white p-3" onSubmit={async event => {
      event.preventDefault();
      if (saving.isLoading) return;
      const fields = new FormData(event.currentTarget);
      setError('');
      try {
        await withdraw({ montant: Number(fields.get('montant')), openedAt: String(fields.get('date')).replace('T', ' ') + ':00',
          note: String(fields.get('note') || ''), remiseTargetId: data.account_id ?? contactId,
          remiseTargetType: data.account_id ? 'client_remise' : 'direct_client' }).unwrap();
        setOpen(false);
      } catch (e: any) { setError(e?.data?.message || 'Impossible d’enregistrer la sortie remise.'); }
    }}>
      <p>Versement en espèces au client, déduit du fond de caisse et du solde de remise.</p>
      <fieldset disabled={saving.isLoading} className="flex flex-wrap gap-3">
        <label>Montant (DH)<input name="montant" aria-label="Montant sortie remise" type="number" required min="0.01" max={data.available_total} step="0.01" className="block rounded border p-2" /></label>
        <label>Date du versement<input name="date" type="datetime-local" required defaultValue={localDateTime()} className="block rounded border p-2" /></label>
        <label>Note<input name="note" maxLength={255} className="block rounded border p-2" /></label>
      </fieldset>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button disabled={saving.isLoading} className="rounded bg-amber-800 px-3 py-2 text-white">{saving.isLoading ? 'Enregistrement…' : 'Confirmer le versement'}</button>
      <button type="button" disabled={saving.isLoading} onClick={() => setOpen(false)} className="ml-3 underline">Annuler</button>
    </form>}
    {history && <div className="overflow-x-auto">
      <label className="mb-2 inline-flex items-center gap-2">
        <input type="checkbox" checked={showEarned} onChange={event => { setShowEarned(event.target.checked); setPage(1); }} />
        Afficher aussi les remises acquises
      </label>
      <table className="w-full bg-white text-left"><thead><tr>{['Bon', 'Date', 'Opération', 'Montant', 'Solde remise', 'Statut', 'Note', ''].map((h, i) => <th key={i} className="p-2">{h}</th>)}</tr></thead>
        <tbody>{rows.slice((currentPage - 1) * 20, currentPage * 20).map(row => <tr key={row.id} className="border-t">
          <td className="p-2">{row.bon_numero}</td><td className="p-2 whitespace-nowrap">{row.date_paiement.replace('T', ' ').slice(0, 16)}</td>
          <td className="p-2">{LABELS[row.operation]}</td>
          <td className="p-2 whitespace-nowrap">{row.delta < 0 ? '−' : row.delta > 0 ? '+' : ''}{money(row.montant_total)}</td>
          <td className="p-2 whitespace-nowrap">{money(balances.get(row.id) ?? 0)}</td><td className="p-2">{row.statut}</td><td className="p-2">{row.designation}</td>
          <td className="p-2">{row.operation === 'sortie' && active(row.statut) && <button type="button" className="underline" onClick={() => {
            const pdf = new jsPDF();
            pdf.setFontSize(20); pdf.text('Bon de remise ' + row.bon_numero, 20, 25);
            pdf.setFontSize(12);
            pdf.text(['Client ' + clientName, 'Date ' + row.date_paiement.replace('T', ' ').slice(0, 16),
              'Montant ' + money(row.montant_total), 'Versement en espèces', 'Établi par ' + (row.created_by_name || '')], 20, 45);
            if (row.designation) pdf.text(pdf.splitTextToSize(row.designation, 170), 20, 85);
            pdf.text('Signature du bénéficiaire', 20, 120);
            pdf.save('bon-remise-' + row.bon_numero + '.pdf');
          }}>Bon PDF</button>}</td>
        </tr>)}</tbody>
      </table>
      {!rows.length && <p className="p-4">Aucune remise sur cette période.</p>}
      <div className="mt-3 flex items-center justify-end gap-3">
        <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Précédent</button>
        <span>{currentPage} / {pages}</span>
        <button type="button" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>Suivant</button>
      </div>
    </div>}
  </section>;
}
