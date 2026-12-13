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

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import {
  isKeptOwnerSettled, isKeptPurging, openKeptFacility, resetKeptOwnerForTests, settleKeptOwner, switchKeepingFacility,
} from '@/features/kept-facilities/keptFacilities';
import { store } from '@/store';
import { verifySelectedOperator } from '@/config/operatorBootstrap';
import { beginOperatorSwitch, endOperatorSwitch, initializeSupabase, isOperatorSwitchFree } from '@/config/supabaseConfig';
import { getActiveOperatorServer, onOperatorServerChange } from '@/config/operatorServer';
import { initializeAuth } from '@/store/slices/authSlice';
import { isPastOfflineLimit } from '@/config/offlineStart';
import { CLOCK_SET_BACK_TOLERANCE_MS } from '@/config/offlineLimit';
import { localOnlyOrigin } from '@/config/localFacility';
import { getCentralState, resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { digestOf } from '@/utils/tokenDigest';
import { resetFakePhone } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { ASHA, leavePhone, secure, server, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import {
  CENTRAL_USER, DAY, EAST, FID_EAST, FID_NORTH, FID_SOUTH, LIVE_KEYS, NORTH, NOTHING_LEFT, SOUTH, SOUTH_REFRESH, T0, copyKeyName,
  entryOf, facilityLeft, fidOf, parkedKeysOf, parkedName, readIndex, refresh, routeSouth, scopeOf, seedParked, seedParkedSouth,
  southCalls, southLeft,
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

  it('§6 L4: a kept facility whose lastOpenedAt is in the future beyond CLOCK_SET_BACK_TOLERANCE_MS is erased and answers null', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 + CLOCK_SET_BACK_TOLERANCE_MS + 1 });
    const clock = jest.spyOn(Date, 'now').mockReturnValue(T0);
    try {
      expect(await openKeptFacility(SOUTH.origin)).toBeNull();
    } finally {
      clock.mockRestore();
    }
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§6 L4: a kept facility whose lastOpenedAt is within CLOCK_SET_BACK_TOLERANCE_MS is still opened', async () => {
    await seedParkedSouth({ lastOpenedAt: T0 + CLOCK_SET_BACK_TOLERANCE_MS, confirmedAt: T0 });
    const clock = jest.spyOn(Date, 'now').mockReturnValue(T0);
    try {
      expect(await openKeptFacility(SOUTH.origin)).toBe('opened');
    } finally {
      clock.mockRestore();
    }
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
    await AsyncStorage.setItem('kept_facilities_v1', '{ not json');
    expect(await openKeptFacility(SOUTH.origin)).toBeNull();
    expect((await southLeft()).database).toBe(true);
  });

  it('§3 busy while the switch gate is held: nothing is restored', async () => {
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

  it('§5, §15.8 busy while the owner check is running (isKeptPurging): nothing is restored, and the open works once it is done', async () => {
    await seedParkedSouth();
    // A settle for the same person erases nothing, and purging is true from its call until it is done (answer 10).
    const settling = settleKeptOwner(CENTRAL_USER);
    expect(isKeptPurging()).toBe(true);
    expect(await openKeptFacility(SOUTH.origin)).toBe('busy');
    expect(getActiveOperatorServer()).toBeNull();
    await settling;
    expect(parkedKeysOf(FID_SOUTH)).toHaveLength(7);
    expect(await openKeptFacility(SOUTH.origin)).toBe('opened');
  });

  it('§15.8 it does not look at isKeptOwnerSettled: with the owner check not yet run it compares the owner itself and opens', async () => {
    // The hold for "not yet run" is openFacility's (openFacilityKept.test.ts) and the route guard's.
    await seedParkedSouth();
    resetKeptOwnerForTests();
    expect(isKeptOwnerSettled()).toBe(false);
    expect(await openKeptFacility(SOUTH.origin)).toBe('opened');
  });
});

