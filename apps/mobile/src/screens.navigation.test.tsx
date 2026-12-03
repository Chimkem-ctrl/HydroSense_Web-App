import { Children, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { toByteArray } from 'base64-js';
import { formatManilaDateTime } from '@hydrosense/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  allTanks: [] as Array<{ id: string; name: string; site: string; deviceId: string; rearingStartDate: string }>,
  role: 'manager' as 'operator' | 'manager' | 'admin',
  values: [] as unknown[],
  index: 0,
  queries: [] as string[],
  profile: { site: 'camiguin-sagay' as string | null },
  profileError: null as Error | null,
  mutations: [] as Array<{ mutationFn: (...args: never[]) => Promise<unknown>; onSuccess?: (value: never) => Promise<void> }>,
  createTank: vi.fn(),
  createCalibrationLog: vi.fn(),
  completeCalibrationLog: vi.fn(),
  mutate: vi.fn(),
  setTankId: vi.fn(),
  setHatchery: vi.fn(),
  setQueryData: vi.fn(),
  selectedTank: null as null | { id: string; name: string; site: string; deviceId: string; rearingStartDate: string },
  additionalTanks: [] as Array<{ id: string; name: string; site: string; deviceId: string; rearingStartDate: string }>,
  hatchery: 'all',
  queryOptions: [] as Array<{ queryKey: unknown[]; queryFn: (context?: { signal: AbortSignal }) => Promise<unknown>; enabled?: boolean; refetchInterval?: number | false }>,
  queryData: {} as Record<string, unknown>,
  queryLoading: {} as Record<string, boolean>,
  responseData: {} as Record<string, Array<{ status: string; createdAt: string; createdBy: string }>>,
  responseErrors: {} as Record<string, boolean>,
  responseLoading: {} as Record<string, boolean>,
  responseQueries: [] as Array<{ queryKey: string[]; refetchInterval: (query: { state: { data?: Array<{ status: string }> } }) => number | false }>,
  refetchResponses: vi.fn(),
  listReadings: vi.fn(),
  shareAsync: vi.fn(),
  writeAsStringAsync: vi.fn(),
  nativeAlert: vi.fn((_title: string, _message: string, buttons?: Array<{ text: string; onPress?: () => void }>) => buttons?.find((button) => button.text === 'Share')?.onPress?.()),
}));
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: () => undefined,
  useMemo: (factory: () => unknown) => factory(),
  useRef: (initial: unknown) => ({ current: initial }),
  useState: (initial: unknown) => {
    const index = state.index++;
    if (!(index in state.values)) state.values[index] = typeof initial === 'function' ? initial() : initial;
    return [state.values[index], (value: unknown) => { state.values[index] = value; }];
  },
}));
vi.mock('react-native', () => ({
  Alert: { alert: state.nativeAlert }, KeyboardAvoidingView: 'KeyboardAvoidingView', Modal: 'Modal', Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text',
  TextInput: 'TextInput', View: 'View', StyleSheet: { create: (styles: object) => styles },
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock('@react-native-community/netinfo', () => ({ default: {} }));
vi.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
vi.mock('react-native-paper', () => ({ Dialog: { Title: 'DialogTitle', Content: 'DialogContent', Actions: 'DialogActions' }, Portal: 'Portal' }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@react-navigation/bottom-tabs', () => ({ useBottomTabBarHeight: () => 0 }));
vi.mock('@tanstack/react-query', () => ({
  useQueries: ({ queries }: { queries: typeof state.responseQueries }) => {
    state.responseQueries = queries;
    return queries.map(({ queryKey }) => ({
      data: state.responseData[queryKey[1]],
      isPending: Boolean(state.responseLoading[queryKey[1]]),
      isError: Boolean(state.responseErrors[queryKey[1]]),
      refetch: state.refetchResponses,
    }));
  },
  useQuery: (options: { queryKey: string[]; queryFn: (context?: { signal: AbortSignal }) => Promise<unknown>; enabled?: boolean; refetchInterval?: number | false }) => {
    const { queryKey } = options;
    state.queryOptions.push(options);
    state.queries.push(queryKey[0]);
    return queryKey[0] === 'profile'
      ? { data: state.profile, isLoading: false, isError: Boolean(state.profileError), error: state.profileError, refetch: vi.fn() }
      : { data: state.queryData[queryKey[0]] ?? [], isLoading: Boolean(state.queryLoading[queryKey[0]]), isError: false, refetch: vi.fn() };
  },
  useMutation: (options: typeof state.mutations[number]) => {
    state.mutations.push(options);
    return { mutate: state.mutate, reset: vi.fn(), isPending: false, isError: false };
  },
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: state.setQueryData }),
}));
vi.mock('lucide-react-native', () => Object.fromEntries([
  'Activity', 'AlertCircle', 'AlertTriangle', 'CalendarDays', 'CheckCircle2', 'ChevronDown', 'ChevronRight', 'ChevronUp',
  'ClipboardList', 'Clock3', 'CloudSun', 'Database', 'Droplets', 'Eye', 'FileDown', 'FileText', 'Info', 'ListFilter', 'MapPin','Maximize2', 'MessageCircle',
  'MoreHorizontal', 'Plus', 'Printer', 'Trash2', 'UserRound', 'Users', 'Waves', 'Wifi',
].map((name) => [name, name])));
vi.mock('expo-file-system/legacy', () => ({ documentDirectory: 'file://documents/', EncodingType: { Base64: 'base64' }, writeAsStringAsync: state.writeAsStringAsync }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: vi.fn(async () => true), shareAsync: state.shareAsync }));
vi.mock('./services/client', () => ({ api: { createTank: state.createTank, createCalibrationLog: state.createCalibrationLog, completeCalibrationLog: state.completeCalibrationLog, listReadings: state.listReadings }, getAccountProfile: vi.fn(), getConfiguredThreshold: (_thresholds: unknown, parameter: string) => ({ parameter }), listConfiguredThresholds: vi.fn() }));
vi.mock('./state', () => ({
  useSession: () => ({ user: { id: 'user', name: 'Test User', role: state.role } }),
  useTankSelection: () => ({ tanks: [...(state.selectedTank ? [state.selectedTank] : []), ...state.additionalTanks], tankId: state.selectedTank?.id, allTanks: state.allTanks, hatchery: state.hatchery, setHatchery: state.setHatchery, setTankId: state.setTankId, isLoading: false, error: null }),
}));
vi.mock('./theme', () => ({ authColors: { scrimBottom: '#000' }, uiScale: { radius: { pill: 999 }, spacing: [0, 4, 8, 12, 16, 20], type: { body: 14 } }, useTheme: () => ({ mode: 'dark', reduceTransparency: false, colors: { normal: '#86efac', warning: '#fcd34d', critical: '#fca5a5' } }) }));
vi.mock('./components/ui', () => ({
  Button: 'Button', CalendarFilterField: 'CalendarFilterField', Card: 'Card', CenteredModal: 'CenteredModal', Chip: 'Chip', DataRow: 'DataRow', Page: 'Page', RecordRow: 'RecordRow', RecordMetrics: 'RecordMetrics', StateMessage: 'StateMessage', Title: 'Title', primaryButtonGradient: ['#000', '#fff'],
  GlassDialog: 'GlassDialog', RedesignedContext: {}, dashboardCardStyle: () => ({}),
}));
vi.mock('./components/AlertFilters', () => ({ AlertFilters: 'AlertFilters' }));
vi.mock('./components/HatcheryPicker', () => ({ HatcheryPicker: 'HatcheryPicker' }));
vi.mock('./components/RangeBar', () => ({ RangeBar: 'RangeBar' }));
vi.mock('./components/TrendChart', () => ({ TrendChart: 'TrendChart' }));
vi.mock('./components/TrendFilters', () => ({ TrendFilters: 'TrendFilters' }));
vi.mock('./components/ActivityLogActions', () => ({ ActivityLogActions: 'ActivityLogActions' }));
vi.mock('./components/FilterDropdown', () => ({ FilterDropdown: 'FilterDropdown' }));
vi.mock('./components/ReportChoice', () => ({ ReportChoice: 'ReportChoice' }));
vi.mock('./services/reportFiles', () => ({ reportDatasetRows: () => [[]] }));

import { ActivityLogsScreen, AlertDetailScreen, AlertsScreen, CalibrationAndMaintenanceScreen, HistoryScreen, HomeScreen, MoreScreen, ReportsScreen, StatusScreen, TanksScreen, TrendsScreen } from './screens';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { MainTabParamList } from './navigation';

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...Children.toArray(node.props.children as ReactNode).flatMap(elements)];
}

