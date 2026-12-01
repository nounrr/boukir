const EMPLOYEE_ROLES = new Set(['PDG', 'ManagerPlus', 'Manager', 'Employé', 'Chauffeur']);
export function canMarkClientTaoufik(user) {
  return user?.type_compte == null && EMPLOYEE_ROLES.has(user?.role);
}
export function parseClientTaoufik(value) {
  if (typeof value !== 'boolean' && value !== 0 && value !== 1) {
    throw Object.assign(new Error('Le champ client_taoufik doit être un booléen'), { statusCode: 400 });
  }
  return value ? 1 : 0;
}
