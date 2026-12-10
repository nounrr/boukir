import type { SalePublicationChoice } from '../../utils/salePricePublication';
import { api } from './apiSlice';
import type { Product, CreateProductData, ProductImageTarget } from '../../types';

export interface CategoryOrderedProduct { id: number; reference: string | null; designation: string; image_url: string | null; brand_name: string | null; offer_price: number | string | null; ecom_published: number | boolean }

export type SalePriceSource = 'snapshot' | 'variant' | 'product';

export interface HistoricalSalePrice {
  price: number;
  usage_count: number;
  quantity_sold: number;
  last_used_at: string | null;
}

export interface SalePriceCorrectionRow {
  ecom_published: boolean;
  product_id: number;
  variant_id: number | null;
  active_variant_count: number;
  reference: string | null;
  designation: string;
  variant_name: string | null;
  variant_reference: string | null;
  image_url: string | null;
  current_prix_vente: number;
  current_prix_vente_source: SalePriceSource;
  current_prix_vente_2: number;
  current_prix_vente_2_source: SalePriceSource;
  high_prices: HistoricalSalePrice[];
  low_prices: HistoricalSalePrice[];
  /** Dernier prix d'achat connu (snapshot sinon ligne de commande). */
  last_purchase_price: number | null;
  cost_price: number | null;
  purchase_price: number | null;
  last_purchase_at: string | null;
  web_research: WebSalePriceResult | null;
  is_corrected: boolean;
  corrected_at: string | null;
}

export interface WebPriceGroup { price: number; count: number; sources: Array<{ site: string; url: string; title: string }> }
export type WebSearchContextSize = 'low' | 'medium' | 'high';
export interface WebSalePriceResult {
  product_id: number; variant_id: number | null; market: WebPriceGroup[]; ingco: WebPriceGroup[]; offersCount: number;
  error?: string; model?: string; search_context_size?: WebSearchContextSize; searched_at?: string; cached?: boolean;
  usage?: { input_tokens: number; output_tokens: number; web_search_calls: number; estimated_cost_usd: number | null };
}

export interface SalePriceCorrectionRequest {
  ecom_published: boolean;
  id: number;
  product_id: number;
  variant_id: number | null;
  designation: string;
  reference: string | null;
  variant_name: string | null;
  image_url: string | null;
  purchase_price: number | null;
  action: 'apply' | 'confirm';
  apply_to_all_variants: boolean;
  prix_vente: number;
  prix_vente_2: number;
  expected_prix_vente: number;
  expected_prix_vente_2: number;
  statut: 'En attente' | 'Validé' | 'Refusé' | 'Remplacé';
  requested_by_name: string | null;
  requested_at: string;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_message: string | null;
}

