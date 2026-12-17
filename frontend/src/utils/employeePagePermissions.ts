import type { User } from '../types';

export type EmployeePagePermission = 'view' | 'documents' | 'salaries' | 'salary_details' | 'archives' | 'edit';

export function canAccessEmployeePage(user: User | null, permission: EmployeePagePermission): boolean {
  return Boolean(user?.role === 'PDG' || (user?.role && user.employee_page_permissions?.[permission]));
}

const EMPLOYEE_PERMISSIONS: EmployeePagePermission[] = ['view', 'documents', 'salaries', 'salary_details', 'archives', 'edit'];

/** Toutes les autorisations Employés cochées = gestion complète (créer, modifier, supprimer, restaurer). */
export function hasFullEmployeeAccess(user: User | null): boolean {
  return Boolean(user?.role === 'PDG' || (user?.role && EMPLOYEE_PERMISSIONS.every((key) => user.employee_page_permissions?.[key])));
}

export function canReadEmployeeData(user: User | null, permission: EmployeePagePermission, id: number): boolean {
  return canAccessEmployeePage(user, permission) || Boolean(user?.role && id > 0 && Number(user.id) === id);
}
