import { api } from './apiSlice';

export type DeliveryBon = { bon_type: string; bon_id: number; numero: string; contact_nom?: string };
/** "own": our truck (the customer follows it live); "shipping": a carrier (out of town…). */
export type DeliveryMode = 'own' | 'shipping';
export type DeliveryModeChoice = { delivery_mode: DeliveryMode; carrier: string | null };
export type DeliveryQueue = DeliveryBon & Partial<DeliveryModeChoice> & { id: number; status: string; queued_at: string; run_id: number | null };
export type DeliveryItem = DeliveryBon & Partial<DeliveryModeChoice> & { queue_id: number; outcome: string | null; failure_reason: string | null };
export type DeliveryRun = { id: number; chauffeur_id: number | null; vehicule_id: number; chauffeur_nom: string | null; vehicule_nom: string; status: string; started_at: string; ended_at: string | null; duration_minutes: number; notes?: string; items: DeliveryItem[];
  /** Tournée en cours : dernière position du véhicule (boîtier GPS ou téléphone du chauffeur). */
  position?: { latitude: number; longitude: number; vitesse_kmh: number | null; source: string; recorded_at: string } | null };
export type DeliveryFilters = { from?: string; to?: string; chauffeur_id?: string; vehicule_id?: string };
export type DeliveryPoint = { lat: number | null; lng: number | null; address: string | null };
/** `order`: the stop's rank on the road left (1 = next), when the server computed that road. */
export type DeliveryArrival = { distance_km: number; eta_minutes: number; eta_range: [number, number]; nearby: boolean; order?: number };
export type DeliveryLivePosition = { latitude: number; longitude: number; vitesse_kmh: number | null; cap: number | null; recorded_at: string; live: boolean };
export type DeliveryRunTracking = {
  run: { id: number; status: string; vehicule_id: number; vehicule_nom: string; chauffeur_nom: string | null; started_at: string; ended_at: string | null };
  position: DeliveryLivePosition | null;
  /** The road left: from the truck through each stop still to deliver, in order (null when unknown). */
  route?: { path: [number, number][]; distance_km: number; eta_minutes: number } | null;
  trail: { latitude: number; longitude: number; vitesse_kmh: number | null; recorded_at: string }[];
  items: (DeliveryBon & DeliveryModeChoice & { queue_id: number; outcome: string | null; destination: { lat: number; lng: number } | null; address: string | null; arrival: DeliveryArrival | null; tracking_token: string | null })[];
};
type Metrics = { runs: number; completed: number; active: number; avg_minutes: number | null; bons: number; delivered: number; failed: number };
const deliveryApi = api.injectEndpoints({
  endpoints: b => ({
    deliveryAccess: b.query<{ allowed: boolean; pdg: boolean }, void>({ query: () => '/delivery-runs/access', providesTags: ['DeliveryAccess'] }),
    deliveryPermissions: b.query<{ id: number; nom_complet: string; role: string; allowed: number }[], void>({ query: () => '/delivery-runs/permissions', providesTags: ['DeliveryAccess'] }),
    setDeliveryPermission: b.mutation<unknown, { id: number; allowed: boolean }>({ query: ({ id, allowed }) => ({ url: `/delivery-runs/permissions/${id}`, method: 'PUT', body: { allowed } }), invalidatesTags: ['DeliveryAccess', 'PagePermissions'] }),
    deliveryResources: b.query<{ drivers: { id: number; nom_complet: string; busy: number }[]; vehicles: { id: number; nom: string; busy: number }[] }, void>({ query: () => '/delivery-runs/resources', providesTags: ['Delivery'] }),
    deliveryBons: b.query<{ types: string[]; items: DeliveryBon[] }, { q: string; type: string }>({ query: params => ({ url: '/delivery-runs/bons', params }), providesTags: ['Delivery', 'Bon'] }),
    deliveryQueue: b.query<DeliveryQueue[], void>({ query: () => '/delivery-runs/queue', providesTags: ['Delivery'] }),
    addDeliveryQueue: b.mutation<unknown, { bons: Pick<DeliveryBon, 'bon_type' | 'bon_id'>[] }>({ query: body => ({ url: '/delivery-runs/queue', method: 'POST', body }), invalidatesTags: ['Delivery'] }),
    removeDeliveryQueue: b.mutation<unknown, number>({ query: id => ({ url: `/delivery-runs/queue/${id}`, method: 'DELETE' }), invalidatesTags: ['Delivery'] }),
    deliveryRuns: b.query<{ total: number; items: DeliveryRun[] }, DeliveryFilters & { page: number; status?: 'in_progress' | 'completed' }>({ query: params => ({ url: '/delivery-runs/runs', params }), providesTags: ['Delivery'] }),
    startDelivery: b.mutation<{ id: number }, { chauffeur_id: number | null; vehicule_id: number; bons: (Pick<DeliveryBon, 'bon_type' | 'bon_id'> & Partial<DeliveryModeChoice>)[]; notes: string }>({ query: body => ({ url: '/delivery-runs/runs', method: 'POST', body }), invalidatesTags: ['Delivery', 'Bon'] }),
    finishDelivery: b.mutation<unknown, { id: number; results: { queue_id: number; outcome: string; failure_reason: string }[] }>({ query: ({ id, ...body }) => ({ url: `/delivery-runs/runs/${id}/finish`, method: 'POST', body }), invalidatesTags: ['Delivery', 'Bon', 'Sortie', 'Comptant', 'Commande', 'Devis'] }),
    deliveryLocations: b.query<Record<string, DeliveryPoint>, string>({ query: bons => ({ url: '/delivery-runs/locations', params: { bons } }), providesTags: ['Delivery'] }),
    setDeliveryLocation: b.mutation<{ lat: number; lng: number }, { bon_type: string; bon_id: number } & ({ lat: number; lng: number } | { text: string })>({ query: body => ({ url: '/delivery-runs/locations', method: 'PUT', body }), invalidatesTags: ['Delivery'] }),
    setDeliveryMode: b.mutation<DeliveryModeChoice, { queue_id: number } & DeliveryModeChoice>({ query: ({ queue_id, ...body }) => ({ url: `/delivery-runs/queue/${queue_id}/mode`, method: 'PUT', body }), invalidatesTags: ['Delivery'] }),
    deliveryRunTracking: b.query<DeliveryRunTracking, number>({ query: id => `/delivery-runs/runs/${id}/track`, providesTags: ['Delivery'] }),
    deliveryStats: b.query<{ summary: Metrics; drivers: (Metrics & { id: number | null; name: string })[]; vehicles: (Metrics & { id: number; name: string })[]; daily: (Metrics & { day: string })[]; reasons: { reason: string; total: number }[]; waiting: number }, DeliveryFilters>({ query: params => ({ url: '/delivery-runs/stats', params }), providesTags: ['Delivery'] }),
  }),
});
export const { useDeliveryAccessQuery, useDeliveryPermissionsQuery, useSetDeliveryPermissionMutation, useDeliveryResourcesQuery, useDeliveryBonsQuery, useDeliveryQueueQuery, useAddDeliveryQueueMutation, useRemoveDeliveryQueueMutation, useDeliveryRunsQuery, useStartDeliveryMutation, useFinishDeliveryMutation, useDeliveryStatsQuery, useDeliveryLocationsQuery, useSetDeliveryLocationMutation, useDeliveryRunTrackingQuery, useSetDeliveryModeMutation } = deliveryApi;
