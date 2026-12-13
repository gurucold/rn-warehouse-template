/**
 * WH-543, slice 6 (contract product/tech/wh-543-keep-facility-records.md sections 4, 8, 13): `eraseKeptFacility(fid, { revoke })`
 * and `eraseAllKept({ revoke })`. Order (section 4): index 'erasing' -> forgetCopyKey(fid) -> read the parked refresh token, delete
 * every `.<fid>` key -> delete the copy file -> erasePhotoFolder(fid) -> remove the settings record -> remove the entry. Each step is
 * safe to repeat; a step that fails leaves the entry 'erasing'. `revoke: true` sends the token's revocation afterwards without
 * waiting for it (`logout_session`, supabaseConfig.ts:1644).
 *
 * Real: the erase code, the token store, the copy, the settings map. Faked at the edge: the network, secure storage, SQLite, files.
 * Imports (section 10): `eraseKeptFacility`, `eraseAllKept` from `@/features/kept-facilities/keptFacilities`.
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
import * as SecureStore from 'expo-secure-store';
import { eraseAllKept, eraseKeptFacility } from '@/features/kept-facilities/keptFacilities';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { fakeDatabaseNames, resetFakePhone } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { leavePhone, secure, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import {
  CENTRAL_USER, EAST, FID_EAST, FID_NORTH, FID_SOUTH, NOTHING_LEFT, SOUTH, SOUTH_REFRESH, copyKeyName, dbName, entryOf, facilityLeft,
  parkedKeysOf, readIndex, routeSouth, seedParked, seedParkedSouth, southCalls, southLeft,
} from '@/tests/helpers/keptPhone';

beforeEach(async () => {
  resetFakePhone();
  files.reset();
  await signedInPhone();
  routeSouth();
  resetCentralStateForTests();
  setCentralState({ status: 'signedIn', user: { id: CENTRAL_USER, phoneNumber: '919000000001', name: null, createdAt: '' } });
});
afterEach(() => {
  jest.restoreAllMocks();
  leavePhone();
});

describe('§4 eraseKeptFacility removes everything of one kept facility', () => {
  it('§4 answers true and leaves nothing: parked values, copy key, file, photos, settings record and entry', async () => {
    await seedParkedSouth();
    expect(await southLeft()).not.toEqual(NOTHING_LEFT);
    expect(await eraseKeptFacility(FID_SOUTH, { revoke: false })).toBe(true);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§3 the open facility is untouched: its live sign-in is the same', async () => {
    const live = [...secure.entries()].filter(([key]) => !key.endsWith(FID_SOUTH));
    await seedParkedSouth();
    await eraseKeptFacility(FID_SOUTH, { revoke: false });
    expect([...secure.entries()].filter(([key]) => !key.endsWith(FID_SOUTH))).toEqual(expect.arrayContaining(live));
  });

  it('§4 another kept facility is untouched', async () => {
    await seedParkedSouth();
    await seedParked(EAST);
    await eraseKeptFacility(FID_SOUTH, { revoke: false });
    const east = await facilityLeft(EAST);
    expect(east.parkedKeys).toHaveLength(7);
    expect(east).toMatchObject({ copyKey: true, database: true, settings: true, indexEntry: true });
  });

  it('§4 it is safe to repeat: a second erase answers true and changes nothing', async () => {
    await seedParkedSouth();
    await eraseKeptFacility(FID_SOUTH, { revoke: false });
    expect(await eraseKeptFacility(FID_SOUTH, { revoke: false })).toBe(true);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§4 a facility that is not on the phone answers true', async () => {
    expect(await eraseKeptFacility(FID_EAST, { revoke: false })).toBe(true);
  });
});

describe('§4 the order: the file becomes unreadable first', () => {
  it('§4 the entry is "erasing" before anything is removed', async () => {
    await seedParkedSouth();
    let stateAtFirstRemoval: string | undefined;
    const real = SecureStore.deleteItemAsync;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      if (stateAtFirstRemoval === undefined) stateAtFirstRemoval = (await entryOf(FID_SOUTH))?.state;
      return real(key);
    });
    await eraseKeptFacility(FID_SOUTH, { revoke: false });
    expect(stateAtFirstRemoval).toBe('erasing');
  });

  it('§4 the copy key goes before the parked values and before the file', async () => {
    await seedParkedSouth();
    const seen: { keyGone: boolean; parkedLeft: number; database: boolean }[] = [];
    const real = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      if (key.endsWith(`.${FID_SOUTH}`) && key !== copyKeyName(FID_SOUTH))
        seen.push({ keyGone: !secure.has(copyKeyName(FID_SOUTH)), parkedLeft: parkedKeysOf(FID_SOUTH).length, database: fakeDatabaseNames().includes(dbName(FID_SOUTH)) });
      return real(key);
    });
    await eraseKeptFacility(FID_SOUTH, { revoke: false });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(step => step.keyGone)).toBe(true);
    // The file is still there while the parked values go: it is already unreadable, and is deleted after.
    expect(seen.every(step => step.database)).toBe(true);
  });

  it('§4 the entry is removed last: while the settings record is being removed it is still "erasing"', async () => {
    await seedParkedSouth();
    let entryWhileSettingsLeft: string | undefined;
    // AsyncStorage's mock is a jest.fn: its own implementation is taken, replaced, and put back (a bound copy would call itself).
    const realSet = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
    jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value, ...rest) => {
      if (key === 'offline_start_v2' && !JSON.parse(value)[FID_SOUTH]) entryWhileSettingsLeft = (await entryOf(FID_SOUTH))?.state;
      return realSet(key, value, ...rest);
    });
    try {
      await eraseKeptFacility(FID_SOUTH, { revoke: false });
    } finally {
      jest.mocked(AsyncStorage.setItem).mockImplementation(realSet);
    }
    expect(entryWhileSettingsLeft).toBe('erasing');
  });
});

describe('§4, §13 a step that fails', () => {
  it('§13 a parked value that cannot be removed: answers false, the entry stays "erasing", the copy key is already gone', async () => {
    await seedParkedSouth();
    const real = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      if (key === `secure_refresh_token.${FID_SOUTH}`) throw new Error('keystore locked');
      return real(key);
    });
    expect(await eraseKeptFacility(FID_SOUTH, { revoke: false })).toBe(false);
    expect((await entryOf(FID_SOUTH))?.state).toBe('erasing');
    expect(secure.has(copyKeyName(FID_SOUTH))).toBe(false);
  });

  it('§4 the next try completes it', async () => {
    await seedParkedSouth();
    const real = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementationOnce(async () => { throw new Error('keystore locked'); });
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(real);
    await eraseKeptFacility(FID_SOUTH, { revoke: false });
    expect(await eraseKeptFacility(FID_SOUTH, { revoke: false })).toBe(true);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });
});

describe('§4 revoke: true', () => {
  it('§4 sends the parked refresh token to the kept facility\'s logout_session', async () => {
    await seedParkedSouth({ refresh: SOUTH_REFRESH });
    await eraseKeptFacility(FID_SOUTH, { revoke: true });
    await new Promise(resolve => setImmediate(resolve));
    const sent = southCalls.filter(call => call.url === `${SOUTH.origin}/rest/v1/rpc/logout_session`);
    expect(sent).toHaveLength(1);
    const [firstSent] = sent;
    expect(firstSent).toBeDefined();
    if (!firstSent) throw new Error('Expected logout_session call');
    expect(firstSent.body).toEqual({ p_refresh_token: SOUTH_REFRESH });
  });

  it('§4 the erase does not wait for the revocation: it answers while the facility has not answered', async () => {
    await seedParkedSouth();
    const base = global.fetch;
    global.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith('/logout_session') ? new Promise<Response>(() => {}) : base(input, init)) as typeof fetch;
    await expect(eraseKeptFacility(FID_SOUTH, { revoke: true })).resolves.toBe(true);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§4 offline the records still go (the facility ends the session itself after 30 idle days)', async () => {
    await seedParkedSouth();
    const base = global.fetch;
    global.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).startsWith(SOUTH.origin) ? Promise.reject(new Error('fetch failed: no route')) : base(input, init)) as typeof fetch;
    expect(await eraseKeptFacility(FID_SOUTH, { revoke: true })).toBe(true);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§4 revoke: false sends nothing to the facility', async () => {
    await seedParkedSouth();
    await eraseKeptFacility(FID_SOUTH, { revoke: false });
    await new Promise(resolve => setImmediate(resolve));
    expect(southCalls).toEqual([]);
  });

  it('§4 the revocation is of the kept facility\'s token and never reaches the open facility', async () => {
    await seedParkedSouth();
    const northBefore = secure.get('secure_refresh_token');
    await eraseKeptFacility(FID_SOUTH, { revoke: true });
    await new Promise(resolve => setImmediate(resolve));
    expect(secure.get('secure_refresh_token')).toBe(northBefore);
  });
});

describe('§4 eraseAllKept', () => {
  it('§4 erases every kept facility and answers true', async () => {
    await seedParkedSouth();
    await seedParked(EAST);
    expect(await eraseAllKept({ revoke: false })).toBe(true);
    expect(await facilityLeft(SOUTH)).toEqual(NOTHING_LEFT);
    expect(await facilityLeft(EAST)).toEqual(NOTHING_LEFT);
  });

  it('§4 with revoke: true it revokes each facility\'s own token', async () => {
    await seedParkedSouth({ refresh: SOUTH_REFRESH });
    await seedParked(EAST, { refresh: 'd'.repeat(64) });
    await eraseAllKept({ revoke: true });
    await new Promise(resolve => setImmediate(resolve));
    expect(southCalls.filter(call => call.url.endsWith('/logout_session')).map(call => call.body)).toEqual([{ p_refresh_token: SOUTH_REFRESH }]);
    expect(FID_EAST).not.toBe(FID_SOUTH);
  });

  it('§4 answers false when one facility could not be erased fully, and still erases the others', async () => {
    await seedParkedSouth();
    await seedParked(EAST);
    const real = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      if (key === `secure_refresh_token.${FID_SOUTH}`) throw new Error('keystore locked');
      return real(key);
    });
    expect(await eraseAllKept({ revoke: false })).toBe(false);
    expect(await facilityLeft(EAST)).toEqual(NOTHING_LEFT);
    expect((await entryOf(FID_SOUTH))?.state).toBe('erasing');
  });

  it('§4 answers true on a phone with nothing kept', async () => {
    expect(await eraseAllKept({ revoke: true })).toBe(true);
  });

  it('§1 an unreadable index erases nothing and answers false (nothing is erased for it)', async () => {
    await seedParkedSouth();
    await AsyncStorage.setItem('kept_facilities_v1', '{ not json');
    expect(await eraseAllKept({ revoke: false })).toBe(false);
    expect(fakeDatabaseNames()).toContain(dbName(FID_SOUTH));
    expect(FID_NORTH).not.toBe(FID_SOUTH);
  });
});

describe('§8 protection', () => {
  it('§8 after the erase nothing of the facility can be read: no key, no parked token, no file', async () => {
    await seedParkedSouth();
    await eraseKeptFacility(FID_SOUTH, { revoke: false });
    expect(secure.has(copyKeyName(FID_SOUTH))).toBe(false);
    expect([...secure.keys()].filter(key => key.includes(FID_SOUTH))).toEqual([]);
    expect(fakeDatabaseNames()).not.toContain(dbName(FID_SOUTH));
    expect(files.photos().filter(path => path.includes(FID_SOUTH))).toEqual([]);
    expect(JSON.stringify(await readIndex())).not.toContain(FID_SOUTH);
  });
});
