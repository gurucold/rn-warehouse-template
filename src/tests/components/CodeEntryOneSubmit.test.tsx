/**
 * One press of "Verify code" starts one check on the screens that draw the shared code form
 * (src/components/auth/CodeEntryForm.tsx): a facility's own SMS sign-in (app/otp.tsx) and the
 * linking step (app/facility-link.tsx). The central code step has its own file
 * (CentralOtpOneCheck.test.tsx).
 *
 * The form arms a 300 ms submit when the sixth digit is typed. A press of the button before
 * that timer fires must take the timer's place, not add to it. The real screens and the real
 * form run; only the network calls and navigation are stand-ins, and the check never answers
 * (the person is still waiting), so every call is counted.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import OTPScreen from '../../../app/otp';
import FacilityLinkScreen from '../../../app/facility-link';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { verifyOTP } from '@/config/supabaseConfig';
import { completeFacilityLink } from '@/config/openFacility';
import { showAlert } from '@/utils/alert';

const mockState = {
  theme: { preference: 'light', brand: 'orange' },
  auth: { phoneNumber: '+919000000001', isVerifyingOTP: false, isAuthenticating: false },
};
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
jest.mock('@/config/supabaseConfig', () => ({
  verifyOTP: jest.fn(() => new Promise(() => undefined)),
  signInWithPhone: jest.fn(),
}));
jest.mock('@/config/openFacility', () => ({
  completeFacilityLink: jest.fn(() => new Promise(() => undefined)),
  resendFacilityLinkCode: jest.fn(),
  cancelFacilityLink: jest.fn(),
}));

/** Every promise chain that can run, runs; timers stay where they are. */
const settle = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };
const input = () => screen.getByLabelText('Verification code');
const verifyButton = () => screen.getByRole('button', { name: 'Verify code' });
const setup = () => userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
/** The screen drawn and the digits typed. */
const start = async (ui: React.ReactElement, digits = '482913') => {
  const user = setup();
  await render(ui);
  await user.type(input(), digits);
  return user;
};
/** The button's click handler as drawn now; calling it later is a tap on a button the screen has not redrawn yet. */
const clickNow = () => verifyButton().props.onClick as (event: unknown) => void;

/**
 * What each screen does with the code 482913: the call that starts its check, what it is called
 * with, and how to make the next check answer "wrong code" (the check never answers otherwise).
 */
const SCREENS = [
  {
    name: 'app/otp.tsx (facility SMS sign-in)',
    screen: <OTPScreen />,
    started: () => jest.mocked(verifyOTP),
    args: ['+919000000001', '482913'],
    answerWrongOnce: () => jest.mocked(verifyOTP).mockResolvedValueOnce({ success: false, error: 'Invalid code' } as never),
  },
  {
    name: 'app/facility-link.tsx (linking step)',
    screen: <FacilityLinkScreen />,
    started: () => jest.mocked(completeFacilityLink),
    args: ['482913'],
    answerWrongOnce: () => jest.mocked(completeFacilityLink).mockResolvedValueOnce({ kind: 'failed', message: 'Wrong code' } as never),
  },
];

beforeEach(() => {
  jest.mocked(verifyOTP).mockClear();
  jest.mocked(completeFacilityLink).mockClear();
  jest.mocked(showAlert).mockClear();
  resetCentralStateForTests();
  setCentralState({ pendingLink: { origin: 'https://north-cold.example.test', name: 'North Cold Store', phoneNumber: '919000000001' } });
});
afterEach(() => {
  jest.useRealTimers();
});

describe.each(SCREENS)('$name', ({ screen: ui, started, args, answerWrongOnce }) => {
  it('"Verify code" pressed 150 ms after the sixth digit starts ONE check, also after the 300 ms timer would have fired', async () => {
    jest.useFakeTimers();
    const user = await start(ui);
    await act(async () => { jest.advanceTimersByTime(150); });
    expect(started()).not.toHaveBeenCalled();
    await user.press(verifyButton());
    await act(async () => { await settle(); });
    expect(started()).toHaveBeenCalledTimes(1);
    await act(async () => { jest.advanceTimersByTime(1000); await settle(); });
    expect(started()).toHaveBeenCalledTimes(1);
    expect(started()).toHaveBeenCalledWith(...args);
  });

  it('with nothing pressed the sixth digit starts ONE check, 300 ms later', async () => {
    jest.useFakeTimers();
    await start(ui);
    await act(async () => { jest.advanceTimersByTime(299); await settle(); });
    expect(started()).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(1); await settle(); });
    expect(started()).toHaveBeenCalledTimes(1);
    await act(async () => { jest.advanceTimersByTime(2000); await settle(); });
    expect(started()).toHaveBeenCalledTimes(1);
  });

  it('two presses of "Verify code" in one frame (before the screen has drawn "verifying") start ONE check', async () => {
    jest.useFakeTimers();
    await start(ui);
    const pressNow = clickNow();
    await act(async () => { pressNow({}); pressNow({}); await settle(); });
    await act(async () => { jest.advanceTimersByTime(1000); await settle(); });
    expect(started()).toHaveBeenCalledTimes(1);
    expect(started()).toHaveBeenCalledWith(...args);
  });

  it('a press right after the 300 ms timer fired, before the screen has redrawn, starts ONE check', async () => {
    jest.useFakeTimers();
    await start(ui);
    const pressNow = clickNow(); // the button as drawn before the timer fires
    await act(async () => { jest.advanceTimersByTime(300); pressNow({}); await settle(); });
    await act(async () => { jest.advanceTimersByTime(1000); await settle(); });
    expect(started()).toHaveBeenCalledTimes(1);
    expect(started()).toHaveBeenCalledWith(...args);
  });

  it('after a wrong code a second press starts a second check (the guard is released)', async () => {
    jest.useFakeTimers();
    answerWrongOnce();
    const user = await start(ui);
    await user.press(verifyButton());
    await act(async () => { await settle(); });
    expect(started()).toHaveBeenCalledTimes(1);
    expect(jest.mocked(showAlert).mock.calls.map(call => call[0])).toEqual(["Couldn't verify the code"]);
    await user.press(verifyButton());
    await act(async () => { await settle(); });
    expect(started()).toHaveBeenCalledTimes(2);
  });

  it('a short code is not sent; the line under the boxes says so and no timer sends it later', async () => {
    jest.useFakeTimers();
    const user = await start(ui, '4829');
    await user.press(verifyButton());
    await act(async () => { await settle(); });
    expect(screen.getByTestId('code-refusal')).toHaveTextContent('Enter all 6 digits of the code we sent you.');
    expect(showAlert).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(2000); await settle(); });
    expect(started()).not.toHaveBeenCalled();
  });
});
