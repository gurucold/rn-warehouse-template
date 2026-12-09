/**
 * WH-543, slices 2 to 4 seen from "Remove from this phone" (contract product/tech/wh-543-keep-facility-records.md section 0 decision 3 and
 * section 4): the action is today's `leaveFacility` (token revoked, everything of the OPEN facility erased, no new erase code), and it
 * touches no other facility's kept records.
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
import {
  FID_NORTH, FID_SOUTH, NORTH, SOUTH, copyKeyName, dbName, parkedKeysOf, readSettingsMap, routeSouth, scopeOf, seedParkedSouth, southLeft,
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
