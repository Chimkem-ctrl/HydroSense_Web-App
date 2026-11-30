import { toByteArray } from 'base64-js';
import * as SecureStore from 'expo-secure-store';
import { API_KEY, setMobileAccessToken, supabaseUrl } from './client';

export const ACCESS_TOKEN_KEY = 'hydrosense.mobile.access-token.v1';

export type SavedTokens = { accessToken: string; refreshToken?: string };

type ActiveSession = SavedTokens & {
  userId: string;
  onRenewed: () => void;
  onInvalid: () => void;
  persistTokens: boolean;
  pendingPersistence?: boolean;
  lastUnauthorizedRefresh?: number;
  unauthorizedToken?: string;
};

let active: ActiveSession | null = null;
let pending: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

export function readSavedTokens(value: string): SavedTokens {
  if (!value.startsWith('{')) return { accessToken: value };
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== 'object' || parsed === null || !('accessToken' in parsed) ||
      typeof parsed.accessToken !== 'string' || !parsed.accessToken.trim() ||
      !('refreshToken' in parsed) || typeof parsed.refreshToken !== 'string' || !parsed.refreshToken.trim()) {
    throw new Error('The saved secure session is invalid.');
  }
  return { accessToken: parsed.accessToken, refreshToken: parsed.refreshToken };
}

function expiry(token: string, userId: string): number | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const encoded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = toByteArray(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '='));
    const payload: unknown = JSON.parse(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
    if (typeof payload !== 'object' || payload === null || !('sub' in payload) || payload.sub !== userId ||
        !('exp' in payload) || typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return null;
    return payload.exp * 1000;
  } catch {
    return null;
  }
}

class InvalidRefreshError extends Error {}

async function renew(session: ActiveSession): Promise<void> {
  if (!session.refreshToken) return;
  if (!supabaseUrl || !API_KEY) throw new Error('Session renewal is not configured.');
  const response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: session.refreshToken }),
  });
  if (active !== session) return;
  if ([400, 401, 403].includes(response.status)) throw new InvalidRefreshError('Session renewal was rejected.');
  if (!response.ok) throw new Error(`Session renewal failed (HTTP ${response.status}).`);
  const result: unknown = await response.json();
  if (typeof result !== 'object' || result === null || !('access_token' in result) ||
      typeof result.access_token !== 'string' || !('refresh_token' in result) ||
      typeof result.refresh_token !== 'string' || !result.refresh_token.trim()) {
    throw new Error('The session renewal response is invalid.');
  }
  const expiresAt = expiry(result.access_token, session.userId);
  if (expiresAt === null || expiresAt <= Date.now()) throw new Error('The renewed session is invalid or expired.');
  if (active !== session) return;
  const nextTokens = { accessToken: result.access_token, refreshToken: result.refresh_token };
  session.accessToken = nextTokens.accessToken;
  session.refreshToken = nextTokens.refreshToken;
  session.pendingPersistence = session.persistTokens;
  setMobileAccessToken(nextTokens.accessToken);
  session.onRenewed();
  if (session.persistTokens) await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, JSON.stringify(nextTokens));
  if (active !== session) return;
  session.pendingPersistence = false;
}

function schedule(session: ActiveSession, retry = false) {
  if (timer !== undefined) clearTimeout(timer);
  if (active !== session || !session.refreshToken) return;
  const expiresAt = expiry(session.accessToken, session.userId);
  if (expiresAt === null) {
    console.error('Cannot schedule renewal for an invalid access token.');
    return;
  }
  const delay = retry ? 15_000 : Math.min(Math.max(0, expiresAt - Date.now() - 60_000), 2_147_483_647);
  timer = setTimeout(() => { void refreshMobileSession(); }, delay);
}

export function startMobileSession(userId: string, tokens: SavedTokens, onRenewed: () => void, onInvalid: () => void, persistTokens = true) {
  const session: ActiveSession = { ...tokens, userId, onRenewed, onInvalid, persistTokens };
  active = session;
  setMobileAccessToken(tokens.accessToken);
  schedule(session);
}

export function handleMobileUnauthorized(onMissingSession: () => void) {
  const session = active;
  if (!session) {
    onMissingSession();
  } else if (!session.refreshToken) {
    session.onInvalid();
  } else if (pending) {
    if (session.unauthorizedToken && session.unauthorizedToken !== session.accessToken) session.onInvalid();
    else session.unauthorizedToken = session.accessToken;
    return;
  } else if (session.lastUnauthorizedRefresh !== undefined && Date.now() - session.lastUnauthorizedRefresh < 30_000) {
    session.onInvalid();
  } else {
    session.lastUnauthorizedRefresh = Date.now();
    session.unauthorizedToken = session.accessToken;
    void refreshMobileSession(true);
  }
}

export async function refreshMobileSession(force = false): Promise<void> {
  const session = active;
  if (!session?.refreshToken) return;
  const expiresAt = expiry(session.accessToken, session.userId);
  if (expiresAt === null) {
    console.error('Cannot renew an invalid access token.');
    if (force) session.onInvalid();
    return;
  }
  if (!force && !session.pendingPersistence && expiresAt > Date.now() + 60_000) {
    schedule(session);
    return;
  }
  if (pending) return pending;
  const request = (async () => {
    try {
      if (session.pendingPersistence) {
        await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, JSON.stringify({
          accessToken: session.accessToken, refreshToken: session.refreshToken,
        }));
        session.pendingPersistence = false;
        if (force && active === session) await renew(session);
      } else {
        await renew(session);
      }
      if (active === session) schedule(session);
    } catch (error) {
      if (active !== session) return;
      if (error instanceof InvalidRefreshError) {
        console.error('The mobile session can no longer be renewed.', error);
        session.onInvalid();
      } else {
        console.error('Could not renew the mobile session; retrying.', error);
        schedule(session, true);
      }
    }
  })();
  pending = request;
  try {
    await request;
  } finally {
    if (pending === request) pending = null;
  }
}

export async function stopMobileSession(): Promise<void> {
  active = null;
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  if (pending) await pending;
}
