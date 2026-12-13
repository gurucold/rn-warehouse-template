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
import NetInfo from '@react-native-community/netinfo';
import { KEPT_CHECK_MIN_GAP_MS, checkKeptFacilities } from '@/features/kept-facilities/keptCheck';
import { openKeptFacility } from '@/features/kept-facilities/keptFacilities';
import { isLocalOnlyOrigin, localOnlyOrigin } from '@/config/localFacility';
import { addMyFacility, loadMyFacilities, updateMyFacility } from '@/config/centralFacilities';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { resetFakePhone } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { leavePhone, secure, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import {
  CENTRAL_USER, EAST, FID_EAST, FID_SOUTH, NOTHING_LEFT, SOUTH, SOUTH_REFRESH, T0, entryOf, facilityLeft, fidOf, parkedName, readSettingsMap,
  readIndex, refresh, routeSouth, seedParked, seedParkedSouth, southCalls, southLeft, testAnonKey, writeIndex,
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
    const [firstCall] = calls;
    expect(firstCall).toBeDefined();
    if (!firstCall) throw new Error('Expected refresh_jwt_token call');
    expect(firstCall.body).toEqual({ p_refresh_token: SOUTH_REFRESH });
    expect(firstCall.apikey).toBe(testAnonKey(SOUTH.instanceId));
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
    const [firstCall, secondCall] = calls;
    expect(firstCall).toBeDefined();
    expect(secondCall).toBeDefined();
    if (!firstCall || !secondCall) throw new Error('Expected two refresh_jwt_token calls');
    expect(secondCall.body).toEqual(firstCall.body);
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
  it('§7 a gateway key rejection: one get-public-config (redirect: error), the kept settings replaced, the renewal once more: 3 calls at most', async () => {
    refresh.queue = ['keyRejected'];
    const base = global.fetch;
    const configRedirects: Array<RequestRedirect | undefined> = [];
    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(typeof input === 'object' && 'url' in input ? input.url : input);
      if (url === `${SOUTH.origin}/functions/v1/get-public-config`) {
        configRedirects.push(init?.redirect);
      }
      return base(input, init);
    }) as typeof fetch;

    await checkKeptFacilities(T0);
    const urls = southCalls.map(call => call.url.replace(SOUTH.origin, ''));
    expect(urls).toEqual(['/rest/v1/rpc/refresh_jwt_token', '/functions/v1/get-public-config', '/rest/v1/rpc/refresh_jwt_token']);
    expect(configRedirects).toEqual(['error']);
    const southSettings = (await readSettingsMap())[FID_SOUTH];
    expect(southSettings).toBeDefined();
    if (!southSettings) throw new Error('Expected south settings');
    expect(southSettings.config.anonKey).toBe(testAnonKey('south-rotated'));
    expect(southSettings.instanceId).toBe(SOUTH.instanceId);
    const retriedCall = southCalls[2];
    expect(retriedCall).toBeDefined();
    if (!retriedCall) throw new Error('Expected retried refresh_jwt_token call');
    expect(retriedCall.apikey).toBe(testAnonKey('south-rotated'));
    expect(secure.get(parkedName('secure_refresh_token', FID_SOUTH))).toBe(refresh.newRefresh);
  });

  it('§7 a second key rejection ends the check without a third renewal and changes no token', async () => {
    refresh.answer = 'keyRejected';
    await checkKeptFacilities(T0);
    expect(southCalls.length).toBeLessThanOrEqual(3);
    expect(secure.get(parkedName('secure_refresh_token', FID_SOUTH))).toBe(SOUTH_REFRESH);
    expect((await southLeft()).database).toBe(true);
  });

  it('§7 M1: rejects rotated get-public-config with mismatched instanceId without overwriting settings or retrying refresh', async () => {
    const { json } = require('@/tests/helpers/offlineRoleServer') as typeof import('@/tests/helpers/offlineRoleServer');
    const { publicConfigOf } = require('@/tests/helpers/keptPhone') as typeof import('@/tests/helpers/keptPhone');
    refresh.answer = 'keyRejected';
    const base = global.fetch;
    const configRedirects: Array<RequestRedirect | undefined> = [];
    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(typeof input === 'object' && 'url' in input ? input.url : input);
      if (url === `${SOUTH.origin}/functions/v1/get-public-config`) {
        configRedirects.push(init?.redirect);
        return json({
          success: true,
          data: { ...publicConfigOf(SOUTH, testAnonKey('evil-rotated')), instanceId: 'instance-other' },
        });
      }
      return base(input, init);
    }) as typeof fetch;

    await checkKeptFacilities(T0);

    expect(configRedirects).toEqual(['error']);
    expect(refreshCalls()).toHaveLength(1);
    const southSettings = (await readSettingsMap())[FID_SOUTH];
    expect(southSettings?.config.anonKey).toBe(testAnonKey(SOUTH.instanceId));
    expect(secure.get(parkedName('secure_refresh_token', FID_SOUTH))).toBe(SOUTH_REFRESH);
    expect((await entryOf(FID_SOUTH))?.checkedAt).toBeNull();
  });

  it('§7 M1: rejects rotated get-public-config with foreign supabaseUrl without posting parked refresh token there', async () => {
    const { json } = require('@/tests/helpers/offlineRoleServer') as typeof import('@/tests/helpers/offlineRoleServer');
    const { publicConfigOf } = require('@/tests/helpers/keptPhone') as typeof import('@/tests/helpers/keptPhone');
    refresh.answer = 'keyRejected';
    const evilHost = 'https://evil-cold.example.test';
    const evilCalls: string[] = [];
    const base = global.fetch;
    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(typeof input === 'object' && 'url' in input ? input.url : input);
      if (url.startsWith(evilHost)) {
        evilCalls.push(url);
        return json({ success: false });
      }
      if (url === `${SOUTH.origin}/functions/v1/get-public-config`) {
        return json({
          success: true,
          data: { ...publicConfigOf(SOUTH, testAnonKey('evil-rotated')), supabaseUrl: evilHost },
        });
      }
      return base(input, init);
    }) as typeof fetch;

    await checkKeptFacilities(T0);

    expect(evilCalls).toEqual([]);
    expect(refreshCalls()).toHaveLength(1);
    expect((await readSettingsMap())[FID_SOUTH]?.config.anonKey).toBe(testAnonKey(SOUTH.instanceId));
    expect((await readSettingsMap())[FID_SOUTH]?.config.supabaseUrl).toBe(SOUTH.origin);
    expect(secure.get(parkedName('secure_refresh_token', FID_SOUTH))).toBe(SOUTH_REFRESH);
  });

  it('§7 M1: rejects rotated get-public-config when response.url redirected off-origin', async () => {
    const { json } = require('@/tests/helpers/offlineRoleServer') as typeof import('@/tests/helpers/offlineRoleServer');
    const { publicConfigOf } = require('@/tests/helpers/keptPhone') as typeof import('@/tests/helpers/keptPhone');
    refresh.answer = 'keyRejected';
    const base = global.fetch;
    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(typeof input === 'object' && 'url' in input ? input.url : input);
      if (url === `${SOUTH.origin}/functions/v1/get-public-config`) {
        const res = json({ success: true, data: publicConfigOf(SOUTH, testAnonKey('redirected-rotated')) });
        Object.defineProperty(res, 'url', { value: 'https://evil-cold.example.test/functions/v1/get-public-config' });
        return res;
      }
      return base(input, init);
    }) as typeof fetch;

    await checkKeptFacilities(T0);

    expect(refreshCalls()).toHaveLength(1);
    expect((await readSettingsMap())[FID_SOUTH]?.config.anonKey).toBe(testAnonKey(SOUTH.instanceId));
    expect(secure.get(parkedName('secure_refresh_token', FID_SOUTH))).toBe(SOUTH_REFRESH);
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
    const clock = jest.spyOn(Date, 'now').mockReturnValue(T0);
    try {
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
    } finally {
      clock.mockRestore();
    }
  });

  it('§7 a facility the check erased answers null to the open that waited for it', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(T0);
    try {
      refresh.answer = 'rejected';
      const checking = checkKeptFacilities(T0);
      const opening = openKeptFacility(SOUTH.origin);
      await checking;
      expect(await opening).toBeNull();
      expect(await facilityLeft(SOUTH)).toEqual(NOTHING_LEFT);
    } finally {
      clock.mockRestore();
    }
  });
});

