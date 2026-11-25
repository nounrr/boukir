import { calculateSalePrice3 } from '../../../shared/salePrice3.js';
import SalePublicationCheckbox from '../components/SalePublicationCheckbox';
import { salePublicationChoices } from '../utils/salePricePublication';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, ArrowRight, Check, CheckCircle2, ChevronLeft, ChevronRight, CircleDollarSign, Clock, Eraser, ImageOff, Loader2, RefreshCw, RotateCcw, Search, Send, Sparkles, Wand2, X } from 'lucide-react';
import { type HistoricalSalePrice, type SalePriceCorrectionRequest, type SalePriceCorrectionRow, type SalePriceSource, type WebPriceGroup, type WebSalePriceResult, type WebSearchContextSize, useDecideSalePriceCorrectionRequestsMutation, useGetSalePriceCorrectionAccessQuery, useGetSalePriceCorrectionRequestsQuery, useGetSalePriceCorrectionsQuery, useResearchSalePricesMutation, useResetSalePriceCorrectionsMutation, useUpdateSalePriceCorrectionsMutation } from '../store/api/productsApi';
import { useGetCategoriesQuery } from '../store/api/categoriesApi';
import { showConfirmation, showError, showSuccess } from '../utils/notifications';
import { toBackendUrl } from '../utils/url';
import { isCustomPriceChoice, salePriceCorrectionAction, type SalePriceChoice as Choice } from '../utils/salePriceChoice';

type CorrectionTab = 'pending' | 'validation' | 'processed' | 'typos';
type RowFilter = 'all' | 'todo' | 'ready';
type WebFilter = 'all' | 'no_info' | 'found' | 'near_10';
type Side = 'pv1' | 'pv2';
type Tone = 'indigo' | 'amber';
// `keep` est un choix explicite, distinct d'un prix qui vaudrait la même chose que l'actuel.
type Decision = { pv1?: Choice; pv2?: Choice };

const KEEP: Choice = { kind: 'keep' };
const money = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatUsdCost = (value: number) => `${value.toFixed(9).replace(/0+$/, '').replace(/\.$/, '')} $`;
const quantity = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const rowKey = (row: Pick<SalePriceCorrectionRow, 'product_id' | 'variant_id'>) => `${row.product_id}:${row.variant_id ?? 'base'}`;
const samePrice = (a: number, b: number) => Math.abs(Number(a) - Number(b)) < 0.005;
const webPriceGroups = (result?: WebSalePriceResult) => [...(result?.market ?? []), ...(result?.ingco ?? [])];
const hasWebPrice = (result?: WebSalePriceResult) => webPriceGroups(result).length > 0;
const hasNearbyWebPrice = (row: SalePriceCorrectionRow, result?: WebSalePriceResult) =>
  webPriceGroups(result).some((group) => Math.abs(row.current_prix_vente - group.price) <= 10);
const sourceLabels: Record<SalePriceSource, string> = { snapshot: 'Snapshot FIFO', variant: 'Catalogue variante', product: 'Catalogue produit' };
const resolvePrice = (choice: Choice | undefined, current: number) => (!choice ? null : choice.kind === 'keep' ? current : choice.value);
const isReady = (decision?: Decision) => Boolean(decision?.pv1 && decision?.pv2);
const isStarted = (decision?: Decision) => Boolean(decision?.pv1 || decision?.pv2);
const correctedAt = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const formatCorrectedAt = (value: string | null) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : correctedAt.format(date);
};
// PV1 = 1·2·3, PV2 = 4·5·6, 0 = garder les deux.
const PAGE_SIZES = [10, 20, 30, 50, 100] as const;
const PV1_KEYS = ['1', '2', '3'] as const;
const PV2_KEYS = ['4', '5', '6'] as const;

const Kbd: React.FC<{ children: React.ReactNode; muted?: boolean }> = ({ children, muted }) => (
  <kbd className={`inline-flex h-4 min-w-[1rem] items-center justify-center rounded border px-1 font-sans text-[10px] font-bold leading-none ${muted ? 'border-stone-300 bg-stone-100 text-stone-500' : 'border-stone-300 bg-white text-stone-600'}`}>{children}</kbd>
);

