import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, AppState, Platform } from 'react-native';
import type { Role, Tank } from '@hydrosense/shared';
import { hatcheryLocations, tankInHatchery } from '@hydrosense/shared';
import type { HatcheryLocation } from '@hydrosense/shared';
import { api } from './services/client';
import { setMobileAccessToken, setMobileUnauthorizedHandler } from './services/client';
import { clearMobileQueryCache, queryClient } from './services/queryClient';
import { ACCESS_TOKEN_KEY, handleMobileUnauthorized, readSavedTokens, refreshMobileSession, startMobileSession, stopMobileSession } from './services/sessionRefresh';
import { hatcheryLabel } from './management';
import { unregisterAndroidPush } from './services/pushNotifications';

const SESSION_KEY = 'hydrosense.mobile.session.v1';
const VALID_ROLES: readonly Role[] = ['operator', 'manager', 'admin'];

export interface MobileUser {
  id: string;
  name: string;
  role: Role;
}

interface SessionValue {
  user: MobileUser | null;
  ready: boolean;
  signIn: (user: MobileUser, accessToken?: string, refreshToken?: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

function isMobileUser(value: unknown): value is MobileUser {
  if (typeof value !== 'object' || value === null) return false;
  if ('token' in value || Object.keys(value).some((key) => !['id', 'name', 'role'].includes(key))) return false;
  if (!('id' in value) || typeof value.id !== 'string' || value.id.trim().length === 0) return false;
  if (!('name' in value) || typeof value.name !== 'string' || value.name.trim().length === 0) return false;
  return 'role' in value && typeof value.role === 'string' && VALID_ROLES.includes(value.role as Role);
}

function isStoredSession(value: unknown): value is { version: 1; mode: 'api'; user: MobileUser } {
  if (typeof value !== 'object' || value === null) return false;
  return Object.keys(value).length === 3 &&
    'version' in value && value.version === 1 &&
    'mode' in value && value.mode === 'api' &&
    'user' in value && isMobileUser(value.user);
}

async function clearStoredSession() {
  const results = await Promise.allSettled([
    AsyncStorage.removeItem(SESSION_KEY),
    ...(Platform.OS === 'web' ? [] : [SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY)]),
  ]);
  const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failures.length) {
    throw new Error(`Could not clear all saved session data: ${failures.map((failure) => String(failure.reason)).join('; ')}`);
  }
}

