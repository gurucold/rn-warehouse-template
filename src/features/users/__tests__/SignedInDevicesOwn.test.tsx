/**
 * WH-432: Every person can see and sign out their own signed-in phones.
 *
 * Covers:
 * 1. /profile Account section row (`profile-signed-in-devices`) across all roles + backend feature gate + missing userProfile.id.
 * 2. /signed-in-devices screen (`signed-in-devices-screen`, single header, `listOwnSessions()`, device_name fallback, tags, IP, last used).
 * 3. Signing out another device via `revokeSession` + `listOwnSessions()` re-read (toast, `Not signed out`, `Not confirmed`).
 * 4. Signing out `This device` (unsent-work refusal before confirmation; central / centralSignedOut / legacy sign-out without `revokeSession`).
 * 5. Offline on open (`signed-in-devices-offline`, no Retry, auto-load on reconnect) and going offline after load (keeps list, revoke alert, current-device sign-out).
 * 6. Refused (`42501`, `PERMISSION_DENIED`), unsupported (`PGRST202`), and generic failure (`signed-in-devices-back` -> `goBackOrSettings`, `signed-in-devices-retry`).
 * 7. Gujarati labels on `/signed-in-devices`.
 */
import React from 'react';
import { expectTwoLineTitle } from '@/tests/helpers/headerTitleRule';
import { act, render, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import ProfileScreen from '../../../../app/profile';
import { INTRODUCED_BY_MIGRATION, resetFacilityRelease, setFacilityRelease } from '@/config/backendFeatures';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { resetRpcSupport } from '@/config/facilityRpcSupport';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { setLanguage } from '@/i18n';
import { goBackOrSettings } from '@/navigation/goBackOrSettings';
import * as sessionDevicesService from '@/services/session-devices-service';
import { signOutEverywhere } from '@/store/centralSignOut';
import { leaveFacility } from '@/store/operatorSwitch';
import { logout } from '@/store/slices/authSlice';
import { showAlert } from '@/utils/alert';
import { showToast } from '@/utils/toast';

const mockActiveServer = {
  origin: 'https://north-cold.example.test',
  instanceId: 'instance-north',
  displayName: 'North',
  companyName: 'North Cold Store',
};

let mockOffline = false;
let mockCentralOn = false;
let mockUnsentCount = 0;
let mockRpc: jest.Mock;
let mockState: Record<string, unknown>;

const mockDispatch = jest.fn((action: unknown) =>
  Object.assign(Promise.resolve(action), { unwrap: async () => ({ localCleared: true }) })
);

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) },
  useIsFocused: () => true,
  useFocusEffect: require('../../../tests/components/focusHarness').useFocusEffect,
}));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => mockOffline }));
jest.mock('@/config/envConfig', () => ({ isCentralLoginConfigured: () => mockCentralOn }));
jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => mockActiveServer,
  onOperatorServerChange: () => () => undefined,
}));
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(),
  getSupabaseClient: jest.fn(),
  getSessionIdentity: jest.fn(async () => null),
}));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/operatorSwitch', () => ({ leaveFacility: jest.fn(async () => 'left') }));
jest.mock('@/store/centralSignOut', () => ({
  deleteFacilityAccount: jest.fn(async () => 'left'),
  signOutEverywhere: jest.fn(async () => ({ ok: true })),
  whileLeaving: (work: () => Promise<unknown>) => work(),
}));
jest.mock('@/store/slices/authSlice', () => ({
  logout: jest.fn((options?: unknown) => ({ type: 'auth/logout', options })),
  deleteAccount: jest.fn((options?: unknown) => ({ type: 'auth/deleteAccount', options })),
  isDeleteAccountRejection: () => false,
  forceLogoutOnInvalidToken: jest.fn(),
}));
jest.mock('@/features/unsent/unsentStore', () => ({
  useUnsentSummary: () => ({
    count: mockUnsentCount,
    sendBy: 0,
    limitReached: false,
    unreadable: false,
    knownWaiting: false,
    fileExists: true,
    waitingForAdmin: 0,
    held: 0,
  }),
  getUnsentSummary: () => ({
    count: mockUnsentCount,
    sendBy: 0,
    limitReached: false,
    unreadable: false,
    knownWaiting: false,
    fileExists: true,
    waitingForAdmin: 0,
    held: 0,
  }),
  ownUnsentCount: () => mockUnsentCount,
  oldestUnsentAgeMs: () => null,
}));
jest.mock('@/services/admin-user-service', () => ({ adminUserService: { getUsersList: jest.fn() } }));
jest.mock('@/navigation/goBackOrSettings', () => ({ goBackOrSettings: jest.fn() }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');

const NOW = new Date('2026-11-01T11:00:00Z').getTime();

const sessionRow = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  device_name: null,
  user_agent: 'WarehouseApp/1.2 (Android 15)',
  created_ip: '203.0.113.0/24',
  created_at: '2026-11-01T10:00:00Z',
  last_refreshed_at: '2026-11-01T10:30:00Z',
  expires_at: '2026-12-01T10:30:00Z',
  is_current: false,
  ...over,
});