export interface SalePriceCorrectionsResponse {
  data: SalePriceCorrectionRow[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

// API réelle vers le backend Express (/api/products)
const productsApi = api.injectEndpoints({
  endpoints: (builder) => ({
    getCategoryProductOrder: builder.query<{ products: CategoryOrderedProduct[]; order: number[]; automatic_order: number[] }, number>({
      query: (categoryId) => `/products/category-order/${categoryId}`,
      providesTags: ['Product'],
    }),
    saveCategoryProductOrder: builder.mutation<{ success: boolean; order: number[] }, { categoryId: number; product_ids: number[]; expected_order: number[] }>({
      query: ({ categoryId, ...body }) => ({ url: `/products/category-order/${categoryId}`, method: 'PUT', body }),
      invalidatesTags: ['Product'],
    }),
    getProducts: builder.query<Product[], void>({
      query: () => ({ url: '/products' }),
      providesTags: ['Product'],
    }),

    getProductsPaginated: builder.query<{ data: Product[]; meta: { total: number; page: number; limit: number; totalPages: number } }, { page: number; limit: number; q?: string; q2?: string; price?: string; category_id?: number | string; brand_id?: number | string; ecom_published?: '0' | '1'; missing_lang?: string; missing_image?: boolean; missing_category?: boolean; missing_brand?: boolean; unvalidated_name?: boolean; negative_stock?: boolean; type?: 'stockable' | 'non_stockable' | 'service'; sortBy?: 'id' | 'quantite'; sortDir?: 'asc' | 'desc' }>({
      query: (params) => ({
        url: '/products/search',
        params,
      }),
      providesTags: ['Product'],
    }),

    searchBonProducts: builder.query<{ data: Product[]; meta: { total: number; page: number; limit: number; totalPages: number } }, { q: string; limit?: number }>({
      query: ({ q, limit = 50 }) => ({
        url: '/products/search',
        params: { q, page: 1, limit },
      }),
      providesTags: ['Product'],
    }),

    getProduct: builder.query<Product, number>({
      query: (id) => ({ url: `/products/${id}` }),
      providesTags: (_result, _error, id) => [{ type: 'Product', id }],
    }),

    getProductBaseUnits: builder.query<Array<{ id: number; base_unit: string }>, string>({
      query: (ids) => ({ url: '/products/base-units', params: { ids } }),
      providesTags: ['Product'],
    }),

    createProduct: builder.mutation<Product, CreateProductData & { created_by: number }>({
      query: (body) => ({
        url: '/products',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Product'],
    }),

    enrichProductDraft: builder.mutation<{ ok: boolean; data: Record<string, string | number | null> }, { designation: string; reference?: string; prompt?: string }>({
      query: (body) => ({ url: '/ai/products/enrich-draft', method: 'POST', body }),
    }),

    setProductVerification: builder.mutation<{ id: number; is_verified: boolean }, { id: number; verified: boolean }>({
      query: ({ id, verified }) => ({ url: `/products/${id}/verification`, method: 'PATCH', body: { verified } }),
      invalidatesTags: ['Product'],
    }),

    updateProduct: builder.mutation<Product, { id: number; data: FormData | (Partial<Product> & { updated_by: number }) }>({
      query: ({ id, data }) => ({
        url: `/products/${id}`,
        method: 'PUT',
        body: data,
      }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Product', id }, 'Product'],
    }),

    deleteProduct: builder.mutation<{ success: boolean }, { id: number }>({
      query: ({ id }) => ({
        url: `/products/${id}`,
        method: 'DELETE',
      }),
      invalidatesTags: ['Product'],
    }),

    bulkAttachProducts: builder.mutation<
      {
        success: boolean;
        matched: number;
        updated: number;
        productIds: number[];
      },
      {
        productIds: number[];
        targetType: 'category' | 'brand';
        targetId: number;
        keepExistingCategories?: boolean;
      }
    >({
      query: (body) => ({
        url: '/products/bulk-attachment',
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Product', 'Category'],
    }),

    convertProductsToVariants: builder.mutation<
      {
        success: boolean;
        originalProduct: { id: number; reference: string; reference_2?: string | null; designation: string };
        converted: Array<{ id: number; source_product_id: number; variant_name: string; reference: string }>;
      },
      { productIds: number[]; originalReference: string }
    >({
      query: (body) => ({
        url: '/products/convert-to-variants',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Product'],
    }),

    cloneProductPhotos: builder.mutation<
      {
        success: boolean;
        sourceProduct: { id: number; reference: string; reference_2?: string | null; designation: string };
        updatedProductIds: number[];
        updatedVariantIds: number[];
        mainImageCloned: boolean;
        galleryImagesCloned: number;
      },
      { productIds: number[]; variantIds: number[]; sourceReference: string }
    >({
      query: (body) => ({
        url: '/products/clone-photos',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Product'],
    }),

    uploadProductMainAndGalleryImage: builder.mutation<
      {
        success: boolean;
        target: ProductImageTarget;
        product: { id: number; variant_id?: number; designation: string; image_url: string | null };
        galleryImage: { id: number; image_url: string; position: number };
      },
      { id: number; variantId?: number; image: File; target: ProductImageTarget }
    >({
      query: ({ id, variantId, image, target }) => {
        const body = new FormData();
        body.append('image', image);
        body.append('target', target);
        return {
          url: variantId
            ? `/products/${id}/variants/${variantId}/image-main-gallery`
            : `/products/${id}/image-main-gallery`,
          method: 'POST',
          body,
        };
      },
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Product', id }, 'Product'],
    }),

    updateStock: builder.mutation<Product, { id: number; quantite: number; updated_by?: number }>({
      query: ({ id, ...body }) => ({
        url: `/products/${id}/stock`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Product', id }, 'Product'],
    }),

    changeProductBaseUnit: builder.mutation<
      { success: boolean; mode: 'label' | 'conversion'; base_unit: string; conversion_factor: number },
      { id: number; base_unit: string; source_unit_id?: number }
    >({
      query: ({ id, ...body }) => ({
        url: `/products/${id}/base-unit`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Product', id }, 'Product'],
    }),

    // Manual stock correction: the new stock typed in a unit of the product.
    adjustProductStock: builder.mutation<
      { success: boolean; avant: number; apres: number; ecart: number },
      { id: number; variant_id?: number | null; unit_id?: number | null; quantite: number; motif: string; expected_current: number }
    >({
      query: ({ id, ...body }) => ({ url: `/products/${id}/stock-adjustment`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Product', id }, 'Product'],
    }),

    // archived (soft-deleted) products
    getArchivedProductsAccess: builder.query<{ allowed: boolean }, void>({
      query: () => ({ url: '/products/archived/access' }),
      providesTags: ['Product'],
    }),
    getArchivedProducts: builder.query<Partial<Product>[], void>({
      query: () => ({ url: '/products/archived/list' }),
      providesTags: ['Product'],
    }),
    restoreProduct: builder.mutation<Product, { id: number }>({
      query: ({ id }) => ({
        url: `/products/${id}/restore`,
        method: 'POST',
      }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Product', id }, 'Product'],
    }),

    translateProducts: builder.mutation<
      { ok: boolean; results: any[] },
      {
        ids?: number[];
        commit?: boolean;
        force?: boolean;
        models?: { clean?: string; translate?: string };
        includeVariants?: boolean;
        variantIds?: number[];
      }
    >({
      query: (body) => ({
        url: '/ai/products/translate',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Product'],
    }),

    generateSpecs: builder.mutation<
      { ok: boolean; results: any[] },
      { ids: number[]; force?: boolean; model?: string; translate?: boolean }
    >({
      query: (body) => ({
        url: '/ai/products/generate-specs',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Product'],
    }),

    // PDG : cacher un produit du stock des comptes commerciaux.
    setProductCommercialHidden: builder.mutation<{ id: number; cache_commercial: number }, { id: number; hidden: boolean }>({
      query: ({ id, hidden }) => ({ url: `/products/${id}/cache-commercial`, method: 'PATCH', body: { hidden } }),
      invalidatesTags: [{ type: 'Product', id: 'LIST' } as any],
    }),
    toggleEcomStock: builder.mutation<
      { id: number; ecom_published: boolean; stock_partage_ecom: boolean; stock_partage_ecom_qty: number },
      { id: number; enabled: boolean }
    >({
      query: ({ id, enabled }) => ({
        url: `/products/${id}/ecom-stock`,
        method: 'PATCH',
        body: { enabled },
      }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Product', id }, 'Product'],
    }),

    updateSnapshots: builder.mutation<
      { success: boolean; updated: number },
      { snapshots: Array<{ id: number; prix_achat?: number; prix_vente?: number; prix_vente_2?: number; cout_revient?: number; cout_revient_pourcentage?: number; prix_gros?: number; prix_gros_pourcentage?: number; prix_vente_pourcentage?: number; quantite?: number }> }
    >({
      query: (body) => ({
        url: '/products/snapshots',
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Product'],
    }),

    correctBonProductPrices: builder.mutation<
      { success: boolean; updatedProducts: number; updatedVariants: number; updatedSnapshots: number },
      {
        publication?: SalePublicationChoice[];
        corrections: Array<{
          product_id: number;
          variant_id?: number | null;
          snapshot_ids: number[];
          prix_vente: number;
          prix_vente_2: number;
          previous_prix_vente: number;
          previous_prix_vente_2: number;
        }>;
      }
    >({
      query: (body) => ({
        url: '/products/bon-price-corrections',
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Product'],
    }),

    getSalePriceCorrectionAccess: builder.query<{ allowed: boolean; can_validate?: boolean }, void>({
      query: () => '/products/sale-price-corrections/access',
      providesTags: ['SalePriceCorrectionAccess'],
    }),

    getSalePriceCorrections: builder.query<
      SalePriceCorrectionsResponse,
      { page: number; limit: number; q?: string; status: 'pending' | 'processed' | 'typos'; category_id?: number }
    >({
      query: (params) => ({ url: '/products/sale-price-corrections', params }),
      providesTags: ['Product'],
    }),

    researchSalePrices: builder.mutation<
      { model: string; search_context_size: WebSearchContextSize; searched_at: string; results: WebSalePriceResult[] },
      { model: string; search_context_size: WebSearchContextSize; refresh?: boolean; entities: Array<{ product_id: number; variant_id: number | null }> }
    >({
      query: (body) => ({ url: '/products/sale-price-corrections/web-research', method: 'POST', body }),
    }),

    updateSalePriceCorrections: builder.mutation<
      { success: boolean; processed: number; pending_validation?: boolean; queued?: number; updatedProducts?: number; updatedVariants?: number; updatedSnapshots?: number },
      {
        publication?: SalePublicationChoice[];
        corrections: Array<{
          product_id: number;
          variant_id: number | null;
          apply_to_all_variants?: boolean;
          action: 'apply' | 'confirm';
          prix_vente: number;
          prix_vente_2: number;
          expected_prix_vente: number;
          expected_prix_vente_2: number;
        }>;
      }
    >({
      query: (body) => ({
        url: '/products/sale-price-corrections',
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Product', 'SalePriceCorrectionRequest'],
    }),

    getSalePriceCorrectionRequests: builder.query<
      { can_validate: boolean; data: SalePriceCorrectionRequest[] },
      { status: 'pending' | 'history' }
    >({
      query: (params) => ({ url: '/products/sale-price-corrections/requests', params }),
      providesTags: ['SalePriceCorrectionRequest'],
    }),

    decideSalePriceCorrectionRequests: builder.mutation<
      { success: boolean; decision: 'approve' | 'reject'; processed: number; failed: Array<{ id: number; message: string }> },
      { ids: number[]; decision: 'approve' | 'reject'; publication?: SalePublicationChoice[] }
    >({
      query: (body) => ({ url: '/products/sale-price-corrections/requests/decide', method: 'POST', body }),
      invalidatesTags: ['Product', 'SalePriceCorrectionRequest'],
    }),

    resetSalePriceCorrections: builder.mutation<
      { success: boolean; processed: number; resetProducts: number; resetVariants: number; resetSnapshots: number },
      { entities: Array<{ product_id: number; variant_id: number | null }> }
    >({
      query: (body) => ({
        url: '/products/sale-price-corrections/reset',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Product'],
    }),

    // Products with snapshots expanded — used by BonFormModal for Sortie/Comptant/Avoir
    getProductsWithSnapshots: builder.query<any[], void>({
      query: () => ({ url: '/products/with-snapshots' }),
      providesTags: ['Product'],
    }),

    searchProductsWithSnapshots: builder.query<any[], { q: string; limit?: number }>({
      query: ({ q, limit = 80 }) => ({
        url: '/products/with-snapshots',
        params: { q, limit },
      }),
      providesTags: ['Product'],
    }),
  }),
});

export const {
  useGetCategoryProductOrderQuery,
  useSaveCategoryProductOrderMutation,
  useGetProductsQuery,
  useGetProductsPaginatedQuery,
  useSearchBonProductsQuery,
  useGetProductQuery,
  useGetProductBaseUnitsQuery,
  useCreateProductMutation,
  useEnrichProductDraftMutation,
  useSetProductVerificationMutation,
  useUpdateProductMutation,
  useDeleteProductMutation,
  useBulkAttachProductsMutation,
  useConvertProductsToVariantsMutation,
  useCloneProductPhotosMutation,
  useUploadProductMainAndGalleryImageMutation,
  useUpdateStockMutation,
  useChangeProductBaseUnitMutation,
  useAdjustProductStockMutation,
  useGetArchivedProductsQuery,
  useGetArchivedProductsAccessQuery,
  useRestoreProductMutation,
  useTranslateProductsMutation,
  useGenerateSpecsMutation,
  useToggleEcomStockMutation,
  useSetProductCommercialHiddenMutation,
  useUpdateSnapshotsMutation,
  useCorrectBonProductPricesMutation,
  useGetSalePriceCorrectionAccessQuery,
  useGetSalePriceCorrectionsQuery,
  useResearchSalePricesMutation,
  useUpdateSalePriceCorrectionsMutation,
  useResetSalePriceCorrectionsMutation,
  useGetSalePriceCorrectionRequestsQuery,
  useDecideSalePriceCorrectionRequestsMutation,
  useGetProductsWithSnapshotsQuery,
  useSearchProductsWithSnapshotsQuery,
} = productsApi;
