export const ORDER_STATUS_LABELS = Object.freeze({ pending: 'En attente', confirmed: 'Confirmée', processing: 'En préparation', shipped: 'En livraison', delivered: 'Livrée', cancelled: 'Annulée', refunded: 'Remboursée' });
export const ORDER_STATUS_TRANSITIONS = Object.freeze({
  pending: ['confirmed', 'cancelled'], confirmed: ['processing', 'cancelled'],
  processing: ['shipped', 'cancelled'], shipped: ['delivered', 'cancelled'],
  delivered: ['refunded'], cancelled: ['refunded'], refunded: [],
});

export function validateOrderTransition(current, requested) {
  if (requested === undefined || requested === current) return;
  if (typeof requested !== 'string' || !Object.hasOwn(ORDER_STATUS_LABELS, requested)) {
    throw Object.assign(new Error('Statut de commande invalide.'), { status: 400 });
  }
  if (!ORDER_STATUS_TRANSITIONS[current]?.includes(requested)) {
    const next = ORDER_STATUS_TRANSITIONS[current]?.[0];
    throw Object.assign(new Error(`Passage de « ${ORDER_STATUS_LABELS[current] || current} » à « ${ORDER_STATUS_LABELS[requested]} » interdit.${next ? ` Étape suivante : ${ORDER_STATUS_LABELS[next]}.` : ''}`), { status: 409 });
  }
}
