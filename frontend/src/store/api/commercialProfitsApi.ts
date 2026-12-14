import { api } from './apiSlice';

export interface CommercialProfitLine {
  id: string; type: 'Sortie' | 'Comptant' | 'Avoir' | 'AvoirComptant'; bon_id: number; numero: string;
  product_id: number; variant_id: number | null; designation: string; variant_name: string | null; unit_name: string;
  quantity: number; net_total: number; movement: number; date_creation: string; statut: string; commercial_id: number; commercial_name: string;
  base_price: number | null; frozen_reference: boolean; direction: number; commission: number | null;
  minimum_price: number | null; sale_unit_price: number | null; below_minimum: boolean;
}
export interface CommercialProfitReport {
  rate: number; calculated_at: string;
  summary: { movement: number; commission: number; lines: number; negative_count: number; missing_base_count: number; legacy_count: number };
  commercials: { id: number; name: string; commission: number; alerts: number }[];
  lines: CommercialProfitLine[]; total: number; page: number; limit: number;
}
export interface CommercialProfitFilters { commercial_id?: number; from?: string; to?: string; page?: number; limit?: number; alerts_only?: '1' }
export const commercialProfitsApi = api.injectEndpoints({
  endpoints: builder => ({
    getCommercialProfits: builder.query<CommercialProfitReport, CommercialProfitFilters>({
      query: params => ({ url: '/commercial-profits', params }), providesTags: ['Bon', 'Product', 'Employee'],
    }),
  }),
});
export const { useGetCommercialProfitsQuery } = commercialProfitsApi;
