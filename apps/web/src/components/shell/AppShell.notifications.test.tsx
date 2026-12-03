import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AlertItem, AlertNotification } from '@hydrosense/shared';

const state = vi.hoisted(() => ({
  items: [] as AlertNotification[],
  openAlerts: [] as AlertItem[],
  allAlerts: [] as AlertItem[],
  failDismiss: false,
  setTankId: vi.fn(),
  setHatchery: vi.fn(),
  connectionListener: null as null | ((state: string) => void),
}));

vi.mock('../../app/api', () => ({
  api: {},
  notificationsApi: {
    listAlertNotifications: async () => [...state.items],
    markAlertNotificationRead: async (id: string) => {
      if (state.failDismiss) throw new Error('network error');
      state.items = state.items.filter((item) => item.id !== id);
    },
  },
  liveClient: {
    connect: vi.fn(),
    disconnect: vi.fn(),
    subscribeConnection: (listener: (value: string) => void) => {
      state.connectionListener = listener;
      listener('connected');
      return () => { state.connectionListener = null; };
    },
  },
}));
vi.mock('../../app/auth/RoleContext', () => ({
  useAuth: () => ({ id: 'user', role: 'admin' }),
  useRole: () => ({ role: 'admin', userName: 'Admin' }),
}));
vi.mock('../../app/tank/TankContext', () => ({
  useSelectedTank: () => ({
    tankId: 'tank-a', setTankId: state.setTankId, hatchery: 'all', setHatchery: state.setHatchery,
    tanks: [{ id: 'tank-a', name: 'Tank A', site: 'camiguin-sagay', deviceId: 'device' }],
  }),
}));
vi.mock('../../app/data/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/data/hooks')>();
  return {
    ...actual,
    useTanks: () => ({ data: [{ id: 'tank-b', name: 'Tank B', site: 'camiguin-benoni' }] }),
    useDeviceStatuses: () => ({ data: [] }),
    useOpenAlerts: () => ({ data: state.openAlerts, allAlerts: state.allAlerts }),
    usePendingRequests: () => ({ data: [] }),
    useProfileSite: () => ({}),
  };
});
vi.mock('../../hooks/useChatThreads', () => ({ useChatThreads: () => ({ data: [] }) }));
vi.mock('../common/HatcherySelect', () => ({ HatcherySelect: () => null }));

import { AppShell } from './AppShell';

function AlertPage() {
  const location = useLocation();
  return <div>{location.state?.showResolvedAlerts ? 'Resolved alerts' : 'Open alerts'}</div>;
}

function renderShell(client: QueryClient) {
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/']}>
    <Routes><Route element={<AppShell />}><Route index element={<div>Home</div>} /><Route path="/alerts" element={<AlertPage />} /></Route></Routes>
  </MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  state.items = [];
  state.openAlerts = [];
  state.allAlerts = [];
  state.failDismiss = false;
  state.connectionListener = null;
  state.setTankId.mockClear();
  state.setHatchery.mockClear();
});
afterEach(cleanup);

it('shows a delayed alert received after reconnect and preserves it when dismissal fails', async () => {
  state.allAlerts = [{ id: 'alert', tankId: 'tank-b', parameter: 'ph', value: 9, threshold: '<8', severity: 'warning', status: 'open', createdAt: '2026-01-01T00:00:00Z' }];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderShell(client);
  await waitFor(() => expect(client.getQueryState(['alert-notifications', 'user'])?.status).toBe('success'));
  state.items = [{
    id: 'notice', alertId: 'alert', tankId: 'tank-b', parameter: 'ph', value: 9,
    threshold: '<8', severity: 'warning', delayed: true,
    observedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-02T00:00:00Z',
  }];
  act(() => { state.connectionListener?.('connected'); });
  expect(await screen.findByText(/Delayed warning alert: pH 9/i)).toBeInTheDocument();
  expect(screen.getByText(/Tank B/)).toBeInTheDocument();
  state.failDismiss = true;
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert notification' }));
  expect(await screen.findByText('Could not dismiss this notification. Please try again.')).toBeInTheDocument();
  expect(state.items).toHaveLength(1);
  state.failDismiss = false;
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert notification' }));
  await waitFor(() => expect(screen.queryByText(/Delayed warning alert: pH 9/i)).not.toBeInTheDocument());
  expect(state.items).toHaveLength(0);
});