const ProductImageThumbnail: React.FC<{ url: string | null; alt: string; size: 'sm' | 'md' }> = ({ url, alt, size }) => {
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const imageUrl = url ? toBackendUrl(url) : null;
  const maxW = 420;
  const maxH = 320;
  const pad = 16;
  const left = pointer && typeof window !== 'undefined' ? Math.max(pad, Math.min(pointer.x + 18, window.innerWidth - maxW - pad)) : 0;
  const top = pointer && typeof window !== 'undefined' ? Math.max(pad, Math.min(pointer.y + 18, window.innerHeight - maxH - pad)) : 0;

  return (
    <>
      <div
        className={`flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-stone-200 bg-stone-100 ${size === 'md' ? 'h-12 w-12' : 'h-10 w-10'}`}
        onMouseEnter={(event) => { if (imageUrl) setPointer({ x: event.clientX, y: event.clientY }); }}
        onMouseMove={(event) => { if (imageUrl) setPointer({ x: event.clientX, y: event.clientY }); }}
        onMouseLeave={() => setPointer(null)}
      >
        {imageUrl ? <img src={imageUrl} alt={alt} loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <ImageOff className="h-5 w-5 text-stone-400" />}
      </div>
      {pointer && imageUrl && typeof document !== 'undefined' && createPortal(
        <div className="pointer-events-none fixed z-[9999]" style={{ left, top, maxWidth: maxW, maxHeight: maxH }}>
          <div className="h-fit w-fit max-h-[320px] max-w-[420px] overflow-hidden rounded-lg border border-gray-200 bg-white p-2 shadow-2xl">
            <img src={imageUrl} alt={alt} className="block max-h-[304px] max-w-full bg-white object-contain" />
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

const PriceCandidate = React.memo<{ candidate: HistoricalSalePrice; shortcut: string; selected: boolean; tone: Tone; disabled?: boolean; onSelect: () => void }>(({ candidate, shortcut, selected, tone, disabled, onSelect }) => {
  const active = tone === 'indigo' ? 'border-indigo-500 bg-indigo-50 text-indigo-950 ring-indigo-200' : 'border-amber-500 bg-amber-50 text-amber-950 ring-amber-200';
  const dot = tone === 'indigo' ? 'border-indigo-600 bg-indigo-600' : 'border-amber-600 bg-amber-500';
  return (
    <button
      type="button" role="radio" aria-checked={selected} disabled={disabled} onClick={onSelect}
      className={`group flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 disabled:cursor-default disabled:opacity-60 ${selected ? `${active} ring-2` : 'border-stone-200 bg-white text-stone-700 hover:border-stone-400 hover:bg-stone-50'}`}
    >
      <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${selected ? dot : 'border-stone-300 bg-white'}`}>{selected ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}</span>
      <span className="min-w-0 flex-1">
        <span className="block whitespace-nowrap text-sm font-bold tabular-nums">{money.format(candidate.price)} DH</span>
        <span className="block text-[10px] text-stone-500">{candidate.usage_count} vente{candidate.usage_count > 1 ? 's' : ''} · qté {quantity.format(candidate.quantity_sold)}</span>
      </span>
      <Kbd muted={!selected}>{shortcut}</Kbd>
    </button>
  );
});
PriceCandidate.displayName = 'PriceCandidate';

const KeepOption = React.memo<{ selected: boolean; disabled?: boolean; value: number; onSelect: () => void }>(({ selected, disabled, value, onSelect }) => (
  <button
    type="button" role="radio" aria-checked={selected} disabled={disabled} onClick={onSelect}
    className={`flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 disabled:cursor-default disabled:opacity-60 ${selected ? 'border-emerald-500 bg-emerald-50 text-emerald-950 ring-2 ring-emerald-200' : 'border-dashed border-stone-300 bg-white text-stone-600 hover:border-emerald-400 hover:bg-emerald-50/60'}`}
  >
    <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${selected ? 'border-emerald-600 bg-emerald-600' : 'border-stone-300 bg-white'}`}>{selected ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}</span>
    <span className="min-w-0 flex-1">
      <span className="block whitespace-nowrap text-sm font-bold tabular-nums">{money.format(value)} DH</span>
      <span className="block text-[10px] font-semibold uppercase tracking-wide text-stone-500">Garder l’actuel</span>
    </span>
  </button>
));
KeepOption.displayName = 'KeepOption';

const CustomPriceOption = React.memo<{
  selected: boolean;
  disabled?: boolean;
  tone: Tone;
  value?: number;
  onSelect: (value: number) => void;
  onClear: () => void;
}>(({ selected, disabled, tone, value, onSelect, onClear }) => {
  const [rawValue, setRawValue] = useState(() => (selected && value !== undefined ? String(value) : ''));
  const active = tone === 'indigo'
    ? 'border-indigo-500 bg-indigo-50 text-indigo-950 ring-indigo-200'
    : 'border-amber-500 bg-amber-50 text-amber-950 ring-amber-200';
  const dot = tone === 'indigo' ? 'border-indigo-600 bg-indigo-600' : 'border-amber-600 bg-amber-500';
  const inputFocus = tone === 'indigo'
    ? 'focus:border-indigo-500 focus:ring-indigo-500'
    : 'focus:border-amber-500 focus:ring-amber-500';

  useEffect(() => {
    if (!selected) setRawValue('');
    else if (value !== undefined) setRawValue((current) => Number(current.replace(',', '.')) === value ? current : String(value));
  }, [selected, value]);

  const updateValue = (nextRawValue: string) => {
    if (!/^\d*(?:[.,]\d*)?$/.test(nextRawValue)) return;
    setRawValue(nextRawValue);
    if (!nextRawValue.trim()) {
      onClear();
      return;
    }
    const parsed = Number(nextRawValue.replace(',', '.'));
    if (Number.isFinite(parsed) && parsed >= 0) onSelect(parsed);
  };

  return (
    <div className={`rounded-lg border px-2 py-2 transition ${selected ? `${active} ring-2` : 'border-dashed border-stone-300 bg-white text-stone-700'}`}>
      <div className="mb-1.5 flex items-center gap-2">
        <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${selected ? dot : 'border-stone-300 bg-white'}`}>
          {selected ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}
        </span>
        <span className="text-[10px] font-bold uppercase tracking-wide text-stone-500">Autre prix</span>
      </div>
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          inputMode="decimal"
          value={rawValue}
          disabled={disabled}
          onChange={(event) => updateValue(event.target.value)}
          placeholder="Saisir votre prix"
          aria-label="Saisir un autre prix de vente"
          className={`h-8 min-w-0 flex-1 rounded-md border-stone-300 bg-white px-2 text-sm font-bold tabular-nums text-stone-900 placeholder:text-xs placeholder:font-normal focus:ring-1 disabled:cursor-default disabled:opacity-60 ${inputFocus}`}
        />
        <span className="text-xs font-semibold text-stone-500">DH</span>
      </div>
    </div>
  );
});
CustomPriceOption.displayName = 'CustomPriceOption';

const CurrentPrice = React.memo<{ value: number; source: SalePriceSource }>(({ value, source }) => (
  <div>
    <span className="block text-base font-bold tabular-nums text-stone-900">{money.format(value)} <span className="text-xs font-medium text-stone-400">DH</span></span>
    <span className="mt-1 inline-flex rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10px] font-medium text-stone-500">{sourceLabels[source]}</span>
  </div>
));
CurrentPrice.displayName = 'CurrentPrice';

const ChoiceColumn: React.FC<{ label: string; tone: Tone; current: number; choice?: Choice; candidates: HistoricalSalePrice[]; shortcuts: readonly string[]; disabled: boolean; onSelect: (choice?: Choice) => void }> = ({ label, tone, current, choice, candidates, shortcuts, disabled, onSelect }) => {
  const customSelected = isCustomPriceChoice(choice, candidates);
  return (
    <div role="radiogroup" aria-label={label} className="space-y-1.5">
      <KeepOption value={current} selected={choice?.kind === 'keep'} disabled={disabled} onSelect={() => onSelect(KEEP)} />
      {candidates.length ? candidates.map((candidate, index) => (
        <PriceCandidate
          key={candidate.price} candidate={candidate} tone={tone} shortcut={shortcuts[index] ?? '·'} disabled={disabled}
          selected={!customSelected && choice?.kind === 'price' && samePrice(choice.value, candidate.price)}
          onSelect={() => onSelect({ kind: 'price', value: candidate.price })}
        />
      )) : <p className="px-1 text-[11px] leading-4 text-stone-400">Aucune vente exploitable.</p>}
      <CustomPriceOption
        tone={tone}
        selected={customSelected}
        value={customSelected && choice?.kind === 'price' ? choice.value : undefined}
        disabled={disabled}
        onSelect={(value) => onSelect({ kind: 'price', value, custom: true })}
        onClear={() => onSelect(undefined)}
      />
    </div>
  );
};

type CorrectionRowProps = {
  row: SalePriceCorrectionRow;
  published: boolean;
  publicationDisabled: boolean;
  onPublicationChange: (value: boolean) => void;
  index: number;
  decision?: Decision;
  applyToAllVariants: boolean;
  coveredByGroup: boolean;
  focused: boolean;
  checked: boolean;
  readOnly: boolean;
  saving: boolean;
  webResult?: WebSalePriceResult;
  onSelect: (key: string, side: Side, choice?: Choice) => void;
  onKeepBoth: (key: string) => void;
  onClear: (key: string) => void;
  onToggleApplyToAllVariants: (key: string) => void;
  onFocus: (key: string) => void;
  onToggleCheck: (key: string, index: number, shiftKey: boolean) => void;
  registerRow: (key: string, element: HTMLTableRowElement | null) => void;
};

/** Dernier prix d'achat connu : le repere de marge quand on arbitre un prix de vente. */
const LastPurchase = React.memo<{ price: number | null; at: string | null }>(({ price, at }) => {
  if (price === null) {
    return <p className="text-xs font-medium text-stone-400">Jamais acheté</p>;
  }
  const date = formatCorrectedAt(at);
  return (
    <div>
      <p className="whitespace-nowrap text-sm font-bold tabular-nums text-stone-900">{money.format(price)} DH</p>
      <p className="mt-0.5 text-[10px] text-stone-500">{date ? `le ${date}` : 'dernier achat'}</p>
    </div>
  );
});
LastPurchase.displayName = 'LastPurchase';

const WebPrices: React.FC<{ groups?: WebPriceGroup[]; error?: string }> = ({ groups, error }) => {
  if (error) return <span className="text-xs text-red-700" title={error}>Recherche échouée</span>;
  if (!groups) return <span className="text-xs text-stone-400">Non recherché</span>;
  if (!groups.length) return <span className="text-xs text-stone-400">Aucun prix vérifié</span>;
  return <div className="space-y-2">{groups.map((group) => <div key={group.price} className="rounded-lg border border-stone-200 bg-white p-2">
    <p className="font-bold tabular-nums text-stone-900">{money.format(group.price)} DH <span className="text-xs font-medium text-stone-500">· {group.count} occurrence{group.count > 1 ? 's' : ''}</span></p>
    <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1">{group.sources.map((source) => <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer" title={source.title} className="max-w-[170px] truncate text-[11px] text-indigo-700 underline">{source.site}</a>)}</div>
  </div>)}</div>;
};

const CorrectionRow = React.memo<CorrectionRowProps>(({ row, published, publicationDisabled, onPublicationChange, index, decision, applyToAllVariants, coveredByGroup, focused, checked, readOnly, saving, webResult, onSelect, onKeepBoth, onClear, onToggleApplyToAllVariants, onFocus, onToggleCheck, registerRow }) => {
  const key = rowKey(row);
  const pv1 = resolvePrice(decision?.pv1, row.current_prix_vente);
  const pv2 = resolvePrice(decision?.pv2, row.current_prix_vente_2);
  const ready = pv1 !== null && pv2 !== null;
  const changed = ready && salePriceCorrectionAction(decision ?? {}, applyToAllVariants) === 'apply';
  const rail = readOnly ? (checked ? 'bg-indigo-500' : 'bg-emerald-500') : ready ? (changed ? 'bg-indigo-500' : 'bg-emerald-500') : isStarted(decision) ? 'bg-amber-400' : 'bg-stone-200';
  const rowTint = readOnly ? (checked ? 'bg-indigo-50' : 'bg-white hover:bg-stone-50') : focused ? 'bg-stone-100' : 'bg-white hover:bg-stone-50';

  return (
    <tr
      ref={(element) => registerRow(key, element)}
      onMouseDown={() => onFocus(key)} onFocusCapture={() => onFocus(key)}
      className={`align-top transition-colors ${rowTint}`}
    >
      <td className="sticky left-0 z-10 border-r border-stone-200 bg-inherit px-4 py-3 shadow-[3px_0_6px_-5px_rgba(0,0,0,0.45)]">
        <span className={`absolute inset-y-0 left-0 w-1 ${rail}`} aria-hidden />
        <div className="flex gap-3">
          {(
            <input
              type="checkbox" checked={checked} disabled={saving}
              onChange={() => undefined}
              onClick={(event) => onToggleCheck(key, index, event.shiftKey)}
              aria-label={`Sélectionner ${row.designation}${row.variant_name ? ` · ${row.variant_name}` : ''}`}
              className="mt-4 h-4 w-4 shrink-0 cursor-pointer rounded border-stone-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-50"
            />
          )}
          <ProductImageThumbnail url={row.image_url} alt={row.designation} size="md" />
          <div className="min-w-0">
            <p className="font-bold leading-5 text-stone-900">{row.designation}</p>
            {row.variant_name ? <p className="mt-0.5 text-sm font-semibold text-indigo-700">{row.variant_name}</p> : <p className="mt-0.5 text-xs text-stone-400">Produit de base</p>}
            <p className="mt-1 text-[11px] tabular-nums text-stone-500">ID {row.product_id}{row.reference ? ` · Réf. ${row.reference}` : ''}{row.variant_reference ? ` · Var. ${row.variant_reference}` : ''}</p>
            <SalePublicationCheckbox checked={published} disabled={publicationDisabled} onChange={onPublicationChange} />
            {webResult && !hasWebPrice(webResult) ? <span title={webResult.error || 'Aucun prix vérifié trouvé sur Internet'} className="mt-1 inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">Sans infos</span> : null}
            {webResult?.searched_at ? <p className="mt-1 text-[10px] text-stone-500">Recherche du {formatCorrectedAt(webResult.searched_at)}</p> : null}
            {typeof webResult?.usage?.estimated_cost_usd === 'number' ? <p className="mt-1 text-[11px] font-semibold tabular-nums text-indigo-700">
              Coût calculé après recherche : {formatUsdCost(webResult.usage.estimated_cost_usd)}
              {webResult.cached ? <span className="ml-1 font-normal text-stone-500">· cache (0 $ pour ce lancement)</span> : null}
            </p> : null}
          </div>
        </div>
      </td>

      <td className="border-l border-stone-200 px-3 py-3">
        <p className="text-sm font-bold tabular-nums text-stone-900">{row.cost_price == null ? '—' : `${money.format(row.cost_price)} DH`}</p>
      </td>
      <td className="border-l border-stone-200 px-3 py-3">
        <p className="text-sm font-bold tabular-nums text-stone-900">{row.purchase_price == null ? '—' : `${money.format(row.purchase_price)} DH`}</p>
        <div className="mt-2"><LastPurchase price={row.last_purchase_price} at={row.last_purchase_at} /></div>
      </td>
      <td className="border-l border-stone-200 px-3 py-3"><CurrentPrice value={row.current_prix_vente} source={row.current_prix_vente_source} /></td>
      <td className="border-l border-indigo-100 bg-indigo-50/20 px-3 py-3">
        <ChoiceColumn label={`Prix vente de ${row.designation}`} tone="indigo" current={row.current_prix_vente} choice={decision?.pv1} candidates={row.high_prices} shortcuts={PV1_KEYS} disabled={readOnly || saving || coveredByGroup} onSelect={(choice) => onSelect(key, 'pv1', choice)} />
      </td>

      <td className="border-l border-stone-200 px-3 py-3"><CurrentPrice value={row.current_prix_vente_2} source={row.current_prix_vente_2_source} /></td>
      <td className="border-l border-stone-200 px-3 py-3 text-sm font-bold tabular-nums text-violet-800" title="PV3 = PV2 − 3 %">{money.format(calculateSalePrice3(row.current_prix_vente_2))} DH</td>
      <td className="border-l border-amber-100 bg-amber-50/20 px-3 py-3">
        <ChoiceColumn label={`Prix vente 2 de ${row.designation}`} tone="amber" current={row.current_prix_vente_2} choice={decision?.pv2} candidates={row.low_prices} shortcuts={PV2_KEYS} disabled={readOnly || saving || coveredByGroup} onSelect={(choice) => onSelect(key, 'pv2', choice)} />
      </td>

      <td className="border-l border-violet-100 bg-violet-50/20 px-3 py-3 text-sm font-bold tabular-nums text-violet-800" title="PV3 = PV2 − 3 %">{pv2 == null ? '—' : `${money.format(calculateSalePrice3(pv2))} DH`}</td>
      <td className="border-l border-stone-200 px-3 py-3"><WebPrices groups={webResult?.market} error={webResult?.error} /></td>
      <td className="border-l border-stone-200 px-3 py-3"><WebPrices groups={webResult?.ingco} error={webResult?.error} /></td>

      <td className="border-l border-stone-200 px-3 py-3">
        {readOnly ? (
          <div className="space-y-2">
            <div className="inline-flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-xs font-bold leading-4 text-emerald-800"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> Traité{formatCorrectedAt(row.corrected_at) ? <span className="font-medium text-emerald-600">le {formatCorrectedAt(row.corrected_at)}</span> : null}</div>
            <button
              type="button" onClick={() => onToggleCheck(key, index, false)} disabled={saving}
              className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-bold leading-4 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50 ${checked ? 'border-indigo-400 bg-indigo-50 text-indigo-800' : 'border-stone-300 bg-white text-stone-600 hover:border-indigo-400 hover:bg-indigo-50'}`}
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" /> {checked ? 'Sélectionné' : 'Sélectionner'}
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {row.variant_id === null && row.active_variant_count > 0 ? (
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-2 text-xs font-semibold text-indigo-900">
                <input type="checkbox" checked={applyToAllVariants} onChange={() => onToggleApplyToAllVariants(key)} disabled={saving} className="mt-0.5 h-4 w-4 rounded border-indigo-300 text-indigo-600 disabled:opacity-50" />
                <span>Appliquer ces 2 prix au produit original et à ses {row.active_variant_count} variante(s)</span>
              </label>
            ) : null}
            {coveredByGroup ? <p className="rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-2 text-xs font-semibold text-indigo-800">Cette variante sera corrigée avec le produit original.</p> : null}
            {!coveredByGroup ? <>
            <button
              type="button" onClick={() => onKeepBoth(key)} disabled={saving}
              className="flex w-full items-center gap-2 rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-left text-xs font-bold leading-4 text-stone-700 transition hover:border-emerald-400 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> <span className="flex-1">Garder les 2 prix</span> <Kbd muted>0</Kbd>
            </button>

            {ready ? (
              <div className="space-y-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1.5 text-xs">
                {changed ? (
                  <>
                    <p className="flex items-center gap-1 tabular-nums font-semibold text-indigo-700">PV1 <ArrowRight className="h-3 w-3" /> {money.format(pv1)} DH</p>
                    <p className="flex items-center gap-1 tabular-nums font-semibold text-amber-700">PV2 <ArrowRight className="h-3 w-3" /> {money.format(pv2)} DH</p>
                    {applyToAllVariants ? <p className="font-semibold text-indigo-700">Prix appliqués au produit et à toutes ses variantes</p> : null}
                    <p className="flex items-center gap-1 pt-0.5 text-[11px] font-semibold text-emerald-700"><Check className="h-3 w-3" /> Catalogue et stock liés</p>
                  </>
                ) : <p className="flex items-center gap-1 font-semibold text-emerald-700"><Check className="h-3.5 w-3.5" /> Prix actuels confirmés</p>}
                <button type="button" onClick={() => onClear(key)} disabled={saving} className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-stone-500 underline-offset-2 hover:text-stone-800 hover:underline disabled:opacity-50"><Eraser className="h-3 w-3" /> Effacer</button>
              </div>
            ) : (
              <p className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold leading-4 ${isStarted(decision) ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-stone-200 bg-stone-50 text-stone-500'}`}>
                {isStarted(decision) ? `Choisissez aussi ${decision?.pv1 ? 'le prix vente 2' : 'le prix vente'}.` : 'Aucun choix — cette ligne ne sera pas envoyée.'}
              </p>
            )}
            </> : null}
          </div>
        )}
      </td>
    </tr>
  );
});
CorrectionRow.displayName = 'CorrectionRow';

const requestStatusStyles: Record<SalePriceCorrectionRequest['statut'], string> = {
  'En attente': 'border-amber-200 bg-amber-50 text-amber-800',
  Validé: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  Refusé: 'border-red-200 bg-red-50 text-red-700',
  Remplacé: 'border-stone-200 bg-stone-100 text-stone-600',
};
const requestDateTime = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const formatRequestDate = (value: string | null) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : requestDateTime.format(date);
};

const PriceChange: React.FC<{ label: string; tone: Tone; from: number; to: number }> = ({ label, tone, from, to }) => {
  const changed = !samePrice(from, to);
  const color = tone === 'indigo' ? 'text-indigo-700' : 'text-amber-700';
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wide text-stone-400">{label}</p>
      {changed ? (
        <p className="flex flex-wrap items-center gap-1 text-sm tabular-nums">
          <span className="text-stone-400 line-through">{money.format(from)}</span>
          <ArrowRight className="h-3 w-3 text-stone-400" />
          <span className={`font-bold ${color}`}>{money.format(to)} DH</span>
        </p>
      ) : (
        <p className="text-sm tabular-nums text-stone-600">{money.format(to)} DH <span className="text-[10px] text-stone-400">inchangé</span></p>
      )}
    </div>
  );
};

