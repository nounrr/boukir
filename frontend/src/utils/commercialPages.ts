// Pages d'un compte Commercial : ses bons et sa caisse, le stock en lecture seule.
// Le serveur applique la même limite (backend/middleware/commercialAccess.js).
const COMMERCIAL_PAGES = [
  '/profits-commerciaux', '/espace-commercial', '/mes-clients', '/bons', '/caisse', '/stock', '/categories', '/brands',
  '/product-photos', '/employee/self', '/change-password', '/gestion-factures',
];
// Création d'un bon commercial, d'un avoir commercial ou d'une charge commerciale.
const COMMERCIAL_CREATE = /^\/bons\/create\/(Commercial|Comptant|Avoir|Charge)$/;

export const isCommercialPage = (path: string) => {
  const page = path.split('?')[0];
  return COMMERCIAL_PAGES.includes(page) || COMMERCIAL_CREATE.test(page) || /^\/bons\/edit\/Commercial\/\d+$/.test(page);
};
