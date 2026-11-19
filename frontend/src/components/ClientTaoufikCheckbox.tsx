import { useStore } from 'react-redux';
import type { Contact } from '../types';
import type { RootState } from '../store';
import { useAppDispatch, useAuth } from '../hooks/redux';
import { contactsApi, useUpdateContactMutation } from '../store/api/contactsApi';
import { isClientTaoufik } from '../utils/clientHighlight';
import { showError } from '../utils/notifications';

export default function ClientTaoufikCheckbox({ client, showLabel = false }: { client: Contact; showLabel?: boolean }) {
  const { user } = useAuth();
  const store = useStore<RootState>();
  const dispatch = useAppDispatch();
  const [updateContact, { isLoading }] = useUpdateContactMutation();
  return <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-xs font-medium text-purple-800" onClick={event => event.stopPropagation()}>
    <input type="checkbox" checked={isClientTaoufik(client)} disabled={isLoading}
      aria-label={`Client Taoufik : ${client.nom_complet || client.societe || client.id}`} title="Client Taoufik"
      className="h-4 w-4 rounded border-purple-300 text-purple-600 focus:ring-purple-500 disabled:opacity-50"
      onChange={async event => {
        const checked = event.target.checked;
        const patches = contactsApi.util.selectCachedArgsForQuery(store.getState(), 'getClients').map(args =>
          dispatch(contactsApi.util.updateQueryData('getClients', args, draft => {
            const row = draft.data.find(row => row.id === client.id);
            if (row) row.client_taoufik = checked;
          })));
        patches.push(dispatch(contactsApi.util.updateQueryData('getContact', client.id, draft => { draft.client_taoufik = checked; })));
        try { await updateContact({ id: client.id, client_taoufik: checked, updated_by: user?.id }).unwrap(); }
        catch { patches.forEach(patch => patch.undo()); showError('Impossible d’enregistrer « Client Taoufik ».'); }
      }} />
    {showLabel && 'Client Taoufik'}
  </label>;
}
