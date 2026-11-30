import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  permission: vi.fn(),
  requestPermission: vi.fn(),
  channel: vi.fn(),
  token: vi.fn(),
  getStored: vi.fn(),
  saveStored: vi.fn(),
  register: vi.fn(),
  unregister: vi.fn(),
  constants: { appOwnership: null as string | null, executionEnvironment: 'storeClient', expoConfig: { extra: { eas: { projectId: 'test-project' } } } },
}));
vi.mock('expo-constants', () => ({ default: mocks.constants, AppOwnership: { Expo: 'expo' } }));
vi.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4, NONE: 2 },
  getPermissionsAsync: mocks.permission,
  requestPermissionsAsync: mocks.requestPermission,
  setNotificationChannelAsync: mocks.channel,
  getExpoPushTokenAsync: mocks.token,
}));
vi.mock('expo-secure-store', () => ({ getItemAsync: mocks.getStored, setItemAsync: mocks.saveStored }));
vi.mock('./client', () => ({ registerPushDevice: mocks.register, unregisterPushDevice: mocks.unregister }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.constants.appOwnership = null;
  mocks.permission.mockResolvedValue({ status: 'granted' });
  mocks.channel.mockResolvedValue({ importance: 4 });
  mocks.token.mockResolvedValue({ data: 'ExpoPushToken[mock]' });
  mocks.getStored.mockResolvedValue(null);
  mocks.saveStored.mockResolvedValue(undefined);
  mocks.register.mockResolvedValue(undefined);
  mocks.unregister.mockResolvedValue(undefined);
});

it('explains that Expo Go requires a native build without attempting channel setup', async () => {
  mocks.constants.appOwnership = 'expo';
  const { registerAndroidPush, getPushErrorMessage, PushDevelopmentBuildRequiredError } = await import('./pushNotifications');
  await expect(registerAndroidPush(() => true)).rejects.toBeInstanceOf(PushDevelopmentBuildRequiredError);
  expect(getPushErrorMessage(new PushDevelopmentBuildRequiredError())).toContain('not Expo Go');
  expect(mocks.channel).not.toHaveBeenCalled();
  expect(mocks.token).not.toHaveBeenCalled();
  expect(mocks.register).not.toHaveBeenCalled();
});

it('registers from a development build and preserves its previous token for rotation', async () => {
  mocks.getStored.mockResolvedValue('ExpoPushToken[old]');
  const { registerAndroidPush } = await import('./pushNotifications');
  await registerAndroidPush(() => true);
  expect(mocks.register).toHaveBeenCalledWith('ExpoPushToken[mock]', 'ExpoPushToken[old]');
  expect(mocks.saveStored).toHaveBeenCalledWith(expect.any(String), 'ExpoPushToken[mock]');
});

it('reports denied notification permissions without registering', async () => {
  mocks.permission.mockResolvedValue({ status: 'denied' });
  mocks.requestPermission.mockResolvedValue({ status: 'denied' });
  const { registerAndroidPush } = await import('./pushNotifications');
  await expect(registerAndroidPush(() => true)).rejects.toThrow('Allow notifications');
  expect(mocks.register).not.toHaveBeenCalled();
});

