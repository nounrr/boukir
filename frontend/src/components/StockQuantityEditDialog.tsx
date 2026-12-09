import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, LoaderCircle, PackageCheck } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import { useAdjustProductStockMutation } from '../store/api/productsApi';
import { showSuccess } from '../utils/notifications';

export interface StockEditUnitOption {
  key: string;
  label: string;
  factor: number;
}

export interface StockEditTarget {
  productId: number;
  variantId: number | null;
  name: string;
  /** Stock shown in the table, in base units. */
  currentBase: number;
  baseUnitLabel: string;
  units: StockEditUnitOption[];
  initialUnitKey: string;
}

interface Props {
  target: StockEditTarget | null;
  onClose: () => void;
}

const MOTIFS = ['Comptage', 'Casse / perte', 'Erreur de saisie', 'Correction'];
const round = (value: number) => Number(value.toFixed(12));
const fmt = (value: number) => (Number.isFinite(value) ? value : 0).toLocaleString('fr-FR', { maximumFractionDigits: 4 });
const signed = (value: number) => `${value > 0 ? '+' : ''}${fmt(value)}`;
// Unit keys come from the Stock page: 'base' or 'id:<product_units.id>'.
const unitIdOf = (key: string) => {
  const match = /^id:(\d+)$/.exec(key);
  return match ? Number(match[1]) : null;
};

