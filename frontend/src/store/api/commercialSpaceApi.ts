import { api } from './apiSlice';

export interface SpaceDashboard { clients: number; bons: number; chiffreAffaires: number; projets: number }
export interface SpaceClientInput { nom_complet: string; telephone?: string | null; email?: string | null; adresse?: string | null }
export interface SpaceClient extends SpaceClientInput { id: number; solde: number; commercial_id: number }
export interface SpaceBon { id: number; numero: string; date_creation: string; client_nom: string; montant_total: number; statut: string; can_edit: boolean }
export interface SpaceBonDetail extends SpaceBon { client_id: number; commercial_projet_id: number | null; adresse_livraison: string | null; products: SpaceProduct[]; items: { id: number; product_id: number; variant_id: number | null; unit_id: number | null; designation: string; quantite: number; prix_unitaire: number; total: number }[] }
export interface SpaceVariant { id: number; variant_name: string; quantite: number; prix_unitaire: number }
export interface SpaceUnit { id: number; unit_name: string; conversion_factor: number; is_default: number; facteur_isNormal: number }
export interface SpaceProduct {
  id: number; designation: string; quantite: number; prix_unitaire: number; categorie_id: number | null; brand_id: number | null;
  has_variants: number; is_obligatoire_variant: number; variants: SpaceVariant[]; units: SpaceUnit[];
}
export interface SpaceCatalog { products: SpaceProduct[]; page: number; hasMore: boolean }
export interface SpaceCategory { id: number; nom: string; parent_id: number | null }
export interface SpaceBrand { id: number; nom: string }
export interface SpaceProject { id: number; nom: string; statut: string; client_nom: string | null; adresse: string | null; date_debut: string | null; date_fin: string | null }
export interface SpaceBonInput {
  client_id: number; commercial_projet_id?: number | null; adresse_livraison?: string;
  items: { product_id: number; variant_id?: number | null; unit_id?: number | null; quantite: number }[];
}

export const commercialSpaceApi = api.injectEndpoints({
  endpoints: builder => ({
    getSpaceDashboard: builder.query<SpaceDashboard, void>({ query: () => '/commercial-space/dashboard', providesTags: ['Dashboard', 'Contact', 'Bon', 'Projet'] }),
    getSpaceClients: builder.query<SpaceClient[], void>({ query: () => '/commercial-space/clients', providesTags: ['Contact'] }),
    createSpaceClient: builder.mutation<SpaceClient, SpaceClientInput>({ query: body => ({ url: '/commercial-space/clients', method: 'POST', body }), invalidatesTags: ['Contact', 'Dashboard'] }),
    updateSpaceClient: builder.mutation<SpaceClient, { id: number; changes: SpaceClientInput }>({ query: ({ id, changes }) => ({ url: `/commercial-space/clients/${id}`, method: 'PUT', body: changes }), invalidatesTags: ['Contact'] }),
    getSpaceBons: builder.query<SpaceBon[], void>({ query: () => '/commercial-space/bons', providesTags: ['Bon'] }),
    getSpaceBon: builder.query<SpaceBonDetail, number>({ query: id => `/commercial-space/bons/${id}`, providesTags: ['Bon'] }),
    createSpaceBon: builder.mutation<{ id: number; numero: string }, SpaceBonInput>({ query: body => ({ url: '/commercial-space/bons', method: 'POST', body }), invalidatesTags: ['Bon', 'Dashboard', 'Product', 'Contact'] }),
    updateSpaceBon: builder.mutation<{ message: string }, { id: number; changes: SpaceBonInput }>({ query: ({ id, changes }) => ({ url: `/commercial-space/bons/${id}`, method: 'PUT', body: changes }), invalidatesTags: ['Bon', 'Dashboard', 'Product', 'Contact'] }),
    getSpaceCatalog: builder.query<SpaceCatalog, { search?: string; page?: number }>({ query: params => ({ url: '/commercial-space/catalog', params }), providesTags: ['Product'] }),
    getSpaceCategories: builder.query<SpaceCategory[], void>({ query: () => '/commercial-space/categories', providesTags: ['Category'] }),
    getSpaceBrands: builder.query<SpaceBrand[], void>({ query: () => '/commercial-space/brands', providesTags: ['Brand'] }),
    getSpaceProjects: builder.query<SpaceProject[], void>({ query: () => '/commercial-space/projets', providesTags: ['Projet'] }),
  }),
});

export const {
  useGetSpaceDashboardQuery, useGetSpaceClientsQuery, useCreateSpaceClientMutation, useUpdateSpaceClientMutation,
  useGetSpaceBonsQuery, useGetSpaceBonQuery, useCreateSpaceBonMutation, useUpdateSpaceBonMutation, useGetSpaceCatalogQuery,
  useGetSpaceCategoriesQuery, useGetSpaceBrandsQuery, useGetSpaceProjectsQuery,
} = commercialSpaceApi;
