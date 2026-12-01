const EMPLOYEE_ROLES = new Set(['PDG', 'ManagerPlus', 'Manager', 'Employé', 'Chauffeur']);
const CLIENT_DELETE_CINS = new Set(['K656197']);

export function canDeleteClient(user) {
  if (!user || user.type_compte != null || !EMPLOYEE_ROLES.has(user.role)) return false;
  return user.role === 'PDG' || CLIENT_DELETE_CINS.has(String(user.cin ?? '').trim().toUpperCase());
}

export function canDeleteContact(user, contactType) {
  return canDeleteClient(user) && (user.role === 'PDG' || contactType === 'Client');
}