export function SessionProvider({ children }: PropsWithChildren) {
  const [user, setUser] = useState<MobileUser | null>(null);
  const [ready, setReady] = useState(false);
  const endingSession = useRef(false);
  const onRenewed = useCallback(() => {
    void queryClient.invalidateQueries();
  }, []);
  const onInvalid = useCallback(() => {
    if (endingSession.current) return;
    endingSession.current = true;
    void (async () => {
      try {
        await stopMobileSession();
        setMobileAccessToken(null);
        setUser(null);
        const results = await Promise.allSettled([clearStoredSession(), clearMobileQueryCache()]);
        for (const result of results) {
          if (result.status === 'rejected') console.error('Could not clear the expired mobile session.', result.reason);
        }
        Alert.alert('Session expired', 'Please sign in again.');
      } finally {
        endingSession.current = false;
      }
    })();
  }, []);

  useEffect(() => {
    setMobileUnauthorizedHandler(() => {
      if (!endingSession.current) handleMobileUnauthorized(onInvalid);
    });
    return () => setMobileUnauthorizedHandler(null);
  }, [onInvalid]);

  useEffect(() => {
    let active = true;
    async function restoreSession() {
      try {
        if (Platform.OS === 'web') {
          await clearStoredSession();
          await clearMobileQueryCache();
          return;
        }
        const [savedUser, savedToken] = await Promise.all([
          AsyncStorage.getItem(SESSION_KEY),
          SecureStore.getItemAsync(ACCESS_TOKEN_KEY),
        ]);
        if (savedUser === null) {
          if (savedToken !== null) await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY);
          await clearMobileQueryCache();
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(savedUser);
        } catch {
          throw new Error('The saved mobile session is not valid JSON.');
        }
        if (!isStoredSession(parsed)) throw new Error('The saved mobile session has invalid user data or mode.');
        if (!savedToken) throw new Error('The saved API session has no secure access token.');
        if (!active) return;
        const tokens = readSavedTokens(savedToken);
        startMobileSession(parsed.user.id, tokens, onRenewed, onInvalid);
        setUser({ id: parsed.user.id, name: parsed.user.name.trim(), role: parsed.user.role });
      } catch (error) {
        console.error('Could not restore the mobile session; the saved session will be cleared.', error);
        setMobileAccessToken(null);
        try {
          await clearStoredSession();
        } catch (clearError) {
          console.error('Could not remove the invalid saved mobile session.', clearError);
        }
        try {
          await clearMobileQueryCache();
        } catch (clearError) {
          console.error('Could not clear the query cache for the invalid mobile session.', clearError);
        }
      } finally {
        if (active) setReady(true);
      }
    }
    void restoreSession();
    return () => { active = false; };
  }, [onInvalid, onRenewed]);

  useEffect(() => {
    if (Platform.OS === 'web' || !user) return undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshMobileSession();
    });
    return () => subscription.remove();
  }, [user?.id]);

  const signIn = useCallback(async (nextUser: MobileUser, accessToken?: string, refreshToken?: string) => {
    if (!isMobileUser(nextUser)) throw new Error('The sign-in user data is invalid.');
    if (!accessToken?.trim()) throw new Error('The API did not provide a secure access token.');
    await stopMobileSession();
    await clearMobileQueryCache();
    if (Platform.OS === 'web') {
      startMobileSession(nextUser.id, { accessToken, ...(refreshToken?.trim() ? { refreshToken } : {}) }, onRenewed, onInvalid, false);
      setUser(nextUser);
      return;
    }
    try {
      await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, refreshToken?.trim()
        ? JSON.stringify({ accessToken, refreshToken })
        : accessToken);
      await AsyncStorage.setItem(SESSION_KEY, JSON.stringify({ version: 1, mode: 'api', user: nextUser }));
    } catch (error) {
      setMobileAccessToken(null);
      try {
        await clearStoredSession();
      } catch (clearError) {
        console.error('Could not clean up an incomplete sign-in.', clearError);
      }
      console.error('Could not securely save the mobile session.', error);
      throw new Error('Could not save your sign-in on this device. Please try again.');
    }
    startMobileSession(nextUser.id, { accessToken, ...(refreshToken?.trim() ? { refreshToken } : {}) }, onRenewed, onInvalid);
    setUser(nextUser);
  }, [onInvalid, onRenewed]);

  const signOut = useCallback(async () => {
    endingSession.current = true;
    try {
      let pushFailure: unknown;
      await stopMobileSession();
      if (Platform.OS === 'android') {
        try {
          await unregisterAndroidPush();
        } catch (error) {
          pushFailure = error;
        }
      }
      setMobileAccessToken(null);
      setUser(null);
      const results = await Promise.allSettled([clearStoredSession(), clearMobileQueryCache()]);
      const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
      if (failures.length || pushFailure) {
        throw new Error(`Signed out, but cleanup was incomplete: ${[...failures.map((failure) => String(failure.reason)), ...(pushFailure ? ['could not disable push notifications on the server'] : [])].join('; ')}`);
      }
    } finally {
      endingSession.current = false;
    }
  }, []);

  const value = useMemo<SessionValue>(() => ({ user, ready, signIn, signOut }), [ready, signIn, signOut, user]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession must be used within SessionProvider.');
  return session;
}

interface TankSelection {
  tanks: Tank[];
  allTanks: Tank[];
  hatchery: string;
  setHatchery: (location: string) => void;
  locations: HatcheryLocation[];
  tankId: string;
  setTankId: (tankId: string) => void;
  isLoading: boolean;
  error: Error | null;
  refetch: () => void;
}

const TankContext = createContext<TankSelection | null>(null);

export function TankProvider({ children }: PropsWithChildren) {
  const { user, ready } = useSession();
  const query = useQuery({
    queryKey: ['tanks', user?.id],
    queryFn: () => api.listTanks(),
    enabled: ready && Boolean(user),
  });
  const allTanks = query.data ?? [];
  const [hatchery, setHatchery] = useState('all');
  useEffect(() => { setHatchery('all'); }, [user?.id]);
  const tanks = useMemo(() => allTanks.filter((tank) => tankInHatchery(tank, hatchery)), [allTanks, hatchery]);
  const [selectedId, setSelectedId] = useState('');
  const tankId = tanks.some((tank) => tank.id === selectedId) ? selectedId : tanks[0]?.id ?? '';
  const value = useMemo<TankSelection>(() => ({
    tanks,
    allTanks,
    hatchery,
    setHatchery,
    locations: hatcheryLocations(allTanks).map((location) => ({ ...location, 
    name: hatcheryLabel(location.id) })),
    tankId,
    setTankId: setSelectedId,
    isLoading: Boolean(user) && (!ready || query.isLoading),
    error: query.error instanceof Error ? query.error : query.isError ? new Error('Could not load tanks.') : null,
    refetch: () => { void query.refetch(); },
  }), [allTanks, hatchery, query.error, query.isError, query.isLoading, query.refetch, ready, tanks, tankId, user]);
  return <TankContext.Provider value={value}>{children}</TankContext.Provider>;
}

export function useTankSelection() {
  const selection = useContext(TankContext);
  if (!selection) throw new Error('useTankSelection must be used within TankProvider.');
  return selection;
}
