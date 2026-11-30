import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fromByteArray } from 'base64-js';

const mocks = vi.hoisted(() => ({ save: vi.fn(), setToken: vi.fn() }));
vi.mock('expo-secure-store', () => ({ setItemAsync: mocks.save }));
vi.mock('./client', () => ({
  API_KEY: 'public-key',
  supabaseUrl: 'https://example.test',
  setMobileAccessToken: mocks.setToken,
}));

import { ACCESS_TOKEN_KEY, handleMobileUnauthorized, readSavedTokens, refreshMobileSession, startMobileSession, stopMobileSession } from './sessionRefresh';

function token(expiresAt: number, userId = 'user-1') {
  const payload = fromByteArray(new TextEncoder().encode(JSON.stringify({ sub: userId, exp: Math.floor(expiresAt / 1000) })))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `header.${payload}.signature`;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.save.mockResolvedValue(undefined);
});

afterEach(async () => {
  await stopMobileSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('supports legacy tokens and restores securely stored token pairs', () => {
  expect(readSavedTokens('legacy-token')).toEqual({ accessToken: 'legacy-token' });
  expect(readSavedTokens(JSON.stringify({ accessToken: 'access', refreshToken: 'refresh' })))
    .toEqual({ accessToken: 'access', refreshToken: 'refresh' });
  expect(() => readSavedTokens('{"accessToken":"access"}')).toThrow('invalid');
});

it('renews an expired token once and saves the rotated pair', async () => {
  const next = token(Date.now() + 3_600_000);
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    access_token: next, refresh_token: 'next-refresh',
  }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  const renewed = vi.fn();
  startMobileSession('user-1', { accessToken: token(Date.now() - 1000), refreshToken: 'old-refresh' }, renewed, vi.fn());
  await Promise.all([refreshMobileSession(), refreshMobileSession()]);
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(mocks.save).toHaveBeenCalledWith(ACCESS_TOKEN_KEY, JSON.stringify({ accessToken: next, refreshToken: 'next-refresh' }));
  expect(mocks.setToken).toHaveBeenLastCalledWith(next);
  expect(renewed).toHaveBeenCalledOnce();
});

it('retries temporary failures but reports rejected refresh credentials', async () => {
  const fetchMock = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(new Response('{}', { status: 401 }));
  vi.stubGlobal('fetch', fetchMock);
  const invalid = vi.fn();
  startMobileSession('user-1', { accessToken: token(Date.now() - 1000), refreshToken: 'refresh' }, vi.fn(), invalid);
  await refreshMobileSession();
  expect(invalid).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(invalid).toHaveBeenCalledOnce();
});

it('does not restore a session after sign-out during an in-flight renewal', async () => {
  let finish!: (response: Response) => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
  const renewed = vi.fn();
  startMobileSession('user-1', { accessToken: token(Date.now() - 1000), refreshToken: 'refresh' }, renewed, vi.fn());
  const refreshing = refreshMobileSession();
  const stopped = stopMobileSession();
  finish(new Response(JSON.stringify({ access_token: token(Date.now() + 3_600_000), refresh_token: 'new' }), { status: 200 }));
  await Promise.all([refreshing, stopped]);
  expect(mocks.save).not.toHaveBeenCalled();
  expect(renewed).not.toHaveBeenCalled();
});

it('retries persisting rotated credentials without reusing the old refresh token', async () => {
  const next = token(Date.now() + 3_600_000);
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    access_token: next, refresh_token: 'new',
  }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  mocks.save.mockRejectedValueOnce(new Error('storage temporarily unavailable'));
  startMobileSession('user-1', { accessToken: token(Date.now() - 1000), refreshToken: 'old' }, vi.fn(), vi.fn());
  await refreshMobileSession();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(mocks.save).toHaveBeenCalledTimes(2);
  expect(mocks.save).toHaveBeenLastCalledWith(ACCESS_TOKEN_KEY, JSON.stringify({ accessToken: next, refreshToken: 'new' }));
});

it('renews a rejected unexpired session in memory without persisting web credentials', async () => {
  const next = token(Date.now() + 3_600_000);
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    access_token: next, refresh_token: 'new',
  })));
  vi.stubGlobal('fetch', fetchMock);
  const renewed = vi.fn();
  startMobileSession('user-1', { accessToken: token(Date.now() + 3_600_000), refreshToken: 'old' }, renewed, vi.fn(), false);
  handleMobileUnauthorized(vi.fn());
  await vi.waitFor(() => expect(renewed).toHaveBeenCalledOnce());
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(mocks.save).not.toHaveBeenCalled();
});

it('ends an unauthorized legacy session instead of repeatedly using an expired token', () => {
  const invalid = vi.fn();
  startMobileSession('user-1', { accessToken: token(Date.now() - 1000) }, vi.fn(), invalid);
  handleMobileUnauthorized(vi.fn());
  expect(invalid).toHaveBeenCalledOnce();
});

it('does not repeatedly refresh when the renewed session is also rejected', async () => {
  const next = token(Date.now() + 7_200_000);
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    access_token: next, refresh_token: 'new',
  })));
  vi.stubGlobal('fetch', fetchMock);
  const invalid = vi.fn();
  startMobileSession('user-1', { accessToken: token(Date.now() + 3_600_000), refreshToken: 'old' }, vi.fn(), invalid, false);
  handleMobileUnauthorized(vi.fn());
  await vi.waitFor(() => expect(mocks.setToken).toHaveBeenLastCalledWith(next));
  await Promise.resolve();
  handleMobileUnauthorized(vi.fn());
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(invalid).toHaveBeenCalledOnce();
});
