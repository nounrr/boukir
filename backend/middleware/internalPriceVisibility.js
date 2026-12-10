import { canViewInternalPrices } from '../utils/internalPricePermissions.js';

const SENSITIVE_KEYS = new Set([
  'pa', 'cr', 'cout',
  'prixachat', 'coutrevient', 'coutrevientpourcentage',
  'prixgros', 'prixgrospourcentage', 'prixventepourcentage',
  'totalachat', 'totalachatrecalcule', 'valeurcost', 'totalcost',
  'marge', 'margebrute', 'margenette', 'profit', 'benefice',
  'purchaseprice', 'costprice',
]);

const normalizedKey = (key) => String(key).replace(/[_\s-]/g, '').toLowerCase();
const isSensitiveKey = (key) => {
  const name = normalizedKey(key);
  return SENSITIVE_KEYS.has(name) || [
    'prixachat', 'coutrevient', 'prixgros', 'totalachat',
    'valeurcost', 'totalcost', 'marge', 'profit', 'benefice',
    'purchaseprice', 'costprice',
  ].some((fragment) => name.includes(fragment));
};

export function stripInternalPrices(value) {
  if (Array.isArray(value)) return value.map(stripInternalPrices);
  if (value == null || typeof value !== 'object' || value instanceof Date || Buffer.isBuffer(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !isSensitiveKey(key))
      .map(([key, nested]) => [key, stripInternalPrices(nested)])
  );
}

// These catalogue tiers remain PDG-only even when internal-price access is granted.
export const isPdgOnlyPriceKey = key => {
  const name = normalizedKey(key);
  return name.includes('prixcommercial') || name.includes('commercialprice') || name.includes('prixgros') || name.includes('wholesaleprice') || name.includes('wholesalepercentage');
};
// keep : clés gardées malgré tout (le compte commercial voit son prix commercial).
export function stripPdgOnlyPrices(value, keep = new Set()) {
  if (Array.isArray(value)) return value.map(item => stripPdgOnlyPrices(item, keep));
  if (value == null || typeof value !== 'object' || value instanceof Date || Buffer.isBuffer(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => keep.has(key) || !isPdgOnlyPriceKey(key)).map(([key, nested]) => [key, stripPdgOnlyPrices(nested, keep)]));
}
const COMMERCIAL_VISIBLE_PRICES = new Set(['prix_commercial']);

export function hideInternalPricesInApiResponses(req, res, next) {
  if (!req.path.startsWith('/api/')) return next();
  const sendJson = res.json.bind(res);
  res.json = payload => {
    const isPdg = req.user?.role === 'PDG' && req.user?.type_compte == null;
    let visible = isPdg ? payload : stripPdgOnlyPrices(payload, req.user?.is_commercial_account ? COMMERCIAL_VISIBLE_PRICES : undefined);
    if (req.user?.role && !canViewInternalPrices(req.user)) visible = stripInternalPrices(visible);
    return sendJson(visible);
  };
  return next();
}