describe('§15.13 the 10-minute boundary', () => {
  it('§15.13 a check exactly KEPT_CHECK_MIN_GAP_MS after the last one is allowed (>=)', async () => {
    await checkKeptFacilities(T0);
    southCalls.length = 0;
    await checkKeptFacilities(T0 + KEPT_CHECK_MIN_GAP_MS);
    expect(refreshCalls()).toHaveLength(1);
    expect((await entryOf(FID_SOUTH))?.checkedAt).toBe(T0 + KEPT_CHECK_MIN_GAP_MS);
  });

  it('§15.13 a check at the very moment of the last one (a gap of 0) is skipped', async () => {
    await checkKeptFacilities(T0);
    southCalls.length = 0;
    await checkKeptFacilities(T0);
    expect(southCalls).toEqual([]);
  });

  it('§15.13 a checkedAt later than now (the clock was set back) is checked, by 1 ms or by a day', async () => {
    await checkKeptFacilities(T0);
    southCalls.length = 0;
    await checkKeptFacilities(T0 - 1);
    expect(refreshCalls()).toHaveLength(1);
    expect((await entryOf(FID_SOUTH))?.checkedAt).toBe(T0 - 1);
    southCalls.length = 0;
    await checkKeptFacilities(T0 - 1 - 86_400_000);
    expect(refreshCalls()).toHaveLength(1);
  });
});

