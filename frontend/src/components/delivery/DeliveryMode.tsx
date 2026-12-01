import { useEffect, useState } from 'react';
import { Package, Truck } from 'lucide-react';
import type { DeliveryMode, DeliveryModeChoice } from '../../store/api/deliveryRunsApi';

/** How a bon reaches its customer, as a small label: "Livraison Boukir" or "Expédition · CTM". */
export function DeliveryModeBadge({ mode, carrier }: { mode?: DeliveryMode | null; carrier?: string | null }) {
  if (mode === 'shipping') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[11px] font-medium text-violet-800">
        <Package size={11} aria-hidden />
        Expédition{carrier ? ` · ${carrier}` : ''}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-800">
      <Truck size={11} aria-hidden />
      Livraison Boukir
    </span>
  );
}

/** Choose the mode of one bon: our truck (the customer follows it live) or a carrier, with the carrier's name. */
export function DeliveryModeFields({ value, onChange, label, disabled, saveCarrierOnBlur }: { value: DeliveryModeChoice; onChange: (v: DeliveryModeChoice) => void; label: string; disabled?: boolean; saveCarrierOnBlur?: boolean }) {
  // When each change is saved at once, the carrier's name is sent when the field is left, not at each letter.
  const [draft, setDraft] = useState(value.carrier ?? '');
  useEffect(() => setDraft(value.carrier ?? ''), [value.carrier]);
  const commit = () => {
    if ((draft.trim() || null) !== (value.carrier ?? null)) onChange({ delivery_mode: 'shipping', carrier: draft.trim() || null });
  };
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <select
        aria-label={`Mode de livraison de ${label}`}
        className="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
        value={value.delivery_mode}
        disabled={disabled}
        onChange={(e) => onChange({ delivery_mode: e.target.value as DeliveryMode, carrier: e.target.value === 'shipping' ? value.carrier : null })}
      >
        <option value="own">Livraison par nous</option>
        <option value="shipping">Expédition (transporteur)</option>
      </select>
      {value.delivery_mode === 'shipping' && (
        <input
          aria-label={`Transporteur de ${label}`}
          className="w-32 rounded border border-slate-300 px-1.5 py-1 text-xs"
          placeholder="Transporteur (CTM…)"
          maxLength={100}
          value={saveCarrierOnBlur ? draft : value.carrier ?? ''}
          disabled={disabled}
          onChange={(e) => (saveCarrierOnBlur ? setDraft(e.target.value) : onChange({ delivery_mode: 'shipping', carrier: e.target.value || null }))}
          onBlur={saveCarrierOnBlur ? commit : undefined}
          onKeyDown={saveCarrierOnBlur ? (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } } : undefined}
        />
      )}
    </span>
  );
}