/** Onglet « À valider » : corrections soumises par les rôles non validateurs. */
const ValidationPanel: React.FC<{ canValidate: boolean }> = ({ canValidate }) => {
  const [view, setView] = useState<'pending' | 'history'>('pending');
  const [publicationDrafts,setPublicationDrafts]=useState<Record<number,boolean>>({});
  const [selected, setSelected] = useState<Record<number, true>>({});
  const { data, isLoading, isFetching, isError, refetch } = useGetSalePriceCorrectionRequestsQuery({ status: view }, { refetchOnMountOrArgChange: true });
  const [decide, { isLoading: isDeciding }] = useDecideSalePriceCorrectionRequestsMutation();
  const requests = useMemo(() => data?.data ?? [], [data]);
  const selectable = canValidate && view === 'pending';
  const selectedIds = requests.filter((request) => selected[request.id]).map((request) => request.id);
  const allSelected = requests.length > 0 && selectedIds.length === requests.length;

  useEffect(() => { setSelected({}); setPublicationDrafts({}); }, [view]);

  const runDecision = async (ids: number[], decision: 'approve' | 'reject') => {
    if (!ids.length || isDeciding) return;
    const confirmation = await showConfirmation(
      decision === 'approve'
        ? `${ids.length} correction(s) seront appliquées au catalogue et au stock. Les choix de publication e-commerce seront enregistrés.`
        : `${ids.length} correction(s) seront refusées. Les prix ne changent pas.`,
      decision === 'approve' ? 'Valider les corrections ?' : 'Refuser les corrections ?'
    );
    if (!confirmation.isConfirmed) return;
    try {
      const result = await decide({ ids, decision, publication: decision==='approve' ? salePublicationChoices(requests.filter(row=>ids.includes(row.id)),publicationDrafts) : undefined }).unwrap();
      setSelected({}); setPublicationDrafts({});
      if (result.processed) showSuccess(`${result.processed} correction(s) ${decision === 'approve' ? 'validée(s) et appliquée(s)' : 'refusée(s)'}`);
      if (result.failed.length) {
        showError(result.failed.map((failure) => `#${failure.id} : ${failure.message}`).join('\n'), `${result.failed.length} demande(s) non traitée(s)`);
      }
    } catch (decideError) {
      const apiError = decideError as { data?: { message?: string } };
      showError(apiError.data?.message || 'Impossible de traiter ces demandes.', 'Échec de la validation');
    }
  };

  return (
    <section className="mx-auto max-w-[1800px] px-4 py-5 sm:px-6">
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 rounded-lg bg-stone-100 p-0.5" role="group" aria-label="Filtrer les demandes">
          {([{ id: 'pending', label: 'En attente' }, { id: 'history', label: 'Historique' }] as const).map((chip) => (
            <button key={chip.id} type="button" onClick={() => setView(chip.id)} className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${view === chip.id ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500 hover:text-stone-800'}`}>{chip.label}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selectable ? (
            <>
              <span className="text-xs tabular-nums text-stone-600">{selectedIds.length} sélectionnée(s)</span>
              <button type="button" onClick={() => void runDecision(selectedIds, 'reject')} disabled={!selectedIds.length || isDeciding} className="inline-flex h-10 items-center gap-2 rounded-lg border border-red-300 bg-white px-4 text-sm font-bold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"><X className="h-4 w-4" /> Refuser</button>
              <button type="button" onClick={() => void runDecision(selectedIds, 'approve')} disabled={!selectedIds.length || isDeciding} className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50">{isDeciding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Valider</button>
            </>
          ) : null}
          <button type="button" onClick={() => void refetch()} disabled={isFetching} aria-label="Actualiser" className="flex h-10 w-10 items-center justify-center rounded-lg border border-stone-300 bg-white text-stone-600 transition hover:bg-stone-50 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} /></button>
        </div>
      </div>

      {!canValidate ? (
        <p className="mb-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          <Clock className="h-4 w-4 shrink-0" /> Vos corrections ne sont pas appliquées directement : elles attendent la validation du PDG ou d’un ManagerPlus autorisé.
        </p>
      ) : null}

      {isLoading ? (
        <div className="flex min-h-72 items-center justify-center rounded-xl border border-stone-200 bg-white text-sm font-medium text-stone-500"><Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" /> Chargement des demandes…</div>
      ) : isError ? (
        <div className="flex min-h-72 flex-col items-center justify-center rounded-xl border border-red-200 bg-white p-8 text-center">
          <AlertCircle className="h-8 w-8 text-red-500" />
          <p className="mt-3 font-bold text-stone-900">Impossible de charger les demandes</p>
          <button type="button" onClick={() => void refetch()} className="mt-4 rounded-lg bg-stone-900 px-4 py-2 text-sm font-bold text-white">Réessayer</button>
        </div>
      ) : requests.length === 0 ? (
        <div className="flex min-h-72 flex-col items-center justify-center rounded-xl border border-stone-200 bg-white p-8 text-center">
          <CheckCircle2 className="h-9 w-9 text-emerald-600" />
          <p className="mt-3 font-bold text-stone-900">{view === 'pending' ? 'Aucune correction à valider' : 'Aucune décision pour le moment'}</p>
        </div>
      ) : (
        <div className={`overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm transition-opacity ${isFetching ? 'opacity-70' : ''}`}>
          <table className="w-full min-w-[980px] border-collapse text-left">
            <thead className="bg-stone-100/80 text-[11px] font-bold uppercase tracking-wide text-stone-500">
              <tr>
                <th className="px-4 py-3">
                  <span className="flex items-center gap-2">
                    {selectable ? (
                      <input
                        type="checkbox" checked={allSelected} disabled={isDeciding} aria-label="Tout sélectionner"
                        onChange={() => setSelected(allSelected ? {} : Object.fromEntries(requests.map((request) => [request.id, true])) as Record<number, true>)}
                        className="h-4 w-4 rounded border-stone-300 text-emerald-600 focus:ring-emerald-500"
                      />
                    ) : null}
                    Produit / variante
                  </span>
                </th>
                <th className="px-3 py-3">Prix achat</th>
                <th className="px-3 py-3">Prix vente</th>
                <th className="px-3 py-3">Prix vente 2</th>
                <th className="px-3 py-3">Prix vente 3</th>
                <th className="px-3 py-3">Demandé par</th>
                <th className="px-3 py-3">{view === 'pending' ? 'Statut' : 'Décision'}</th>
                {selectable ? <th className="px-3 py-3 text-right">Action</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200">
              {requests.map((request) => (
                <tr key={request.id} className={`align-top ${selected[request.id] ? 'bg-emerald-50/60' : 'hover:bg-stone-50'}`}>
                  <td className="px-4 py-3">
                    <div className="flex gap-3">
                      {selectable ? (
                        <input
                          type="checkbox" checked={Boolean(selected[request.id])} disabled={isDeciding}
                          aria-label={`Sélectionner ${request.designation}`}
                          onChange={() => setSelected((previous) => { const next = { ...previous }; if (next[request.id]) delete next[request.id]; else next[request.id] = true; return next; })}
                          className="mt-3 h-4 w-4 shrink-0 rounded border-stone-300 text-emerald-600 focus:ring-emerald-500"
                        />
                      ) : null}
                      <ProductImageThumbnail url={request.image_url} alt={request.designation} size="sm" />
                      <div className="min-w-0">
                        <p className="font-bold leading-5 text-stone-900">{request.designation}</p>
                        {request.variant_name ? <p className="text-sm font-semibold text-indigo-700">{request.variant_name}</p> : <p className="text-xs text-stone-400">Produit de base</p>}
                        <p className="mt-0.5 text-[11px] tabular-nums text-stone-500">ID {request.product_id}{request.reference ? ` · Réf. ${request.reference}` : ''} · Demande #{request.id}</p>
                        <SalePublicationCheckbox checked={view==='pending' ? publicationDrafts[request.product_id] ?? request.ecom_published : request.ecom_published} disabled={!selectable || isDeciding} onChange={value=>setPublicationDrafts(current=>({...current,[request.product_id]:value}))} />
                        {request.apply_to_all_variants ? <span className="mt-1 inline-flex rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-800">Produit + toutes ses variantes</span> : null}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-sm font-bold tabular-nums text-stone-900">{request.purchase_price == null ? '—' : `${money.format(request.purchase_price)} DH`}</td>
                  <td className="px-3 py-3"><PriceChange label="PV1" tone="indigo" from={request.expected_prix_vente} to={request.prix_vente} /></td>
                  <td className="px-3 py-3"><PriceChange label="PV2" tone="amber" from={request.expected_prix_vente_2} to={request.prix_vente_2} /></td>
                  <td className="px-3 py-3"><PriceChange label="PV3" tone="indigo" from={calculateSalePrice3(request.expected_prix_vente_2)} to={calculateSalePrice3(request.prix_vente_2)} /></td>
                  <td className="px-3 py-3 text-sm">
                    <p className="font-semibold text-stone-800">{request.requested_by_name || '—'}</p>
                    <p className="text-[11px] text-stone-500">{formatRequestDate(request.requested_at)}</p>
                  </td>
                  <td className="px-3 py-3 text-sm">
                    <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-bold ${requestStatusStyles[request.statut] ?? requestStatusStyles['En attente']}`}>{request.statut}</span>
                    {request.decided_at && request.statut !== 'Remplacé' ? (
                      <p className="mt-1 text-[11px] text-stone-500">{request.decided_by_name ? `par ${request.decided_by_name} · ` : ''}{formatRequestDate(request.decided_at)}</p>
                    ) : null}
                  </td>
                  {selectable ? (
                    <td className="px-3 py-3">
                      <div className="flex justify-end gap-1.5">
                        <button type="button" onClick={() => void runDecision([request.id], 'reject')} disabled={isDeciding} title="Refuser" className="flex h-8 w-8 items-center justify-center rounded-lg border border-red-200 text-red-600 transition hover:bg-red-50 disabled:opacity-50"><X className="h-4 w-4" /></button>
                        <button type="button" onClick={() => void runDecision([request.id], 'approve')} disabled={isDeciding} title="Valider et appliquer" className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white transition hover:bg-emerald-700 disabled:opacity-50"><Check className="h-4 w-4" /></button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

const SalePriceCorrectionsContent: React.FC<{ canValidate: boolean }> = ({ canValidate }) => {
  const [activeTab, setActiveTab] = useState<CorrectionTab>('pending');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(30);
  const [categoryId, setCategoryId] = useState<number | ''>('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<RowFilter>('all');
  const [webFilter, setWebFilter] = useState<WebFilter>('all');
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [publicationDrafts,setPublicationDrafts]=useState<Record<number,boolean>>({});
  const [groupKeys, setGroupKeys] = useState<Record<string, true>>({});
  const [checkedKeys, setCheckedKeys] = useState<Record<string, true>>({});
  const [webModel, setWebModel] = useState('gpt-5-mini');
  const [webContextSize, setWebContextSize] = useState<WebSearchContextSize>('low');
  const [forceWebRefresh, setForceWebRefresh] = useState(false);
  const [webBudgetRaw, setWebBudgetRaw] = useState('3');
  const [pv2DiscountRaw, setPv2DiscountRaw] = useState('10');
  const [bulkPrices, setBulkPrices] = useState<Record<Side, string>>({ pv1: '', pv2: '' });
  const [webResults, setWebResults] = useState<Record<string, WebSalePriceResult>>({});
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const rowElements = useRef(new Map<string, HTMLTableRowElement>());
  const focusedIndexRef = useRef(0);
  const lastCheckedIndex = useRef<number | null>(null);
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => { const timer = window.setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300); return () => window.clearTimeout(timer); }, [search]);

  const { data: categories = [] } = useGetCategoriesQuery();
  const { currentData: data, isLoading, isFetching, isError, error, refetch } = useGetSalePriceCorrectionsQuery({ page, limit, q: query || undefined, status: activeTab === 'typos' ? 'typos' : activeTab === 'processed' ? 'processed' : 'pending', category_id: categoryId === '' ? undefined : categoryId }, { refetchOnMountOrArgChange: true, skip: activeTab === 'validation' });
  const { data: pendingRequests } = useGetSalePriceCorrectionRequestsQuery({ status: 'pending' }, { pollingInterval: 60000 });
  const pendingRequestCount = pendingRequests?.data.length ?? 0;
  const isValidationTab = activeTab === 'validation';
  const [applyCorrections, { isLoading: isApplying }] = useUpdateSalePriceCorrectionsMutation();
  const [resetCorrections, { isLoading: isResetting }] = useResetSalePriceCorrectionsMutation();
  const [researchSalePrices] = useResearchSalePricesMutation();
  const [isResearching, setIsResearching] = useState(false);
  const [webProgress, setWebProgress] = useState<{ done: number; total: number } | null>(null);
  const [webRunStats, setWebRunStats] = useState<{ cached: number; webCalls: number; estimatedCostUsd: number } | null>(null);
  const isSaving = isApplying || isResetting;
  const rows = useMemo(() => (activeTab === 'validation' ? [] : data?.data ?? []), [activeTab, data]);
  const meta = data?.meta;
  const readOnly = activeTab === 'processed' || activeTab === 'typos';
  const pageWebCosts = useMemo(() => rows.reduce((total, row) => {
    const cost = webResults[rowKey(row)]?.usage?.estimated_cost_usd;
    if (typeof cost === 'number' && Number.isFinite(cost)) {
      total.amount += cost;
      total.count += 1;
    }
    return total;
  }, { amount: 0, count: 0 }), [rows, webResults]);

  useEffect(() => {
    if (!data) return;
    setWebResults((previous) => {
      const next = { ...previous };
      for (const row of data.data) {
        const key = rowKey(row);
        if (row.web_research) next[key] = row.web_research;
        else delete next[key];
      }
      return next;
    });
  }, [data]);

  // Aucune décision n'est pré-cochée : tout part de l'action explicite du PDG.
  const selectChoice = useCallback((key: string, side: Side, choice?: Choice) => {
    setDecisions((previous) => {
      if (choice) return { ...previous, [key]: { ...previous[key], [side]: choice } };
      if (!previous[key]?.[side]) return previous;
      const nextDecision = { ...previous[key] };
      delete nextDecision[side];
      if (!nextDecision.pv1 && !nextDecision.pv2) {
        const next = { ...previous };
        delete next[key];
        return next;
      }
      return { ...previous, [key]: nextDecision };
    });
  }, []);
  const keepBoth = useCallback((key: string) => {
    setDecisions((previous) => ({ ...previous, [key]: { pv1: KEEP, pv2: KEEP } }));
  }, []);
  const clearRow = useCallback((key: string) => {
    setDecisions((previous) => { if (!previous[key]) return previous; const next = { ...previous }; delete next[key]; return next; });
    setGroupKeys((previous) => { if (!previous[key]) return previous; const next = { ...previous }; delete next[key]; return next; });
  }, []);
  const toggleApplyToAllVariants = useCallback((key: string) => {
    setGroupKeys((previous) => {
      const next = { ...previous };
      if (next[key]) delete next[key]; else next[key] = true;
      return next;
    });
  }, []);
  const registerRow = useCallback((key: string, element: HTMLTableRowElement | null) => {
    if (element) rowElements.current.set(key, element); else rowElements.current.delete(key);
  }, []);
  const focusRow = useCallback((key: string) => setFocusedKey((current) => (current === key ? current : key)), []);

  const visibleRows = useMemo(() => {
    if (readOnly) return rows;
    return rows.filter((row) => {
      if (row.variant_id !== null && groupKeys[`${row.product_id}:base`] && filter !== 'all') return false;
      if (filter !== 'all' && (filter === 'ready' ? !isReady(decisions[rowKey(row)]) : isReady(decisions[rowKey(row)]))) return false;
      const result = webResults[rowKey(row)];
      if (webFilter === 'no_info') return Boolean(result) && !hasWebPrice(result);
      if (webFilter === 'found') return hasWebPrice(result);
      if (webFilter === 'near_10') return hasNearbyWebPrice(row, result);
      return true;
    });
  }, [decisions, filter, groupKeys, readOnly, rows, webFilter, webResults]);

  // Multi-sélection de l'onglet Traités : clic simple, ou Maj+clic pour une plage.
  const toggleCheck = useCallback((key: string, index: number, shiftKey: boolean) => {
    setCheckedKeys((previous) => {
      const turningOn = !previous[key];
      const anchor = shiftKey && lastCheckedIndex.current !== null ? lastCheckedIndex.current : index;
      const [start, end] = anchor <= index ? [anchor, index] : [index, anchor];
      const next = { ...previous };
      for (let cursor = start; cursor <= end; cursor += 1) {
        const target = visibleRows[cursor];
        if (!target) continue;
        if (turningOn) next[rowKey(target)] = true; else delete next[rowKey(target)];
      }
      return next;
    });
    lastCheckedIndex.current = index;
  }, [visibleRows]);

  const checkedRows = useMemo(() => visibleRows.filter((row) => checkedKeys[rowKey(row)]), [checkedKeys, visibleRows]);
  const bulkPriceRows = checkedRows.filter((row) => row.variant_id === null || !groupKeys[`${row.product_id}:base`]);
  const parseBulkPrice = (side: Side) => {
    const raw = bulkPrices[side].trim().replace(',', '.');
    if (!/^\d+(?:\.\d{0,2})?$/.test(raw)) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : null;
  };
  const prepareBulkPrice = (side: Side) => {
    const value = parseBulkPrice(side);
    if (value === null || !bulkPriceRows.length || readOnly || isSaving || isResearching || isFetching) return;
    setDecisions((previous) => {
      const next = { ...previous };
      for (const row of bulkPriceRows) {
        const key = rowKey(row);
        next[key] = { pv1: KEEP, pv2: KEEP, ...previous[key], [side]: { kind: 'price', value } };
      }
      return next;
    });
    // Garder la sélection visible pour pouvoir appliquer ensuite l'autre prix.
    if (filter === 'todo') setFilter('all');
    showSuccess(`${side === 'pv1' ? 'PV' : 'PV2'} de ${money.format(value)} DH préparé pour ${bulkPriceRows.length} produit(s). Vérifiez puis validez les corrections.`);
  };
  const pv2Discount = Number(pv2DiscountRaw.replace(',', '.'));
  const validPv2Discount = pv2DiscountRaw.trim() !== '' && Number.isFinite(pv2Discount) && pv2Discount > 0 && pv2Discount <= 100;
  const eligibleDiscountRows = checkedRows.filter((row) => (resolvePrice(decisions[rowKey(row)]?.pv1, row.current_prix_vente) ?? row.current_prix_vente) > 0);
  const preparePv2Discount = () => {
    if (!validPv2Discount || !eligibleDiscountRows.length || isSaving || isResearching) return;
    setDecisions((previous) => {
      const next = { ...previous };
      for (const row of eligibleDiscountRows) {
        const key = rowKey(row);
        const pv1 = resolvePrice(previous[key]?.pv1, row.current_prix_vente) ?? row.current_prix_vente;
        const pv2 = Math.round(pv1 * (1 - pv2Discount / 100) * 100) / 100;
        next[key] = { ...previous[key], pv1: previous[key]?.pv1 ?? KEEP, pv2: { kind: 'price', value: pv2 } };
      }
      return next;
    });
    showSuccess(`PV2 préparé pour ${eligibleDiscountRows.length} produit(s) avec une réduction de ${pv2Discount}% sur PV1. Vérifiez puis validez.`);
  };
  const webCounts = useMemo(() => rows.reduce((counts, row) => {
    const result = webResults[rowKey(row)];
    if (result && !hasWebPrice(result)) counts.no_info += 1;
    if (hasWebPrice(result)) counts.found += 1;
    if (hasNearbyWebPrice(row, result)) counts.near_10 += 1;
    return counts;
  }, { no_info: 0, found: 0, near_10: 0 }), [rows, webResults]);
  const eligibleWebRows = (source: 'ingco' | 'market') => checkedRows.filter((row) => Boolean(webResults[rowKey(row)]?.[source]?.length));
  const prepareWebPrices = (source: 'ingco' | 'market') => {
    const eligible = eligibleWebRows(source);
    if (!eligible.length || isSaving || isResearching) return;
    setDecisions((previous) => {
      const next = { ...previous };
      for (const row of eligible) {
        const key = rowKey(row);
        const price = webResults[key][source][0].price;
        next[key] = { ...next[key], pv1: { kind: 'price', value: price }, pv2: next[key]?.pv2 ?? KEEP };
      }
      return next;
    });
    showSuccess(`${eligible.length} prix vente préparé(s) depuis ${source === 'ingco' ? 'INGCO' : 'Internet'}. Vérifiez puis validez les corrections.`);
  };
  const searchWeb = async () => {
    if (!checkedRows.length || checkedRows.length > 100 || isResearching) return;
    const maxEstimatedCostUsd = Number(webBudgetRaw.replace(',', '.'));
    if (!Number.isFinite(maxEstimatedCostUsd) || maxEstimatedCostUsd <= 0) {
      showError('Indiquez un budget positif en dollars pour cette recherche.');
      return;
    }
    const selected = [...checkedRows];
    // Une requête à la fois permet d'arrêter immédiatement après une erreur de quota.
    const batches = selected.map((row) => [row]);
    let cursor = 0;
    let failed = 0;
    let firstError = '';
    let stop = false;
    let budgetReached = false;
    let consecutiveFailures = 0;
    const runStats = { cached: 0, webCalls: 0, estimatedCostUsd: 0 };
    setIsResearching(true);
    setWebRunStats(null);
    setWebProgress({ done: 0, total: selected.length });
    try {
      const worker = async () => {
        while (!stop && cursor < batches.length) {
          const batch = batches[cursor++];
          try {
            const response = await researchSalePrices({ model: webModel, search_context_size: webContextSize, refresh: forceWebRefresh, entities: batch.map((row) => ({ product_id: row.product_id, variant_id: row.variant_id })) }).unwrap();
            for (const result of response.results) {
              if (result.cached) runStats.cached += 1;
              if (!result.cached) {
                runStats.webCalls += result.usage?.web_search_calls || 0;
                runStats.estimatedCostUsd += result.usage?.estimated_cost_usd || 0;
              }
              if (result.error) {
                failed += 1;
                firstError ||= result.error;
                consecutiveFailures += 1;
              } else consecutiveFailures = 0;
            }
            setWebRunStats({ ...runStats });
            setWebResults((previous) => ({ ...previous, ...Object.fromEntries(response.results.map((result) => [rowKey(result), result])) }));
            if (runStats.estimatedCostUsd >= maxEstimatedCostUsd) {
              budgetReached = true;
              stop = true;
            }
            if (consecutiveFailures >= 3) stop = true;
          } catch (researchError) {
            const apiError = researchError as { status?: number; data?: { message?: string } };
            firstError ||= apiError.data?.message || 'Recherche web impossible.';
            failed += batch.length;
            consecutiveFailures += batch.length;
            setWebResults((previous) => ({ ...previous, ...Object.fromEntries(batch.map((row) => [rowKey(row), {
              product_id: row.product_id, variant_id: row.variant_id, market: [], ingco: [], offersCount: 0,
              error: apiError.data?.message || 'Recherche web impossible.',
            } satisfies WebSalePriceResult])) }));
            if ([400, 401, 402, 403, 429, 503].includes(Number(apiError.status)) || consecutiveFailures >= 3) stop = true;
          } finally {
            setWebProgress((previous) => previous ? { ...previous, done: previous.done + batch.length } : null);
          }
        }
      };
      await worker();
      if (budgetReached) showError(`Budget estimé de ${maxEstimatedCostUsd.toFixed(2)} $ atteint. Les résultats obtenus restent affichés.`, 'Recherche interrompue');
      else if (failed || stop) showError(stop ? `${firstError} Recherche interrompue ; les résultats obtenus restent affichés.` : `${firstError} ${failed} produit(s) non traité(s).`, 'Recherche partielle');
    } finally {
      setWebRunStats(runStats);
      setIsResearching(false);
    }
  };
  const allChecked = visibleRows.length > 0 && visibleRows.every((row) => checkedKeys[rowKey(row)]);
  const toggleCheckAll = useCallback(() => {
    lastCheckedIndex.current = null;
    setCheckedKeys((previous) => {
      const everySelected = visibleRows.length > 0 && visibleRows.every((row) => previous[rowKey(row)]);
      if (everySelected) return {};
      const next = { ...previous };
      for (const row of visibleRows) next[rowKey(row)] = true;
      return next;
    });
  }, [visibleRows]);

  useEffect(() => { setPage(1); }, [limit, categoryId]);
  useEffect(() => { setCheckedKeys({}); lastCheckedIndex.current = null; setWebFilter('all'); }, [activeTab, page, query, limit, categoryId]);
  useEffect(() => {
    if (!selectAllRef.current) return;
    selectAllRef.current.indeterminate = checkedRows.length > 0 && !allChecked;
  }, [allChecked, checkedRows.length]);

  const groupedProductIds = useMemo(() => new Set(rows.filter((row) => row.variant_id === null && groupKeys[rowKey(row)]).map((row) => row.product_id)), [groupKeys, rows]);
  const actionableRowCount = rows.filter((row) => row.variant_id === null || !groupedProductIds.has(row.product_id)).length;
  const readyRows = useMemo(
    () => rows.filter((row) => isReady(decisions[rowKey(row)]) && (row.variant_id === null || !groupedProductIds.has(row.product_id))),
    [decisions, groupedProductIds, rows]
  );
  const changedCount = readyRows.filter((row) => {
    const decision = decisions[rowKey(row)];
    return salePriceCorrectionAction(decision, Boolean(groupKeys[rowKey(row)])) === 'apply';
  }).length;
  const startedCount = rows.filter((row) => isStarted(decisions[rowKey(row)]) && (row.variant_id === null || !groupedProductIds.has(row.product_id))).length;
  const progress = actionableRowCount ? Math.round((readyRows.length / actionableRowCount) * 100) : 0;

  const fillMissing = useCallback((mode: 'keep' | 'suggest') => {
    setDecisions((previous) => {
      const next = { ...previous };
      for (const row of rows) {
        const key = rowKey(row);
        const current = next[key];
        if (isReady(current)) continue;
        next[key] = {
          pv1: current?.pv1 ?? (mode === 'suggest' && row.high_prices[0] ? { kind: 'price', value: row.high_prices[0].price } : KEEP),
          pv2: current?.pv2 ?? (mode === 'suggest' && row.low_prices[0] ? { kind: 'price', value: row.low_prices[0].price } : KEEP),
        };
      }
      return next;
    });
  }, [rows]);

  const clearPage = useCallback(() => {
    setDecisions((previous) => { const next = { ...previous }; for (const row of rows) delete next[rowKey(row)]; return next; });
    setGroupKeys((previous) => { const next = { ...previous }; for (const row of rows) delete next[rowKey(row)]; return next; });
  }, [rows]);

  // Aucune ligne n'est focalisée tant que l'utilisateur n'a rien fait ; on se contente de
  // garder le curseur clavier valide quand le filtre ou la page change la liste affichée.
  useEffect(() => {
    if (focusedKey === null) return;
    if (readOnly || !visibleRows.length) { setFocusedKey(null); return; }
    const index = visibleRows.findIndex((row) => rowKey(row) === focusedKey);
    if (index >= 0) { focusedIndexRef.current = index; return; }
    setFocusedKey(rowKey(visibleRows[Math.min(focusedIndexRef.current, visibleRows.length - 1)]));
  }, [focusedKey, readOnly, visibleRows]);

  useEffect(() => {
    if (!focusedKey) return;
    rowElements.current.get(focusedKey)?.scrollIntoView({ block: 'nearest' });
  }, [focusedKey]);

  useEffect(() => {
    if (readOnly || isSaving || !visibleRows.length) return;
    const handler = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;

      const currentIndex = visibleRows.findIndex((row) => rowKey(row) === focusedKey);
      const moveTo = (nextIndex: number) => setFocusedKey(rowKey(visibleRows[Math.min(visibleRows.length - 1, Math.max(0, nextIndex))]));

      // Première flèche : on pose le curseur sur la 1re ligne sans rien sélectionner.
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter') {
        event.preventDefault();
        moveTo(currentIndex < 0 ? 0 : event.key === 'ArrowUp' ? currentIndex - 1 : currentIndex + 1);
        return;
      }
      if (currentIndex < 0) return;
      const index = currentIndex;
      const row = visibleRows[index];
      const key = rowKey(row);
      if (event.key === 'Backspace' || event.key === 'Delete') { event.preventDefault(); clearRow(key); return; }
      if (event.key === '0') { event.preventDefault(); keepBoth(key); moveTo(index + 1); return; }

      const pv1Index = PV1_KEYS.indexOf(event.key as (typeof PV1_KEYS)[number]);
      const pv2Index = PV2_KEYS.indexOf(event.key as (typeof PV2_KEYS)[number]);
      const side: Side | null = pv1Index >= 0 ? 'pv1' : pv2Index >= 0 ? 'pv2' : null;
      if (!side) return;
      const candidate = (side === 'pv1' ? row.high_prices : row.low_prices)[side === 'pv1' ? pv1Index : pv2Index];
      if (!candidate) return;
      event.preventDefault();
      selectChoice(key, side, { kind: 'price', value: candidate.price });
      const pending = decisions[key];
      if (side === 'pv1' ? pending?.pv2 : pending?.pv1) moveTo(index + 1);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [clearRow, decisions, focusedKey, isSaving, keepBoth, readOnly, selectChoice, visibleRows]);

  const resetView = (tab: CorrectionTab) => { setActiveTab(tab); setPage(1); setFilter('all'); setWebFilter('all'); setDecisions({}); setPublicationDrafts({}); setGroupKeys({}); setCheckedKeys({}); setFocusedKey(null); };

  const sendBackToPending = async () => {
    if (!checkedRows.length || isSaving) return;
    const confirmation = await showConfirmation(`${checkedRows.length} ligne(s) repasseront dans l’onglet « À corriger ». Les prix ne sont pas modifiés.`, 'Remettre à corriger ?');
    if (!confirmation.isConfirmed) return;
    try {
      const processed = checkedRows.length;
      await resetCorrections({ entities: checkedRows.map((row) => ({ product_id: row.product_id, variant_id: row.variant_id })) }).unwrap();
      setCheckedKeys({}); lastCheckedIndex.current = null;
      showSuccess(`${processed} ligne(s) remise(s) à corriger`);
      await refetch();
    } catch (resetError) {
      const apiError = resetError as { status?: number; data?: { message?: string } };
      showError(apiError.data?.message || 'Impossible de remettre ces lignes à corriger.', 'Échec de la remise à corriger');
    }
  };

  const swapSelectedPrices = async () => {
    if (!checkedRows.length || isSaving || isFetching) return;
    try {
      const result = await applyCorrections({
        corrections: checkedRows.map((row) => ({
          product_id: row.product_id,
          variant_id: row.variant_id,
          action: 'apply' as const,
          prix_vente: row.current_prix_vente_2,
          prix_vente_2: row.current_prix_vente,
          expected_prix_vente: row.current_prix_vente,
          expected_prix_vente_2: row.current_prix_vente_2,
        })),
      }).unwrap();
      setCheckedKeys({});
      showSuccess(result.pending_validation
        ? `${result.queued} échange(s) envoyé(s) pour validation`
        : `${result.processed} échange(s) PV1 / PV2 effectué(s)`);
      await refetch();
    } catch (error) {
      const apiError = error as { data?: { message?: string } };
      showError(apiError.data?.message || 'Impossible d’échanger les prix.');
      await refetch();
    }
  };

  const swapButton = (compact?: boolean) => (
    <button type="button" onClick={() => void swapSelectedPrices()} disabled={!checkedRows.length || isSaving || isFetching}
      className={`inline-flex items-center gap-2 rounded-lg bg-indigo-700 px-5 text-sm font-bold text-white hover:bg-indigo-800 disabled:opacity-50 ${compact ? 'h-10' : 'h-11'}`}>
      {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
      {canValidate ? 'Échanger PV1 / PV2' : 'Envoyer l’échange pour validation'} {checkedRows.length ? `(${checkedRows.length})` : ''}
    </button>
  );

  const sendBackButton = (compact?: boolean) => activeTab === 'typos' ? swapButton(compact) : (
    <button
      type="button" onClick={() => void sendBackToPending()} disabled={!checkedRows.length || isSaving}
      className={`inline-flex items-center gap-2 rounded-lg bg-indigo-700 px-5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${compact ? 'h-10' : 'h-11'}`}
    >
      {isResetting ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Remettre à corriger {checkedRows.length ? `(${checkedRows.length})` : ''}
    </button>
  );

  const submit = async () => {
    if (!readyRows.length || isSaving) return;
    const groupedCount = readyRows.filter((row) => groupKeys[rowKey(row)]).length;
    const confirmation = await showConfirmation(
      `${readyRows.length} ligne(s) décidée(s)${canValidate ? ' seront traitée(s)' : ' seront envoyée(s) pour validation'}, dont ${changedCount} avec modification de prix.${groupedCount ? ` ${groupedCount} produit(s) concernent aussi toutes leurs variantes actives.` : ''}${canValidate ? ' Les choix de publication e-commerce seront enregistrés avec la validation.' : ' Les prix ne changeront qu’après validation par le PDG ou un ManagerPlus autorisé.'}`,
      canValidate ? 'Corriger les prix de vente ?' : 'Envoyer pour validation ?'
    );
    if (!confirmation.isConfirmed) return;
    try {
      const result = await applyCorrections({
        publication: canValidate ? salePublicationChoices(readyRows,publicationDrafts) : undefined,
        corrections: readyRows.map((row) => {
          const decision = decisions[rowKey(row)];
          const prixVente = resolvePrice(decision.pv1, row.current_prix_vente)!;
          const prixVente2 = resolvePrice(decision.pv2, row.current_prix_vente_2)!;
          const applyToAllVariants = row.variant_id === null && Boolean(groupKeys[rowKey(row)]);
          return { product_id: row.product_id, variant_id: row.variant_id, action: salePriceCorrectionAction(decision, applyToAllVariants), apply_to_all_variants: applyToAllVariants, prix_vente: prixVente, prix_vente_2: prixVente2, expected_prix_vente: row.current_prix_vente, expected_prix_vente_2: row.current_prix_vente_2 };
        }),
      }).unwrap();
      setDecisions({}); setPublicationDrafts({}); setGroupKeys({}); setFocusedKey(null);
      if (result.pending_validation) showSuccess(`${result.queued ?? readyRows.length} correction(s) envoyée(s) dans « À valider »`);
      else showSuccess(`${result.processed} ligne(s) traitée(s)`);
      await refetch();
    } catch (submitError) {
      const apiError = submitError as { status?: number; data?: { message?: string } };
      showError(apiError.data?.message || 'Impossible d’appliquer les corrections.', apiError.status === 409 ? 'Prix modifiés entre-temps' : 'Échec de la correction');
      if (apiError.status === 409) { setDecisions({}); setPublicationDrafts({}); setGroupKeys({}); await refetch(); }
    }
  };

  const submitButton = (compact?: boolean) => (
    <button
      type="button" onClick={() => void submit()} disabled={!readyRows.length || isSaving}
      className={`inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${compact ? 'h-10' : 'h-11'}`}
    >
      {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : canValidate ? <Sparkles className="h-4 w-4" /> : <Send className="h-4 w-4" />} {canValidate ? 'Corriger' : 'Envoyer pour validation'} {readyRows.length ? `(${readyRows.length})` : ''}
    </button>
  );

  return (
    <main className="min-h-full bg-stone-50 pb-40 lg:pb-12">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto max-w-[1800px] px-4 py-5 sm:px-6">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
            <div>
              <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-emerald-700"><CircleDollarSign className="h-4 w-4" /> Catalogue · aide à la décision</div>
              <h1 className="text-2xl font-bold tracking-tight text-stone-950">Assistant de correction des prix</h1>
              <p className="mt-1 max-w-3xl text-sm text-stone-500">Comparez les prix actuels aux ventes réellement pratiquées. Rien n’est présélectionné&nbsp;: chaque ligne n’est envoyée qu’après vos deux choix.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">{isValidationTab ? null : readOnly ? sendBackButton() : submitButton()}</div>
          </div>

          <div className="mt-5 flex flex-col gap-3 border-t border-stone-100 pt-4 md:flex-row md:items-center md:justify-between">
            <nav className="flex gap-1" aria-label="État des corrections">
              {([{ id: 'pending', label: 'À corriger' }, { id: 'validation', label: 'À valider' }, { id: 'processed', label: 'Traités' }, { id: 'typos', label: 'Faute de frappe' }] as const).map((tab) => (
                <button key={tab.id} type="button" onClick={() => resetView(tab.id)} className={`relative inline-flex items-center gap-1.5 px-4 py-2 text-sm font-bold transition ${activeTab === tab.id ? 'text-stone-950' : 'text-stone-500 hover:text-stone-800'}`}>
                  {tab.label}
                  {tab.id === 'validation' && pendingRequestCount > 0 ? <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums">{pendingRequestCount}</span> : null}
                  {activeTab === tab.id ? <span className="absolute inset-x-2 -bottom-[17px] h-0.5 bg-emerald-600" /> : null}
                </button>
              ))}
            </nav>
            {activeTab === 'typos' ? <p className="text-sm text-indigo-700">Produits et variantes traités avec PV2 supérieur à PV1. « Tout sélectionner » sélectionne la page affichée.</p> : null}
            <div className={`flex flex-wrap items-center gap-2 ${isValidationTab ? 'hidden' : ''}`}>
              <label className="relative block w-full md:w-72">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ID, référence, produit, variante…" className="h-10 w-full rounded-lg border-stone-300 bg-stone-50 pl-9 pr-3 text-sm text-stone-900 placeholder:text-stone-400 focus:border-emerald-500 focus:ring-emerald-500" />
              </label>
              <select
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value ? Number(event.target.value) : '')}
                aria-label="Filtrer par catégorie"
                className="h-10 max-w-[13rem] rounded-lg border-stone-300 bg-stone-50 px-3 text-sm font-medium text-stone-900 focus:border-emerald-500 focus:ring-emerald-500"
              >
                <option value="">Toutes les catégories</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>{category.nom}</option>
                ))}
              </select>
              <label className="inline-flex h-10 items-center gap-2 rounded-lg border border-stone-300 bg-stone-50 px-3 text-sm text-stone-600">
                <span className="whitespace-nowrap text-xs font-bold uppercase tracking-wide text-stone-500">Par page</span>
                <select
                  value={limit}
                  onChange={(event) => setLimit(Number(event.target.value))}
                  aria-label="Nombre de lignes par page"
                  className="border-0 bg-transparent p-0 pr-6 text-sm font-bold tabular-nums text-stone-900 focus:ring-0"
                >
                  {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
                </select>
              </label>
              <button type="button" onClick={() => void refetch()} disabled={isFetching} aria-label="Actualiser" className="flex h-10 w-10 items-center justify-center rounded-lg border border-stone-300 bg-white text-stone-600 transition hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} /></button>
            </div>
          </div>

          {meta && !isValidationTab ? (
            <p className="mt-3 text-xs font-medium text-stone-500" aria-live="polite">
              <span className="font-bold tabular-nums text-stone-900">{meta.total}</span> entité(s){categoryId !== '' || query ? ' pour ce filtre' : ''}
              {meta.total > 0 ? <> · affichage {(meta.page - 1) * meta.limit + 1}–{Math.min(meta.page * meta.limit, meta.total)} · page {meta.page} sur {meta.totalPages}</> : null}
            </p>
          ) : null}
          {pageWebCosts.count > 0 ? <p className="mt-1 text-xs font-semibold tabular-nums text-indigo-700" aria-live="polite">
            Coût total calculé pour cette page : {formatUsdCost(pageWebCosts.amount)} ({pageWebCosts.count} produit{pageWebCosts.count > 1 ? 's' : ''})
          </p> : null}
        </div>
      </header>

      {!readOnly && rows.length > 0 ? (
        <div className="sticky top-0 z-30 border-b border-stone-200 bg-white/95 shadow-sm backdrop-blur">
          <div className="mx-auto flex max-w-[1800px] flex-col gap-2.5 px-4 py-2.5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="flex items-center gap-2">
                <div className="h-1.5 w-28 overflow-hidden rounded-full bg-stone-200"><div className="h-full rounded-full bg-emerald-600 transition-[width] duration-200" style={{ width: `${progress}%` }} /></div>
                <span className="whitespace-nowrap text-sm font-bold tabular-nums text-stone-900">{readyRows.length}/{actionableRowCount}</span>
                <span className="whitespace-nowrap text-xs text-stone-500">{changedCount} modif. · {startedCount - readyRows.length} incomplète(s)</span>
              </div>
              <div className="flex items-center gap-1 rounded-lg bg-stone-100 p-0.5" role="group" aria-label="Filtrer les lignes">
                {([{ id: 'all', label: 'Toutes' }, { id: 'todo', label: 'À décider' }, { id: 'ready', label: 'Décidées' }] as const).map((chip) => (
                  <button key={chip.id} type="button" onClick={() => setFilter(chip.id)} className={`rounded-md px-2.5 py-1 text-xs font-bold transition ${filter === chip.id ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500 hover:text-stone-800'}`}>{chip.label}</button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-stone-700">Modèle IA
                <select value={webModel} onChange={(event) => setWebModel(event.target.value)} disabled={isResearching} className="h-9 rounded-lg border-stone-300 bg-white text-xs">
                  <option value="gpt-5-mini">GPT-5 mini</option><option value="gpt-5">GPT-5</option><option value="gpt-5.2">GPT-5.2</option>
                </select>
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-stone-700">Profondeur web
                <select value={webContextSize} onChange={(event) => setWebContextSize(event.target.value as WebSearchContextSize)} disabled={isResearching} className="h-9 rounded-lg border-stone-300 bg-white text-xs">
                  <option value="low">Faible</option><option value="medium">Moyenne</option><option value="high">Élevée</option>
                </select>
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs text-stone-600">
                <input type="checkbox" checked={forceWebRefresh} onChange={(event) => setForceWebRefresh(event.target.checked)} disabled={isResearching} />
                Actualiser même si recherché depuis moins de 24 h
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-700">
                Budget estimé ($)
                <input type="text" inputMode="decimal" value={webBudgetRaw} onChange={(event) => setWebBudgetRaw(event.target.value)}
                  disabled={isResearching} className="h-9 w-16 rounded-md border border-stone-300 px-2 text-xs" />
              </label>
              <button type="button" onClick={() => void searchWeb()} disabled={!checkedRows.length || checkedRows.length > 100 || isResearching || isSaving} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-700 px-3 text-xs font-bold text-white disabled:opacity-40">
                {isResearching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} {isResearching && webProgress ? `Recherche ${webProgress.done}/${webProgress.total}` : `Chercher sur Internet (${checkedRows.length})`}
              </button>
              <span className="text-[11px] text-stone-500">Jusqu’à 100 produits par page · une profondeur plus élevée peut coûter davantage · résultats de même profondeur réutilisés 24 h · budget indicatif, dépassement possible sur la dernière recherche</span>
              {webRunStats && <span className="text-[11px] text-stone-600">
                Ce lancement : {webRunStats.cached} en cache · {webRunStats.webCalls} recherche(s) web · coût API calculé {formatUsdCost(webRunStats.estimatedCostUsd)}
              </span>}
              <button type="button" onClick={() => fillMissing('suggest')} disabled={isSaving} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-xs font-bold text-indigo-800 transition hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"><Wand2 className="h-3.5 w-3.5" /> Suggestions</button>
              <button type="button" onClick={() => fillMissing('keep')} disabled={isSaving} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 text-xs font-bold text-stone-700 transition hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50"><CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Garder tout</button>
              <button type="button" onClick={clearPage} disabled={isSaving || !startedCount} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 text-xs font-bold text-stone-600 transition hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-40"><Eraser className="h-3.5 w-3.5" /> Effacer</button>
              <div className="hidden xl:block">{submitButton(true)}</div>
            </div>
          </div>
          <div className="mx-auto flex max-w-[1800px] flex-wrap items-center gap-2 px-4 pb-2 sm:px-6">
            <span className="text-[11px] font-bold uppercase tracking-wide text-stone-500">Recherche web</span>
            {([['all', 'Tous', rows.length], ['no_info', 'Sans infos', webCounts.no_info], ['found', 'Résultats trouvés', webCounts.found], ['near_10', 'Écart PV1 ≤ 10 DH', webCounts.near_10]] as const).map(([id, label, count]) => (
              <button key={id} type="button" onClick={() => { setWebFilter(id); setCheckedKeys({}); lastCheckedIndex.current = null; }} className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${webFilter === id ? 'border-indigo-400 bg-indigo-50 text-indigo-800' : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'}`}>{label} ({count})</button>
            ))}
            <span className="mx-1 hidden h-6 w-px bg-stone-200 sm:block" />
            <button type="button" onClick={toggleCheckAll} disabled={!visibleRows.length || isResearching} className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-semibold text-stone-700 disabled:opacity-40">{allChecked ? 'Désélectionner' : 'Sélectionner les affichés'}</button>
            <span className="text-xs tabular-nums text-stone-600">{checkedRows.length} sélectionné(s)</span>
            <button type="button" onClick={() => prepareWebPrices('ingco')} disabled={!eligibleWebRows('ingco').length || isSaving || isResearching} className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800 disabled:opacity-40">Préparer PV1 depuis INGCO ({eligibleWebRows('ingco').length})</button>
            <button type="button" onClick={() => prepareWebPrices('market')} disabled={!eligibleWebRows('market').length || isSaving || isResearching} className="rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-800 disabled:opacity-40">Préparer PV1 depuis Internet ({eligibleWebRows('market').length})</button>
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-bold text-amber-900">PV2 moins
              <input type="text" inputMode="decimal" value={pv2DiscountRaw} onChange={(event) => { if (/^\d{0,3}(?:[.,]\d{0,2})?$/.test(event.target.value)) setPv2DiscountRaw(event.target.value); }} aria-label="Pourcentage de réduction de PV2 par rapport à PV1" className="h-7 w-14 rounded border-amber-300 bg-white px-1 text-right text-xs font-bold tabular-nums" /> % de PV1
            </label>
            <button type="button" onClick={preparePv2Discount} disabled={!validPv2Discount || !eligibleDiscountRows.length || isSaving || isResearching} className="rounded-lg border border-amber-300 bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900 disabled:opacity-40" title="Calcule PV2 à partir du PV1 choisi ou du PV1 actuel, sans enregistrer immédiatement">Appliquer au PV2 ({eligibleDiscountRows.length})</button>
            <span className="text-[11px] text-stone-500">PV2 reste au prix actuel si aucun choix n’est déjà fait.</span>
          </div>
          <div className="mx-auto flex max-w-[1800px] flex-wrap items-center gap-3 px-4 pb-3 sm:px-6">
            <span className="text-xs font-bold text-stone-700">Prix commun à la sélection ({bulkPriceRows.length})</span>
            {(['pv1', 'pv2'] as const).map((side) => (
              <div key={side} className={`flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-2 ${side === 'pv1' ? 'border-indigo-200 bg-indigo-50' : 'border-amber-200 bg-amber-50'}`}>
                <label className="inline-flex items-center gap-2 text-xs font-bold text-stone-800">
                  {side === 'pv1' ? 'PV' : 'PV2'}
                  <input
                    type="text" inputMode="decimal" value={bulkPrices[side]} placeholder="0,00"
                    aria-label={`Prix commun ${side === 'pv1' ? 'PV' : 'PV2'}`}
                    disabled={isSaving || isResearching || isFetching}
                    onChange={(event) => {
                      const raw = event.target.value;
                      if (/^\d*(?:[.,]\d{0,2})?$/.test(raw)) setBulkPrices((previous) => ({ ...previous, [side]: raw }));
                    }}
                    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); prepareBulkPrice(side); } }}
                    className="h-8 w-24 rounded-md border-stone-300 bg-white px-2 text-right text-sm font-bold tabular-nums disabled:opacity-50"
                  />
                  DH
                </label>
                <button type="button" onClick={() => prepareBulkPrice(side)}
                  disabled={parseBulkPrice(side) === null || !bulkPriceRows.length || isSaving || isResearching || isFetching}
                  className={`h-8 rounded-md px-3 text-xs font-bold text-white disabled:opacity-40 ${side === 'pv1' ? 'bg-indigo-700 hover:bg-indigo-800' : 'bg-amber-700 hover:bg-amber-800'}`}>
                  Appliquer {side === 'pv1' ? 'PV' : 'PV2'} à la sélection
                </button>
              </div>
            ))}
            <span className="text-[11px] text-stone-500">L’autre prix conserve votre choix ou son montant actuel. Vérifiez puis validez.</span>
          </div>
          <div className="mx-auto hidden max-w-[1800px] items-center gap-2 px-6 pb-2 text-[11px] text-stone-500 lg:flex">
            <span className="font-semibold uppercase tracking-wide text-stone-400">Clavier</span>
            <Kbd>↑</Kbd><Kbd>↓</Kbd> ligne · <Kbd>1</Kbd><Kbd>2</Kbd><Kbd>3</Kbd> prix vente · <Kbd>4</Kbd><Kbd>5</Kbd><Kbd>6</Kbd> prix vente 2 · <Kbd>0</Kbd> garder les 2 · <Kbd>⌫</Kbd> effacer
          </div>
        </div>
      ) : null}

      {readOnly && rows.length > 0 ? (
        <div className="sticky top-0 z-30 border-b border-stone-200 bg-white/95 shadow-sm backdrop-blur">
          <div className="mx-auto flex max-w-[1800px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-bold text-stone-700 transition hover:bg-stone-50">
                <input ref={selectAllRef} type="checkbox" checked={allChecked} onChange={toggleCheckAll} disabled={isSaving} className="h-4 w-4 rounded border-stone-300 text-indigo-600 focus:ring-indigo-500" />
                Tout sélectionner
              </label>
              <span className="whitespace-nowrap text-sm font-bold tabular-nums text-stone-900">{checkedRows.length}/{rows.length} sélectionnée(s)</span>
              {checkedRows.length ? <button type="button" onClick={() => { setCheckedKeys({}); lastCheckedIndex.current = null; }} disabled={isSaving} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 text-xs font-bold text-stone-600 transition hover:bg-stone-50 disabled:opacity-40"><Eraser className="h-3.5 w-3.5" /> Désélectionner</button> : null}
              <span className="hidden text-[11px] text-stone-500 lg:inline"><Kbd>Maj</Kbd> + clic pour sélectionner une plage</span>
            </div>
            <div className="hidden xl:block">{sendBackButton(true)}</div>
          </div>
        </div>
      ) : null}

      {isValidationTab ? <ValidationPanel canValidate={canValidate} /> : (
      <section className="mx-auto max-w-[1800px] px-4 py-5 sm:px-6">
        {isLoading ? (
          <div className="flex min-h-72 items-center justify-center rounded-xl border border-stone-200 bg-white text-sm font-medium text-stone-500"><Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" /> Chargement des prix et de l’historique…</div>
        ) : isError ? (
          <div className="flex min-h-72 flex-col items-center justify-center rounded-xl border border-red-200 bg-white p-8 text-center">
            <AlertCircle className="h-8 w-8 text-red-500" />
            <h2 className="mt-3 font-bold text-stone-900">Impossible de charger les corrections</h2>
            <p className="mt-1 text-sm text-stone-500">{(error as { data?: { message?: string } })?.data?.message || 'Réessayez dans quelques instants.'}</p>
            <button type="button" onClick={() => void refetch()} className="mt-4 rounded-lg bg-stone-900 px-4 py-2 text-sm font-bold text-white">Réessayer</button>
          </div>
        ) : rows.length === 0 ? (
          <div className="flex min-h-72 flex-col items-center justify-center rounded-xl border border-stone-200 bg-white p-8 text-center">
            <CheckCircle2 className="h-9 w-9 text-emerald-600" />
            <h2 className="mt-3 font-bold text-stone-900">{query ? 'Aucun résultat' : readOnly ? 'Aucune correction traitée' : 'Tout est traité'}</h2>
            <p className="mt-1 text-sm text-stone-500">{query ? 'Modifiez votre recherche pour retrouver un produit.' : readOnly ? 'Les décisions validées apparaîtront ici.' : 'Les produits corrigés se trouvent dans l’onglet Traités.'}</p>
          </div>
        ) : (
          <>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-stone-500 2xl:hidden"><ChevronRight className="h-3.5 w-3.5" /> Faites glisser le tableau horizontalement pour voir toutes les décisions.</p>
            <div className={`overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm transition-opacity ${isFetching ? 'opacity-70' : ''}`}>
              <table className="w-full min-w-[2200px] table-fixed border-collapse">
                <thead className="bg-stone-100/80 text-left text-[11px] font-bold uppercase tracking-wide text-stone-500">
                  <tr>
                    <th className="sticky left-0 z-20 w-[300px] border-b border-r border-stone-200 bg-stone-100 px-4 py-3 shadow-[3px_0_6px_-5px_rgba(0,0,0,0.45)]">
                      {(
                        <span className="flex items-center gap-2">
                          <input type="checkbox" checked={allChecked} onChange={toggleCheckAll} disabled={isSaving} aria-label="Tout sélectionner" className="h-4 w-4 cursor-pointer rounded border-stone-300 text-indigo-600 focus:ring-indigo-500" />
                          Produit / variante
                        </span>
                      )}
                    </th>
                    <th className="w-[145px] border-b border-l border-stone-200 px-3 py-3">Coût de revient</th>
                    <th className="w-[145px] border-b border-l border-stone-200 px-3 py-3">Prix achat</th>
                    <th className="w-[125px] border-b border-l border-stone-200 px-3 py-3">Prix vente actuel</th>
                    <th className="w-[215px] border-b border-l border-indigo-100 bg-indigo-50/60 px-3 py-3 text-indigo-800">Choix prix vente <span className="font-medium normal-case text-indigo-500">· valeurs hautes</span></th>
                    <th className="w-[125px] border-b border-l border-stone-200 px-3 py-3">Prix vente 2 actuel</th>
                    <th className="w-[125px] border-b border-l border-stone-200 px-3 py-3">Prix vente 3 actuel</th>
                    <th className="w-[215px] border-b border-l border-amber-100 bg-amber-50/60 px-3 py-3 text-amber-800">Choix prix vente 2 <span className="font-medium normal-case text-amber-600">· valeurs basses</span></th>
                    <th className="w-[125px] border-b border-l border-violet-100 bg-violet-50/60 px-3 py-3 text-violet-800">Prix vente 3 calculé</th>
                    <th className="w-[220px] border-b border-l border-stone-200 px-3 py-3">Prix Internet · occurrences</th>
                    <th className="w-[220px] border-b border-l border-stone-200 px-3 py-3">Prix INGCO</th>
                    <th className="w-[190px] border-b border-l border-stone-200 px-3 py-3">Décision</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200">
                  {visibleRows.map((row, index) => {
                    const key = rowKey(row);
                    return (
                      <CorrectionRow
                        key={key} row={row} index={index} decision={decisions[key]}
                        published={readOnly ? row.ecom_published : publicationDrafts[row.product_id] ?? row.ecom_published}
                        publicationDisabled={readOnly || isSaving || !canValidate}
                        onPublicationChange={value=>setPublicationDrafts(current=>({...current,[row.product_id]:value}))} applyToAllVariants={Boolean(groupKeys[key])}
                        coveredByGroup={row.variant_id !== null && groupedProductIds.has(row.product_id)} focused={focusedKey === key}
                        checked={Boolean(checkedKeys[key])} readOnly={readOnly} saving={isSaving} webResult={webResults[key]}
                        onSelect={selectChoice} onKeepBoth={keepBoth} onClear={clearRow} onToggleApplyToAllVariants={toggleApplyToAllVariants} onFocus={focusRow}
                        onToggleCheck={toggleCheck} registerRow={registerRow}
                      />
                    );
                  })}
                </tbody>
              </table>
              {!visibleRows.length ? (
                <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                  <CheckCircle2 className="h-7 w-7 text-emerald-600" />
                  <p className="text-sm font-bold text-stone-800">Aucun produit pour ces filtres.</p>
                  <button type="button" onClick={() => { setFilter('all'); setWebFilter('all'); }} className="text-xs font-bold text-emerald-700 underline-offset-2 hover:underline">Afficher toutes les lignes</button>
                </div>
              ) : null}
            </div>
          </>
        )}

        {meta && meta.total > 0 ? (
          <div className="mt-4 flex flex-col gap-3 text-sm text-stone-500 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <span><span className="font-bold tabular-nums text-stone-900">{meta.total}</span> entité(s) · page {meta.page} sur {meta.totalPages}</span>
              <label className="inline-flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-stone-500">Par page</span>
                <select
                  value={limit}
                  onChange={(event) => setLimit(Number(event.target.value))}
                  aria-label="Nombre de lignes par page"
                  className="h-9 rounded-lg border-stone-300 bg-white px-2 text-sm font-bold tabular-nums text-stone-900 focus:border-emerald-500 focus:ring-emerald-500"
                >
                  {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
                </select>
              </label>
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={page <= 1 || isFetching} onClick={() => setPage((value) => Math.max(1, value - 1))} className="inline-flex h-9 items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 font-semibold text-stone-700 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /> Précédent</button>
              <button type="button" disabled={page >= meta.totalPages || isFetching} onClick={() => setPage((value) => value + 1)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 font-semibold text-stone-700 disabled:opacity-40">Suivant <ChevronRight className="h-4 w-4" /></button>
            </div>
          </div>
        ) : null}
      </section>
      )}

      {rows.length > 0 ? (
        <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom)+0.75rem)] left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-xl xl:hidden">
          <span className="whitespace-nowrap text-xs font-bold tabular-nums text-stone-700">{readOnly ? `${checkedRows.length}/${rows.length} sélect.` : `${readyRows.length}/${actionableRowCount} décidée(s)`}</span>
          {readOnly ? sendBackButton(true) : submitButton(true)}
        </div>
      ) : null}
    </main>
  );
};

const SalePriceCorrectionsPage: React.FC = () => {
  const { data, isLoading, isError, refetch } = useGetSalePriceCorrectionAccessQuery(undefined, {
    refetchOnFocus: true,
    pollingInterval: 30000,
  });

  if (isLoading) {
    return <div className="flex min-h-[50vh] items-center justify-center gap-2 text-sm text-stone-600"><Loader2 className="h-4 w-4 animate-spin" /> Vérification de votre accès…</div>;
  }
  if (isError) {
    return <div role="alert" className="mx-auto mt-12 max-w-md rounded-lg border border-red-200 bg-white p-6 text-center text-sm text-red-800">Impossible de vérifier votre accès.<button type="button" onClick={() => refetch()} className="mt-4 block w-full rounded-lg bg-stone-900 px-4 py-2 font-semibold text-white">Réessayer</button></div>;
  }
  if (!data?.allowed) {
    return <div role="alert" className="mx-auto mt-12 max-w-md rounded-lg border border-amber-200 bg-white p-6 text-center text-sm text-stone-700"><h1 className="text-lg font-bold text-stone-900">Accès non autorisé</h1><p className="mt-2">Demandez au PDG l’autorisation « Correction prix ventes » dans « Autorisations par page ».</p></div>;
  }
  return <SalePriceCorrectionsContent canValidate={Boolean(data.can_validate)} />;
};

export default SalePriceCorrectionsPage;
