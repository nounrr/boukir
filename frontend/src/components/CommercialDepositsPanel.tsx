import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ClipboardList, FileText, Package, Plus, Printer, Search, Trash2 } from 'lucide-react';
import {
  useCreateCommercialDepositMutation,
  useGetCommercialDepositCatalogQuery,
  useGetCommercialDepositsQuery,
  useGetOwnCommercialDepositsQuery,
} from '../store/api/commercialDepositsApi';
import type { CommercialDeposit, CommercialDepositItem, DepositCatalogProduct } from '../store/api/commercialDepositsApi';
import type { CommercialEmployee } from '../store/api/commercialManagementApi';
import { EmptyState, ErrorBanner, Modal, Spinner, errorMessage, formatDay, inputClass, labelClass, secondaryButton, todayInput } from './projets/shared';
import { showSuccess } from '../utils/notifications';
import { documentLogoHtml, printWhenImagesReady } from '../../../shared/documentBranding.js';

const actionClass = 'inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 disabled:cursor-not-allowed disabled:opacity-50';
const quantityFormat = new Intl.NumberFormat('fr-MA', { maximumFractionDigits: 6 });
const quantityText = (quantity: number) => quantityFormat.format(quantity);
const commercialName = (employee: CommercialEmployee) => employee.nom_complet || employee.cin;

