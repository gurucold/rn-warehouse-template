/**
 * The central code step starts one check per code. Real app/central-otp.tsx, real
 * CodeEntryForm, real centralSession.ts; only the network and the secure store are
 * stand-ins.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import CentralOtpScreen from '../../../app/central-otp';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { resetCentralSessionForTests, restoreCentralSession } from '@/config/centralSession';
import { showAlert } from '@/utils/alert';
import { showToast } from '@/utils/toast';

const WRONG_CODE = 'That code is wrong or has expired. Check it, or ask for a new code.';

const mockState = { theme: { preference: 'light', brand: 'orange' }, auth: {} };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => {
  const navigation = { addListener: jest.fn(() => () => undefined) };
  return {
    router: {
      back: jest.fn(), push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(),
      canDismiss: jest.fn(() => false), dismissAll: jest.fn(),
    },
    useNavigation: () => navigation,
  };
});
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/config/envConfig', () => ({
  getCentralLoginConfig: () => ({ origin: 'https://identity.example.test', issuer: 'https://identity.example.test' }),
  isCentralLoginConfigured: () => true,
  TERMS_VERSION: '2025-12',
}));

const secure = new Map<string, string>();
const fetchMock = jest.fn();
const originalFetch = global.fetch;
const reply = (status: number, body: unknown) => ({ ok: status < 300, status, url: '', headers: { get: () => null }, json: async () => body });

/** Every promise chain that can run, runs; timers stay where they are. */
const settle = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };
const verifyCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/v1/otp/verify'));

beforeEach(async () => {
  secure.clear();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  jest.mocked(showAlert).mockClear();
  jest.mocked(showToast).mockClear();
  jest.mocked(router.replace).mockClear();
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => secure.get(key) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { secure.set(key, value); });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { secure.delete(key); });
  resetCentralSessionForTests();
  resetCentralStateForTests();
  await restoreCentralSession();
  setCentralState({ signInPhone: '+919000000001' });
});
afterEach(() => {
  jest.useRealTimers();
});
afterAll(() => { global.fetch = originalFetch; });

const input = () => screen.getByLabelText('Verification code');
const verifyButton = () => screen.getByRole('button', { name: 'Verify code' });
const setup = () => userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
/** The screen drawn and the six digits typed. */
const start = async () => {
  const user = setup();
  await render(<CentralOtpScreen />);
  await user.type(input(), '482913');
  return user;
};
/** Two presses that reach the button in one go, before React has drawn "verifying" (a double tap). */
const doublePress = async () => {
  const click = verifyButton().props.onClick as (event: unknown) => void;
  await act(async () => { click({}); click({}); await settle(); });
};

describe('the central code step', () => {
  it('R7. "Verify code" pressed within 300 ms of the sixth digit starts ONE check', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(() => new Promise(() => undefined)); // the answer is on its way
    const user = await start();
    await act(async () => { jest.advanceTimersByTime(150); });
    await user.press(verifyButton());
    await act(async () => { await settle(); });
    await act(async () => { jest.advanceTimersByTime(1000); await settle(); });
    expect(verifyCalls()).toHaveLength(1);
  });

  it('R7b. two submits in the same frame (before the screen has drawn "verifying") start ONE check', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(() => new Promise(() => undefined));
    await start();
    await doublePress();
    await act(async () => { jest.advanceTimersByTime(1000); await settle(); });
    expect(verifyCalls()).toHaveLength(1);
  });

  it('R7c. nothing pressed: the sixth digit starts ONE check, 300 ms later (the auto-submit is unchanged)', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(() => new Promise(() => undefined));
    await start();
    await act(async () => { jest.advanceTimersByTime(299); await settle(); });
    expect(verifyCalls()).toHaveLength(0);
    await act(async () => { jest.advanceTimersByTime(1); await settle(); });
    expect(verifyCalls()).toHaveLength(1);
    await act(async () => { jest.advanceTimersByTime(2000); await settle(); });
    expect(verifyCalls()).toHaveLength(1);
  });

  it('R7d. a wrong code answered before the 300 ms timer would fire: ONE check, ONE message', async () => {
    jest.useFakeTimers();
    // The answer comes at once, so the screen is free again when the sixth-digit timer is due.
    fetchMock.mockImplementation(async () => reply(401, { error: { code: 'invalid_code', message: 'x' } }));
    const user = await start();
    await act(async () => { jest.advanceTimersByTime(150); });
    await user.press(verifyButton());
    await act(async () => { await settle(); });
    expect(verifyCalls()).toHaveLength(1);
    await act(async () => { jest.advanceTimersByTime(1000); await settle(); });
    expect(verifyCalls()).toHaveLength(1);
    expect(screen.getAllByText(WRONG_CODE)).toHaveLength(1);
    expect(showAlert).not.toHaveBeenCalled();
  });

  it('R7e. a wrong code, then "Verify code" again: two checks in total (the guard is released after the first)', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(async () => reply(401, { error: { code: 'invalid_code', message: 'x' } }));
    const user = await start();
    await user.press(verifyButton());
    await act(async () => { await settle(); });
    expect(verifyCalls()).toHaveLength(1);
    expect(screen.getByTestId('code-refusal')).toHaveTextContent(WRONG_CODE);
    await user.press(verifyButton());
    await act(async () => { await settle(); });
    expect(verifyCalls()).toHaveLength(2);
    expect(screen.getByTestId('code-refusal')).toHaveTextContent(WRONG_CODE);
    expect(showAlert).not.toHaveBeenCalled();
  });

  it('too many wrong codes shows inline with the words the dialog had, and no dialog', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(async () => reply(429, { error: { code: 'too_many_attempts', message: 'x' } }));
    const user = await start();
    await user.press(verifyButton());
    await act(async () => { await settle(); });
    expect(screen.getByTestId('code-refusal')).toHaveTextContent('Too many wrong codes. Ask for a new code.');
    expect(showAlert).not.toHaveBeenCalled();
  });

  it('the short-code line goes when a digit is typed, and the short code is never sent', async () => {
    jest.useFakeTimers();
    const user = setup();
    await render(<CentralOtpScreen />);
    await user.type(input(), '4829');
    await user.press(verifyButton());
    expect(screen.getByTestId('code-refusal')).toHaveTextContent('Enter all 6 digits of the code we sent you.');
    await user.type(input(), '1');
    expect(screen.queryByTestId('code-refusal')).not.toBeOnTheScreen();
    expect(showAlert).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(1000); await settle(); });
    expect(verifyCalls()).toHaveLength(0);
  });

  it('a new code sent clears the refusal and says so by toast, not a dialog', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(async url => String(url).endsWith('/v1/otp/request')
      ? reply(200, { resend_after_seconds: 60 })
      : reply(401, { error: { code: 'invalid_code', message: 'x' } }));
    const user = await start();
    await user.press(verifyButton());
    await act(async () => { await settle(); });
    expect(screen.getByTestId('code-refusal')).toBeOnTheScreen();
    await act(async () => { jest.advanceTimersByTime(60000); await settle(); });
    await user.press(screen.getByRole('button', { name: 'Resend code' }));
    await act(async () => { await settle(); });
    expect(screen.queryByTestId('code-refusal')).not.toBeOnTheScreen();
    expect(showToast).toHaveBeenCalledWith('A new code was sent to +91 90000 00001.');
    expect(showAlert).not.toHaveBeenCalled();
  });
});
