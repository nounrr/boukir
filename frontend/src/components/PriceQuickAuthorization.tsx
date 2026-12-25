import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { BadgePercent } from 'lucide-react';
import { useAuth } from '../hooks/redux';
import { useGetEmployeesQueryServer, useGrantPriceAuthorizationsMutation } from '../store/api/employeesApi.server';
import type { Employee } from '../types';
import { showSuccess } from '../utils/notifications';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog';
import SearchableSelect from './SearchableSelect';

const inputClass = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-500';
const nameOf = (employee: Employee) => employee.nom_complet || employee.cin;

function AuthorizationForm({ initialEmployeeId, onDone }: { initialEmployeeId?: number; onDone: () => void }) {
  const id = useId();
  const [employeeId, setEmployeeId] = useState(initialEmployeeId ? String(initialEmployeeId) : '');
  const [quantity, setQuantity] = useState('1');
  const [error, setError] = useState('');
  const employees = useGetEmployeesQueryServer(undefined, { refetchOnMountOrArgChange: true });
  const [grant, { isLoading }] = useGrantPriceAuthorizationsMutation();
  const recipients = (employees.data ?? []).filter(employee => employee.role && employee.role !== 'PDG');
  const selected = recipients.find(employee => String(employee.id) === employeeId);
  const remaining = Number(selected?.bon_prix_cout_autorisations || 0);

  const save = async (count: number) => {
    if (isLoading || !selected || !Number.isInteger(count) || count < 0 || count > 100000) return;
    setError('');
    try {
      const result = await grant({ employeeId: selected.id, quantity: count }).unwrap();
      showSuccess(count === 0
        ? `Autorisations retirées à ${nameOf(selected)}.`
        : `Autorisation accordée. ${nameOf(selected)} peut passer ${result.remaining} bon(s) sous le coût.`);
      onDone();
    } catch (cause) {
      setError((cause as { data?: { message?: string } })?.data?.message || 'Impossible d’enregistrer l’autorisation.');
    }
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (Number(quantity) >= 1) void save(Number(quantity));
      }}
    >
      <div>
        <label htmlFor={`${id}-employee`} className="mb-1 block text-sm font-semibold text-slate-700">Employé</label>
        <SearchableSelect
          id={`${id}-employee`}
          value={employeeId}
          onChange={setEmployeeId}
          options={recipients.map(employee => ({
            value: String(employee.id),
            label: [nameOf(employee), employee.role, employee.cin].filter(Boolean).join(' · '),
          }))}
          placeholder={employees.isLoading ? 'Chargement…' : 'Choisir un employé'}
          disabled={employees.isLoading || isLoading}
          minSearchLength={0}
        />
        {employees.isError && <p role="alert" className="mt-2 text-xs text-red-700">Impossible de charger les employés.</p>}
        {selected && (
          <div className="mt-2 flex min-h-8 items-center justify-between gap-3 text-sm text-slate-700">
            <span>Reste actuellement : <strong>{remaining}</strong> bon(s)</span>
            {remaining > 0 && (
              <button type="button" disabled={isLoading} onClick={() => void save(0)} className="min-h-8 font-semibold text-red-700 hover:underline disabled:opacity-50">
                Tout retirer
              </button>
            )}
          </div>
        )}
      </div>
      <div>
        <label htmlFor={`${id}-quantity`} className="mb-1 block text-sm font-semibold text-slate-700">Nombre de bons à ajouter</label>
        <input
          id={`${id}-quantity`}
          type="number"
          min={1}
          max={100000}
          step={1}
          className={inputClass}
          value={quantity}
          onChange={event => setQuantity(event.target.value)}
          disabled={!selected || isLoading}
          required
        />
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button
        type="submit"
        disabled={!selected || !quantity || isLoading}
        className="min-h-11 w-full rounded-xl bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:ring-offset-2 disabled:opacity-50"
      >
        {isLoading ? 'Enregistrement…' : 'Accorder l’autorisation'}
      </button>
    </form>
  );
}

// Floating icon for the PDG; with an employee, a small icon for that employee's row.
export default function PriceQuickAuthorization({ employee }: { employee?: Employee }) {
  const { user } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  if (user?.role !== 'PDG') return null;
  const label = employee ? `Autoriser ${nameOf(employee)} à passer des bons sous le coût` : 'Autoriser des bons sous le coût de revient';

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          className={employee
            ? 'grid h-9 w-9 place-items-center rounded-lg bg-violet-700 text-white hover:bg-violet-800 focus:outline-none focus:ring-2 focus:ring-violet-300'
            : 'fixed bottom-24 right-36 z-[60] grid h-14 w-14 place-items-center rounded-full border-2 border-white bg-violet-700 text-white shadow-lg shadow-violet-900/25 hover:bg-violet-800 focus:outline-none focus:ring-4 focus:ring-violet-200 md:bottom-6 md:right-[9.5rem]'}
        >
          <BadgePercent className={employee ? 'h-5 w-5' : 'h-6 w-6'} aria-hidden="true" />
        </button>
      </DialogTrigger>
      <DialogContent className="z-[70] max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-md overflow-y-auto rounded-2xl p-4 sm:p-6">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>Bons sous le coût de revient</DialogTitle>
          <DialogDescription>Choisissez combien de bons cet employé peut passer avec un prix de vente, un PV ou un prix gros sous le coût. Chaque bon utilise une autorisation.</DialogDescription>
        </DialogHeader>
        <AuthorizationForm initialEmployeeId={employee?.id} onDone={() => setIsOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