it('retries temporary push service failures before registering', async () => {
  vi.useFakeTimers();
  try {
    mocks.token.mockRejectedValueOnce(new Error('java.io.IOException: SERVICE_NOT_AVAILABLE'))
      .mockRejectedValueOnce(new Error('java.io.IOException: SERVICE_NOT_AVAILABLE'));
    const { registerAndroidPush } = await import('./pushNotifications');
    const registration = registerAndroidPush(() => true);
    await vi.runAllTimersAsync();
    await registration;
    expect(mocks.token).toHaveBeenCalledTimes(3);
    expect(mocks.register).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it('does not retry unrelated errors or expose technical errors to users', async () => {
  mocks.token.mockRejectedValue(new Error('private technical details'));
  const { registerAndroidPush, getPushErrorMessage, PushSettingsRequiredError } = await import('./pushNotifications');
  await expect(registerAndroidPush(() => true)).rejects.toThrow('private technical details');
  expect(mocks.token).toHaveBeenCalledOnce();
  expect(getPushErrorMessage(new Error('private technical details'))).toBe('Push notifications are unavailable. Check your connection and try again.');
  expect(getPushErrorMessage(new PushSettingsRequiredError())).toContain('phone settings');
});

it('reports a persistent push service failure after the retry limit', async () => {
  vi.useFakeTimers();
  try {
    mocks.token.mockRejectedValue(new Error('SERVICE_NOT_AVAILABLE'));
    const { registerAndroidPush } = await import('./pushNotifications');
    const result = expect(registerAndroidPush(() => true)).rejects.toThrow('SERVICE_NOT_AVAILABLE');
    await vi.runAllTimersAsync();
    await result;
    expect(mocks.token).toHaveBeenCalledTimes(3);
    expect(mocks.register).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('stops retrying if the user signs out', async () => {
  vi.useFakeTimers();
  try {
    mocks.token.mockRejectedValue(new Error('SERVICE_NOT_AVAILABLE'));
    const { registerAndroidPush, unregisterAndroidPush } = await import('./pushNotifications');
    const registration = registerAndroidPush(() => true);
    await vi.advanceTimersByTimeAsync(0);
    await unregisterAndroidPush();
    await vi.runAllTimersAsync();
    await registration;
    expect(mocks.token).toHaveBeenCalledOnce();
    expect(mocks.register).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('requests permission before registering when it can still be prompted', async () => {
  mocks.permission.mockResolvedValue({ status: 'undetermined', canAskAgain: true });
  mocks.requestPermission.mockResolvedValue({ status: 'granted' });
  const { registerAndroidPush } = await import('./pushNotifications');
  await registerAndroidPush(() => true);
  expect(mocks.requestPermission).toHaveBeenCalledOnce();
  expect(mocks.register).toHaveBeenCalledOnce();
});

it('requires settings for a permanently denied permission or disabled alert channel', async () => {
  const { registerAndroidPush, PushSettingsRequiredError } = await import('./pushNotifications');
  mocks.permission.mockResolvedValue({ status: 'denied', canAskAgain: false });
  await expect(registerAndroidPush(() => true)).rejects.toBeInstanceOf(PushSettingsRequiredError);
  expect(mocks.requestPermission).not.toHaveBeenCalled();
  mocks.channel.mockResolvedValue({ importance: 2 });
  await expect(registerAndroidPush(() => true)).rejects.toBeInstanceOf(PushSettingsRequiredError);
  expect(mocks.register).not.toHaveBeenCalled();
});

it('notifies listeners only after registration succeeds', async () => {
  const { registerAndroidPush, onPushRegistered } = await import('./pushNotifications');
  const listener = vi.fn();
  const unsubscribe = onPushRegistered(listener);
  await registerAndroidPush(() => true);
  expect(listener).toHaveBeenCalledOnce();
  unsubscribe();
  await registerAndroidPush(() => true);
  expect(listener).toHaveBeenCalledOnce();
});

it('waits for an in-flight registration before unregistering at sign-out', async () => {
  let finish!: () => void;
  mocks.register.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
  const { registerAndroidPush, unregisterAndroidPush } = await import('./pushNotifications');
  const registration = registerAndroidPush(() => true);
  await vi.waitFor(() => expect(mocks.register).toHaveBeenCalled());
  const signOut = unregisterAndroidPush();
  expect(mocks.unregister).not.toHaveBeenCalled();
  finish();
  await Promise.all([registration, signOut]);
  expect(mocks.unregister).toHaveBeenCalledWith('ExpoPushToken[mock]');
});

it('does not register after sign-out while permission is pending', async () => {
  let finish!: (value: { status: string }) => void;
  mocks.permission.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const { registerAndroidPush, unregisterAndroidPush } = await import('./pushNotifications');
  const registration = registerAndroidPush(() => true);
  await vi.waitFor(() => expect(mocks.permission).toHaveBeenCalled());
  await unregisterAndroidPush();
  finish({ status: 'granted' });
  await registration;
  expect(mocks.register).not.toHaveBeenCalled();
});
