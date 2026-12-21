import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import ConfigService from '@/services/configService';
import { HOME_WIFI, MOBILE_DATA, WIFI_UNKNOWN_SUBNET, onWarehouseWifi } from '@/tests/helpers/lanNetwork';
import {
  DAILY_CHECK_INTERVAL_MS,
  DAILY_CHECK_POLL_MS,
  DAILY_CHECK_START_DELAY_MS,
  RECHECK_INTERVAL_MS,
  checkLanNow,
  readLastLanCheck,
  runDailyLanCheckIfDue,
  startDailyLanCheck,
  subscribeLanCheck,
} from '../lanCheck';
import * as lanTransport from '../lanTransport';
import { getConnectionPath, noteNetworkState, resetLanTransport, setLanContext, transportFetch } from '../lanTransport';
import { searchLanNow } from '../lanSearch';
import { getActiveOperatorServer, saveOperatorServer, clearOperatorServer } from '../operatorServer';
import { installLanKey, removeLanKey, signingLan } from '@/tests/helpers/lanSigning';

jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, default: { fetch: jest.fn() } }));
jest.mock('@/services/configService', () => ({ __esModule: true, default: { getFullConfig: jest.fn(async () => null) } }));

const PUBLIC = 'https://warehouse.example.test';
const LAN = 'http://192.168.1.20:8080';
const originalFetch = global.fetch;
const key = `lan_check_v1:${PUBLIC}`;
let lanState: 'up' | 'down' | 'refused';
let publicUp: boolean;
let asked: string[];

const reply = (status: number, path: 'lan' | 'public', body: unknown = 'Hello') =>
  ({ ok: status < 400, status, headers: { get: () => path }, json: async () => body, clone: () => reply(status, path, body), body: null }) as unknown as Response;
const route = async (input: RequestInfo | URL): Promise<Response> => {
  const url = String(input);
  asked.push(url);
  if (url.startsWith(PUBLIC)) {
    if (!publicUp) throw new TypeError('Network request failed');
    return reply(200, 'public');
  }
  if (lanState === 'down') throw new TypeError('Network request failed');
  if (lanState === 'refused') return reply(403, 'lan', '<html>');
  return url.endsWith('/get-public-config') ? reply(200, 'lan', { success: true, data: { instanceId: 'instance-0001' } }) : reply(200, 'lan');
};
const net = (type: string, isConnected: boolean, isInternetReachable: boolean | null) =>
  jest.mocked(NetInfo.fetch).mockResolvedValue({ type, isConnected, isInternetReachable, details: null } as never);

beforeEach(async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-10-26T10:00:00Z'));
  lanState = 'up';
  publicUp = true;
  asked = [];
  await AsyncStorage.clear();
  resetLanTransport();
  setLanContext({ canonical: PUBLIC, lan: LAN, instanceId: 'instance-0001' });
  onWarehouseWifi();
  jest.mocked(ConfigService.getFullConfig).mockClear();
  net('wifi', true, true);
  global.fetch = jest.fn(signingLan(route, 'http://192.168.1.')) as unknown as typeof fetch;
  await installLanKey(PUBLIC, 'instance-0001'); // the session holds the warehouse network key (WH-133)
});
afterEach(() => {
  removeLanKey();
  resetLanTransport();
  jest.useRealTimers();
  global.fetch = originalFetch;
});

