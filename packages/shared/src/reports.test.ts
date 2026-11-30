import { describe, expect, it, vi } from 'vitest';
import { buildReport, calculateParameterStatistics, generateReportId, loadAllReadings } from './reports';
import type { ReportData, ReportSpec } from './reports';
import { isValidManilaDateRange } from './format';

const spec: ReportSpec = {
  tankIds: ['tank-a'],
  from: '2026-01-01T00:00:00.000Z',
  to: '2026-01-01T06:00:00.000Z',
  sections: ['summary', 'statistics', 'alerts', 'raw-readings'],
  format: 'pdf',
  generatedBy: { name: 'Test Manager', role: 'manager' },
};

const data: ReportData = {
  tanks: [{ id: 'tank-a', name: 'Tank A', site: 'Hatchery', rearingStartDate: '2025-12-01', deviceId: 'device-a' }],
  readings: [
    { id: 'r1', tankId: 'tank-a', timestamp: '2026-01-01T00:00:00.000Z', temperature: 30, doMgL: 5, ph: 7 },
    { id: 'r2', tankId: 'tank-a', timestamp: '2026-01-01T03:00:00.000Z', temperature: 33, doMgL: 3, ph: 7 },
    { id: 'r3', tankId: 'tank-a', timestamp: '2026-01-01T06:00:00.000Z', temperature: 29, doMgL: 6, ph: 7 },
  ],
  alerts: [{
    id: 'alert-a', tankId: 'tank-a', parameter: 'temperature', value: 33, threshold: '32', severity: 'critical',
    status: 'open', createdAt: '2026-01-01T03:00:00.000Z',
  }],
  thresholds: [],
  advisories: {},
  activityLogs: [],
  calibrationLogs: [],
  validationRows: [],
  deviceStatuses: [],
};

describe('report date ranges', () => {
  it('accepts valid Manila dates and rejects missing, impossible or reversed dates', () => {
    expect(isValidManilaDateRange('2024-02-29', '2024-03-01')).toBe(true);
    expect(isValidManilaDateRange('', '2024-03-01')).toBe(false);
    expect(isValidManilaDateRange('2026-02-30', '2026-03-01')).toBe(false);
    expect(isValidManilaDateRange('2026-03-02', '2026-03-01')).toBe(false);
  });
});

describe('loadAllReadings', () => {
  it('cancels an in-flight page and does not request another', async () => {
    const controller = new AbortController();
    const listReadings = vi.fn((_query, options: { signal: AbortSignal }) => new Promise<never>((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }));
    const request = loadAllReadings({ listReadings }, { tankId: 'tank-a', from: spec.from, to: spec.to }, { signal: controller.signal });
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(listReadings).toHaveBeenCalledOnce();
    expect(listReadings.mock.calls[0][1].signal).toBe(controller.signal);
  });

  it('publishes the first full page before loading the remainder and stops after cancellation', async () => {
    const page = Array.from({ length: 1000 }, (_, index) => ({
      ...data.readings[0],
      id: `recent-${index}`,
      timestamp: new Date(Date.UTC(2026, 0, 1, 6) - index * 1000).toISOString(),
    }));
    const controller = new AbortController();
    const listReadings = vi.fn().mockResolvedValue(page);
    const onFirstPage = vi.fn(() => controller.abort());
    await expect(loadAllReadings({ listReadings }, { tankId: 'tank-a', from: spec.from, to: spec.to }, {
      signal: controller.signal, onFirstPage,
    })).rejects.toThrow('cancelled');
    expect(onFirstPage).toHaveBeenCalledWith(page);
    expect(listReadings).toHaveBeenCalledOnce();
  });

  it('returns a short first page without requesting another page', async () => {
    const listReadings = vi.fn().mockResolvedValue(data.readings);
    const result = await loadAllReadings({ listReadings }, { tankId: 'tank-a', from: spec.from, to: spec.to });

    expect(result).toEqual({ rows: data.readings, truncated: false });
    expect(listReadings).toHaveBeenCalledOnce();
    expect(listReadings).toHaveBeenCalledWith({ tankId: 'tank-a', from: spec.from, to: spec.to, limit: 1000 });
  });

  it('pages backward and deduplicates the inclusive timestamp boundary', async () => {
    const firstPage = Array.from({ length: 1000 }, (_, index) => ({
      ...data.readings[0],
      id: `recent-${index}`,
      timestamp: new Date(Date.UTC(2026, 0, 1, 6) - index * 1000).toISOString(),
    }));
    const secondPage = [
      firstPage[firstPage.length - 1],
      ...Array.from({ length: 999 }, (_, index) => ({
        ...data.readings[0],
        id: `older-${index}`,
        timestamp: new Date(Date.parse(firstPage[firstPage.length - 1].timestamp) - (index + 1) * 1000).toISOString(),
      })),
    ];
    const listReadings = vi.fn()
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce(secondPage)
      .mockResolvedValueOnce([]);

    const result = await loadAllReadings({ listReadings }, { tankId: 'tank-a', from: spec.from, to: spec.to });

    expect(result.rows).toHaveLength(1999);
    expect(new Set(result.rows.map((reading) => reading.id)).size).toBe(1999);
    expect(result.truncated).toBe(false);
    expect(listReadings).toHaveBeenCalledTimes(3);
    expect(listReadings.mock.calls[1][0]?.to).toBe(firstPage[firstPage.length - 1].timestamp);
  });

  it('stops and marks the result truncated when duplicate timestamps yield no new IDs', async () => {
    const page = Array.from({ length: 1000 }, (_, index) => ({
      ...data.readings[0],
      id: `same-time-${index}`,
      timestamp: '2026-01-01T00:00:00.000Z',
    }));
    const listReadings = vi.fn().mockResolvedValue(page);

    const result = await loadAllReadings({ listReadings }, { tankId: 'tank-a', from: spec.from, to: spec.to });

    expect(result.rows).toHaveLength(1000);
    expect(result.truncated).toBe(true);
    expect(listReadings).toHaveBeenCalledTimes(2);
  });

  it('stops at 20,000 rows and marks the result truncated', async () => {
    let pageNumber = 0;
    const listReadings = vi.fn().mockImplementation(async () => {
      const currentPage = pageNumber++;
      return Array.from({ length: 1000 }, (_, index) => ({
        ...data.readings[0],
        id: `capped-${currentPage}-${index}`,
        timestamp: new Date(Date.UTC(2026, 0, 1, 6) - currentPage * 1_000_000 - index * 1000).toISOString(),
      }));
    });

    const result = await loadAllReadings({ listReadings }, { tankId: 'tank-a', from: spec.from, to: spec.to });

    expect(result.rows).toHaveLength(20_000);
    expect(result.truncated).toBe(true);
    expect(listReadings).toHaveBeenCalledTimes(20);
  });
});

