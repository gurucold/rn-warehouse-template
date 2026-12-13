/**
 * WH-576 slice 4 (card point 3 and acceptance check 5; contract section 1 "7 days"; cases A5a to A5c): a phone that was
 * signed in opens with no connection for up to 7 days since the server last confirmed that person (it was 30, WH-349). Past
 * that it does not open, the start says "past the limit", and nothing kept on the phone is erased.
 *
 * Real: `verifySelectedOperator` (the launch), `initializeAuth` / `logout` with the app's store and session teardown, the
 * token store, the cached profile (`getCachedUserProfile`), the supabase client with its gated fetch. Faked: the network
 * (`fetch`, src/tests/helpers/offlineRoleServer.ts), the phone's clock and native modules (secure store among them).
 * The harness is OfflineStartProfileLimit.test.ts's (WH-349).
 */
// React bindings of the store: nothing here renders, and the package ships as ESM.
jest.mock('react-redux', () => ({ useDispatch: jest.fn(), useSelector: jest.fn(), useStore: jest.fn() }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '0.1.0' } } }));
jest.mock('@/config/sentryConfig', () => ({
  setSentryUser: jest.fn(), clearSentryUser: jest.fn(), captureException: jest.fn(), captureMessage: jest.fn(), addBreadcrumb: jest.fn(),
}));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    configure: jest.fn(),
    addEventListener: jest.fn(() => () => {}),
    fetch: jest.fn(async () => ({ type: 'wifi', isConnected: true, isInternetReachable: true, details: null })),
    refresh: jest.fn(async () => ({})),
  },
}));

// The unsent file of case A5b's "items unchanged": the real unsent store over the fake database and files.
jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.sqlite(), { virtual: true });
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());

import '@/tests/helpers/fakeTimersFirst';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { initUnsent } from '@/features/unsent/unsentStore';
import { enqueue } from '@/features/unsent/unsentQueue';
import { registerSendKind } from '@/features/unsent/sendKinds';
import { rawRows, rawRun, unsentFileNames } from '@/tests/unsent/unsentPhone';
import { clearOfflineStarted, isPastOfflineLimit } from '@/config/offlineStart';
import { operatorResumeGate } from '@/config/operatorResume';
import { getSessionGeneration } from '@/config/sessionLifecycle';
import { registerSessionScoped } from '@/config/sessionScopedRegistry';
import { getCachedUserProfile, invalidateStoredTokenCache, storeTokens } from '@/config/supabaseConfig';
import { store } from '@/store';
import { initializeAuth, logout, setUserProfile } from '@/store/slices/authSlice';
import { ASHA, checkFacilityAgain, jwt, leavePhone, secure, server, signedInPhone } from '@/tests/helpers/offlineRoleServer';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SEVEN_DAYS = 7 * DAY;
/** When the server confirmed Asha: the moment of every `beforeEach`. */
const CONFIRMED = new Date('2026-12-01T06:00:00.000Z').getTime();
const PROFILE_KEY = 'cached_user_profile';

const flush = async () => {
  for (let i = 0; i < 20; i++) await jest.advanceTimersByTimeAsync(0);
};
const shownProfile = () => store.getState().auth.userProfile;
/** The phone's clock reads this (the clock moved ahead with no connection, acceptance check 5). */
const clockAt = (time: number) => jest.setSystemTime(time);

type TokenState = 'live' | 'expired';
/** The stored access token as it stands at the phone's present time. The server is not asked. */
const tokenIs = (state: TokenState) =>
  storeTokens(
    jwt('user-asha', 'session-user-asha', state === 'live' ? 3600 : -60),
    'a'.repeat(64),
    Date.now() + (state === 'live' ? HOUR : -MINUTE),
    getSessionGeneration(),
    { refresh: true }
  );

/** The app was closed: what only lives in memory is gone, the phone's storage stays. */
const killApp = () => {
  store.dispatch(setUserProfile(null));
  clearOfflineStarted();
  invalidateStoredTokenCache();
};

type Launch = { opened: 'as Asha' | 'signed out' } | { opened: false; pastLimit: boolean };
/**
 * Force-stop and launch with the network off, as app/_layout.tsx does it: the facility check, then, only when that opens
 * the app, the session restore. Answers who the app opened as, or that it did not open and whether the start said the
 * offline limit has passed (what puts up the "Connect to continue" screen).
 */
async function launchOffline(): Promise<Launch> {
  killApp();
  server.up = false;
  let kind: string;
  try {
    kind = (await checkFacilityAgain()).kind;
  } catch (error) {
    // Only the lost connection itself may be why: anything else is a broken test.
    expect((error as Error).message).toContain('fetch failed');
    return { opened: false, pastLimit: isPastOfflineLimit(error) };
  }
  expect(kind).toBe('offline');
  operatorResumeGate.suspend();
  await store.dispatch(initializeAuth());
  await flush();
  return { opened: shownProfile()?.id === ASHA.id ? 'as Asha' : 'signed out' };
}

let teardowns = 0;

