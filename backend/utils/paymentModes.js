export function normalizeComptantModePaiement(value, { required = true } = {}) {
  if (value == null || (typeof value === 'string' && !value.trim())) {
    // Unpaid bon headers retain the legacy database default; actual payments always require a mode.
    if (!required) return 'Espèces';
    throw Object.assign(new Error('Veuillez choisir un mode de paiement'), { statusCode: 400 });
  }
  if (['Espèces', 'Virement', 'TPE'].includes(value)) return value;
  throw Object.assign(new Error('Mode de paiement invalide'), { statusCode: 400 });
}
