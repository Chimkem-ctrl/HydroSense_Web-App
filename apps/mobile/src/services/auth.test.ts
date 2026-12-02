import { afterEach, describe, expect, it, vi } from 'vitest';
import { authenticate, HATCHERY, requestAccount, requestPasswordReset, resendVerification, validateSignUp } from './auth';
import type { SignUpValues } from './auth';

afterEach(() => vi.unstubAllGlobals());

describe('mobile API sign-in', () => {
  it('uses the API base path and returns the approved role and token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      accessToken: 'test-token', refreshToken: 'test-refresh',
      user: { id: '123', firstName: 'Test', lastName: 'Manager', role: 'manager' },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(authenticate('https://example.test/functions/v1/api/', 'public-key', ' test@example.test ', 'password'))
      .resolves.toEqual({ accessToken: 'test-token', refreshToken: 'test-refresh', user: { id: '123', name: 'Test Manager', role: 'manager' } });
    expect(fetchMock).toHaveBeenCalledWith('https://example.test/functions/v1/api/v1/auth/signin', expect.objectContaining({
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: 'public-key' },
      body: JSON.stringify({ email: 'test@example.test', password: 'password' }),
    }));
  });

  it('rejects pending and rejected accounts and malformed responses', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'pending' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'rejected' }), { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ user: { id: '123', role: 'admin' } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(authenticate('https://example.test', 'key', 'test@example.test', 'password')).resolves.toEqual({ status: 'pending' });
    await expect(authenticate('https://example.test', 'key', 'test@example.test', 'password')).rejects.toThrow('Request not approved');
    await expect(authenticate('https://example.test', 'key', 'test@example.test', 'password')).rejects.toThrow('missing an access token');
  });
});

const signup: SignUpValues = {
  firstName: ' Jane ', lastName: ' Smith ', phone: '+63 912 345 6789',
  email: ' Jane@Example.test ', hatcheryId: HATCHERY.id, requestedRole: 'operator',
  address: { country: 'PH', province: '1001800000', city: '1001805000', barangay: '1001805001', street: 'Address' },
  password: 'TestPass123', confirmPassword: 'TestPass123', termsAccepted: true,
};

describe('mobile account request', () => {
  it('does not expose server or connection details to users', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'private server detail' }), { status: 500 }))
      .mockRejectedValueOnce(new Error('private network detail')));
    await expect(authenticate('https://example.test', 'key', 'test@example.test', 'password'))
      .rejects.toThrow('Unable to complete the request. Please try again.');
    await expect(authenticate('https://example.test', 'key', 'test@example.test', 'password'))
      .rejects.toThrow('Unable to connect. Check your connection and try again.');
  });

  it('sends the signup fields and returns the verification email', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'verify-email', email: 'jane@example.test' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(requestAccount('https://example.test/functions/v1/api/', 'key', signup)).resolves.toEqual({ status: 'verify-email', email: 'jane@example.test' });
    expect(fetchMock).toHaveBeenCalledWith('https://example.test/functions/v1/api/v1/auth/signup', expect.objectContaining({
      method: 'POST',
    }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      email: 'jane@example.test', password: 'TestPass123',
      firstName: 'Jane', lastName: 'Smith',
      phone: '+63 912 345 6789', address: signup.address, hatcheryId: HATCHERY.id, requestedRole: 'operator',
    });
  });

  it('resends verification through Supabase and reports rate limits', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 429 }));
    vi.stubGlobal('fetch', fetchMock);
    await resendVerification('https://example.test/functions/v1/api', 'key', ' Jane@example.test ');
    expect(fetchMock).toHaveBeenCalledWith('https://example.test/auth/v1/resend', expect.objectContaining({
      body: JSON.stringify({ type: 'signup', email: 'jane@example.test' }),
    }));
    await expect(resendVerification('https://example.test/functions/v1/api', 'key', 'jane@example.test')).rejects.toThrow('Please wait');
  });

  describe('password reset', () => {
    it('uses the same Supabase recovery endpoint as the web app', async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      await requestPasswordReset('https://example.test/functions/v1/api/', 'key', ' USER@example.test ');
      expect(fetchMock).toHaveBeenCalledWith('https://example.test/auth/v1/recover', expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: 'key', Authorization: 'Bearer key' },
        body: JSON.stringify({ email: 'user@example.test' }),
      }));
    });

    it('rejects a non-Supabase API root without sending the email', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      await expect(requestPasswordReset('https://example.test', 'key', 'user@example.test')).rejects.toThrow('requires a Supabase');
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('rejects invalid fields without sending a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(validateSignUp({ ...signup, confirmPassword: 'wrong' })).toBe('Passwords do not match.');
    await expect(requestAccount('https://example.test', 'key', { ...signup, termsAccepted: false })).rejects.toThrow('Terms and Conditions');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requires a subscribed hatchery before sending a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    for (const hatcheryId of ['', 'unknown']) {
      await expect(requestAccount('https://example.test', 'key', { ...signup, hatcheryId }))
        .rejects.toThrow('Select your subscribed hatchery.');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts the Benoni hatchery selection', () => {
    expect(validateSignUp({ ...signup, hatcheryId: 'camiguin-benoni' })).toBeNull();
  });

  it('rejects incomplete or mismatched address selections', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    for (const address of [
      { ...signup.address, street: '' },
      { ...signup.address, barangay: '1380100001' },
      { ...signup.address, province: '1300000000' },
    ]) {
      await expect(requestAccount('https://example.test', 'key', { ...signup, address })).rejects.toThrow('valid country');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('surfaces backend errors and requires confirmation of pending status', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Email already registered' }), { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'approved' }), { status: 200 })));
    await expect(requestAccount('https://example.test', 'key', signup)).rejects.toThrow('Email already registered');
    await expect(requestAccount('https://example.test', 'key', signup)).rejects.toThrow('did not confirm');
  });

  it.each([
    [400, { error: 'User already registered' }, 'User already registered'],
    [429, { message: 'You can only request this after 60 seconds' }, 'You can only request this after 60 seconds'],
    [500, { error: 'Database error saving new user' }, 'Database error saving new user'],
    [400, { error: 'Complete all required fields with valid contact details.' }, 'Complete all required fields with valid contact details.'],
    [503, { msg: 'Service unavailable for maintenance' }, 'Service unavailable for maintenance'],
  ])('preserves signup server errors on HTTP %i', async (status, body, message) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));
    await expect(requestAccount('https://example.test', 'key', signup)).rejects.toThrow(message);
  });

  it('preserves a plain-text signup error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Gateway is unavailable', { status: 503 })));
    await expect(requestAccount('https://example.test', 'key', signup)).rejects.toThrow('Gateway is unavailable');
  });
});