beforeEach(async () => {
  jest.useFakeTimers({ now: CONFIRMED });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'info').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await signedInPhone();
  // Counts the session teardowns: what erases the phone copy and the unsent work.
  teardowns = 0;
  registerSessionScoped('wh576-probe', () => {
    teardowns += 1;
  });
});
afterEach(async () => {
  await store.dispatch(logout({ localOnly: true }));
  await flush();
  leavePhone();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe.each<TokenState>(['live', 'expired'])('a launch with no connection, with a %s access token', token => {
  it.each([
    ['A5a: 6 days', 6 * DAY],
    ['A5c: 7 days less 1 ms', SEVEN_DAYS - 1],
  ])('%s after the confirmation it opens signed in, from the kept profile', async (_label, away) => {
    clockAt(CONFIRMED + away);
    await tokenIs(token);

    await expect(launchOffline()).resolves.toEqual({ opened: 'as Asha' });
    expect(shownProfile()).toMatchObject({ id: ASHA.id, role: 'staff' });
  });

  it.each([
    ['A5b: exactly 7 days', SEVEN_DAYS],
    ['A5b: 8 days', 8 * DAY],
    ['A5b: 29 days (inside the old 30)', 29 * DAY],
  ])('%s after the confirmation it does not open, and the start says the limit has passed', async (_label, away) => {
    clockAt(CONFIRMED + away);
    await tokenIs(token);

    await expect(launchOffline()).resolves.toEqual({ opened: false, pastLimit: true });
    expect(shownProfile()).toBeNull();
  });

  it('A5b: past 7 days nothing kept on the phone is erased: no session teardown, the profile and the sign-in stay', async () => {
    clockAt(CONFIRMED + 8 * DAY);
    await tokenIs(token);
    const keptBefore = new Map(secure);

    await expect(launchOffline()).resolves.toEqual({ opened: false, pastLimit: true });
    expect(teardowns).toBe(0);
    expect(secure.has(PROFILE_KEY)).toBe(true);
    // Only the time this read saw is written; nothing is removed.
    expect([...secure.keys()].sort()).toEqual([...keptBefore.keys()].sort());
  });

  it('A5b: past 7 days an item recorded on the phone and not sent is still in the unsent file, unchanged (`rawRows(\'items\')`)', async () => {
    // Asha records one change on the phone the day she was confirmed; it is not sent (the send answers "try later").
    registerSendKind('wh576Record', { lane: 'record', send: async () => ({ kind: 'transient' }) });
    // The phone's files outlive a case here: the item of the other token's case is taken out first.
    if (unsentFileNames().length > 0) await rawRun('DELETE FROM items');
    await initUnsent();
    const saved = await enqueue({ kind: 'wh576Record', body: { rack: 'A-2' }, what: 'GRN 12: Rack changed' });
    await flush();
    const before = await rawRows('items', 'ORDER BY seq');
    expect(before).toEqual([expect.objectContaining({ id: saved.id, state: 'saved', what: 'GRN 12: Rack changed', body: JSON.stringify({ rack: 'A-2' }) })]);
    const stored = async () => AsyncStorage.multiGet([...(await AsyncStorage.getAllKeys())].sort());
    const storedBefore = await stored();
    const generation = getSessionGeneration();

    clockAt(CONFIRMED + 8 * DAY);
    await tokenIs(token);
    await expect(launchOffline()).resolves.toEqual({ opened: false, pastLimit: true });
    await flush();

    // The contract's check: the rows of the unsent file are the same rows, column for column.
    expect(await rawRows('items', 'ORDER BY seq')).toEqual(before);
    expect(unsentFileNames()).toHaveLength(1);
    // And what would have erased them did not run: no teardown, the same session, the same stored entries.
    expect(teardowns).toBe(0);
    expect(getSessionGeneration()).toBe(generation);
    await expect(stored()).resolves.toEqual(storedBefore);
  });
});

describe('the read of the kept profile itself (`getCachedUserProfile({ allowExpired: true })`)', () => {
  it('A5a: 6 days after the confirmation it gives the profile, and the limit is not reported', async () => {
    clockAt(CONFIRMED + 6 * DAY);
    const onLimitPassed = jest.fn();
    await expect(getCachedUserProfile({ allowExpired: true, onLimitPassed })).resolves.toMatchObject({ id: ASHA.id, role: 'staff' });
    expect(onLimitPassed).not.toHaveBeenCalled();
  });

  it('A5c: 7 days less 1 ms it gives the profile', async () => {
    clockAt(CONFIRMED + SEVEN_DAYS - 1);
    await expect(getCachedUserProfile({ allowExpired: true })).resolves.toMatchObject({ id: ASHA.id });
  });

  it.each([
    ['exactly 7 days', SEVEN_DAYS],
    ['8 days', 8 * DAY],
  ])('A5b: %s after it there is no profile, and `onLimitPassed` is told the role', async (_label, away) => {
    clockAt(CONFIRMED + away);
    const onLimitPassed = jest.fn();
    await expect(getCachedUserProfile({ allowExpired: true, onLimitPassed })).resolves.toBeNull();
    expect(onLimitPassed).toHaveBeenCalledTimes(1);
    expect(onLimitPassed).toHaveBeenCalledWith('staff');
  });
});

describe('opening offline day after day', () => {
  it('A5: does not move the limit: only the server confirms, so day 7 does not open', async () => {
    for (const day of [2, 4, 6]) {
      clockAt(CONFIRMED + day * DAY);
      await tokenIs('expired');
      await expect(launchOffline()).resolves.toEqual({ opened: 'as Asha' });
    }
    clockAt(CONFIRMED + SEVEN_DAYS);
    await expect(launchOffline()).resolves.toEqual({ opened: false, pastLimit: true });
  });
});
