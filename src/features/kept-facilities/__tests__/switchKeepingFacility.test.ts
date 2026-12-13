/**
 * WH-543, slice 7 (contract product/tech/wh-543-keep-facility-records.md sections 2, 8, 13, 14 "Risk: the parking"): `switchKeepingFacility(dispatch)`.
 * Steps: (1) index entry 'open'; (2) park the seven live secure values to `<key>.<fid>`, refresh token last, any failing write removes
 * what was written and answers 'failed'; (3) index 'parked', lastOpenedAt now, THE COMMIT POINT; (4) `logout({ localOnly: true,
 * keepFacility: true })`, no revocation; (5) clear the config cache and the selected server.
 *
 * Real: switchKeepingFacility, the app's store and its logout, the token store, the copy, the teardown. Faked at the edge: the
 * network (offlineRoleServer), secure storage, AsyncStorage's mock, SQLite, files.
 * Imports (section 10): `switchKeepingFacility`, `openKeptFacility` from `@/features/kept-facilities/keptFacilities`.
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
import { openKeptFacility, switchKeepingFacility } from '@/features/kept-facilities/keptFacilities';
import * as operatorSwitch from '@/store/operatorSwitch';
import { store } from '@/store';
import { initializeAuth } from '@/store/slices/authSlice';
import { queryClient } from '@/lib/queryClient';
import { beginOperatorSwitch, endOperatorSwitch } from '@/config/supabaseConfig';
import { getActiveOperatorServer } from '@/config/operatorServer';
import { getCentralState, resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { fakeDatabaseNames, resetFakePhone } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { checkFacilityAgain, leavePhone, secure, server, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import {
  CENTRAL_USER, FID_NORTH, LIVE_KEYS, NORTH, NORTH_REFRESH, SOUTH, copyKeyName, dbName, entryOf, parkedKeysOf, parkedName, readIndex,
  readSettingsMap, routeSouth, scopeOf, southCalls,
} from '@/tests/helpers/keptPhone';

let liveBefore: Record<string, string | undefined>;
let copyDb: typeof import('@/features/phone-copy/copyDb');

beforeEach(async () => {
  resetFakePhone();
  files.reset();
  await signedInPhone();
  await store.dispatch(initializeAuth());
  routeSouth();
  resetCentralStateForTests();
  setCentralState({ status: 'signedIn', user: { id: CENTRAL_USER, phoneNumber: '919000000001', name: null, createdAt: '' } });
  // The seven live values: an ordinary sign-in has no session end and no network key, so these two are added.
  secure.set('secure_session_ends_at', String(Date.now() + 86_400_000));
  secure.set('secure_lan_key', JSON.stringify({ id: 'key-1', key: 'c'.repeat(64), facility: `${NORTH.origin}|${NORTH.instanceId}` }));
  liveBefore = Object.fromEntries(LIVE_KEYS.map(key => [key, secure.get(key)]));
  copyDb = require('@/features/phone-copy/copyDb') as typeof import('@/features/phone-copy/copyDb');
  const db = await copyDb.openCopy(scopeOf(NORTH));
  await db.run("INSERT OR REPLACE INTO meta(k, v) VALUES ('marker', 'north-record')");
  southCalls.length = 0;
  server.sent = [];
});
afterEach(async () => {
  jest.restoreAllMocks();
  await copyDb.eraseCopy();
  leavePhone();
});

describe('§2 the switch', () => {
  it('§2 answers left', async () => {
    expect(await switchKeepingFacility(store.dispatch)).toBe('left');
  });

  it('§2 step 2: the seven live values are parked under <key>.<fid>, unchanged', async () => {
    await switchKeepingFacility(store.dispatch);
    for (const key of LIVE_KEYS) expect(secure.get(parkedName(key, FID_NORTH))).toBe(liveBefore[key]);
    expect(parkedKeysOf(FID_NORTH)).toHaveLength(7);
  });

  it('§2 step 2: the refresh token is written last', async () => {
    const written: string[] = [];
    const real = jest.mocked(SecureStore.setItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value, options) => {
      if (key.endsWith(`.${FID_NORTH}`) && key !== copyKeyName(FID_NORTH)) written.push(key);
      return real(key, value, options);
    });
    await switchKeepingFacility(store.dispatch);
    expect(written.at(-1)).toBe(parkedName('secure_refresh_token', FID_NORTH));
    expect(written).toHaveLength(7);
  });

  it('§2 step 4: the live keys are cleared and the person is signed out of the facility in memory', async () => {
    await switchKeepingFacility(store.dispatch);
    for (const key of LIVE_KEYS) expect(secure.has(key)).toBe(false);
    expect(store.getState().auth.userProfile).toBeNull();
  });

  it('§2 step 4: no revocation is sent: the session stays valid at the facility', async () => {
    await switchKeepingFacility(store.dispatch);
    expect(server.sent.map(sent => sent.path)).not.toContain('/rest/v1/rpc/logout_session');
    expect(secure.get(parkedName('secure_refresh_token', FID_NORTH))).toBe(NORTH_REFRESH);
  });

  it('§2 step 5: no facility is selected, so the route guard shows My facilities', async () => {
    await switchKeepingFacility(store.dispatch);
    expect(getActiveOperatorServer()).toBeNull();
  });

  it('§2 step 3: the index says parked, with the time and the owner', async () => {
    const before = Date.now();
    await switchKeepingFacility(store.dispatch);
    const entry = await entryOf(FID_NORTH);
    expect(entry).toMatchObject({ state: 'parked', server: { origin: NORTH.origin, instanceId: NORTH.instanceId }, checkedAt: null });
    expect(entry!.lastOpenedAt).toBeGreaterThanOrEqual(before);
    expect(entry!.lastOpenedAt).toBeLessThanOrEqual(Date.now());
    expect((await readIndex())?.owner).toBe(CENTRAL_USER);
  });

  it('§1 the entry keeps the whole selected-server record, for a return with no connection', async () => {
    await switchKeepingFacility(store.dispatch);
    expect((await entryOf(FID_NORTH))?.server).toMatchObject({ origin: NORTH.origin, instanceId: NORTH.instanceId, displayName: NORTH.displayName, companyName: NORTH.companyName });
  });

  it('§2 step 4: the copy is closed and kept: file, key, settings record, photos stay', async () => {
    files.held.set(`file:///phone/documents/phone-copy-photos/${FID_NORTH}/photo-1`, 1200);
    await switchKeepingFacility(store.dispatch);
    expect(copyDb.currentCopy()).toBeNull();
    expect(fakeDatabaseNames()).toEqual([dbName(FID_NORTH)]);
    expect(secure.has(copyKeyName(FID_NORTH))).toBe(true);
    expect((await readSettingsMap())[FID_NORTH]).toBeDefined();
    expect(files.photos()).toHaveLength(1);
  });

  it('§0 decision 2: the caches are cleared as on every switch', async () => {
    queryClient.setQueryData(['kept-test'], 'cached');
    await switchKeepingFacility(store.dispatch);
    expect(queryClient.getQueryData(['kept-test'])).toBeUndefined();
  });

  it('§2 the person stays signed in to the association', async () => {
    await switchKeepingFacility(store.dispatch);
    expect(getCentralState().status).toBe('signedIn');
    expect(getCentralState().user?.id).toBe(CENTRAL_USER);
  });
});

describe('§14 the parking is attacked: a failure injected at every write', () => {
  it.each([...LIVE_KEYS])('§13 a refused write of %s: answers failed, writes nothing else, the facility stays open', async key => {
    const real = jest.mocked(SecureStore.setItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (name, value, options) => {
      if (name === parkedName(key, FID_NORTH)) throw new Error('keystore refused');
      return real(name, value, options);
    });
    expect(await switchKeepingFacility(store.dispatch)).toBe('failed');
    // What was written is removed again.
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
    // Nothing else changed: the live sign-in, the selected server, the copy and the person's session.
    for (const live of LIVE_KEYS) expect(secure.get(live)).toBe(liveBefore[live]);
    expect(getActiveOperatorServer()?.origin).toBe(NORTH.origin);
    expect(copyDb.currentCopy()).not.toBeNull();
    expect(store.getState().auth.userProfile).not.toBeNull();
    expect((await entryOf(FID_NORTH))?.state).not.toBe('parked');
  });

  it('§2 step 3: the index write that would say parked fails: nothing is parked and the facility stays open', async () => {
    // AsyncStorage's mock is a jest.fn: its own implementation is taken, replaced, and put back (a bound copy would call itself).
    const realSet = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
    jest.mocked(AsyncStorage.setItem).mockImplementation(async (name, value, ...rest) => {
      if (name === 'kept_facilities_v1' && JSON.parse(value).entries.some((entry: { state: string }) => entry.state === 'parked')) throw new Error('storage full');
      return realSet(name, value, ...rest);
    });
    let outcome: string;
    try {
      outcome = await switchKeepingFacility(store.dispatch);
    } finally {
      jest.mocked(AsyncStorage.setItem).mockImplementation(realSet);
    }
    expect(outcome).toBe('failed');
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
    for (const live of LIVE_KEYS) expect(secure.get(live)).toBe(liveBefore[live]);
    expect(getActiveOperatorServer()?.origin).toBe(NORTH.origin);
  });

  it('§13 after a failed switch the person can try again and it succeeds', async () => {
    const real = jest.mocked(SecureStore.setItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.setItemAsync).mockImplementationOnce(async () => { throw new Error('keystore refused'); });
    jest.mocked(SecureStore.setItemAsync).mockImplementation(real);
    expect(await switchKeepingFacility(store.dispatch)).toBe('failed');
    expect(await switchKeepingFacility(store.dispatch)).toBe('left');
    expect(parkedKeysOf(FID_NORTH)).toHaveLength(7);
  });

  it('§13 a failed switch never leaves two sign-ins in use: live and parked refresh tokens are not both present', async () => {
    const real = jest.mocked(SecureStore.setItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (name, value, options) => {
      if (name === parkedName('secure_refresh_token', FID_NORTH)) throw new Error('keystore refused');
      return real(name, value, options);
    });
    await switchKeepingFacility(store.dispatch);
    expect(secure.has('secure_refresh_token') && secure.has(parkedName('secure_refresh_token', FID_NORTH))).toBe(false);
  });
});

describe('§2 the gates, as for leaving a facility today', () => {
  it('§2 refused while a write is in flight: busy, nothing parked', async () => {
    jest.spyOn(queryClient, 'isMutating').mockReturnValue(1);
    expect(await switchKeepingFacility(store.dispatch)).toBe('busy');
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
    expect(getActiveOperatorServer()?.origin).toBe(NORTH.origin);
  });

  it('§2 refused while the switch gate is held: busy, nothing parked', async () => {
    expect(beginOperatorSwitch()).toBe(true);
    try {
      expect(await switchKeepingFacility(store.dispatch)).toBe('busy');
    } finally {
      endOperatorSwitch();
    }
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
  });
});

describe('§2 a facility that has no copy is not kept: today\'s leave', () => {
  it('§2 without capabilities.sync the switch runs leaveFacility: everything erased, revoked, no entry', async () => {
    server.sync = false;
    await checkFacilityAgain();
    server.sent = [];
    expect(await switchKeepingFacility(store.dispatch)).toBe('left');
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
    expect(await entryOf(FID_NORTH)).toBeUndefined();
    expect(fakeDatabaseNames()).toEqual([]);
    expect(server.sent.map(sent => sent.path)).toContain('/rest/v1/rpc/logout_session');
  });

  it('§2 with a pending enrollment the switch runs leaveFacility and keeps nothing', async () => {
    secure.set('secure_enrollment_token', 'enrollment-token-1');
    expect(await switchKeepingFacility(store.dispatch)).toBe('left');
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
    expect(await entryOf(FID_NORTH)).toBeUndefined();
    expect(fakeDatabaseNames()).toEqual([]);
  });

  it('§2 on fallback (no kept copy), localOnly: true is forwarded to leaveFacility; without options, leaveFacility receives 1 arg', async () => {
    const leaveSpy = jest.spyOn(operatorSwitch, 'leaveFacility');
    server.sync = false;
    await checkFacilityAgain();
    server.sent = [];

    expect(await switchKeepingFacility(store.dispatch, { localOnly: true })).toBe('left');
    expect(leaveSpy).toHaveBeenCalledWith(store.dispatch, { localOnly: true });
    expect(server.sent.map(sent => sent.path)).not.toContain('/rest/v1/rpc/logout_session');

    await signedInPhone();
    await store.dispatch(initializeAuth());
    server.sync = false;
    await checkFacilityAgain();
    server.sent = [];
    leaveSpy.mockClear();

    expect(await switchKeepingFacility(store.dispatch)).toBe('left');
    expect(leaveSpy).toHaveBeenCalledWith(store.dispatch);
    expect(leaveSpy.mock.calls[0]).toHaveLength(1);
    expect(server.sent.map(sent => sent.path)).toContain('/rest/v1/rpc/logout_session');
  });
});

describe('§3 switch and reopen', () => {
  it('§3 a facility switched away from opens again from the kept records: live values back, parked values gone, copy intact', async () => {
    await switchKeepingFacility(store.dispatch);
    expect(await openKeptFacility(NORTH.origin)).toBe('opened');
    for (const key of LIVE_KEYS) expect(secure.get(key)).toBe(liveBefore[key]);
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
    expect(getActiveOperatorServer()?.origin).toBe(NORTH.origin);
    const db = await copyDb.openCopy(scopeOf(NORTH));
    expect(await db.all('SELECT v FROM meta WHERE k = ?', ['marker'])).toEqual([{ v: 'north-record' }]);
    expect((await entryOf(FID_NORTH))?.state).toBe('open');
  });

  it('§3 reopening never starts a full download: the copy file and key are the same ones', async () => {
    const keyBefore = secure.get(copyKeyName(FID_NORTH));
    await switchKeepingFacility(store.dispatch);
    await openKeptFacility(NORTH.origin);
    expect(secure.get(copyKeyName(FID_NORTH))).toBe(keyBefore);
    expect(fakeDatabaseNames()).toEqual([dbName(FID_NORTH)]);
  });

  it('§3 while another facility is open, nothing of the kept one is read: only its own file and key are touched', async () => {
    await switchKeepingFacility(store.dispatch);
    const reads: string[] = [];
    const real = jest.mocked(SecureStore.getItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => { reads.push(key); return real(key); });
    await copyDb.openCopy(scopeOf(SOUTH));
    expect(reads).not.toContain(copyKeyName(FID_NORTH));
  });
});

describe('§15.4 a live value that is absent (an ordinary sign-in has no session end and no warehouse network key)', () => {
  const OPTIONAL = ['secure_session_ends_at', 'secure_lan_key'] as const;
  const REQUIRED_SET = LIVE_KEYS.filter(key => !OPTIONAL.includes(key as (typeof OPTIONAL)[number]));

  it('§15.4 parking skips it: the five that exist are parked unchanged and nothing is written for the two', async () => {
    for (const key of OPTIONAL) secure.delete(key);
    expect(await switchKeepingFacility(store.dispatch)).toBe('left');
    for (const key of REQUIRED_SET) expect(secure.get(parkedName(key, FID_NORTH))).toBe(liveBefore[key]);
    for (const key of OPTIONAL) expect(secure.has(parkedName(key, FID_NORTH))).toBe(false);
    expect(parkedKeysOf(FID_NORTH)).toHaveLength(5);
    expect((await entryOf(FID_NORTH))?.state).toBe('parked');
  });

  it('§15.4 parking deletes the `.<fid>` key of an absent value: nothing stale from an earlier park stays', async () => {
    for (const key of OPTIONAL) {
      secure.delete(key);
      secure.set(parkedName(key, FID_NORTH), 'stale-from-an-earlier-park');
    }
    expect(await switchKeepingFacility(store.dispatch)).toBe('left');
    for (const key of OPTIONAL) expect(secure.has(parkedName(key, FID_NORTH))).toBe(false);
    expect(parkedKeysOf(FID_NORTH)).toHaveLength(5);
  });

  it('§15.4 restoring mirrors it: a parked value that is absent deletes the live key', async () => {
    for (const key of OPTIONAL) secure.delete(key);
    await switchKeepingFacility(store.dispatch);
    // Whatever a later sign-in left in the live keys is not this facility's.
    for (const key of OPTIONAL) secure.set(key, 'left-by-another-sign-in');
    expect(await openKeptFacility(NORTH.origin)).toBe('opened');
    for (const key of OPTIONAL) expect(secure.has(key)).toBe(false);
    for (const key of REQUIRED_SET) expect(secure.get(key)).toBe(liveBefore[key]);
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
  });

  it.each(['secure_refresh_token', 'secure_operator_identity'] as const)(
    '§15.4 without %s there is no session to keep: the switch runs today\'s leaveFacility and keeps nothing',
    async key => {
      secure.delete(key);
      expect(await switchKeepingFacility(store.dispatch)).toBe('left');
      expect(parkedKeysOf(FID_NORTH)).toEqual([]);
      expect(await entryOf(FID_NORTH)).toBeUndefined();
      expect(fakeDatabaseNames()).toEqual([]);
      expect(secure.has(copyKeyName(FID_NORTH))).toBe(false);
      expect(getActiveOperatorServer()).toBeNull();
    }
  );

  it.each([...LIVE_KEYS])('§15.4 a live %s that cannot be read answers failed before anything is written', async key => {
    const written: string[] = [];
    const realSet = jest.mocked(SecureStore.setItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (name, value, options) => {
      written.push(name);
      return realSet(name, value, options);
    });
    const realGet = jest.mocked(SecureStore.getItemAsync).getMockImplementation()!;
    let refusing = true;
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async name => {
      if (refusing && name === key) throw new Error('keystore locked');
      return realGet(name);
    });
    const outcome = await switchKeepingFacility(store.dispatch);
    refusing = false;
    expect(outcome).toBe('failed');
    expect(written.filter(name => name.endsWith(`.${FID_NORTH}`))).toEqual([]);
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
    for (const live of LIVE_KEYS) expect(secure.get(live)).toBe(liveBefore[live]);
    expect(getActiveOperatorServer()?.origin).toBe(NORTH.origin);
    expect(copyDb.currentCopy()).not.toBeNull();
    expect((await entryOf(FID_NORTH))?.state).not.toBe('parked');
  });
});

describe('§15.5 a rollback that itself fails (a parked key that can be neither written on nor deleted)', () => {
  const STUCK = parkedName('secure_auth_token', FID_NORTH);
  /** The last write (the refresh token) is refused, and the rollback cannot delete one key already written. */
  function refuseWriteAndRollback() {
    const realSet = jest.mocked(SecureStore.setItemAsync).getMockImplementation()!;
    const realDelete = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (name, value, options) => {
      if (name === parkedName('secure_refresh_token', FID_NORTH)) throw new Error('keystore refused');
      return realSet(name, value, options);
    });
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async name => {
      if (name === STUCK) throw new Error('keystore locked');
      return realDelete(name);
    });
    return () => {
      jest.mocked(SecureStore.setItemAsync).mockImplementation(realSet);
      jest.mocked(SecureStore.deleteItemAsync).mockImplementation(realDelete);
    };
  }

  it('§15.5 answers failed; the live values, the selected server, the open copy and the session are untouched', async () => {
    const heal = refuseWriteAndRollback();
    const outcome = await switchKeepingFacility(store.dispatch);
    heal();
    expect(outcome).toBe('failed');
    for (const live of LIVE_KEYS) expect(secure.get(live)).toBe(liveBefore[live]);
    expect(getActiveOperatorServer()?.origin).toBe(NORTH.origin);
    expect(copyDb.currentCopy()).not.toBeNull();
    expect(store.getState().auth.userProfile).not.toBeNull();
    expect(server.sent.map(sent => sent.path)).not.toContain('/rest/v1/rpc/logout_session');
  });

  it('§15.5 the entry stays open, never parked; the key that could not be deleted stays for now, and the parked refresh token is not there', async () => {
    const heal = refuseWriteAndRollback();
    await switchKeepingFacility(store.dispatch);
    heal();
    expect((await entryOf(FID_NORTH))?.state).toBe('open');
    expect(parkedKeysOf(FID_NORTH)).toEqual([STUCK]);
    expect(secure.has(parkedName('secure_refresh_token', FID_NORTH))).toBe(false);
  });

  it('§15.5 a kept facility is opened only from a parked entry: the left-over key is never used for an open', async () => {
    const heal = refuseWriteAndRollback();
    await switchKeepingFacility(store.dispatch);
    heal();
    secure.set(STUCK, 'stale-access-token');
    const liveToken = secure.get('secure_auth_token');
    expect(await openKeptFacility(NORTH.origin)).toBeNull();
    expect(secure.get('secure_auth_token')).toBe(liveToken);
  });

  it('§15.5 the next switch rewrites all seven: it succeeds and nothing stale is parked', async () => {
    const heal = refuseWriteAndRollback();
    await switchKeepingFacility(store.dispatch);
    heal();
    secure.set(STUCK, 'stale-access-token');
    expect(await switchKeepingFacility(store.dispatch)).toBe('left');
    for (const key of LIVE_KEYS) expect(secure.get(parkedName(key, FID_NORTH))).toBe(liveBefore[key]);
    expect(parkedKeysOf(FID_NORTH)).toHaveLength(7);
  });
});

