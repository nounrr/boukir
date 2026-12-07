import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useCreateCommercialClientMutation, useGetCommercialWorkspaceQuery, useUpdateCommercialClientMutation } from '../store/api/commercialManagementApi';
import type { CommercialClient, CommercialClientInput } from '../store/api/commercialManagementApi';
import { ErrorBanner, Modal, errorMessage, inputClass, labelClass, primaryButton, secondaryButton } from './projets/shared';
import { showSuccess } from '../utils/notifications';

export default function CommercialClientForm({ initial, defaultCommercialId, onClose, onSaved }: { initial?: CommercialClient | null; defaultCommercialId?: number; onClose: () => void; onSaved: (client: CommercialClient) => void }) {
  const workspace = useGetCommercialWorkspaceQuery();
  const [create, creation] = useCreateCommercialClientMutation();
  const [update, updating] = useUpdateCommercialClientMutation();
  const [form, setForm] = useState<CommercialClientInput>(() => ({ nom_complet: initial?.nom_complet || '', telephone: initial?.telephone || '', email: initial?.email || '', adresse: initial?.adresse || '', commercial_id: initial?.commercial_id ?? defaultCommercialId ?? null }));
  const [error, setError] = useState('');
  const busy = creation.isLoading || updating.isLoading;
  return <Modal title={initial ? 'Modifier le client commercial' : 'Nouveau client commercial'} onClose={onClose} busy={busy} footer={<><button type="button" className={secondaryButton} disabled={busy} onClick={onClose}>Annuler</button><button type="submit" form="commercial-client-form" className={primaryButton} disabled={busy || workspace.isLoading}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Enregistrer</button></>}>
    <form id="commercial-client-form" className="space-y-4" onSubmit={async event => {
      event.preventDefault(); if (busy) return; setError('');
      if (!form.nom_complet.trim()) { setError('Le nom du client est obligatoire.'); return; }
      const changes = { ...form, nom_complet: form.nom_complet.trim(), telephone: form.telephone?.trim() || null, email: form.email?.trim() || null, adresse: form.adresse?.trim() || null };
      try { const client = await (initial ? update({ id: initial.id, changes }) : create(changes)).unwrap(); showSuccess(initial ? 'Client commercial mis à jour.' : 'Client commercial créé.'); onSaved(client); }
      catch (cause) { setError(errorMessage(cause)); }
    }}>
      <ErrorBanner message={error} />
      <p className="text-sm text-slate-600">Ce client utilise les mêmes bons, règlements et historique comptable que les autres clients.</p>
      <label className="block"><span className={labelClass}>Nom / société</span><input required autoFocus maxLength={180} value={form.nom_complet} onChange={e => setForm({ ...form, nom_complet: e.target.value })} className={inputClass} /></label>
      <label className="block"><span className={labelClass}>Commercial responsable</span><select value={form.commercial_id ?? ''} onChange={e => setForm({ ...form, commercial_id: e.target.value ? Number(e.target.value) : null })} className={inputClass}><option value="">Sans affectation</option>{workspace.data?.commerciaux.map(employee => <option key={employee.id} value={employee.id}>{employee.nom_complet || employee.cin}</option>)}</select></label>
      {workspace.isError && <p role="alert" className="text-sm text-red-700">Impossible de charger les commerciaux. <button type="button" onClick={() => workspace.refetch()} className="underline">Réessayer</button></p>}
      <div className="grid gap-4 sm:grid-cols-2"><label><span className={labelClass}>Téléphone</span><input type="tel" maxLength={50} value={form.telephone || ''} onChange={e => setForm({ ...form, telephone: e.target.value })} className={inputClass} /></label><label><span className={labelClass}>E-mail</span><input type="email" maxLength={255} value={form.email || ''} onChange={e => setForm({ ...form, email: e.target.value })} className={inputClass} /></label></div>
      <label className="block"><span className={labelClass}>Adresse</span><textarea rows={3} maxLength={1000} value={form.adresse || ''} onChange={e => setForm({ ...form, adresse: e.target.value })} className={inputClass} /></label>
    </form>
  </Modal>;
}
