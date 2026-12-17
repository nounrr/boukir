import { useAuth } from '../hooks/redux';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2, X } from 'lucide-react';
import { classifyPriceAnomalies, useCorrectPriceAnomalyMutation } from '../store/api/priceAnomaliesApi';
import type { CorrectablePriceField, PriceAnomalyRow } from '../store/api/priceAnomaliesApi';

const FIELDS: { field: CorrectablePriceField; label: string; costWholesale?: boolean }[] = [
  { field: 'prix_achat', label: 'Prix d’achat (PA)' },
  { field: 'cout_revient', label: 'Coût de revient', costWholesale: true },
  { field: 'prix_gros', label: 'Prix de gros', costWholesale: true },
  { field: 'prix_vente', label: 'Prix de vente 1 (PV1)' },
  { field: 'prix_vente_2', label: 'Prix de vente 2 (PV2, facultatif)' },
];
const toNumber = (value: string) => Number(value.trim().replace(',', '.'));
const amount = (value: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 }).format(value);

interface Props {
  row: PriceAnomalyRow;
  labels: Record<string, string>;
  canEditCostWholesale: boolean;
  onClose: () => void;
  onFixed: (row: PriceAnomalyRow) => void;
  onOpenFullForm: () => void;
}

/** Corrects the prices Stock shows for one anomaly line, then checks it again on the server. */
const PriceAnomalyCorrectionDialog: React.FC<Props> = ({ row, labels, canEditCostWholesale, onClose, onFixed, onOpenFullForm }) => {
  const isPDG = useAuth().user?.role === 'PDG';
  const fields = FIELDS.filter(entry => isPDG || entry.field !== 'prix_gros');
  const [values, setValues] = useState<Record<CorrectablePriceField, string>>(() => Object.fromEntries(
    fields.map(({ field }) => [field, String(row.prices[field] ?? 0)])) as Record<CorrectablePriceField, string>);
  const [error, setError] = useState('');
  const [remaining, setRemaining] = useState<string[] | null>(null);
  const [correct, { isLoading }] = useCorrectPriceAnomalyMutation();
  const firstInput = useRef<HTMLInputElement>(null);
  useEffect(() => { firstInput.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !isLoading) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isLoading, onClose]);

  const invalid = fields.filter(({ field }) => { const value = toNumber(values[field]); return values[field].trim() === '' || !Number.isFinite(value) || value < 0; });
  const preview = useMemo(() => {
    const read = (field: CorrectablePriceField) => (Number.isFinite(toNumber(values[field])) ? toNumber(values[field]) : 0);
    const pv2 = read('prix_vente_2');
    return classifyPriceAnomalies({ prix_achat: read('prix_achat'), cout_revient: read('cout_revient'), prix_gros: read('prix_gros'),
      prix_vente: read('prix_vente'), prix_vente_2: pv2, prix_vente_3: Math.round(pv2 * 0.97 * 1e6) / 1e6 });
  }, [values]);
  const changed = fields.filter(({ field }) => !invalid.some(item => item.field === field) && Math.abs(toNumber(values[field]) - Number(row.prices[field] ?? 0)) > 0.0000005);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(''); setRemaining(null);
    if (invalid.length) { setError(`Saisissez un nombre positif pour : ${invalid.map(item => item.label).join(', ')}.`); return; }
    if (!changed.length) { setError('Aucun prix n’a été modifié.'); return; }
    try {
      const result = await correct({ product_id: row.product_id, variant_id: row.variant_id,
        prices: Object.fromEntries(changed.map(({ field }) => [field, toNumber(values[field])])) }).unwrap();
      if (result.fixed) onFixed(row);
      else setRemaining(result.row?.reasons ?? []);
    } catch (caught) {
      const message = (caught as { data?: { message?: string } })?.data?.message;
      setError(message || 'Enregistrement impossible. Vérifiez la connexion puis réessayez.');
    }
  };

  const title = [row.designation, row.variant_name].filter(Boolean).join(' – ');
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={event => { if (event.target === event.currentTarget && !isLoading) onClose(); }}>
    <form role="dialog" aria-modal="true" aria-labelledby="price-correction-title" onSubmit={save} className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white shadow-xl">
      <div className="flex items-start justify-between gap-3 border-b border-gray-100 px-5 py-4">
        <div><h2 id="price-correction-title" className="text-lg font-semibold text-gray-900">Corriger les prix</h2>
          <p className="text-sm text-gray-700">{title}</p><p className="text-xs text-gray-500">Réf. {row.reference} · prix pour 1 {row.base_unit}</p></div>
        <button type="button" onClick={onClose} disabled={isLoading} aria-label="Fermer" className="rounded-lg p-2 text-gray-500 hover:bg-gray-100"><X size={18} /></button>
      </div>
      <div className="space-y-4 px-5 py-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map(({ field, label, costWholesale }, index) => {
            const locked = !!costWholesale && !canEditCostWholesale;
            const bad = invalid.some(item => item.field === field);
            return <label key={field} className="block text-sm font-medium text-gray-700">{label}
              <span className="mt-1 flex items-center rounded-lg border border-gray-300 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-200">
                <input ref={index === 0 ? firstInput : undefined} name={field} inputMode="decimal" autoComplete="off" value={values[field]} disabled={locked || isLoading}
                  aria-invalid={bad} onChange={event => { setValues(previous => ({ ...previous, [field]: event.target.value })); setError(''); setRemaining(null); }}
                  className="w-full rounded-lg px-3 py-2 text-right tabular-nums outline-none disabled:bg-gray-100 disabled:text-gray-500" />
                <span className="px-2 text-xs text-gray-500">DH</span>
              </span>
              {locked && <span className="mt-1 block text-xs font-normal text-gray-500">Autorisation « historique d’achat » requise.</span>}
            </label>;
          })}
          <p className="self-end text-xs text-gray-500">PV3 suit PV2 − 3 % : {amount(Math.round((Number.isFinite(toNumber(values.prix_vente_2)) ? toNumber(values.prix_vente_2) : 0) * 0.97 * 100) / 100)} DH</p>
        </div>
        <div aria-live="polite" className={`rounded-lg px-3 py-2 text-sm ${preview.length ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-900'}`}>
          {preview.length
            ? <><span className="font-semibold">Encore en anomalie :</span> {preview.map(code => labels[code] || code).join(', ')}</>
            : <span className="inline-flex items-center gap-1 font-semibold"><CheckCircle2 size={16} />Ces prix ne sont plus une anomalie.</span>}
        </div>
        <p className="text-xs text-gray-500">L’enregistrement met à jour la fiche{row.variant_id ? ' de la variante' : ''} et ses achats en stock (lots), là où la page Stock lit les prix. Le prix d’achat corrige le dernier achat et ceux sans prix.</p>
        {remaining && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">Enregistré, mais la ligne reste à vérifier : {remaining.map(code => labels[code] || code).join(', ')}.</p>}
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 px-5 py-4">
        <button type="button" onClick={onOpenFullForm} disabled={isLoading} className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline"><ExternalLink size={15} />Fiche complète du produit</button>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} disabled={isLoading} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">Annuler</button>
          <button type="submit" disabled={isLoading} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{isLoading && <Loader2 size={16} className="animate-spin" />}Enregistrer la correction</button>
        </div>
      </div>
    </form>
  </div>;
};
export default PriceAnomalyCorrectionDialog;
