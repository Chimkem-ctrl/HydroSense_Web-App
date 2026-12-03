import { getManilaDateString, isValidManilaDateRange } from '@hydrosense/shared';
import type { Tank } from '@hydrosense/shared';

const dayMs = 86_400_000;

export function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function monitoringPeriod(tank: Tank) {
  if (tank.monitoringStartDate && tank.monitoringEndDate && isValidManilaDateRange(tank.monitoringStartDate, tank.monitoringEndDate)) {
    return { start: tank.monitoringStartDate, end: tank.monitoringEndDate };
  }
  if (!isValidManilaDateRange(tank.rearingStartDate, tank.rearingStartDate)) return null;
  return { start: tank.rearingStartDate, end: addDays(tank.rearingStartDate, 20) };
}

export function periodDays(start: string, end: string) {
  if (!isValidManilaDateRange(start, end)) return 0;
  return (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / dayMs + 1;
}

export function periodProgress(start: string, end: string, now = new Date()) {
  const total = periodDays(start, end);
  if (!total) return { day: 0, total: 0 };
  const elapsed = (Date.parse(`${getManilaDateString(now)}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / dayMs + 1;
  return { day: Math.max(0, Math.min(total, elapsed)), total };
}

export function formatMonitoringPeriod(start: string, end: string) {
  const format = (value: string, options: Intl.DateTimeFormatOptions) => new Date(`${value}T00:00:00Z`).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return `${format(start, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })} - ${format(end, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}
