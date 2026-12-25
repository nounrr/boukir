import { apiSlice } from './apiSlice';

export type PurchaseReviewPrices = {
  sale_price: number; sale_price_2: number; cost_price: number; wholesale_price: number;
};
export type PurchasePriceReview = PurchaseReviewPrices & {
  id: number; revision: number; bon_commande_id: number; numero: string;
  date_creation: string; fournisseur_nom: string | null; product_id: number; variant_id: number | null;
  designation: string; reference: string | null; variant_label: string | null; image_url: string | null; base_unit: string;
  previous_purchase_price: number; purchase_price: number; percentage: number;
  /** Pending only: a later validated purchase (by bon date) at another price. */
  newer_purchase?: { bon_commande_id: number; numero: string; purchase_price: number } | null;
  previous_sale_price: number; previous_sale_price_2: number; previous_cost_price: number; previous_wholesale_price: number;
  status: 'pending' | 'applied' | 'dismissed' | 'cancelled' | 'superseded';
  /** Pending only: the prices were already raised automatically and wait to be checked. */
  auto_applied?: boolean;
  created_at: string; decided_at: string | null; decided_by_name: string | null;
  latest_purchase_bon_id?: number | null; latest_purchase_price?: number | null; apply_blocked?: number | boolean;
};
export type PurchaseReviewCatalog = { prix_achat: number | null; prix_vente: number | null; prix_vente_2: number | null; cout_revient: number | null; prix_gros: number | null };
export type PurchaseReviewDecision = { id: number; revision: number; prices: Omit<PurchaseReviewPrices, 'wholesale_price'> & { wholesale_price?: number }; catalog_prices?: PurchaseReviewCatalog };
export const purchasePriceReviewsApi = apiSlice.injectEndpoints({
  endpoints: builder => ({
    getPurchasePriceReviewAccess: builder.query<{ allowed: boolean; can_validate: boolean }, void>({
      query: () => '/purchase-price-reviews/access', providesTags: ['PurchasePriceReview'],
    }),
    getPurchasePriceReviews: builder.query<{
      data: PurchasePriceReview[]; total: number; page: number; limit: number;
    }, { status: 'pending' | 'history'; page: number; limit: number; search: string }>({
      query: params => ({ url: '/purchase-price-reviews', params }), providesTags: ['PurchasePriceReview'],
    }),
    applyPurchasePriceReviews: builder.mutation<{ success: boolean; count: number }, { items: PurchaseReviewDecision[] }>({
      query: body => ({ url: '/purchase-price-reviews/apply', method: 'POST', body }),
      invalidatesTags: (_result, error) => error ? [] : ['PurchasePriceReview', 'Product', 'Commande', 'Bon'],
    }),
    dismissPurchasePriceReviews: builder.mutation<{ success: boolean; count: number }, { items: { id: number; revision: number }[] }>({
      query: body => ({ url: '/purchase-price-reviews/dismiss', method: 'POST', body }),
      invalidatesTags: (_result, error) => error ? [] : ['PurchasePriceReview'],
    }),
  }),
});
export const {
  useGetPurchasePriceReviewAccessQuery, useGetPurchasePriceReviewsQuery,
  useApplyPurchasePriceReviewsMutation, useDismissPurchasePriceReviewsMutation,
} = purchasePriceReviewsApi;
