import { act, cleanup, renderHook } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { AlertItem } from '@hydrosense/shared';

const state = vi.hoisted(() => ({ alerts: [] as AlertItem[], listAlerts: vi.fn(async () => state.alerts) }));
vi.mock('../config', () => ({ DATA_MODE: 'api', tierConfig: { refreshIntervalMs: 5000 } }));
vi.mock('../api', () => ({ api: { listAlerts: state.listAlerts }, liveClient: {}, notificationsApi: null }));

import { useOpenAlerts } from './hooks';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('polls and filters open alerts while retaining closed statuses for notifications', async () => {
  const alert: AlertItem = { id: 'a', tankId: 'tank', parameter: 'ph', value: 9, threshold: '8', severity: 'critical', status: 'open', createdAt: '2026-01-01T00:00:00Z' };
  state.alerts = [alert];
  state.listAlerts.mockClear();
  vi.useFakeTimers();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { result } = renderHook(() => useOpenAlerts(), { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(result.current.data).toHaveLength(1);
  state.alerts = [{ ...alert, status: 'acknowledged' }];
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(state.listAlerts).toHaveBeenCalledTimes(2);
  expect(result.current.data).toEqual([]);
  expect(result.current.allAlerts?.[0].status).toBe('acknowledged');
  state.alerts = [{ ...alert, status: 'resolved' }];
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(state.listAlerts).toHaveBeenCalledTimes(3);
  expect(result.current.allAlerts?.[0].status).toBe('resolved');
  focusManager.setFocused(undefined);
});
