import { useEffect, useState } from 'react';
import type { ElementType, ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, BriefcaseBusiness, Check, ChevronLeft, ChevronRight, ClipboardList, FileText, FolderKanban, Home, KeyRound, LogOut, Package, Pencil, Plus, Search, Tags, Trash2, Users } from 'lucide-react';
import { useAppDispatch, useAuth } from '../hooks/redux';
import { logout } from '../store/slices/authSlice';
import { api } from '../store/api/apiSlice';
import {
  useCreateSpaceBonMutation, useCreateSpaceClientMutation, useGetSpaceBonQuery, useGetSpaceBonsQuery,
  useGetSpaceBrandsQuery, useGetSpaceCatalogQuery, useGetSpaceCategoriesQuery, useGetSpaceClientsQuery,
  useGetSpaceDashboardQuery, useGetSpaceProjectsQuery, useUpdateSpaceClientMutation, useUpdateSpaceBonMutation,
} from '../store/api/commercialSpaceApi';
import type { SpaceClient, SpaceClientInput, SpaceProduct, SpaceBonDetail } from '../store/api/commercialSpaceApi';
import CommercialDepositsPanel from '../components/CommercialDepositsPanel';
import { EmptyState, ErrorBanner, Modal, Spinner, errorMessage, formatDay, formatMoney, formatQty, inputClass, labelClass, secondaryButton } from '../components/projets/shared';

const actionClass = 'inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 disabled:cursor-not-allowed disabled:opacity-50';
const panelClass = 'overflow-hidden rounded-xl border border-slate-200 bg-white';
const tabs = [
  { key: 'home', label: 'Accueil', icon: Home }, { key: 'clients', label: 'Mes clients', icon: Users },
  { key: 'bons', label: 'Mes bons', icon: FileText }, { key: 'mises-a-disposition', label: 'Produits confiés', icon: ClipboardList }, { key: 'stock', label: 'Stock', icon: Package },
  { key: 'brands', label: 'Marques', icon: Tags }, { key: 'categories', label: 'Catégories', icon: FolderKanban },
  { key: 'projects', label: 'Mes projets', icon: BriefcaseBusiness },
] as const;
type Tab = typeof tabs[number]['key'];

function useSearchDelay(value: string) {
  const [delayed, setDelayed] = useState(value);
  useEffect(() => { const timer = setTimeout(() => setDelayed(value), 250); return () => clearTimeout(timer); }, [value]);
  return delayed;
}

