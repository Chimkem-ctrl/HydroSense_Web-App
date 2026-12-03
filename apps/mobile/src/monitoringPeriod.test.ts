import { describe, expect, it } from 'vitest';
import { addDays, formatMonitoringPeriod, monitoringPeriod, periodDays, periodProgress } from './monitoringPeriod';

const tank = { id: 't', name: 'Tank', site: 'Sagay', deviceId: 'HS-001', rearingStartDate: '2026-11-10' };

describe('tank monitoring period', () => {
  it('uses the existing start as a 21-day default without changing it', () => {
    expect(monitoringPeriod(tank)).toEqual({ start: '2026-11-10', end: '2026-11-30' });
    expect(monitoringPeriod({ ...tank, monitoringStartDate: '2026-12-01', monitoringEndDate: '2026-12-07' })).toEqual({ start: '2026-12-01', end: '2026-12-07' });
    expect(monitoringPeriod({ ...tank, rearingStartDate: 'invalid' })).toBeNull();
  });

  it('counts calendar days inclusively and clamps progress before and after the range', () => {
    expect(addDays('2024-02-28', 2)).toBe('2024-03-01');
    expect(periodDays('2026-11-10', '2026-11-30')).toBe(21);
    expect(periodDays('2026-11-30', '2026-11-10')).toBe(0);
    expect(periodProgress('2026-11-10', '2026-11-30', new Date('2026-11-09T15:59:00Z'))).toEqual({ day: 0, total: 21 });
    expect(periodProgress('2026-11-10', '2026-11-30', new Date('2026-11-09T16:00:00Z'))).toEqual({ day: 1, total: 21 });
    expect(periodProgress('2026-11-10', '2026-11-30', new Date('2026-12-01T00:00:00Z'))).toEqual({ day: 21, total: 21 });
    expect(formatMonitoringPeriod('2026-11-10', '2026-12-01')).toBe('Nov 10 - Dec 1, 2026');
  });
});