describe('§15.7 cleanupFailed: the facility was left, but the phone could not remove everything', () => {
  /** Forgetting the selected server's stored record (the last step of a leave and of a switch) is refused while `run` runs. */
  async function whileServerRecordStays<T>(run: () => Promise<T>): Promise<{ result: T; refused: number }> {
    const realRemove = jest.mocked(AsyncStorage.multiRemove).getMockImplementation()!;
    let refused = 0;
    jest.mocked(AsyncStorage.multiRemove).mockImplementation(async (keys, ...rest) => {
      if (keys.includes('operator_server_v1')) { refused += 1; throw new Error('storage failed'); }
      return realRemove(keys, ...rest);
    });
    try {
      return { result: await run(), refused };
    } finally {
      jest.mocked(AsyncStorage.multiRemove).mockImplementation(realRemove);
    }
  }

  it('§15.7 a facility with no copy whose leave fails part-way answers cleanupFailed, not failed: it is left', async () => {
    server.sync = false;
    await checkFacilityAgain();
    const { result, refused } = await whileServerRecordStays(() => switchKeepingFacility(store.dispatch));
    expect(result).toBe('cleanupFailed');
    expect(refused).toBeGreaterThan(0);
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
    expect(secure.has('secure_refresh_token')).toBe(false);
    expect(store.getState().auth.userProfile).toBeNull();
  });

  it('§15.7 a failure after the commit point answers left: the records are parked and reconcileKept settles the rest', async () => {
    const { result, refused } = await whileServerRecordStays(() => switchKeepingFacility(store.dispatch));
    expect(result).toBe('left');
    expect(refused).toBeGreaterThan(0);
    expect((await entryOf(FID_NORTH))?.state).toBe('parked');
    expect(parkedKeysOf(FID_NORTH)).toHaveLength(7);
    expect(fakeDatabaseNames()).toEqual([dbName(FID_NORTH)]);
  });
});

