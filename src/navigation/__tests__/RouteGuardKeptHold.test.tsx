/**
 * WH-543, slice 6 (contract product/tech/wh-543-keep-facility-records.md section 5 "Before the first screen", section 15 answer 10):
 * the route guard holds the start splash, and mounts no screen, while a person is signed in to the association and the kept
 * records' owner check is running (`isKeptPurging()`) or has not yet run in this run of the app (`!isKeptOwnerSettled()`). With
 * nobody signed in to the association there is nothing to hold (Product Q5).
 *
 * Real: `useRootRouteGuard` and `GuardedScreen` as app/_layout.tsx wires them, the central state, `settleKeptOwner` and its two
 * flags, the kept index. Faked: the router, the store hook, the theme, the build's central setting (as RouteGuardCentral.test.tsx),
 * and the phone's edges the kept-facilities module loads (network state, SQLite, files, Sentry).
 * What the splash looks like is Design's; these tests assert only that the screen is not there while the hold is on.
 */
import React from 'react';
import { Text } from 'react-native';
import { act, render as rntlRender, screen } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { GuardedScreen, useRootRouteGuard } from '../RouteGuard';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { isKeptOwnerSettled, isKeptPurging, resetKeptOwnerForTests, settleKeptOwner } from '@/features/kept-facilities/keptFacilities';

const mockReplace = jest.fn();
let mockSegments: string[] = [];
const mockAuth: { userProfile: unknown; session: unknown; user: unknown } = { userProfile: null, session: null, user: null };

jest.mock('expo-router', () => {
  const router = { replace: (...args: unknown[]) => mockReplace(...args) };
  const navigationRef = { isReady: () => true, addListener: () => () => undefined };
  return { useRouter: () => router, useSegments: () => mockSegments, useNavigationContainerRef: () => navigationRef };
});
jest.mock('@/store/hooks', () => ({
  useAppSelector: (select: (state: unknown) => unknown) => select({ auth: mockAuth }),
}));
jest.mock('@/hooks/useTheme', () => ({
  useTokens: () => ({ background: { base: 'bg' }, brand: { tint: 'tint' } }),
}));
jest.mock('@/config/envConfig', () => ({ isCentralLoginConfigured: () => true }));
jest.mock('react-redux', () => ({ useDispatch: jest.fn(), useSelector: jest.fn(), useStore: jest.fn() }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '0.1.0' } } }));
jest.mock('@/config/sentryConfig', () => ({
  setSentryUser: jest.fn(), clearSentryUser: jest.fn(), captureException: jest.fn(), captureMessage: jest.fn(), addBreadcrumb: jest.fn(),
}));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    configure: jest.fn(), addEventListener: jest.fn(() => () => {}), refresh: jest.fn(async () => ({})),
    fetch: jest.fn(async () => ({ type: 'wifi', isConnected: true, isInternetReachable: true, details: null })),
  },
}));
jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/fakeExpoSqlite').expoSqliteModule(), { virtual: true });
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());
jest.mock('expo-file-system/legacy', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule(), { virtual: true });

const USER = { id: 'central-user-1', phoneNumber: '919000000001', name: null, createdAt: '' };

function Root({ routeName }: { routeName: string }) {
  useRootRouteGuard(true);
  return (
    <GuardedScreen routeName={routeName}>
      <Text>screen content</Text>
    </GuardedScreen>
  );
}
async function render(routeName: string, segments: string[]) {
  mockSegments = segments;
  await rntlRender(<Root routeName={routeName} />);
}
const content = () => screen.queryByText('screen content');

beforeEach(async () => {
  mockReplace.mockReset();
  await AsyncStorage.clear();
  resetCentralStateForTests();
  resetKeptOwnerForTests();
});
afterEach(() => { jest.restoreAllMocks(); });

describe('§5 the owner check has not yet run in this run of the app', () => {
  it('§5 signed in to the association: My facilities is not mounted', async () => {
    setCentralState({ status: 'signedIn', user: USER });
    expect(isKeptOwnerSettled()).toBe(false);
    await render('facilities', ['facilities']);
    expect(content()).not.toBeOnTheScreen();
  });

  it('§5 once the owner check has finished, My facilities shows without a new navigation', async () => {
    setCentralState({ status: 'signedIn', user: USER });
    await render('facilities', ['facilities']);
    expect(content()).not.toBeOnTheScreen();
    await act(async () => { await settleKeptOwner(USER.id); });
    expect(content()).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('§15.10 nobody signed in to the association: there is nothing to hold, central sign-in shows as it is', async () => {
    setCentralState({ status: 'signedOut' });
    expect(isKeptOwnerSettled()).toBe(false);
    await render('central-login', ['central-login']);
    expect(content()).toBeOnTheScreen();
  });
});

describe('§5 while the owner check is running (purging)', () => {
  it('§5 a settle that is still running hides the screen that was showing, and it comes back when the settle is done', async () => {
    setCentralState({ status: 'signedIn', user: USER });
    await act(async () => { await settleKeptOwner(USER.id); });
    await render('facilities', ['facilities']);
    expect(content()).toBeOnTheScreen();

    // The next settle (a code accepted) waits on the phone's storage: purging is true for as long.
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    // AsyncStorage's mock is a jest.fn: its own implementation is taken, replaced, and put back.
    const realGet = jest.mocked(AsyncStorage.getItem).getMockImplementation()!;
    jest.mocked(AsyncStorage.getItem).mockImplementation(async (key, ...rest) => {
      if (key === 'kept_facilities_v1') await held; // gitleaks:allow
      return realGet(key, ...rest);
    });
    let settling!: Promise<void>;
    try {
      await act(async () => { settling = settleKeptOwner('central-user-2'); });
      expect(isKeptPurging()).toBe(true);
      expect(content()).not.toBeOnTheScreen();
      await act(async () => { release(); await settling; });
    } finally {
      release();
      jest.mocked(AsyncStorage.getItem).mockImplementation(realGet);
    }
    expect(isKeptPurging()).toBe(false);
    expect(content()).toBeOnTheScreen();
  });
});