describe('buildReport', () => {
  it('filters data to the selected tanks and range and calculates report statistics', () => {
    const report = buildReport(spec, data, '2026-01-01T08:00:00.000Z');
    const temperature = report.statistics.find((item) => item.parameter === 'temperature');
    const oxygen = report.statistics.find((item) => item.parameter === 'do');

    expect(report.rawReadings).toHaveLength(3);
    expect(report.alertCounts).toEqual({ warning: 0, critical: 1, open: 1, acknowledged: 0, resolved: 0 });
    expect(temperature).toMatchObject({
      min: 29,
      max: 33,
      mean: 30.666666666666668,
      percentInRange: 66.66666666666666,
      excursions: 1,
      longestExcursionHours: 3,
    });
    expect(oxygen).toMatchObject({ excursions: 1, longestExcursionHours: 3 });
    expect(report.dataQuality).toEqual({ expectedReadings: 3, receivedReadings: 3, receivedPercent: 100 });
    expect(report.generatedBy).toEqual(spec.generatedBy);
    expect(report.sections).toEqual(spec.sections);
    expect(report.id).toMatch(/^RPT-\d{8}-[A-HJ-NP-Z2-9]{6}$/);
    expect(report.id).not.toContain('tank-a');
  });

  it('generates report IDs with the Manila date and uses an explicitly supplied ID', () => {
    const reportId = generateReportId(new Date('2025-12-31T16:30:00.000Z'));
    expect(reportId).toMatch(/^RPT-20260101-[A-HJ-NP-Z2-9]{6}$/);
    expect(reportId).not.toContain('tank-a');
    expect(buildReport(spec, data, '2026-01-01T08:00:00.000Z', reportId).id).toBe(reportId);
  });

  it('rejects invalid date ranges and unknown tanks', () => {
    expect(() => buildReport({ ...spec, from: 'bad-date' }, data)).toThrow('Report date range is invalid.');
    expect(() => buildReport({ ...spec, tankIds: ['missing'] }, data)).toThrow('One or more selected tanks could not be found.');
  });

  it('only includes hatchery-wide activity and validation for the selected tanks', () => {
    const report = buildReport(spec, {
      ...data,
      tanks: [{ ...data.tanks[0], site: 'Sagay Hatchery' }, { ...data.tanks[0], id: 'tank-b', site: 'Benoni Hatchery' }],
      activityLogs: [
        { id: 's', tankId: 'hatchery', kind: 'ENVIRONMENT', type: 'Sagay', occurredAt: spec.from, operator: 'A', notes: '' },
        { id: 'b', tankId: 'hatchery', hatcheryId: 'camiguin-benoni', kind: 'ENVIRONMENT', type: 'Benoni', occurredAt: spec.from, operator: 'A', notes: '' },
      ],
      validationRows: [
        { tankId: 'tank-a', parameter: 'Sagay', hydrosenseMean: 1, reference: 1, error: 0, pctError: 0, tolerance: 1, pass: true },
        { tankId: 'tank-b', parameter: 'Benoni', hydrosenseMean: 1, reference: 1, error: 0, pctError: 0, tolerance: 1, pass: true },
      ],
    });
    expect(report.activityLogs.map((log) => log.type)).toEqual(['Sagay']);
    expect(report.validationRows.map((row) => row.parameter)).toEqual(['Sagay']);
  });

  it('excludes physically invalid measurements from statistics', () => {
    const report = buildReport(spec, { ...data, readings: [
      ...data.readings,
      { id: 'invalid', tankId: 'tank-a', timestamp: '2026-01-01T04:00:00Z', temperature: 126, doMgL: -1, ph: 15 },
    ] });
    expect(report.statistics.map((row) => row.invalidReadings)).toEqual([1, 1, 1]);
    expect(report.statistics.find((row) => row.parameter === 'temperature')?.max).toBe(33);
  });

  it('does not combine excursions between tanks or across invalid or missing samples', () => {
    const rows = [
      { ...data.readings[0], temperature: 33 },
      { ...data.readings[1], tankId: 'tank-b', temperature: 33 },
      { ...data.readings[1], temperature: 126 },
      { ...data.readings[2], temperature: 33 },
      { ...data.readings[2], id: 'later', timestamp: '2026-01-01T15:00:00Z', temperature: 33 },
    ];
    expect(calculateParameterStatistics('temperature', rows, [])).toMatchObject({
      excursions: 4, longestExcursionHours: 0, invalidReadings: 1,
    });
  });
});
