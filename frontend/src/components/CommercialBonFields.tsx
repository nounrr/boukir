import { useEffect } from 'react';
import { useFormikContext } from 'formik';
import { BriefcaseBusiness } from 'lucide-react';
import { useGetCommercialClientsQuery, useGetCommercialWorkspaceQuery } from '../store/api/commercialManagementApi';

export default function CommercialBonFields() {
  const { values, setFieldValue } = useFormikContext<any>();
  const workspace = useGetCommercialWorkspaceQuery();
  const clients = useGetCommercialClientsQuery();
  const projects = (workspace.data?.projets || []).filter(project => Number(project.commercial_id) === Number(values.commercial_id) || project.employee_ids.includes(Number(values.commercial_id)));
  useEffect(() => {
    if (values.commercial_id) return;
    const client = clients.data?.find(candidate => Number(candidate.id) === Number(values.client_id));
    if (client?.commercial_id) void setFieldValue('commercial_id', String(client.commercial_id), false);
  }, [clients.data, values.client_id, values.commercial_id, setFieldValue]);
  return <section className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50/50 p-4" aria-label="Affectation commerciale du bon">
    <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-indigo-950"><BriefcaseBusiness className="h-4 w-4" /> Bon commercial</h3>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="text-sm font-medium text-slate-700">Commercial responsable *<select required value={values.commercial_id || ''} disabled={workspace.isLoading} onChange={event => { void setFieldValue('commercial_id', event.target.value); void setFieldValue('commercial_projet_id', ''); }} className="mt-1 w-full rounded-md border border-indigo-200 bg-white px-3 py-2"><option value="">Choisir un commercial</option>{workspace.data?.commerciaux.map(employee => <option key={employee.id} value={employee.id}>{employee.nom_complet || employee.cin}</option>)}</select></label>
      <label className="text-sm font-medium text-slate-700">Projet (facultatif)<select value={values.commercial_projet_id || ''} disabled={!values.commercial_id || workspace.isLoading} onChange={event => void setFieldValue('commercial_projet_id', event.target.value)} className="mt-1 w-full rounded-md border border-indigo-200 bg-white px-3 py-2"><option value="">Sans projet</option>{projects.map(project => <option key={project.id} value={project.id}>{project.nom}</option>)}</select></label>
      <label className="text-sm font-medium text-slate-700">Tarif du catalogue<select value={values.commercial_price_tier || 'commercial'} onChange={event => void setFieldValue('commercial_price_tier', event.target.value)} className="mt-1 w-full rounded-md border border-indigo-200 bg-white px-3 py-2"><option value="commercial">Prix commercial</option><option value="commercial2">Prix commercial 2</option><option value="gros">Prix gros</option><option value="vente">Prix de vente</option></select></label>
    </div>
    <p className="mt-3 text-xs leading-relaxed text-indigo-900">Le tarif s’applique lors de la sélection d’un produit, d’une variante ou d’une unité. Changer le tarif conserve les prix déjà saisis. Un tarif non défini reprend le prix de vente.</p>
    {workspace.isError && <p role="alert" className="mt-2 text-sm text-red-700">Affectations indisponibles. <button type="button" className="underline" onClick={() => workspace.refetch()}>Réessayer</button></p>}
    {clients.isError && <p role="alert" className="mt-2 text-sm text-red-700">Clients commerciaux indisponibles. <button type="button" className="underline" onClick={() => clients.refetch()}>Réessayer</button></p>}
  </section>;
}
