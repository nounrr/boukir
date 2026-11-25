export function normalizeComptantModePaiement(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) {
    throw Object.assign(new Error('Veuillez choisir un mode de paiement'), { statusCode: 400 });
  }
  if (['Espèces', 'Virement', 'TPE'].includes(value)) return value;
  throw Object.assign(new Error('Mode de paiement invalide'), { statusCode: 400 });
}
