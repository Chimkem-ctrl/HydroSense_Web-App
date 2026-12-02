import { formatTankName } from '@hydrosense/shared';

export function tankLabel(name?: string) {
  if (!name) return 'Unknown tank';
  return formatTankName(name);
}
