import { api } from './apiSlice';
import type { Payment, CreatePaymentData } from '../../types';
import type { AppDispatch } from '../index';

type PaymentsPagedArgs = {
  page: number;
  limit: number;
  search?: string;
  cheque_reference?: string;
  date?: string;
  mode?: string;
  status?: string;
  sortBy?: 'numero' | 'date' | 'contact' | 'montant' | 'montant_ignorer' | 'echeance' | 'id';
  sortDir?: 'asc' | 'desc';
};

type PaymentsPagedResponse = {
  data: Payment[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  totals: {
    totalEncaissements: number;
    totalEspeces: number;
    totalCheques: number;
    totalVirements: number;
    totalTpe: number;
    totalTraites: number;
    totalRemises: number;
  };
};

export type PaymentPrintBalance = {
  paymentId: number;
  contactId: number | null;
  contactType: 'Client' | 'Fournisseur' | string | null;
  soldeAvant: number;
  montantPaiement: number;
  soldeApres: number;
};

export type MultiClientChequeData = {
  montant_total: number;
  allocations: Array<{ contact_id: number; montant: number }>;
  code_reglement: string;
  date_paiement: string;
  date_echeance?: string | null;
  banque?: string;
  personnel?: string;
  designation?: string;
};

export const paymentsApi = api.injectEndpoints({
  endpoints: (builder) => ({
    getPayments: builder.query<Payment[], void>({
      query: () => ({ url: '/payments' }),
      providesTags: ['Payment'],
    }),

    getPaymentsPaged: builder.query<PaymentsPagedResponse, PaymentsPagedArgs>({
      query: (params) => ({ url: '/payments/paged', params, timeout: 15000 }),
      providesTags: ['Payment'],
    }),

    getPayment: builder.query<Payment, number>({
      query: (id) => ({ url: `/payments/${id}` }),
      providesTags: (_result, _error, id) => [{ type: 'Payment', id }],
    }),

    getPaymentPrintBalance: builder.query<PaymentPrintBalance, number>({
      query: (id) => ({ url: `/payments/${id}/print-balance`, timeout: 15000 }),
      providesTags: (_result, _error, id) => [{ type: 'Payment', id }, 'Contact'],
    }),

    createPayment: builder.mutation<Payment, CreatePaymentData & { created_by: number }>({
      query: (body) => ({ url: '/payments', method: 'POST', body }),
      invalidatesTags: (_result, _error, body) => [
        'Payment',
        'Contact',
        { type: 'Remise' as const, id: 'LIST' },
        ...(body?.contact_id ? [{ type: 'Contact' as const, id: body.contact_id }] : []),
      ],
    }),

    createMultiClientCheque: builder.mutation<{ payment_group_id: string; payments: Payment[] }, MultiClientChequeData>({
      query: (body) => ({ url: '/payments/multi-client-cheque', method: 'POST', body }),
      invalidatesTags: ['Payment', 'Contact'],
    }),

    correctClientPaymentAmount: builder.mutation<
      { montant_total: number },
      { id: number; clientId: number; amount: number; expectedAmount: number; expectedStatus: 'En attente' | 'Validé' }
    >({
      query: ({ id, ...body }) => ({ url: '/payments/' + id + '/client-history-amount', method: 'PATCH', body }),
      invalidatesTags: result => result ? ['Payment', 'Contact', 'Dashboard', 'FondCaisse', 'Remise'] : [],
    }),

    updatePayment: builder.mutation<Payment, Partial<Payment> & { id: number; updated_by: number }>({
      query: ({ id, ...patch }) => ({ url: `/payments/${id}`, method: 'PUT', body: patch }),
      // invalidate specific payment AND the global Payment list so queries refetch
      invalidatesTags: (_res, _err, { id, contact_id }) => [
        'Payment',
        { type: 'Payment', id },
        'Contact',
        { type: 'Remise' as const, id: 'LIST' },
        ...(contact_id ? [{ type: 'Contact' as const, id: contact_id }] : []),
      ],
    }),

    changePaymentStatus: builder.mutation<{ success: boolean; message?: string; data?: Payment }, { id: number; statut: string }>({
      query: ({ id, statut }) => ({ url: `/payments/${id}/statut`, method: 'PATCH', body: { statut } }),
  // invalidate both the specific payment and the global Payment list so queries refetch
  invalidatesTags: (_res, _err, { id }) => [ 'Payment', { type: 'Payment' as const, id }, 'Contact', { type: 'Remise' as const, id: 'LIST' } ],
    }),

    deletePayment: builder.mutation<{ success: boolean; id: number }, { id: number; contact_id?: number }>({
      query: ({ id }) => ({ url: `/payments/${id}`, method: 'DELETE' }),
      invalidatesTags: (_result, _error, { id, contact_id }) => [
        { type: 'Payment', id },
        'Contact',
        { type: 'Remise' as const, id: 'LIST' },
        ...(contact_id ? [{ type: 'Contact' as const, id: contact_id }] : []),
      ],
    }),

    getPaymentsByBon: builder.query<Payment[], number>({
      query: (bonId) => ({ url: `/payments?bon_id=${bonId}` }),
      providesTags: ['Payment'],
    }),

    getPersonnelNames: builder.query<string[], void>({
      query: () => ({ url: '/payments/personnel' }),
      providesTags: ['Payment'],
    }),

    reorderPayments: builder.mutation<
      { success: boolean; message?: string },
      { 
        contactId: number; 
        paymentOrders: Array<{ 
          id: number; 
          newDate: string;
        }> 
      }
    >({
      query: (body) => ({ 
        url: '/payments/reorder', 
        method: 'PATCH', 
        body 
      }),
      invalidatesTags: (_result, _error, { contactId }) => [
        'Payment',
        'Contact',
        { type: 'Contact' as const, id: contactId },
      ],
    }),
  }),
});

// A refetch can reuse an older in-flight GET. Wait for it before requesting
// the post-mutation list, independently of delayed invalidation in the shared API.
export async function refreshPaymentsPage(dispatch: AppDispatch, args: PaymentsPagedArgs) {
  await dispatch(paymentsApi.util.getRunningQueryThunk('getPaymentsPaged', args));
  return dispatch(paymentsApi.endpoints.getPaymentsPaged.initiate(args, {
    subscribe: false,
    forceRefetch: true,
  })).unwrap();
}

export const {
  useGetPaymentsQuery,
  useGetPaymentsPagedQuery,
  useGetPaymentQuery,
  useGetPaymentPrintBalanceQuery,
  useCreatePaymentMutation,
  useCreateMultiClientChequeMutation,
  useCorrectClientPaymentAmountMutation,
  useUpdatePaymentMutation,
  useChangePaymentStatusMutation,
  useDeletePaymentMutation,
  useGetPaymentsByBonQuery,
  useGetPersonnelNamesQuery,
  useReorderPaymentsMutation,
} = paymentsApi;
