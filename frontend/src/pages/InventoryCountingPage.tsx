import InventoryCountPanel from '../components/inventory/InventoryCountPanel';
import { useAuth } from '../hooks/redux';

export default function InventoryCountingPage() {
  const { user } = useAuth();
  const canManage = user?.role === 'PDG' || user?.role === 'ManagerPlus';

  return <div className="space-y-6 bg-slate-50/60 p-4 sm:p-6">
    <header>
      <h1 className="text-2xl font-bold tracking-tight text-slate-950">Comptage inventaire</h1>
      <p className="mt-1 text-sm text-slate-600">Partagez un lien de comptage et consultez les quantités saisies par chaque personne.</p>
    </header>
    <InventoryCountPanel canManage={canManage} />
  </div>;
}
