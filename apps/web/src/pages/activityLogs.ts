import type { ActivityLog, Tank } from '@hydrosense/shared';
import { activityLogCsvRows, toCsv } from '@hydrosense/shared';

export function activityLogCsv(logs: ActivityLog[], tanks: Tank[]) {
  return toCsv(activityLogCsvRows(logs, tanks));
}

export function manilaDate(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}