const navigate = vi.fn();
const props = { navigation: { navigate }, route: { key: 'test', name: 'More' } } as unknown as BottomTabScreenProps<MainTabParamList, 'More'>;
const renderTanks = () => {
  state.index = 0;
  state.mutations = [];
  return TanksScreen(props as unknown as BottomTabScreenProps<MainTabParamList, 'Tanks'>);
};

beforeEach(() => {
  state.role = 'manager';
  state.values = [];
  state.index = 0;
  state.queries = [];
  state.mutations = [];
  state.queryOptions = [];
  state.queryData = {};
  state.queryLoading = {};
  state.responseData = {};
  state.responseErrors = {};
  state.responseLoading = {};
  state.responseQueries = [];
  state.refetchResponses.mockClear();
  state.selectedTank = null;
  state.additionalTanks = [];
  state.hatchery = 'all';
  state.allTanks = [];
  state.listReadings.mockReset();
  state.writeAsStringAsync.mockReset();
  state.shareAsync.mockReset();
  state.nativeAlert.mockClear();
  state.profile = { site: 'camiguin-sagay' };
  state.profileError = null;
  state.createTank.mockReset();
  state.createCalibrationLog.mockReset();
  state.completeCalibrationLog.mockReset();
  state.mutate.mockReset();
  state.setTankId.mockReset();
  state.setHatchery.mockReset();
  state.setQueryData.mockReset();
  navigate.mockReset();
});

it('shows completion actions only for pending calibration schedules', async () => {
  state.selectedTank = { id: 'tank', name: 'Tank 01', site: 'Sagay', deviceId: 'device', rearingStartDate: '2020-01-01' };
  state.queryData.calibrations = [
    { id: 'pending', parameter: 'ph', standard: 'Buffer', before: 6.8, after: 7, nextDue: '2020-02-01' },
    { id: 'done', parameter: 'do', standard: 'Air', before: 6, after: 7, nextDue: '2020-02-01', completedAt: '2020-03-01', completedBy: 'Technician' },
  ];
  const nodes = elements(CalibrationAndMaintenanceScreen());
  const buttons = nodes.filter((node) => node.type === 'Button' && node.props.label === 'Mark done');
  expect(buttons).toHaveLength(1);
  (buttons[0].props.onPress as () => void)();
  expect(state.mutate).toHaveBeenCalledWith('pending');
  await state.mutations[1].mutationFn('pending' as never);
  expect(state.completeCalibrationLog).toHaveBeenCalledWith('pending', 'Test User');
  expect(nodes.some((node) => node.type === 'Text' && Array.isArray(node.props.children) && node.props.children.includes(' by Technician'))).toBe(true);
});

it('places DO sensor control after the other calibration cards', () => {
  const nodes = elements(CalibrationAndMaintenanceScreen());
  const thresholds = nodes.findIndex((node) => node.type === 'Card' && node.props.title === 'Measurement Thresholds');
  const control = nodes.findIndex((node) => typeof node.type === 'function' && node.type.name === 'DoSensorControlCard');
  expect(thresholds).toBeGreaterThan(-1);
  expect(control).toBeGreaterThan(thresholds);
  const component = nodes[control];
  const card = (component.type as (props: { tankId: string }) => ReactNode)({ tankId: 'tank' });
  const cardNodes = elements(card);
  expect(cardNodes.some((node) => node.props.label === 'Salinity (PPM)' || node.props.label === 'Set salinity')).toBe(false);
  expect(cardNodes.some((node) => node.props.label === 'Zero calibration')).toBe(true);
  expect(cardNodes.some((node) => node.props.label === '100% calibration')).toBe(true);
});

it('sends mobile calibration calendar dates and rejects invalid dates', async () => {
  state.selectedTank = { id: 'tank', name: 'Tank 01', site: 'Sagay', deviceId: 'device', rearingStartDate: '2020-01-01' };
  state.values = ['ph', 'Buffer', '6.8', '7', '2026-01-01', '2026-02-01'];
  let nodes = elements(CalibrationAndMaintenanceScreen());
  (nodes.find((node) => node.type === 'Button' && node.props.label === 'Save calibration log')!.props.onPress as () => void)();
  expect(state.mutate).toHaveBeenCalledOnce();
  await state.mutations[0].mutationFn();
  expect(state.createCalibrationLog).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-01-01', nextDue: '2026-02-01' }));
  state.index = 0;
  state.mutations = [];
  state.mutate.mockClear();
  state.values[5] = '2026-02-30';
  nodes = elements(CalibrationAndMaintenanceScreen());
  (nodes.find((node) => node.type === 'Button' && node.props.label === 'Save calibration log')!.props.onPress as () => void)();
  expect(state.mutate).not.toHaveBeenCalled();
});

