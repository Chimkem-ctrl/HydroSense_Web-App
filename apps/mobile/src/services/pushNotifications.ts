import Constants, { AppOwnership } from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { registerPushDevice, unregisterPushDevice } from './client';

const TOKEN_KEY = 'hydrosense.mobile.push-token.v1';
let generation = 0;
let registration: Promise<void> | null = null;
let registeredToken: string | null = null;
const registrationListeners = new Set<() => void>();

export class PushSettingsRequiredError extends Error {
  constructor() {
    super('Enable notifications and Water-quality alerts in phone settings.');
  }
}

export class PushPermissionRequiredError extends Error {
  constructor() {
    super('Allow notifications in phone settings to receive alerts.');
  }
}

export class PushDevelopmentBuildRequiredError extends Error {
  constructor() {
    super('Android push notifications require a HydroSense development or production build, not Expo Go.');
  }
}

export function getPushErrorMessage(error: unknown): string {
  if (error instanceof PushSettingsRequiredError || error instanceof PushPermissionRequiredError ||
      error instanceof PushDevelopmentBuildRequiredError) return error.message;
  return 'Push notifications are unavailable. Check your connection and try again.';
}

export function onPushRegistered(listener: () => void): () => void {
  registrationListeners.add(listener);
  return () => { registrationListeners.delete(listener); };
}

export async function registerAndroidPush(isActive: () => boolean): Promise<void> {
  // StoreClient also includes development builds; appOwnership specifically identifies Expo Go.
  if (Constants.appOwnership === AppOwnership.Expo) {
    throw new PushDevelopmentBuildRequiredError();
  }
  const currentGeneration = generation;
  const channel = await Notifications.setNotificationChannelAsync('alerts', {
    name: 'Water-quality alerts',
    importance: Notifications.AndroidImportance.HIGH,
  });
  if (channel && channel.importance === Notifications.AndroidImportance.NONE) throw new PushSettingsRequiredError();
  let permission = await Notifications.getPermissionsAsync();
  if (permission.status !== 'granted' && permission.canAskAgain === false) throw new PushSettingsRequiredError();
  if (permission.status !== 'granted') permission = await Notifications.requestPermissionsAsync();
  if (permission.status !== 'granted') {
    if (permission.canAskAgain === false) throw new PushSettingsRequiredError();
    throw new PushPermissionRequiredError();
  }
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (typeof projectId !== 'string' || !projectId.trim()) {
    throw new Error('Push notifications require a configured Expo project ID and development build.');
  }
  let token: string;
  for (let attempt = 0; ; attempt++) {
    try {
      token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
      break;
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('SERVICE_NOT_AVAILABLE') || attempt >= 2) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
      if (!isActive() || currentGeneration !== generation) return;
    }
  }
  const previousToken = await SecureStore.getItemAsync(TOKEN_KEY);
  if (registration) await registration;
  if (!isActive() || currentGeneration !== generation) return;
  const pending = (async () => {
    await registerPushDevice(token, previousToken ?? undefined);
    registeredToken = token;
    await SecureStore.setItemAsync(TOKEN_KEY, token);
    if (isActive() && currentGeneration === generation) registrationListeners.forEach((listener) => listener());
  })();
  registration = pending;
  try {
    await pending;
  } finally {
    if (registration === pending) registration = null;
  }
}

export async function unregisterAndroidPush(): Promise<void> {
  generation++;
  if (registration) {
    try {
      await registration;
    } catch (error) {
      console.error('Push registration did not finish before sign-out:', error);
    }
  }
  const token = registeredToken ?? await SecureStore.getItemAsync(TOKEN_KEY);
  if (token) await unregisterPushDevice(token);
  registeredToken = null;
}
