import { Children, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ values: [] as unknown[], index: 0, cleanups: [] as Array<() => void> }));
const resend = vi.hoisted(() => vi.fn());
const openURL = vi.hoisted(() => vi.fn());

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = state.index++;
    if (!(index in state.values)) state.values[index] = typeof initial === 'function' ? initial() : initial;
    return [state.values[index], (value: unknown) => {
      state.values[index] = typeof value === 'function' ? value(state.values[index]) : value;
    }];
  },
  useEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect();
    if (cleanup) state.cleanups.push(cleanup);
  },
}));
vi.mock('react-native', () => ({
  FlatList: 'FlatList', Linking: { openURL }, Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text',
  TextInput: 'TextInput', View: 'View', useWindowDimensions: () => ({ width: 360 }),
}));
vi.mock('react-native-paper', () => ({ Dialog: { Title: 'Title', Content: 'Content', Actions: 'Actions' } }));
vi.mock('lucide-react-native', () => ({ Check: 'Check', ChevronDown: 'ChevronDown', Eye: 'Eye', EyeOff: 'EyeOff' }));
vi.mock('./components/ui', () => ({
  Brand: 'Brand', Button: 'Button', Card: 'Card', GlassDialog: 'GlassDialog', Page: 'Page', createFormStyles: () => ({}),
}));
vi.mock('./components/PhoneField', () => ({ PhoneField: 'PhoneField' }));
vi.mock('./theme', () => ({
  authColors: { ink: '#fff', muted: '#ccc', accent: '#abc' },
  uiScale: { spacing: { 1: 4, 2: 8, 3: 12, 4: 16 }, type: { body: 16 } },
  useTheme: () => ({ colors: {} }),
}));
vi.mock('./state', () => ({ useSession: () => ({}) }));
vi.mock('./services/client', () => ({ API_BASE_URL: 'https://example.test/functions/v1/api', API_KEY: 'test', DATA_MODE: 'api' }));
vi.mock('./services/auth', async (importOriginal) => ({
  ...await importOriginal<typeof import('./services/auth')>(),
  resendVerification: resend,
}));

import { LoginScreen, SignUpScreen, VerifyEmailScreen } from './authScreens';

type Props = { children?: ReactNode; label?: string; text?: string; value?: string; detail?: string; disabled?: boolean; onPress?: () => void; accessibilityRole?: string; accessibilityState?: { checked?: boolean }; visible?: boolean };
function find(node: ReactNode, predicate: (element: ReactElement<Props>) => boolean): ReactElement<Props> | undefined {
  if (!isValidElement<Props>(node)) return undefined;
  if (predicate(node)) return node;
  for (const child of Children.toArray(node.props.children)) {
    const result = find(child, predicate);
    if (result) return result;
  }
  return undefined;
}

function render(email: string) {
  state.index = 0;
  const navigation = { replace: vi.fn(), popTo: vi.fn() } as Partial<Parameters<typeof VerifyEmailScreen>[0]['navigation']> as Parameters<typeof VerifyEmailScreen>[0]['navigation'];
  return VerifyEmailScreen({ navigation, route: { key: 'verification', name: 'VerifyEmail', params: { email } } });
}

