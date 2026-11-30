import { formatSignupAddress } from '@hydrosense/shared';
import type { Role, SignupAddress } from '@hydrosense/shared';

export interface AuthenticatedUser {
  id: string;
  name: string;
  role: Role;
}

export interface SignUpValues {
  firstName: string;
  lastName: string;
  employeeId: string;
  phone: string;
  email: string;
  hatcheryId: string;
  requestedRole: Role;
  address: SignupAddress;
  emergencyContactName: string;
  emergencyContactPhone: string;
  password: string;
  confirmPassword: string;
  termsAccepted: boolean;
}

export const HATCHERY = { id: 'camiguin-sagay', name: 'Camiguin, Sagay Multispecies Hatchery' } as const;
export const HATCHERIES = [
  HATCHERY,
  { id: 'camiguin-benoni', name: 'Camiguin, Benoni Experimental Station' },
] as const;

function validateEmail(email: string): string | null {
  if (!email.trim()) return 'Email is required.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'Enter a valid email address.';
  return null;
}

export function validateSignIn(email: string, password: string): string | null {
  const emailIssue = validateEmail(email);
  if (emailIssue) return emailIssue;
  if (!password) return 'Password is required.';
  return null;
}

export function validateSignUp(values: SignUpValues): string | null {
  const phone = /^[+()\d\s.-]{7,20}$/;
  if (!values.firstName.trim()) return 'First name is required.';
  if (!values.lastName.trim()) return 'Last name is required.';
  if (!values.employeeId.trim()) return 'Employee / staff ID is required.';
  if (!values.phone.trim()) return 'Contact number is required.';
  if (!phone.test(values.phone.trim())) return 'Enter a valid contact number.';
  if (!values.email.trim()) return 'Email is required.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) return 'Enter a valid email address.';
  if (!HATCHERIES.some((hatchery) => hatchery.id === values.hatcheryId)) return 'Select your subscribed hatchery.';
  if (!formatSignupAddress(values.address)) return 'Select a valid country, province, city and barangay, and enter a street address.';
  if (!values.emergencyContactName.trim()) return 'Emergency contact name is required.';
  if (!values.emergencyContactPhone.trim()) return 'Emergency contact number is required.';
  if (!phone.test(values.emergencyContactPhone.trim())) return 'Enter a valid emergency contact number.';
  if (!values.password) return 'Password is required.';
  if (values.password.length < 8) return 'Use at least 8 characters.';
  if (!values.confirmPassword) return 'Please confirm your password.';
  if (values.confirmPassword !== values.password) return 'Passwords do not match.';
  if (!values.termsAccepted) return 'You must accept the Terms and Conditions.';
  return null;
}

async function fetchAuth(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    console.error('Authentication connection failed.', error);
    throw new Error('Unable to connect. Check your connection and try again.');
  }
}