function Retry({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="space-y-3 rounded-xl border border-red-200 bg-white p-5"><ErrorBanner message={errorMessage(error)} /><button type="button" onClick={retry} className={secondaryButton}>Réessayer</button></div>;
}

function PageHeading({ title, hint, children }: { title: string; hint: string; children?: ReactNode }) {
  return <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-bold tracking-tight text-slate-950">{title}</h2><p className="mt-1 text-sm text-slate-600">{hint}</p></div>{children}</div>;
}

function SearchField({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return <div className="relative"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" /><input type="search" value={value} onChange={event => onChange(event.target.value)} placeholder={label} aria-label={label} className={`${inputClass} pl-9`} /></div>;
}

function HomePanel({ go }: { go: (tab: Tab) => void }) {
  const query = useGetSpaceDashboardQuery();
  if (query.isLoading) return <Spinner label="Chargement de votre tableau de bord…" />;
  if (query.isError) return <Retry error={query.error} retry={query.refetch} />;
  const data = query.data;
  const cards: { label: string; value: string; icon: ElementType; tab: Tab; hint: string }[] = [
    { label: 'Mes clients', value: String(data?.clients ?? 0), icon: Users, tab: 'clients', hint: 'Votre portefeuille' },
    { label: 'Mes bons commerciaux', value: String(data?.bons ?? 0), icon: FileText, tab: 'bons', hint: 'Vos documents' },
    { label: 'Mes projets', value: String(data?.projets ?? 0), icon: FolderKanban, tab: 'projects', hint: 'Vos affectations' },
  ];
  return <><PageHeading title="Mon tableau de bord" hint="Retrouvez votre activité et votre portefeuille commercial." />
    <section className="mb-5 flex flex-wrap items-center justify-between gap-5 rounded-xl bg-indigo-950 p-6 text-white sm:p-8"><div><p className="text-sm font-medium text-indigo-200">Chiffre d’affaires de mes bons</p><p className="mt-2 text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">{formatMoney(data?.chiffreAffaires)}</p></div><button type="button" onClick={() => go('bons')} className="inline-flex items-center gap-2 rounded-lg border border-indigo-700 bg-indigo-900 px-4 py-2.5 text-sm font-semibold transition hover:bg-indigo-800">Consulter mes bons <ArrowRight className="h-4 w-4" /></button></section>
    <div className="grid gap-4 sm:grid-cols-3">{cards.map(({ label, value, icon: Icon, tab, hint }) => <button type="button" key={tab} onClick={() => go(tab)} className="group rounded-xl border border-slate-200 bg-white p-5 text-left transition hover:border-indigo-300 hover:shadow-sm"><div className="flex items-center justify-between"><Icon className="h-5 w-5 text-indigo-700" /><ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-indigo-700" /></div><p className="mt-5 text-3xl font-bold tabular-nums text-slate-950">{value}</p><p className="mt-1 text-sm font-semibold text-slate-800">{label}</p><p className="mt-1 text-xs text-slate-500">{hint}</p></button>)}</div>
    <section className={`${panelClass} mt-6 p-5`}><h3 className="font-semibold text-slate-900">Préparer un bon commercial</h3><p className="mt-1 text-sm text-slate-600">Consultez le stock disponible, puis choisissez un client de votre portefeuille.</p><div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={() => go('stock')} className={secondaryButton}><Package className="h-4 w-4" /> Voir le stock</button><button type="button" onClick={() => go('clients')} className={secondaryButton}><Users className="h-4 w-4" /> Mes clients</button></div></section>
  </>;
}

function ClientForm({ initial, onClose, onSaved }: { initial: SpaceClient | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<SpaceClientInput>({ nom_complet: initial?.nom_complet || '', telephone: initial?.telephone || '', email: initial?.email || '', adresse: initial?.adresse || '' });
  const [create, creation] = useCreateSpaceClientMutation();
  const [update, updating] = useUpdateSpaceClientMutation();
  const [error, setError] = useState('');
  const busy = creation.isLoading || updating.isLoading;
  return <Modal title={initial ? 'Modifier mon client' : 'Ajouter un client'} onClose={onClose} busy={busy} footer={<><button type="button" onClick={onClose} disabled={busy} className={secondaryButton}>Annuler</button><button type="submit" form="space-client-form" disabled={busy} className={actionClass}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button></>}>
    <form id="space-client-form" className="space-y-4" onSubmit={async event => {
      event.preventDefault(); if (busy) return; setError('');
      const changes = { nom_complet: form.nom_complet.trim(), telephone: form.telephone?.trim() || null, email: form.email?.trim() || null, adresse: form.adresse?.trim() || null };
      try { if (initial) await update({ id: initial.id, changes }).unwrap(); else await create(changes).unwrap(); onSaved(); } catch (cause) { setError(errorMessage(cause)); }
    }}><ErrorBanner message={error} />
      <label className="block"><span className={labelClass}>Nom / société</span><input required autoFocus maxLength={180} value={form.nom_complet} onChange={event => setForm({ ...form, nom_complet: event.target.value })} className={inputClass} /></label>
      <div className="grid gap-4 sm:grid-cols-2"><label><span className={labelClass}>Téléphone</span><input type="tel" maxLength={50} value={form.telephone || ''} onChange={event => setForm({ ...form, telephone: event.target.value })} className={inputClass} /></label><label><span className={labelClass}>E-mail</span><input type="email" maxLength={254} value={form.email || ''} onChange={event => setForm({ ...form, email: event.target.value })} className={inputClass} /></label></div>
      <label className="block"><span className={labelClass}>Adresse</span><textarea rows={3} maxLength={1000} value={form.adresse || ''} onChange={event => setForm({ ...form, adresse: event.target.value })} className={inputClass} /></label>
      <p className="text-xs text-slate-500">Ce client sera rattaché à votre portefeuille commercial.</p>
    </form>
  </Modal>;
}

// Aussi affiché seul comme page « Mes clients » de l'application (route /mes-clients).
export function ClientsPanel() {
  const query = useGetSpaceClientsQuery();
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState<{ client: SpaceClient | null } | null>(null);
  const clients = (query.data || []).filter(client => `${client.nom_complet} ${client.telephone || ''} ${client.email || ''}`.toLocaleLowerCase('fr').includes(search.toLocaleLowerCase('fr')));
  return <><PageHeading title="Mes clients" hint="Gérez les coordonnées de votre portefeuille." ><button type="button" onClick={() => setEditor({ client: null })} className={actionClass}><Plus className="h-4 w-4" /> Nouveau client</button></PageHeading>
    <div className="mb-4 max-w-lg"><SearchField value={search} onChange={setSearch} label="Rechercher un client…" /></div>
    {query.isLoading ? <Spinner /> : query.isError ? <Retry error={query.error} retry={query.refetch} /> : !clients.length ? <EmptyState icon={Users} title={search ? 'Aucun client trouvé' : 'Votre portefeuille commence ici'} hint={search ? 'Essayez un autre nom ou numéro.' : 'Ajoutez votre premier client pour préparer un bon commercial.'} /> : <div className="grid gap-3 md:grid-cols-2">{clients.map(client => <article key={client.id} className={`${panelClass} p-5`}><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="break-words font-semibold text-slate-900">{client.nom_complet}</h3><p className="mt-1 text-sm text-slate-600">{client.telephone || 'Téléphone non renseigné'}</p></div><button type="button" onClick={() => setEditor({ client })} aria-label={`Modifier ${client.nom_complet}`} className="rounded-md p-2 text-slate-500 hover:bg-indigo-50 hover:text-indigo-700"><Pencil className="h-4 w-4" /></button></div>{client.email && <p className="mt-2 break-all text-sm text-slate-600">{client.email}</p>}{client.adresse && <p className="mt-1 text-sm text-slate-500">{client.adresse}</p>}<div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-sm"><span className="text-slate-500">Solde</span><strong className="tabular-nums text-slate-900">{formatMoney(client.solde)}</strong></div></article>)}</div>}
    {editor && <ClientForm initial={editor.client} onClose={() => setEditor(null)} onSaved={() => setEditor(null)} />}
  </>;
}

interface BonLine { key: number; product: SpaceProduct; variantId: number | null; unitId: number | null; quantity: number }
function linePrice(line: BonLine) {
  const unit = line.product.units.find(value => value.id === line.unitId);
  const variant = line.product.variants.find(value => value.id === line.variantId);
  const factor = !unit || Number(unit.is_default) === 1 ? 1 : Number(unit.conversion_factor) || 1;
  return Number(variant?.prix_unitaire ?? line.product.prix_unitaire) * factor;
}

function NewBonForm({ initial, onClose, onSaved }: { initial?: SpaceBonDetail; onClose: () => void; onSaved: (numero: string) => void }) {
  const clients = useGetSpaceClientsQuery();
  const projects = useGetSpaceProjectsQuery();
  const [create, creating] = useCreateSpaceBonMutation();
  const [update, updating] = useUpdateSpaceBonMutation();
  const creation = initial ? updating : creating;
  const [search, setSearch] = useState('');
  const delayedSearch = useSearchDelay(search);
  const catalog = useGetSpaceCatalogQuery({ search: delayedSearch, page: 1 });
  const [clientId, setClientId] = useState(initial ? String(initial.client_id) : '');
  const [projectId, setProjectId] = useState(initial?.commercial_projet_id ? String(initial.commercial_projet_id) : '');
  const [address, setAddress] = useState(initial?.adresse_livraison || '');
  const [lines, setLines] = useState<BonLine[]>(() => initial?.items.map((item, key) => ({ key, product: initial.products.find(product => Number(product.id) === Number(item.product_id)) || { id: item.product_id, designation: item.designation, prix_unitaire: item.prix_unitaire, quantite: 0, categorie_id: null, brand_id: null, has_variants: 0, is_obligatoire_variant: 0, variants: [], units: [] }, variantId: item.variant_id, unitId: item.unit_id, quantity: Number(item.quantite) })) || []);
  const [nextKey, setNextKey] = useState(initial?.items.length || 0);
  const [error, setError] = useState('');
  const total = lines.reduce((sum, line) => sum + linePrice(line) * line.quantity, 0);
  const changeLine = (key: number, changes: Partial<BonLine>) => setLines(previous => previous.map(line => line.key === key ? { ...line, ...changes } : line));
  return <Modal title={initial ? `Modifier ${initial.numero}` : 'Nouveau bon commercial'} wide busy={creation.isLoading} onClose={onClose} footer={<><span className="mr-auto self-center text-sm text-slate-500">Total indicatif : <strong className="text-slate-950">{formatMoney(total)}</strong></span><button type="button" onClick={onClose} disabled={creation.isLoading} className={secondaryButton}>Annuler</button><button type="submit" form="space-bon-form" disabled={creation.isLoading || !clientId || !lines.length || clients.isError} className={actionClass}>{creation.isLoading ? 'Enregistrement…' : initial ? 'Enregistrer les modifications' : 'Créer le brouillon'}</button></>}>
    <form id="space-bon-form" className="space-y-5" onSubmit={async event => {
      event.preventDefault(); if (creation.isLoading) return; setError('');
      if (lines.some(line => !(line.quantity > 0) || !Number.isFinite(line.quantity))) { setError('Saisissez une quantité positive pour chaque ligne.'); return; }
      if (lines.some(line => Number(line.product.is_obligatoire_variant) === 1 && Number(line.product.has_variants) === 1 && !line.variantId)) { setError('Sélectionnez les variantes obligatoires.'); return; }
      const changes = { client_id: Number(clientId), commercial_projet_id: projectId ? Number(projectId) : null, adresse_livraison: address.trim(), items: lines.map(line => ({ product_id: line.product.id, variant_id: line.variantId, unit_id: line.unitId, quantite: line.quantity })) };
      try {
        if (initial) { await update({ id: initial.id, changes }).unwrap(); onSaved(initial.numero); }
        else { const saved = await create(changes).unwrap(); onSaved(saved.numero); }
      } catch (cause) { setError(errorMessage(cause)); }
    }}><ErrorBanner message={error} />
      <div className="grid gap-4 sm:grid-cols-2"><label><span className={labelClass}>Mon client</span><select required value={clientId} onChange={event => setClientId(event.target.value)} disabled={clients.isLoading} className={inputClass}><option value="">{clients.isLoading ? 'Chargement…' : 'Choisir un client'}</option>{clients.data?.map(client => <option key={client.id} value={client.id}>{client.nom_complet}</option>)}</select></label><label><span className={labelClass}>Projet (facultatif)</span><select value={projectId} onChange={event => setProjectId(event.target.value)} className={inputClass}><option value="">Sans projet</option>{projects.data?.map(project => <option key={project.id} value={project.id}>{project.nom}</option>)}</select></label></div>
      {clients.isError && <Retry error={clients.error} retry={clients.refetch} />}{!clients.isLoading && !clients.isError && !clients.data?.length && <p className="text-sm text-amber-800">Ajoutez d’abord un client dans « Mes clients ».</p>}
      {projects.isError && <Retry error={projects.error} retry={projects.refetch} />}
      <label className="block"><span className={labelClass}>Adresse de livraison</span><input value={address} maxLength={500} onChange={event => setAddress(event.target.value)} className={inputClass} /></label>
      <section className="rounded-lg border border-slate-200 bg-slate-50 p-3"><h3 className="mb-2 text-sm font-semibold text-slate-900">Ajouter des produits</h3><SearchField value={search} onChange={setSearch} label="Rechercher dans le catalogue…" />
        {catalog.isFetching ? <p role="status" className="p-3 text-sm text-slate-500">Recherche…</p> : catalog.isError ? <Retry error={catalog.error} retry={catalog.refetch} /> : <div className="mt-2 max-h-48 divide-y divide-slate-200 overflow-y-auto">{catalog.data?.products.map(product => <button key={product.id} type="button" className="flex w-full items-center justify-between gap-3 rounded px-2 py-2.5 text-left hover:bg-white" onClick={() => { setLines(previous => [...previous, { key: nextKey, product, variantId: null, unitId: product.units.find(unit => Number(unit.is_default) === 1)?.id ?? null, quantity: 1 }]); setNextKey(previous => previous + 1); }}><span className="min-w-0"><span className="block text-sm font-medium text-slate-900">{product.designation}</span><span className="text-xs text-slate-500">Stock : {formatQty(product.quantite)} · {formatMoney(product.prix_unitaire)}</span></span><Plus className="h-4 w-4 shrink-0 text-indigo-700" /></button>)}{!catalog.data?.products.length && <p className="p-3 text-sm text-slate-500">Aucun produit trouvé.</p>}</div>}
      </section>
      <div className="space-y-3">{lines.map(line => <div key={line.key} className="rounded-lg border border-slate-200 p-3"><div className="mb-3 flex items-start justify-between gap-2"><p className="text-sm font-semibold text-slate-900">{line.product.designation}</p><button type="button" aria-label={`Retirer ${line.product.designation}`} onClick={() => setLines(previous => previous.filter(item => item.key !== line.key))} className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700"><Trash2 className="h-4 w-4" /></button></div><div className="grid gap-3 sm:grid-cols-4">
        {!!line.product.variants.length && <label><span className={labelClass}>Variante</span><select required={Number(line.product.is_obligatoire_variant) === 1} value={line.variantId || ''} onChange={event => changeLine(line.key, { variantId: Number(event.target.value) || null })} className={inputClass}><option value="">Choisir une variante</option>{line.product.variants.map(variant => <option key={variant.id} value={variant.id}>{variant.variant_name} · stock {formatQty(variant.quantite)}</option>)}</select></label>}
        {!!line.product.units.length && <label><span className={labelClass}>Unité</span><select value={line.unitId || ''} onChange={event => changeLine(line.key, { unitId: Number(event.target.value) || null })} className={inputClass}><option value="">Unité de base</option>{line.product.units.map(unit => <option key={unit.id} value={unit.id}>{unit.unit_name}</option>)}</select></label>}
        <label><span className={labelClass}>Quantité</span><input type="number" required min="0.001" step="any" value={line.quantity || ''} onChange={event => changeLine(line.key, { quantity: Number(event.target.value) })} className={inputClass} /></label><div><span className={labelClass}>Montant</span><p className="py-2 text-sm font-semibold tabular-nums text-slate-900">{formatMoney(linePrice(line) * line.quantity)}</p><p className="text-xs text-slate-500">{formatMoney(linePrice(line))} / unité</p></div>
      </div></div>)}{!lines.length && <p className="py-3 text-center text-sm text-slate-500">Choisissez les produits de votre bon ci-dessus.</p>}</div>
      <p className="text-xs text-slate-500">Le tarif et le total sont confirmés lors de l’enregistrement. Après validation, le bon ne pourra plus être modifié.</p>
    </form>
  </Modal>;
}

function EditBonForm({ id, onClose, onSaved }: { id: number; onClose: () => void; onSaved: (numero: string) => void }) {
  const query = useGetSpaceBonQuery(id, { refetchOnMountOrArgChange: true });
  if (query.isFetching) return <Modal title="Modifier le bon" onClose={onClose}><Spinner /></Modal>;
  if (query.isError || !query.data) return <Modal title="Modifier le bon" onClose={onClose}><Retry error={query.error} retry={query.refetch} /></Modal>;
  if (!query.data.can_edit) return <Modal title={query.data.numero} onClose={onClose}><p role="alert">Ce bon est validé ou clôturé et ne peut plus être modifié.</p></Modal>;
  return <NewBonForm key={id} initial={query.data} onClose={onClose} onSaved={onSaved} />;
}

function BonDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const query = useGetSpaceBonQuery(id);
  return <Modal title={query.data?.numero || 'Détail du bon'} wide onClose={onClose}>{query.isLoading ? <Spinner /> : query.isError ? <Retry error={query.error} retry={query.refetch} /> : query.data && <><div className="mb-5 flex flex-wrap justify-between gap-2 text-sm"><div><p className="font-semibold text-slate-900">{query.data.client_nom}</p><p className="mt-1 text-slate-500">{formatDay(query.data.date_creation)} · {query.data.statut}</p></div><p className="font-bold tabular-nums text-emerald-800">{formatMoney(query.data.montant_total)}</p></div><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-y border-slate-200 bg-slate-50 text-xs text-slate-500"><tr><th className="p-3">Produit</th><th className="p-3 text-right">Quantité</th><th className="p-3 text-right">Prix unitaire</th><th className="p-3 text-right">Total</th></tr></thead><tbody>{query.data.items.map(item => <tr key={item.id} className="border-b border-slate-100"><td className="p-3 text-slate-900">{item.designation}</td><td className="p-3 text-right tabular-nums">{formatQty(item.quantite)}</td><td className="whitespace-nowrap p-3 text-right tabular-nums">{formatMoney(item.prix_unitaire)}</td><td className="whitespace-nowrap p-3 text-right font-semibold tabular-nums">{formatMoney(item.total)}</td></tr>)}</tbody></table></div></>}</Modal>;
}

function BonsPanel() {
  const query = useGetSpaceBonsQuery();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [success, setSuccess] = useState('');
  const bons = (query.data || []).filter(bon => `${bon.numero} ${bon.client_nom}`.toLocaleLowerCase('fr').includes(search.toLocaleLowerCase('fr')));
  return <><PageHeading title="Mes bons commerciaux" hint="Modifiez vos bons avant validation. Les bons validés sont en lecture seule."><button type="button" className={actionClass} onClick={() => { setSuccess(''); setCreating(true); }}><Plus className="h-4 w-4" /> Nouveau bon</button></PageHeading>
    {success && <p role="status" className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"><Check className="h-4 w-4" /> {success}</p>}
    <div className="mb-4 max-w-lg"><SearchField value={search} onChange={setSearch} label="Rechercher un bon ou un client…" /></div>
    {query.isLoading ? <Spinner /> : query.isError ? <Retry error={query.error} retry={query.refetch} /> : !bons.length ? <EmptyState icon={FileText} title={search ? 'Aucun bon trouvé' : 'Aucun bon commercial'} hint={search ? 'Essayez une autre recherche.' : 'Préparez votre premier bon pour un client de votre portefeuille.'} /> : <div className={`${panelClass} overflow-x-auto`}><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-4">Bon / client</th><th className="p-4">Date</th><th className="p-4">Statut</th><th className="p-4 text-right">Montant</th><th className="p-4"><span className="sr-only">Consulter</span></th></tr></thead><tbody>{bons.map(bon => <tr key={bon.id} className="border-t border-slate-100 hover:bg-slate-50"><td className="p-4"><button type="button" className="font-semibold text-indigo-800 hover:underline" onClick={() => setDetailId(bon.id)}>{bon.numero}</button><p className="mt-1 text-xs text-slate-500">{bon.client_nom}</p></td><td className="whitespace-nowrap p-4 text-slate-600">{formatDay(bon.date_creation)}</td><td className="whitespace-nowrap p-4"><span className="rounded bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700">{bon.statut}</span></td><td className="whitespace-nowrap p-4 text-right font-semibold tabular-nums text-slate-900">{formatMoney(bon.montant_total)}</td><td className="p-4">{bon.can_edit && <button type="button" aria-label={`Modifier ${bon.numero}`} onClick={() => setEditingId(bon.id)} className="rounded-md p-2 text-indigo-700 hover:bg-indigo-50"><Pencil className="h-4 w-4" /></button>}<button type="button" aria-label={`Consulter ${bon.numero}`} onClick={() => setDetailId(bon.id)} className="rounded-md p-2 text-indigo-700 hover:bg-indigo-50"><ChevronRight className="h-4 w-4" /></button></td></tr>)}</tbody></table></div>}
    {editingId !== null && <EditBonForm id={editingId} onClose={() => setEditingId(null)} onSaved={numero => { setEditingId(null); setSuccess(`Le bon ${numero} a été modifié.`); }} />}
    {creating && <NewBonForm onClose={() => setCreating(false)} onSaved={numero => { setCreating(false); setSuccess(`Le bon ${numero} a été créé en brouillon.`); }} />}{detailId !== null && <BonDetail id={detailId} onClose={() => setDetailId(null)} />}
  </>;
}

function CatalogPanel() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const delayedSearch = useSearchDelay(search);
  const query = useGetSpaceCatalogQuery({ search: delayedSearch, page });
  return <><PageHeading title="Stock disponible" hint="Consultez les produits et leurs tarifs pour préparer vos bons." /><div className="mb-4 max-w-lg"><SearchField value={search} onChange={value => { setSearch(value); setPage(1); }} label="Rechercher un produit…" /></div>
    {query.isFetching ? <Spinner label="Chargement du catalogue…" /> : query.isError ? <Retry error={query.error} retry={query.refetch} /> : !query.data?.products.length ? <EmptyState icon={Package} title="Aucun produit trouvé" hint="Modifiez votre recherche pour consulter le catalogue." /> : <div className={`${panelClass} overflow-x-auto`}><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-4">Produit</th><th className="p-4 text-right">Stock</th><th className="p-4 text-right">Tarif unitaire</th></tr></thead><tbody>{query.data.products.map(product => <tr key={product.id} className="border-t border-slate-100"><td className="min-w-52 p-4"><p className="font-medium text-slate-900">{product.designation}</p>{!!product.variants.length && <div className="mt-2 space-y-1">{product.variants.map(variant => <p key={variant.id} className="text-xs text-slate-500">{variant.variant_name} · {formatQty(variant.quantite)} en stock · {formatMoney(variant.prix_unitaire)}</p>)}</div>}</td><td className="whitespace-nowrap p-4 text-right tabular-nums"><span className={Number(product.quantite) > 0 ? 'text-emerald-800' : 'text-amber-800'}>{formatQty(product.quantite)}</span></td><td className="whitespace-nowrap p-4 text-right font-semibold tabular-nums text-slate-900">{formatMoney(product.prix_unitaire)}</td></tr>)}</tbody></table></div>}
    <div className="mt-4 flex items-center justify-between gap-2"><button type="button" disabled={page === 1 || query.isFetching} onClick={() => setPage(value => value - 1)} className={secondaryButton}><ChevronLeft className="h-4 w-4" /> Précédent</button><span className="text-xs text-slate-500">Page {page}</span><button type="button" disabled={!query.data?.hasMore || query.isFetching} onClick={() => setPage(value => value + 1)} className={secondaryButton}>Suivant <ChevronRight className="h-4 w-4" /></button></div>
  </>;
}

function DirectoryPanel({ kind }: { kind: 'brands' | 'categories' }) {
  const brands = useGetSpaceBrandsQuery(undefined, { skip: kind !== 'brands' });
  const categories = useGetSpaceCategoriesQuery(undefined, { skip: kind !== 'categories' });
  const query = kind === 'brands' ? brands : categories;
  const [search, setSearch] = useState('');
  const items = (query.data || []).filter(item => item.nom.toLocaleLowerCase('fr').includes(search.toLocaleLowerCase('fr')));
  return <><PageHeading title={kind === 'brands' ? 'Marques' : 'Catégories'} hint="Catalogue en consultation seule." /><div className="mb-4 max-w-lg"><SearchField value={search} onChange={setSearch} label={kind === 'brands' ? 'Rechercher une marque…' : 'Rechercher une catégorie…'} /></div>{query.isLoading ? <Spinner /> : query.isError ? <Retry error={query.error} retry={query.refetch} /> : !items.length ? <EmptyState icon={Tags} title="Aucun résultat" /> : <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{items.map(item => <li key={item.id} className={`${panelClass} flex items-center gap-3 p-4`}><Tags className="h-4 w-4 shrink-0 text-indigo-600" /><span className="text-sm font-medium text-slate-900">{item.nom}</span></li>)}</ul>}</>;
}

function ProjectsPanel() {
  const query = useGetSpaceProjectsQuery();
  return <><PageHeading title="Mes projets" hint="Les projets qui vous sont affectés." />{query.isLoading ? <Spinner /> : query.isError ? <Retry error={query.error} retry={query.refetch} /> : !query.data?.length ? <EmptyState icon={FolderKanban} title="Aucun projet affecté" hint="Vos projets apparaîtront ici dès leur affectation." /> : <div className="space-y-3">{query.data.map(project => <article key={project.id} className={`${panelClass} p-5`}><div className="flex flex-wrap items-start justify-between gap-2"><h3 className="font-semibold text-slate-900">{project.nom}</h3><span className="rounded bg-indigo-50 px-2 py-1 text-xs font-semibold text-indigo-800">{project.statut}</span></div>{project.client_nom && <p className="mt-2 text-sm text-slate-600">{project.client_nom}</p>}{project.adresse && <p className="mt-1 text-sm text-slate-500">{project.adresse}</p>}{(project.date_debut || project.date_fin) && <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">{formatDay(project.date_debut)} → {formatDay(project.date_fin)}</p>}</article>)}</div>}</>;
}

export default function CommercialSpacePage() {
  const { user } = useAuth();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>(() => new URLSearchParams(window.location.search).get('tab') === 'bons' ? 'bons' : 'home');
  return <div className="min-h-screen bg-slate-50 text-slate-800"><header className="border-b border-indigo-900 bg-indigo-950 text-white"><div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6"><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-lg border border-indigo-700 bg-indigo-900"><BriefcaseBusiness className="h-5 w-5" /></span><div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-indigo-200">Boukir · Espace commercial</p><h1 className="mt-0.5 text-base font-semibold">{user?.nom_complet || 'Mon espace'}</h1></div></div><div className="flex items-center gap-1"><Link to="/profits-commerciaux" className="inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-indigo-100 hover:bg-indigo-900">Mes profits</Link><Link to="/dashboard" className="inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-indigo-100 hover:bg-indigo-900">Application</Link><Link to="/change-password" aria-label="Modifier mon mot de passe" className="inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-indigo-100 hover:bg-indigo-900"><KeyRound className="h-4 w-4" /><span className="hidden sm:inline">Mot de passe</span></Link><button type="button" onClick={() => { dispatch(logout()); dispatch(api.util.resetApiState()); navigate('/login', { replace: true }); }} className="inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-indigo-100 hover:bg-indigo-900"><LogOut className="h-4 w-4" /> Déconnexion</button></div></div></header>
    <nav aria-label="Navigation commerciale" className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 sm:px-6">{tabs.map(({ key, label, icon: Icon }) => <button key={key} type="button" aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)} className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-4 text-sm font-semibold transition ${tab === key ? 'border-indigo-700 text-indigo-800' : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-900'}`}><Icon className="h-4 w-4" />{label}</button>)}</div></nav>
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">{tab === 'home' ? <HomePanel go={setTab} /> : tab === 'clients' ? <ClientsPanel /> : tab === 'bons' ? <BonsPanel /> : tab === 'mises-a-disposition' ? <CommercialDepositsPanel mode="personal" /> : tab === 'stock' ? <CatalogPanel /> : tab === 'brands' || tab === 'categories' ? <DirectoryPanel key={tab} kind={tab} /> : <ProjectsPanel />}</main>
  </div>;
}
