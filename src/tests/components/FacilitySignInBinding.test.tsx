/**
 * Facility SMS sign-in screens (app/login.tsx and app/otp.tsx) must bind each
 * sign-in and resend request to the facility origin captured for that screen,
 * even if getActiveOperatorServer() changes before submit or resend.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import LoginScreen from '../../../app/login';
import OTPScreen from '../../../app/otp';
import { signInWithPhone, verifyOTP } from '@/config/supabaseConfig';
import { clearSignInDraft } from '@/utils/signInDraft';

const FACILITY_A = {
  origin: 'https://facility-a.example.test',
  instanceId: 'instance-a',
  displayName: 'Facility A',
  companyName: 'Facility A Cold Store',
};
const FACILITY_B = {
  origin: 'https://facility-b.example.test',
  instanceId: 'instance-b',
  displayName: 'Facility B',
  companyName: 'Facility B Cold Store',
};

let mockServer = FACILITY_A;
const mockState = {
  theme: { preference: 'light', brand: 'orange', language: 'en' as const },
  auth: {
    phoneNumber: '+919000000001',
    isVerifyingOTP: false,
    isAuthenticating: false,
  },
};

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'Ionicons',
  MaterialCommunityIcons: 'MaterialCommunityIcons',
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() },
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => mockServer,
}));
jest.mock('@/config/centralFacilities', () => ({
  noteFacilitySmsSignIn: jest.fn(),
}));
jest.mock('@/config/supabaseConfig', () => ({
  getPendingEnrollmentToken: jest.fn(() => new Promise(() => undefined)),
  signInWithPhone: jest.fn(async () => ({ success: true, data: {} })),
  verifyOTP: jest.fn(async () => ({ success: false, error: 'Invalid code' })),
}));

beforeEach(() => {
  jest.clearAllMocks();
  clearSignInDraft();
  mockServer = FACILITY_A;
});

afterEach(() => {
  jest.useRealTimers();
});

describe('WH-430: screen forwarding of captured facility origin', () => {
  it('app/otp.tsx captures getActiveOperatorServer()?.origin at mount and forwards it to verifyOTP after a server switch', async () => {
    jest.useFakeTimers();
    const user = userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
    await render(<OTPScreen />);

    mockServer = FACILITY_B;
    await screen.rerender(<OTPScreen />);

    await user.type(screen.getByLabelText('Verification code'), '482913');
    await user.press(screen.getByRole('button', { name: 'Verify code' }));

    expect(verifyOTP).toHaveBeenCalledTimes(1);
    expect(verifyOTP).toHaveBeenCalledWith(
      '+919000000001',
      '482913',
      undefined,
      FACILITY_A.origin
    );
  });

  it('app/otp.tsx forwards the mount-time facility origin to signInWithPhone on resend after a server switch', async () => {
    jest.useFakeTimers();
    const user = userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
    await render(<OTPScreen />);

    mockServer = FACILITY_B;
    await act(async () => {
      jest.advanceTimersByTime(60000);
    });

    await user.press(screen.getByRole('button', { name: 'Resend code' }));

    expect(signInWithPhone).toHaveBeenCalledTimes(1);
    expect(signInWithPhone).toHaveBeenCalledWith('+919000000001', FACILITY_A.origin);
  });

  it('app/login.tsx forwards the facility origin shown on the screen to signInWithPhone even if getActiveOperatorServer changes before submit', async () => {
    const user = userEvent.setup({ delay: 0 });
    await render(<LoginScreen />);

    await user.paste(screen.getByPlaceholderText('98765 43210'), '9876543210');
    mockServer = FACILITY_B;
    await user.press(screen.getByRole('button', { name: 'Send code' }));

    expect(signInWithPhone).toHaveBeenCalledTimes(1);
    expect(signInWithPhone).toHaveBeenCalledWith('+919876543210', FACILITY_A.origin);
  });
});