describe('§15.8 steps 1 and 2 only', () => {
  it('§15.8 openKeptFacility makes no network call: the start that follows is the root\'s', async () => {
    await seedParkedSouth();
    const sentBefore = server.sent.length;
    southCalls.length = 0;
    expect(await openKeptFacility(SOUTH.origin)).toBe('opened');
    expect(southCalls).toEqual([]);
    expect(server.sent).toHaveLength(sentBefore);
  });

  it('§15.8 the selected server is saved inside the gate, and its listeners are told only after the gate is released', async () => {
    await seedParkedSouth();
    const gateFreeWhenTold: boolean[] = [];
    const remove = onOperatorServerChange(() => { gateFreeWhenTold.push(isOperatorSwitchFree()); });
    try {
      expect(await openKeptFacility(SOUTH.origin)).toBe('opened');
    } finally {
      remove();
    }
    expect(gateFreeWhenTold.length).toBeGreaterThan(0);
    expect(gateFreeWhenTold.every(Boolean)).toBe(true);
    expect(getActiveOperatorServer()).toMatchObject({ origin: SOUTH.origin, instanceId: SOUTH.instanceId });
    expect(isOperatorSwitchFree()).toBe(true);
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

  it('§3 M2: clears stale enrollment token, pendingLink, and facilitySmsOrigin so a subsequent switchKeepingFacility keeps North', async () => {
    await seedParked(NORTH);
    secure.set('secure_enrollment_token', 'stale-enrollment-token');
    setCentralState({
      facilitySmsOrigin: SOUTH.origin,
      pendingLink: { origin: SOUTH.origin, name: SOUTH.companyName, phoneNumber: '919000000001' },
    });

    expect(await openKeptFacility(NORTH.origin)).toBe('opened');
    expect(secure.has('secure_enrollment_token')).toBe(false);
    expect(getCentralState().facilitySmsOrigin).toBeNull();
    expect(getCentralState().pendingLink).toBeNull();

    expect(await switchKeepingFacility(store.dispatch)).toBe('left');
    expect(await facilityLeft(NORTH)).toMatchObject({ copyKey: true, database: true, settings: true, indexEntry: true });
    expect((await entryOf(FID_NORTH))?.state).toBe('parked');
  });
});

describe('§3 step 3 online: the root\'s normal start', () => {
  async function startOnline() {
    const result = await verifySelectedOperator(() => true, noCleanup);
    if (result.kind === 'verified') {
      initializeSupabase(result.discovery.config.supabaseUrl, result.discovery.config.anonKey);
    }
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
    const [firstRenewal] = renewals;
    expect(firstRenewal).toBeDefined();
    if (!firstRenewal) throw new Error('Expected refresh_jwt_token renewal call');
    expect(firstRenewal.body).toEqual({ p_refresh_token: SOUTH_REFRESH });
  });

  it('§3 M3: clears a leftover secure_signed_out tombstone for the parked token before committing live keys so initializeAuth succeeds', async () => {
    await seedParkedSouth({ refresh: SOUTH_REFRESH });
    secure.set('secure_signed_out', digestOf(SOUTH_REFRESH));

    expect(await openKeptFacility(SOUTH.origin)).toBe('opened');
    expect(secure.has('secure_signed_out')).toBe(false);

    await startOnline();
    expect(store.getState().auth.userProfile?.id).toBe(ASHA.id);
    expect(secure.get('secure_refresh_token')).toBe(SOUTH_REFRESH);
  });

  it('§3 M3: when deleting secure_signed_out fails during restore, overwrites it empty so initializeAuth still succeeds', async () => {
    await seedParkedSouth({ refresh: SOUTH_REFRESH });
    secure.set('secure_signed_out', digestOf(SOUTH_REFRESH));
    const realDelete = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation();
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key, options) => {
      if (key === 'secure_signed_out') throw new Error('keystore delete locked');
      if (realDelete) return realDelete(key, options);
    });

    try {
      expect(await openKeptFacility(SOUTH.origin)).toBe('opened');
    } finally {
      if (realDelete) jest.mocked(SecureStore.deleteItemAsync).mockImplementation(realDelete);
    }
    expect(secure.get('secure_signed_out')).toBe('');

    await startOnline();
    expect(store.getState().auth.userProfile?.id).toBe(ASHA.id);
    expect(secure.get('secure_refresh_token')).toBe(SOUTH_REFRESH);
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
    const result = await verifySelectedOperator(() => true, noCleanup).catch(() => undefined);
    if (result?.kind === 'verified') {
      initializeSupabase(result.discovery.config.supabaseUrl, result.discovery.config.anonKey);
    }
    await store.dispatch(initializeAuth());
    await new Promise(resolve => setImmediate(resolve));
    expect(store.getState().auth.userProfile).toBeNull();
    expect(secure.has('secure_refresh_token')).toBe(false);
    expect((await southLeft()).database).toBe(false);
  });
});

