import { describe, expect, it } from 'vitest';
import { activityLogCsv } from './activityLogs';
import type { ActivityLog } from '@hydrosense/shared';

describe('activity log CSV export', () => {
  it('uses Manila timestamps and escapes formula-like cell values', () => {
    const logs: ActivityLog[] = [{
      id: 'log-1',
      tankId: 'tank-a',
      kind: 'OPERATION',
      type: 'Feeding',
      occurredAt: '2025-01-01T16:30:00.000Z',
      operator: '=HYPERLINK("https://example.test")',
      notes: '@SUM(1,2)',
      manualReadings: {
        dissolvedOxygen: 5.2,
        salinity: 30.2,
        ammonia: 0.1,
        method: 'test kit',
      },
    }];

    const csv = activityLogCsv(logs, [{
      id: 'tank-a',
      name: '+Tank A',
      site: 'Sagay',
      rearingStartDate: '2025-01-01',
      deviceId: 'HS-001',
    }]);

    expect(csv).toContain('"Jan 2, 2025, 12:30 AM"');
    expect(csv).toContain('"\'=HYPERLINK(""https://example.test"")"');
    expect(csv).toContain('"\'@SUM(1,2)"');
    expect(csv).toContain(`"'+Tank A"`);
    expect(csv).toContain('"Hatchery","Timestamp (PHT)"');
    expect(csv).toContain('"Sagay","Jan 2, 2025');
    expect(csv).toContain('"Water source"');
    expect(csv).toContain('"Manual readings"');
    expect(csv).toContain('"DO: 5.2 mg/L; Method: test kit"');
    expect(csv).not.toContain('Salinity');
    expect(csv).not.toContain('Ammonia');
    expect(csv).not.toContain('"Manual ammonia (mg/L)"');
  });

  it('includes the location of hatchery-wide activity', () => {
    const csv = activityLogCsv([{ id: 'b', tankId: 'hatchery', hatcheryId: 'camiguin-benoni', kind: 'ENVIRONMENT', type: 'Rainfall', occurredAt: '2025-01-01T00:00:00Z', operator: 'A', notes: '' }], []);
    expect(csv).toContain('"Benoni"');
  });

  it('exports numbered tanks with their display number', () => {
    const csv = activityLogCsv([{ id: 'a', tankId: 'tank-a', kind: 'OPERATION', type: 'Feeding', occurredAt: '2025-01-01T00:00:00Z', operator: 'A', notes: '' }], [{
      id: 'tank-a', name: 'Tank 2', site: 'Sagay', rearingStartDate: '2025-01-01', deviceId: 'device',
    }]);
    expect(csv).toContain(',"02",');
    expect(csv).not.toContain('tank-a');
  });

  it('exports records with unavailable timestamps without throwing', () => {
    const csv = activityLogCsv([{
      id: 'missing-time', tankId: 'hatchery', kind: 'ENVIRONMENT', type: 'Weather', occurredAt: undefined as unknown as string, operator: 'A', notes: '',
    }], []);
    expect(csv).toContain('"Unavailable"');
  });
});
