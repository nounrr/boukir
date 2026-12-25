import { useState } from 'react';
import type { Employee } from '../types';
import { useAuth } from '../hooks/redux';
import { useGetEmployeesQueryServer, useUpdateEmployeeMutationServer } from '../store/api/employeesApi.server';
import { useSetEmployeePointageRequirementMutation } from '../store/api/pointageApi';
import PlafondQuickAuthorization from './PlafondQuickAuthorization';
import PriceQuickAuthorization from './PriceQuickAuthorization';
import { showError, showSuccess } from '../utils/notifications';

function EmployeeRow({ employee }: { employee: Employee }) {
  const { user } = useAuth();
  const [update, { isLoading }] = useUpdateEmployeeMutationServer();
  const [setRequirement, { isLoading: savingRequirement }] = useSetEmployeePointageRequirementMutation();
  const [plafond, setPlafond] = useState(String(employee.bon_plafond_autorisations || 0));
  const [blocked, setBlocked] = useState(String(employee.bon_client_bloque_autorisations || 0));
  const changed = Number(plafond) !== Number(employee.bon_plafond_autorisations || 0) || Number(blocked) !== Number(employee.bon_client_bloque_autorisations || 0);
  const busy = isLoading || savingRequirement;
  return <tr className="border-t border-gray-100">
    <td className="px-4 py-3"><p className="font-semibold">{employee.nom_complet || employee.cin}</p><p className="text-xs text-gray-500">{employee.role} · {employee.cin}</p></td>
    {employee.role === 'PDG' ? <td colSpan={4} className="px-4 py-3 text-sm text-emerald-700">Accès complet, sans quota</td> : <>
      <td className="px-4 py-3"><input type="number" min="0" max="100000" step="1" value={plafond} onChange={e => setPlafond(e.target.value)} disabled={busy} aria-label={`Dépassements de plafond pour ${employee.nom_complet || employee.cin}`} className="w-28 rounded-lg border p-2" /></td>
      <td className="px-4 py-3"><input type="number" min="0" max="100000" step="1" value={blocked} onChange={e => setBlocked(e.target.value)} disabled={busy} aria-label={`Clients bloqués pour ${employee.nom_complet || employee.cin}`} className="w-28 rounded-lg border p-2" /></td>
      <td className="px-4 py-3"><div className="flex items-center gap-2"><span className="min-w-6 font-semibold">{Number(employee.bon_prix_cout_autorisations || 0)}</span><PriceQuickAuthorization employee={employee} /></div></td>
      <td className="px-4 py-3"><button disabled={!changed || busy || !plafond || !blocked} type="button" className="rounded-lg bg-indigo-600 px-3 py-2 text-white disabled:opacity-40" onClick={async () => {
        if (!user || busy) return;
        const values = [Number(plafond), Number(blocked)];
        if (values.some(n => !Number.isInteger(n) || n < 0 || n > 100000)) { showError('Chaque quota doit être un entier entre 0 et 100000.'); return; }
        try {
          await update({ id: employee.id, updated_by: user.id,
            ...(values[0] !== Number(employee.bon_plafond_autorisations || 0) ? { bon_plafond_autorisations: values[0] } : {}),
            ...(values[1] !== Number(employee.bon_client_bloque_autorisations || 0) ? { bon_client_bloque_autorisations: values[1] } : {}),
          }).unwrap();
          showSuccess('Autorisations exceptionnelles enregistrées.');
        } catch (error: any) { showError(error?.data?.message || 'Enregistrement impossible.'); }
      }}>Enregistrer</button></td>
    </>}
    <td className="px-4 py-3"><button type="button" aria-pressed={Boolean(employee.pointage_obligatoire)} disabled={busy} className={`rounded-lg px-3 py-2 text-sm disabled:opacity-50 ${employee.pointage_obligatoire ? 'bg-indigo-100 text-indigo-800' : 'bg-gray-100 text-gray-600'}`} onClick={async () => {
      try { await setRequirement({ id: employee.id, obligatoire: !employee.pointage_obligatoire }).unwrap(); showSuccess('Obligation de pointage mise à jour.'); }
      catch (error: any) { showError(error?.data?.message || 'Enregistrement impossible.'); }
    }}>{employee.pointage_obligatoire ? 'Obligatoire' : 'Facultatif'}</button></td>
  </tr>;
}

export default function EmployeeExceptionPermissions() {
  const employees = useGetEmployeesQueryServer(undefined, { refetchOnMountOrArgChange: true });
  const [search, setSearch] = useState('');
  const filtered = (employees.data || []).filter(e => `${e.nom_complet || ''} ${e.cin} ${e.role}`.toLocaleLowerCase('fr').includes(search.toLocaleLowerCase('fr')));
  return <section className="rounded-xl border border-gray-200 bg-white p-4">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-bold">Autorisations exceptionnelles et pointage</h2><p className="mt-1 max-w-2xl text-sm text-gray-600">Chaque bon utilisant une exception consomme une autorisation. Vous pouvez également accorder des dépassements pour un client précis et définir les employés soumis au pointage.</p></div>
      <PlafondQuickAuthorization inline />
    </div>
    <input aria-label="Rechercher un employé pour les exceptions" placeholder="Rechercher un employé…" value={search} onChange={e => setSearch(e.target.value)} className="mb-4 w-full max-w-md rounded-lg border p-2" />
    {employees.isLoading ? <p role="status">Chargement…</p> : employees.isError ? <div role="alert">Impossible de charger les employés. <button onClick={() => employees.refetch()} className="underline">Réessayer</button></div> : <div className="overflow-x-auto">
      <table className="w-full text-left text-sm"><thead><tr className="bg-gray-50"><th className="p-3">Employé</th><th className="p-3">Dépassements de plafond</th><th className="p-3">Clients bloqués</th><th className="p-3">Bons sous le coût</th><th className="p-3">Action</th><th className="p-3">Pointage</th></tr></thead><tbody>{filtered.map(employee => <EmployeeRow key={`${employee.id}-${employee.bon_plafond_autorisations}-${employee.bon_client_bloque_autorisations}-${employee.pointage_obligatoire}`} employee={employee} />)}</tbody></table>
      {!filtered.length && <p className="p-5 text-gray-500">Aucun employé trouvé.</p>}
    </div>}
  </section>;
}
