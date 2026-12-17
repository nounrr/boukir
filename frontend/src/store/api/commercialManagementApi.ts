import { api } from './apiSlice';
import type { Contact } from '../../types';

export type CommercialStatus = 'À préparer' | 'En cours' | 'Terminé' | 'Suspendu';
export interface CommercialEmployee { id: number; nom_complet: string | null; cin: string; role: 'Commercial'; projets_count: number }
export interface CommercialProjectInput {
  commercial_id: number; nom: string; description?: string | null; client_nom?: string | null;
  adresse?: string | null; statut: CommercialStatus; date_debut?: string | null; date_fin?: string | null; employee_ids: number[];
}
export interface CommercialProject extends CommercialProjectInput { id: number; created_at: string; updated_at: string }
export interface CommercialWorkspace { commerciaux: CommercialEmployee[]; projets: CommercialProject[] }

export interface CommercialClient extends Contact { commercial_id: number | null; is_commercial: 1; commercial_nom: string | null }
export interface CommercialClientInput { nom_complet: string; telephone?: string | null; email?: string | null; adresse?: string | null; commercial_id: number | null }

export const commercialManagementApi = api.injectEndpoints({
  endpoints: builder => ({
    getCommercialClients: builder.query<CommercialClient[], { search?: string; commercial_id?: number } | void>({
      query: params => ({ url: '/commercial-management/clients', params: params || undefined }), providesTags: ['Contact', 'ContactDirectory', 'Employee'],
    }),
    createCommercialClient: builder.mutation<CommercialClient, CommercialClientInput>({
      query: body => ({ url: '/commercial-management/clients', method: 'POST', body }), invalidatesTags: ['Contact', 'ContactDirectory'],
    }),
    updateCommercialClient: builder.mutation<CommercialClient, { id: number; changes: CommercialClientInput }>({
      query: ({ id, changes }) => ({ url: `/commercial-management/clients/${id}`, method: 'PUT', body: changes }), invalidatesTags: ['Contact', 'ContactDirectory'],
    }),
    getCommercialWorkspace: builder.query<CommercialWorkspace, void>({
      query: () => '/commercial-management', providesTags: ['Employee', 'Projet'],
    }),
    createCommercialProject: builder.mutation<CommercialProject, CommercialProjectInput>({
      query: body => ({ url: '/commercial-management/projets', method: 'POST', body }), invalidatesTags: ['Projet'],
    }),
    updateCommercialProject: builder.mutation<CommercialProject, { id: number; changes: CommercialProjectInput }>({
      query: ({ id, changes }) => ({ url: `/commercial-management/projets/${id}`, method: 'PUT', body: changes }), invalidatesTags: ['Projet'],
    }),
    deleteCommercialProject: builder.mutation<{ success: boolean }, number>({
      query: id => ({ url: `/commercial-management/projets/${id}`, method: 'DELETE' }), invalidatesTags: ['Projet'],
    }),
  }),
});
export const { useGetCommercialClientsQuery, useCreateCommercialClientMutation, useUpdateCommercialClientMutation, useGetCommercialWorkspaceQuery, useCreateCommercialProjectMutation, useUpdateCommercialProjectMutation, useDeleteCommercialProjectMutation } = commercialManagementApi;
