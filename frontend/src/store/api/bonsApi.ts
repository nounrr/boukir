import { api } from './apiSlice';
import type { Bon } from '../../types';
import { commercialDocumentTab, type CommercialDocumentTab } from '../../utils/commercialBonTabs';

// Shared union for bon-like types
export interface InStoreEcommerceClient {
  id: number; nom_complet: string | null; prenom: string | null; nom: string | null; societe: string | null;
  email: string | null; telephone: string | null; is_solde: boolean; prix2: boolean;
}

type AnyBonType = 'Commande' | 'Sortie' | 'Comptant' | 'Charge' | 'AvoirCharge' | 'Devis' | 'Avoir' | 'AvoirFournisseur' | 'AvoirComptant' | 'AvoirEcommerce' | 'Vehicule' | 'Ecommerce';
type PagedBonType = AnyBonType | CommercialDocumentTab | 'Commercial' | 'ChargeNonPaye' | 'ComptantNonPaye' | 'VendreFournisseur' | 'AvoirVendreFournisseur';

const normalizeBonType = (type: PagedBonType): AnyBonType => {
  const commercialTab = commercialDocumentTab(type);
  if (commercialTab) return commercialTab.type;
  if (type === 'Commercial') return 'Sortie';
  if (type === 'ChargeNonPaye') return 'Charge';
  if (type === 'ComptantNonPaye') return 'Comptant';
  if (type === 'VendreFournisseur') return 'Sortie';
  if (type === 'AvoirVendreFournisseur') return 'Avoir';
  return type as AnyBonType;
};

const getBonTagType = (type: PagedBonType) => {
  const normalizedType = normalizeBonType(type);
  return normalizedType === 'Avoir' ? 'AvoirClient' : normalizedType;
};

type PagedBonsArgs = {
  type: PagedBonType;
  page: number;
  limit: number;
  search?: string;
  status?: string;
  sortBy?: 'numero' | 'date' | 'contact' | 'montant';
  sortDir?: 'asc' | 'desc';
  bonOrigin?: 'commercial' | 'standard';
  paymentState?: 'paid' | 'unpaid' | 'vendre_fournisseur' | 'normal_sortie' | 'commercial' | 'normal_avoir_client';
  vehiculeId?: number | 'unassigned';
  dateFrom?: string;
  dateTo?: string;
  amountMin?: string;
  amountMax?: string;
};

