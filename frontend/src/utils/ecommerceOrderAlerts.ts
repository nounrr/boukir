type OrderAlert = { order_id: number; read_at: string | null };

// The first load establishes a baseline without sounding for old notifications.
// A socket hint received during that load still announces the corresponding order.
export function freshEcommerceOrderAlerts<T extends OrderAlert>(orders: T[], seen: Set<number> | null, signaled: Set<number>): T[] {
  return orders.filter(order => !order.read_at && !seen?.has(order.order_id)
    && (seen !== null || signaled.has(order.order_id)));
}

export function ecommerceOrderNotificationUrl(orderNumber: string) {
  return `/bons?${new URLSearchParams({ tab: 'Ecommerce', q: orderNumber })}`;
}
