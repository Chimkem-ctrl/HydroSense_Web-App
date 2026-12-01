import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../app/config', async (importOriginal) => ({
  ...await importOriginal<typeof import('../app/config')>(),
  DATA_MODE: 'api',
}));
vi.mock('../app/auth/RoleContext', () => ({
  useRole: () => ({ role: 'admin' }),
  useAuth: () => ({ id: 'admin' }),
}));
vi.mock('../app/tank/TankContext', () => ({ useSelectedTank: () => ({ hatchery: 'all' }) }));
vi.mock('../app/data/hooks', () => ({
  usePendingRequests: () => ({ data: [] }),
  useProfileSite: () => ({ data: '' }),
}));
vi.mock('../app/api', () => ({
  api: { listUsers: vi.fn().mockResolvedValue([
    { id: 'a', name: 'Admin User', email: 'admin@example.test', role: 'admin', active: true, lastActive: '2026-01-01T00:00:00Z' },
    { id: 'u', name: 'Team User', email: 'team@example.test', role: 'operator', site: 'Sagay', active: true, chatEnabled: true, lastActive: '2026-01-01T00:00:00Z' },
  ]) },
}));

import { AdminUsersPage } from './AdminPages';

afterEach(cleanup);

it('omits chat from admin accounts while retaining the team chat control in API mode', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><AdminUsersPage /></QueryClientProvider>);
  const admins = await screen.findByRole('region', { name: 'Admin accounts table' });
  expect(within(admins).queryByRole('columnheader', { name: 'Chat' })).not.toBeInTheDocument();
  expect(within(admins).queryByText('Always enabled')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Disable chat' })).toBeInTheDocument();
});
