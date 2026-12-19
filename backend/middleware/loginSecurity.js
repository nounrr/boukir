import jwt from 'jsonwebtoken';

export function validLoginInput(identifier, password) {
  return typeof identifier === 'string' && identifier.trim().length > 0 &&
    identifier.length <= 320 && !/[\x00-\x1f\x7f]/.test(identifier) &&
    typeof password === 'string' && password.length > 0 && password.length <= 1024;
}

export function verifySession(token, secret) {
  const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
  const id = Number(payload.id);
  if (!Number.isSafeInteger(id) || id < 1 || !Number.isInteger(payload.exp) ||
      payload.scope != null || payload.aud != null) {
    throw new Error('Session invalide');
  }
  const employee = payload.role && payload.cin && payload.type_compte == null;
  const customer = payload.type_compte != null && payload.role == null && payload.cin == null;
  if (!employee && !customer) throw new Error('Identité de session invalide');
  return payload;
}

const customerRoutes = /^\/api\/(?:users\/auth|ecommerce|maalem-profiles|maalem-access|maalem-missions|service-requests|review-invitations|nominatim)(?:\/|$)/i;

export function sessionAllowsPath(user, path) {
  if (user.type_compte != null) return customerRoutes.test(path);
  return !/^\/api\/(?:users\/auth|ecommerce\/(?:cart|wishlist))(?:\/|$)/i.test(path);
}
