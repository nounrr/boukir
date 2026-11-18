import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from '../hooks/redux';
import { useGetServiceRequestActivityQuery } from '../store/api/serviceRequestActivityApi';
import { subscribeServiceRequestChanges } from '../store/api/socketService';
import { ServiceRequestActivityContext } from '../hooks/useServiceRequestActivity';

const soundKey = 'service_requests_sound_enabled';
const readSound = () => { try { return localStorage.getItem(soundKey) !== 'false'; } catch { return true; } };

export function ServiceRequestActivityProvider({ children }: { children: ReactNode }) {
  const { user, token, passwordChangeRequired } = useAuth();
  const enabled = Boolean(token && !passwordChangeRequired && user && ['PDG', 'Manager', 'ManagerPlus'].includes(user.role || ''));
  const { currentData: data, isLoading, isError, refetch } = useGetServiceRequestActivityQuery(Number(user?.id || 0), {
    skip: !enabled, pollingInterval: 15_000, refetchOnFocus: true, refetchOnReconnect: true,
  });
  const [soundEnabled, setSoundEnabled] = useState(readSound);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => { seen.current = null; }, [user?.id, token]);

  const play = useCallback(() => {
    const player = audio.current ?? (audio.current = new Audio('/notification01.mp3'));
    player.volume = 0.7;
    player.currentTime = 0;
    void player.play().then(() => setSoundBlocked(false)).catch(() => setSoundBlocked(true));
  }, []);

  useEffect(() => {
    if (!enabled || !data) return;
    const keys = data.events.map((event) => `${event.source}:${event.id}`);
    if (seen.current === null) { seen.current = new Set(keys); return; }
    const fresh = data.events.some((event) => !event.read_at && !seen.current!.has(`${event.source}:${event.id}`));
    // Only the latest page can ever be returned; keep a bounded memory.
    seen.current = new Set([...seen.current, ...keys].slice(-500));
    if (fresh && soundEnabled) play();
  }, [data, enabled, play, soundEnabled]);

  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    const unsubscribe = subscribeServiceRequestChanges(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void refetch(); }, 200);
    });
    return () => { unsubscribe(); window.clearTimeout(timer); };
  }, [enabled, refetch]);

  // Unlock the same audio element on the first trusted gesture. Browsers may
  // otherwise block sounds for changes that arrive over the network.
  useEffect(() => {
    if (!enabled || !soundEnabled) return;
    const unlock = () => {
      const player = audio.current ?? (audio.current = new Audio('/notification01.mp3'));
      player.muted = true;
      void player.play().then(() => { player.pause(); player.currentTime = 0; player.muted = false; })
        .catch(() => { player.muted = false; setSoundBlocked(true); });
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [enabled, soundEnabled]);
  useEffect(() => () => { audio.current?.pause(); }, []);

  const toggleSound = useCallback(() => {
    const next = soundBlocked || !soundEnabled;
    setSoundEnabled(next);
    try { localStorage.setItem(soundKey, String(next)); } catch { /* optional preference */ }
    if (next) play();
  }, [soundBlocked, soundEnabled, play]);
  const value = useMemo(() => ({
    enabled, events: enabled ? data?.events || [] : [], unreadCount: enabled ? data?.unread_count || 0 : 0,
    loading: isLoading, failed: isError, soundEnabled, soundBlocked, toggleSound,
    refresh: () => { if (enabled) void refetch(); },
  }), [enabled, data, isLoading, isError, soundEnabled, soundBlocked, refetch, toggleSound]);
  return <ServiceRequestActivityContext.Provider value={value}>{children}</ServiceRequestActivityContext.Provider>;
}