describe('checkLanNow', () => {
  it('asks the LAN address with no credential, and keeps the answer with its time and what asked', async () => {
    const answer = await checkLanNow('manual');
    expect(answer).toEqual({ at: Date.now(), address: LAN, outcome: 'reachable', ms: 0, trigger: 'manual' });
    expect(await readLastLanCheck()).toEqual(answer);
    // hello has no header; the identity question only the key id and a fresh challenge (WH-133), never a token.
    for (const [input, init] of jest.mocked(global.fetch).mock.calls) {
      if (String(input).endsWith('/hello')) expect(init?.headers).toBeUndefined();
      else expect(Object.keys(init?.headers as object).sort()).toEqual(['x-lan-challenge', 'x-lan-key-id']);
    }
  });

  it('asks nothing and keeps "no key" when the session holds no warehouse network key', async () => {
    removeLanKey();
    asked = [];
    expect(await checkLanNow('manual')).toMatchObject({ outcome: 'no-key' });
    expect(asked).toEqual([]);
  });

  it.each([
    ['down', 'unreachable'],
    ['refused', 'refused'],
  ] as const)('keeps a failure too: LAN %s is %s', async (state, outcome) => {
    lanState = state;
    expect(await checkLanNow('daily')).toMatchObject({ outcome, trigger: 'daily' });
    expect(await readLastLanCheck()).toMatchObject({ outcome });
  });

  it('says not-set, and keeps nothing, when the server offers no address', async () => {
    setLanContext({ canonical: PUBLIC, lan: null, instanceId: 'instance-0001' });
    expect(await checkLanNow()).toEqual({ outcome: 'not-set' });
    expect(await AsyncStorage.getItem(key)).toBeNull();
  });

  it('shares one question between callers who ask together', async () => {
    const [first, second] = await Promise.all([checkLanNow(), checkLanNow()]);
    expect(first).toBe(second);
    expect(asked.filter(url => url.endsWith('/hello'))).toHaveLength(1);
  });

  it('tells those who listen', async () => {
    const listener = jest.fn();
    const stop = subscribeLanCheck(listener);
    await checkLanNow();
    stop();
    await checkLanNow();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('still returns the answer when it cannot be kept', async () => {
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('storage full'));
    expect(await checkLanNow()).toMatchObject({ outcome: 'reachable' });
  });

  it('drops an answer about a facility or address that is no longer selected', async () => {
    const pending = checkLanNow();
    setLanContext({ canonical: PUBLIC, lan: 'http://192.168.1.77:8080', instanceId: 'instance-0001' });
    await pending;
    expect(await AsyncStorage.getItem(key)).toBeNull();
  });

  it('runs the Wi-Fi search when the saved address fails with unreachable, saves the proven address, and finishes reachable', async () => {
    const MOVED = 'http://192.168.1.22:8080';
    const originalCurrentState = AppState.currentState;
    AppState.currentState = 'active';
    try {
      await clearOperatorServer();
      await saveOperatorServer({ origin: PUBLIC, instanceId: 'instance-0001', displayName: 'North', companyName: 'North Cold', lan: LAN }, false);
      publicUp = false;
      net('wifi', true, false);
      global.fetch = jest.fn(
        signingLan(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
          if (url.startsWith(MOVED)) {
            return url.endsWith('/get-public-config')
              ? reply(200, 'lan', { success: true, data: { instanceId: 'instance-0001' } })
              : reply(200, 'lan');
          }
          throw new TypeError('Network request failed');
        }, MOVED)
      ) as unknown as typeof fetch;

      const answer = await checkLanNow('manual');
      expect(answer).toMatchObject({ address: MOVED, outcome: 'reachable', trigger: 'manual' });
      expect(getActiveOperatorServer()?.lan).toBe(MOVED);
      expect(getActiveOperatorServer()?.lanFound).toBe(true);
      expect(await readLastLanCheck()).toMatchObject({ address: MOVED, outcome: 'reachable' });
    } finally {
      AppState.currentState = originalCurrentState;
      await clearOperatorServer();
    }
  });

  it('runs the Wi-Fi search when the saved address returns wrong-server, and reports failure without saving if nothing is found', async () => {
    const originalCurrentState = AppState.currentState;
    AppState.currentState = 'active';
    try {
      await clearOperatorServer();
      await saveOperatorServer({ origin: PUBLIC, instanceId: 'instance-0001', displayName: 'North', companyName: 'North Cold', lan: LAN }, false);
      publicUp = false;
      net('wifi', true, false);
      global.fetch = jest.fn(
        signingLan(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
          if (url.startsWith(LAN)) {
            return url.endsWith('/get-public-config')
              ? reply(200, 'lan', { success: true, data: { instanceId: 'instance-other' } })
              : reply(200, 'lan');
          }
          throw new TypeError('Network request failed');
        }, LAN)
      ) as unknown as typeof fetch;

      const answer = await checkLanNow('manual');
      expect(answer).toMatchObject({ address: LAN, outcome: 'wrong-server', trigger: 'manual' });
      expect(getActiveOperatorServer()?.lan).toBe(LAN);
      expect(getActiveOperatorServer()?.lanFound).toBeUndefined();
    } finally {
      AppState.currentState = originalCurrentState;
      await clearOperatorServer();
    }
  });

  it('does not invoke the Wi-Fi search when a non-manual (daily) check fails', async () => {
    const MOVED = 'http://192.168.1.22:8080';
    const originalCurrentState = AppState.currentState;
    AppState.currentState = 'active';
    try {
      await clearOperatorServer();
      await saveOperatorServer({ origin: PUBLIC, instanceId: 'instance-0001', displayName: 'North', companyName: 'North Cold', lan: LAN }, false);
      publicUp = false;
      net('wifi', true, false);
      const requested: string[] = [];
      global.fetch = jest.fn(
        signingLan(async (input: RequestInfo | URL) => {
          const url = String(input);
          requested.push(url);
          if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
          if (url.startsWith(MOVED)) {
            return url.endsWith('/get-public-config')
              ? reply(200, 'lan', { success: true, data: { instanceId: 'instance-0001' } })
              : reply(200, 'lan');
          }
          throw new TypeError('Network request failed');
        }, MOVED)
      ) as unknown as typeof fetch;

      const answer = await checkLanNow('daily');
      expect(answer).toMatchObject({ address: LAN, outcome: 'unreachable', trigger: 'daily' });
      expect(requested.some(url => url.startsWith(MOVED))).toBe(false);
      expect(getActiveOperatorServer()?.lan).toBe(LAN);
      expect(getActiveOperatorServer()?.lanFound).toBeUndefined();
    } finally {
      AppState.currentState = originalCurrentState;
      await clearOperatorServer();
    }
  });

  it('on the LAN path, checkLanNow("manual") searches and finds a moved server while daily does not and a reachable saved address skips searching', async () => {
    const MOVED = 'http://192.168.1.23:8080';
    const originalCurrentState = AppState.currentState;
    AppState.currentState = 'active';
    try {
      await clearOperatorServer();
      await saveOperatorServer({ origin: PUBLIC, instanceId: 'instance-0001', displayName: 'North', companyName: 'North Cold', lan: LAN }, false);
      publicUp = false;
      net('wifi', true, false);
      let lanMoved = false;
      const requested: string[] = [];
      global.fetch = jest.fn(
        signingLan(async (input: RequestInfo | URL) => {
          const url = String(input);
          requested.push(url);
          if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
          if (!lanMoved && url.startsWith(LAN)) {
            return url.endsWith('/get-public-config')
              ? reply(200, 'lan', { success: true, data: { instanceId: 'instance-0001' } })
              : reply(200, 'lan');
          }
          if (lanMoved && url.startsWith(MOVED)) {
            return url.endsWith('/get-public-config')
              ? reply(200, 'lan', { success: true, data: { instanceId: 'instance-0001' } })
              : reply(200, 'lan');
          }
          throw new TypeError('Network request failed');
        }, 'http://192.168.1.')
      ) as unknown as typeof fetch;

      await transportFetch(`${PUBLIC}/rest/v1/items`, undefined, { read: true });
      expect(getConnectionPath()).toBe('lan');

      // When the saved address is still reachable on the LAN path, no search runs.
      requested.length = 0;
      const okAnswer = await checkLanNow('manual');
      expect(okAnswer).toMatchObject({ address: LAN, outcome: 'reachable', trigger: 'manual' });
      expect(requested.some(url => url.startsWith(MOVED))).toBe(false);

      // Move server: daily check still does not search.
      lanMoved = true;
      requested.length = 0;
      const dailyAnswer = await checkLanNow('daily');
      expect(dailyAnswer).toMatchObject({ address: LAN, outcome: 'unreachable', trigger: 'daily' });
      expect(requested.some(url => url.startsWith(MOVED))).toBe(false);

      // Manual check passes manual = true and discovers MOVED even while on the LAN path.
      const manualAnswer = await checkLanNow('manual');
      expect(manualAnswer).toMatchObject({ address: MOVED, outcome: 'reachable', trigger: 'manual' });
      expect(getActiveOperatorServer()?.lan).toBe(MOVED);
      expect(getActiveOperatorServer()?.lanFound).toBe(true);
      expect(await readLastLanCheck()).toMatchObject({ address: MOVED, outcome: 'reachable', trigger: 'manual' });
    } finally {
      AppState.currentState = originalCurrentState;
      await clearOperatorServer();
    }
  });

  it('on the LAN path, checkLanNow("manual") refuses to search when probePublic() answers 200', async () => {
    const originalCurrentState = AppState.currentState;
    AppState.currentState = 'active';
    try {
      await clearOperatorServer();
      await saveOperatorServer({ origin: PUBLIC, instanceId: 'instance-0001', displayName: 'North', companyName: 'North Cold', lan: LAN }, false);
      publicUp = false;
      net('wifi', true, false);
      let lanDown = false;
      const requested: string[] = [];
      global.fetch = jest.fn(
        signingLan(async (input: RequestInfo | URL) => {
          const url = String(input);
          requested.push(url);
          if (url.startsWith(PUBLIC)) {
            if (!publicUp) throw new TypeError('Network request failed');
            return reply(200, 'public');
          }
          if (!lanDown && url.startsWith(LAN)) {
            return url.endsWith('/get-public-config')
              ? reply(200, 'lan', { success: true, data: { instanceId: 'instance-0001' } })
              : reply(200, 'lan');
          }
          throw new TypeError('Network request failed');
        }, LAN)
      ) as unknown as typeof fetch;

      await transportFetch(`${PUBLIC}/rest/v1/items`, undefined, { read: true });
      expect(getConnectionPath()).toBe('lan');

      // Now LAN stops answering while public answers 200: checkLanNow('manual') must NOT sweep /24.
      lanDown = true;
      publicUp = true;
      requested.length = 0;
      const answer = await checkLanNow('manual');
      expect(answer).toMatchObject({ address: LAN, outcome: 'unreachable', trigger: 'manual' });
      const otherLanHellos = requested.filter(
        url => url.startsWith('http://192.168.1.') && !url.startsWith(LAN) && url.endsWith('/functions/v1/hello')
      );
      expect(otherLanHellos).toEqual([]);
    } finally {
      AppState.currentState = originalCurrentState;
      await clearOperatorServer();
    }
  });
});

