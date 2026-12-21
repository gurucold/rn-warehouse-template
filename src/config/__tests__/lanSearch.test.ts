/**
 * WH-700 (A4): looking for a moved server on the phone's own Wi-Fi.
 * Covers wire-safety (criterion 15), saving only after WH-133 proof (criteria 6 & 15),
 * search conditions, cancellation, back-off/foreground resume, ordering, and batching.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, type AppStateStatus } from 'react-native';
import {
  SEARCH_BACKOFF_FIRST_MS,
  SEARCH_BACKOFF_MAX_MS,
  SEARCH_BATCH_SIZE,
  noteLanSearchAppState,
  searchLanNow,
  startLanSearch,
} from '../lanSearch';
import {
  getConnectionPath,
  noteNetworkState,
  notePublicReachable,
  resetLanTransport,
  setLanContext,
  transportFetch,
} from '../lanTransport';
import {
  clearOperatorServer,
  getActiveOperatorServer,
  recordServerLanAddress,
  saveOperatorServer,
} from '../operatorServer';
import { MOBILE_DATA, NO_NETWORK, WAREHOUSE_WIFI, onWarehouseWifi } from '@/tests/helpers/lanNetwork';
import { installLanKey, removeLanKey, signingLan } from '@/tests/helpers/lanSigning';

const PUBLIC = 'https://warehouse.example.test';
const OLD_LAN = 'http://192.168.1.20:8080';
const MOVED_LAN = 'http://192.168.1.21:8080';
const INSTANCE_ID = 'instance-wh700';
const SERVER = {
  origin: PUBLIC,
  instanceId: INSTANCE_ID,
  displayName: 'North',
  companyName: 'North Cold Store',
  lan: OLD_LAN,
};

const originalFetch = global.fetch;
const originalAppState = AppState.currentState;

const makeResponse = (status: number, pathHeader: string | null, body: unknown = 'Hello') =>
  ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'x-warehouse-path' ? pathHeader : null) },
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    clone: () => makeResponse(status, pathHeader, body),
    body: null,
  }) as unknown as Response;

const appStateListeners = new Set<(state: AppStateStatus) => void>();

function emitAppState(next: AppStateStatus) {
  AppState.currentState = next;
  for (const listener of [...appStateListeners]) listener(next);
  noteLanSearchAppState(next);
}

beforeEach(async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-21T10:00:00Z'));
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: AppStateStatus) => void) => {
    appStateListeners.add(listener);
    return {
      remove: () => {
        appStateListeners.delete(listener);
      },
    };
  }) as never);
  await AsyncStorage.clear();
  resetLanTransport();
  await clearOperatorServer();
  await saveOperatorServer(SERVER, false);
  onWarehouseWifi();
  await installLanKey(PUBLIC, INSTANCE_ID);
});

afterEach(async () => {
  appStateListeners.clear();
  removeLanKey();
  resetLanTransport();
  await clearOperatorServer();
  AppState.currentState = originalAppState;
  global.fetch = originalFetch;
  jest.useRealTimers();
});

describe('wire safety (criterion 15)', () => {
  it('sends bare GET hello with credentials omit, empty User-Agent, no redirect and no secret headers; sends WH-133 proof only after X-Warehouse-Path: lan', async () => {
    const OTHER_200 = 'http://192.168.1.19:8080';
    const OTHER_404 = 'http://192.168.1.18:8080';
    const TIMEOUT_HOST = 'http://192.168.1.22:8080';
    const calls: Array<{ url: string; init?: RequestInit }> = [];

    const route = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      calls.push({ url, init });
      if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
      if (url.startsWith(TIMEOUT_HOST)) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      if (url.startsWith(OTHER_404)) return makeResponse(404, 'lan', 'Not found');
      if (url.startsWith(OTHER_200)) return makeResponse(200, null, 'Other device');
      if (url.startsWith(MOVED_LAN)) {
        return url.endsWith('/get-public-config')
          ? makeResponse(200, 'lan', { success: true, data: { instanceId: INSTANCE_ID } })
          : makeResponse(200, 'lan', 'Hello');
      }
      throw new TypeError('Network request failed');
    };

    global.fetch = jest.fn(signingLan(route, MOVED_LAN)) as unknown as typeof fetch;

    const search = searchLanNow(true);
    await jest.advanceTimersByTimeAsync(2000);
    const outcome = await search;
    expect(outcome).toEqual({ found: MOVED_LAN });

    // Every bare hello call carries exact safe options and nothing identifying.
    // The first call to each searched host (including MOVED_LAN before proveFoundLan) is the bare hello.
    const seenBareHosts = new Set<string>();
    const pureBare = calls.filter(c => {
      if (!c.url.startsWith('http://192.168.1.') || !c.url.endsWith('/functions/v1/hello')) return false;
      if (seenBareHosts.has(c.url)) return false;
      seenBareHosts.add(c.url);
      return true;
    });
    expect(pureBare.length).toBeGreaterThan(0);
    expect(seenBareHosts.has(`${MOVED_LAN}/functions/v1/hello`)).toBe(true);
    for (const call of pureBare) {
      expect(call.url).toMatch(/^http:\/\/192\.168\.1\.\d+:8080\/functions\/v1\/hello$/);
      expect(call.init?.method).toBe('GET');
      expect(call.init?.credentials).toBe('omit');
      expect(call.init?.redirect).toBe('manual');
      const headers = (call.init?.headers ?? {}) as Record<string, string>;
      expect(headers).toEqual({ 'User-Agent': '' });
      const lowerKeys = Object.keys(headers).map(k => k.toLowerCase());
      expect(lowerKeys).not.toContain('x-lan-key-id');
      expect(lowerKeys).not.toContain('x-lan-challenge');
      expect(lowerKeys).not.toContain('authorization');
      expect(lowerKeys).not.toContain('cookie');
    }

    // Proof headers (x-lan-key-id / x-lan-challenge) go ONLY to MOVED_LAN, never to hosts that failed, timed out, 404'd, or omitted X-Warehouse-Path: lan.
    const proofCalls = calls.filter(c => {
      const headers = (c.init?.headers ?? {}) as Record<string, string>;
      return Object.keys(headers).some(k => {
        const lower = k.toLowerCase();
        return lower === 'x-lan-key-id' || lower === 'x-lan-challenge';
      });
    });
    expect(proofCalls.length).toBeGreaterThan(0);
    for (const call of proofCalls) {
      expect(call.url.startsWith(MOVED_LAN)).toBe(true);
    }
    expect(proofCalls.some(c => c.url.startsWith(OTHER_200))).toBe(false);
    expect(proofCalls.some(c => c.url.startsWith(OTHER_404))).toBe(false);
    expect(proofCalls.some(c => c.url.startsWith(TIMEOUT_HOST))).toBe(false);
  });
});

describe('save only after WH-133 proof (criteria 6 & 15)', () => {
  it('does not save an impostor answering X-Warehouse-Path: lan without a valid WH-133 proof', async () => {
    const IMPOSTOR = 'http://192.168.1.19:8080';
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
      if (url.startsWith(IMPOSTOR)) {
        // Answers X-Warehouse-Path: lan but unsigned (no x-lan-proof).
        return url.endsWith('/get-public-config')
          ? makeResponse(200, 'lan', { success: true, data: { instanceId: INSTANCE_ID } })
          : makeResponse(200, 'lan', 'Hello');
      }
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;

    const outcome = await searchLanNow(true);
    expect(outcome).toEqual({ found: null, why: 'nothing' });
    expect(getActiveOperatorServer()?.lan).toBe(OLD_LAN);
    expect(getActiveOperatorServer()?.lanFound).toBeUndefined();
    expect(getConnectionPath()).toBe('public');
  });

  it('saves a proven server with lanFound: true, replaces a typed address, switches transport to lan, and drops lanFound when server sends a new address', async () => {
    await saveOperatorServer(
      { ...SERVER, lanTyped: { address: 'http://192.168.1.35:8080', serverValue: OLD_LAN } },
      false
    );
    const route = async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
      if (url.startsWith(MOVED_LAN)) {
        return url.endsWith('/get-public-config')
          ? makeResponse(200, 'lan', { success: true, data: { instanceId: INSTANCE_ID } })
          : makeResponse(200, 'lan', 'Hello');
      }
      throw new TypeError('Network request failed');
    };
    global.fetch = jest.fn(signingLan(route, MOVED_LAN)) as unknown as typeof fetch;

    const outcome = await searchLanNow(true);
    await Promise.resolve();
    await jest.advanceTimersByTimeAsync(100);

    expect(outcome).toEqual({ found: MOVED_LAN });
    expect(getActiveOperatorServer()?.lan).toBe(MOVED_LAN);
    expect(getActiveOperatorServer()?.lanFound).toBe(true);
    expect(getActiveOperatorServer()?.lanTyped).toBeUndefined();
    expect(getConnectionPath()).toBe('lan');

    // When the server sends its own address later, lanFound is cleared.
    await recordServerLanAddress(PUBLIC, 'http://192.168.1.40:8080');
    expect(getActiveOperatorServer()?.lan).toBe('http://192.168.1.40:8080');
    expect(getActiveOperatorServer()?.lanFound).toBeUndefined();
  });
});

describe('search conditions', () => {
  beforeEach(() => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith(PUBLIC)) return makeResponse(200, 'public', 'Hello');
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;
  });

  it('refuses when the public address answers', async () => {
    expect(await searchLanNow(true)).toEqual({ found: null, why: 'not-wanted' });
  });

  it.each([
    ['cellular', MOBILE_DATA],
    ['offline', NO_NETWORK],
    ['non-private IPv4', { connected: true, type: 'wifi', ipAddress: '8.8.8.8', subnet: '255.255.255.0' } as const],
  ])('refuses on %s', async (_label, snapshot) => {
    noteNetworkState(snapshot);
    expect(await searchLanNow(true)).toEqual({ found: null, why: 'not-wanted' });
  });

  it('refuses without a LAN key', async () => {
    removeLanKey();
    expect(await searchLanNow(true)).toEqual({ found: null, why: 'not-wanted' });
  });

  it('refuses when AppState is not active', async () => {
    AppState.currentState = 'background';
    expect(await searchLanNow(true)).toEqual({ found: null, why: 'not-wanted' });
  });

  it('refuses when already on lan path for a non-localOnly facility', async () => {
    global.fetch = jest.fn(
      signingLan(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
        if (url.startsWith(OLD_LAN)) {
          return url.endsWith('/get-public-config')
            ? makeResponse(200, 'lan', { success: true, data: { instanceId: INSTANCE_ID } })
            : makeResponse(200, 'lan', 'Hello');
        }
        throw new TypeError('Network request failed');
      }, OLD_LAN)
    ) as unknown as typeof fetch;
    await transportFetch(`${PUBLIC}/rest/v1/items`, undefined, { read: true });
    expect(getConnectionPath()).toBe('lan');
    expect(await searchLanNow(true)).toEqual({ found: null, why: 'not-wanted' });
  });
});

describe('cancellation', () => {
  it('aborts in-flight probes and returns cancelled when AppState moves to background', async () => {
    let abortedCount = 0;
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith(PUBLIC)) return Promise.reject(new TypeError('Network request failed'));
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          abortedCount += 1;
          reject(new Error('aborted'));
        });
      });
    }) as unknown as typeof fetch;

    const pending = searchLanNow(true);
    await jest.advanceTimersByTimeAsync(10);
    emitAppState('background');
    const outcome = await pending;
    expect(outcome).toEqual({ found: null, why: 'cancelled' });
    expect(abortedCount).toBeGreaterThan(0);
    expect(getActiveOperatorServer()?.lan).toBe(OLD_LAN);
  });

  it('returns cancelled without saving when search epoch changes mid-search', async () => {
    let seenLan = 0;
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
      seenLan += 1;
      if (seenLan === 1) {
        // Public returning bumps searchEpoch.
        notePublicReachable();
      }
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;

    const outcome = await searchLanNow(true);
    expect(outcome).toEqual({ found: null, why: 'cancelled' });
    expect(getActiveOperatorServer()?.lan).toBe(OLD_LAN);
  });
});

describe('back-off and foreground resume', () => {
  it('backs off 30 s doubling up to 5 min, pauses in background, resumes on active, and resets on new epoch', async () => {
    let searchStarts = 0;
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
      if (url.endsWith('/192.168.1.19:8080/functions/v1/hello')) searchStarts += 1;
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;

    const stop = startLanSearch();
    const triggerAutomaticSearch = async () => {
      await transportFetch(`${PUBLIC}/rest/v1/items`, undefined, { read: true }).catch(() => undefined);
      await jest.advanceTimersByTimeAsync(0);
    };

    try {
      // First automatic search fails -> schedules retry in SEARCH_BACKOFF_FIRST_MS (30 s)
      await triggerAutomaticSearch();
      expect(searchStarts).toBe(1);

      await jest.advanceTimersByTimeAsync(SEARCH_BACKOFF_FIRST_MS - 1);
      expect(searchStarts).toBe(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(searchStarts).toBe(2);

      // Next retry waits 60 s
      await jest.advanceTimersByTimeAsync(SEARCH_BACKOFF_FIRST_MS * 2 - 1);
      expect(searchStarts).toBe(2);
      await jest.advanceTimersByTimeAsync(1);
      expect(searchStarts).toBe(3);

      // 120 s
      await jest.advanceTimersByTimeAsync(SEARCH_BACKOFF_FIRST_MS * 4);
      expect(searchStarts).toBe(4);

      // 240 s
      await jest.advanceTimersByTimeAsync(SEARCH_BACKOFF_FIRST_MS * 8);
      expect(searchStarts).toBe(5);

      // Capped at SEARCH_BACKOFF_MAX_MS (300 s = 5 min)
      await jest.advanceTimersByTimeAsync(SEARCH_BACKOFF_MAX_MS - 1);
      expect(searchStarts).toBe(5);
      await jest.advanceTimersByTimeAsync(1);
      expect(searchStarts).toBe(6);

      // Going to background stops the retry timer.
      emitAppState('background');
      await jest.advanceTimersByTimeAsync(SEARCH_BACKOFF_MAX_MS * 2);
      expect(searchStarts).toBe(6);

      // Returning to active resumes the pending retry immediately (since nextAt has passed).
      emitAppState('active');
      await jest.advanceTimersByTimeAsync(0);
      expect(searchStarts).toBe(7);

      // Bumping search epoch (new network) resets back-off so the next failure searches right away.
      noteNetworkState({ ...WAREHOUSE_WIFI, ipAddress: '192.168.1.60' });
      await triggerAutomaticSearch();
      expect(searchStarts).toBe(8);
      await searchLanNow(true);
    } finally {
      stop();
    }
  });
});

describe('ordering and batching', () => {
  it('probes nearest-to-old-host first and sends at most SEARCH_BATCH_SIZE concurrent bare hellos', async () => {
    const probedOrder: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
      probedOrder.push(url);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;

    const outcome = await searchLanNow(true);
    expect(outcome).toEqual({ found: null, why: 'nothing' });
    expect(maxInFlight).toBeLessThanOrEqual(SEARCH_BATCH_SIZE);
    expect(maxInFlight).toBe(SEARCH_BATCH_SIZE);
    // Old host is .20; nearest first with ascending tiebreak: .19, .21, .18, .22
    expect(probedOrder.slice(0, 4)).toEqual([
      'http://192.168.1.19:8080/functions/v1/hello',
      'http://192.168.1.21:8080/functions/v1/hello',
      'http://192.168.1.18:8080/functions/v1/hello',
      'http://192.168.1.22:8080/functions/v1/hello',
    ]);
  });
});
