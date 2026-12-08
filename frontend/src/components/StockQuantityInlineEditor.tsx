import React, { useEffect, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useAdjustProductStockMutation } from '../store/api/productsApi';
import { showError, showSuccess } from '../utils/notifications';

// Double-click on a quantity in the Stock table: type the real stock in the unit
// shown on the row, Enter (or leaving the field) applies it at once, Escape cancels.
// The server puts the difference on the article's latest lot and logs it.
interface Props {
  productId: number;
  variantId: number | null;
  name: string;
  /** Stock shown on the row, in base units. */
  currentBase: number;
  /** product_units.id of the unit shown on the row, null for the base unit. */
  unitId: number | null;
  /** Base units per unit shown on the row. */
  factor: number;
  unitLabel: string;
  onClose: () => void;
}

export const INLINE_STOCK_MOTIF = 'Modification directe (tableau Stock)';
const fmt = (value: number) => (Number.isFinite(value) ? value : 0).toLocaleString('fr-FR', { maximumFractionDigits: 4 });
const plain = (value: number) => String(Number((Number.isFinite(value) ? value : 0).toFixed(6)));

const StockQuantityInlineEditor: React.FC<Props> = ({
  productId, variantId, name, currentBase, unitId, factor, unitLabel, onClose,
}) => {
  const [adjustStock, { isLoading }] = useAdjustProductStockMutation();
  const safeFactor = factor > 0 ? factor : 1;
  const initial = plain(currentBase / safeFactor);
  const [value, setValue] = useState(initial);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const parse = () => {
    const raw = value.trim().replace(/\s/g, '').replace(',', '.');
    if (raw === '') return { empty: true, typed: NaN };
    return { empty: false, typed: Number(raw) };
  };

  const commit = async (fromBlur: boolean) => {
    if (busyRef.current) return;
    const { empty, typed } = parse();
    if (empty) { onClose(); return; }
    if (!Number.isFinite(typed) || typed < 0) {
      if (fromBlur) { onClose(); return; }
      setError('Nombre positif ou zéro');
      inputRef.current?.select();
      return;
    }
    if (Math.abs(typed * safeFactor - currentBase) <= 1e-9 || plain(typed) === initial) { onClose(); return; }

    busyRef.current = true;
    setError('');
    try {
      const result = await adjustStock({
        id: productId,
        variant_id: variantId,
        unit_id: unitId,
        quantite: typed,
        motif: INLINE_STOCK_MOTIF,
        expected_current: currentBase,
      }).unwrap();
      showSuccess(`Stock de ${name} : ${fmt(result.avant / safeFactor)} → ${fmt(result.apres / safeFactor)} ${unitLabel}`);
      onClose();
    } catch (err: any) {
      busyRef.current = false;
      const current = Number(err?.data?.current);
      if (err?.status === 409 && Number.isFinite(current)) {
        // Someone sold or received this article meanwhile: the table reloads with the new stock.
        showError(`Le stock de ${name} a changé entre-temps (maintenant ${fmt(current / safeFactor)} ${unitLabel}). Rien n'a été modifié : vérifiez et recommencez.`);
        onClose();
        return;
      }
      const message = err?.data?.message || 'La modification du stock a échoué';
      if (fromBlur) { showError(message); onClose(); return; }
      setError(message);
      inputRef.current?.focus();
    }
  };

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <span className="inline-flex items-center gap-1.5">
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          disabled={isLoading}
          aria-label={`Nouvelle quantité en stock de ${name} (${unitLabel})`}
          aria-invalid={!!error}
          onChange={(event) => { setValue(event.target.value); setError(''); }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); void commit(false); }
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
          }}
          onBlur={() => { void commit(true); }}
          onDoubleClick={(event) => event.stopPropagation()}
          className={`w-24 rounded-md border px-2 py-1 text-sm tabular-nums focus:ring-2 ${error ? 'border-red-400 focus:border-red-500 focus:ring-red-500' : 'border-blue-400 focus:border-blue-500 focus:ring-blue-500'} disabled:bg-gray-100`}
        />
        <span className="text-xs text-gray-500">{unitLabel}</span>
        {isLoading && <LoaderCircle size={14} className="animate-spin text-blue-600" aria-label="Enregistrement…" />}
      </span>
      {error
        ? <span className="text-[11px] font-medium text-red-700" role="alert">{error}</span>
        : <span className="text-[11px] text-gray-500">Entrée = appliquer · Échap = annuler</span>}
    </span>
  );
};

export default StockQuantityInlineEditor;
