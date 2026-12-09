/**
 * WH-543, slice 8 (contract product/tech/wh-543-keep-facility-records.md section 7; card Product decision 2 and the answers to Q1, Q2, Q4):
 * `checkKeptFacilities(now?)` and `KEPT_CHECK_MIN_GAP_MS = 600_000`. When "My facilities" is focused and the phone is online, one facility
 * after another, for entries in state 'parked': ONE `POST <kept supabaseUrl>/rest/v1/rpc/refresh_jwt_token` with the kept public key and
 * `{ p_refresh_token }`.
 *   accepted: new token pair and expiry written to the parked slot (refresh token first), the parked profile's confirmedAt and seenAt set
 *     to now, `checkedAt = now`;
 *   refused (`{ success: false }`): `eraseKeptFacility(fid, { revoke: false })` at once; the facility's tag stays as it was (Q1);
 *   no answer, 5xx, upgrading, rate limit: nothing changes;
 *   more than one call only twice: (a) no answer, the same token once more at once; (b) a gateway key rejection: one get-public-config,
 *     kept settings replaced, the renewal once more. At most 3 calls.
 *   not more often than every 10 minutes per facility (Q2); never for the facility being opened; an open waits for a check of its own facility.
 *
 * Real: checkKeptFacilities, eraseKeptFacility, openKeptFacility, the token store. Faked at the edge: the network (keptPhone.routeSouth), secure
 * storage, SQLite, files.
 * Imports (section 10): `checkKeptFacilities`, `KEPT_CHECK_MIN_GAP_MS` from `@/features/kept-facilities/keptCheck`; `openKeptFacility` from keptFacilities.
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
import { KEPT_CHECK_MIN_GAP_MS, checkKeptFacilities } from '@/features/kept-facilities/keptCheck';
import { openKeptFacility } from '@/features/kept-facilities/keptFacilities';
import { addMyFacility, loadMyFacilities, updateMyFacility } from '@/config/centralFacilities';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { resetFakePhone } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { leavePhone, secure, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import {
  CENTRAL_USER, EAST, FID_EAST, FID_SOUTH, NOTHING_LEFT, SOUTH, SOUTH_REFRESH, T0, entryOf, facilityLeft, parkedName, readSettingsMap,
  refresh, routeSouth, seedParked, seedParkedSouth, southCalls, southLeft,
} from '@/tests/helpers/keptPhone';

const refreshCalls = () => southCalls.filter(call => call.url === `${SOUTH.origin}/rest/v1/rpc/refresh_jwt_token`);
const parkedProfile = () => JSON.parse(secure.get(parkedName('cached_user_profile', FID_SOUTH))!) as { confirmedAt: number; seenAt: number };

beforeEach(async () => {
  resetFakePhone();
  files.reset();
  await signedInPhone();
  routeSouth();
  resetCentralStateForTests();
  setCentralState({ status: 'signedIn', user: { id: CENTRAL_USER, phoneNumber: '919000000001', name: null, createdAt: '' } });
  await addMyFacility(CENTRAL_USER, { origin: SOUTH.origin, name: SOUTH.companyName });
  await updateMyFacility(CENTRAL_USER, SOUTH.origin, { status: 'approved' });
  await seedParkedSouth({ lastOpenedAt: T0 - 86_400_000, confirmedAt: T0 - 5 * 86_400_000 });
  southCalls.length = 0;
});
afterEach(() => {
  jest.restoreAllMocks();
  leavePhone();
});

describe('§7 the interval', () => {
  it('§7 KEPT_CHECK_MIN_GAP_MS is 10 minutes', () => {
    expect(KEPT_CHECK_MIN_GAP_MS).toBe(600_000);
  });
});

describe('§7 the light call', () => {
  it('§7 is one refresh_jwt_token call to the kept facility with the parked refresh token and the kept public key', async () => {
    await checkKeptFacilities(T0);
    const calls = refreshCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ p_refresh_token: SOUTH_REFRESH });
    expect(calls[0]!.apikey).toBe('anon-instance-south');
    expect(southCalls).toHaveLength(1);
  });

  it('§7 it needs no association token and makes no central-exchange', async () => {
    await checkKeptFacilities(T0);
    expect(southCalls.map(call => call.url).filter(url => /central-exchange|operator-otp/.test(url))).toEqual([]);
  });
});

describe('§7 accepted', () => {
  it('§7 the new token pair and expiry replace the parked ones', async () => {
    const before = { access: secure.get(parkedName('secure_auth_token', FID_SOUTH)), expires: secure.get(parkedName('secure_token_expires', FID_SOUTH)) };
    await checkKeptFacilities(T0);
    expect(secure.get(parkedName('secure_refresh_token', FID_SOUTH))).toBe(refresh.newRefresh);
    expect(secure.get(parkedName('secure_auth_token', FID_SOUTH))).not.toBe(before.access);
    expect(secure.get(parkedName('secure_token_expires', FID_SOUTH))).not.toBe(before.expires);
  });

  it('§7 the refresh token is written first (a crash after it cannot leave the old, now-replaced, token as the only one)', async () => {
    const written: string[] = [];
    const real = jest.mocked(SecureStore.setItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value, options) => {
      if (key.endsWith(`.${FID_SOUTH}`)) written.push(key);
      return real(key, value, options);
    });
    await checkKeptFacilities(T0);
    expect(written[0]).toBe(parkedName('secure_refresh_token', FID_SOUTH));
  });

  it('§7 the parked profile is confirmed now, so the offline return\'s 30 days count from this check', async () => {
    expect(parkedProfile().confirmedAt).toBeLessThan(T0 - 4 * 86_400_000);
    await checkKeptFacilities(T0);
    expect(parkedProfile()).toMatchObject({ confirmedAt: T0, seenAt: T0 });
  });

  it('§7 checkedAt is now', async () => {
    await checkKeptFacilities(T0);
    expect((await entryOf(FID_SOUTH))?.checkedAt).toBe(T0);
  });

  it('§7 nothing is erased and the "Records on this phone" entry stays parked', async () => {
    await checkKeptFacilities(T0);
    expect((await entryOf(FID_SOUTH))?.state).toBe('parked');
    expect((await southLeft()).database).toBe(true);
  });
});

describe('§7 refused (revoked, or this phone\'s sign-in ended): Product Q1', () => {
  beforeEach(() => { refresh.answer = 'rejected'; });

  it('§7 the records, the parked sign-in and the entry go at once', async () => {
    await checkKeptFacilities(T0);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§7 revoke is false: nothing is sent to the facility except the check itself', async () => {
    await checkKeptFacilities(T0);
    await new Promise(resolve => setImmediate(resolve));
    expect(southCalls.map(call => call.url.replace(SOUTH.origin, ''))).toEqual(['/rest/v1/rpc/refresh_jwt_token']);
  });

  it('§14 Q1 the facility\'s tag on My facilities stays as it was (the check cannot tell revoked from ended)', async () => {
    await checkKeptFacilities(T0);
    const row = (await loadMyFacilities(CENTRAL_USER)).find(entry => entry.origin === SOUTH.origin);
    expect(row?.status).toBe('approved');
  });

  it('§7 one refused facility does not stop the check of the next', async () => {
    await seedParked(EAST, { lastOpenedAt: T0 - 86_400_000 });
    await checkKeptFacilities(T0);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
    expect((await entryOf(FID_EAST))?.checkedAt).toBe(T0);
  });
});

describe('§7 no answer, 5xx, upgrading, rate limit: nothing changes', () => {
  const snapshot = async () => JSON.stringify({ secure: [...secure.entries()].sort(), entry: await entryOf(FID_SOUTH), settings: await readSettingsMap() });

  it.each(['500', 'upgrading', 'limit'] as const)('§7 an answer of %s changes nothing and costs one call', async mode => {
    refresh.answer = mode;
    const before = await snapshot();
    await checkKeptFacilities(T0);
    expect(await snapshot()).toBe(before);
    expect(refreshCalls()).toHaveLength(1);
  });

  it('§7 (a) no answer: the same token is sent once more at once, then nothing changes (2 calls)', async () => {
    refresh.answer = 'down';
    const before = await snapshot();
    await checkKeptFacilities(T0);
    const calls = refreshCalls();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toEqual(calls[0]!.body);
    expect(await snapshot()).toBe(before);
  });

  it('§7 (a) no answer, then an answer on the repeat: it is accepted', async () => {
    refresh.queue = ['down', 'ok'];
    await checkKeptFacilities(T0);
    expect(refreshCalls()).toHaveLength(2);
    expect(secure.get(parkedName('secure_refresh_token', FID_SOUTH))).toBe(refresh.newRefresh);
    expect((await entryOf(FID_SOUTH))?.checkedAt).toBe(T0);
  });

  it('§7 no answer leaves checkedAt as it was (so the next showing tries again)', async () => {
    refresh.answer = 'down';
    await checkKeptFacilities(T0);
    expect((await entryOf(FID_SOUTH))?.checkedAt).toBeNull();
  });
});

describe('§7 (b) the facility replaced its public keys', () => {
  it('§7 a gateway key rejection: one get-public-config, the kept settings replaced, the renewal once more: 3 calls at most', async () => {
    refresh.queue = ['keyRejected'];
    await checkKeptFacilities(T0);
    const urls = southCalls.map(call => call.url.replace(SOUTH.origin, ''));
    expect(urls).toEqual(['/rest/v1/rpc/refresh_jwt_token', '/functions/v1/get-public-config', '/rest/v1/rpc/refresh_jwt_token']);
    expect((await readSettingsMap())[FID_SOUTH]!.config.anonKey).toBe('anon-south-rotated');
    expect(southCalls[2]!.apikey).toBe('anon-south-rotated');
    expect(secure.get(parkedName('secure_refresh_token', FID_SOUTH))).toBe(refresh.newRefresh);
  });

  it('§7 a second key rejection ends the check without a third renewal and changes no token', async () => {
    refresh.answer = 'keyRejected';
    await checkKeptFacilities(T0);
    expect(southCalls.length).toBeLessThanOrEqual(3);
    expect(secure.get(parkedName('secure_refresh_token', FID_SOUTH))).toBe(SOUTH_REFRESH);
    expect((await southLeft()).database).toBe(true);
  });
});

describe('§7 Product Q2: not more often than every 10 minutes per facility', () => {
  it('§7 a facility checked 9 minutes 59 seconds ago is not called', async () => {
    await checkKeptFacilities(T0);
    southCalls.length = 0;
    await checkKeptFacilities(T0 + KEPT_CHECK_MIN_GAP_MS - 1);
    expect(southCalls).toEqual([]);
  });

  it('§7 after 10 minutes and a millisecond it is called again', async () => {
    await checkKeptFacilities(T0);
    southCalls.length = 0;
    await checkKeptFacilities(T0 + KEPT_CHECK_MIN_GAP_MS + 1);
    expect(refreshCalls()).toHaveLength(1);
  });

  it('§7 the gap is per facility: a facility never checked is called though another was just checked', async () => {
    await checkKeptFacilities(T0);
    await seedParked(EAST, { lastOpenedAt: T0 - 86_400_000 });
    southCalls.length = 0;
    await checkKeptFacilities(T0 + 1000);
    expect(refreshCalls()).toHaveLength(0);
    expect((await entryOf(FID_EAST))?.checkedAt).toBe(T0 + 1000);
  });
});

describe('§7 which entries and in what order', () => {
  it('§7 only parked entries are checked: the open facility and one being erased are not', async () => {
    const { readIndex, writeIndex, NORTH, FID_NORTH } = require('@/tests/helpers/keptPhone') as typeof import('@/tests/helpers/keptPhone');
    const index = (await readIndex())!;
    await writeIndex([
      ...index.entries.map(entry => ({ ...entry, state: 'erasing' as const })),
      { fid: FID_NORTH, server: NORTH, state: 'open', lastOpenedAt: T0, checkedAt: null },
    ]);
    southCalls.length = 0;
    await checkKeptFacilities(T0);
    expect(southCalls).toEqual([]);
  });

  it('§7 one facility after another: the second is not called until the first has been answered', async () => {
    await seedParked(EAST, { lastOpenedAt: T0 - 86_400_000 });
    const base = global.fetch;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const order: string[] = [];
    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/refresh_jwt_token')) {
        order.push(url.startsWith(SOUTH.origin) ? 'south' : 'east');
        if (order.length === 1) await held;
      }
      return base(input, init);
    }) as typeof fetch;
    const running = checkKeptFacilities(T0);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(order).toHaveLength(1);
    release();
    await running;
    expect(order).toHaveLength(2);
    expect(order[0]).not.toBe(order[1]);
  });

  it('§7 an open of a facility waits for a check of its own facility, and uses what the check stored', async () => {
    const base = global.fetch;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === `${SOUTH.origin}/rest/v1/rpc/refresh_jwt_token`) await held;
      return base(input, init);
    }) as typeof fetch;
    const checking = checkKeptFacilities(T0);
    await new Promise(resolve => setTimeout(resolve, 20));
    let opened: string | null | undefined;
    const opening = openKeptFacility(SOUTH.origin).then(result => { opened = result; });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(opened).toBeUndefined();
    release();
    await checking;
    await opening;
    expect(opened).toBe('opened');
    expect(secure.get('secure_refresh_token')).toBe(refresh.newRefresh);
  });

  it('§7 a facility the check erased answers null to the open that waited for it', async () => {
    refresh.answer = 'rejected';
    const checking = checkKeptFacilities(T0);
    const opening = openKeptFacility(SOUTH.origin);
    await checking;
    expect(await opening).toBeNull();
    expect(await facilityLeft(SOUTH)).toEqual(NOTHING_LEFT);
  });
});

describe('§7 open questions', () => {
  it.todo('QUESTION for Development (§7): how does checkKeptFacilities know the phone is online (NetInfo state, or each call failing as no answer)? "No call at all when the phone is offline" is only a test once this is known; today each facility costs 2 no-answer calls offline.');
  it.todo('QUESTION for Development (§7, Q4): how does the check recognise a facility on its local network only (entry.server.kind === \'local\') and "answers" for it (lanTransport reachability)? The test waits for the call it uses.');
  it.todo('QUESTION for Development (§7): a check exactly KEPT_CHECK_MIN_GAP_MS after the last one: allowed or skipped? The tests pin only 1 ms below and 1 ms above.');
  it.todo('QUESTION for Development (§7): where is checkKeptFacilities called when "My facilities" is focused (a hook in app/facilities.tsx)? The screen wiring test (slice 9) needs the name.');
  it.todo('QUESTION for Development (§7): the facility\'s own answer for a refused kept session when the check was never run (open): "the open continues as a first open (exchange, full download, or the existing Revoked message)". Existing openFacility tests cover Revoked; confirm no new case.');
});
