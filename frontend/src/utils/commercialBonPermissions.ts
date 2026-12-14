import type { User } from '../types';

// This exception is deliberately limited to the owner's commercial sale;
// general modification and validation permissions remain unchanged.
export const canEditOwnCommercialBon = (user: User | null, bon: any): boolean =>
  user?.role === 'Commercial' &&
  Number(bon?.is_commercial) === 1 && Number(bon?.commercial_id) === Number(user.id) &&
  ['Brouillon', 'En attente'].includes(bon?.statut);
