import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpApiClient } from './httpClient';
import { MockApiClient } from './mockClient';

afterEach(() => vi.unstubAllGlobals());

describe('HTTP API authorization errors', () => {
  it.each([401, 403])('surfaces a %s response instead of returning data', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Forbidden' }), {
      status, statusText: status === 401 ? 'Unauthorized' : 'Forbidden',
    })));
    const api = new HttpApiClient('https://example.test');
    await expect(api.listValidationRows()).rejects.toThrow(status === 401 ? 'session has expired' : 'permission');
  });

  it('notifies the caller only when an authenticated request receives 401', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response('', { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    const onUnauthorized = vi.fn();
    const api = new HttpApiClient('https://example.test', () => 'current-token', undefined, onUnauthorized);
    await expect(api.listTanks()).rejects.toThrow('session has expired');
    await expect(api.listTanks()).rejects.toThrow('permission');
    expect(onUnauthorized).toHaveBeenCalledOnce();
    expect(onUnauthorized).toHaveBeenCalledWith('current-token');
  });

  it('saves report metadata through the reports endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new HttpApiClient('https://example.test', () => 'current-token');
    const report = {
      id: 'RPT-20261124-ABC234',
      reportType: 'pdf' as const,
      tankIds: ['tank-a'],
      rangeFrom: '2026-11-01T16:00:00.000Z',
      rangeTo: '2026-11-02T15:59:59.999Z',
    };

    await api.saveReport(report);

    expect(fetchMock).toHaveBeenCalledWith('https://example.test/v1/reports', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify(report),
    }));
  });
  it('does not expose API details to users', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"error":"Internal server error."}', { status: 500 })));
    const api = new HttpApiClient('https://example.test');
    await expect(api.listAlerts('tank-1')).rejects.toThrow('Unable to complete the request. Please try again.');
  });

  it('does not expose a JSON parser error for an invalid response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json', { status: 200 })));
    await expect(new HttpApiClient('https://example.test').listAlerts()).rejects.toThrow('Unable to load data. Please try again.');
  });
});

describe('HTTP API list responses', () => {
  it('forwards cancellation without reporting a connection error', async () => {
    const controller = new AbortController();
    const abortError = new DOMException('Aborted', 'AbortError');
    const fetchMock = vi.fn().mockRejectedValue(abortError);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', fetchMock);
    try {
      controller.abort();
      await expect(new HttpApiClient('https://example.test').listReadings({}, { signal: controller.signal })).rejects.toBe(abortError);
      expect(fetchMock).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal: controller.signal }));
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('normalizes numeric tank display names without changing descriptive names', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify([
      { id: '1', name: 'TANK 2' }, { id: '2', name: 'Tank 01' }, { id: '3', name: 'Nursery tank' },
    ]), { status: 200 })));
    const tanks = await new HttpApiClient('https://example.test').listTanks();
    expect(tanks.map((tank) => tank.name)).toEqual(['Tank 02', 'Tank 01', 'Nursery tank']);
  });

  it('completes a mock schedule once without creating another', async () => {
    const api = new MockApiClient();
    const before = await api.listCalibrationLogs();
    const completed = await api.completeCalibrationLog(before[0].id, 'Technician');
    const after = await api.listCalibrationLogs();
    expect(completed.completedBy).toBe('Technician');
    expect(completed.completedAt).toBeTruthy();
    expect(after).toHaveLength(before.length);
    expect(after.find((log) => log.id === completed.id)?.completedAt).toBe(completed.completedAt);
    await expect(api.completeCalibrationLog(completed.id, 'Technician')).rejects.toThrow('already complete');
    await expect(api.completeCalibrationLog('missing', 'Technician')).rejects.toThrow('not found');
  });

  it('posts completion to the encoded schedule endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"id":"calibration"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await new HttpApiClient('https://example.test').completeCalibrationLog('a/b', 'ignored');
    expect(fetchMock).toHaveBeenCalledWith('https://example.test/v1/calibrations/a%2Fb/complete', expect.objectContaining({ method: 'POST' }));
  });
  it('treats null and empty list payloads as empty collections', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response('null', { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response('[]', { status: 200 })));
    const api = new HttpApiClient('https://example.test');
    await expect(api.listTanks()).resolves.toEqual([]);
    await expect(api.listActivityLogs()).resolves.toEqual([]);
    await expect(api.listThresholds()).resolves.toEqual([]);
  });

  it('surfaces a non-list response instead of hiding a malformed payload', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 200 })));
    const api = new HttpApiClient('https://example.test');
    await expect(api.listDeviceStatuses()).rejects.toThrow('Unable to load data.');
  });
});