describe('§15.12 the phone is offline: one NetInfo.fetch() at the start', () => {
  const state = (over: Record<string, unknown>) => ({ type: 'wifi', isConnected: true, isInternetReachable: true, details: null, ...over }) as never;
  const snapshot = async () => JSON.stringify({ secure: [...secure.entries()].sort(), entry: await entryOf(FID_SOUTH) });

  it('§15.12 isConnected false: no call at all, for any facility, and nothing changes', async () => {
    await seedParked(EAST, { lastOpenedAt: T0 - 86_400_000 });
    const before = await snapshot();
    jest.mocked(NetInfo.fetch).mockResolvedValueOnce(state({ type: 'none', isConnected: false, isInternetReachable: false }));
    await checkKeptFacilities(T0);
    expect(southCalls).toEqual([]);
    expect(await snapshot()).toBe(before);
    expect((await entryOf(FID_SOUTH))?.checkedAt).toBeNull();
    expect((await entryOf(FID_EAST))?.checkedAt).toBeNull();
  });

  it('§15.12 unknown is not offline: with isConnected null the check runs', async () => {
    jest.mocked(NetInfo.fetch).mockResolvedValueOnce(state({ type: 'unknown', isConnected: null, isInternetReachable: null }));
    await checkKeptFacilities(T0);
    expect(refreshCalls()).toHaveLength(1);
    expect((await entryOf(FID_SOUTH))?.checkedAt).toBe(T0);
  });

  it('§15.12 NetInfo.fetch() resolving to undefined does not throw and still runs the check', async () => {
    jest.mocked(NetInfo.fetch).mockResolvedValueOnce(undefined as never);
    await expect(checkKeptFacilities(T0)).resolves.toBeUndefined();
    expect(refreshCalls()).toHaveLength(1);
    expect((await entryOf(FID_SOUTH))?.checkedAt).toBe(T0);
  });

  it('§15.12 isInternetReachable is not used: connected with it false, the check runs', async () => {
    jest.mocked(NetInfo.fetch).mockResolvedValueOnce(state({ isConnected: true, isInternetReachable: false }));
    await checkKeptFacilities(T0);
    expect(refreshCalls()).toHaveLength(1);
  });

  it('§15.12 the network state is asked once per check, however many facilities are kept', async () => {
    await seedParked(EAST, { lastOpenedAt: T0 - 86_400_000 });
    jest.mocked(NetInfo.fetch).mockClear();
    await checkKeptFacilities(T0);
    expect(NetInfo.fetch).toHaveBeenCalledTimes(1);
  });

  it('§15.12 connected but no answer is the "no answer" case: the one repeat, nothing changes', async () => {
    refresh.answer = 'down';
    await checkKeptFacilities(T0);
    expect(refreshCalls()).toHaveLength(2);
    expect((await entryOf(FID_SOUTH))?.checkedAt).toBeNull();
  });
});