describe('§15.16 the teardown of the switch', () => {
  it('§15.16 the session-scoped clears run once, with the keep flag: a second run without it would erase the copy', async () => {
    const registry = require('@/config/sessionScopedRegistry') as typeof import('@/config/sessionScopedRegistry');
    const runs = jest.spyOn(registry, 'runSessionScopedClears');
    await switchKeepingFacility(store.dispatch);
    expect(runs.mock.calls.map(call => (call[0] as { keepFacility?: boolean }).keepFacility)).toEqual([true]);
    expect(fakeDatabaseNames()).toEqual([dbName(FID_NORTH)]);
  });
});

describe('§2 forms, as on every switch today', () => {
  it('§2 unsaved dispatch and invoice forms are discarded by the switch that keeps the records', async () => {
    const { updateHeader } = require('@/store/slices/dispatchFormSlice') as typeof import('@/store/slices/dispatchFormSlice');
    const { setInvoiceId } = require('@/store/slices/invoiceFormSlice') as typeof import('@/store/slices/invoiceFormSlice');
    store.dispatch(updateHeader({ registration: 'GJ00ZZ0000' }));
    store.dispatch(setInvoiceId('invoice-fictional-1'));
    expect(store.getState().dispatchForm.header.registration).toBe('GJ00ZZ0000');
    expect(await switchKeepingFacility(store.dispatch)).toBe('left');
    expect(store.getState().dispatchForm.header.registration).not.toBe('GJ00ZZ0000');
    expect(store.getState().invoiceForm.invoice_id).toBeNull();
  });

  it('§2 the file that holds an unfinished GRN (unsent-work.db) is not touched by the switch', async () => {
    const { getUnsentDb } = require('@/features/unsent/unsentDb') as typeof import('@/features/unsent/unsentDb');
    await getUnsentDb();
    const unsentFiles = fakeDatabaseNames().filter(name => name !== dbName(FID_NORTH));
    expect(unsentFiles).toHaveLength(1);
    expect(await switchKeepingFacility(store.dispatch)).toBe('left');
    expect(fakeDatabaseNames()).toEqual(expect.arrayContaining(unsentFiles));
  });
});