describe('checkLanNow on a network that cannot hold the address (review H1, L5)', () => {
  it.each([
    ['another Wi-Fi in another range', HOME_WIFI],
    ['mobile data', MOBILE_DATA],
  ])('%s: nothing is asked and nothing is kept (it says nothing about the address)', async (_name, network) => {
    await checkLanNow('manual');
    const reachable = await readLastLanCheck();
    noteNetworkState(network);
    asked = [];
    expect(await checkLanNow('manual')).toEqual({ outcome: 'other-network' });
    expect(asked).toEqual([]);
    // The earlier good record stays.
    expect(await readLastLanCheck()).toEqual(reachable);
  });
});

describe('checkLanNow when the phone cannot read its Wi-Fi address', () => {
  it('says so, asks nothing and keeps nothing; the daily check does not run', async () => {
    noteNetworkState(WIFI_UNKNOWN_SUBNET);
    expect(await checkLanNow('manual')).toEqual({ outcome: 'network-unknown' });
    expect(asked).toEqual([]);
    expect(await AsyncStorage.getItem(key)).toBeNull();
    expect(await runDailyLanCheckIfDue()).toBeNull();
  });
});

describe('readLastLanCheck', () => {
  it('shows only a record of the address in use, with a known outcome and time', async () => {
    const good = { at: Date.now(), address: LAN, outcome: 'reachable', ms: 5, trigger: 'manual' };
    await AsyncStorage.setItem(key, JSON.stringify(good));
    expect(await readLastLanCheck()).toEqual(good);
    for (const bad of [{ ...good, address: 'http://192.168.1.77:8080' }, { ...good, outcome: 'fine' }, { ...good, at: 'now' }, { ...good, trigger: 'x' }, 'text', null]) {
      await AsyncStorage.setItem(key, JSON.stringify(bad));
      expect(await readLastLanCheck()).toBeNull();
    }
    await AsyncStorage.setItem(key, '{not json');
    expect(await readLastLanCheck()).toBeNull();
  });
});