describe('monitoring and report views', () => {
  const tank = { id: 'tank-a', name: 'Tank Alpha', site: 'Sagay', deviceId: 'device-a', rearingStartDate: '2024-01-01' };
  const reading = { id: 'reading', tankId: tank.id, timestamp: '2024-01-01T00:00:00Z', temperature: 28, doMgL: 5, ph: 7 };
  const device = { deviceId: tank.deviceId, online: true, lastSeen: new Date().toISOString(), wifiRssi: -60, pendingSyncCount: 3, reportedFields: ['wifiRssi', 'pendingSyncCount'] };
  const alert = { id: 'alert', tankId: tank.id, parameter: 'temperature', value: 32, threshold: '30', severity: 'critical', status: 'resolved', createdAt: '2024-01-02T01:48:00Z', acknowledgedAt: '2024-01-02T02:48:00Z' };
  beforeEach(() => {
    state.selectedTank = tank;
    state.allTanks = [tank];
    state.queryData = { 'latest-reading': reading, 'configured-thresholds': [], 'device-statuses': [device], alerts: [] };
  });
  const renderHome = () => HomeScreen(props as unknown as BottomTabScreenProps<MainTabParamList, 'Home'>);
  const textValues = (nodes: ReactElement<Record<string, unknown>>[]) => nodes.filter((node) => node.type === 'Text').map((node) => node.props.children);

  it('keeps the tank selector outside the scrolling home page and selects another tank', () => {
    state.additionalTanks = [{ ...tank, id: 'tank-b', name: 'Tank Beta' }];
    const nodes = elements(renderHome());
    const picker = nodes.find((node) => typeof node.type === 'function' && node.type.name === 'TankPicker')!;
    const page = nodes.find((node) => node.type === 'Page')!;
    expect(picker.props.segmented).toBe(true);
    expect(elements(page)).not.toContain(picker);
    const pickerNodes = elements((picker.type as (props: { segmented: boolean }) => ReactNode)({ segmented: true }));
    const tabs = pickerNodes.filter((node) => node.type === 'Pressable');
    expect(tabs.map((tab) => tab.props.accessibilityState)).toEqual([{ selected: true }, { selected: false }]);
    (tabs[1].props.onPress as () => void)();
    expect(state.setTankId).toHaveBeenCalledWith('tank-b');
  });

  it.each([
    [30, '#86efac', 'Normal'],
    [32.2, '#fcd34d', 'Warning'],
    [34, '#fca5a5', 'Critical'],
  ])('matches the metric marker and badge to its status', (temperature, color, label) => {
    const readingCard = elements(renderHome()).find((node) => typeof node.type === 'function' && node.type.name === 'ReadingCard')!;
    const card = (readingCard.type as (props: Record<string, unknown>) => ReactNode)({
      ...readingCard.props, reading: { ...reading, temperature }, threshold: { parameter: 'temperature', min: 28, max: 32 }, stale: false,
    });
    const cardNodes = elements(card);
    expect(cardNodes.find((node) => node.type === 'RangeBar')?.props.markerColor).toBe(color);
    expect(cardNodes.find((node) => typeof node.type === 'function' && node.type.name === 'StatusPill')?.props).toMatchObject({ color, label });
  });

  it('shows the reference dashboard details and navigates to its actions', () => {
    state.values = [Date.parse(reading.timestamp), null];
    state.queryData['latest-reading'] = { ...reading, temperature: 30, doMgL: 6.1, ph: 8.12 };
    const nodes = elements(renderHome());
    const text = textValues(nodes);
    expect(text).toContain('Tank Alpha has readings that need attention');
    expect(text).toContain('Review the measured readings and their status below.');
    expect(text).toContain('Current Water Quality');
    expect(text).toContain('Latest measured readings for the selected tank');
    expect(text).toContain('Latest events for the selected tank');
    expect(text).toContain(tank.deviceId);
    expect(text).toEqual(expect.arrayContaining([expect.stringMatching(/^Last reading .* PHT$/)]));
    for (const [label, route] of [['Activity Logs', 'Activity'], ['View trends', 'Trends']] as const) {
      const action = nodes.find((node) => node.type === 'Pressable' && elements(node).some((child) => child.type === 'Text' && child.props.children === label))!;
      (action.props.onPress as () => void)();
      expect(navigate).toHaveBeenCalledWith(route);
    }

    state.index = 0;
    state.queryData['latest-reading'] = { ...reading, temperature: 30, doMgL: 6.1, ph: 7.9 };
    expect(textValues(elements(renderHome()))).toContain('Tank Alpha readings are within the configured ranges');
  });

  it('shows the configured range scale from the metric info button', () => {
    const readingCard = elements(renderHome()).find((node) => typeof node.type === 'function' && node.type.name === 'ReadingCard')!;
    const card = (readingCard.type as (props: Record<string, unknown>) => ReactNode)({
      ...readingCard.props, reading: { ...reading, temperature: 30 }, threshold: { parameter: 'temperature', min: 26, max: 32 }, stale: false,
    });
    const info = elements(card).find((node) => node.type === 'Pressable' && String(node.props.accessibilityLabel).startsWith('Temperature: Display scale '))!;
    (info.props.onPress as () => void)();
    expect(state.nativeAlert).toHaveBeenCalledWith('Range scale', expect.stringContaining('°C'));

    const phCard = (readingCard.type as (props: Record<string, unknown>) => ReactNode)({
      ...readingCard.props, parameter: 'ph', reading: { ...reading, ph: 8.12 }, threshold: { parameter: 'ph', min: 7.5, max: 8.3 }, stale: false,
    });
    expect(elements(phCard).some((node) => node.props.accessibilityLabel === 'pH: Display scale 7.1–8.7 pH')).toBe(true);
  });

  it('shows the tank name instead of its ID in the alert list', () => {
    state.queryData.alerts = [alert];
    const nodes = elements(AlertsScreen(props as unknown as BottomTabScreenProps<MainTabParamList, 'Alerts'>));
    const tankLine = nodes.find((node) => node.type === 'Text' && Array.isArray(node.props.children) && node.props.children.includes(tank.name));
    expect(tankLine).toBeDefined();
    expect(tankLine?.props.children).not.toContain(tank.id);
  });

  it('shows acknowledgement names only for acknowledged or resolved alerts and updates the New filter', () => {
    state.queryData.alerts = [
      { ...alert, id: 'open', status: 'open', acknowledgedBy: 'Not yet' },
      { ...alert, id: 'ack', status: 'acknowledged', acknowledgedBy: 'Alice' },
      { ...alert, id: 'resolved', status: 'resolved', acknowledgedBy: 'Bob' },
    ];
    let nodes = elements(AlertsScreen(props as unknown as BottomTabScreenProps<MainTabParamList, 'Alerts'>));
    const text = nodes.filter((node) => node.type === 'Text').map((node) => Children.toArray(node.props.children as ReactNode).join(''));
    expect(text).not.toContain('Acknowledged by Not yet');
    expect(text).toContain('Acknowledged by Alice');
    expect(text).not.toContain('Acknowledged by Bob');
    expect(text).toContain('Resolved by —');
    state.values[0] = 'open';
    state.index = 0;
    nodes = elements(AlertsScreen(props as unknown as BottomTabScreenProps<MainTabParamList, 'Alerts'>));
    expect(nodes.some((node) => node.type === 'Text' && node.props.children === 'New')).toBe(true);
    state.queryData.alerts = [{ ...alert, id: 'open', status: 'acknowledged', acknowledgedBy: 'Alice' }];
    state.index = 0;
    nodes = elements(AlertsScreen(props as unknown as BottomTabScreenProps<MainTabParamList, 'Alerts'>));
    expect(nodes.some((node) => node.props.message === 'No alerts match these filters.')).toBe(true);
    expect(state.queryOptions.find((option) => option.queryKey[0] === 'alerts')?.refetchInterval).toBe(5000);
  });

  it('shows cumulative timestamps and the resolver from response history', () => {
    state.queryData.alerts = [
      { ...alert, id: 'open', status: 'open' },
      { ...alert, id: 'ack', status: 'acknowledged', acknowledgedBy: 'Alice' },
      { ...alert, id: 'resolved', status: 'resolved', acknowledgedBy: 'Alice', acknowledgedAt: '2024-01-02T03:48:00Z' },
    ];
    state.responseData.resolved = [
      { status: 'acknowledged', createdAt: '2024-01-02T02:48:00Z', createdBy: 'Alice' },
      { status: 'resolved', createdAt: '2024-01-02T03:48:00Z', createdBy: 'Bob' },
    ];
    const nodes = elements(AlertsScreen(props as unknown as BottomTabScreenProps<MainTabParamList, 'Alerts'>));
    const text = nodes.filter((node) => node.type === 'Text').map((node) => Children.toArray(node.props.children as ReactNode).join(''));
    expect(text.filter((value) => value.startsWith('Alert raised: '))).toHaveLength(3);
    expect(text.filter((value) => value.startsWith('Acknowledged: '))).toHaveLength(2);
    expect(text).toContain(`Acknowledged: ${formatManilaDateTime('2024-01-02T02:48:00Z')} PHT`);
    expect(text).toContain(`Resolved: ${formatManilaDateTime('2024-01-02T03:48:00Z')} PHT`);
    expect(text).toContain('Acknowledged by Alice');
    expect(text).toContain('Resolved by Bob');
    expect(state.responseQueries).toEqual([expect.objectContaining({ queryKey: ['alert-responses', 'resolved'] })]);
    const interval = state.responseQueries[0].refetchInterval;
    expect(interval({ state: { data: [] } })).toBe(5000);
    expect(interval({ state: { data: state.responseData.resolved } })).toBe(false);
  });

  it('reports and retries unavailable resolution history without naming the acknowledger', () => {
    state.queryData.alerts = [{ ...alert, id: 'resolved', status: 'resolved', acknowledgedBy: 'Alice' }];
    state.responseErrors.resolved = true;
    const nodes = elements(AlertsScreen(props as unknown as BottomTabScreenProps<MainTabParamList, 'Alerts'>));
    const text = nodes.filter((node) => node.type === 'Text').map((node) => Children.toArray(node.props.children as ReactNode).join(''));
    expect(text).toContain('Resolved: Unavailable');
    expect(text).toContain('Resolved by Unavailable');
    expect(text).not.toContain('Resolved by Alice');
    const retry = nodes.find((node) => node.type === 'Button' && node.props.label === 'Retry response history')!;
    (retry.props.onPress as () => void)();
    expect(state.refetchResponses).toHaveBeenCalledOnce();
  });

  it('does not show ESP32 setup on Home', () => {
    state.queryData['latest-reading'] = null;
    const nodes = elements(renderHome());
    const cards = nodes.filter((node) => node.type === 'Card');
    expect(cards.map((node) => node.props.title).filter(Boolean)).toEqual(['Device Connection', 'Recent Alerts']);
  });

  it('submits a hatchery-wide weather event from the activity form', () => {
    let nodes = elements(ActivityLogsScreen());
    const actions = nodes.find((node) => node.type === 'ActivityLogActions')!;
    (actions.props.onOpen as (kind: string) => void)('ENVIRONMENT');
    state.index = 0;
    nodes = elements(ActivityLogsScreen());
    const notes = nodes.find((node) => node.type === 'TextInput' && node.props.accessibilityLabel === 'Notes')!;
    (notes.props.onChangeText as (value: string) => void)('Heavy rainfall observed');
    state.index = 0;
    nodes = elements(ActivityLogsScreen());
    const save = nodes.find((node) => node.type === 'Pressable' && elements(node).some((child) => child.type === 'Text' && child.props.children === 'Save entry'))!;
    expect(save.props.disabled).toBe(false);
    (save.props.onPress as () => void)();
    expect(state.mutate).toHaveBeenCalledWith(expect.objectContaining({
      tankId: 'hatchery', hatcheryId: 'camiguin-sagay', kind: 'ENVIRONMENT', type: 'Rainfall', notes: 'Heavy rainfall observed',
    }));
  });

  it('filters activity records and CSV by selected tank while retaining its hatchery-wide events', async () => {
    const second = { ...tank, id: 'tank-b', name: 'Tank Beta' };
    const otherSite = { ...tank, id: 'tank-c', name: 'Tank Gamma', site: 'Benoni' };
    state.role = 'admin';
    state.allTanks = [tank, second, otherSite];
    state.additionalTanks = [second, otherSite];
    const common = { kind: 'OPERATION', occurredAt: '2026-01-01T00:00:00Z', operator: 'Operator', notes: '' };
    state.queryData['activity-logs'] = [
      { ...common, id: 'a', tankId: tank.id, type: 'Alpha operation' },
      { ...common, id: 'b', tankId: second.id, type: 'Beta operation' },
      { ...common, id: 'c', tankId: otherSite.id, type: 'Gamma operation' },
      { ...common, id: 's', tankId: 'hatchery', hatcheryId: 'camiguin-sagay', type: 'Sagay event' },
      { ...common, id: 'n', tankId: 'hatchery', hatcheryId: 'camiguin-benoni', type: 'Benoni event' },
      { ...common, id: 'legacy', tankId: 'hatchery', type: 'Legacy event' },
    ];
    let nodes = elements(ActivityLogsScreen());
    let texts = textValues(nodes);
    expect(texts).toContain('Alpha operation');
    expect(texts).toContain('Sagay event');
    expect(texts).toContain('Legacy event');
    expect(texts).not.toContain('Beta operation');
    expect(texts).not.toContain('Benoni event');

    state.selectedTank = second;
    state.index = 0;
    nodes = elements(ActivityLogsScreen());
    texts = textValues(nodes);
    expect(texts).toContain('Beta operation');
    expect(texts).toContain('Sagay event');
    expect(texts).not.toContain('Alpha operation');
    expect(texts).not.toContain('Gamma operation');
    expect(texts).not.toContain('Benoni event');
    (nodes.find((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'Share CSV')!.props.onPress as () => void)();
    await vi.waitFor(() => expect(state.shareAsync).toHaveBeenCalledOnce());
    const csv = new TextDecoder().decode(toByteArray(state.writeAsStringAsync.mock.calls[0][1] as string));
    expect(csv).toContain('"Hatchery","Timestamp (PHT)","Tank/scope","Kind"');
    expect(state.writeAsStringAsync.mock.calls[0][0]).toMatch(/hydrosense-activity-logs-\d+\.csv$/);
    expect(state.shareAsync.mock.calls[0][0]).toBe(state.writeAsStringAsync.mock.calls[0][0]);
    expect(csv).toContain('Beta operation');
    expect(csv).toContain('Sagay event');
    expect(csv).not.toContain('Alpha operation');
    expect(csv).not.toContain('Benoni event');

    state.selectedTank = otherSite;
    state.hatchery = 'camiguin-benoni';
    state.index = 0;
    texts = textValues(elements(ActivityLogsScreen()));
    expect(texts).toContain('Gamma operation');
    expect(texts).toContain('Benoni event');
    expect(texts).not.toContain('Sagay event');
    expect(texts).not.toContain('Legacy event');

    state.selectedTank = null;
    state.index = 0;
    texts = textValues(elements(ActivityLogsScreen()));
    expect(texts).toContain('Benoni event');
    expect(texts).not.toContain('Gamma operation');
    expect(texts).not.toContain('Sagay event');
  });

  it('distinguishes an unavailable SD card from an empty sync queue', () => {
    state.queryData['device-statuses'] = [{ ...device, reportedFields: ['wifiRssi'], storageAvailable: false }];
    const connection = elements(renderHome()).find((node) => node.type === 'Card' && node.props.title === 'Device Connection')!;
    const rows = elements(connection).filter((node) => node.type === 'DataRow');
    expect(rows.find((node) => node.props.label === 'Wi-Fi')?.props.value).toBe('-60 dBm');
    expect(rows.find((node) => node.props.label === 'Pending sync')?.props.value).toBe('SD unavailable');
  });

  it('shows stale or invalid banners directly after the selector and default device telemetry', () => {
    state.values = [Date.parse('2024-01-02T00:00:00Z'), null];
    state.queryData['device-statuses'] = [{ ...device, lastSeen: '2024-01-02T00:00:00Z' }];
    let screen = elements(renderHome());
    expect(textValues(screen)).toContain('Reading status unavailable while offline');
    expect(textValues(screen)).toContain('Last reading 24 h ago.');
    expect(screen.filter((node) => node.type === 'Card').map((node) => node.props.title)).not.toContain('Last Update');
    const connection = screen.find((node) => node.type === 'Card' && node.props.title === 'Device Connection')!;
    expect(elements(connection).filter((node) => node.type === 'DataRow').map((node) => [node.props.label, node.props.value])).toEqual([
      ['Connection', 'Online'], ['Wi-Fi', '-60 dBm'], ['Last report', expect.stringContaining('PHT')], ['Pending sync', '3'],
    ]);
    state.index = 0;
    state.values = [Date.parse(reading.timestamp), null];
    state.queryData['latest-reading'] = { ...reading, ph: 20 };
    screen = elements(renderHome());
    expect(textValues(screen)).toContain('Check probe: invalid sensor reading');
    state.index = 0;
    state.queryData['latest-reading'] = reading;
    expect(textValues(elements(renderHome()))).not.toContain('Check probe: invalid sensor reading');
  });

  it('does not show old Wi-Fi signal for an offline device', () => {
    state.queryData['device-statuses'] = [{ ...device, online: false }];
    const connection = elements(renderHome()).find((node) => node.type === 'Card' && node.props.title === 'Device Connection')!;
    const rows = elements(connection).filter((node) => node.type === 'DataRow');
    expect(rows.find((node) => node.props.label === 'Wi-Fi')?.props.value).toBe('Unavailable');
  });

  it('shows the latest four tank alerts and navigates to all alerts', () => {
    state.queryData.alerts = [0, 1, 2, 3, 4].map((index) => ({ ...alert, id: `${index}`, createdAt: `2024-01-0${index + 1}T00:00:00Z` }));
    const card = elements(renderHome()).find((node) => node.type === 'Card' && node.props.title === 'Recent Alerts')!;
    expect(elements(card).filter((node) => typeof node.type === 'function' && node.type.name === 'SeverityBadge')).toHaveLength(4);
    expect(elements(card).filter((node) => node.type === 'Text' && Array.isArray(node.props.children) && node.props.children.slice(0, 4).join('') === 'Temperature · 32 · ')).toHaveLength(4);
    expect(elements(card).filter((node) => node.type === 'Text' && node.props.children === '30')).toHaveLength(4);
    const action = card.props.action as ReactElement<{ onPress: () => void }>;
    action.props.onPress();
    expect(navigate).toHaveBeenCalledWith('Alerts');
    state.index = 0;
    state.queryData.alerts = [];
    expect(elements(renderHome()).some((node) => node.type === 'StateMessage' && node.props.message === 'No alerts are recorded for this tank.')).toBe(true);
  });

  it('lists tanks with no device status and totals only reported pending counts', () => {
    state.additionalTanks = [{ ...tank, id: 'tank-b', name: 'Tank Beta', deviceId: '' }];
    const screen = elements(StatusScreen());
    const overview = screen.find((node) => node.type === 'Card' && node.props.title === 'Overview')!;
    expect(elements(overview).find((node) => node.type === 'DataRow' && node.props.label === 'Pending offline records')?.props.value).toBe('3');
    const missing = screen.find((node) => node.type === 'Card' && node.props.title === 'Tank Beta')!;
    expect(elements(missing).filter((node) => node.type === 'DataRow').map((node) => node.props.value)).toEqual(['No device assigned', 'Never reported', 'Unavailable', 'Unavailable']);
  });

  it('shows tank names, timeline response timestamps and notes in alert details', () => {
    state.queryData['alert-detail'] = alert;
    state.queryData['alert-responses'] = [{ id: 'response', status: 'resolved', createdAt: '2024-01-02T03:48:00Z', createdBy: 'User', note: 'Checked probe' }];
    const screen = elements(AlertDetailScreen({ route: { params: { alertId: 'alert' } } } as never));
    const text = textValues(screen);
    expect(text).toContain('Tank Alpha');
    expect(text).toContain('Jan 2, 2024 · 09:48 PHT');
    expect(text).toContain('Jan 2, 2024 · 11:48 PHT');
    expect(text).toContain('Checked probe');
    state.index = 0;
    state.allTanks = [];
    expect(textValues(elements(AlertDetailScreen({ route: { params: { alertId: 'alert' } } } as never)))).toContain('Unknown tank');
  });

  it('keeps a selectable report ID stable across preview updates and shows the tank site', () => {
    state.queryData['report-preview'] = { readings: [], alerts: [], thresholds: [], activityLogs: [], calibrationLogs: [], validationRows: [] };
    let screen = elements(ReportsScreen());
    const id = screen.find((node) => node.type === 'Text' && node.props.selectable);
    expect(id?.props.children).toMatch(/^RPT-\d{8}-[A-HJ-NP-Z2-9]{6}$/);
    expect(textValues(screen)).toContain('Tank Alpha');
    expect(textValues(screen)).toContain('Camiguin, Sagay Multispecies Hatchery');
    state.index = 0;
    state.values[2] = '2024-01-01';
    screen = elements(ReportsScreen());
    expect(screen.find((node) => node.type === 'Text' && node.props.selectable)?.props.children).toBe(id?.props.children);
  });

  it('applies selected report tanks, dates and sections to the preview', () => {
    const otherTank = { ...tank, id: 'tank-b', name: 'Tank Beta' };
    state.additionalTanks = [otherTank];
    state.values[0] = ['tank-b'];
    state.values[2] = '2024-01-02';
    state.values[3] = '2024-01-02';
    state.values[4] = ['raw-readings'];
    state.queryData['report-preview'] = {
      readings: [
        { ...reading, id: 'a', tankId: tank.id, timestamp: '2024-01-02T01:00:00Z' },
        { ...reading, id: 'b', tankId: otherTank.id, timestamp: '2024-01-02T01:00:00Z' },
        { ...reading, id: 'old', tankId: otherTank.id, timestamp: '2023-12-01T01:00:00Z' },
      ],
      alerts: [], thresholds: [], activityLogs: [], calibrationLogs: [], validationRows: [],
    };
    const nodes = elements(ReportsScreen());
    const preview = state.queryOptions.find((query) => query.queryKey[0] === 'report-preview');
    expect(preview?.queryKey).toEqual(['report-preview', 'user', 'manager', ['tank-b'], '2024-01-02', '2024-01-02']);
    expect(preview?.refetchInterval).toBe(false);
    expect(nodes.filter((node) => node.type === 'RecordRow').map((node) => node.props.caption)).toEqual(['Tank Beta']);
    expect(nodes.some((node) => node.type === 'Card' && node.props.title === 'Readings in Range')).toBe(false);
  });
});

describe('trends and history readings', () => {
  const reading = { id: 'r1', tankId: 'tank-a', timestamp: '2024-01-02T00:00:00+08:00', temperature: 28, doMgL: 5, ph: 7 };
  beforeEach(() => {
    state.selectedTank = { id: 'tank-a', name: 'Tank A', site: 'site', deviceId: 'device', rearingStartDate: '2024-01-01' };
    state.queryData = { 'mobile-trends': { rows: [reading], truncated: false }, history: { rows: [reading], truncated: false }, 'mobile-trend-alerts': [], 'configured-thresholds': [] };
  });

  it('uses the paginated loader and both range boundaries in trend and history queries', async () => {
    state.listReadings.mockResolvedValue([reading]);
    TrendsScreen();
    const trends = state.queryOptions.find((query) => query.queryKey[0] === 'mobile-trends')!;
    expect(trends.queryKey).toHaveLength(4);
    await trends.queryFn({ signal: new AbortController().signal });
    expect(trends.refetchInterval).toBe(false);
    expect(state.listReadings).toHaveBeenLastCalledWith(expect.objectContaining({ tankId: 'tank-a', from: trends.queryKey[2], to: trends.queryKey[3], limit: 1000 }), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    state.index = 0;
    state.values = [];
    HistoryScreen();
    const history = state.queryOptions.find((query) => query.queryKey[0] === 'history')!;
    await history.queryFn({ signal: new AbortController().signal });
    expect(history.refetchInterval).toBe(false);
    expect(state.listReadings).toHaveBeenLastCalledWith(expect.objectContaining({ tankId: 'tank-a', to: `${history.queryKey[3]}T23:59:59.999+08:00`, limit: 1000 }), expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('shows recent history while the remaining pages are loading', async () => {
    const page = Array.from({ length: 1000 }, (_, index) => ({ ...reading, id: `row-${index}` }));
    let finishPage: ((rows: typeof page) => void) | undefined;
    state.listReadings.mockResolvedValueOnce(page).mockImplementationOnce(() => new Promise((resolve) => { finishPage = resolve; }));
    delete state.queryData.history;
    state.queryLoading.history = true;
    HistoryScreen();
    const history = state.queryOptions.find((query) => query.queryKey[0] === 'history')!;
    const request = history.queryFn({ signal: new AbortController().signal });
    await Promise.resolve();
    await Promise.resolve();
    state.index = 0;
    const nodes = elements(HistoryScreen());
    expect(nodes.some((item) => item.type === 'StateMessage' && item.props.message === 'Showing recent readings while the rest load…')).toBe(true);
    expect(nodes.filter((item) => item.type === 'RecordRow')).toHaveLength(5);
    finishPage?.([]);
    await request;
  });

  it('rejects invalid custom dates and exposes the bounded fields', () => {
    state.values = [0, '2026-02-30', '2026-03-01'];
    const screen = elements(TrendsScreen());
    expect(state.queryOptions.find((query) => query.queryKey[0] === 'mobile-trends')?.enabled).toBe(false);
    expect(screen.some((item) => item.type === 'StateMessage' && String(item.props.message).includes('valid dates'))).toBe(true);
  });

  it('shares the selected readings as CSV and warns instead of exporting incomplete data', async () => {
    const filters = elements(TrendsScreen()).find((item) => item.type === 'TrendFilters')!;
    const action = filters.props.action as ReactElement<{ onPress: () => void; disabled: boolean; accessibilityLabel: string }>;
    expect(action.props.accessibilityLabel).toBe('Export CSV');
    expect(action.props.disabled).toBe(false);
    action.props.onPress();
    state.index = 0;
    const choices = elements(TrendsScreen());
    expect(choices.find((item) => item.type === 'GlassDialog' && item.props.visible === true)).toBeDefined();
    (choices.find((item) => item.type === 'Button' && item.props.label === 'DO (mg/L)')!.props.onPress as () => void)();
    await vi.waitFor(() => expect(state.shareAsync).toHaveBeenCalledOnce());
    const encoded = state.writeAsStringAsync.mock.calls[0][1] as string;
    const csv = new TextDecoder().decode(toByteArray(encoded));
    expect(csv).toContain('"Hatchery","Timestamp (PHT)","Tank","DO (mg/L)","Quality note"');
    expect(csv).toContain('"site"');
    expect(state.writeAsStringAsync.mock.calls[0][0]).toMatch(/hydrosense-do-trends-\d+\.csv$/);
    state.index = 0;
    state.queryData['mobile-trends'] = { rows: [reading], truncated: true };
    const screen = elements(TrendsScreen());
    expect(screen.some((item) => item.type === 'Text' && String(item.props.children).includes('incomplete'))).toBe(true);
    const disabledAction = screen.find((item) => item.type === 'TrendFilters')!.props.action as ReactElement<{ disabled: boolean }>;
    expect(disabledAction.props.disabled).toBe(true);
  });

  it('displays the expanded statistics and the four trend summaries', () => {
    state.values = [0, '2024-01-01', '2024-01-03', 'do', false];
    state.queryData['mobile-trend-alerts'] = [
      { createdAt: '2024-01-02T22:00:00+08:00', severity: 'warning' },
      { createdAt: '2024-01-02T23:00:00+08:00', severity: 'critical' },
      { createdAt: '2024-01-04T00:00:00+08:00', severity: 'critical' },
    ];
    const screen = elements(TrendsScreen());
    const titles = screen.filter((item) => item.type === 'Card').map((item) => item.props.title);
    expect(titles).toEqual(expect.arrayContaining(['Range Statistics', 'Overnight vs Daytime', 'Rearing Day View', 'Alert Frequency']));
    expect(titles.indexOf('Range Statistics')).toBeLessThan(titles.indexOf('Temperature · °C'));
    const charts = screen.filter((item) => item.type === 'TrendChart');
    expect(charts.map((chart) => (chart.props.parameter as { key: string }).key)).toEqual(['temperature', 'do', 'ph', 'do']);
    expect(charts[3].props.expanded).toBe(true);
    const text = screen.filter((item) => item.type === 'Text').map((item) => item.props.children);
    expect(text).toContain('Latest valid');
    expect(text).toContain('Longest excursion (h)');
    expect(text).toContain('Missing samples');
    expect(text.some((item) => Array.isArray(item) && item.join('').includes('1 warning · 1 critical'))).toBe(true);
  });

  it('keeps the history count, rows and load-more control inside the readings card', () => {
    state.queryData.history = { rows: Array.from({ length: 7 }, (_, index) => ({ ...reading, id: String(index) })), truncated: false };
    const card = elements(HistoryScreen()).find((item) => item.type === 'Card' && item.props.title === 'Readings')!;
    const content = elements(card);
    expect(content.some((item) => item.type === 'Text' && Array.isArray(item.props.children) && item.props.children.join('') === '7 readings')).toBe(true);
    expect(content.filter((item) => item.type === 'RecordRow')).toHaveLength(5);
    expect(content.some((item) => item.type === 'Button' && item.props.label === 'Load more')).toBe(true);
  });

  it('shows only the selected measurement in historical readings', () => {
    state.values[1] = 'ph';
    const screen = elements(HistoryScreen());
    const metrics = screen.find((item) => item.type === 'RecordMetrics');
    expect(metrics?.props.items).toEqual([{ label: 'pH', value: '7.00' }]);
  });

  it('does not request historical readings for invalid dates', () => {
    state.values[4] = '2026-02-30';
    const screen = elements(HistoryScreen());
    expect(state.queryOptions.find((query) => query.queryKey[0] === 'history')?.enabled).toBe(false);
    expect(screen.some((item) => item.type === 'StateMessage' && item.props.message === 'Enter a valid start and end date.')).toBe(true);
  });
});

describe('mobile navigation', () => {
  it.each(['operator', 'manager', 'admin'] as const)('shows only permitted management destinations for %s', (role) => {
    state.role = role;
    const screen = elements(MoreScreen(props));
    const users = screen.find((item) => item.type === 'Pressable' && elements(item).some((child) => child.type === 'Text' && child.props.children === 'Users & Roles'));
    const audit = screen.find((item) => item.type === 'Pressable' && elements(item).some((child) => child.type === 'Text' && child.props.children === 'Audit & System Logs'));
    expect(screen.some((item) => item.type === 'Text' && item.props.children === 'Validation')).toBe(false);
    expect(Boolean(users)).toBe(role !== 'operator');
    expect(Boolean(audit)).toBe(role === 'admin');
    if (users) {
      (users.props.onPress as () => void)();
      expect(navigate).toHaveBeenCalledWith('Users');
    }
    if (audit) {
      (audit.props.onPress as () => void)();
      expect(navigate).toHaveBeenCalledWith('AuditLogs');
    }
  });

  it('does not load or display pending requests on alerts', () => {
    state.role = 'admin';
    const screen = elements(AlertsScreen(props as unknown as BottomTabScreenProps<MainTabParamList, 'Alerts'>));
    expect(state.queries).not.toContain('pending-accounts');
    expect(screen.some((item) => item.type === 'Card' && item.props.title === 'Account Requests')).toBe(false);
  });
});

describe('tank registration', () => {
  beforeEach(() => {
    state.queryData['hardware-inventory'] = [{ deviceId: 'HS-1', name: 'Sensor 1', available: true }];
  });

  it.each(['operator', 'manager', 'admin'] as const)('offers monitoring period editing for every tank to %s', (role) => {
    state.role = role;
    state.selectedTank = { id: 'one', name: 'Tank 01', site: 'Sagay', deviceId: 'HS-001', rearingStartDate: '2026-11-10' };
    state.additionalTanks = [{ id: 'two', name: 'Tank 02', site: 'Sagay', deviceId: 'HS-002', rearingStartDate: '2026-11-10' }];
    const cards = elements(renderTanks()).filter((item) => typeof item.type === 'function' && item.type.name === 'TankSummaryCard');
    expect(cards).toHaveLength(2);
    expect(cards.every((card) => typeof card.props.onEditPeriod === 'function')).toBe(true);
    (cards[1].props.onEditPeriod as () => void)();
    const sheet = elements(renderTanks()).find((item) => typeof item.type === 'function' && item.type.name === 'MonitoringPeriodSheet');
    expect(sheet?.props.tank).toEqual(state.additionalTanks[0]);
  });

  it('keeps the monitoring period read-only for an unrecognized role', () => {
    state.role = 'viewer' as typeof state.role;
    state.selectedTank = { id: 'one', name: 'Tank 01', site: 'Sagay', deviceId: 'HS-001', rearingStartDate: '2026-11-10' };
    const card = elements(renderTanks()).find((item) => typeof item.type === 'function' && item.type.name === 'TankSummaryCard');
    expect(card?.props.onEditPeriod).toBeUndefined();
  });
  it.each(['manager', 'admin'] as const)('opens the registration form for %s', (role) => {
    state.role = role;
    const open = elements(renderTanks()).find((item) => item.type === 'Button' && item.props.label === 'Register tank');
    (open?.props.onPress as () => void)();
    const modal = elements(renderTanks()).find((item) => item.type === 'CenteredModal');
    expect(modal?.props.visible).toBe(true);
  });

  it('does not offer tank registration to operators', () => {
    state.role = 'operator';
    const buttons = elements(renderTanks()).filter((item) => item.type === 'Button' && item.props.label === 'Register tank');
    expect(buttons).toHaveLength(1);
    expect(elements(renderTanks()).find((item) => item.type === 'CenteredModal')?.props.visible).toBe(false);
  });

  it('only offers unassigned hardware and rejects an unavailable device', async () => {
    state.queryData['hardware-inventory'] = [
      { deviceId: 'HS-1', name: 'Sensor 1', available: true },
      { deviceId: 'HS-2', name: 'Sensor 2', available: false },
    ];
    state.values = [true, 'Tank 1', '', '2026-01-02', 'HS-2', null];
    const dropdown = elements(renderTanks()).find((item) => item.type === 'FilterDropdown' && item.props.label === 'Hardware');
    expect(dropdown?.props.options).toEqual([{ value: 'HS-1', label: 'Sensor 1' }]);
    await expect(state.mutations[0].mutationFn()).rejects.toThrow('Select available registered hardware');
    expect(state.createTank).not.toHaveBeenCalled();
  });

  it('uses the manager’s assigned hatchery when submitting and selects the created tank', async () => {
    state.values = [true, '  Tank 1 ', '', '2026-01-02', ' HS-1 ', null];
    renderTanks();
    state.createTank.mockResolvedValue({ id: 'new-tank', site: 'camiguin-sagay' });
    const tank = await state.mutations[0].mutationFn();
    expect(state.createTank).toHaveBeenCalledWith({ name: 'Tank 1', site: 'camiguin-sagay', rearingStartDate: '2026-01-02', deviceId: 'HS-1' }, 'Test User');
    await state.mutations[0].onSuccess?.(tank as never);
    expect(state.setTankId).toHaveBeenCalledWith('new-tank');
    expect(state.setHatchery).toHaveBeenCalledWith('camiguin-sagay');
    expect(state.values[0]).toBe(false);
    expect(state.setQueryData).toHaveBeenCalledWith(['tanks', 'user'], expect.any(Function));
  });

  it('requires an assigned hatchery for managers and accepts an administrator-entered site', async () => {
    state.values = [true, 'Tank 1', 'Benoni', '2026-01-02', 'HS-1', null];
    state.profile.site = null;
    renderTanks();
    await expect(state.mutations[0].mutationFn()).rejects.toThrow('no assigned hatchery');
    state.role = 'admin';
    renderTanks();
    await state.mutations[0].mutationFn();
    expect(state.createTank).toHaveBeenCalledWith(expect.objectContaining({ site: 'Benoni' }), 'Test User');
  });

  it('shows profile errors and disables submission until the hatchery can be loaded', () => {
    state.values = [true];
    state.profileError = new Error('Offline');
    const screen = elements(renderTanks());
    expect(screen.some((item) => item.type === 'StateMessage' && String(item.props.message).includes('Offline'))).toBe(true);
    const submit = screen.filter((item) => item.type === 'Button' && item.props.label === 'Register tank')[1];
    expect(submit.props.disabled).toBe(true);
  });

  it('rejects invalid dates without sending a registration request', async () => {
    state.values = [true, 'Tank 1', '', '2026-02-30', 'HS-1', null];
    renderTanks();
    await expect(state.mutations[0].mutationFn()).rejects.toThrow('valid rearing start date');
    expect(state.createTank).not.toHaveBeenCalled();
  });
});
