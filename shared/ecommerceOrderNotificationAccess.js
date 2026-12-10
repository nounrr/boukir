// The bell, HTTP feed and socket subscription share the same role policy.
// Backends pass the permission read from the employee record explicitly.
export function canReceiveEcommerceOrderNotifications(user, ecommerceBonsAccess = user?.ecommerce_bons_access) {
  if (!user?.role || user.type_compte != null) return false;
  if (user.role === 'PDG' || user.role === 'ChefChauffeur') return true;
  return ['Manager', 'ManagerPlus'].includes(user.role)
    && (ecommerceBonsAccess === true || ecommerceBonsAccess === 1 || ecommerceBonsAccess === '1');
}
