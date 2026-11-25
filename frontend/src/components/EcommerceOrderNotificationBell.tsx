import { useGetUiSettingsQuery } from '../store/api/uiSettingsApi';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, ShoppingBag, Volume2, VolumeX, X } from 'lucide-react';
import { useAuth } from '../hooks/redux';
import { subscribeEcommerceOrders } from '../store/api/socketService';
import { useGetEcommerceOrderNotificationsQuery, useReadEcommerceOrderNotificationMutation, useReadAllEcommerceOrderNotificationsMutation, type EcommerceOrderNotification } from '../store/api/ecommerceOrderNotificationsApi';
import { ecommerceOrderNotificationUrl, freshEcommerceOrderAlerts } from '../utils/ecommerceOrderAlerts';

const soundKey = 'ecommerce_orders_sound_enabled';
const initialSound = () => { try { return localStorage.getItem(soundKey) !== 'false'; } catch { return true; } };
const money = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'MAD' });

export default function EcommerceOrderNotificationBell() {
  const { user, token, passwordChangeRequired } = useAuth();
  const { data: uiSettings } = useGetUiSettingsQuery();
  const enabled = Boolean(user?.role && ['PDG', 'ChefChauffeur'].includes(user.role) && token && !passwordChangeRequired && (uiSettings?.toggles?.showEcommerceBons ?? true));
  const { currentData: data, isLoading, isError, refetch } = useGetEcommerceOrderNotificationsQuery(Number(user?.id || 0), {
    skip: !enabled, pollingInterval: 15_000, refetchOnFocus: true, refetchOnReconnect: true,
  });
  const [read, readState] = useReadEcommerceOrderNotificationMutation();
  const [readAll, readAllState] = useReadAllEcommerceOrderNotificationsMutation();
  const [open, setOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(initialSound);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [error, setError] = useState('');
  const [alert, setAlert] = useState<EcommerceOrderNotification | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const seen = useRef<Set<number> | null>(null);
  const signaled = useRef(new Set<number>());
  const container = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const player = useCallback(() => {
    if (!audio.current) audio.current = new Audio('/notification01.mp3');
    return audio.current;
  }, []);
  const play = useCallback(() => {
    const sound = player();
    sound.volume = 0.7;
    sound.currentTime = 0;
    void sound.play().then(() => setSoundBlocked(false)).catch(() => setSoundBlocked(true));
  }, [player]);

  useEffect(() => {
    seen.current = null;
    signaled.current.clear();
    setAlert(null);
    setOpen(false);
  }, [user?.id, token]);

  useEffect(() => {
    if (!enabled || !data) return;
    const fresh = freshEcommerceOrderAlerts(data.orders, seen.current, signaled.current);
    seen.current = new Set([...(seen.current || []), ...data.orders.map(order => order.order_id)].slice(-500));
    for (const order of data.orders) signaled.current.delete(order.order_id);
    if (fresh.length) {
      setAlert(fresh[0]);
      if (soundEnabled) play();
    }
  }, [data, enabled, soundEnabled, play]);

  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    const unsubscribe = subscribeEcommerceOrders(orderId => {
      if (!seen.current?.has(orderId)) signaled.current.add(orderId);
      if (signaled.current.size > 500) signaled.current.delete(signaled.current.values().next().value!);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void refetch(); }, 150);
    });
    return () => { unsubscribe(); window.clearTimeout(timer); };
  }, [enabled, refetch]);

  useEffect(() => {
    if (!enabled || !soundEnabled) return;
    const unlock = () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      const sound = player();
      if (!sound.paused) return;
      sound.volume = 0;
      void sound.play().then(() => { sound.pause(); sound.currentTime = 0; sound.volume = 0.7; setSoundBlocked(false); })
        .catch(() => { sound.volume = 0.7; setSoundBlocked(true); });
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, [enabled, soundEnabled, player]);

  useEffect(() => { if (!enabled) audio.current?.pause(); }, [enabled]);
  useEffect(() => () => { audio.current?.pause(); }, []);
  useEffect(() => {
    if (!alert) return;
    const timer = window.setTimeout(() => setAlert(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [alert]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!container.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);

  if (!enabled) return null;
  const toggleSound = () => {
    const next = soundBlocked || !soundEnabled;
    setSoundEnabled(next);
    try { localStorage.setItem(soundKey, String(next)); } catch { /* Optional preference. */ }
    if (next) play(); else audio.current?.pause();
  };
  const openOrder = async (order: EcommerceOrderNotification) => {
    try { await read(order.order_id).unwrap(); }
    catch { /* The command remains accessible when a read receipt cannot be saved. */ }
    window.location.assign(ecommerceOrderNotificationUrl(order.order_number));
  };
  const unread = data?.unread_count || 0;
  return <div ref={container} className="relative">
    <button ref={button} type="button" onClick={() => { setOpen(!open); if (!open) void refetch(); }}
      aria-label={`Commandes en ligne : ${unread} notification(s) non lue(s)`} aria-expanded={open} aria-controls="online-order-notifications"
      title="Nouvelles commandes en ligne" className="relative rounded-lg p-2 text-emerald-700 hover:bg-emerald-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600">
      <ShoppingBag className="h-5 w-5" aria-hidden="true" />
      {unread > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold text-white">{unread > 99 ? '99+' : unread}</span>}
    </button>
    {alert && !open && <div role="status" className="fixed left-3 right-3 top-20 z-50 flex items-start gap-3 rounded-xl border border-emerald-200 bg-white p-4 shadow-lg sm:left-auto sm:w-96">
      <Bell className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
      <button type="button" onClick={() => void openOrder(alert)} className="min-w-0 flex-1 text-left">
        <span className="block text-sm font-bold text-emerald-900">Nouvelle commande en ligne</span>
        <span className="mt-1 block text-xs text-slate-600">{alert.order_number} · {alert.customer_name || 'Client invité'} · {money.format(alert.total_amount)}</span>
      </button>
      <button type="button" onClick={() => setAlert(null)} aria-label="Fermer l’alerte" className="rounded p-1 hover:bg-slate-100"><X className="h-4 w-4" /></button>
    </div>}
    {open && <section id="online-order-notifications" aria-label="Notifications des commandes en ligne" className="fixed left-3 right-3 top-16 z-50 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:absolute sm:left-auto sm:right-0 sm:top-11 sm:w-96">
      <div className="flex items-center justify-between border-b bg-emerald-50 px-4 py-3">
        <h2 className="text-sm font-bold text-emerald-900">Commandes en ligne</h2>
        <button type="button" onClick={() => setOpen(false)} aria-label="Fermer les notifications" className="rounded p-1 hover:bg-emerald-100"><X className="h-4 w-4" /></button>
      </div>
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2 text-xs">
        <button type="button" onClick={toggleSound} aria-pressed={soundEnabled && !soundBlocked} className="flex items-center gap-1 rounded px-2 py-1.5 hover:bg-slate-100">
          {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          {soundBlocked ? 'Activer le son' : soundEnabled ? 'Son activé' : 'Son désactivé'}
        </button>
        <button type="button" disabled={!unread || readAllState.isLoading} onClick={async () => {
          setError(''); try { await readAll().unwrap(); } catch { setError('Impossible de marquer les notifications comme lues.'); }
        }} className="flex items-center gap-1 rounded px-2 py-1.5 text-emerald-700 hover:bg-emerald-50 disabled:opacity-40"><CheckCheck className="h-4 w-4" />Tout marquer lu</button>
      </div>
      {(error || isError) && <p role="alert" className="px-4 py-3 text-xs text-red-700">{error || 'Notifications indisponibles.'}<button type="button" onClick={() => void refetch()} className="ml-2 underline">Réessayer</button></p>}
      <div className="max-h-[min(65vh,520px)] overflow-y-auto">
        {isLoading && <p className="p-4 text-sm text-slate-500">Chargement…</p>}
        {!isLoading && !isError && !data?.orders.length && <p className="p-6 text-center text-sm text-slate-500">Aucune nouvelle commande pour le moment.</p>}
        {data?.orders.map(order => <button key={order.order_id} type="button" disabled={readState.isLoading} onClick={() => void openOrder(order)} className={`block w-full border-b p-4 text-left text-sm hover:bg-emerald-50 disabled:opacity-50 ${order.read_at ? 'bg-white' : 'bg-emerald-50/60'}`}>
          <span className="flex items-center justify-between gap-2"><span className="font-bold text-slate-900">{order.order_number}</span>{!order.read_at && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Nouveau</span>}</span>
          <span className="mt-1 block text-xs text-slate-600">{order.customer_name || 'Client invité'} · {money.format(order.total_amount)}</span>
          <time className="mt-1 block text-[11px] text-slate-400">{new Date(order.created_at).toLocaleString('fr-FR')}</time>
        </button>)}
      </div>
    </section>}
  </div>;
}