type PagedBonsResponse = {
  data: Bon[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};

type BonsContextResponse = {
  sorties?: Bon[];
  comptants?: Bon[];
  commandes?: Bon[];
  avoirsClient?: Bon[];
  avoirsFournisseur?: Bon[];
  ecommerceOrders?: Bon[];
  avoirsEcommerce?: Bon[];
  vehicules?: Bon[];
};

type BonPriceHistoryResponse = {
  sorties: Bon[];
  comptants: Bon[];
  commandes: Bon[];
  avoirsFournisseur: Bon[];
};

export type VehicleConsumptionArgs = { groupBy: 'day' | 'month' | 'year'; dateFrom: string; dateTo: string };
export type VehicleConsumption = VehicleConsumptionArgs & {
  periods: Array<{ period: string; amount: number; count: number }>;
  vehicles: Array<{ vehicule_id: number | null; name: string; immatriculation: string; amount: number; count: number }>;
  total: number;
  count: number;
};

export const bonsApi = api.injectEndpoints({
  endpoints: (builder) => ({
    getVehicleConsumption: builder.query<VehicleConsumption, VehicleConsumptionArgs>({
      query: params => ({ url: '/bons_vehicule/consommation', params }),
      providesTags: [{ type: 'Vehicule', id: 'LIST' }, { type: 'Bon', id: 'LIST' }],
    }),
    getBonModification: builder.query<{
      last_modified_by_name: string | null;
      last_modified_at: string | null;
    }, { id: number; type: string; source?: 'client-detail' }>({
      query: ({ id, type, source }) => ({ url: `/bons/${type}/${id}/modification`, params: source ? { source } : undefined }),
      providesTags: ['Bon'],
      keepUnusedDataFor: 0,
    }),
    getBonForEditing: builder.query<any, { id: number; type: string }>({
      query: ({ id, type }) => {
        const paths: Record<string, string> = {
          Commande: 'commandes', Sortie: 'sorties', Comptant: 'comptant',
          Charge: 'charges', AvoirCharge: 'charges', Avoir: 'avoirs_client',
          AvoirFournisseur: 'avoirs_fournisseur', AvoirComptant: 'avoirs_comptant',
        };
        if (!paths[type]) throw new Error('Type de bon non modifiable');
        return { url: `/${paths[type]}/${id}${type === 'AvoirCharge' ? '?type=avoir' : ''}`, timeout: 30000 };
      },
    }),
    getBons: builder.query<Bon[], void>({
      query: () => '/bons',
      providesTags: (result) =>
        result
          ? [...result.map(({ id }) => ({ type: 'Bon' as const, id })), { type: 'Bon', id: 'LIST' }]
          : [{ type: 'Bon', id: 'LIST' }],
    }),
    
    // Récupérer les bons par type
    getBonsByType: builder.query<Bon[], string>({
      query: (type) => {
        switch (type) {
          case 'Commande':
            return '/commandes';
          case 'Sortie':
            return '/sorties?includeCalc=1';
          case 'Comptant':
            return '/comptant?includeCalc=1';
          case 'Charge':
            return '/charges';
          case 'AvoirCharge':
            return '/charges?type=avoir';
          case 'Devis':
            return '/devis';
          case 'Avoir':
            return '/avoirs_client?includeCalc=1';
          case 'AvoirFournisseur':
            return '/avoirs_fournisseur';
          case 'AvoirComptant':
            return '/avoirs_comptant?includeCalc=1';
          case 'AvoirEcommerce':
            return '/avoirs_ecommerce';
          case 'Vehicule':
            return '/bons_vehicule';
          case 'Ecommerce':
            return '/ecommerce/orders';
          default:
            throw new Error('Type de bon invalide');
        }
      },
      // Certains endpoints backend ne renvoient pas le champ `type`.
      // On l'injecte côté client pour éviter que l'UI filtre tout à vide.
      transformResponse: (response: any, _meta, type) => {
        if (type === 'Ecommerce') {
          const orders = response?.orders || [];
          return orders.map((o: any) => ({
            // Keep the full payload so UI can show all columns/details when needed
            ecommerce_raw: o,
            id: o.id,
            type: 'Ecommerce',
            // Link to contacts when available (contacts.id === ecommerce_orders.user_id)
            client_id: o.user_id ?? undefined,
            numero: o.order_number,
            date_creation: o.created_at || o.confirmed_at,
            created_at: o.created_at || o.confirmed_at || new Date().toISOString(),
            updated_at: o.updated_at || o.created_at || o.confirmed_at || new Date().toISOString(),
            client_nom: o.contact_nom_complet || o.contact_name || o.customer_name,
            customer_email: o.customer_email || o.email,
            phone: o.customer_phone,
            adresse_livraison: o.shipping_address?.city
              ? `${o.shipping_address.line1 || ''}${o.shipping_address.line2 ? `, ${o.shipping_address.line2}` : ''}, ${o.shipping_address.city}`
              : (o.shipping_address?.line1 || o.shipping_address_line1 || ''),
            montant_total: Number(o.total_amount || 0),
            livre: o.livre === true || Number(o.livre) === 1,
            // Keep raw e-commerce order status values for consistent UI/actions
            statut: o.status || 'pending',
            ecommerce_status: o.status || 'pending',
            items: (o.items || []).map((i: any) => ({
              id: i.id,
              order_item_id: i.id,
              bon_id: o.id,
              produit_id: i.product_id,
              variant_id: i.variant_id ?? null,
              unit_id: i.unit_id ?? null,
              variant_name: i.variant_name ?? null,
              unite: i.unite ?? i.unit_name ?? i.base_unit ?? '',
              unit_name: i.unit_name ?? i.unite ?? i.base_unit ?? '',
              base_unit: i.base_unit ?? '',
              prix_original: Number(i.prix_original || 0),
              quantite: Number(i.quantity),
              prix_unitaire: Number(i.unit_price),
              montant_ligne: Number(i.subtotal),
              discount_percentage: Number(i.discount_percentage ?? 0),
              discount_amount: Number(i.discount_amount ?? 0),
              remise_percent_applied: Number(i.remise_percent_applied ?? 0),
              remise_amount: Number(i.remise_amount ?? 0),
              designation_custom: i.product_name,
              produit: { 
                id: i.product_id, 
                designation: i.product_name, 
                designation_ar: i.product_name_ar 
              }
            })),
            is_solde: o.payment_method === 'solde' || !!o.solde_amount,
            payment_method: o.payment_method,
            payment_status: o.payment_status,
            delivery_method: o.delivery_method,
            pickup_location_id: o.pickup_location_id,
            pickup_location: o.pickup_location_id ? { id: o.pickup_location_id } : null
          }));
        }
        const list: any[] = Array.isArray(response) ? response : (response?.data ?? []);
        return list.map((bon) => ({ ...bon, type }));
      },
      providesTags: (result, _error, type) => {
        let actual: any = type;
        if (type === 'Avoir') actual = 'AvoirClient';
        else if (type === 'AvoirComptant') actual = 'AvoirComptant';
        else if (type === 'AvoirEcommerce') actual = 'AvoirEcommerce';
        return result
          ? [...result.map(({ id }) => ({ type: actual, id })), { type: actual, id: 'LIST' }]
          : [{ type: actual, id: 'LIST' }];
      }
    }),
    
    getBon: builder.query<Bon, number>({
      query: (id) => `/bons/${id}`,
      providesTags: (_result, _error, id) => [{ type: 'Bon', id }],
    }),
    
    // Créer un bon
  createBon: builder.mutation<any, any>({
      query: (bonData: any) => {
        const { type, commercial_space, ...data } = bonData;
        // Compte commercial : son bon commercial passe par l'espace commercial (vérifications et prix).
        if (commercial_space) return { url: '/commercial-space/bons', method: 'POST', body: data };
        let endpoint = '';
        
        switch (type) {
          case 'Commande':
            endpoint = '/commandes';
            break;
          case 'Sortie':
            endpoint = '/sorties';
            break;
          case 'Comptant':
            endpoint = '/comptant';
            break;
          case 'Charge':
            endpoint = '/charges';
            break;
          case 'AvoirCharge':
            endpoint = '/charges?type=avoir';
            break;
          case 'Devis':
            endpoint = '/devis';
            break;
          case 'Avoir':
            endpoint = '/avoirs_client';
            break;
          case 'AvoirFournisseur':
            endpoint = '/avoirs_fournisseur';
            break;
          case 'AvoirComptant':
            endpoint = '/avoirs_comptant';
            break;
          case 'AvoirEcommerce':
            endpoint = '/avoirs_ecommerce';
            break;
          case 'Vehicule':
            endpoint = '/bons_vehicule';
            break;
          default:
            throw new Error('Type de bon invalide');
        }
        
        return {
          url: endpoint,
          method: 'POST',
          body: data
        };
      },
      invalidatesTags: (_result, _error, bonData: any) => {
        const type = bonData.type as AnyBonType;
        let actualTagType: any = type;
        if (type === 'Avoir') actualTagType = 'AvoirClient';
        else if (type === 'AvoirComptant') actualTagType = 'AvoirComptant';
        else if (type === 'AvoirEcommerce') actualTagType = 'AvoirEcommerce';
        return [
          { type: actualTagType, id: 'LIST' },
          { type: 'Bon', id: 'LIST' },
          ...(!_error && ['Commande', 'Sortie', 'Comptant', 'Avoir', 'AvoirFournisseur', 'AvoirComptant', 'AvoirEcommerce', 'Charge', 'AvoirCharge'].includes(type)
            ? [{ type: 'Product' as const }] : []),
          ...(type === 'Commande' ? [{ type: 'PurchasePriceReview' as const }] : []),
          ...(!_error && ['Sortie', 'Comptant', 'Devis', 'Commande'].includes(type as string)
            ? [{ type: 'Employee' as const, id: 'ME_BON_AUTHORIZATIONS' }]
            : []),
        ];
      }
    }),
    
  updateBon: builder.mutation<Bon, Partial<Bon> & { id: number; type?: AnyBonType; commercial_space?: boolean; use_exception_authorization?: boolean; use_price_authorization?: boolean }>({
      query: ({ id, type, commercial_space, ...bonData }) => {
        if (commercial_space && type === 'Sortie') return { url: `/commercial-space/bons/${id}`, method: 'PUT', body: bonData };
        let endpoint = '';
        switch (type) {
          case 'Commande':
            endpoint = `/commandes/${id}`;
            break;
          case 'Sortie':
            endpoint = `/sorties/${id}`;
            break;
          case 'Comptant':
            endpoint = `/comptant/${id}`;
            break;
          case 'Charge':
            endpoint = `/charges/${id}`;
            break;
          case 'AvoirCharge':
            endpoint = `/charges/${id}?type=avoir`;
            break;
          case 'Devis':
            endpoint = `/devis/${id}`;
            break;
          case 'Avoir':
            endpoint = `/avoirs_client/${id}`;
            break;
          case 'AvoirFournisseur':
            endpoint = `/avoirs_fournisseur/${id}`;
            break;
          case 'AvoirComptant':
            endpoint = `/avoirs_comptant/${id}`;
            break;
          case 'AvoirEcommerce':
            endpoint = `/avoirs_ecommerce/${id}`;
            break;
          case 'Vehicule':
            endpoint = `/bons_vehicule/${id}`;
            break;
          default:
            endpoint = `/bons/${id}`;
        }
        return {
          url: endpoint,
          method: 'PUT',
          body: bonData,
        };
      },
      async onQueryStarted({ id, type, ...bonData }, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          if (!type) return;
          dispatch(
            // getBonsByType is defined in this same injectEndpoints call, so the base api does not type it yet.
            (api.util.updateQueryData as any)('getBonsByType', type, (draft: any[]) => {
              const idx = draft.findIndex((b: any) => Number(b?.id) === Number(id));
              if (idx === -1) return;
              draft[idx] = {
                ...draft[idx],
                ...bonData,
                id,
                type,
                items: Array.isArray((bonData as any).items) ? (bonData as any).items : draft[idx]?.items,
                montant_total: (bonData as any).montant_total ?? draft[idx]?.montant_total,
                reste: (bonData as any).reste ?? draft[idx]?.reste,
                non_paye: (bonData as any).non_paye ?? draft[idx]?.non_paye,
                updated_at: new Date().toISOString(),
              };
            })
          );
        } catch {
          // keep default invalidation/refetch behavior on failure
        }
      },
      invalidatesTags: (_result, _error, { id, type }) => {
        let actualTagType: any = (type as AnyBonType) || 'Bon';
        if (type === 'Avoir') actualTagType = 'AvoirClient';
        else if ((type as any) === 'AvoirComptant') actualTagType = 'AvoirComptant';
        else if ((type as any) === 'AvoirEcommerce') actualTagType = 'AvoirEcommerce';
        const tags: any[] = [
          { type: actualTagType, id },
          { type: actualTagType, id: 'LIST' },
          { type: 'Bon', id },
          { type: 'Bon', id: 'LIST' },
          { type: 'Product' },
          'PurchasePriceReview',
          { type: 'Employee', id: 'ME_BON_AUTHORIZATIONS' },
          'Contact',
        ];
        if (type === 'Comptant') {
          tags.push({ type: 'ComptantPayment', id });
        }
        return tags;
      },
    }),

    getBonsByTypePaged: builder.query<PagedBonsResponse, PagedBonsArgs>({
      query: ({ type, paymentState, ...params }) => {
        const commercialTab = commercialDocumentTab(type);
        let backendType: AnyBonType = normalizeBonType(type);
        let resolvedPaymentState = paymentState ?? commercialTab?.paymentState;

        if (type === 'Commercial') {
          backendType = 'Sortie';
          resolvedPaymentState = 'commercial';
        } else if (type === 'ChargeNonPaye') {
          backendType = 'Charge';
          resolvedPaymentState = resolvedPaymentState ?? 'unpaid';
        } else if (type === 'ComptantNonPaye') {
          backendType = 'Comptant';
          resolvedPaymentState = resolvedPaymentState ?? 'unpaid';
        } else if (type === 'VendreFournisseur') {
          backendType = 'Sortie';
          resolvedPaymentState = resolvedPaymentState ?? 'vendre_fournisseur';
        } else if (type === 'AvoirVendreFournisseur') {
          backendType = 'Avoir';
          resolvedPaymentState = resolvedPaymentState ?? 'vendre_fournisseur';
        }

        return {
          url: `/bons/paged/${backendType}`,
          params: {
            ...params,
            ...(commercialTab ? { bonOrigin: 'commercial' } : {}),
            ...(resolvedPaymentState ? { paymentState: resolvedPaymentState } : {}),
          },
        };
      },
      transformResponse: (response: any, _meta, args) => {
        if (args.type === 'Ecommerce' && Array.isArray(response?.orders)) {
          const data = response.orders.map((o: any) => ({
            ecommerce_raw: o,
            id: o.id,
            type: 'Ecommerce',
            client_id: o.user_id ?? undefined,
            numero: o.order_number,
            date_creation: o.created_at || o.confirmed_at,
            created_at: o.created_at || o.confirmed_at || new Date().toISOString(),
            updated_at: o.updated_at || o.created_at || o.confirmed_at || new Date().toISOString(),
            client_nom: o.contact_nom_complet || o.contact_name || o.customer_name,
            customer_email: o.customer_email || o.email,
            phone: o.customer_phone,
            adresse_livraison: o.shipping_address?.city
              ? `${o.shipping_address.line1 || ''}${o.shipping_address.line2 ? `, ${o.shipping_address.line2}` : ''}, ${o.shipping_address.city}`
              : (o.shipping_address?.line1 || o.shipping_address_line1 || ''),
            montant_total: Number(o.total_amount || 0),
            livre: o.livre === true || Number(o.livre) === 1,
            statut: o.status || 'pending',
            ecommerce_status: o.status || 'pending',
            items: (o.items || []).map((i: any) => ({
              id: i.id,
              order_item_id: i.id,
              bon_id: o.id,
              produit_id: i.product_id,
              product_id: i.product_id,
              variant_id: i.variant_id ?? null,
              unit_id: i.unit_id ?? null,
              variant_name: i.variant_name ?? null,
              unite: i.unite ?? i.unit_name ?? i.base_unit ?? '',
              unit_name: i.unit_name ?? i.unite ?? i.base_unit ?? '',
              base_unit: i.base_unit ?? '',
              prix_original: Number(i.prix_original || 0),
              quantite: Number(i.quantity),
              prix_unitaire: Number(i.unit_price),
              montant_ligne: Number(i.subtotal),
              total: Number(i.subtotal),
              designation_custom: i.product_name,
              produit: { id: i.product_id, designation: i.product_name, designation_ar: i.product_name_ar },
            })),
            is_solde: o.payment_method === 'solde' || !!o.solde_amount,
            payment_method: o.payment_method,
            payment_status: o.payment_status,
            delivery_method: o.delivery_method,
            pickup_location_id: o.pickup_location_id,
            pickup_location: o.pickup_location_id ? { id: o.pickup_location_id } : null,
          }));
          return {
            data,
            pagination: {
              page: Number(response.page || args.page || 1),
              limit: Number(response.limit || args.limit || 30),
              total: Number(response.total || data.length),
              totalPages: Number(response.pages || 0),
            },
          };
        }
        return response;
      },
      providesTags: (result, _error, { type }) => {
        let actual: any = normalizeBonType(type);
        if (type === 'Commercial') actual = 'Sortie';
        else if (type === 'ChargeNonPaye') actual = 'Charge';
        else if (type === 'ComptantNonPaye') actual = 'Comptant';
        else if (type === 'VendreFournisseur') actual = 'Sortie';
        else if (type === 'AvoirVendreFournisseur') actual = 'Avoir';
        if (type === 'Avoir') actual = 'AvoirClient';
        else if (type === 'AvoirComptant') actual = 'AvoirComptant';
        else if (type === 'AvoirEcommerce') actual = 'AvoirEcommerce';
        else if (actual === 'Avoir') actual = 'AvoirClient';
        return result?.data
          ? [...result.data.map(({ id }) => ({ type: actual, id })), { type: actual, id: 'LIST' }]
          : [{ type: actual, id: 'LIST' }];
      },
    }),

    getAllVehiculesBonsStats: builder.query<{
      data: Array<{
        vehicule_id: number;
        bons_vehicule: { count: number; montant: number };
        autres_bons: { count: number; montant: number };
      }>;
    }, void>({
      query: () => '/bons/vehicules-stats',
      providesTags: [{ type: 'Bon', id: 'LIST' }],
    }),

    getVehiculeBonsStats: builder.query<{
      vehicule_id: number;
      bons_vehicule: { count: number; montant: number };
      autres_bons: {
        count: number;
        montant: number;
        par_type: {
          Sortie: { count: number; montant: number };
          Comptant: { count: number; montant: number };
          Commande: { count: number; montant: number };
        };
      };
    }, number>({
      query: (vehiculeId) => `/bons/vehicule-stats/${vehiculeId}`,
      providesTags: [{ type: 'Bon', id: 'LIST' }],
    }),

    getCaisseBonsContext: builder.query<BonsContextResponse, void>({
      query: () => '/bons/context/caisse',
      providesTags: [{ type: 'Bon', id: 'LIST' }],
    }),

    getRemisesBonsContext: builder.query<BonsContextResponse, void>({
      query: () => '/bons/context/remises',
      providesTags: [{ type: 'Bon', id: 'LIST' }],
    }),

    getRemisesForClient: builder.query<BonsContextResponse, number>({
      query: (clientId) => `/bons/remises/client/${clientId}`,
      providesTags: (_result, _error, clientId) => [
        { type: 'Bon', id: `remises-client-${clientId}` },
      ],
    }),

    getReportsBonsContext: builder.query<BonsContextResponse, void>({
      query: () => '/bons/context/reports',
      providesTags: [{ type: 'Bon', id: 'LIST' }],
    }),

    getPaymentPrintBonsContext: builder.query<BonsContextResponse, void>({
      query: () => '/bons/context/payment-print',
      providesTags: [{ type: 'Bon', id: 'LIST' }],
    }),
    
  deleteBon: builder.mutation<{ success: boolean; id: number }, { id: number; type: AnyBonType }>({
      query: ({ id, type }) => {
        let endpoint = '';
        switch (type) {
          case 'Commande':
            endpoint = `/commandes/${id}`;
            break;
          case 'Sortie':
            endpoint = `/sorties/${id}`;
            break;
          case 'Comptant':
            endpoint = `/comptant/${id}`;
            break;
          case 'Charge':
            endpoint = `/charges/${id}`;
            break;
          case 'AvoirCharge':
            endpoint = `/charges/${id}?type=avoir`;
            break;
          case 'Devis':
            endpoint = `/devis/${id}`;
            break;
          case 'Avoir':
            endpoint = `/avoirs_client/${id}`;
            break;
          case 'AvoirFournisseur':
            endpoint = `/avoirs_fournisseur/${id}`;
            break;
          case 'AvoirComptant':
            endpoint = `/avoirs_comptant/${id}`;
            break;
          case 'AvoirEcommerce':
            endpoint = `/avoirs_ecommerce/${id}`;
            break;
          case 'Vehicule':
            endpoint = `/bons_vehicule/${id}`;
            break;
          default:
            endpoint = `/bons/${id}`;
        }
        return {
          url: endpoint,
          method: 'DELETE',
        };
      },
      invalidatesTags: (_result, _error, { id, type }) => {
        let tagType: any = type || 'Bon';
        if (type === 'Avoir') tagType = 'AvoirClient';
        else if ((type as any) === 'AvoirComptant') tagType = 'AvoirComptant';
        else if ((type as any) === 'AvoirEcommerce') tagType = 'AvoirEcommerce';
        return [
          { type: tagType, id },
          { type: tagType, id: 'LIST' },
          { type: 'Bon', id },
          { type: 'Bon', id: 'LIST' },
          { type: 'Product' },
          'PurchasePriceReview',
          'Contact',
        ];
      },
    }),

    updateDocumentSaisie: builder.mutation<{ id: number; is_saisise: boolean }, { id: number; type: string; is_saisise: boolean }>({
      query: ({ id, type, is_saisise }) => ({ url: `/bons/${type}/${id}/saisie`, method: 'PATCH', body: { is_saisise } }),
      invalidatesTags: (_result, error) => error ? [] : ['Bon', 'Commande', 'Sortie', 'Comptant', 'Charge', 'AvoirCharge', 'Devis', 'AvoirClient', 'AvoirFournisseur', 'AvoirComptant', 'Vehicule', 'AvoirEcommerce', 'Ecommerce', 'Contact', 'Payment'],
    }),

    updateComptantImprime: builder.mutation<{ id: number; imprime: boolean }, { id: number; imprime: boolean }>({
      query: ({ id, imprime }) => ({
        url: `/bons/Comptant/${id}/imprime`,
        method: 'PATCH',
        body: { imprime },
      }),
      invalidatesTags: (_result, error, { id }) => error ? [] : [
        { type: 'Comptant', id },
        { type: 'Comptant', id: 'LIST' },
        { type: 'Bon', id: 'LIST' },
      ],
    }),

    updateBonLivre: builder.mutation<
      { id: number; type: AnyBonType; livre: boolean },
      { id: number; type: PagedBonType; livre: boolean }
    >({
      query: ({ id, type, livre }) => ({
        url: `/bons/${normalizeBonType(type)}/${id}/livre`,
        method: 'PATCH',
        body: { livre },
      }),
      invalidatesTags: (_result, _error, { id, type }) => {
        const tagType = getBonTagType(type);
        return [
          { type: tagType, id },
          { type: tagType, id: 'LIST' },
          { type: 'Bon', id },
          { type: 'Bon', id: 'LIST' },
        ];
      },
    }),

    getBonPriceHistory: builder.query<
      BonPriceHistoryResponse,
      { type: AnyBonType; contactId?: number; partyKind?: 'client' | 'supplier'; validatedOnly?: boolean }
    >({
      query: ({ type, contactId, partyKind, validatedOnly }) => ({
        url: '/bons/price-history',
        params: {
          type,
          ...(contactId ? { contactId } : {}),
          ...(partyKind ? { partyKind } : {}),
          ...(validatedOnly ? { validatedOnly: true } : {}),
        },
      }),
      providesTags: (_result, _error, { type }) => [
        { type: getBonTagType(type), id: 'LIST' },
      ],
    }),

    // Pour changer le statut d'un bon (Valider, Annuler, etc.)
  updateBonStatus: builder.mutation<Bon, { id: number; statut: string; type?: AnyBonType; commercial_space?: boolean; force_clamp_percentages?: boolean; use_exception_authorization?: boolean; use_price_authorization?: boolean }>({
      query: ({ id, statut, type, commercial_space, force_clamp_percentages, use_exception_authorization, use_price_authorization }) => {
        if (commercial_space) return { url: `/commercial-space/bons/${type}/${id}/statut`, method: 'PATCH', body: { statut } };
        let endpoint = '';
        switch (type) {
          case 'Commande':
            endpoint = `/commandes/${id}/statut`;
            break;
          case 'Sortie':
            endpoint = `/sorties/${id}/statut`;
            break;
          case 'Comptant':
            endpoint = `/comptant/${id}/statut`;
            break;
          case 'Charge':
            endpoint = `/charges/${id}/statut`;
            break;
          case 'AvoirCharge':
            endpoint = `/charges/${id}/statut?type=avoir`;
            break;
          case 'Devis':
            endpoint = `/devis/${id}/statut`;
            break;
          case 'Avoir':
            endpoint = `/avoirs_client/${id}/statut`;
            break;
          case 'AvoirFournisseur':
            endpoint = `/avoirs_fournisseur/${id}/statut`;
            break;
          case 'AvoirComptant':
            endpoint = `/avoirs_comptant/${id}/statut`;
            break;
          case 'AvoirEcommerce':
            endpoint = `/avoirs_ecommerce/${id}/statut`;
            break;
          case 'Vehicule':
            endpoint = `/bons_vehicule/${id}/statut`;
            break;
          default:
            endpoint = `/bons/${id}/statut`;
        }
        return {
          url: endpoint,
          method: 'PATCH',
          body: {
            statut,
            ...(force_clamp_percentages ? { force_clamp_percentages: true } : {}),
            ...(use_exception_authorization ? { use_exception_authorization: true } : {}),
            ...(use_price_authorization ? { use_price_authorization: true } : {}),
          },
        };
      },
      invalidatesTags: (_result, _error, { id, type }) => {
        let actualTagType: any = (type as AnyBonType) || 'Bon';
        if (type === 'Avoir') actualTagType = 'AvoirClient';
        else if ((type as any) === 'AvoirComptant') actualTagType = 'AvoirComptant';
        else if ((type as any) === 'AvoirEcommerce') actualTagType = 'AvoirEcommerce';
        return [
          { type: actualTagType, id },
          { type: actualTagType, id: 'LIST' },
          { type: 'Bon', id },
          { type: 'Bon', id: 'LIST' },
          { type: 'Product' },
          'PurchasePriceReview',
          'Contact', // Solde cumulé dépend du statut des bons
          ...(!_error && ['Sortie', 'Comptant', 'Devis', 'Commande'].includes(type as string)
            ? [{ type: 'Employee' as const, id: 'ME_BON_AUTHORIZATIONS' }]
            : []),
        ];
      },
    }),

    getEcommerceBonOrder: builder.query<any, number>({
      query: id => `/ecommerce/orders/${id}`,
      providesTags: (_result, _error, id) => [{ type: 'Ecommerce', id }],
    }),
    getEcommercePickupLocations: builder.query<any, void>({
      query: () => '/ecommerce/pickup-locations',
    }),
    getInStoreEcommerceClients: builder.query<{ clients: InStoreEcommerceClient[] }, string>({
      query: q => ({ url: '/ecommerce/orders/in-store/clients', params: { q } }),
      keepUnusedDataFor: 10,
    }),
    createInStoreEcommerceBon: builder.mutation<{ order: { id: number; order_number: string; remise_earned_amount: number } }, any>({
      query: body => ({ url: '/ecommerce/orders/in-store', method: 'POST', body }),
      invalidatesTags: (_result, error) => error ? [] : [{ type: 'Ecommerce', id: 'LIST' }, { type: 'Bon', id: 'LIST' }, 'Product', 'Contact'],
    }),
    editEcommerceBonOrder: builder.mutation<any, { id: number; data: any }>({
      query: ({ id, data }) => ({ url: `/ecommerce/orders/${id}`, method: 'PUT', body: data }),
      invalidatesTags: (_result, error, { id }) => error ? [] : [{ type: 'Ecommerce', id }, { type: 'Ecommerce', id: 'LIST' }, { type: 'Bon', id: 'LIST' }, 'Product', 'Contact'],
    }),
    // E-commerce: update order status (admin)
    updateEcommerceOrderStatus: builder.mutation<
      any,
      { id: number; status?: string; payment_status?: string; admin_notes?: string }
    >({
      query: ({ id, ...body }) => ({
        url: `/ecommerce/orders/${id}/status`,
        method: 'PUT',
        body,
      }),
      invalidatesTags: (_result, _error, { id }) => [
        { type: 'Ecommerce', id },
        { type: 'Ecommerce', id: 'LIST' },
        { type: 'Bon', id: 'LIST' },
        { type: 'Product' },
        'Contact',
      ],
    }),

    // E-commerce: update per-item remises (admin)
    updateEcommerceOrderRemises: builder.mutation<
      any,
      { id: number; items: Array<{ order_item_id: number; remise_percent_applied?: number; remise_amount?: number }> }
    >({
      query: ({ id, ...body }) => ({
        url: `/ecommerce/orders/${id}/remises`,
        method: 'PUT',
        body,
      }),
      invalidatesTags: (_result, _error, { id }) => [
        { type: 'Ecommerce', id },
        { type: 'Ecommerce', id: 'LIST' },
        { type: 'Bon', id: 'LIST' },
      ],
    }),

    // Transformer un devis vers Sortie/Comptant/Commande
    transformDevis: builder.mutation<
      any,
      { id: number } & {
        target_type?: 'Sortie' | 'Comptant' | 'Commande';
        target?: 'sortie' | 'comptant' | 'commande';
        client_id?: number | null;
        fournisseur_id?: number | null;
        vehicule_id?: number | null;
        lieu_chargement?: string | null;
        numero?: string;
        created_by: number;
        use_exception_authorization?: boolean; use_price_authorization?: boolean;
      }
    >({
      query: ({ id, ...body }) => ({
        url: `/devis/${id}/transform`,
        method: 'POST',
        body,
      }),
      // Refresh stock queries too: product searches use the general Product tag.
      invalidatesTags: () => [
        { type: 'Devis', id: 'LIST' },
        { type: 'Sortie', id: 'LIST' },
        { type: 'Comptant', id: 'LIST' },
        { type: 'Commande', id: 'LIST' },
        { type: 'Bon', id: 'LIST' },
        { type: 'Product' },
        'Devis',
        'Sortie',
        'Comptant',
        'Commande',
        'Contact',
        { type: 'Employee', id: 'ME_BON_AUTHORIZATIONS' },
      ],
    }),

    // Marquer un bon comme Avoir (crée un avoir lié et change le statut du bon)
    markBonAsAvoir: builder.mutation<
      any,
      { id: number; type: 'Sortie' | 'Comptant' | 'Commande'; created_by: number }
    >({
      query: ({ id, type, created_by }) => {
        let endpoint = '';
        switch (type) {
          case 'Sortie':
            endpoint = `/sorties/${id}/mark-avoir`;
            break;
          case 'Comptant':
            endpoint = `/comptant/${id}/mark-avoir`;
            break;
          case 'Commande':
            endpoint = `/commandes/${id}/mark-avoir`;
            break;
          default:
            throw new Error('Type non supporté pour mark-avoir');
        }
        return { url: endpoint, method: 'POST', body: { created_by } };
      },
      invalidatesTags: (_result, _error, { id, type }) => {
        const tags: any[] = [
          { type: 'Bon', id },
          { type: 'Bon', id: 'LIST' },
          { type: 'Product' },
          'Contact',
        ];
        // Invalidate source list and avoirs list
        if (type === 'Sortie') tags.push({ type: 'Sortie', id: 'LIST' }, { type: 'Sortie', id }, { type: 'AvoirClient', id: 'LIST' });
        if (type === 'Comptant') tags.push({ type: 'Comptant', id: 'LIST' }, { type: 'Comptant', id }, { type: 'AvoirClient', id: 'LIST' });
        if (type === 'Commande') tags.push({ type: 'Commande', id: 'LIST' }, { type: 'Commande', id }, { type: 'AvoirFournisseur', id: 'LIST' });
        return tags;
      },
    }),

    updateChargeInclusEnCaisse: builder.mutation<Bon, { id: number; inclus_en_caisse: boolean | number }>({
      query: ({ id, inclus_en_caisse }) => ({
        url: `/charges/${id}/inclus-en-caisse`,
        method: 'PATCH',
        body: { inclus_en_caisse: inclus_en_caisse ? 1 : 0 },
      }),
      invalidatesTags: (_result, _error, { id }) => [
        { type: 'Bon', id },
        { type: 'Bon', id: 'LIST' },
        { type: 'Charge', id },
        { type: 'Charge', id: 'LIST' },
      ],
    }),

    updateCommandeInclusEnCaisse: builder.mutation<Bon, { id: number; inclus_en_caisse: boolean | number }>({
      query: ({ id, inclus_en_caisse }) => ({
        url: `/commandes/${id}/inclus-en-caisse`,
        method: 'PATCH',
        body: { inclus_en_caisse: inclus_en_caisse ? 1 : 0 },
      }),
      invalidatesTags: (_result, _error, { id }) => [
        { type: 'Bon', id },
        { type: 'Bon', id: 'LIST' },
        { type: 'Commande', id },
        { type: 'Commande', id: 'LIST' },
      ],
    }),

    updateAvoirInclusEnCaisse: builder.mutation<
      any,
      { id: number; type: 'Avoir' | 'AvoirFournisseur' | 'AvoirComptant' | 'AvoirEcommerce' | 'AvoirCharge'; inclus_en_caisse: boolean | number }
    >({
      query: ({ id, type, inclus_en_caisse }) => {
        let url = '';
        switch (type) {
          case 'Avoir':
            url = `/avoirs_client/${id}/inclus-en-caisse`;
            break;
          case 'AvoirFournisseur':
            url = `/avoirs_fournisseur/${id}/inclus-en-caisse`;
            break;
          case 'AvoirComptant':
            url = `/avoirs_comptant/${id}/inclus-en-caisse`;
            break;
          case 'AvoirEcommerce':
            url = `/avoirs_ecommerce/${id}/inclus-en-caisse`;
            break;
          case 'AvoirCharge':
            url = `/charges/${id}/inclus-en-caisse?type=avoir`;
            break;
          default:
            throw new Error('Type non supporté pour inclus-en-caisse');
        }
        return {
          url,
          method: 'PATCH',
          body: { inclus_en_caisse: inclus_en_caisse ? 1 : 0 },
        };
      },
      invalidatesTags: (_result, _error, { id, type }) => {
        const tag: any = type === 'Avoir' ? 'AvoirClient' : type;
        return [
          { type: tag, id },
          { type: tag, id: 'LIST' },
          { type: 'Bon', id: 'LIST' },
          'FondCaisse',
        ];
      },
    }),
  }),
});