describe('the daily check', () => {
  it('runs when it was never made, the phone is on Wi-Fi and the internet reaches the server', async () => {
    expect(await runDailyLanCheckIfDue()).toMatchObject({ outcome: 'reachable', trigger: 'daily' });
    expect(await readLastLanCheck()).toMatchObject({ trigger: 'daily' });
  });

  it('waits a day after the last check, then runs', async () => {
    await checkLanNow('manual');
    asked = [];
    expect(await runDailyLanCheckIfDue(Date.now() + DAILY_CHECK_INTERVAL_MS - 1000)).toBeNull();
    expect(asked).toEqual([]);
    jest.setSystemTime(Date.now() + DAILY_CHECK_INTERVAL_MS + 1000);
    expect(await runDailyLanCheckIfDue()).toMatchObject({ trigger: 'daily' });
  });

  it('asks again at once when the record of the last check is from the future (a wrong clock)', async () => {
    await AsyncStorage.setItem(key, JSON.stringify({ at: Date.now() + 5 * DAILY_CHECK_INTERVAL_MS, address: LAN, outcome: 'reachable', ms: 1, trigger: 'daily' }));
    expect(await runDailyLanCheckIfDue()).not.toBeNull();
  });

  it('asks again when the address is not the one last checked', async () => {
    await checkLanNow('manual');
    setLanContext({ canonical: PUBLIC, lan: 'http://192.168.1.77:8080', instanceId: 'instance-0001' });
    expect(await runDailyLanCheckIfDue()).toMatchObject({ address: 'http://192.168.1.77:8080' });
  });

  it.each([
    ['on mobile data', () => net('cellular', true, true)],
    ['with no connection', () => net('none', false, false)],
    ['with the internet not reaching the server', () => net('wifi', true, false)],
    ['while that is still being found out', () => net('wifi', true, null)],
  ])('does not run %s', async (_name, arrange) => {
    arrange();
    expect(await runDailyLanCheckIfDue()).toBeNull();
    expect(asked).toEqual([]);
  });

  it('does not run when NetInfo cannot be read', async () => {
    jest.mocked(NetInfo.fetch).mockRejectedValue(new Error('no native module'));
    expect(await runDailyLanCheckIfDue()).toBeNull();
  });

  it('does not run during an outage, when the warehouse network is already in use', async () => {
    publicUp = false;
    await transportFetch(`${PUBLIC}/rest/v1/items`, undefined, { read: true });
    asked = [];
    expect(await runDailyLanCheckIfDue()).toBeNull();
    expect(asked).toEqual([]);
  });

  it('does not run when the server offers no address', async () => {
    setLanContext({ canonical: PUBLIC, lan: null, instanceId: 'instance-0001' });
    expect(await runDailyLanCheckIfDue()).toBeNull();
  });
});