const sessionsReply = (sessions: Record<string, unknown>[]) => ({
  data: { success: true, data: { sessions } },
  error: null,
});

function requireOwnSessionsGate(): number {
  const gate = (INTRODUCED_BY_MIGRATION as Record<string, unknown>).ownSessions;
  expect(typeof gate === 'number' && gate >= 249).toBe(true);
  return gate as number;
}

function getSignedInDevicesScreen(): React.ComponentType {
  const screenPath: string = '../../../../app/signed-in-devices';
  const mod = require(screenPath) as { default?: React.ComponentType };
  if (typeof mod?.default !== 'function') {
    throw new Error('Expected app/signed-in-devices.tsx to export a default React component');
  }
  return mod.default;
}

const press = async (element: ReturnType<typeof screen.getByTestId>) => {
  await userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime }).press(element);
};

const confirmAlertButton = async (label = 'Sign out') => {
  const buttons = jest.mocked(showAlert).mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[];
  await act(async () => {
    buttons.find(b => b.text === label)!.onPress!();
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  setLanguage('en');
  resetFacilityRelease();
  resetRpcSupport();
  resetCentralStateForTests();
  mockOffline = false;
  mockCentralOn = false;
  mockUnsentCount = 0;
  mockRpc = jest.fn();
  jest.mocked(getAuthenticatedClient).mockResolvedValue({ rpc: mockRpc } as never);
  jest.mocked(leaveFacility).mockResolvedValue('left');
  jest.mocked(signOutEverywhere).mockResolvedValue({ ok: true });
  mockState = {
    theme: { preference: 'light', brand: 'orange', language: 'en' },
    auth: {
      user: { id: 'auth-1' },
      userProfile: { id: 'profile-1', name: 'Asha Fictional', role: 'staff', mobile: '919000000001' },
    },
  };
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate'] });
});

afterEach(() => {
  setLanguage('en');
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('Case 1: /profile Account row (WH-432)', () => {
  it.each(['staff', 'customer', 'supervisor', 'admin'] as const)(
    'shows "Signed-in devices" first in Account for %s when ownSessions gate is supported and navigates to /signed-in-devices',
    async role => {
      const gate = requireOwnSessionsGate();
      setFacilityRelease(mockActiveServer, {
        backendRelease: 'v0.8.0',
        schemaHead: `${String(gate).padStart(14, '0')}_own_sessions_list`,
      });
      mockState = {
        theme: { preference: 'light', brand: 'orange', language: 'en' },
        auth: {
          user: { id: 'auth-1' },
          userProfile: { id: 'profile-1', name: 'Asha Fictional', role, mobile: '919000000001' },
        },
      };

      await render(<ProfileScreen />);
      const accountSection = screen.getByTestId('settings-section-account');
      const buttons = within(accountSection).getAllByRole('button');
      expect(buttons[0].props.testID).toBe('profile-signed-in-devices');
      expect(within(buttons[0]).getByText('Signed-in devices')).toBeOnTheScreen();

      await press(screen.getByTestId('profile-signed-in-devices'));
      expect(router.push).toHaveBeenCalledWith('/signed-in-devices');
    }
  );

  it('places "Signed-in devices" before "Leave this facility" when central login is active', async () => {
    const gate = requireOwnSessionsGate();
    setFacilityRelease(mockActiveServer, {
      backendRelease: 'v0.8.0',
      schemaHead: `${String(gate).padStart(14, '0')}_own_sessions_list`,
    });
    mockCentralOn = true;
    setCentralState({ status: 'signedIn', user: { id: 'asha', phoneNumber: '919000000001', name: null, createdAt: '' } });

    await render(<ProfileScreen />);
    const accountSection = screen.getByTestId('settings-section-account');
    const buttons = within(accountSection).getAllByRole('button');
    expect(buttons[0].props.testID).toBe('profile-signed-in-devices');
    expect(buttons[1].props.testID).toBe('account-leave-facility');
  });

  it('hides "Signed-in devices" when schemaHead is below ownSessions gate or absent', async () => {
    resetFacilityRelease();
    await render(<ProfileScreen />);
    expect(screen.getByTestId('settings-section-account')).toBeOnTheScreen();
    expect(screen.queryByTestId('profile-signed-in-devices')).not.toBeOnTheScreen();

    const gate = requireOwnSessionsGate();
    setFacilityRelease(mockActiveServer, {
      backendRelease: 'v0.8.0',
      schemaHead: `${String(gate - 1).padStart(14, '0')}_older`,
    });
    await screen.rerender(<ProfileScreen />);
    expect(screen.queryByTestId('profile-signed-in-devices')).not.toBeOnTheScreen();
  });

  it('hides "Signed-in devices" when userProfile.id is absent even when ownSessions gate is supported', async () => {
    const gate = requireOwnSessionsGate();
    setFacilityRelease(mockActiveServer, {
      backendRelease: 'v0.8.0',
      schemaHead: `${String(gate).padStart(14, '0')}_own_sessions_list`,
    });
    mockState = {
      theme: { preference: 'light', brand: 'orange', language: 'en' },
      auth: {
        user: { id: 'auth-1' },
        userProfile: { id: undefined, name: 'Asha Fictional', role: 'staff', mobile: '919000000001' },
      },
    };

    await render(<ProfileScreen />);
    expect(screen.queryByTestId('profile-signed-in-devices')).not.toBeOnTheScreen();
  });
});

describe('Case 2: /signed-in-devices screen', () => {
  it('renders screen with a single header, loads via listOwnSessions(), and shows device_name / user_agent fallback, This device tag, IP, and last used', async () => {
    const Screen = getSignedInDevicesScreen();
    const listUserSessionsSpy = jest.spyOn(sessionDevicesService, 'listUserSessions');
    mockRpc.mockResolvedValue(
      sessionsReply([
        sessionRow('s1', { device_name: 'Samsung SM-A156E (7F3A)', is_current: true }),
        sessionRow('s2', { device_name: null, user_agent: 'WarehouseApp/1.2 (Android 15)', created_ip: '2001:db8:1::/48' }),
      ])
    );

    await render(<Screen />);
    expect(await screen.findByTestId('session-row-s1')).toBeOnTheScreen();
    expect(screen.getByTestId('signed-in-devices-screen')).toBeOnTheScreen();
    expect(screen.getAllByRole('header', { name: 'Signed-in devices' })).toHaveLength(1);
    expect(screen.getAllByText('Signed-in devices')).toHaveLength(1);

    expect(mockRpc).toHaveBeenCalledWith('list_own_sessions');
    expect(mockRpc).not.toHaveBeenCalledWith('list_user_sessions', expect.anything());
    expect(listUserSessionsSpy).not.toHaveBeenCalled();

    expect(screen.getByText('Samsung SM-A156E (7F3A)')).toBeOnTheScreen();
    expect(screen.getByText('WarehouseApp 1.2 · Android 15')).toBeOnTheScreen();
    expect(screen.getByText('This device')).toBeOnTheScreen();
    expect(screen.getByText('From 203.0.113.0/24')).toBeOnTheScreen();
    expect(screen.getByText('From 2001:db8:1::/48')).toBeOnTheScreen();
    expect(screen.getAllByText('Last used 30 min ago')).toHaveLength(2);
  });
});

describe('Case 3: Sign out another device on /signed-in-devices', () => {
  it('prompts with confirmMessage, revokes, re-reads via listOwnSessions(), and shows toast when gone', async () => {
    const Screen = getSignedInDevicesScreen();
    mockRpc
      .mockResolvedValueOnce(sessionsReply([sessionRow('s1', { is_current: true }), sessionRow('s2', { device_name: 'Pixel 8 (1A2B)' })]))
      .mockResolvedValueOnce({ data: { success: true, revoked_current: false }, error: null })
      .mockResolvedValueOnce(sessionsReply([sessionRow('s1', { is_current: true })]));

    await render(<Screen />);
    await screen.findByTestId('session-row-s2');
    await press(screen.getByTestId('session-signout-s2'));
    expect(showAlert).toHaveBeenCalledWith(
      'Sign out this device?',
      'This device will need to sign in again.',
      expect.any(Array)
    );

    await confirmAlertButton();
    expect(mockRpc).toHaveBeenNthCalledWith(1, 'list_own_sessions');
    expect(mockRpc).toHaveBeenNthCalledWith(2, 'revoke_session', { p_session_id: 's2' });
    expect(mockRpc).toHaveBeenNthCalledWith(3, 'list_own_sessions');
    expect(showToast).toHaveBeenCalledWith('Device signed out.');
    expect(screen.queryByTestId('session-row-s2')).not.toBeOnTheScreen();
  });

  it('shows Not signed out alert when the session is still listed after revoke', async () => {
    const Screen = getSignedInDevicesScreen();
    mockRpc
      .mockResolvedValueOnce(sessionsReply([sessionRow('s2')]))
      .mockResolvedValueOnce({ data: { success: true, revoked_current: false }, error: null })
      .mockResolvedValueOnce(sessionsReply([sessionRow('s2')]));

    await render(<Screen />);
    await screen.findByTestId('session-row-s2');
    await press(screen.getByTestId('session-signout-s2'));
    await confirmAlertButton();

    expect(showAlert).toHaveBeenLastCalledWith('Not signed out', expect.stringContaining('still signed in'));
    expect(showToast).not.toHaveBeenCalled();
  });

  it('shows Not confirmed alert when re-read fails after revoke', async () => {
    const Screen = getSignedInDevicesScreen();
    mockRpc
      .mockResolvedValueOnce(sessionsReply([sessionRow('s2')]))
      .mockResolvedValueOnce({ data: { success: true, revoked_current: false }, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: '500', message: '' } });

    await render(<Screen />);
    await screen.findByTestId('session-row-s2');
    await press(screen.getByTestId('session-signout-s2'));
    await confirmAlertButton();

    expect(showAlert).toHaveBeenLastCalledWith('Not confirmed', expect.stringContaining('not known'));
    expect(showToast).not.toHaveBeenCalled();
  });
});

describe('Case 4: Sign out This device on /signed-in-devices', () => {
  it('refuses before showing confirmation when unsent work is present', async () => {
    const Screen = getSignedInDevicesScreen();
    mockUnsentCount = 1;
    mockRpc.mockResolvedValueOnce(sessionsReply([sessionRow('s1', { is_current: true })]));

    await render(<Screen />);
    await screen.findByTestId('session-row-s1');
    await press(screen.getByTestId('session-signout-s1'));

    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(showAlert).toHaveBeenCalledWith(
      "Can't sign out yet",
      '1 item recorded on this phone is not sent yet. Send it first, then try again.',
      expect.any(Array)
    );
    expect(showAlert).not.toHaveBeenCalledWith('Sign out this device?', expect.anything(), expect.anything());
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(signOutEverywhere).not.toHaveBeenCalled();
    expect(leaveFacility).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });

  it('runs signOutEverywhere in central mode without calling revokeSession', async () => {
    const Screen = getSignedInDevicesScreen();
    mockCentralOn = true;
    setCentralState({ status: 'signedIn', user: { id: 'asha', phoneNumber: '919000000001', name: null, createdAt: '' } });
    mockRpc.mockResolvedValueOnce(sessionsReply([sessionRow('s1', { is_current: true })]));

    await render(<Screen />);
    await screen.findByTestId('session-row-s1');
    await press(screen.getByTestId('session-signout-s1'));
    expect(showAlert).toHaveBeenCalledWith(
      'Sign out this device?',
      'This is the device you are using now. You will be signed out here.',
      expect.any(Array)
    );

    await confirmAlertButton();
    expect(signOutEverywhere).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(leaveFacility).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });

  it('runs leaveFacility in centralSignedOut mode without calling revokeSession', async () => {
    const Screen = getSignedInDevicesScreen();
    mockCentralOn = true;
    setCentralState({ status: 'signedOut' });
    mockRpc.mockResolvedValueOnce(sessionsReply([sessionRow('s1', { is_current: true })]));

    await render(<Screen />);
    await screen.findByTestId('session-row-s1');
    await press(screen.getByTestId('session-signout-s1'));
    await confirmAlertButton();

    expect(leaveFacility).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(signOutEverywhere).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });

  it('runs logout() and router.replace(/login) in legacy mode without calling revokeSession', async () => {
    const Screen = getSignedInDevicesScreen();
    mockCentralOn = false;
    mockRpc.mockResolvedValueOnce(sessionsReply([sessionRow('s1', { is_current: true })]));

    await render(<Screen />);
    await screen.findByTestId('session-row-s1');
    await press(screen.getByTestId('session-signout-s1'));
    await confirmAlertButton();

    expect(logout).toHaveBeenCalledWith();
    expect(logout).not.toHaveBeenCalledWith({ localOnly: true });
    expect(router.replace).toHaveBeenCalledWith('/login');
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });
});

describe('Case 5: Offline behaviour on /signed-in-devices', () => {
  it('shows signed-in-devices-offline with no Retry when opened offline, and auto-loads on reconnect', async () => {
    const Screen = getSignedInDevicesScreen();
    mockOffline = true;
    mockRpc.mockResolvedValueOnce(sessionsReply([sessionRow('s1', { device_name: 'Samsung SM-A156E (7F3A)', is_current: true })]));

    await render(<Screen />);
    expect(screen.getByTestId('signed-in-devices-offline')).toBeOnTheScreen();
    expect(screen.getByText('This needs a connection. It will load when you reconnect.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
    expect(mockRpc).not.toHaveBeenCalled();

    mockOffline = false;
    await screen.rerender(<Screen />);
    expect(await screen.findByText('Samsung SM-A156E (7F3A)')).toBeOnTheScreen();
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('list_own_sessions');
    expect(screen.queryByTestId('signed-in-devices-offline')).not.toBeOnTheScreen();
  });

  it('keeps the loaded list when going offline later, shows signOutFailed for another device, and still runs normal sign-out for This device', async () => {
    const Screen = getSignedInDevicesScreen();
    mockRpc
      .mockResolvedValueOnce(
        sessionsReply([
          sessionRow('s1', { device_name: 'Samsung SM-A156E (7F3A)', is_current: true }),
          sessionRow('s2', { device_name: 'Other Phone (4C12)', is_current: false }),
        ])
      )
      .mockResolvedValueOnce({ data: { success: false }, error: null, status: 500 });

    await render(<Screen />);
    await screen.findByTestId('session-row-s1');

    mockOffline = true;
    await screen.rerender(<Screen />);
    expect(screen.queryByTestId('signed-in-devices-offline')).not.toBeOnTheScreen();
    expect(screen.getByText('Samsung SM-A156E (7F3A)')).toBeOnTheScreen();
    expect(screen.getByText('Other Phone (4C12)')).toBeOnTheScreen();

    await press(screen.getByTestId('session-signout-s2'));
    await confirmAlertButton();
    expect(showAlert).toHaveBeenLastCalledWith("Couldn't sign out", "Couldn't sign out this device. Try again.");

    mockUnsentCount = 2;
    await press(screen.getByTestId('session-signout-s1'));
    expect(showAlert).toHaveBeenLastCalledWith(
      "Can't sign out yet",
      '2 items recorded on this phone are not sent yet. Send them first, then try again.',
      expect.any(Array)
    );

    mockUnsentCount = 0;
    await press(screen.getByTestId('session-signout-s1'));
    await confirmAlertButton();
    expect(logout).toHaveBeenCalledWith();
    expect(router.replace).toHaveBeenCalledWith('/login');
  });
});

describe('Case 6: Refused, unsupported, and retry states on /signed-in-devices', () => {
  it.each([
    ['42501', { data: null, error: { code: '42501', message: 'permission denied' } }],
    ['PERMISSION_DENIED', { data: { success: false, error: 'PERMISSION_DENIED', message: 'denied' }, error: null }],
  ])('renders notAllowed with Back button calling goBackOrSettings on %s', async (_label, reply) => {
    const Screen = getSignedInDevicesScreen();
    mockRpc.mockResolvedValueOnce(reply);

    await render(<Screen />);
    expect(await screen.findByText('You are not allowed to do this.')).toBeOnTheScreen();
    expect(screen.queryByTestId('signed-in-devices-retry')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();

    await press(screen.getByTestId('signed-in-devices-back'));
    expect(goBackOrSettings).toHaveBeenCalledTimes(1);
  });

  it('renders unsupported message with Back button calling goBackOrSettings on PGRST202', async () => {
    const Screen = getSignedInDevicesScreen();
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.list_own_sessions' },
    });

    await render(<Screen />);
    expect(await screen.findByText("This facility's server cannot list signed-in devices yet.")).toBeOnTheScreen();
    expect(screen.queryByTestId('signed-in-devices-retry')).not.toBeOnTheScreen();

    await press(screen.getByTestId('signed-in-devices-back'));
    expect(goBackOrSettings).toHaveBeenCalledTimes(1);
  });

  it('renders generic failure with signed-in-devices-retry that retries listOwnSessions()', async () => {
    const Screen = getSignedInDevicesScreen();
    mockRpc
      .mockResolvedValueOnce({ data: null, error: { code: '500', message: '' } })
      .mockResolvedValueOnce(sessionsReply([sessionRow('s1', { device_name: 'Recovered Phone (9Z10)', is_current: true })]));

    await render(<Screen />);
    expect(await screen.findByText("Couldn't load the signed-in devices.")).toBeOnTheScreen();

    await press(screen.getByTestId('signed-in-devices-retry'));
    expect(await screen.findByText('Recovered Phone (9Z10)')).toBeOnTheScreen();
    expect(mockRpc).toHaveBeenCalledTimes(2);
    expect(mockRpc).toHaveBeenNthCalledWith(2, 'list_own_sessions');
  });
});

describe('Case 7: Gujarati labels on /signed-in-devices', () => {
  it('renders Gujarati title once, This device tag, and sign-out button label', async () => {
    setLanguage('gu');
    const Screen = getSignedInDevicesScreen();
    mockRpc.mockResolvedValueOnce(sessionsReply([sessionRow('s1', { device_name: 'Samsung SM-A156E (7F3A)', is_current: true })]));

    await render(<Screen />);
    expect(await screen.findByTestId('session-row-s1')).toBeOnTheScreen();
    expect(screen.getAllByText('લૉગિન થયેલા ઉપકરણો')).toHaveLength(1);
    expect(screen.getByText('આ ઉપકરણ')).toBeOnTheScreen();
    expect(screen.getByText('આ ઉપકરણ લૉગઆઉટ કરો')).toBeOnTheScreen();
  });
});

describe('Case 8: header title (WH-535)', () => {
  it.each([
    ['en', 'Signed-in devices'],
    ['gu', 'લૉગિન થયેલા ઉપકરણો'],
  ] as const)('allows two lines and takes the width between the sides (%s)', async (language, title) => {
    setLanguage(language);
    const Screen = getSignedInDevicesScreen();
    mockRpc.mockResolvedValueOnce(sessionsReply([sessionRow('s1', { is_current: true })]));
    await render(<Screen />);
    expect(await screen.findByTestId('session-row-s1')).toBeOnTheScreen();
    expectTwoLineTitle(title);
  });
});
