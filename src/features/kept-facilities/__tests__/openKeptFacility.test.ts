/**
 * WH-543, slice 7 (contract product/tech/wh-543-keep-facility-records.md sections 3, 6, 13, card points 1, 2, 4): `openKeptFacility(origin)`
 * and the root's normal start that follows it. Steps: (1) entry 'parked', `owner` is the signed-in central person, not past 30 days, else
 * erase and answer null; (2) under the switch gate copy the parked values into the live keys (OPERATOR_IDENTITY last), commit the
 * entry's server as the selected one, index 'open' with lastOpenedAt now, remove the `.<fid>` keys; (3) the normal start for a selected
 * facility (`verifySelectedOperator`, then `initializeAuth`): no association token, no central-exchange, no code.
 *
 * Real: openKeptFacility, the token store, `verifySelectedOperator`, `initializeAuth` with the app's store, the copy. Faked at the edge:
 * the network (offlineRoleServer, with South routed in keptPhone.ts), secure storage, SQLite, files.
 * Imports (section 10): `openKeptFacility` from `@/features/kept-facilities/keptFacilities`.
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

import * as SecureStore from 'expo-secure-store';
import { openKeptFacility } from '@/features/kept-facilities/keptFacilities';
import { store } from '@/store';
import { verifySelectedOperator } from '@/config/operatorBootstrap';
import { beginOperatorSwitch, endOperatorSwitch } from '@/config/supabaseConfig';
import { getActiveOperatorServer } from '@/config/operatorServer';
import { initializeAuth } from '@/store/slices/authSlice';
import { isPastOfflineLimit } from '@/config/offlineStart';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { resetFakePhone } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { ASHA, leavePhone, secure, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import {
  CENTRAL_USER, DAY, EAST, FID_EAST, FID_SOUTH, LIVE_KEYS, NOTHING_LEFT, SOUTH, SOUTH_REFRESH, copyKeyName, entryOf, facilityLeft,
  parkedKeysOf, parkedName, readIndex, refresh, routeSouth, scopeOf, seedParked, seedParkedSouth, southCalls, southLeft,
} from '@/tests/helpers/keptPhone';

const noCleanup = async () => { throw new Error('no cleanup expected here'); };

beforeEach(async () => {
  resetFakePhone();
  files.reset();
  await signedInPhone();
  routeSouth();
  resetCentralStateForTests();
  setCentralState({ status: 'signedIn', user: { id: CENTRAL_USER, phoneNumber: '919000000001', name: null, createdAt: '' } });
  // North is the facility open when the person goes to My facilities: nothing is selected there.
  const { leaveFacility } = require('@/store/operatorSwitch') as typeof import('@/store/operatorSwitch');
  await leaveFacility(store.dispatch, { localOnly: true });
  southCalls.length = 0;
});
afterEach(async () => {
  jest.restoreAllMocks();
  await (require('@/features/phone-copy/copyDb') as typeof import('@/features/phone-copy/copyDb')).eraseCopy();
  leavePhone();
});

describe('§3 step 1: when the open does not use the kept records', () => {
  it('§3 a facility that is not kept answers null and changes nothing (go on as today)', async () => {
    const before = [...secure.entries()].sort();
    expect(await openKeptFacility(EAST.origin)).toBeNull();
    expect([...secure.entries()].sort()).toEqual(before);
    expect(getActiveOperatorServer()).toBeNull();
  });

  it('§3 a kept facility of another person is erased and answers null', async () => {
    await seedParkedSouth({ owner: 'central-user-9' });
    expect(await openKeptFacility(SOUTH.origin)).toBeNull();
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§6 a kept facility not opened for more than 30 days is erased and answers null', async () => {
    await seedParkedSouth({ lastOpenedAt: Date.now() - 31 * DAY });
    expect(await openKeptFacility(SOUTH.origin)).toBeNull();
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§6 one opened 29 days ago is used', async () => {
    await seedParkedSouth({ lastOpenedAt: Date.now() - 29 * DAY, confirmedAt: Date.now() - 29 * DAY });
    expect(await openKeptFacility(SOUTH.origin)).toBe('opened');
  });

  it('§3 an entry that is being erased is not used: answers null', async () => {
    await seedParkedSouth();
    const index = (await readIndex())!;
    const { writeIndex } = require('@/tests/helpers/keptPhone') as typeof import('@/tests/helpers/keptPhone');
    await writeIndex(index.entries.map(entry => ({ ...entry, state: 'erasing' as const })));
    expect(await openKeptFacility(SOUTH.origin)).toBeNull();
  });

  it('§3 with the index unreadable nothing is opened and nothing is erased', async () => {
    await seedParkedSouth();
    const AsyncStorage = require('@react-native-async-storage/async-storage').default as typeof import('@react-native-async-storage/async-storage').default;
    await AsyncStorage.setItem('kept_facilities_v1', '{ not json');
    expect(await openKeptFacility(SOUTH.origin)).toBeNull();
    expect((await southLeft()).database).toBe(true);
  });

  it('§5 busy while the owner check has not finished (a different person may be signing in)', async () => {
    await seedParkedSouth();
    expect(beginOperatorSwitch()).toBe(true);
    try {
      expect(await openKeptFacility(SOUTH.origin)).toBe('busy');
    } finally {
      endOperatorSwitch();
    }
    expect(getActiveOperatorServer()).toBeNull();
    expect(parkedKeysOf(FID_SOUTH)).toHaveLength(7);
  });
});

describe('§3 step 2: the parked sign-in becomes the live one', () => {
  it('§3 answers opened; the seven values are live again, equal to what was parked, and the parked keys are gone', async () => {
    await seedParkedSouth();
    const parked = Object.fromEntries(LIVE_KEYS.map(key => [key, secure.get(parkedName(key, FID_SOUTH))]));
    expect(await openKeptFacility(SOUTH.origin)).toBe('opened');
    for (const key of LIVE_KEYS) expect(secure.get(key)).toBe(parked[key]);
    expect(parkedKeysOf(FID_SOUTH)).toEqual([]);
  });

  it('§3 the entry\'s server is the selected server, and the entry is open with a new lastOpenedAt', async () => {
    await seedParkedSouth({ lastOpenedAt: Date.now() - 5 * DAY, confirmedAt: Date.now() - DAY });
    const before = Date.now();
    await openKeptFacility(SOUTH.origin);
    expect(getActiveOperatorServer()).toMatchObject({ origin: SOUTH.origin, instanceId: SOUTH.instanceId });
    const entry = await entryOf(FID_SOUTH);
    expect(entry?.state).toBe('open');
    expect(entry!.lastOpenedAt).toBeGreaterThanOrEqual(before);
  });

  it('§3 the operator identity is written last, so a half-written set is refused by the existing check', async () => {
    await seedParkedSouth();
    const written: string[] = [];
    const real = jest.mocked(SecureStore.setItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value, options) => {
      if (LIVE_KEYS.includes(key as (typeof LIVE_KEYS)[number])) written.push(key);
      return real(key, value, options);
    });
    await openKeptFacility(SOUTH.origin);
    expect(written.at(-1)).toBe('secure_operator_identity');
  });

  it('§13 never two sign-ins in use: while another facility\'s live values exist the open does not mix them', async () => {
    await seedParkedSouth();
    await openKeptFacility(SOUTH.origin);
    expect(secure.get('secure_refresh_token')).toBe(SOUTH_REFRESH);
    expect(secure.get('secure_operator_identity')).toBe(`${SOUTH.origin}|${SOUTH.instanceId}`);
  });

  it('§3 another kept facility is untouched by the open', async () => {
    await seedParkedSouth();
    await seedParked(EAST);
    await openKeptFacility(SOUTH.origin);
    expect(await facilityLeft(EAST)).toMatchObject({ copyKey: true, database: true, settings: true, indexEntry: true });
    expect(parkedKeysOf(FID_EAST)).toHaveLength(7);
  });
});

describe('§3 step 3 online: the root\'s normal start', () => {
  async function startOnline() {
    const result = await verifySelectedOperator(() => true, noCleanup);
    await store.dispatch(initializeAuth());
    return result;
  }

  it('§3 one get-public-config, no association token, no central-exchange, no code', async () => {
    await seedParkedSouth();
    await openKeptFacility(SOUTH.origin);
    southCalls.length = 0;
    const result = await startOnline();
    expect(result.kind).toBe('verified');
    const urls = southCalls.map(call => call.url.replace(SOUTH.origin, ''));
    expect(urls.filter(url => url === '/functions/v1/get-public-config')).toHaveLength(1);
    expect(urls.some(url => url.includes('central-exchange'))).toBe(false);
    expect(urls.some(url => url.includes('operator-otp'))).toBe(false);
  });

  it('§3 the person is signed in from the kept profile: the profile is in the store', async () => {
    await seedParkedSouth();
    await openKeptFacility(SOUTH.origin);
    await startOnline();
    expect(store.getState().auth.userProfile?.id).toBe(ASHA.id);
  });

  it('§3 the copy opens with its own key and shows at once: the records are there', async () => {
    await seedParkedSouth();
    await openKeptFacility(SOUTH.origin);
    await startOnline();
    const copyDb = require('@/features/phone-copy/copyDb') as typeof import('@/features/phone-copy/copyDb');
    const db = await copyDb.openCopy(scopeOf(SOUTH));
    expect(await db.all('SELECT v FROM meta WHERE k = ?', ['marker'])).toEqual([{ v: 'south-record' }]);
    expect(secure.has(copyKeyName(FID_SOUTH))).toBe(true);
  });

  it('§3 a token renewal is made when the access token has expired: one refresh_jwt_token with the kept refresh token', async () => {
    await seedParkedSouth({ expiresAt: Date.now() - 60_000 });
    await openKeptFacility(SOUTH.origin);
    southCalls.length = 0;
    await startOnline();
    const renewals = southCalls.filter(call => call.url.endsWith('/rest/v1/rpc/refresh_jwt_token'));
    expect(renewals.length).toBeGreaterThanOrEqual(1);
    expect(renewals[0]!.body).toEqual({ p_refresh_token: SOUTH_REFRESH });
  });
});

describe('§3 step 3 offline: exactly today\'s offline start', () => {
  const south = (answer: 'down') => {
    const base = global.fetch;
    global.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).startsWith(SOUTH.origin) && answer === 'down'
        ? Promise.reject(new Error('fetch failed: java.net.UnknownHostException: Unable to resolve host "south-cold.example.test"'))
        : base(input, init)) as typeof fetch;
  };

  it('§2 card point 2: with no connection the facility opens offline from the kept settings, profile and copy', async () => {
    await seedParkedSouth({ lastOpenedAt: Date.now() - 2 * DAY, confirmedAt: Date.now() - 2 * DAY });
    await openKeptFacility(SOUTH.origin);
    south('down');
    const result = await verifySelectedOperator(() => true, noCleanup);
    expect(result.kind).toBe('offline');
    await store.dispatch(initializeAuth());
    expect(store.getState().auth.userProfile?.id).toBe(ASHA.id);
  });

  it('§13 past the 30-day profile limit the existing "away too long" refusal shows, and the records stay', async () => {
    await seedParkedSouth({ lastOpenedAt: Date.now() - 2 * DAY, confirmedAt: Date.now() - 31 * DAY });
    await openKeptFacility(SOUTH.origin);
    south('down');
    const failure = await verifySelectedOperator(() => true, noCleanup).then(() => null, error => error as unknown);
    expect(failure).not.toBeNull();
    expect(isPastOfflineLimit(failure)).toBe(true);
    const left = await southLeft();
    expect(left).toMatchObject({ copyKey: true, database: true, settings: true });
  });
});

describe('§3 the facility refuses the kept sign-in', () => {
  it('§3 a refused renewal ends the session as today: the copy is erased and the open goes on as a first open', async () => {
    await seedParkedSouth({ expiresAt: Date.now() - 60_000 });
    await openKeptFacility(SOUTH.origin);
    refresh.answer = 'rejected';
    await verifySelectedOperator(() => true, noCleanup).catch(() => undefined);
    await store.dispatch(initializeAuth());
    await new Promise(resolve => setImmediate(resolve));
    expect(store.getState().auth.userProfile).toBeNull();
    expect(secure.has('secure_refresh_token')).toBe(false);
    expect((await southLeft()).database).toBe(false);
  });
});

describe('§3 open questions', () => {
  it.todo('QUESTION for Development (§3): the "Back" on the existing "can\'t open" screens (app/_layout.tsx leaveForFacilities) must call switchKeepingFacility when the reason is no answer or the offline limit. It is a closure inside the root component: expose it as a named function (for example `leaveForFacilitiesKeeping(dispatch, reason)`) so it can be tested; the test then asserts the records and parked sign-in stay and the person is on My facilities.');
  it.todo('QUESTION for Development (§3): the wiring "openFacility first asks openKeptFacility(origin); null goes on as today; opened/busy are answered" needs the OpenOutcome you return for \'opened\' and \'busy\' (openFacility.test.ts mocks everything around it). Which OpenOutcome kinds?');
  it.todo('QUESTION for Development (§3): "the server orders a full reload: replaceWithEmptyCopy into the same fid, needs a connection" is covered by copyPerFacility.test.ts for the file and key; the offline refusal text on a reload with no connection is the existing first-load line: confirm no new text.');
});
