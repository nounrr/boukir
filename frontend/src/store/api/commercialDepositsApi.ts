import { api } from './apiSlice';

export interface CommercialDepositItem {
  id: number;
  product_id: number;
  variant_id: number | null;
  unit_id: number | null;
  designation: string;
  variant_name: string | null;
  unit_name: string | null;
  quantite: number;
}

export interface CommercialDeposit {
  id: number;
  numero: string;
  commercial_id: number;
  commercial_nom: string;
  date_remise: string;
  note: string | null;
  items: CommercialDepositItem[];
}

export interface CommercialDepositInput {
  commercial_id: number;
  date_remise: string;
  note?: string | null;
  items: {
    product_id: number;
    variant_id?: number | null;
    unit_id?: number | null;
    quantite: number;
  }[];
}

export interface DepositCatalogProduct {
  id: number;
  designation: string;
  has_variants: number;
  is_obligatoire_variant: number;
  variants: { id: number; variant_name: string }[];
  units: { id: number; unit_name: string; is_default: number; conversion_factor: number }[];
}

export interface DepositCatalog {
  products: DepositCatalogProduct[];
  page: number;
  hasMore: boolean;
}

export const commercialDepositsApi = api.injectEndpoints({
  endpoints: builder => ({
    getCommercialDeposits: builder.query<CommercialDeposit[], { commercial_id?: number } | void>({
      query: params => ({ url: '/commercial-management/mises-a-disposition', params: params || undefined }),
      providesTags: ['CommercialDeposit'],
    }),
    createCommercialDeposit: builder.mutation<CommercialDeposit, CommercialDepositInput>({
      query: body => ({ url: '/commercial-management/mises-a-disposition', method: 'POST', body }),
      invalidatesTags: ['CommercialDeposit'],
    }),
    getCommercialDepositCatalog: builder.query<DepositCatalog, { search?: string; page?: number }>({
      query: params => ({ url: '/commercial-management/mises-a-disposition/catalog', params }),
      providesTags: ['Product'],
    }),
    getOwnCommercialDeposits: builder.query<CommercialDeposit[], void>({
      query: () => '/commercial-space/mises-a-disposition',
      providesTags: ['CommercialDeposit'],
    }),
  }),
});

export const {
  useGetCommercialDepositsQuery,
  useCreateCommercialDepositMutation,
  useGetCommercialDepositCatalogQuery,
  useGetOwnCommercialDepositsQuery,
} = commercialDepositsApi;
