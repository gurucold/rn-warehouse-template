/**
 * WH-543, slice 6 (contract product/tech/wh-543-keep-facility-records.md section 6 "The 30-day rule"; card point 4): `sweepKept(now)`
 * erases (revoke: true) an entry when `now - lastOpenedAt > OFFLINE_IDLE_LIMIT_MS` (30 days, src/config/offlineLimit.ts) or when
 * `now < lastOpenedAt - CLOCK_SET_BACK_TOLERANCE_MS` (a clock set back counts as expired).
 *
 * Real: sweepKept, eraseKeptFacility, the copy. Faked at the edge: the network, secure storage, SQLite, files. The clock is a fake
 * clock: `now` is passed, and one case uses the fake system time for the default.
 * Imports (section 10): `sweepKept` from `@/features/kept-facilities/keptFacilities`.
 */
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

import AsyncStorage from '@react-native-async-storage/async-storage';
import { sweepKept } from '@/features/kept-facilities/keptFacilities';
import { isKept, loadKept } from '@/features/kept-facilities/keptIndex';
import { CLOCK_SET_BACK_TOLERANCE_MS, OFFLINE_IDLE_LIMIT_MS } from '@/config/offlineLimit';
import { resetFakePhone } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { leavePhone, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import {
  EAST, NOTHING_LEFT, SOUTH, SOUTH_REFRESH, T0, facilityLeft, routeSouth, seedParked, seedParkedSouth, southCalls, southLeft,
} from '@/tests/helpers/keptPhone';

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  jest.setSystemTime(T0);
  resetFakePhone();
  files.reset();
  await signedInPhone();
  routeSouth();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  leavePhone();
});

describe('§6 the 30-day rule, both sides of the boundary', () => {
  it('§6 an entry opened 29 days ago stays', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - 29 * 86_400_000 });
    await sweepKept(T0);
    expect((await southLeft()).database).toBe(true);
  });

  it('§6 an entry opened exactly 30 days ago stays (the rule is "more than" 30 days)', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - OFFLINE_IDLE_LIMIT_MS });
    await sweepKept(T0);
    expect((await southLeft()).database).toBe(true);
  });

  it('§6 an entry opened 30 days and 1 ms ago is erased', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - OFFLINE_IDLE_LIMIT_MS - 1 });
    await sweepKept(T0);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§6 an entry opened 31 days ago is erased with everything: parked sign-in, copy, key, photos, settings', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - 31 * 86_400_000 });
    await sweepKept(T0);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§6 the days count from the last switch away or open: a facility opened again 2 days ago is kept though first kept 40 days ago', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - 2 * 86_400_000 });
    await sweepKept(T0);
    expect((await southLeft()).database).toBe(true);
  });

  it('§6 the sweep takes each entry on its own date: the old one goes, the recent one stays', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - 40 * 86_400_000 });
    await seedParked(EAST, { lastOpenedAt: T0 - 3 * 86_400_000 });
    await sweepKept(T0);
    expect(await facilityLeft(SOUTH)).toEqual(NOTHING_LEFT);
    expect((await facilityLeft(EAST)).database).toBe(true);
  });

  it('§6 an expired entry is revoked at its facility (revoke: true)', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - 31 * 86_400_000, refresh: SOUTH_REFRESH });
    await sweepKept(T0);
    await new Promise(resolve => setImmediate(resolve));
    expect(southCalls.filter(call => call.url.endsWith('/logout_session')).map(call => call.body)).toEqual([{ p_refresh_token: SOUTH_REFRESH }]);
  });

  it('§6 with no argument the phone\'s clock is used', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - 31 * 86_400_000 });
    await sweepKept();
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });
});

describe('§6 a clock set back counts as expired', () => {
  it('§6 a clock set back by less than the tolerance is a correction: the entry stays', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 });
    await sweepKept(T0 - CLOCK_SET_BACK_TOLERANCE_MS);
    expect((await southLeft()).database).toBe(true);
  });

  it('§6 a clock set back by more than the tolerance: the entry is erased', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 });
    await sweepKept(T0 - CLOCK_SET_BACK_TOLERANCE_MS - 1);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§6 a clock set back by a year erases it', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 });
    await sweepKept(T0 - 365 * 86_400_000);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });
});

describe('§6 what the sweep leaves', () => {
  it('§6 the footnote goes the next time the index is read: isKept is false for an expired facility', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - 31 * 86_400_000 });
    await loadKept();
    expect(isKept(SOUTH.origin)).toBe(true);
    await sweepKept(T0);
    await loadKept();
    expect(isKept(SOUTH.origin)).toBe(false);
  });

  it('§1 an unreadable index: nothing is erased for it', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - 31 * 86_400_000 });
    await AsyncStorage.setItem('kept_facilities_v1', '{ not json');
    await sweepKept(T0);
    expect((await southLeft()).database).toBe(true);
  });

  it('§6 never throws, with nothing kept', async () => {
    await expect(sweepKept(T0)).resolves.toBeUndefined();
  });
});

describe('§6 open questions', () => {
  it.todo('QUESTION for Development (§6): is the facility that is OPEN (entry state "open") ever swept? Section 6 says "an entry is erased when now - lastOpenedAt > limit"; an open facility\'s lastOpenedAt is its open time and may be older than 30 days while it is in use. The tests assume only parked entries are swept.');
  it.todo('QUESTION for Development (§6): when is sweepKept called besides app start and each focus of My facilities (section 6)? A test of "My facilities focused -> sweepKept" is a screen test (slice 9) and waits for the hook name.');
});
