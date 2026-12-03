import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, Search, ChevronDown, ChevronUp } from 'lucide-react';
import PriceAnomalyCorrectionDialog from './PriceAnomalyCorrectionDialog';
import { useGetPriceAnomaliesQuery } from '../store/api/priceAnomaliesApi';
import type { PriceAnomalyRow } from '../store/api/priceAnomaliesApi';
import type { Product } from '../types';

const ProductFormModal=React.lazy(()=>import('./ProductFormModal'));
const amount=(value:number)=>new Intl.NumberFormat('fr-FR',{maximumFractionDigits:6}).format(value);

const PriceAnomalyAlerts:React.FC=()=>{
  const [expanded,setExpanded]=useState(false);
  const [reason,setReason]=useState('');
  const [page,setPage]=useState(1);
  const [input,setInput]=useState('');
  const [q,setQ]=useState('');
  const [editing,setEditing]=useState<PriceAnomalyRow|null>(null);
  const [correcting,setCorrecting]=useState<PriceAnomalyRow|null>(null);
  const [notice,setNotice]=useState('');
  const {data,isLoading,isError,isFetching,refetch}=useGetPriceAnomaliesQuery({page,reason:reason||undefined,q:q||undefined},{pollingInterval:60000,refetchOnFocus:true,refetchOnReconnect:true});
  return <section className="mt-6 rounded-xl border border-amber-200 bg-white shadow-sm" aria-label="Anomalies des prix">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-100 bg-amber-50 px-5 py-4">
      <div className="flex items-start gap-3"><AlertTriangle className="mt-1 shrink-0 text-amber-600" size={23}/><div>
        <h2 className="text-lg font-semibold text-gray-900">Anomalies des prix</h2>
        <p className="text-sm text-gray-600">{isLoading?'Vérification des prix…':data?`${data.summary.total} lignes à vérifier · ${data.summary.products} produits et ${data.summary.variants} variantes`:'Vérification indisponible'}</p>
      </div></div>
      <div className="flex gap-2">
        <button type="button" onClick={()=>refetch()} disabled={isFetching} aria-label="Actualiser les anomalies" className="rounded-lg border border-amber-300 bg-white p-2 text-amber-900 disabled:opacity-50"><RefreshCw size={17} className={isFetching?'animate-spin':''}/></button>
        <button type="button" onClick={()=>setExpanded(value=>!value)} aria-expanded={expanded} className="inline-flex items-center gap-2 rounded-lg bg-amber-700 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-800">{expanded?'Masquer les lignes':'Voir les lignes'}{expanded?<ChevronUp size={17}/>:<ChevronDown size={17}/>}</button>
      </div>
    </div>
    {isError&&<p role="alert" className="px-5 py-4 text-sm text-red-700">Impossible de charger les anomalies. Réessayez avec Actualiser.</p>}
    {data&&<div className="flex flex-wrap gap-2 px-5 py-4">
      <button type="button" aria-pressed={!reason} onClick={()=>{setReason('');setPage(1);setExpanded(true);}} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${!reason?'border-amber-700 bg-amber-700 text-white':'border-gray-200 text-gray-700'}`}>Toutes · {data.summary.total}</button>
      {Object.entries(data.labels).map(([code,label])=><button key={code} type="button" aria-pressed={reason===code} onClick={()=>{setReason(code);setPage(1);setExpanded(true);}} className={`rounded-full border px-3 py-1.5 text-xs ${reason===code?'border-amber-700 bg-amber-700 text-white':'border-gray-200 bg-gray-50 text-gray-700 hover:bg-amber-50'}`}>{label} · {data.summary.counts[code]||0}</button>)}
    </div>}
    {expanded&&<div className="px-5 pb-5">
      <p className="mb-3 text-xs text-gray-500">Produits normaux seulement (onglet « Produits » du Stock) : services, produits non stockables et archives exclus. Prix affichés dans Stock, dans l’unité de base. PV2 et PV3 sont contrôlés seulement s’ils sont renseignés.</p>
      {notice&&<p role="status" className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900"><CheckCircle2 size={16}/>{notice}</p>}
      <form onSubmit={event=>{event.preventDefault();setQ(input.trim());setPage(1);}} className="mb-4 flex flex-wrap gap-2">
        <input aria-label="Rechercher une anomalie par produit ou référence" value={input} onChange={event=>setInput(event.target.value)} placeholder="Référence, produit ou variante" className="min-w-52 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm"/>
        <button type="submit" className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm"><Search size={16}/>Rechercher</button>
      </form>
      <div className="overflow-x-auto rounded-lg border border-gray-200">
        <table className="w-full text-left text-sm"><thead className="bg-gray-50 text-xs text-gray-500"><tr>
          <th className="px-3 py-3">Produit / variante</th>{['PA','Coût revient','Gros','PV1','PV2','PV3'].map(label=><th key={label} className="whitespace-nowrap px-3 py-3 text-right">{label} (DH)</th>)}<th className="px-3 py-3">Alertes</th><th className="px-3 py-3">Action</th>
        </tr></thead><tbody className="divide-y divide-gray-100">
          {data?.data.map(row=><tr key={`${row.product_id}:${row.variant_id||0}`}>
            <td className="min-w-52 px-3 py-3"><span className="block font-medium text-gray-900">{row.designation}</span>{row.variant_name&&<span className="block text-blue-700">{row.variant_name}</span>}<span className="text-xs text-gray-500">Réf. {row.reference} · {row.base_unit}</span></td>
            {Object.entries(row.prices).map(([field,value])=>{
              const optionalMissing=value===0&&(field==='prix_vente_2'||field==='prix_vente_3');
              return <td key={field} className={`whitespace-nowrap px-3 py-3 text-right tabular-nums ${optionalMissing?'text-gray-400':value===0?'font-semibold text-red-700':'text-gray-800'}`}>{optionalMissing?'—':amount(value)}</td>;
            })}
            <td className="min-w-48 px-3 py-3"><div className="flex flex-wrap gap-1">{row.reasons.map(code=><span key={code} className="rounded bg-red-50 px-2 py-1 text-xs text-red-700">{data.labels[code]}</span>)}</div></td>
            <td className="px-3 py-3"><button type="button" onClick={()=>{setNotice('');setCorrecting(row);}} className="rounded-lg border border-blue-200 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50">Ouvrir la fiche</button></td>
          </tr>)}
          {data?.data.length===0&&<tr><td colSpan={9} className="px-3 py-7 text-center text-gray-500">Aucune anomalie pour cette recherche.</td></tr>}
        </tbody></table>
      </div>
      {data&&<div className="mt-3 flex items-center justify-between gap-3 text-sm text-gray-600"><span>{data.meta.total} lignes · Page {page} / {Math.max(1,data.meta.totalPages)}</span><div className="flex gap-2">
        <button type="button" disabled={page<=1||isFetching} onClick={()=>setPage(value=>value-1)} className="rounded border px-3 py-1.5 disabled:opacity-40">Précédent</button>
        <button type="button" disabled={page>=data.meta.totalPages||isFetching} onClick={()=>setPage(value=>value+1)} className="rounded border px-3 py-1.5 disabled:opacity-40">Suivant</button>
      </div></div>}
    </div>}
    {correcting&&data&&<PriceAnomalyCorrectionDialog key={`${correcting.product_id}:${correcting.variant_id||0}`} row={correcting} labels={data.labels} canEditCostWholesale={!!data.can_edit_cost_wholesale}
      onClose={()=>setCorrecting(null)} onOpenFullForm={()=>{setEditing(correcting);setCorrecting(null);}}
      onFixed={row=>{setCorrecting(null);setNotice(`« ${[row.designation,row.variant_name].filter(Boolean).join(' – ')} » corrigé : ce n’est plus une anomalie.`);}}/>}
    {editing&&<React.Suspense fallback={<p className="p-4 text-sm">Chargement de la fiche…</p>}><ProductFormModal isOpen editingProduct={{id:editing.product_id,designation:editing.designation} as Product} onClose={()=>setEditing(null)} onProductUpdated={()=>{setEditing(null);refetch();}}/></React.Suspense>}
  </section>;
};
export default PriceAnomalyAlerts;