export const {
  useGetVehicleConsumptionQuery,
  useLazyGetBonForEditingQuery,
  useGetBonModificationQuery,
  useGetBonsQuery,
  useGetBonsByTypeQuery,
  useGetBonsByTypePagedQuery,
  useGetBonPriceHistoryQuery,
  useGetVehiculeBonsStatsQuery,
  useGetAllVehiculesBonsStatsQuery,
  useGetCaisseBonsContextQuery,
  useGetRemisesBonsContextQuery,
  useGetRemisesForClientQuery,
  useGetReportsBonsContextQuery,
  useGetPaymentPrintBonsContextQuery,
  useGetBonQuery,
  useCreateBonMutation,
  useUpdateBonMutation,
  useDeleteBonMutation,
  useUpdateBonLivreMutation,
  useUpdateComptantImprimeMutation,
  useUpdateDocumentSaisieMutation,
  useUpdateBonStatusMutation,
  useTransformDevisMutation,
  useMarkBonAsAvoirMutation,
  useUpdateChargeInclusEnCaisseMutation,
  useUpdateCommandeInclusEnCaisseMutation,
  useUpdateAvoirInclusEnCaisseMutation,
} = bonsApi;

// Explicit re-export (avoids occasional TS server cache issues)
export const useUpdateEcommerceOrderStatusMutation = bonsApi.useUpdateEcommerceOrderStatusMutation;
export const useUpdateEcommerceOrderRemisesMutation = bonsApi.useUpdateEcommerceOrderRemisesMutation;

export const { useGetEcommerceBonOrderQuery, useGetEcommercePickupLocationsQuery, useEditEcommerceBonOrderMutation, useGetInStoreEcommerceClientsQuery, useCreateInStoreEcommerceBonMutation } = bonsApi;
