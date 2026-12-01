export const ecommerceStatusLabels: Record<string, string> = { pending: 'En attente', confirmed: 'Confirmée', processing: 'En préparation', shipped: 'En livraison', delivered: 'Livrée', cancelled: 'Annulée', refunded: 'Remboursée' };
export const ecommercePaymentLabels: Record<string, string> = { pending: 'En attente', paid: 'Payé', failed: 'Échoué', refunded: 'Remboursé' };
export const ecommerceNextStatuses: Record<string, string[]> = {
  pending: ['confirmed', 'cancelled'], confirmed: ['processing', 'cancelled'],
  processing: ['shipped', 'cancelled'], shipped: ['delivered', 'cancelled'],
  delivered: ['refunded'], cancelled: ['refunded'], refunded: [],
};
export const ecommerceStatusLabel = (value: unknown) => ecommerceStatusLabels[String(value)] || String(value || '—');
export const ecommercePaymentLabel = (value: unknown) => ecommercePaymentLabels[String(value)] || String(value || '—');
