type PlafondAuthorizations = {
  unlimited?: boolean;
  bon_plafond_autorisations?: number | null;
  plafond_par_client?: Record<string, number>;
};

// These are the connected employee's quotas returned by /employees/me/bon-authorizations.
// Checking availability must never consume a quota; the save transaction does that.
export function hasPlafondAuthorization(authorizations: PlafondAuthorizations | undefined, clientId: unknown): boolean {
  const id = Number(clientId);
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  if (authorizations?.unlimited === true) return true;
  const positive = (value: unknown) => Number.isFinite(Number(value)) && Number(value) > 0;
  return positive(authorizations?.plafond_par_client?.[String(id)])
    || positive(authorizations?.bon_plafond_autorisations);
}
// The cumulative balance already contains counted Sortie bons. Cash bons are
// excluded from that ledger, so their full amount remains a credit precheck.
export function projectBonCreditBalance(balance: number, amount: number, clientId: unknown, bonType: string, existingBon?: {
  id?: unknown; client_id?: unknown; statut?: unknown; montant_total?: unknown; montant_ignorer?: unknown;
} | null) {
  const excluded = ['annulé', 'annule', 'supprimé', 'supprime', 'brouillon', 'refusé', 'refuse', 'expiré', 'expire'];
  const replaceExisting = Boolean(existingBon?.id && bonType === 'Sortie' &&
    Number(existingBon.client_id) === Number(clientId) &&
    !excluded.includes(String(existingBon.statut || '').trim().toLowerCase()));
  const previous = replaceExisting ? Number(existingBon?.montant_total || 0) + Number(existingBon?.montant_ignorer || 0) : 0;
  return Math.round((balance - previous + amount) * 100) / 100;
}
