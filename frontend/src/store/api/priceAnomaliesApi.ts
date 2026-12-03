import { api } from './apiSlice';

export interface PriceAnomalyRow {
  product_id: number; variant_id: number | null; designation: string; variant_name: string | null;
  reference: string; base_unit: string;
  prices: { prix_achat: number; cout_revient: number; prix_gros: number; prix_vente: number; prix_vente_2: number; prix_vente_3: number };
  reasons: string[];
}
export interface PriceAnomaliesResponse {
  summary: { evaluated: number; total: number; products: number; variants: number; counts: Record<string, number> };
  labels: Record<string, string>; data: PriceAnomalyRow[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}
const priceAnomaliesApi=api.injectEndpoints({endpoints:builder=>({
  getPriceAnomalies:builder.query<PriceAnomaliesResponse,{page:number;reason?:string;q?:string}>({
    query:params=>({url:'/stats/price-anomalies',params}),
    providesTags:['Product','Bon'],
  }),
})});
export const {useGetPriceAnomaliesQuery}=priceAnomaliesApi;