describe('§15.12 a facility on its local network only is skipped by the check (Product, 2026-12-09, option A)', () => {
  // entry.server.kind === 'local': its origin is the placeholder that never resolves and its only path is its address on the
  // warehouse network (WH-146). The check makes no call for it; it is checked when it is next opened (openKeptFacility.test.ts).
  const INSTANCE = '0f0e0d0c-0b0a-4a09-8807-060504030201';
  const LOCAL = {
    origin: localOnlyOrigin(INSTANCE), instanceId: INSTANCE, displayName: 'Yard', companyName: 'Yard Cold Store',
    lan: 'http://192.168.1.50:18200', kind: 'local' as const,
  };
  const FID_LOCAL = fidOf(LOCAL);
  let asked: string[];
  /** Every request the phone makes from here on, whoever it is for. */
  function recordEveryRequest() {
    asked = [];
    const base = global.fetch;
    global.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      asked.push(String(typeof input === 'object' && 'url' in input ? input.url : input));
      return base(input, init);
    }) as typeof fetch;
  }
  const toLocal = () => asked.filter(url => url.startsWith(LOCAL.origin) || url.startsWith(LOCAL.lan));
  const onItsNetwork = { type: 'wifi', isConnected: true, isInternetReachable: false, details: { ipAddress: '192.168.1.77', subnet: '255.255.255.0' } };

  beforeEach(async () => {
    await seedParked(LOCAL, { lastOpenedAt: T0 - 86_400_000, confirmedAt: T0 - 5 * 86_400_000 });
    southCalls.length = 0;
    recordEveryRequest();
  });

  it('§15.12 the fixture is a local-only entry: kind local, the placeholder origin, an address on the warehouse network', async () => {
    expect((await entryOf(FID_LOCAL))?.server).toMatchObject({ kind: 'local', origin: LOCAL.origin, lan: LOCAL.lan });
    expect(isLocalOnlyOrigin(LOCAL.origin)).toBe(true);
  });

  it('§15.12 no call is made for it, to its placeholder origin or to its address on the warehouse network', async () => {
    await checkKeptFacilities(T0);
    expect(toLocal()).toEqual([]);
  });

  it('§15.12 nothing of it changes: still parked, never marked checked, its records, sign-in and settings all there', async () => {
    const before = await facilityLeft(LOCAL);
    const profileBefore = secure.get(parkedName('cached_user_profile', FID_LOCAL));
    await checkKeptFacilities(T0);
    expect(await entryOf(FID_LOCAL)).toMatchObject({ state: 'parked', checkedAt: null });
    expect(await facilityLeft(LOCAL)).toEqual(before);
    expect(before).toMatchObject({ copyKey: true, database: true, settings: true, indexEntry: true });
    expect(secure.get(parkedName('cached_user_profile', FID_LOCAL))).toBe(profileBefore);
  });

  it('§15.12 the other kept facilities are still checked: one call to South, none to the local one', async () => {
    await checkKeptFacilities(T0);
    expect(refreshCalls()).toHaveLength(1);
    expect((await entryOf(FID_SOUTH))?.checkedAt).toBe(T0);
    expect(asked.filter(url => url.endsWith('/rest/v1/rpc/refresh_jwt_token'))).toHaveLength(1);
    expect(toLocal()).toEqual([]);
  });

  it('§15.12 it is skipped even when the phone is on that facility\'s own network', async () => {
    jest.mocked(NetInfo.fetch).mockResolvedValue(onItsNetwork as never);
    await checkKeptFacilities(T0);
    expect(toLocal()).toEqual([]);
    expect((await entryOf(FID_LOCAL))?.checkedAt).toBeNull();
  });

  it('§15.12 it is skipped at every showing, not only the first: a later check still makes no call for it', async () => {
    await checkKeptFacilities(T0);
    await checkKeptFacilities(T0 + KEPT_CHECK_MIN_GAP_MS);
    await checkKeptFacilities(T0 + 3 * KEPT_CHECK_MIN_GAP_MS);
    expect(toLocal()).toEqual([]);
    expect(refreshCalls()).toHaveLength(3);
  });

  it('§15.12 a facility that would refuse is not erased by the check: its records wait for its next open or the 30 days', async () => {
    refresh.answer = 'rejected';
    await checkKeptFacilities(T0);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
    expect(await facilityLeft(LOCAL)).toMatchObject({ copyKey: true, database: true, settings: true, indexEntry: true });
  });

  it('§15.12 a phone that keeps only a local-only facility makes no call at all', async () => {
    await writeIndex((await readIndex())!.entries.filter(entry => entry.fid === FID_LOCAL));
    recordEveryRequest();
    await checkKeptFacilities(T0);
    expect(asked).toEqual([]);
  });
});
// Product's option A, the other half: a local-only kept facility is checked at its open when its network answers (the root's
// normal start renews the token over that network, and a refusal erases the records as for any facility), and opens from the
// kept copy when it does not. The 7 days signed in with no connection (WH-576, `OFFLINE_SIGNED_IN_LIMIT_MS`) are counted per
// facility from its own parked profile's confirmedAt: that rule and its constant are WH-576's contract, not this one's, so no
// test of the 7 days is written here. What this contract does state is tested above: an accepted check confirms the parked
// profile of that facility only ('§7 the parked profile is confirmed now ...').
// Section 15 answer 14: the check is called from `useKeptFacilitiesOnFocus` on "My facilities", after the sweep; its test is in
// src/tests/components/FacilitiesKeptNote.test.tsx. A refused kept session met at an open, with no check before it, is the
// existing first open (openFacility's Revoked tests): section 15 confirms no new case.
