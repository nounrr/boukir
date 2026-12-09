// Commercial accounts use a separate, owner-scoped API. Never inherit staff access.
export function enforceCommercialAccess(req, res, next) {
  if (req.user?.role !== 'Commercial') return next();
  const path = req.path.toLowerCase().replace(/\/+$/, '');
  const sessionRead = req.method === 'GET' && ['/api/auth/me', '/api/auth/check-access'].includes(path);
  const passwordChange = req.method === 'POST' && path === '/api/auth/change-password';
  if (sessionRead || passwordChange || path === '/api/commercial-space' || path.startsWith('/api/commercial-space/')) return next();
  return res.status(403).json({ message: 'Ce compte est limité à son espace commercial personnel.' });
}
