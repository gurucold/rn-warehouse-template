/**
 * WH-543, slices 2 to 4 seen from "Remove from this phone" (contract product/tech/wh-543-keep-facility-records.md section 0 decision 3 and
 * section 4): the action is today's `leaveFacility` (token revoked, everything of the OPEN facility erased, no new erase code), and it
 * touches no other facility's kept records. Section 15 answer 6 (slice 6): `leaveFacilityGated` itself removes the open facility's
 * index entry with `eraseKeptFacility(fid, { revoke: false })`; a part-way failure answers `failed`.
 *
 * Real: leaveFacility, the app's store, the session teardown, the copy, the token store. Faked at the edge: the network, secure storage,
 * SQLite, files.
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

import { leaveFacility } from '../operatorSwitch';
import { store } from '@/store';
import { getActiveOperatorServer } from '@/config/operatorServer';
import { resetFakePhone, fakeDatabaseNames } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { leavePhone, secure, server, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import * as SecureStore from 'expo-secure-store';
import {
  CENTRAL_USER, FID_NORTH, FID_SOUTH, NORTH, SOUTH, copyKeyName, dbName, entryOf, parkedKeysOf, parkedName, readIndex, readSettingsMap,
  routeSouth, scopeOf, seedParkedSouth, southLeft, writeIndex,
} from '@/tests/helpers/keptPhone';

let copyDb: typeof import('@/features/phone-copy/copyDb');

beforeEach(async () => {
  resetFakePhone();
  files.reset();
  await signedInPhone();
  routeSouth();
  copyDb = require('@/features/phone-copy/copyDb') as typeof import('@/features/phone-copy/copyDb');
  const db = await copyDb.openCopy(scopeOf(NORTH));
  await db.run("INSERT OR REPLACE INTO meta(k, v) VALUES ('marker', 'north-record')");
  files.held.set(`file:///phone/documents/phone-copy-photos/${FID_NORTH}/photo-1`, 1200);
  await seedParkedSouth();
  // seedParked closes the copy it opens for South; North's copy is open again for the app that is running.
  await copyDb.openCopy(scopeOf(NORTH));
  server.sent = [];
});
afterEach(async () => {
  await copyDb.eraseCopy();
  leavePhone();
});

describe('§0 decision 3 "Remove from this phone" is leaveFacility', () => {
  it('§4 the open facility\'s copy file, key, photos and settings record are erased, and no facility is selected', async () => {
    expect(await leaveFacility(store.dispatch)).toBe('left');
    expect(fakeDatabaseNames()).not.toContain(dbName(FID_NORTH));
    expect(secure.has(copyKeyName(FID_NORTH))).toBe(false);
    expect(files.photos().filter(path => path.includes(FID_NORTH))).toEqual([]);
    expect((await readSettingsMap())[FID_NORTH]).toBeUndefined();
    expect(getActiveOperatorServer()).toBeNull();
  });

  it('§4 its session is revoked (today\'s leave), and the live sign-in is gone', async () => {
    await leaveFacility(store.dispatch);
    expect(server.sent.map(sent => sent.path)).toContain('/rest/v1/rpc/logout_session');
    expect(secure.has('secure_refresh_token')).toBe(false);
  });

  it('§3 a kept facility is untouched: its file, key, photos, parked sign-in and settings record are all still there', async () => {
    await leaveFacility(store.dispatch);
    const left = await southLeft();
    expect(left).toMatchObject({ copyKey: true, database: true, settings: true, indexEntry: true });
    expect(left.photos).toHaveLength(1);
    expect(parkedKeysOf(FID_SOUTH)).toHaveLength(7);
    expect(SOUTH.origin).not.toBe(NORTH.origin);
  });

  it('§3 the kept facility\'s copy still opens afterwards with its own key', async () => {
    await leaveFacility(store.dispatch);
    const db = await copyDb.openCopy(scopeOf(SOUTH));
    expect(await db.all('SELECT v FROM meta WHERE k = ?', ['marker'])).toEqual([{ v: 'south-record' }]);
  });
});

describe('§4, §15.6 leaveFacility itself removes the open facility\'s index entry', () => {
  /** North is in the index as the open facility, as it is from its open. */
  const northOpen = async () => {
    const index = (await readIndex())!;
    await writeIndex([...index.entries, { fid: FID_NORTH, server: NORTH, state: 'open', lastOpenedAt: Date.now(), checkedAt: null }], index.owner);
  };

  it('§15.6 the entry of the facility that was left is gone, and the kept facility\'s entry stays', async () => {
    await northOpen();
    expect(await leaveFacility(store.dispatch)).toBe('left');
    expect(await entryOf(FID_NORTH)).toBeUndefined();
    expect(await entryOf(FID_SOUTH)).toMatchObject({ state: 'parked' });
    expect((await readIndex())?.owner).toBe(CENTRAL_USER);
  });

  it('§15.6 `.<fid>` keys a failed switch left for that facility are deleted with it (answer 5)', async () => {
    await northOpen();
    secure.set(parkedName('secure_auth_token', FID_NORTH), 'left-over');
    secure.set(parkedName('cached_user_profile', FID_NORTH), 'left-over');
    await leaveFacility(store.dispatch);
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
    expect(parkedKeysOf(FID_SOUTH)).toHaveLength(7);
  });

  it('§15.6 revoke is false: the leave\'s own sign-out is the one revocation sent', async () => {
    await northOpen();
    secure.set(parkedName('secure_refresh_token', FID_NORTH), 'd'.repeat(64));
    await leaveFacility(store.dispatch);
    await new Promise(resolve => setImmediate(resolve));
    expect(server.sent.filter(sent => sent.path === '/rest/v1/rpc/logout_session')).toHaveLength(1);
  });

  it('§15.6 a removal that fails part-way answers failed (today\'s "Closed ..." notice), the entry stays erasing, the facility is still left', async () => {
    await northOpen();
    secure.set(parkedName('secure_auth_token', FID_NORTH), 'left-over');
    const real = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      if (key === parkedName('secure_auth_token', FID_NORTH)) throw new Error('keystore locked');
      return real(key);
    });
    try {
      expect(await leaveFacility(store.dispatch)).toBe('failed');
    } finally {
      jest.mocked(SecureStore.deleteItemAsync).mockImplementation(real);
    }
    expect((await entryOf(FID_NORTH))?.state).toBe('erasing');
    expect(getActiveOperatorServer()).toBeNull();
    expect(secure.has('secure_refresh_token')).toBe(false);
    expect(await entryOf(FID_SOUTH)).toMatchObject({ state: 'parked' });
  });

  it('§15.6 a facility with no entry (never kept, index missing) is left as today: left', async () => {
    const AsyncStorage = require('@react-native-async-storage/async-storage').default as typeof import('@react-native-async-storage/async-storage').default;
    await AsyncStorage.removeItem('kept_facilities_v1');
    expect(await leaveFacility(store.dispatch)).toBe('left');
    expect(getActiveOperatorServer()).toBeNull();
  });

  it('§15.6 the row\'s call has one argument: leaveFacility(dispatch, { localOnly: true }) removes the entry too, with no revocation', async () => {
    await northOpen();
    expect(await leaveFacility(store.dispatch, { localOnly: true })).toBe('left');
    expect(await entryOf(FID_NORTH)).toBeUndefined();
    expect(server.sent.map(sent => sent.path)).not.toContain('/rest/v1/rpc/logout_session');
  });
});
