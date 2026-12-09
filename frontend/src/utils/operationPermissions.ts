import type { User } from '../types';

export function canPerformOperation(user: User | null | undefined, permission: string): boolean {
  if (!user?.role) return false;
  if (user.role === 'Commercial') return false;
  if (user.role === 'PDG') return true;
  return user.operation_permissions?.[permission] !== false;
}
