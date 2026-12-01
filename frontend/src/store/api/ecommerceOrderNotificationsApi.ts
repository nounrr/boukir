import { apiSlice } from './apiSlice';

export interface EcommerceOrderNotification {
  order_id: number;
  order_number: string;
  customer_name: string | null;
  total_amount: number;
  status: string;
  created_at: string;
  read_at: string | null;
}

const orderNotificationsApi = apiSlice.injectEndpoints({
  endpoints: builder => ({
    getEcommerceOrderNotifications: builder.query<{ unread_count: number; orders: EcommerceOrderNotification[] }, number>({
      query: () => '/ecommerce/order-notifications',
      providesTags: ['Notifications'],
    }),
    readEcommerceOrderNotification: builder.mutation<void, number>({
      query: order_id => ({ url: '/ecommerce/order-notifications/read', method: 'POST', body: { order_id } }),
      invalidatesTags: ['Notifications'],
    }),
    readAllEcommerceOrderNotifications: builder.mutation<void, void>({
      query: () => ({ url: '/ecommerce/order-notifications/read-all', method: 'POST' }),
      invalidatesTags: ['Notifications'],
    }),
  }),
});

export const { useGetEcommerceOrderNotificationsQuery, useReadEcommerceOrderNotificationMutation, useReadAllEcommerceOrderNotificationsMutation } = orderNotificationsApi;