function printDeposit(deposit: CommercialDeposit): boolean {
  const popup = window.open('', '_blank');
  if (!popup) return false;
  popup.opener = null;
  const escape = (value: string | number | null) => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char] || char));
  const rows = deposit.items.map((item, index) => `<tr><td>${index + 1}</td><td>${escape(item.designation)}</td><td>${escape(item.variant_name || '—')}</td><td>${escape(item.unit_name || 'Unité')}</td><td class="quantity">${escape(quantityText(item.quantite))}</td></tr>`).join('');
  popup.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(deposit.numero)} - Bon de mise à disposition commerciale</title><style>
    @page{size:A4;margin:12mm}*{box-sizing:border-box}body{font:13px/1.5 Arial,sans-serif;color:#172033;background:#f1f5f9;margin:0}
    .toolbar{padding:12px;text-align:center;background:white;border-bottom:1px solid #cbd5e1}.toolbar button{background:#3730a3;color:#fff;border:0;border-radius:5px;padding:10px 18px;cursor:pointer;font-weight:bold}
    main{background:white;max-width:210mm;margin:18px auto;padding:15mm}header{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #3730a3;padding-bottom:16px;margin-bottom:20px}
    .brand{font-weight:700;color:#3730a3;font-size:18px;letter-spacing:.05em}h1{font-size:21px;line-height:1.25;margin:4px 0 0}h2{font-size:15px;margin:0 0 8px}p{margin:0}header aside{text-align:right;white-space:nowrap;font-weight:bold}
    .info{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:16px 0}.info section{padding:12px;border:1px solid #d1d5db}.label{display:block;font-size:11px;text-transform:uppercase;color:#475569}
    table{width:100%;border-collapse:collapse}thead{display:table-header-group}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left;overflow-wrap:anywhere}th{background:#f1f5f9}.quantity{text-align:right;font-weight:bold}tr{break-inside:avoid}
    .note{margin-top:20px;white-space:pre-wrap;overflow-wrap:anywhere}.signatures{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:32px;break-inside:avoid}.signatures div{border:1px solid #cbd5e1;min-height:90px;padding:10px;font-weight:bold}footer{margin-top:28px;padding-top:10px;border-top:1px solid #cbd5e1;text-align:center;font-size:11px;color:#475569;break-inside:avoid}
    @media(max-width:600px){main{padding:16px;margin:8px}header{display:block}header aside{text-align:left;margin-top:12px}}@media print{body{background:white}.toolbar{display:none}main{padding:0;margin:0;max-width:none}}
    </style></head><body><div class="toolbar"><button onclick="window.print()">Imprimer / Enregistrer en PDF</button></div><main><header><div><div class="brand">${documentLogoHtml()}</div><h1>Bon de mise à disposition commerciale</h1></div><aside>N° ${escape(deposit.numero)}</aside></header>
    <div class="info"><section><span class="label">Commercial destinataire</span><strong>${escape(deposit.commercial_nom)}</strong></section><section><span class="label">Date de remise</span><strong>${escape(formatDay(deposit.date_remise))}</strong></section></div>
    <h2>Produits confiés pour la vente</h2><table><thead><tr><th>N°</th><th>Produit</th><th>Variante</th><th>Unité</th><th class="quantity">Quantité</th></tr></thead><tbody>${rows}</tbody></table>
    ${deposit.note ? `<div class="note"><h2>Observation</h2><p>${escape(deposit.note)}</p></div>` : ''}
    <div class="signatures"><div>Signature de remise</div><div>Signature du commercial</div></div><footer>Service de facturation : +212 677-608611</footer></main></body></html>`);
  popup.document.close();
  popup.focus();
  void printWhenImagesReady(popup);
  return true;
}

function DepositDetails({ deposit, onClose }: { deposit: CommercialDeposit; onClose: () => void }) {
  const [error, setError] = useState('');
  return (
    <Modal title={`Bon de mise à disposition · ${deposit.numero}`} wide onClose={onClose}
      footer={<><button type="button" className={secondaryButton} onClick={onClose}>Fermer</button><button type="button" className={actionClass} onClick={() => { if (!printDeposit(deposit)) setError('Autorisez les fenêtres contextuelles pour afficher le bon à imprimer.'); }}><Printer className="h-4 w-4" /> Imprimer / PDF</button></>}>
      <div className="space-y-5">
        <ErrorBanner message={error} />
        <div className="grid gap-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 sm:grid-cols-2">
          <div><span className={labelClass}>Commercial destinataire</span><p className="font-semibold text-slate-900">{deposit.commercial_nom}</p></div>
          <div><span className={labelClass}>Date de remise</span><p className="font-semibold text-slate-900">{formatDay(deposit.date_remise)}</p></div>
        </div>
        <section>
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Produits confiés</h3>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[440px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600"><tr><th scope="col" className="px-3 py-3">Produit</th><th scope="col" className="px-3 py-3">Variante</th><th scope="col" className="px-3 py-3">Unité</th><th scope="col" className="px-3 py-3 text-right">Quantité</th></tr></thead>
              <tbody>{deposit.items.map((item: CommercialDepositItem) => <tr key={item.id} className="border-t border-slate-100"><td className="px-3 py-3 font-medium text-slate-900">{item.designation}</td><td className="px-3 py-3 text-slate-600">{item.variant_name || '—'}</td><td className="px-3 py-3 text-slate-600">{item.unit_name || 'Unité'}</td><td className="px-3 py-3 text-right font-semibold tabular-nums text-indigo-900">{quantityText(item.quantite)}</td></tr>)}</tbody>
            </table>
          </div>
        </section>
        {deposit.note && <section><span className={labelClass}>Observation</span><p className="whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{deposit.note}</p></section>}
      </div>
    </Modal>
  );
}

interface DraftLine {
  key: number;
  product: DepositCatalogProduct;
  variantId: number | null;
  unitId: number | null;
  quantity: string;
}
const availableUnits = (product: DepositCatalogProduct) => product.units.filter(unit => Number(unit.is_default) === 1 || Number(unit.conversion_factor) > 0);
const requiresVariant = (line: DraftLine) => Number(line.product.has_variants) === 1 && Number(line.product.is_obligatoire_variant) === 1;
const lineValid = (line: DraftLine) => {
  const quantity = Number(line.quantity);
  return Number.isFinite(quantity) && quantity > 0 && quantity < 1e10 && Number(quantity.toFixed(6)) === quantity && (!requiresVariant(line) || line.variantId != null);
};

function DepositForm({ employees, selected, onClose, onCreated }: { employees: CommercialEmployee[]; selected?: number; onClose: () => void; onCreated: (deposit: CommercialDeposit) => void }) {
  const [commercialId, setCommercialId] = useState(selected ?? 0);
  const [date, setDate] = useState(todayInput());
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [querySearch, setQuerySearch] = useState('');
  const [page, setPage] = useState(1);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [error, setError] = useState('');
  const [create, creation] = useCreateCommercialDepositMutation();
  useEffect(() => { const timeout = window.setTimeout(() => { setQuerySearch(search.trim()); setPage(1); }, 250); return () => window.clearTimeout(timeout); }, [search]);
  const catalog = useGetCommercialDepositCatalogQuery({ search: querySearch, page });
  const busy = creation.isLoading;
  const canSubmit = !!commercialId && !!date && lines.length > 0 && lines.every(lineValid);
  const add = (product: DepositCatalogProduct) => {
    if (lines.length >= 100) return;
    setLines(previous => [...previous, {
      key: nextKey,
      product,
      variantId: null,
      unitId: availableUnits(product).find(unit => Number(unit.is_default) === 1)?.id ?? null,
      quantity: '1',
    }]);
    setNextKey(previous => previous + 1);
  };
  const updateLine = (key: number, change: Partial<DraftLine>) => setLines(previous => previous.map(line => line.key === key ? { ...line, ...change } : line));
  return (
    <Modal title="Nouveau bon de mise à disposition" wide onClose={onClose} busy={busy} footer={<>
      <div className="mr-auto flex items-center text-sm font-medium text-slate-600">{lines.length} ligne{lines.length !== 1 ? 's' : ''} de produit</div>
      <button type="button" className={secondaryButton} disabled={busy} onClick={onClose}>Annuler</button>
      <button type="submit" form="commercial-deposit-form" className={actionClass} disabled={busy || !canSubmit}>{busy ? 'Enregistrement…' : 'Enregistrer le bon'}</button>
    </>}>
      <form id="commercial-deposit-form" className="space-y-5" onSubmit={async event => {
        event.preventDefault();
        if (!canSubmit || busy) return;
        setError('');
        try {
          const deposit = await create({ commercial_id: commercialId, date_remise: date, note: note.trim() || null, items: lines.map(line => ({ product_id: line.product.id, variant_id: line.variantId, unit_id: line.unitId, quantite: Number(line.quantity) })) }).unwrap();
          showSuccess('Bon de mise à disposition enregistré.');
          onCreated(deposit);
        } catch (cause) { setError(errorMessage(cause)); }
      }}>
        <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 text-sm text-indigo-900">Enregistrez les produits que vous remettez au commercial pour qu'il puisse les vendre ultérieurement.</div>
        <ErrorBanner message={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className={labelClass}>Commercial destinataire</span><select required className={inputClass} value={commercialId || ''} onChange={event => setCommercialId(Number(event.target.value))}><option value="" disabled>Choisir un commercial</option>{employees.map(employee => <option key={employee.id} value={employee.id}>{commercialName(employee)}</option>)}</select></label>
          <label><span className={labelClass}>Date de remise</span><input type="date" required className={inputClass} value={date} onChange={event => setDate(event.target.value)} /></label>
        </div>
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <section className="min-w-0 rounded-xl border border-slate-200">
            <div className="border-b border-slate-200 p-3"><h3 className="mb-2 text-sm font-semibold text-slate-900">Rechercher des produits</h3><div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden /><input className={`${inputClass} pl-9`} value={search} onChange={event => setSearch(event.target.value)} placeholder="Désignation du produit…" aria-label="Rechercher un produit" /></div></div>
            <div className="max-h-[280px] overflow-y-auto">
              {catalog.isFetching ? <Spinner label="Recherche des produits…" /> : catalog.isError ? <div className="space-y-2 p-3"><ErrorBanner message={errorMessage(catalog.error)} /><button type="button" className={secondaryButton} onClick={() => catalog.refetch()}>Réessayer</button></div> : !catalog.data?.products.length ? <p className="p-5 text-center text-sm text-slate-500">Aucun produit trouvé.</p> : catalog.data.products.map(product => <div key={product.id} className="flex items-center gap-3 border-b border-slate-100 px-3 py-2.5 last:border-0"><span className="min-w-0 flex-1 break-words text-xs font-medium text-slate-800">{product.designation}</span><button type="button" disabled={lines.length >= 100 || busy} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-indigo-200 bg-white text-indigo-700 transition hover:bg-indigo-50 disabled:opacity-40" aria-label={`Ajouter ${product.designation}`} onClick={() => add(product)}><Plus className="h-4 w-4" /></button></div>)}
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 px-3 py-2 text-xs text-slate-500"><button type="button" className={secondaryButton} disabled={page <= 1 || catalog.isFetching} onClick={() => setPage(previous => previous - 1)} aria-label="Page précédente"><ChevronLeft className="h-4 w-4" /></button><span>Page {page}</span><button type="button" className={secondaryButton} disabled={!catalog.data?.hasMore || catalog.isFetching} onClick={() => setPage(previous => previous + 1)} aria-label="Page suivante"><ChevronRight className="h-4 w-4" /></button></div>
          </section>
          <section className="min-w-0 overflow-hidden rounded-xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-3"><h3 className="text-sm font-semibold text-slate-900">Produits confiés</h3><span className="rounded bg-indigo-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-indigo-800">{lines.length}</span></div>
            {!lines.length ? <div className="flex min-h-40 flex-col items-center justify-center gap-2 p-5 text-center text-xs text-slate-500"><Package className="h-7 w-7 text-slate-400" /> Ajoutez les produits remis au commercial.</div> : <div className="max-h-[320px] divide-y divide-slate-100 overflow-y-auto">{lines.map(line => <article key={line.key} className="space-y-2 p-3">
              <div className="flex items-start gap-2"><p className="min-w-0 flex-1 break-words text-sm font-medium text-slate-900">{line.product.designation}</p><button type="button" disabled={busy} className="shrink-0 rounded-md p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-40" aria-label={`Retirer ${line.product.designation}`} onClick={() => setLines(previous => previous.filter(item => item.key !== line.key))}><Trash2 className="h-4 w-4" /></button></div>
              <div className="grid gap-2 sm:grid-cols-2">
                {line.product.variants.length > 0 && <label><span className={labelClass}>Variante{requiresVariant(line) ? ' *' : ''}</span><select className={inputClass} required={requiresVariant(line)} value={line.variantId ?? ''} onChange={event => updateLine(line.key, { variantId: event.target.value ? Number(event.target.value) : null })}><option value="">Sélectionner</option>{line.product.variants.map(variant => <option key={variant.id} value={variant.id}>{variant.variant_name}</option>)}</select></label>}
                {availableUnits(line.product).length > 0 && <label><span className={labelClass}>Unité</span><select className={inputClass} value={line.unitId ?? ''} onChange={event => updateLine(line.key, { unitId: event.target.value ? Number(event.target.value) : null })}><option value="">Unité de base</option>{availableUnits(line.product).map(unit => <option key={unit.id} value={unit.id}>{unit.unit_name}</option>)}</select></label>}
                <label><span className={labelClass}>Quantité</span><input className={`${inputClass} tabular-nums`} type="number" required step="0.000001" min="0.000001" max="9999999999.999999" value={line.quantity} onChange={event => updateLine(line.key, { quantity: event.target.value })} /></label>
              </div>
            </article>)}</div>}
          </section>
        </div>
        <label className="block"><span className={labelClass}>Observation (facultative)</span><textarea className={inputClass} rows={2} maxLength={2000} value={note} onChange={event => setNote(event.target.value)} placeholder="Précision sur les produits confiés…" /></label>
      </form>
    </Modal>
  );
}

export default function CommercialDepositsPanel({ mode, employees = [], selectedCommercial }: { mode: 'management' | 'personal'; employees?: CommercialEmployee[]; selectedCommercial?: number }) {
  const management = mode === 'management';
  const [commercialFilter, setCommercialFilter] = useState(selectedCommercial || 0);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [detail, setDetail] = useState<CommercialDeposit | null>(null);
  const managementQuery = useGetCommercialDepositsQuery(commercialFilter ? { commercial_id: commercialFilter } : undefined, { skip: !management });
  const personalQuery = useGetOwnCommercialDepositsQuery(undefined, { skip: management });
  const query = management ? managementQuery : personalQuery;
  const records = query.currentData || [];
  const normalizedSearch = search.trim().toLocaleLowerCase('fr');
  const filtered = records.filter(record => !normalizedSearch || [record.numero, record.commercial_nom, record.note, ...record.items.map(item => item.designation)].some(value => String(value ?? '').toLocaleLowerCase('fr').includes(normalizedSearch)));
  const createButton = <button type="button" className={actionClass} disabled={!employees.length} onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> Nouveau bon</button>;
  return (
    <section className="space-y-4" aria-label="Bons de mise à disposition commerciale">
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex min-w-0 gap-3"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-indigo-100 text-indigo-800"><ClipboardList className="h-6 w-6" /></span><div><h2 className="text-lg font-bold text-slate-950 sm:text-xl">{management ? 'Bons de mise à disposition commerciale' : 'Produits confiés'}</h2><p className="mt-1 text-sm text-slate-600">{management ? 'Suivez les produits que vous remettez à vos commerciaux pour la vente.' : 'Retrouvez les produits qui vous ont été remis pour la vente.'}</p></div></div>
        {management && createButton}
      </header>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden /><input className={`${inputClass} pl-9`} aria-label="Rechercher un bon de mise à disposition" value={search} onChange={event => setSearch(event.target.value)} placeholder="Rechercher par n° de bon ou produit…" /></div>
        {management && <select className={`${inputClass} sm:max-w-64`} value={commercialFilter} onChange={event => setCommercialFilter(Number(event.target.value))} aria-label="Filtrer les bons par commercial"><option value={0}>Tous les commerciaux</option>{employees.map(employee => <option key={employee.id} value={employee.id}>{commercialName(employee)}</option>)}</select>}
      </div>
      {query.isFetching && !query.currentData ? <Spinner /> : query.isError ? <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-5"><ErrorBanner message={errorMessage(query.error)} /><button className={secondaryButton} type="button" onClick={() => query.refetch()}>Réessayer</button></div> : !filtered.length ? <EmptyState icon={ClipboardList} title={records.length ? 'Aucun bon correspondant à votre recherche' : 'Aucun bon de mise à disposition'} hint={records.length ? 'Modifiez la recherche pour retrouver un bon.' : management ? 'Enregistrez votre première remise de produits à un commercial.' : 'Vos prochains bons apparaîtront ici.'} action={management && !records.length ? createButton : undefined} /> : <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-600">{filtered.length} bon{filtered.length !== 1 ? 's' : ''}{query.isFetching && ' · Actualisation…'}</div>
        <div className="overflow-x-auto"><table className="w-full min-w-[530px] text-left text-sm"><thead className="text-xs font-semibold text-slate-500"><tr><th scope="col" className="px-4 py-3">N° du bon</th>{management && <th scope="col" className="px-4 py-3">Commercial</th>}<th scope="col" className="px-4 py-3">Date de remise</th><th scope="col" className="px-4 py-3">Produits</th><th scope="col" className="px-4 py-3" aria-label="Consulter" /></tr></thead>
          <tbody>{filtered.map(record => <tr key={record.id} className="border-t border-slate-100 transition hover:bg-slate-50"><td className="px-4 py-3 font-semibold tabular-nums text-indigo-900"><button type="button" className="hover:underline" onClick={() => setDetail(record)}>{record.numero}</button></td>{management && <td className="px-4 py-3 font-medium text-slate-800">{record.commercial_nom}</td>}<td className="px-4 py-3 text-slate-600">{formatDay(record.date_remise)}</td><td className="px-4 py-3"><span className="rounded bg-slate-100 px-2 py-1 text-xs font-medium tabular-nums text-slate-700">{record.items.length} ligne{record.items.length !== 1 ? 's' : ''}</span></td><td className="px-4 py-3 text-right"><button type="button" onClick={() => setDetail(record)} className={secondaryButton}><FileText className="h-4 w-4" /> Voir le bon</button></td></tr>)}</tbody>
        </table></div>
      </div>}
      {creating && management && <DepositForm employees={employees} selected={commercialFilter || undefined} onClose={() => setCreating(false)} onCreated={deposit => { setCreating(false); setCommercialFilter(deposit.commercial_id); setSearch(''); setDetail(deposit); }} />}
      {detail && <DepositDetails deposit={detail} onClose={() => setDetail(null)} />}
    </section>
  );
}
