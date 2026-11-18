import { createContext, useContext } from 'react';
import type { ServiceRequestActivityEvent } from '../store/api/serviceRequestActivityApi';

export interface ServiceRequestActivityContext {
  enabled: boolean;
  events: ServiceRequestActivityEvent[];
  unreadCount: number;
  loading: boolean;
  failed: boolean;
  soundEnabled: boolean;
  soundBlocked: boolean;
  toggleSound: () => void;
  refresh: () => void;
}
export const ServiceRequestActivityContext = createContext<ServiceRequestActivityContext | null>(null);

export function useServiceRequestActivity() {
  const context = useContext(ServiceRequestActivityContext);
  if (!context) throw new Error('ServiceRequestActivityProvider manquant');
  return context;
}