beforeEach(() => {
  state.values = [];
  state.cleanups = [];
  vi.useFakeTimers();
  resend.mockReset().mockResolvedValue(undefined);
  openURL.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  state.cleanups.forEach((cleanup) => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('signup terms', () => {
  it('submits a pasted international number with an eight-character password', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'verify-email', email: 'test@example.test' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    state.values[0] = {
      firstName: 'Test', lastName: 'User', email: 'test@example.test', phone: '+63 917 555 0100',
      hatcheryId: 'camiguin-sagay', requestedRole: 'operator',
      address: { country: 'PH', province: '1001800000', city: '1001805000', barangay: '1001805001', street: 'Main St' },
      password: '12345678', confirmPassword: '12345678', termsAccepted: true,
    };
    const navigation = { replace: vi.fn() } as unknown as Parameters<typeof SignUpScreen>[0]['navigation'];
    const screen = SignUpScreen({ navigation, route: { key: 'signup', name: 'SignUp' } });
    find(screen, (element) => element.props.label === 'Sign up')?.props.onPress?.();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ phone: '+639175550100', password: '12345678' });
    vi.unstubAllGlobals();
  });

  it('requires agreement from the checkbox or dialog and allows withdrawing it', () => {
    const navigation = {} as Parameters<typeof SignUpScreen>[0]['navigation'];
    const renderSignup = () => {
      state.index = 0;
      return SignUpScreen({ navigation, route: { key: 'signup', name: 'SignUp' } });
    };
    let screen = renderSignup();
    expect(find(screen, (element) => element.props.label === 'Sign up')?.props.disabled).toBe(true);
    find(screen, (element) => element.props.accessibilityRole === 'checkbox')?.props.onPress?.();
    screen = renderSignup();
    expect(find(screen, (element) => element.props.accessibilityRole === 'checkbox')?.props.accessibilityState?.checked).toBe(true);
    expect(find(screen, (element) => element.props.label === 'Sign up')?.props.disabled).toBe(false);
    find(screen, (element) => element.props.accessibilityRole === 'checkbox')?.props.onPress?.();
    screen = renderSignup();
    expect(find(screen, (element) => element.props.label === 'Sign up')?.props.disabled).toBe(true);
    find(screen, (element) => element.props.label === 'I agree')?.props.onPress?.();
    screen = renderSignup();
    expect(find(screen, (element) => element.props.accessibilityRole === 'checkbox')?.props.accessibilityState?.checked).toBe(true);
    expect(find(screen, (element) => element.props.label === 'Sign up')?.props.disabled).toBe(false);
  });

  it.each([
    ['User already registered', 'This email is already registered. Sign in, or use a different email.'],
    ['User has already been registered', 'This email is already registered. Sign in, or use a different email.'],
    ['Email rate limit exceeded', 'Too many attempts. Please wait a few minutes and try again.'],
    ['You can only request this after 60 seconds', 'Too many attempts. Please wait a few minutes and try again.'],
    ['Database error saving new user', "We couldn't create the account right now. Please try again later."],
    ['Complete all required fields with valid contact details.', 'Complete all required fields with valid contact details.'],
    ['Unexpected server error', 'Unexpected server error'],
  ])('shows signup failure %s and retains input for retry', async (original, message) => {
    vi.useRealTimers();
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: original }), { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    state.values[0] = {
      firstName: 'Test', lastName: 'User', email: 'test@example.test', phone: '+63 917 555 0100',
      hatcheryId: 'camiguin-sagay', requestedRole: 'operator',
      address: { country: 'PH', province: '1001800000', city: '1001805000', barangay: '1001805001', street: 'Main St' },
      password: '12345678', confirmPassword: '12345678', termsAccepted: true,
    };
    const navigation = { replace: vi.fn() } as unknown as Parameters<typeof SignUpScreen>[0]['navigation'];
    const renderSignup = () => {
      state.index = 0;
      return SignUpScreen({ navigation, route: { key: 'signup', name: 'SignUp' } });
    };
    find(renderSignup(), (element) => element.props.label === 'Sign up')?.props.onPress?.();
    await vi.waitFor(() => expect(state.values[1]).toBe(false));
    const screen = renderSignup();
    expect(find(screen, (element) => element.props.text === message)).toBeDefined();
    if (original !== message) expect(find(screen, (element) => element.props.children === original)).toBeDefined();
    expect(find(screen, (element) => element.props.label === 'First name')?.props.value).toBe('Test');
    expect(find(screen, (element) => element.props.label === 'Password')?.props.value).toBe('12345678');
    expect(find(screen, (element) => element.props.label === 'Sign up')?.props.disabled).toBe(false);
    find(screen, (element) => element.props.label === 'Sign up')?.props.onPress?.();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(navigation.replace).not.toHaveBeenCalled();
  });
});

describe('email verification screen', () => {
  it('displays the address and offers Gmail only for Google mail addresses', () => {
    const gmail = render('test@gmail.com');
    expect(find(gmail, (element) => element.props.detail?.includes('test@gmail.com') === true)).toBeDefined();
    find(gmail, (element) => element.props.label === 'Open Gmail')?.props.onPress?.();
    expect(openURL).toHaveBeenCalledWith('https://mail.google.com');
    state.values = [];
    expect(find(render('test@example.com'), (element) => element.props.label === 'Open Gmail')).toBeUndefined();
  });

  describe('login screen', () => {
    it('renders in API mode without referencing a removed sample-data mode', () => {
      const navigation = {} as Parameters<typeof LoginScreen>[0]['navigation'];
      const screen = LoginScreen({ navigation, route: { key: 'login', name: 'Login' } });
      expect(find(screen, (element) => element.props.label === 'Sign in')).toBeDefined();
    });
  });

  it('disables resending for 60 seconds and restarts the cooldown after a request', async () => {
    let screen = render('test@example.com');
    expect(find(screen, (element) => element.props.label === 'Resend in 60s')?.props.disabled).toBe(true);
    vi.advanceTimersByTime(60_000);
    screen = render('test@example.com');
    const button = find(screen, (element) => element.props.label === 'Resend verification email');
    expect(button?.props.disabled).toBe(false);
    button?.props.onPress?.();
    await Promise.resolve();
    expect(resend).toHaveBeenCalledWith('https://example.test/functions/v1/api', 'test', 'test@example.com');
    screen = render('test@example.com');
    expect(find(screen, (element) => element.props.label === 'Resend in 60s')?.props.disabled).toBe(true);
  });
});
