import { showConfirmation } from './notifications';

type Challenge = {
  code?: string;
  confirmation_required?: boolean;
  client_name?: string;
  requirements?: string[];
  message?: string;
  remaining?: number;
};

// A bon may need both a client exception and a price exception: each one is confirmed separately,
// so no authorization is ever used without the employee being told.
export async function confirmBonExceptionAuthorization<T>(save: (confirmed: boolean, priceConfirmed: boolean) => Promise<T>) {
  let confirmed = false;
  let priceConfirmed = false;
  for (;;) {
    try {
      return { saved: true as const, result: await save(confirmed, priceConfirmed) };
    } catch (error) {
      const challenge = (error as { data?: Challenge })?.data;
      const isPrice = challenge?.requirements?.includes('PRIX_COUT') === true;
      if (challenge?.code !== 'BON_EXCEPTION_AUTHORIZATION_REQUIRED' || !challenge.confirmation_required
        || (isPrice ? priceConfirmed : confirmed)) {
        throw error;
      }
      const reasons = challenge.requirements?.map(type => type === 'PLAFOND' ? 'dépassement de plafond' : 'client bloqué');
      const confirmation = await showConfirmation(
        isPrice
          ? `${challenge.message || 'Prix inférieur au coût de revient.'} Il vous reste ${challenge.remaining ?? 0} autorisation(s) ; enregistrer ce bon en utilisera une.`
          : `${challenge.client_name || 'Ce client'}. Enregistrer ce bon utilisera une autorisation par motif (${reasons?.join(', ')}).`,
        'Utiliser une autorisation',
        'Confirmer',
        'Annuler'
      );
      if (!confirmation.isConfirmed) return { saved: false as const };
      if (isPrice) priceConfirmed = true;
      else confirmed = true;
    }
  }
}