it('shows the newest alert below the header and orders mixed alerts by event time', async () => {
  state.items = [
    { id: 'old', alertId: 'old-alert', tankId: 'tank-a', parameter: 'ph', value: 8, threshold: '7', severity: 'warning', delayed: false, observedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-04T00:00:00Z' },
    { id: 'new', alertId: 'new-alert', tankId: 'tank-a', parameter: 'do', value: 2, threshold: '4', severity: 'warning', delayed: false, observedAt: '2026-01-03T00:00:00Z', createdAt: '2026-01-03T00:00:00Z' },
  ];
  state.allAlerts = state.items.map((item) => ({ id: item.alertId, tankId: item.tankId, parameter: item.parameter, value: item.value, threshold: item.threshold, severity: item.severity, status: 'open', createdAt: item.observedAt }));
  state.openAlerts = [{ id: 'middle', tankId: 'tank-a', parameter: 'temperature', value: 32, threshold: '30', severity: 'warning', status: 'open', createdAt: '2026-01-02T00:00:00Z' }];
  renderShell(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  const banner = (await screen.findByText(/warning alert: DO 2/i)).closest<HTMLElement>('.web-alert-banner')!;
  expect(within(banner).getByRole('link', { name: 'View Alerts' }).nextElementSibling).toBe(within(banner).getByRole('button', { name: 'Dismiss alert notification' }));
  const header = document.querySelector('.page-controls')!;
  expect(header.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /unread alert notifications/i }));
  const list = within(screen.getByRole('dialog', { name: 'Current notifications' })).getByRole('list');
  expect(within(list).getAllByRole('listitem').map((item) => item.querySelector('strong')?.textContent)).toEqual([
    'DO warning', 'Temperature warning', 'pH warning',
  ]);
});

it('opens the delayed alert in its hatchery and resolved tab', async () => {
  state.items = [{
    id: 'notice', alertId: 'alert', tankId: 'tank-b', parameter: 'do', value: 2,
    threshold: '>4', severity: 'critical', delayed: true,
    observedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-02T00:00:00Z',
  }];
  state.allAlerts = [{ id: 'alert', tankId: 'tank-b', parameter: 'do', value: 2, threshold: '>4', severity: 'critical', status: 'open', createdAt: '2026-01-01T00:00:00Z' }];
  renderShell(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  fireEvent.click(await screen.findByRole('link', { name: 'View Alerts' }));
  expect(state.setTankId).toHaveBeenCalledWith('tank-b');
  expect(state.setHatchery).toHaveBeenCalledWith('camiguin-benoni');
  expect(await screen.findByText('Resolved alerts')).toBeInTheDocument();
});

it('clears a closed alert from the bell, popover and visible critical dialog', async () => {
  const alert: AlertItem = { id: 'alert', tankId: 'tank-a', parameter: 'ph', value: 9, threshold: '8', severity: 'critical', status: 'open', createdAt: '2026-01-01T00:00:00Z' };
  state.openAlerts = [alert];
  state.allAlerts = [alert];
  state.items = [{ id: 'notice', alertId: alert.id, tankId: alert.tankId, parameter: alert.parameter, value: alert.value, threshold: alert.threshold, severity: alert.severity, delayed: false, observedAt: alert.createdAt, createdAt: alert.createdAt }];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderShell(client);
  expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: /1 unread alert notification/ }));
  expect(within(screen.getByRole('dialog', { name: 'Current notifications' })).getByText('pH critical')).toBeInTheDocument();
  state.openAlerts = [];
  state.allAlerts = [{ ...alert, status: 'acknowledged' }];
  view.rerender(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/']}>
    <Routes><Route element={<AppShell />}><Route index element={<div>Home</div>} /></Route></Routes>
  </MemoryRouter></QueryClientProvider>);
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '0 open alerts' })).toHaveTextContent('0');
  expect(within(screen.getByRole('dialog', { name: 'Current notifications' })).getByText('No current notifications.')).toBeInTheDocument();
  expect(screen.queryByText(/critical alert: pH 9/i)).not.toBeInTheDocument();
});

it('does not show an unread notification when its alert is absent from the latest list', async () => {
  state.items = [{ id: 'notice', alertId: 'missing', tankId: 'tank-a', parameter: 'ph', value: 9, threshold: '8', severity: 'warning', delayed: false, observedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z' }];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderShell(client);
  await waitFor(() => expect(client.getQueryState(['alert-notifications', 'user'])?.status).toBe('success'));
  expect(screen.getByRole('button', { name: '0 open alerts' })).toHaveTextContent('0');
  expect(screen.queryByText(/warning alert: pH 9/i)).not.toBeInTheDocument();
});
