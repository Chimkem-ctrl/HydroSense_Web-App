import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  authService,
  DEMO_ADMIN_CREDENTIALS,
  DEMO_ROLE_CREDENTIALS,
  getCurrentUser,
  signOut,
  SUBSCRIBED_HATCHERIES,
} from './authService';
import type { SignUpValues } from '../types/auth.types';

const ACCOUNT_KEY = 'hydrosense.auth.accounts.v2';
const SESSION_KEY = 'hydrosense.auth.session.v2';

function signupValues(overrides: Partial<SignUpValues> = {}): SignUpValues {
  return {
    firstName: 'Taylor',
    lastName: 'Rivera',
    phone: '+63 917 555 0100',
    email: 'taylor@example.com',
    password: 'TestPass!2026',
    hatcheryId: SUBSCRIBED_HATCHERIES[0].id,
    requestedRole: 'operator',
    address: { country: 'PH', province: '1001800000', city: '1001805000', barangay: '1001805001', street: 'Main Street' },
    confirmPassword: 'TestPass!2026',
    termsAccepted: true,
    ...overrides,
  };
}

async function createPendingRequest(values = signupValues()) {
  await authService.signUp(values);
  return JSON.parse(window.localStorage.getItem(ACCOUNT_KEY) ?? '[]')[0].user.id as string;
}

async function signInAsAdmin() {
  await authService.signIn(DEMO_ADMIN_CREDENTIALS.email, DEMO_ADMIN_CREDENTIALS.password);
}

