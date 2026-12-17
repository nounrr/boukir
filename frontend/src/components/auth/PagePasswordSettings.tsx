import { useAuth } from '../../hooks/redux';
import { useEffect, useId, useState } from 'react';
import { clearPagePasswordUnlocks, pagePasswordRequest } from '../../utils/pagePassword';

export default function PagePasswordSettings({ employeeId, employeeRole }: { employeeId?: number; employeeRole?: string | null }) {
  const { user } = useAuth();
  const id = useId();
  const admin = employeeId !== undefined;
  const usesLoginPassword = (admin ? employeeRole : user?.role) !== 'PDG';
  const [configured, setConfigured] = useState<boolean | null>(admin ? true : null);
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const loadStatus = async () => {
    setError('');
    try { setConfigured(Boolean((await pagePasswordRequest('/status')).configured)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Chargement impossible.'); }
  };
  useEffect(() => { if (!admin && !usesLoginPassword) void loadStatus(); }, [admin, usesLoginPassword]);
  const save = async () => {
    if (busy) return;
    setError(''); setSuccess(false);
    if (password.length < 8 || password !== confirmation) {
      setError(password.length < 8 ? 'Minimum 8 caractères.' : 'La confirmation est différente.'); return;
    }
    setBusy(true);
    try {
      await pagePasswordRequest(admin ? `/employees/${employeeId}` : '/change', {
        new_password: password, confirm_password: confirmation,
        ...(!admin ? { [configured ? 'current_password' : 'account_password']: current } : {}),
      }, admin ? 'PUT' : 'POST');
      setConfigured(true); setCurrent(''); setPassword(''); setConfirmation('');
      clearPagePasswordUnlocks(); setSuccess(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Enregistrement impossible.'); }
    finally { setBusy(false); }
  };
  if (usesLoginPassword) return <section className="mt-6 space-y-2 rounded-lg border border-blue-200 bg-blue-50/40 p-4">
    <h2 className="font-semibold text-gray-900">Mot de passe des pages internes</h2>
    <p className="text-sm text-gray-600">{admin ? 'Cet employé utilise son mot de passe de connexion pour ouvrir les pages internes auxquelles il est autorisé.' : 'Utilisez votre mot de passe de connexion pour ouvrir les pages internes auxquelles vous êtes autorisé.'} Toute modification du mot de passe de connexion s’applique automatiquement aux pages internes.</p>
  </section>;
  return <section className="mt-6 space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-4"
    onKeyDown={event => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); event.stopPropagation(); if (configured !== null) void save(); } }}>
    <h2 className="font-semibold text-gray-900">Mot de passe d’accès aux pages protégées</h2>
    <p className="text-sm text-gray-600">Employés, statistiques, statistiques détaillées, audit et fond de caisse utilisent ce mot de passe personnel. Pour le PDG, il doit être différent du mot de passe de connexion et ne modifie pas les autorisations.</p>
    {admin && <p className="text-sm text-gray-600">Le PDG peut définir ou réinitialiser le mot de passe interne de ce compte PDG.</p>}
    {configured === null ? <p className="text-sm text-gray-600">{error || 'Chargement…'} {error && <button type="button" className="underline" onClick={() => void loadStatus()}>Réessayer</button>}</p> : <>
      {!admin && <div>
        <label htmlFor={`${id}-current`} className="mb-1 block text-sm font-medium text-gray-700">{configured ? 'Mot de passe d’accès actuel' : 'Mot de passe du compte (première configuration uniquement)'}</label>
        <input id={`${id}-current`} type="password" autoComplete="current-password" value={current} onChange={event => setCurrent(event.target.value)} className="w-full rounded-md border border-gray-300 px-3 py-2" />
      </div>}
      <div>
        <label htmlFor={`${id}-new`} className="mb-1 block text-sm font-medium text-gray-700">Nouveau mot de passe d’accès</label>
        <input id={`${id}-new`} type="password" autoComplete="new-password" value={password} maxLength={72} onChange={event => setPassword(event.target.value)} className="w-full rounded-md border border-gray-300 px-3 py-2" />
      </div>
      <div>
        <label htmlFor={`${id}-confirm`} className="mb-1 block text-sm font-medium text-gray-700">Confirmer le mot de passe d’accès</label>
        <input id={`${id}-confirm`} type="password" autoComplete="new-password" value={confirmation} maxLength={72} onChange={event => setConfirmation(event.target.value)} className="w-full rounded-md border border-gray-300 px-3 py-2" />
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {success && <p role="status" className="text-sm text-green-700">Mot de passe d’accès enregistré.</p>}
      <button type="button" disabled={busy || !password || !confirmation || (!admin && !current)} onClick={() => void save()} className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">{busy ? 'Enregistrement…' : 'Enregistrer le mot de passe d’accès'}</button>
    </>}
  </section>;
}
