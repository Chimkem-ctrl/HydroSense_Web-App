import type { Role } from '@hydrosense/shared';

const access: Record<'history' | 'validation' | 'users' | 'admin' | 'canEditThresholds' | 'canExport' | 'canCalibrate' | 'registerTank' | 'esp32Setup', Role[]> = {
  history: ['operator', 'manager', 'admin'],
  validation: ['manager', 'admin'],
  users: ['manager', 'admin'],
  admin: ['admin'],
  canEditThresholds: ['manager', 'admin'],
  canExport: ['manager', 'admin'],
  canCalibrate: ['manager', 'admin'],
  registerTank: ['manager', 'admin'],
  esp32Setup: ['manager', 'admin'],
};

export function canAccess(role: Role | null, feature: keyof typeof access): boolean {
  return role !== null && access[feature].includes(role);
}