describe('§15.12 a kept facility on its local network only (Product, 2026-12-09, option A)', () => {
  // The check on "My facilities" skips it (keptCheck.test.ts); it is checked at its open when its network answers, by the root's
  // normal start over that network, and opens from the kept copy when it does not. openKeptFacility itself is the same for both:
  // steps 1 and 2, no call. The start over the signed warehouse-network path is not faked here (it needs a device or WH-146's
  // own harness); a refused renewal at a start is '§3 the facility refuses the kept sign-in' above.
  const INSTANCE = '0f0e0d0c-0b0a-4a09-8807-060504030201';
  const LOCAL = {
    origin: localOnlyOrigin(INSTANCE), instanceId: INSTANCE, displayName: 'Yard', companyName: 'Yard Cold Store',
    lan: 'http://192.168.1.50:18200', kind: 'local' as const,
  };
  const FID_LOCAL = fidOf(LOCAL);
  let asked: string[];
  /** The facility's network from here on: it answers every request, or none; every request the phone makes is recorded. */
  function itsNetwork(answers: boolean) {
    asked = [];
    const base = global.fetch;
    global.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(typeof input === 'object' && 'url' in input ? input.url : input);
      asked.push(url);
      if (!url.startsWith(LOCAL.origin) && !url.startsWith(LOCAL.lan)) return base(input, init);
      return answers
        ? Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
        : Promise.reject(new Error('fetch failed: connect ETIMEDOUT 192.168.1.50:18200'));
    }) as typeof fetch;
  }

  it.each([
    ['its network does not answer', false],
    ['its network answers', true],
  ])('§15.12 %s: it answers opened and makes no call of its own', async (_name, answers) => {
    await seedParked(LOCAL);
    itsNetwork(answers);
    expect(await openKeptFacility(LOCAL.origin)).toBe('opened');
    expect(asked).toEqual([]);
  });

  it.each([
    ['its network does not answer', false],
    ['its network answers', true],
  ])('§15.12 %s: the sign-in is live again from the parked values, and the entry is open', async (_name, answers) => {
    await seedParked(LOCAL);
    const parked = Object.fromEntries(LIVE_KEYS.map(key => [key, secure.get(parkedName(key, FID_LOCAL))]));
    itsNetwork(answers);
    await openKeptFacility(LOCAL.origin);
    for (const key of LIVE_KEYS) expect(secure.get(key)).toBe(parked[key]);
    expect(parkedKeysOf(FID_LOCAL)).toEqual([]);
    expect(await entryOf(FID_LOCAL)).toMatchObject({ state: 'open' });
  });

  it('§15.12 the selected server is the entry\'s, still a local-only facility with its address on the warehouse network', async () => {
    await seedParked(LOCAL);
    itsNetwork(false);
    await openKeptFacility(LOCAL.origin);
    expect(getActiveOperatorServer()).toMatchObject({ origin: LOCAL.origin, instanceId: LOCAL.instanceId, kind: 'local', lan: LOCAL.lan });
  });

  it('§15.12 its network does not answer: the kept copy is there to open, with its own key and its records', async () => {
    await seedParked(LOCAL);
    itsNetwork(false);
    await openKeptFacility(LOCAL.origin);
    const copyDb = require('@/features/phone-copy/copyDb') as typeof import('@/features/phone-copy/copyDb');
    const db = await copyDb.openCopy(scopeOf(LOCAL));
    expect(await db.all('SELECT v FROM meta WHERE k = ?', ['marker'])).toEqual([{ v: 'south-record' }]);
    expect(await facilityLeft(LOCAL)).toMatchObject({ copyKey: true, database: true, settings: true, indexEntry: true });
    expect(asked).toEqual([]);
  });

  it('§15.12 the 30 days still apply: one not opened for more than 30 days is erased and answers null', async () => {
    await seedParked(LOCAL, { lastOpenedAt: Date.now() - 31 * DAY });
    itsNetwork(true);
    expect(await openKeptFacility(LOCAL.origin)).toBeNull();
    expect(await facilityLeft(LOCAL)).toEqual(NOTHING_LEFT);
    expect(asked).toEqual([]);
  });
});

// Section 15 answer 9 ("Back" on the "can't open" screens): leaveForFacilities.test.ts. Answer 8 (what openFacility answers for
// 'opened' and 'busy'): src/config/__tests__/openFacilityKept.test.ts. A reload the server orders with no connection shows the
// existing first-load line: section 15 confirms no new text and no new case.
