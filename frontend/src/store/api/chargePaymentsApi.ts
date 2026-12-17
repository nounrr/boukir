import { api } from './apiSlice';

export const chargePaymentsApi = api.injectEndpoints({
  endpoints: builder => ({
    getChargePayments: builder.query<any[], number>({
      query: id => `/charges/${id}/paiements`,
      providesTags: ['Charge'],
    }),
    createChargePayment: builder.mutation<any, { id: number; montant: number; date_paiement: string; mode_paiement: string; note: string }>({
      query: ({ id, ...body }) => ({ url: `/charges/${id}/paiements`, method: 'POST', body }),
      invalidatesTags: ['Charge', 'FondCaisse', 'Contact'],
    }),
    deleteChargePayment: builder.mutation<any, { id: number; paymentId: number }>({
      query: ({ id, paymentId }) => ({ url: `/charges/${id}/paiements/${paymentId}`, method: 'DELETE' }),
      invalidatesTags: ['Charge', 'FondCaisse', 'Contact'],
    }),
  }),
});

export const { useGetChargePaymentsQuery, useCreateChargePaymentMutation, useDeleteChargePaymentMutation } = chargePaymentsApi;
