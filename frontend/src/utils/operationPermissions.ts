import type { User } from '../types';

// Jamais accordé à un compte Commercial : écritures sur le catalogue et le stock,
// modification et suppression des bons et des paiements.
const COMMERCIAL_READ_ONLY = new Set([
  'produit_creer', 'produit_modifier', 'produit_archiver', 'stock_corriger', 'categories_gerer', 'marques_gerer',
  'photos_gerer', 'noms_corriger', 'images_ameliorer', 'depot_transferer', 'depot_annuler', 'import_produits',
  'bon_modifier', 'bon_supprimer', 'charge_modifier', 'charge_supprimer', 'charge_paiement_supprimer',
  'paiement_modifier', 'paiement_supprimer',
]);

export function canPerformOperation(user: User | null | undefined, permission: string): boolean {
  if (!user?.role) return false;
  if (user.role === 'Commercial' && COMMERCIAL_READ_ONLY.has(permission)) return false;
  if (user.role === 'PDG') return true;
  return user.operation_permissions?.[permission] !== false;
}
