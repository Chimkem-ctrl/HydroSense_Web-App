import { Children, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  values: [] as unknown[], index: 0, effectStarted: false,
  appStateListener: null as null | ((status: string) => void),
  platform: 'android', openSettings: vi.fn(), permission: vi.fn(), register: vi.fn(),
  SettingsError: class PushSettingsRequiredError extends Error {
    constructor() { super('Enable notifications and Water-quality alerts in phone settings.'); }
  },
  BuildError: class PushDevelopmentBuildRequiredError extends Error {},
}));
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = state.index++;
    if (!(index in state.values)) state.values[index] = initial;
    return [state.values[index], (value: unknown) => { state.values[index] = value; }];
  },
  useRef: (initial: unknown) => {
    const index = state.index++;
    if (!(index in state.values)) state.values[index] = { current: initial };
    return state.values[index];
  },
  useEffect: (effect: () => void) => { if (!state.effectStarted) { state.effectStarted = true; effect(); } },
}));
vi.mock('react-native', () => ({
  Text: 'Text', Platform: { get OS() { return state.platform; } },
  Linking: { openSettings: state.openSettings },
  AppState: { addEventListener: (_event: string, listener: (status: string) => void) => { state.appStateListener = listener; return { remove: vi.fn() }; } },
}));
vi.mock('expo-notifications', () => ({ getPermissionsAsync: state.permission }));
vi.mock('../services/pushNotifications', () => ({
  registerAndroidPush: state.register,
  PushSettingsRequiredError: state.SettingsError,
  PushDevelopmentBuildRequiredError: state.BuildError,
  getPushErrorMessage: (error: unknown) => error instanceof state.SettingsError
    ? error.message
    : 'Push notifications are unavailable. Check your connection and try again.',
}));
vi.mock('../theme', () => ({ useTheme: () => ({ colors: { ink: '#000', muted: '#777', border: '#c4d2e8' } }) }));
vi.mock('./ui', () => ({ Button: 'Button' }));

import { AlertPreferenceControls, DeviceMaintenanceControls } from './ProfileControls';

function elements(node: ReactNode, type: string): ReactElement<Record<string, unknown>>[] {
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [
    ...(node.type === type ? [node] : []),
    ...Children.toArray(node.props.children as ReactNode).flatMap((child) => elements(child, type)),
  ];
}

beforeEach(() => {
  state.values = []; state.index = 0; state.effectStarted = false; state.appStateListener = null; state.platform = 'android';
  state.openSettings.mockReset().mockResolvedValue(undefined);
  state.permission.mockReset().mockResolvedValue({ status: 'granted' });
  state.register.mockReset().mockResolvedValue(undefined);
});

describe('profile controls', () => {
  it('registers push notifications when the button is pressed', async () => {
    let controls = AlertPreferenceControls();
    const button = elements(controls, 'Button')[0];
    expect(button.props.label).toBe('Enable push notifications');
    (button.props.onPress as () => void)();
    await vi.waitFor(() => expect(state.register).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(state.values[1]).toBe('Push notifications are enabled for this device.'));
    state.index = 0;
    controls = AlertPreferenceControls();
    expect(elements(controls, 'Text')[0].props.children).toBe('Push notifications are enabled for this device.');
  });

  it('opens settings when required and registers after permission is enabled', async () => {
    state.register.mockRejectedValueOnce(new state.SettingsError());
    const button = elements(AlertPreferenceControls(), 'Button')[0];
    (button.props.onPress as () => void)();
    await vi.waitFor(() => expect(state.openSettings).toHaveBeenCalledOnce());
    state.appStateListener?.('active');
    await vi.waitFor(() => expect(state.register).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(state.values[1]).toBe('Push notifications are enabled for this device.'));
  });

  it('does not report success when permission remains disabled after settings', async () => {
    state.register.mockRejectedValueOnce(new state.SettingsError());
    state.permission.mockResolvedValueOnce({ status: 'denied' });
    (elements(AlertPreferenceControls(), 'Button')[0].props.onPress as () => void)();
    await vi.waitFor(() => expect(state.openSettings).toHaveBeenCalledOnce());
    state.appStateListener?.('active');
    await vi.waitFor(() => expect(state.values[1]).toBe('Enable notifications and Water-quality alerts in phone settings.'));
    expect(state.register).toHaveBeenCalledOnce();
  });

  it('reports settings and registration failures', async () => {
    state.register.mockRejectedValueOnce(new state.SettingsError());
    state.openSettings.mockRejectedValueOnce(new Error('Unavailable'));
    (elements(AlertPreferenceControls(), 'Button')[0].props.onPress as () => void)();
    await vi.waitFor(() => expect(state.values[1]).toBe('Could not open phone settings. Please open them manually.'));
  });

  it('does not show technical push errors in profile controls', async () => {
    state.register.mockRejectedValueOnce(new Error('java.io.IOException: SERVICE_NOT_AVAILABLE'));
    (elements(AlertPreferenceControls(), 'Button')[0].props.onPress as () => void)();
    await vi.waitFor(() => expect(state.values[1]).toBe('Push notifications are unavailable. Check your connection and try again.'));
  });

  it('does not offer Android push on other platforms', () => {
    state.platform = 'ios';
    expect(AlertPreferenceControls()).toBeNull();
  });

  it.each([
    ['operator', ['Request calibration']],
    ['manager', []],
    ['admin', []],
  ] as const)('shows disabled device actions for %s', (role, labels) => {
    const buttons = elements(DeviceMaintenanceControls({ role }), 'Button');
    expect(buttons.map((item) => item.props.label)).toEqual(labels);
    expect(buttons.every((item) => item.props.disabled === true)).toBe(true);
  });
});
