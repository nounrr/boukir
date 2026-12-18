import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../hooks/redux';
import { useGetGestionFacturesAccessQuery } from '../store/api/gestionFacturesApi';

const workspaceOrigin = import.meta.env.VITE_FACTURATION_ORIGIN ||
  (import.meta.env.DEV ? 'http://' + window.location.hostname + ':5175' : '');

export default function InvoiceWorkspace() {
  const frame = useRef<HTMLIFrameElement>(null);
  const { token } = useAuth();
  const [error, setError] = useState('');
  const access = useGetGestionFacturesAccessQuery(undefined, {
    refetchOnMountOrArgChange: true, pollingInterval: 30000, refetchOnFocus: true,
  });
  const allowed = access.data?.allowed && !access.isError;
  useEffect(() => {
    if (!allowed || !workspaceOrigin) return;
    const controller = new AbortController();
    async function connect(event: MessageEvent) {
      if (event.origin !== workspaceOrigin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === 'facturation-error') {
        setError('Impossible d’ouvrir la session de facturation.');
        return;
      }
      if (event.data?.type !== 'facturation-ready') return;
      try {
        const response = await fetch('/api/facturation/session', {
          method: 'POST', headers: { Authorization: 'Bearer ' + token }, signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const { ticket } = await response.json();
        frame.current?.contentWindow?.postMessage({ type: 'facturation-session', ticket }, workspaceOrigin);
      } catch {
        if (!controller.signal.aborted) setError('La session de facturation est indisponible.');
      }
    }
    window.addEventListener('message', connect);
    return () => {
      window.removeEventListener('message', connect);
      controller.abort();
    };
  }, [allowed, token]);

  return <div className="h-[calc(100dvh-3.5rem)] pb-20 md:pb-0">
    {access.isLoading ? <p className="p-6">Vérification de l’accès…</p> :
      !allowed || error || !workspaceOrigin ? <div className="p-6" role="alert">
        {error || (access.isError || !workspaceOrigin ? 'Facturation indisponible.' : 'Accès à la facturation non autorisé.')}
        <button className="ml-3 text-blue-700" onClick={() => window.location.reload()}>Réessayer</button>
      </div> :
      <iframe title="Gestion factures" ref={frame} src={workspaceOrigin + '/gestion-factures'} className="block h-full w-full border-0" />}
  </div>;
}
