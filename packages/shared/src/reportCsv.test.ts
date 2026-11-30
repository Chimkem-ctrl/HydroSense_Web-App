import { describe, expect, it } from 'vitest';
import { trendCsvRows } from './reportCsv';

describe('trend CSV rows', () => {
  it('exports the selected parameter with tank details and invalid-value notes', () => {
    const tank = { id: 'a', name: 'Tank 01', site: 'Sagay', rearingStartDate: '2026-01-01', deviceId: 'device' };
    const reading = { id: 'r', tankId: 'a', timestamp: '2026-01-02T00:00:00Z', temperature: 28, doMgL: -1, ph: 7 };
    const rows = trendCsvRows([reading], { key: 'do', title: 'DO', unit: 'mg/L' }, tank);
    expect(rows[0]).toEqual(['Hatchery', 'Timestamp (PHT)', 'Tank', 'DO (mg/L)', 'Quality note']);
    expect(rows[1]).toEqual(['Sagay', expect.any(String), 'Tank 01', -1, 'Unavailable or invalid sensor value; excluded from statistics and chart line']);
    expect(trendCsvRows([reading], { key: 'temperature', title: 'Temperature', unit: '°C' }, tank)[1][4]).toBe('');
  });
});