describe('the daily check on a network that cannot hold the address, and its repeats (review L5)', () => {
  it.each([
    ['at home, in another range', HOME_WIFI],
    ['on mobile data', MOBILE_DATA],
  ])('does not run %s, and records nothing', async (_name, network) => {
    noteNetworkState(network);
    expect(await runDailyLanCheckIfDue()).toBeNull();
    expect(asked).toEqual([]);
    expect(await AsyncStorage.getItem(key)).toBeNull();
  });

  it('repeats after RECHECK_INTERVAL_MS while the last answer was not reachable, and a day after a reachable one', async () => {
    lanState = 'down';
    expect(await runDailyLanCheckIfDue()).toMatchObject({ outcome: 'unreachable' });
    lanState = 'up';
    asked = [];
    expect(await runDailyLanCheckIfDue(Date.now() + RECHECK_INTERVAL_MS - 1000)).toBeNull();
    expect(asked).toEqual([]);
    jest.setSystemTime(Date.now() + RECHECK_INTERVAL_MS + 1000);
    expect(await runDailyLanCheckIfDue()).toMatchObject({ outcome: 'reachable' });
    // Reachable now: the next look waits a day.
    asked = [];
    jest.setSystemTime(Date.now() + RECHECK_INTERVAL_MS + 1000);
    expect(await runDailyLanCheckIfDue()).toBeNull();
    expect(asked).toEqual([]);
  });

  it('repeats after a refused answer and after another device answered, too', async () => {
    lanState = 'refused';
    await runDailyLanCheckIfDue();
    jest.setSystemTime(Date.now() + RECHECK_INTERVAL_MS + 1000);
    lanState = 'up';
    expect(await runDailyLanCheckIfDue()).toMatchObject({ outcome: 'reachable' });
  });

  it('asks the server for its configuration first, so a changed address is the one checked', async () => {
    jest.mocked(ConfigService.getFullConfig).mockImplementationOnce(async () => {
      setLanContext({ canonical: PUBLIC, lan: 'http://192.168.1.77:8080', instanceId: 'instance-0001' });
      return null;
    });
    const answer = await runDailyLanCheckIfDue();
    expect(ConfigService.getFullConfig).toHaveBeenCalledTimes(1);
    expect(answer).toMatchObject({ address: 'http://192.168.1.77:8080', outcome: 'reachable' });
    expect(asked.every(url => !url.startsWith(LAN))).toBe(true);
  });

  it('still checks when the configuration cannot be had', async () => {
    jest.mocked(ConfigService.getFullConfig).mockRejectedValueOnce(new Error('offline'));
    expect(await runDailyLanCheckIfDue()).toMatchObject({ outcome: 'reachable' });
  });

  it('does not ask for the configuration when no check is due', async () => {
    await checkLanNow('manual');
    jest.mocked(ConfigService.getFullConfig).mockClear();
    expect(await runDailyLanCheckIfDue()).toBeNull();
    expect(ConfigService.getFullConfig).not.toHaveBeenCalled();
  });
});

