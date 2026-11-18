import { apiSlice } from './apiSlice';

export interface ServiceRequestActivityEvent {
  source: 'request' | 'intervention';
  id: number;
  request_id: number;
  request_number: string;
  event_type: string;
  old_status: string | null;
  new_status: string | null;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  actor_type: string;
  actor_name: string;
  created_at: string;
  read_at: string | null;
}

export const serviceRequestActivityApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    // Employee ID partitions the cache when changing accounts.
    getServiceRequestActivity: builder.query<{ unread_count: number; events: ServiceRequestActivityEvent[] }, number>({
      query: () => '/admin/service-requests/activity',
      providesTags: ['Notifications'],
    }),
    readServiceRequestActivity: builder.mutation<void, Pick<ServiceRequestActivityEvent, 'source' | 'id'>>({
      query: (body) => ({ url: '/admin/service-requests/activity/read', method: 'POST', body }),
      invalidatesTags: ['Notifications'],
    }),
    readAllServiceRequestActivity: builder.mutation<void, void>({
      query: () => ({ url: '/admin/service-requests/activity/read-all', method: 'POST' }),
      invalidatesTags: ['Notifications'],
    }),
  }),
});

export const { useGetServiceRequestActivityQuery, useReadServiceRequestActivityMutation, useReadAllServiceRequestActivityMutation } = serviceRequestActivityApi;
