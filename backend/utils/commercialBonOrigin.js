const SUPPORTED = new Set(['Comptant', 'Charge', 'Avoir', 'AvoirComptant', 'AvoirCharge']);
export function commercialBonOriginFilter(type, value) {
  if (value == null || value === '') return '';
  if (!['commercial', 'standard'].includes(value) || !SUPPORTED.has(type)) throw Object.assign(new Error('Origine du bon invalide.'), { status: 400 });
  const commercial = "EXISTS (SELECT 1 FROM employees origin_creator WHERE origin_creator.id=b.created_by AND origin_creator.role='Commercial')";
  return value === 'commercial' ? commercial : `NOT ${commercial}`;
}
