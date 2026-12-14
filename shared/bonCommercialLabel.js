const labels = Object.freeze({
  Sortie: 'Bon commercial',
  Commercial: 'Bon commercial',
  Comptant: 'Bon comptant commercial',
  Charge: 'Bon de charge commercial',
  Avoir: 'Avoir commercial',
  AvoirComptant: 'Avoir comptant commercial',
  AvoirCharge: 'Avoir de charge commercial',
});

/** Presentation only: storage types, numbers and permissions keep their identity. */
export function getCommercialBonLabel(bon) {
  const commercialSale = ['Sortie', 'Commercial'].includes(bon?.type)
    && (bon?.is_commercial === true || Number(bon?.is_commercial) === 1 || /^BCL/i.test(String(bon?.numero || '')));
  const createdByCommercial = bon?.created_by_role === 'Commercial';
  return commercialSale || createdByCommercial ? labels[bon?.type] || '' : '';
}

export function getBonTypeLabel(bon, fallback = bon?.type || 'Bon') {
  return getCommercialBonLabel(bon) || fallback;
}
