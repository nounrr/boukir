import type { ConfirmTone } from './notifications';

export interface StatusConfirmation {
  title: string;
  text: string;
  details: string[];
  tone: ConfirmTone;
  confirmText: string;
}

const itemLines = (bon: any): string[] => {
  const items = Array.isArray(bon?.items) ? bon.items : [];
  const lines = items.slice(0, 6).map((item: any) => {
    const name = item?.designation || item?.designation_custom || item?.product?.designation || item?.nom || `Produit ${item?.product_id ?? ''}`;
    const qty = Number(item?.quantite ?? item?.qty ?? 0);
    return `${name} · ${qty.toLocaleString('fr-FR', { maximumFractionDigits: 4 })}`;
  });
  if (items.length > 6) lines.push(`… et ${items.length - 6} autre(s) ligne(s)`);
  return lines;
};

// What a status change does, said before it happens. Returns null when the
// change needs no confirmation (e.g. validating a sale, which already moved the stock).
export function statusChangeConfirmation(bon: any, type: string, statut: string, numero: string): StatusConfirmation | null {
  const from = String(bon?.statut || '');
  if (from === statut) return null;

  // Server rule: a bon de commande counts in stock from its creation
  // (pending included); only cancelling takes it out, reactivating puts it back.
  // Validation confirms its prices and average costs, not the quantities.
  if (type === 'Commande') {
    if (statut === 'Annulé') {
      return {
        tone: 'danger',
        title: `Annuler le bon de commande ${numero} ?`,
        text: 'Les articles de ce bon sortent du stock. Si une partie a déjà été vendue, le stock de ces articles peut devenir négatif.',
        details: itemLines(bon),
        confirmText: 'Annuler et retirer du stock',
      };
    }
    if (from === 'Annulé') {
      return {
        tone: 'warning',
        title: `Réactiver le bon de commande ${numero} ?`,
        text: 'Les articles de ce bon reviennent dans le stock.',
        details: itemLines(bon),
        confirmText: statut === 'Validé' ? 'Valider et remettre en stock' : 'Remettre en attente et en stock',
      };
    }
    if (statut === 'Validé') {
      return {
        tone: 'info',
        title: `Valider le bon de commande ${numero} ?`,
        text: 'Les quantités sont déjà dans le stock depuis la création du bon. La validation applique ses prix d’achat et le coût moyen.',
        details: itemLines(bon),
        confirmText: 'Valider',
      };
    }
    return null;
  }

  if (statut === 'Annulé') {
    return {
      tone: 'danger',
      title: `Annuler le bon ${numero} ?`,
      text: 'Ce bon ne comptera plus dans le stock ni dans les montants. Vous pourrez le remettre en attente plus tard.',
      details: itemLines(bon),
      confirmText: 'Annuler le bon',
    };
  }
  if (from === 'Annulé') {
    return {
      tone: 'warning',
      title: `Réactiver le bon ${numero} ?`,
      text: 'Son effet sur le stock et sur les montants est appliqué à nouveau.',
      details: itemLines(bon),
      confirmText: statut === 'Validé' ? 'Valider' : 'Remettre en attente',
    };
  }
  return null;
}
