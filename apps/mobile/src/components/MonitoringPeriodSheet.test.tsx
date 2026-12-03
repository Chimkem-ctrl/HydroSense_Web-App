import { Children, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = state.index++;
    if (!(index in state.values)) state.values[index] = typeof initial === 'function' ? initial() : initial;
    return [state.values[index], (value: unknown) => { state.values[index] = value; }];
  },
}));
vi.mock('react-native', () => ({ Modal: 'Modal', Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', View: 'View', useWindowDimensions: () => ({ width: 390, height: 844 }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('lucide-react-native', () => ({ CalendarDays: 'CalendarDays', ChevronLeft: 'ChevronLeft', ChevronRight: 'ChevronRight' }));
vi.mock('../theme', () => ({ uiScale: { radius: { card: 20 } }, useTheme: () => ({ colors: {} }) }));
vi.mock('./ui', () => ({ Button: 'Button', CenteredModal: 'CenteredModal', primaryButtonGradient: ['#1d4ed8', '#0369a1'] }));

import { MonitoringPeriodSheet } from './MonitoringPeriodSheet';

const tank = { id: 'tank', name: 'Tank 01', site: 'Sagay', deviceId: 'HS-001', rearingStartDate: '2026-11-10' };
const apply = vi.fn();
const cancel = vi.fn();
function render(pending = false) {
  state.index = 0;
  return MonitoringPeriodSheet({ tank, pending, error: null, onCancel: cancel, onApply: apply });
}
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...Children.toArray(node.props.children as ReactNode).flatMap(elements)];
}
beforeEach(() => { state.values = []; apply.mockReset(); cancel.mockReset(); });

it('applies inclusive presets and disables saving while pending', () => {
  const chips = elements(render()).filter((item) => item.type === 'Pressable' && item.props.accessibilityRole === 'radio');
  (chips[0].props.onPress as () => void)();
  const button = elements(render()).find((item) => item.type === 'Button' && item.props.label === 'Apply');
  expect(button?.props.disabled).toBe(false);
  (button?.props.onPress as () => void)();
  expect(apply).toHaveBeenCalledWith('2026-11-10', '2026-11-16');
  expect(elements(render(true)).find((item) => item.type === 'Button' && item.props.label === 'Saving…')?.props.disabled).toBe(true);
});

it('keeps the centered editor open while a save is pending', () => {
  const modal = render(true);
  expect(modal.type).toBe('CenteredModal');
  expect(modal.props.backdropDisabled).toBe(true);
  modal.props.onRequestClose();
  expect(cancel).not.toHaveBeenCalled();
  render().props.onRequestClose();
  expect(cancel).toHaveBeenCalledOnce();
});

it('shows an error and disables Apply when the end precedes the start', () => {
  const input = elements(render()).find((item) => item.type === 'TextInput' && item.props.accessibilityLabel === 'End date');
  (input?.props.onChangeText as (value: string) => void)('2026-11-01');
  const nodes = elements(render());
  expect(nodes.some((item) => item.props.accessibilityRole === 'alert' && item.props.children === 'End date must not be before start date.')).toBe(true);
  expect(nodes.find((item) => item.type === 'Button' && item.props.label === 'Apply')?.props.disabled).toBe(true);
});

it('selects start and end dates from the calendar', () => {
  const start = elements(render()).find((item) => item.type === 'Pressable' && item.props.accessibilityLabel === '2026-11-12');
  (start?.props.onPress as () => void)();
  const end = elements(render()).find((item) => item.type === 'Pressable' && item.props.accessibilityLabel === '2026-11-20');
  (end?.props.onPress as () => void)();
  const nodes = elements(render());
  expect(nodes.some((item) => item.props.children === 'Rearing day 1 to 9 · 9 days total')).toBe(true);
  (nodes.find((item) => item.type === 'Button' && item.props.label === 'Apply')?.props.onPress as () => void)();
  expect(apply).toHaveBeenCalledWith('2026-11-12', '2026-11-20');
});
