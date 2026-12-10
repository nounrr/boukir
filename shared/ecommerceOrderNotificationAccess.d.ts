export function canReceiveEcommerceOrderNotifications(
  user: { role?: string | null; type_compte?: unknown; ecommerce_bons_access?: unknown } | null | undefined,
  ecommerceBonsAccess?: unknown,
): boolean;