async function postAuth(baseUrl: string, apiKey: string | undefined, path: string, body: object): Promise<unknown> {
  if (!apiKey?.trim()) throw new Error('Supabase publishable key is not configured.');
  const response = await fetchAuth(`${baseUrl.replace(/\/$/, '')}/v1/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: apiKey },
    body: JSON.stringify(body),
  });
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    console.error(`Authentication returned an invalid response (HTTP ${response.status}).`);
    throw new Error('Unable to complete the request. Please try again.');
  }
  if (typeof result !== 'object' || result === null) throw new Error('The server response is invalid.');
  if (!response.ok) {
    if ('status' in result && result.status === 'rejected') throw new Error('Request not approved.');
    console.error(`Authentication request failed (HTTP ${response.status}).`);
    if (path === 'signin' && response.status === 401) throw new Error('Email or password is incorrect.');
    if (path === 'signin' && response.status === 403) throw new Error('This account is inactive. Contact an administrator.');
    if (path === 'signup' && 'error' in result && result.error === 'Email already registered') throw new Error('Email already registered.');
    if (response.status === 429) throw new Error('Please wait before trying again.');
    throw new Error('Unable to complete the request. Please try again.');
  }
  return result;
}

export async function authenticate(baseUrl: string, apiKey: string | undefined, email: string, password: string): Promise<{ user: AuthenticatedUser; accessToken: string; refreshToken?: string } | { status: 'pending' }> {
  const result = await postAuth(baseUrl, apiKey, 'signin', { email: email.trim().toLowerCase(), password });
  if (typeof result !== 'object' || result === null) throw new Error('The sign-in response is invalid.');
  if ('status' in result && result.status === 'pending') return { status: 'pending' };
  if (!('accessToken' in result) || typeof result.accessToken !== 'string' || !result.accessToken.trim() ||
      !('user' in result) || typeof result.user !== 'object' || result.user === null) {
    throw new Error('The sign-in response is missing an access token or user.');
  }
  const user = result.user;
  if (!('id' in user) || typeof user.id !== 'string' || !user.id.trim() ||
      !('role' in user) || (user.role !== 'operator' && user.role !== 'manager' && user.role !== 'admin')) {
    throw new Error('This account does not have a valid approved role.');
  }
  const firstName = 'firstName' in user && typeof user.firstName === 'string' ? user.firstName : '';
  const lastName = 'lastName' in user && typeof user.lastName === 'string' ? user.lastName : '';
  const name = `${firstName} ${lastName}`.trim() || email.trim();
  const refreshToken = 'refreshToken' in result && typeof result.refreshToken === 'string' && result.refreshToken.trim()
    ? result.refreshToken : undefined;
  return { user: { id: user.id, name, role: user.role }, accessToken: result.accessToken, ...(refreshToken ? { refreshToken } : {}) };
}

export async function requestAccount(baseUrl: string, apiKey: string | undefined, values: SignUpValues): Promise<{ status: 'pending' } | { status: 'verify-email'; email: string }> {
  const validationError = validateSignUp(values);
  if (validationError) throw new Error(validationError);
  const result = await postAuth(baseUrl, apiKey, 'signup', {
    email: values.email.trim().toLowerCase(),
    password: values.password,
    firstName: values.firstName.trim(),
    lastName: values.lastName.trim(),
    employeeId: values.employeeId.trim(),
    phone: values.phone.trim(),
    address: values.address,
    emergencyContactName: values.emergencyContactName.trim(),
    emergencyContactPhone: values.emergencyContactPhone.trim(),
    hatcheryId: values.hatcheryId,
    requestedRole: values.requestedRole,
  });
  if (typeof result === 'object' && result !== null && 'status' in result) {
    if (result.status === 'pending') return { status: 'pending' };
    if (result.status === 'verify-email' && 'email' in result && typeof result.email === 'string' && result.email.trim()) {
      return { status: 'verify-email', email: result.email.trim() };
    }
  }
  throw new Error('The server did not confirm the account request.');
}

export async function resendVerification(baseUrl: string, apiKey: string | undefined, email: string): Promise<void> {
  const issue = validateEmail(email);
  if (issue) throw new Error(issue);
  if (!apiKey?.trim()) throw new Error('Supabase publishable key is not configured.');
  const match = baseUrl.match(/^(https?:\/\/[^/]+)\/functions\/v1\/api\/?$/);
  if (!match) throw new Error('Email verification requires a Supabase Edge Function API URL.');
  const response = await fetchAuth(`${match[1]}/auth/v1/resend`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: apiKey },
    body: JSON.stringify({ type: 'signup', email: email.trim().toLowerCase() }),
  });
  if (response.status === 429) throw new Error('Please wait before requesting another email.');
  if (!response.ok) {
    console.error(`Verification request failed (HTTP ${response.status}).`);
    throw new Error('Unable to resend verification email. Please try again.');
  }
}

export async function requestPasswordReset(baseUrl: string, apiKey: string | undefined, email: string): Promise<void> {
  const issue = validateEmail(email);
  if (issue) throw new Error(issue);
  if (!apiKey?.trim()) throw new Error('Supabase publishable key is not configured.');
  const match = baseUrl.match(/^(https?:\/\/[^/]+)\/functions\/v1\/api\/?$/);
  if (!match) throw new Error('Password reset requires a Supabase Edge Function API URL.');
  const response = await fetchAuth(`${match[1]}/auth/v1/recover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: apiKey, Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  });
  if (!response.ok) {
    console.error(`Password reset request failed (HTTP ${response.status}).`);
    if (response.status === 429) throw new Error('Please wait before trying again.');
    throw new Error('Unable to send password reset. Please try again.');
  }
}