describe('startDailyLanCheck', () => {
  let appStateListener: (state: string) => void;
  const remove = jest.fn();
  let stop: (() => void) | undefined;
  const lanChecks = () => asked.filter(url => url.endsWith('/hello') && url.startsWith(LAN)).length;

  beforeEach(() => {
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: string) => void) => {
      appStateListener = listener;
      return { remove };
    }) as never);
  });
  afterEach(() => {
    stop?.();
    stop = undefined;
    remove.mockClear();
    jest.restoreAllMocks();
  });

  it('looks a little after the start, and that is the day\'s check', async () => {
    stop = startDailyLanCheck();
    await jest.advanceTimersByTimeAsync(DAILY_CHECK_START_DELAY_MS - 1);
    expect(lanChecks()).toBe(0);
    await jest.advanceTimersByTimeAsync(1);
    expect(lanChecks()).toBe(1);
    expect(await readLastLanCheck()).toMatchObject({ trigger: 'daily' });
  });

  it('looks every 15 minutes and on every return to the foreground, and asks only when a check is due', async () => {
    stop = startDailyLanCheck();
    await jest.advanceTimersByTimeAsync(DAILY_CHECK_START_DELAY_MS);
    expect(lanChecks()).toBe(1);
    await jest.advanceTimersByTimeAsync(DAILY_CHECK_POLL_MS * 5);
    appStateListener('background');
    appStateListener('active');
    await jest.advanceTimersByTimeAsync(0);
    expect(lanChecks()).toBe(1);
    await jest.advanceTimersByTimeAsync(DAILY_CHECK_INTERVAL_MS);
    expect(lanChecks()).toBe(2);
  });

  it('repeats a check that failed about an hour later, by itself', async () => {
    lanState = 'down';
    stop = startDailyLanCheck();
    await jest.advanceTimersByTimeAsync(DAILY_CHECK_START_DELAY_MS);
    expect(lanChecks()).toBe(1);
    expect(await readLastLanCheck()).toMatchObject({ outcome: 'unreachable' });
    lanState = 'up';
    await jest.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS - 60 * 1000);
    expect(lanChecks()).toBe(1);
    await jest.advanceTimersByTimeAsync(DAILY_CHECK_POLL_MS + 60 * 1000);
    expect(lanChecks()).toBe(2);
    expect(await readLastLanCheck()).toMatchObject({ outcome: 'reachable' });
    // Reachable now: the next look waits a day.
    await jest.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS + DAILY_CHECK_POLL_MS * 2);
    expect(lanChecks()).toBe(2);
  });

  it('looks when the address arrives after the start (the first sign-in on this phone)', async () => {
    setLanContext({ canonical: PUBLIC, lan: null, instanceId: 'instance-0001' });
    stop = startDailyLanCheck();
    expect(lanChecks()).toBe(0);
    setLanContext({ canonical: PUBLIC, lan: LAN, instanceId: 'instance-0001' });
    await jest.advanceTimersByTimeAsync(0);
    expect(lanChecks()).toBe(1);
  });

  it('is one at a time, and stops completely', async () => {
    stop = startDailyLanCheck();
    expect(startDailyLanCheck()).toBe(stop);
    stop();
    stop = undefined;
    expect(remove).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(DAILY_CHECK_START_DELAY_MS + DAILY_CHECK_POLL_MS);
    expect(lanChecks()).toBe(0);
  });

  it('calls noteAppForeground only when AppState becomes active (not background or inactive)', () => {
    const spy = jest.spyOn(lanTransport, 'noteAppForeground');
    stop = startDailyLanCheck();
    appStateListener('background');
    appStateListener('inactive');
    expect(spy).not.toHaveBeenCalled();
    appStateListener('active');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('persists a found record from subscribeLanFound, notifies subscribeLanCheck, and unsubscribes on stop()', async () => {
    const MOVED = 'http://192.168.1.24:8080';
    const originalCurrentState = AppState.currentState;
    AppState.currentState = 'active';
    const checkListener = jest.fn();
    const stopCheckListener = subscribeLanCheck(checkListener);
    try {
      await clearOperatorServer();
      await saveOperatorServer({ origin: PUBLIC, instanceId: 'instance-0001', displayName: 'North', companyName: 'North Cold', lan: LAN }, false);
      publicUp = false;
      net('wifi', true, false);
      global.fetch = jest.fn(
        signingLan(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
          if (url.startsWith(MOVED)) {
            return url.endsWith('/get-public-config')
              ? reply(200, 'lan', { success: true, data: { instanceId: 'instance-0001' } })
              : reply(200, 'lan');
          }
          throw new TypeError('Network request failed');
        }, MOVED)
      ) as unknown as typeof fetch;

      stop = startDailyLanCheck();
      expect(await searchLanNow(true)).toEqual({ found: MOVED });
      await jest.advanceTimersByTimeAsync(0);

      expect(await readLastLanCheck()).toMatchObject({
        address: MOVED,
        outcome: 'reachable',
        trigger: 'found',
      });
      expect(checkListener).toHaveBeenCalledTimes(1);

      // Stopping removes the subscribeLanFound subscription.
      stop();
      stop = undefined;
      checkListener.mockClear();
      await saveOperatorServer({ origin: PUBLIC, instanceId: 'instance-0001', displayName: 'North', companyName: 'North Cold', lan: LAN }, false);
      expect(await searchLanNow(true)).toEqual({ found: MOVED });
      await jest.advanceTimersByTimeAsync(0);
      expect(checkListener).not.toHaveBeenCalled();
    } finally {
      stopCheckListener();
      AppState.currentState = originalCurrentState;
      await clearOperatorServer();
    }
  });
});
