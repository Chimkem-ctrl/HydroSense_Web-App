import { Children, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  tanks: [{ id: 'tank-uuid', name: 'Tank 01' }],
  loading: false,
  error: null as Error | null,
  mutate: vi.fn(),
  severity: 'critical' as 'critical' | 'warning',
}));

vi.mock('react-native', () => ({ Pressable: 'Pressable', Text: 'Text', View: 'View' }));
vi.mock('lucide-react-native', () => ({ AlertTriangle: 'AlertTriangle' }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: [{ id: 'alert', tankId: 'tank-uuid', status: 'open', severity: state.severity, parameter: 'ph', value: 3, createdAt: '2026-11-29T00:00:00Z' }] }),
  useMutation: () => ({ mutate: state.mutate, isPending: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('../services/client', () => ({ api: {} }));
vi.mock('../state', () => ({
  useSession: () => ({ user: { name: 'Test User' } }),
  useTankSelection: () => ({ allTanks: state.tanks, isLoading: state.loading, error: state.error }),
}));
vi.mock('../theme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('./ui', () => ({ Button: 'Button' }));

import { CriticalAlertModal } from './CriticalAlertModal';

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...Children.toArray(node.props.children as ReactNode).flatMap(elements)];
}

beforeEach(() => {
  state.tanks = [{ id: 'tank-uuid', name: 'Tank 01' }];
  state.loading = false;
  state.error = null;
  state.severity = 'critical';
  state.mutate.mockClear();
});

describe('critical alert banner', () => {
  it('shows the tank name and keeps acknowledgement available', () => {
    const nodes = elements(CriticalAlertModal());
    const tankLine = nodes.find((node) => node.type === 'Text' && Array.isArray(node.props.children) && node.props.children.includes('Tank 01'));
    expect(tankLine).toBeDefined();
    expect(tankLine?.props.children).not.toContain('tank-uuid');
    const acknowledge = nodes.find((node) => node.props.accessibilityLabel === 'Acknowledge critical alert');
    (acknowledge?.props.onPress as () => void)();
    expect(state.mutate).toHaveBeenCalledWith('alert');
  });

  it('shows a clear fallback when the tank is unavailable', () => {
    state.tanks = [];
    expect(elements(CriticalAlertModal()).some((node) => Array.isArray(node.props.children) && node.props.children.includes('Unknown tank'))).toBe(true);
    state.error = new Error('Network error');
    expect(elements(CriticalAlertModal()).some((node) => Array.isArray(node.props.children) && node.props.children.includes('Tank unavailable'))).toBe(true);
  });

  it('also presents warnings for acknowledgement', () => {
    state.severity = 'warning';
    const acknowledge = elements(CriticalAlertModal()).find((node) => node.props.accessibilityLabel === 'Acknowledge warning alert');
    expect(acknowledge).toBeDefined();
    (acknowledge?.props.onPress as () => void)();
    expect(state.mutate).toHaveBeenCalledWith('alert');
  });
});