const StockQuantityEditDialog: React.FC<Props> = ({ target, onClose }) => {
  const [adjustStock, { isLoading }] = useAdjustProductStockMutation();
  const [step, setStep] = useState<'edit' | 'confirm'>('edit');
  const [unitKey, setUnitKey] = useState('base');
  const [quantity, setQuantity] = useState('');
  const [motif, setMotif] = useState('');
  const [currentBase, setCurrentBase] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!target) return;
    const unit = target.units.find((option) => option.key === target.initialUnitKey) || target.units[0];
    setStep('edit');
    setUnitKey(unit?.key || 'base');
    // Start from the stock shown in the table, in the chosen unit.
    setQuantity(String(Number((target.currentBase / (unit?.factor || 1)).toFixed(6))));
    setMotif('');
    setCurrentBase(target.currentBase);
    setError('');
  }, [target]);

  const unit = useMemo(
    () => target?.units.find((option) => option.key === unitKey) || { key: 'base', label: target?.baseUnitLabel || 'u', factor: 1 },
    [target, unitKey]
  );
  const isBaseUnit = unit.key === 'base' || unit.factor === 1;
  const typed = quantity.trim() === '' ? NaN : Number(quantity.replace(',', '.'));
  const validQuantity = Number.isFinite(typed) && typed >= 0;
  const newBase = validQuantity ? round(typed * unit.factor) : NaN;
  const ecartBase = validQuantity ? round(newBase - currentBase) : NaN;
  const inUnit = (base: number) => base / (unit.factor || 1);
  const canCheck = validQuantity && motif.trim() !== '' && Math.abs(ecartBase) > 1e-9;

  const submit = async () => {
    if (!target || !canCheck) return;
    setError('');
    try {
      const result = await adjustStock({
        id: target.productId,
        variant_id: target.variantId,
        unit_id: unitIdOf(unit.key),
        quantite: typed,
        motif: motif.trim(),
        expected_current: currentBase,
      }).unwrap();
      showSuccess(`Stock de ${target.name} : ${fmt(result.avant)} → ${fmt(result.apres)} ${target.baseUnitLabel}`);
      onClose();
    } catch (err: any) {
      const current = Number(err?.data?.current);
      if (err?.status === 409 && Number.isFinite(current)) {
        setCurrentBase(current);
        setStep('edit');
      }
      setError(err?.data?.message || 'La correction du stock a échoué');
    }
  };

  return (
    <Dialog open={!!target} onOpenChange={(open) => { if (!open && !isLoading) onClose(); }}>
      <DialogContent className="max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-md overflow-y-auto p-0">
        <form className="min-w-0"
          onSubmit={(event) => {
            event.preventDefault();
            if (step === 'edit') { if (canCheck) setStep('confirm'); } else void submit();
          }}
        >
          <DialogHeader className="border-b border-gray-200 px-6 py-5 text-left">
            <div className="flex items-center gap-3 pr-7">
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md ${step === 'edit' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'}`}>
                {step === 'edit' ? <PackageCheck size={20} /> : <AlertTriangle size={20} />}
              </span>
              <div className="min-w-0">
                <DialogTitle>{step === 'edit' ? 'Modifier la quantité' : 'Vérifier la modification'}</DialogTitle>
                <DialogDescription className="mt-1 truncate text-gray-600" title={target?.name}>
                  {target?.productId} · {target?.name}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {step === 'edit' ? (
            <div className="space-y-4 px-6 py-5">
              <div className="rounded-md bg-gray-50 px-4 py-3 text-sm">
                <span className="text-gray-600">Stock actuel : </span>
                <span className={`font-semibold tabular-nums ${currentBase < 0 ? 'text-red-700' : 'text-gray-900'}`}>
                  {fmt(inUnit(currentBase))} {unit.label}
                </span>
                {!isBaseUnit && (
                  <span className="text-gray-500"> ({fmt(currentBase)} {target?.baseUnitLabel})</span>
                )}
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                <div>
                  <label htmlFor="stock-edit-quantity" className="mb-1 block text-sm font-semibold text-gray-900">Nouvelle quantité</label>
                  <input
                    id="stock-edit-quantity"
                    type="text"
                    inputMode="decimal"
                    autoFocus
                    onFocus={(event) => event.target.select()}
                    autoComplete="off"
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                    placeholder="Quantité réelle en stock"
                    className="w-full rounded-md border border-gray-300 px-3 py-2.5 text-sm tabular-nums focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label htmlFor="stock-edit-unit" className="mb-1 block text-sm font-semibold text-gray-900">Unité</label>
                  {(target?.units.length || 0) > 1 ? (
                    <select
                      id="stock-edit-unit"
                      value={unitKey}
                      onChange={(event) => {
                      const next = target?.units.find((option) => option.key === event.target.value);
                      if (next && validQuantity) setQuantity(String(Number((typed * unit.factor / (next.factor || 1)).toFixed(6))));
                      setUnitKey(event.target.value);
                    }}
                      className="min-w-[7rem] rounded-md border border-gray-300 px-2 py-2.5 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
                    >
                      {target?.units.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                    </select>
                  ) : (
                    <span id="stock-edit-unit" className="block px-2 py-2.5 text-sm text-gray-700">{unit.label}</span>
                  )}
                </div>
              </div>
              {quantity.trim() !== '' && !validQuantity && (
                <p className="text-sm text-red-600" role="alert">Entrez un nombre positif ou zéro.</p>
              )}
              {validQuantity && !isBaseUnit && (
                <p className="text-xs text-gray-600">
                  {fmt(typed)} {unit.label} × {fmt(unit.factor)} = <span className="font-semibold">{fmt(newBase)} {target?.baseUnitLabel}</span>
                </p>
              )}

              <div>
                <label htmlFor="stock-edit-motif" className="mb-1 block text-sm font-semibold text-gray-900">Motif</label>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {MOTIFS.map((label) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setMotif(label)}
                      className={`rounded-full border px-2.5 py-1 text-xs font-medium ${motif === label ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <input
                  id="stock-edit-motif"
                  type="text"
                  maxLength={255}
                  value={motif}
                  onChange={(event) => setMotif(event.target.value)}
                  placeholder="Pourquoi le stock change ?"
                  className="w-full rounded-md border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {validQuantity && (
                <p className="text-sm text-gray-700" role="status">
                  Écart : <span className={`font-semibold tabular-nums ${ecartBase < 0 ? 'text-red-700' : ecartBase > 0 ? 'text-green-700' : 'text-gray-500'}`}>
                    {signed(inUnit(ecartBase))} {unit.label}
                  </span>
                  {Math.abs(ecartBase) <= 1e-9 && <span className="text-gray-500"> — identique au stock actuel</span>}
                </p>
              )}
              {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
            </div>
          ) : (
            <div className="space-y-4 px-6 py-5">
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-md border border-gray-200 px-4 py-4 text-center">
                <div>
                  <div className="text-xs uppercase tracking-wide text-gray-500">Avant</div>
                  <div className={`text-lg font-semibold tabular-nums ${currentBase < 0 ? 'text-red-700' : 'text-gray-900'}`}>{fmt(inUnit(currentBase))}</div>
                  <div className="text-xs text-gray-500">{unit.label}</div>
                </div>
                <ArrowRight size={18} className="text-gray-400" aria-hidden="true" />
                <div>
                  <div className="text-xs uppercase tracking-wide text-gray-500">Après</div>
                  <div className="text-lg font-semibold tabular-nums text-blue-700">{fmt(typed)}</div>
                  <div className="text-xs text-gray-500">{unit.label}</div>
                </div>
              </div>
              <dl className="space-y-1.5 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-gray-600">Écart</dt>
                  <dd className={`font-semibold tabular-nums ${ecartBase < 0 ? 'text-red-700' : 'text-green-700'}`}>
                    {signed(inUnit(ecartBase))} {unit.label}{!isBaseUnit && ` (${signed(ecartBase)} ${target?.baseUnitLabel})`}
                  </dd>
                </div>
                {!isBaseUnit && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-gray-600">Nouveau stock</dt>
                    <dd className="font-semibold tabular-nums">{fmt(newBase)} {target?.baseUnitLabel}</dd>
                  </div>
                )}
                <div className="flex justify-between gap-4">
                  <dt className="text-gray-600">Motif</dt>
                  <dd className="text-right font-medium text-gray-900">{motif.trim()}</dd>
                </div>
              </dl>
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                L'écart est appliqué sur le dernier lot (snapshot) de l'article et la correction est enregistrée dans le journal avec votre nom.
              </p>
              {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
            </div>
          )}

          <DialogFooter className="gap-2 border-t border-gray-200 px-6 py-4">
            {step === 'edit' ? (
              <>
                <button type="button" onClick={onClose} className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
                  Annuler
                </button>
                <button type="submit" disabled={!canCheck} className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-300">
                  Vérifier
                </button>
              </>
            ) : (
              <>
                <button type="button" disabled={isLoading} onClick={() => { setError(''); setStep('edit'); }} className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                  Retour
                </button>
                <button type="submit" disabled={isLoading} className="inline-flex items-center gap-2 rounded-md bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60">
                  {isLoading && <LoaderCircle size={16} className="animate-spin" />}
                  Confirmer
                </button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default StockQuantityEditDialog;
