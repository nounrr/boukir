import { api } from './apiSlice';

export interface PriceAnomalyPrices { prix_achat: number; cout_revient: number; prix_gros: number; prix_vente: number; prix_vente_2: number; prix_vente_3: number }
export interface PriceAnomalyRow {
  product_id: number; variant_id: number | null; designation: string; variant_name: string | null;
  reference: string; base_unit: string;
  prices: PriceAnomalyPrices;
  reasons: string[];
}
export interface PriceAnomaliesResponse {
  summary: { evaluated: number; total: number; products: number; variants: number; counts: Record<string, number> };
  labels: Record<string, string>; data: PriceAnomalyRow[]; can_edit_cost_wholesale?: boolean;
  meta: { page: number; limit: number; total: number; totalPages: number };
}
export type CorrectablePriceField = 'prix_achat' | 'cout_revient' | 'prix_gros' | 'prix_vente' | 'prix_vente_2';
export interface PriceAnomalyCorrection { product_id: number; variant_id: number | null; prices: Partial<Record<CorrectablePriceField, number>> }
export interface PriceAnomalyCorrectionResult { fixed: boolean; row: PriceAnomalyRow | null }

const priceAnomaliesApi=api.injectEndpoints({endpoints:builder=>({
  getPriceAnomalies:builder.query<PriceAnomaliesResponse,{page:number;reason?:string;q?:string}>({
    query:params=>({url:'/stats/price-anomalies',params}),
    providesTags:['Product','Bon'],
  }),
  correctPriceAnomaly:builder.mutation<PriceAnomalyCorrectionResult,PriceAnomalyCorrection>({
    query:({product_id,...body})=>({url:`/stats/price-anomalies/${product_id}`,method:'PATCH',body}),
    invalidatesTags:['Product'],
  }),
})});
export const {useGetPriceAnomaliesQuery,useCorrectPriceAnomalyMutation}=priceAnomaliesApi;

/** Same rules as the server (backend/utils/priceAnomalies.js), to preview the alerts while typing. */
export function classifyPriceAnomalies(prices: PriceAnomalyPrices): string[] {
  const pa=Number(prices.prix_achat)||0;
  const reasons:string[]=[];
  if(pa<=0)reasons.push('purchase_zero');
  for(const [field,zero,low] of [['cout_revient','cost_zero','cost_below_purchase'],['prix_gros','wholesale_zero','wholesale_below_purchase'],['prix_vente','sale_zero','sale_below_purchase']] as const){
    const value=Number(prices[field])||0;
    if(value<=0)reasons.push(zero);
    else if(pa>0&&value<pa-0.0000005)reasons.push(low);
  }
  for(const [field,code] of [['prix_vente_2','sale2_below_purchase'],['prix_vente_3','sale3_below_purchase']] as const)
    if(Number(prices[field])>0&&pa>0&&Number(prices[field])<pa-0.0000005)reasons.push(code);
  return reasons;
}
