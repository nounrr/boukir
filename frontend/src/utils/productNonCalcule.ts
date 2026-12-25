const isTruthyFlag = (value: unknown): boolean => (
  value === true || value === 1 || value === '1' || value === 'true'
);

const isCommandeType = (bonType: unknown): boolean => (
  String(bonType ?? '').trim().toLowerCase() === 'commande'
);

// Ligne détaillée : saisie à la main, sans produit du catalogue. Elle compte dans
// le montant du bon, le solde et le chiffre d'affaires, jamais dans le mouvement.
export const isDetailLine = (item: any, bonType?: unknown): boolean => (
  item?.line_mode === 'detail'
  || (item?.product_id === null && !item?.produit_id && !/ecommerce/i.test(String(bonType ?? '')))
);

export const isProductNonCalcule = (
  item: any,
  products: any[] = [],
  bonType?: unknown,
): boolean => {
  const effectiveBonType = bonType ?? item?.bon_type ?? item?.bonType;
  if (isDetailLine(item, effectiveBonType)) return true;
  const productId = item?.product_id ?? item?.produit_id ?? item?.product?.id ?? item?.produit?.id;
  const product = productId === null || productId === undefined || productId === ''
    ? undefined
    : products.find((candidate) => String(candidate?.id) === String(productId));

  if ([
    item?.est_service,
    item?.is_service,
    item?.service,
    item?.product_est_service,
    item?.produit_est_service,
    item?.snapshot_est_service,
    item?.product_snapshot_est_service,
    item?.product?.est_service,
    item?.product?.is_service,
    item?.produit?.est_service,
    item?.produit?.is_service,
    item?.snapshot?.est_service,
    item?.product_snapshot?.est_service,
    product?.est_service,
    product?.is_service,
  ].some(isTruthyFlag)) {
    return true;
  }

  // Les produits marques "non calcule" restent calcules normalement
  // uniquement dans les bons de commande.
  if (isCommandeType(effectiveBonType)) return false;

  if ([
    item?.rappel_non_calcule,
    item?.product_non_calcule,
    item?.non_calcule,
    item?.product?.rappel_non_calcule,
    item?.produit?.rappel_non_calcule,
  ].some(isTruthyFlag)) {
    return true;
  }

  return isTruthyFlag(product?.rappel_non_calcule);
};

export const getCalculatedBonAmount = (
  rawItems: unknown,
  products: any[] = [],
  fallback = 0,
  bonType?: unknown,
): number => {
  let items: any[] = [];
  if (Array.isArray(rawItems)) {
    items = rawItems;
  } else if (typeof rawItems === 'string') {
    try {
      const parsed = JSON.parse(rawItems);
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      return fallback;
    }
  }

  if (items.length === 0) return fallback;

  return items.reduce((sum, item) => {
    if (!isDetailLine(item, bonType) && isProductNonCalcule(item, products, bonType)) return sum;
    const quantity = Number(item?.quantite ?? item?.quantity ?? item?.qty ?? 0) || 0;
    const lineTotal = Number(item?.total ?? item?.subtotal);
    if (Number.isFinite(lineTotal)) return sum + lineTotal;
    const unitPrice = Number(item?.prix_unitaire ?? item?.unit_price ?? 0) || 0;
    return sum + unitPrice * quantity;
  }, 0);
};
