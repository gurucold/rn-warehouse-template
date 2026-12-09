/**
 * WH-543, slice 6 (contract product/tech/wh-543-keep-facility-records.md section 6 "The 30-day rule"; card point 4): `sweepKept(now)`
 * erases (revoke: true) a PARKED entry when `now - lastOpenedAt > KEPT_RECORDS_LIMIT_MS` (30 days; the sweep's own constant in
 * keptFacilities.ts since WH-576, which renames OFFLINE_IDLE_LIMIT_MS and sets it to 7 days) or when
 * `now < lastOpenedAt - CLOCK_SET_BACK_TOLERANCE_MS` (a clock set back counts as expired). Section 15 answer 11: an entry in state
 * 'open' is never swept, and one in state 'erasing' is erased again whatever its date.
 *
 * Real: sweepKept, eraseKeptFacility, the copy. Faked at the edge: the network, secure storage, SQLite, files. The clock is a fake
 * clock: `now` is passed, and one case sets Date.now for the default.
 * Imports (sections 6 and 10): `sweepKept`, `KEPT_RECORDS_LIMIT_MS` from `@/features/kept-facilities/keptFacilities`.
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
import { KEPT_RECORDS_LIMIT_MS, sweepKept } from '@/features/kept-facilities/keptFacilities';
import { isKept, loadKept } from '@/features/kept-facilities/keptIndex';
import { CLOCK_SET_BACK_TOLERANCE_MS } from '@/config/offlineLimit';
import { resetFakePhone } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { leavePhone, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import {
  EAST, FID_SOUTH, NOTHING_LEFT, SOUTH, SOUTH_REFRESH, T0, entryOf, facilityLeft, parkedKeysOf, readIndex, routeSouth, seedParked,
  seedParkedSouth, southCalls, southLeft, writeIndex,
} from '@/tests/helpers/keptPhone';

beforeEach(async () => {
  resetFakePhone();
  files.reset();
  await signedInPhone();
  routeSouth();
});
afterEach(() => {
  jest.restoreAllMocks();
  leavePhone();
});

describe('§6 the 30-day rule, both sides of the boundary', () => {
  it('§6 KEPT_RECORDS_LIMIT_MS is 30 days', () => {
    expect(KEPT_RECORDS_LIMIT_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it('§6 an entry opened 29 days ago stays', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - 29 * 86_400_000 });
    await sweepKept(T0);
    expect((await southLeft()).database).toBe(true);
  });

  it('§6 an entry opened exactly 30 days ago stays (the rule is "more than" 30 days)', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - KEPT_RECORDS_LIMIT_MS });
    await sweepKept(T0);
    expect((await southLeft()).database).toBe(true);
  });

  it('§6 an entry opened 30 days and 1 ms ago is erased', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - KEPT_RECORDS_LIMIT_MS - 1 });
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
    jest.spyOn(Date, 'now').mockReturnValue(T0);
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

describe('§15.11 which entries the sweep takes', () => {
  const withState = async (state: 'open' | 'erasing') => {
    const index = (await readIndex())!;
    await writeIndex(index.entries.map(entry => ({ ...entry, state })), index.owner);
  };

  it('§15.11 an entry in state open is never swept, however old its date: the facility is in use', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - 400 * 86_400_000 });
    await withState('open');
    const before = JSON.stringify(await readIndex());
    await sweepKept(T0);
    expect(JSON.stringify(await readIndex())).toBe(before);
    expect(await southLeft()).toMatchObject({ copyKey: true, database: true, settings: true, indexEntry: true });
    expect(parkedKeysOf(FID_SOUTH)).toHaveLength(7);
  });

  it('§15.11 an open entry is not swept for a clock set back either', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 });
    await withState('open');
    await sweepKept(T0 - 365 * 86_400_000);
    expect((await entryOf(FID_SOUTH))?.state).toBe('open');
    expect((await southLeft()).database).toBe(true);
  });

  it('§15.11 an open entry is not revoked', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - 400 * 86_400_000 });
    await withState('open');
    await sweepKept(T0);
    await new Promise(resolve => setImmediate(resolve));
    expect(southCalls.filter(call => call.url.endsWith('/logout_session'))).toEqual([]);
  });

  it('§15.11 an entry in state erasing is erased again, though it was opened today (the retry of section 4)', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 });
    await withState('erasing');
    await sweepKept(T0);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§15.11 one sweep takes each entry by its state: the open one stays, the old parked one and the erasing one go', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 - 40 * 86_400_000 });
    await seedParked(EAST, { lastOpenedAt: T0 - 40 * 86_400_000 });
    const index = (await readIndex())!;
    await writeIndex(index.entries.map(entry => (entry.fid === FID_SOUTH ? entry : { ...entry, state: 'open' as const })), index.owner);
    await sweepKept(T0);
    expect(await facilityLeft(SOUTH)).toEqual(NOTHING_LEFT);
    expect(await facilityLeft(EAST)).toMatchObject({ copyKey: true, database: true, settings: true, indexEntry: true });
  });
});
// Section 15 answer 14: sweepKept is called in two places only, the root at start and `useKeptFacilitiesOnFocus` on "My facilities";
// the hook's test is in src/tests/components/FacilitiesKeptNote.test.tsx (slice 9).
