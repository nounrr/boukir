import { useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '../hooks/redux';
import { useGetGestionFacturesAccessQuery } from '../store/api/gestionFacturesApi';

// Keep the production pairing available even in a clean release worktree.
const workspaceOrigin = import.meta.env.VITE_FACTURATION_ORIGIN?.trim().replace(/\/+$/, '') ||
  (window.location.origin === 'https://backoffice.boukirdiamond.com'
    ? 'https://facture.boukirdiamond.com'
    : import.meta.env.DEV ? 'http://' + window.location.hostname + ':5175' : '');

export default function InvoiceWorkspace() {
  const [attempt, setAttempt] = useState(0);
  const access = useGetGestionFacturesAccessQuery(undefined, {
    refetchOnMountOrArgChange: true, pollingInterval: 30000, refetchOnFocus: true,
  });
  return <div className="h-[calc(100dvh-3.5rem)] pb-20 md:pb-0">
    {access.isLoading ? <p className="p-6">Vérification de l’accès…</p> :
      access.isError || !access.data?.allowed || !workspaceOrigin ? <div className="p-6" role="alert">
        {access.isError || !workspaceOrigin ? 'Facturation indisponible.' : 'Accès à la facturation non autorisé.'}
        <button className="ml-3 text-blue-700" onClick={() => access.refetch()}>Réessayer</button>
      </div> :
      <InvoiceFrame key={attempt} retry={() => setAttempt(value => value + 1)} />}
  </div>;
}

function InvoiceFrame({ retry }: { retry: () => void }) {
  const { token } = useAuth();
  const frame = useRef<HTMLIFrameElement>(null);
  const [error, setError] = useState('');
  const [connecting, setConnecting] = useState(true);
  useLayoutEffect(() => {
    if (error) return;
    setConnecting(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
      setError('La facturation met trop de temps à répondre.');
    }, 20000);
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
        if (typeof ticket !== 'string' || !ticket) throw new Error();
        if (controller.signal.aborted) return;
        frame.current?.contentWindow?.postMessage({ type: 'facturation-session', ticket }, workspaceOrigin);
        window.clearTimeout(timer);
        setConnecting(false);
      } catch {
        if (!controller.signal.aborted) setError('La session de facturation est indisponible.');
      }
    }
    window.addEventListener('message', connect);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('message', connect);
      controller.abort();
    };
  }, [error, token]);

  if (error) return <div className="p-6" role="alert">
    {error}
    <button className="ml-3 text-blue-700" onClick={retry}>Réessayer</button>
  </div>;
  return <div className="relative h-full">
    {connecting && <p role="status" className="absolute inset-0 bg-white p-6 text-slate-700">Ouverture de la facturation…</p>}
    <iframe key={token} title="Gestion factures" ref={frame} src={workspaceOrigin + '/gestion-factures'} className="block h-full w-full border-0" />
  </div>;
}
