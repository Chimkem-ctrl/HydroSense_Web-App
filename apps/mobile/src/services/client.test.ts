import { afterEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ OS: 'android' }));
vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('expo-file-system/legacy', () => ({
  getInfoAsync: vi.fn(),
  uploadAsync: vi.fn(),
  FileSystemUploadType: { BINARY_CONTENT: 0 },
}));

afterEach(() => {
  platform.OS = 'android';
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('mobile pending account review', () => {
  it('handles unauthorized responses only for the current session', async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 401 }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; })));
    const { api, setMobileAccessToken, setMobileUnauthorizedHandler } = await import('./client');
    const onUnauthorized = vi.fn();
    setMobileUnauthorizedHandler(onUnauthorized);
    setMobileAccessToken('old-token');
    await expect(api.listTanks()).rejects.toThrow('session has expired');
    expect(onUnauthorized).toHaveBeenCalledOnce();
    const request = api.listTanks();
    await vi.waitFor(() => expect(finish).toBeDefined());
    setMobileAccessToken('new-token');
    finish(new Response('{}', { status: 401 }));
    await expect(request).rejects.toThrow('session has expired');
    expect(onUnauthorized).toHaveBeenCalledOnce();
    setMobileUnauthorizedHandler(null);
  });

  it('registers a push device with the current session', async () => {
    vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://example.test/api');
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ success: true })));
    vi.stubGlobal('fetch', fetchMock);
    const { registerPushDevice, setMobileAccessToken } = await import('./client');
    setMobileAccessToken('token');
    await registerPushDevice('ExponentPushToken[test-device]');
    expect(fetchMock).toHaveBeenLastCalledWith('https://example.test/api/v1/profile/push-device', expect.objectContaining({
      method: 'PUT', body: JSON.stringify({ token: 'ExponentPushToken[test-device]' }), headers: expect.objectContaining({ Authorization: 'Bearer token' }),
    }));
  });

  it('changes the signed-in user password through configured Supabase Auth', async () => {
    vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://example.test/functions/v1/api');
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'public-key');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ user: { id: '1' }, access_token: 'verified' })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: '1' })));
    vi.stubGlobal('fetch', fetchMock);
    const { changePassword, setMobileAccessToken } = await import('./client');
    setMobileAccessToken('token');
    await expect(changePassword('1', 'user@example.test', 'old-password', 'new-password', 'wrong')).rejects.toThrow('do not match');
    expect(fetchMock).not.toHaveBeenCalled();
    await changePassword('1', 'user@example.test', 'old-password', 'new-password', 'new-password');
    expect(fetchMock).toHaveBeenLastCalledWith('https://example.test/auth/v1/user', expect.objectContaining({
      method: 'PUT', headers: expect.objectContaining({ Authorization: 'Bearer token' }),
    }));
  });

  it('loads the signed-in profile and rejects invalid hatchery data', async () => {
    vi.stubEnv('EXPO_PUBLIC_DATA_MODE', 'api');
    vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://example.test/api');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: '1', name: 'Test User', email: 'test@example.test', role: 'manager', status: 'approved', site: 'camiguin-sagay', phone: null })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: '1', name: 'Test User', email: 'test@example.test', role: 'manager', status: 'approved', site: 123 })));
    vi.stubGlobal('fetch', fetchMock);
    const { getAccountProfile, setMobileAccessToken } = await import('./client');
    setMobileAccessToken('token');
    const profile = await getAccountProfile('1');
    expect(profile.site).toBe('camiguin-sagay');
    expect(profile.phone).toBeNull();
    expect(profile.address).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith('https://example.test/api/v1/profile', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer token' }) }));
    await expect(getAccountProfile('1')).rejects.toThrow('profile field site');
  });

  it('reads the signed-in Supabase profile directly and maps its fields', async () => {
    vi.stubEnv('EXPO_PUBLIC_DATA_MODE', 'api');
    vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://example.test/functions/v1/api');
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'public-key');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify([{
      id: '1', first_name: 'Test', last_name: 'User', email: 'test@example.test',
      role: 'manager', requested_role: 'operator', status: 'approved', site: 'camiguin-sagay', employee_id: 'EMP-1',
      emergency_contact_phone: '123',
    }])));
    vi.stubGlobal('fetch', fetchMock);
    const { getAccountProfile, setMobileAccessToken } = await import('./client');
    setMobileAccessToken('token');
    const profile = await getAccountProfile('1');
    expect(profile).toMatchObject({ name: 'Test User', site: 'camiguin-sagay', employeeId: 'EMP-1', requestedRole: 'operator', emergencyContactPhone: '123' });
    expect(fetchMock).toHaveBeenCalledWith('https://example.test/rest/v1/profiles?id=eq.1&select=*', expect.objectContaining({
      headers: { apikey: 'public-key', Authorization: 'Bearer token' },
    }));
  });

  it('loads and uploads profile pictures through the authenticated avatar endpoints', async () => {
    vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://example.test/functions/v1/api');
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'public-key');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ avatarUrl: 'https://example.test/old.webp' })));
    vi.stubGlobal('fetch', fetchMock);
    const fileSystem = await import('expo-file-system/legacy');
    vi.mocked(fileSystem.getInfoAsync).mockResolvedValueOnce({ exists: true, isDirectory: false, size: 4, uri: 'file:///profile.webp', modificationTime: 0 });
    vi.mocked(fileSystem.uploadAsync).mockResolvedValueOnce({ status: 201, body: JSON.stringify({ avatarUrl: 'https://example.test/new.webp' }), headers: {}, mimeType: 'application/json' });
    const { getProfileAvatarUrl, saveProfileAvatar, setMobileAccessToken } = await import('./client');
    setMobileAccessToken('token');
    await expect(getProfileAvatarUrl()).resolves.toBe('https://example.test/old.webp');
    await expect(saveProfileAvatar('file:///profile.webp', 'image/webp')).resolves.toBe('https://example.test/new.webp');
    expect(fileSystem.uploadAsync).toHaveBeenCalledWith('https://example.test/functions/v1/api/v1/profile/avatar', 'file:///profile.webp', expect.objectContaining({
      httpMethod: 'PUT', uploadType: fileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: { apikey: 'public-key', Authorization: 'Bearer token', 'Content-Type': 'image/webp' },
    }));
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('rejects invalid Android files and handles expired upload sessions', async () => {
    const fileSystem = await import('expo-file-system/legacy');
    vi.mocked(fileSystem.uploadAsync).mockReset();
    vi.mocked(fileSystem.getInfoAsync)
      .mockResolvedValueOnce({ exists: false, isDirectory: false, uri: 'file:///missing' })
      .mockResolvedValueOnce({ exists: true, isDirectory: false, size: 0, uri: 'file:///empty', modificationTime: 0 })
      .mockResolvedValueOnce({ exists: true, isDirectory: false, size: 2 * 1024 * 1024 + 1, uri: 'file:///large', modificationTime: 0 })
      .mockResolvedValueOnce({ exists: true, isDirectory: false, size: 4, uri: 'file:///valid', modificationTime: 0 });
    vi.mocked(fileSystem.uploadAsync).mockResolvedValueOnce({ status: 401, body: '', headers: {}, mimeType: null });
    const { saveProfileAvatar, setMobileAccessToken, setMobileUnauthorizedHandler } = await import('./client');
    const unauthorized = vi.fn();
    setMobileAccessToken('token');
    setMobileUnauthorizedHandler(unauthorized);
    await expect(saveProfileAvatar('file:///missing', 'image/jpeg')).rejects.toThrow('could not be read');
    await expect(saveProfileAvatar('file:///empty', 'image/jpeg')).rejects.toThrow('could not be read');
    await expect(saveProfileAvatar('file:///large', 'image/jpeg')).rejects.toThrow('larger than 2 MB');
    expect(fileSystem.uploadAsync).not.toHaveBeenCalled();
    await expect(saveProfileAvatar('file:///valid', 'image/jpeg')).rejects.toThrow('session has expired');
    expect(unauthorized).toHaveBeenCalledOnce();
  });

  it('reports native upload failures and invalid server responses', async () => {
    const fileSystem = await import('expo-file-system/legacy');
    vi.mocked(fileSystem.getInfoAsync).mockResolvedValue({ exists: true, isDirectory: false, size: 4, uri: 'file:///valid', modificationTime: 0 });
    vi.mocked(fileSystem.uploadAsync)
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({ status: 403, body: '', headers: {}, mimeType: null })
      .mockResolvedValueOnce({ status: 200, body: 'invalid JSON', headers: {}, mimeType: null });
    const { saveProfileAvatar, setMobileAccessToken } = await import('./client');
    setMobileAccessToken('token');
    await expect(saveProfileAvatar('file:///valid', 'image/jpeg')).rejects.toThrow('Unable to connect');
    await expect(saveProfileAvatar('file:///valid', 'image/jpeg')).rejects.toThrow('do not have permission');
    await expect(saveProfileAvatar('file:///valid', 'image/jpeg')).rejects.toThrow('Unable to save your profile picture');
  });

  it('uploads the optimized browser image without using the native filesystem', async () => {
    platform.OS = 'web';
    vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://example.test/functions/v1/api');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/jpeg' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ avatarUrl: 'https://example.test/avatar.jpg' })));
    vi.stubGlobal('fetch', fetchMock);
    const fileSystem = await import('expo-file-system/legacy');
    vi.mocked(fileSystem.uploadAsync).mockClear();
    const { saveProfileAvatar, setMobileAccessToken } = await import('./client');
    setMobileAccessToken('token');
    await expect(saveProfileAvatar('blob:https://example.test/image', 'image/jpeg')).resolves.toBe('https://example.test/avatar.jpg');
    expect(fileSystem.uploadAsync).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenNthCalledWith(1, 'blob:https://example.test/image');
    const request = fetchMock.mock.calls[1][1];
    expect(request.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer token', 'Content-Type': 'image/jpeg' }));
    expect(Array.from(new Uint8Array(await request.body.arrayBuffer()))).toEqual([1, 2, 3]);
  });

  it('rejects empty or oversized browser images before uploading', async () => {
    platform.OS = 'web';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(new Uint8Array()))
      .mockResolvedValueOnce(new Response(new Uint8Array(2 * 1024 * 1024 + 1)));
    vi.stubGlobal('fetch', fetchMock);
    const { saveProfileAvatar, setMobileAccessToken } = await import('./client');
    setMobileAccessToken('token');
    await expect(saveProfileAvatar('blob:https://example.test/empty', 'image/jpeg')).rejects.toThrow('could not be read');
    await expect(saveProfileAvatar('blob:https://example.test/large', 'image/jpeg')).rejects.toThrow('larger than 2 MB');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports an unreadable browser image without uploading it', async () => {
    platform.OS = 'web';
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    const { saveProfileAvatar, setMobileAccessToken } = await import('./client');
    setMobileAccessToken('token');
    await expect(saveProfileAvatar('blob:https://example.test/missing', 'image/jpeg')).rejects.toThrow('could not be read');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports Supabase authorization and missing profile errors without using a fallback', async () => {
    vi.stubEnv('EXPO_PUBLIC_DATA_MODE', 'api');
    vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://example.test/functions/v1/api');
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'public-key');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'JWT expired' }), { status: 401 }))
      .mockResolvedValueOnce(new Response('[]'));
    vi.stubGlobal('fetch', fetchMock);
    const { getAccountProfile, setMobileAccessToken } = await import('./client');
    setMobileAccessToken('token');
    await expect(getAccountProfile('1')).rejects.toThrow('Your session has expired. Sign in again.');
    await expect(getAccountProfile('1')).rejects.toThrow('profile was not found');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses the signed-in token to list and review requests, including admin approval', async () => {
    vi.stubEnv('EXPO_PUBLIC_DATA_MODE', 'api');
    vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://example.test/api');
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'public-key');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([{ id: '1', firstName: 'Jane', lastName: 'Smith', email: 'jane@example.test' }]), { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Forbidden.' }), { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    const { setMobileAccessToken, listPendingAccounts, reviewPendingAccount } = await import('./client');
    setMobileAccessToken('token');
    expect(await listPendingAccounts()).toHaveLength(1);
    await reviewPendingAccount('1', 'admin');
    expect(fetchMock).toHaveBeenNthCalledWith(2, 'https://example.test/api/v1/admin/users/1', expect.objectContaining({
      method: 'PATCH',
      headers: expect.objectContaining({ Authorization: 'Bearer token' }),
      body: JSON.stringify({ status: 'approved', role: 'admin' }),
    }));
    await expect(reviewPendingAccount('1', null)).rejects.toThrow('You do not have permission to do this.');
  });

  it('rejects the obsolete demo configuration rather than displaying sample data', async () => {
    vi.stubEnv('EXPO_PUBLIC_DATA_MODE', 'mock');
    await expect(import('./client')).rejects.toThrow('Mobile sample data is no longer supported');
  });

  it('rejects missing or invalid thresholds instead of substituting sample limits', async () => {
    vi.stubEnv('EXPO_PUBLIC_DATA_MODE', 'api');
    const { getConfiguredThreshold } = await import('./client');
    expect(getConfiguredThreshold([{ parameter: 'do', min: 5 }], 'do')).toEqual({ parameter: 'do', min: 5 });
    expect(() => getConfiguredThreshold([], 'do')).toThrow('Threshold configuration is missing or invalid');
    expect(() => getConfiguredThreshold([{ parameter: 'do' }], 'do')).toThrow('Threshold configuration is missing or invalid');
    expect(() => getConfiguredThreshold([{ parameter: 'do', min: 8, max: 5 }], 'do')).toThrow('Threshold configuration is missing or invalid');
    expect(() => getConfiguredThreshold([{ parameter: 'do', min: 5 }, { parameter: 'do', min: 6 }], 'do')).toThrow('Threshold configuration is missing or invalid');
  });

  it('requires all configured thresholds when loading data for analysis', async () => {
    vi.stubEnv('EXPO_PUBLIC_DATA_MODE', 'api');
    const { api, listConfiguredThresholds } = await import('./client');
    const list = vi.spyOn(api, 'listThresholds');
    list.mockResolvedValueOnce([{ parameter: 'temperature', min: 28 }, { parameter: 'do', min: 5 }]);
    await expect(listConfiguredThresholds()).rejects.toThrow('ph');
    const configured = [{ parameter: 'temperature' as const, min: 28 }, { parameter: 'do' as const, min: 5 }, { parameter: 'ph' as const, min: 7, max: 8 }];
    list.mockResolvedValueOnce(configured);
    await expect(listConfiguredThresholds()).resolves.toEqual(configured);
    list.mockRestore();
  });
});