describe('authService', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    Object.defineProperty(window, 'crypto', { configurable: true, value: webcrypto });
  });

  afterEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('signs in the configured admin and stores only the user ID in the session', async () => {
    const result = await authService.signIn(DEMO_ADMIN_CREDENTIALS.email, DEMO_ADMIN_CREDENTIALS.password);

    expect(result).toMatchObject({ status: 'approved', redirectPath: '/' });
    expect(getCurrentUser()).toMatchObject({ id: 'demo-admin', role: 'admin', status: 'approved' });
    expect(JSON.parse(window.sessionStorage.getItem(SESSION_KEY) ?? '{}')).toEqual({ userId: 'demo-admin' });
  });

  it.each([
    ['admin', DEMO_ADMIN_CREDENTIALS.email, DEMO_ADMIN_CREDENTIALS.password],
    ['operator', DEMO_ROLE_CREDENTIALS[0].email, DEMO_ROLE_CREDENTIALS[0].password],
  ])('persists a changed demo password for %s', async (_role, email, password) => {
    await authService.signIn(email, password);
    await expect(authService.changePassword('incorrect', 'NewPassword123', 'NewPassword123')).rejects.toThrow('Current password is incorrect.');
    await authService.changePassword(password, 'NewPassword123', 'NewPassword123');
    signOut();
    await expect(authService.signIn(email, password)).rejects.toThrow('Email or password is incorrect.');
    await expect(authService.signIn(email, 'NewPassword123')).resolves.toMatchObject({ status: 'approved' });
  });

  it.each(DEMO_ROLE_CREDENTIALS)('signs in the $role demo account and restores its session', async ({ role, email, password }) => {
    await expect(authService.signIn(email, 'wrong-password')).rejects.toThrow('Email or password is incorrect.');
    await expect(authService.signIn(email, password)).resolves.toMatchObject({ status: 'approved', user: { role, email } });
    expect(getCurrentUser()).toMatchObject({ role, email });
    signOut();
    expect(getCurrentUser()).toBeNull();
  });

  it('does not overwrite existing demo accounts or recreate a removed account', async () => {
    await signInAsAdmin();
    const [operator] = DEMO_ROLE_CREDENTIALS;
    const account = (await authService.listApprovedUsers()).find((user) => user.email === operator.email);
    expect(account).toBeDefined();
    await authService.removeAccount(account!.id);
    signOut();
    await expect(authService.signIn(operator.email, operator.password)).rejects.toThrow('Email or password is incorrect.');
  });

  it('allows a removed user to request a new account with the same email', async () => {
    const userId = await createPendingRequest();
    await signInAsAdmin();
    await authService.approveRequest(userId, 'operator');
    await authService.removeAccount(userId);
    signOut();
    await expect(authService.signUp(signupValues())).resolves.toMatchObject({ status: 'pending' });
    await expect(authService.signUp(signupValues({ email: DEMO_ROLE_CREDENTIALS[0].email })))
      .rejects.toThrow('An account with this email already exists.');
  });

  it('does not sign in pending accounts and checks the password before reporting pending status', async () => {
    await authService.signUp(signupValues());
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();

    await expect(authService.signIn('taylor@example.com', 'incorrect-password'))
      .rejects.toThrow('Email or password is incorrect.');
    await expect(authService.signIn('taylor@example.com', 'TestPass!2026'))
      .resolves.toMatchObject({ status: 'pending', redirectPath: '/pending-approval' });
    expect(getCurrentUser()).toBeNull();
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('stores the requested role and hatchery without an employee ID before approval', async () => {
    const values = signupValues({ hatcheryId: SUBSCRIBED_HATCHERIES[1].id, requestedRole: 'admin' });
    await authService.signUp(values);
    await signInAsAdmin();
    const [request] = await authService.listPendingRequests();
    expect(request).toMatchObject({
      requestedRole: 'admin',
      hatcheryId: 'camiguin-benoni',
    });
    expect(request.employeeId).toBeUndefined();
  });

  it('blocks rejected accounts after verifying the password', async () => {
    const userId = await createPendingRequest();
    await signInAsAdmin();
    await authService.rejectRequest(userId);
    signOut();

    await expect(authService.signIn('taylor@example.com', 'incorrect-password'))
      .rejects.toThrow('Email or password is incorrect.');
    await expect(authService.signIn('taylor@example.com', 'TestPass!2026'))
      .rejects.toThrow('Request not approved.');
  });

  it('approves with the selected role instead of the requested role', async () => {
    const userId = await createPendingRequest();
    await signInAsAdmin();
    await authService.approveRequest(userId, 'manager');
    signOut();

    await expect(authService.signIn('taylor@example.com', 'TestPass!2026'))
      .resolves.toMatchObject({ status: 'approved', user: { role: 'manager', requestedRole: 'operator' } });
    expect(getCurrentUser()?.role).toBe('manager');

    const accounts = JSON.parse(window.localStorage.getItem(ACCOUNT_KEY) ?? '[]');
    accounts[0].user.role = 'operator';
    window.localStorage.setItem(ACCOUNT_KEY, JSON.stringify(accounts));
    expect(getCurrentUser()?.role).toBe('operator');
    accounts[0].user.role = null;
    accounts[0].user.status = 'rejected';
    window.localStorage.setItem(ACCOUNT_KEY, JSON.stringify(accounts));
    expect(getCurrentUser()).toBeNull();
  });

  it('assigns sequential IDs by approved role, accounting for existing and deleted IDs', async () => {
    await authService.signUp(signupValues({ email: 'one@example.com' }));
    await authService.signUp(signupValues({ email: 'two@example.com' }));
    await authService.signUp(signupValues({ email: 'three@example.com' }));
    await signInAsAdmin();
    const accounts = JSON.parse(window.localStorage.getItem(ACCOUNT_KEY) ?? '[]');
    accounts.find((account: { user: { email: string } }) => account.user.email === 'one@example.com').user.employeeId = 'MN-99';
    window.localStorage.setItem(ACCOUNT_KEY, JSON.stringify(accounts));
    const pending = await authService.listPendingRequests();
    const id = (email: string) => pending.find((user) => user.email === email)!.id;
    expect((await authService.approveRequest(id('two@example.com'), 'manager')).employeeId).toBe('MN-100');
    expect((await authService.approveRequest(id('three@example.com'), 'admin')).employeeId).toBe('AD-01');
    await authService.removeAccount(id('two@example.com'));
    expect((await authService.approveRequest(id('one@example.com'), 'manager')).employeeId).toBe('MN-101');
  });

  it('allows administrators to approve requests as admin', async () => {
    const userId = await createPendingRequest();
    await signInAsAdmin();

    await authService.approveRequest(userId, 'admin');
    expect(await authService.listPendingRequests()).toHaveLength(0);
    signOut();
    await expect(authService.signIn('taylor@example.com', 'TestPass!2026')).resolves.toMatchObject({ user: { role: 'admin' } });
  });

  it('allows only the admin to list and review requests', async () => {
    const firstRequestId = await createPendingRequest();
    const secondRequestId = await createPendingRequest(signupValues({ email: 'second@example.com' }));
    await expect(authService.listPendingRequests()).rejects.toThrow('Only the administrator may review account requests.');

    await signInAsAdmin();
    await authService.approveRequest(firstRequestId, 'operator');
    signOut();
    await authService.signIn('taylor@example.com', 'TestPass!2026');

    await expect(authService.listPendingRequests()).rejects.toThrow('Only the administrator may review account requests.');
    await expect(authService.approveRequest(secondRequestId, 'manager')).rejects.toThrow('Only the administrator may review account requests.');
    await expect(authService.rejectRequest(secondRequestId)).rejects.toThrow('Only the administrator may review account requests.');
  });

  it('rejects duplicate emails, including the admin email', async () => {
    await createPendingRequest();
    await expect(authService.signUp(signupValues({ email: 'TAYLOR@example.com' })))
      .rejects.toThrow('An account with this email already exists.');
    await expect(authService.signUp(signupValues({ email: DEMO_ADMIN_CREDENTIALS.email })))
      .rejects.toThrow('An account with this email already exists.');
  });
});
