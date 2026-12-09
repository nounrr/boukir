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

  if (type === 'Commande') {
    if (statut === 'Validé') {
      return {
        tone: 'warning',
        title: `Valider le bon de commande ${numero} ?`,
        text: 'Les articles de ce bon entrent dans le stock maintenant. Un bon en attente ne compte pas dans le stock.',
        details: itemLines(bon),
        confirmText: 'Valider et ajouter au stock',
      };
    }
    if (from === 'Validé') {
      return {
        tone: 'danger',
        title: statut === 'Annulé' ? `Annuler le bon de commande ${numero} ?` : `Remettre ${numero} en attente ?`,
        text: 'Les articles de ce bon sortent du stock jusqu’à une nouvelle validation. Si une partie a déjà été vendue, le stock de ces articles peut devenir négatif.',
        details: itemLines(bon),
        confirmText: statut === 'Annulé' ? 'Annuler et retirer du stock' : 'Mettre en attente et retirer du stock',
      };
    }
    if (statut === 'Annulé') {
      return {
        tone: 'danger',
        title: `Annuler le bon de commande ${numero} ?`,
        text: 'Ce bon n’est pas validé : il n’est pas dans le stock, le stock ne change pas.',
        details: [],
        confirmText: 'Annuler le bon',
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
