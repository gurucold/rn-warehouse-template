/**
 * WH-700, spec step 7: an app that stays open on the public path learns a moved warehouse network address within 5
 * minutes. The real configuration service, saved server and key store run; only the network, NetInfo and the session
 * token are faked. A refresh that fails keeps the address and the key the phone needs in the next outage.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { CONFIG_REFRESH_MS, DAILY_CHECK_START_DELAY_MS, refreshServerConfigIfDue, startDailyLanCheck } from '../lanCheck';
import { invalidateLanKeyCache, lanKeyFor, loadLanKey } from '../lanKey';
import { LAN_STICK_MS, getLanContext, resetLanTransport, transportFetch } from '../lanTransport';
import { clearOperatorServer, getActiveOperatorServer, loadOperatorServer, saveOperatorServer } from '../operatorServer';
import ConfigService from '@/services/configService';
import { getAuthToken } from '@/utils/authTokenUtils';
import { onWarehouseWifi } from '@/tests/helpers/lanNetwork';
import { LAN_KEY, LAN_KEY_ID, installLanKey, removeLanKey, signingLan } from '@/tests/helpers/lanSigning';

jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, default: { fetch: jest.fn() } }));
jest.mock('@/utils/authTokenUtils', () => ({ getAuthToken: jest.fn() }));
// A secure store that keeps what it is given, so "the key is still there" can be read back.
jest.mock('expo-secure-store', () => {
  const mockItems = new Map<string, string>();
  return {
    setItemAsync: jest.fn(async (name: string, value: string) => void mockItems.set(name, value)),
    getItemAsync: jest.fn(async (name: string) => mockItems.get(name) ?? null),
    deleteItemAsync: jest.fn(async (name: string) => void mockItems.delete(name)),
  };
});

const PUBLIC = 'https://north-cold.example.test';
const OLD = 'http://192.168.1.20:8080';
const MOVED = 'http://192.168.1.45:8080';
const facility = { origin: PUBLIC, instanceId: 'instance-north', displayName: 'North', companyName: 'North Cold Store' };
const originalFetch = global.fetch;
const originalAppState = AppState.currentState;

type ConfigAnswer = 'ok' | 'rejected' | '500' | '530' | '401' | 'garbage';
let config: ConfigAnswer;
let offered: string;
let publicDown: boolean;
let configAsks: number;
let appStateListeners: ((state: string) => void)[];
/** The app comes to the front; the requests it starts run to their end. */
const comeToFront = async () => {
  for (const listener of appStateListeners) listener('active');
  await jest.advanceTimersByTimeAsync(100);
};
let stop: (() => void) | undefined;
let day = 0;

const jwt = (claims: object) =>
  `header.${btoa(JSON.stringify({ exp: 9999999999, ...claims })).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')}.signature`;
const token = jwt({ sub: 'user-1', session_id: LAN_KEY_ID });
const anon = jwt({ role: 'anon' });
const fullData = () => ({
  apiKeys: { supabase: { url: PUBLIC, anonKey: anon } },
  features: { testMode: false, otpEnabled: true, smsProvider: 'log', maxFileUploadSize: 1000, allowedFileTypes: ['image/jpeg'], enabledFeatures: [] },
  environment: { name: 'production', version: '0.1.0', buildDate: '', region: 'local' },
  urls: { api: `${PUBLIC}/rest/v1`, storage: `${PUBLIC}/storage/v1`, auth: `${PUBLIC}/rest/v1/rpc`, lan: offered },
  limits: { otpHourlyLimit: 5, otpDailyLimit: 20, sessionTimeout: 3600, refreshTokenExpiry: 604800, apiRateLimitPerMinute: 100, apiRateLimitPerHour: 1000 },
});
const answer = (status: number, path: 'lan' | 'public' | null, body: unknown): Response =>
  ({
    ok: status < 400,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'x-warehouse-path' ? path : null) },
    json: async () => body,
    text: async () => JSON.stringify(body),
    clone: () => answer(status, path, body),
    body: null,
  }) as unknown as Response;
const route = async (input: RequestInfo | URL): Promise<Response> => {
  const url = String(input);
  if (url.startsWith(PUBLIC)) {
    if (url.endsWith('/get-config')) {
      configAsks += 1;
      if (publicDown || config === 'rejected') throw new TypeError('Network request failed');
      if (config === '500') return answer(500, 'public', { message: 'x' });
      if (config === '530') return answer(530, null, 'error code: 1033');
      // Not the gateway's key rejection, which ends the session and takes the key with it.
      if (config === '401') return answer(401, 'public', { success: false, error: 'Invalid token' });
      if (config === 'garbage') return answer(200, 'public', { success: true, data: {} });
      return answer(200, 'public', { success: true, data: fullData() });
    }
    if (publicDown) throw new TypeError('Network request failed');
    return answer(200, 'public', 'Hello');
  }
  if (url.endsWith('/get-public-config')) return answer(200, 'lan', { success: true, data: { instanceId: 'instance-north' } });
  if (url.endsWith('/get-config')) return answer(200, 'lan', { success: true, data: fullData() });
  return answer(200, 'lan', 'Hello');
};
const savedLan = async () => (await loadOperatorServer())?.lan;
const reachable = (isInternetReachable: boolean | null, isConnected = true) =>
  jest.mocked(NetInfo.fetch).mockResolvedValue({ type: 'wifi', isConnected, isInternetReachable, details: null } as never);
const appIs = (state: typeof AppState.currentState) => {
  (AppState as { currentState: typeof AppState.currentState }).currentState = state;
};

beforeEach(async () => {
  jest.useFakeTimers();
  // Each test starts a day later: the time of the last refresh is kept for the life of the app.
  day += 1;
  jest.setSystemTime(new Date(Date.UTC(2026, 9, day, 10, 0, 0)));
  config = 'ok';
  offered = OLD;
  publicDown = false;
  configAsks = 0;
  appIs('active');
  appStateListeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: string) => void) => {
    appStateListeners.push(listener);
    return { remove: jest.fn() };
  }) as never);
  await AsyncStorage.clear();
  resetLanTransport();
  onWarehouseWifi();
  await clearOperatorServer();
  await saveOperatorServer({ ...facility, lan: OLD }, false);
  await ConfigService.clearCache();
  jest.mocked(getAuthToken).mockResolvedValue({ token, source: 'securestore', expiresAt: Date.now() + 30 * 24 * 3600 * 1000 });
  reachable(true);
  global.fetch = jest.fn(signingLan(route, 'http://192.168.1.')) as unknown as typeof fetch;
  await installLanKey(PUBLIC, 'instance-north');
});
afterEach(() => {
  stop?.();
  stop = undefined;
  removeLanKey();
  resetLanTransport();
  jest.useRealTimers();
  jest.restoreAllMocks();
  global.fetch = originalFetch;
  appIs(originalAppState);
});

/** The app has started and its first look (20 s) is behind it, so what follows is the refresh alone. */
async function openApp() {
  stop = startDailyLanCheck();
  await jest.advanceTimersByTimeAsync(DAILY_CHECK_START_DELAY_MS);
  configAsks = 0;
}

describe('an app left open on the public path', () => {
  it('has the moved address saved, and in use for the next outage, within 5 minutes', async () => {
    await openApp();
    offered = MOVED;
    await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(await savedLan()).toBe(MOVED);
    expect(getLanContext()?.lan).toBe(MOVED);
    expect(configAsks).toBe(1);
  });

  it('asks every 4 minutes, not more often', async () => {
    await openApp();
    await jest.advanceTimersByTimeAsync(CONFIG_REFRESH_MS - DAILY_CHECK_START_DELAY_MS - 1);
    expect(configAsks).toBe(0);
    await jest.advanceTimersByTimeAsync(1);
    expect(configAsks).toBe(1);
    await jest.advanceTimersByTimeAsync(CONFIG_REFRESH_MS * 3);
    expect(configAsks).toBe(4);
  });

  it('still asks when the 4-minute tick fires 1 ms early', async () => {
    await openApp();
    await jest.advanceTimersByTimeAsync(CONFIG_REFRESH_MS - DAILY_CHECK_START_DELAY_MS);
    expect(configAsks).toBe(1);
    offered = MOVED;
    // The clock falls 1 ms behind the timer, so the next tick comes 1 ms short of a full period after the last ask.
    jest.setSystemTime(Date.now() - 1);
    await jest.advanceTimersByTimeAsync(CONFIG_REFRESH_MS);
    expect(configAsks).toBe(2);
    expect(await savedLan()).toBe(MOVED);
  });

  it('asks on the return to the front when that long has passed, and not sooner', async () => {
    await openApp();
    // Past the configuration's own 60 s cache, so that what is counted is what the refresh asks.
    await jest.advanceTimersByTimeAsync(61 * 1000);
    await comeToFront();
    expect(configAsks).toBe(1);
    offered = MOVED;
    await jest.advanceTimersByTimeAsync(61 * 1000);
    await comeToFront();
    expect(configAsks).toBe(1);
    // In the background the timer asks nothing; on the way back it asks at once.
    appIs('background');
    await jest.advanceTimersByTimeAsync(CONFIG_REFRESH_MS * 2);
    expect(configAsks).toBe(1);
    expect(await savedLan()).toBe(OLD);
    appIs('active');
    await comeToFront();
    expect(await savedLan()).toBe(MOVED);
  });

  it('asks nothing once stopped', async () => {
    await openApp();
    stop?.();
    stop = undefined;
    await jest.advanceTimersByTimeAsync(CONFIG_REFRESH_MS * 3);
    expect(configAsks).toBe(0);
  });

  it.each(['rejected', '500', '530', '401', 'garbage'] as const)(
    'a refresh that fails (%s) keeps the saved address and the key, and the next one still learns the move',
    async failure => {
      config = failure;
      offered = MOVED;
      expect(await refreshServerConfigIfDue()).toBe(true);
      expect(configAsks).toBe(1);
      expect(getActiveOperatorServer()?.lan).toBe(OLD);
      expect(await savedLan()).toBe(OLD);
      expect(lanKeyFor(PUBLIC, 'instance-north')).toEqual({ id: LAN_KEY_ID, key: LAN_KEY });
      // The key is still in secure storage, not only in memory.
      invalidateLanKeyCache();
      await loadLanKey();
      expect(lanKeyFor(PUBLIC, 'instance-north')).toEqual({ id: LAN_KEY_ID, key: LAN_KEY });
      config = 'ok';
      // A 530 also moves the phone to the warehouse network; it is back on the internet once the stick is over.
      await jest.advanceTimersByTimeAsync(LAN_STICK_MS + CONFIG_REFRESH_MS);
      expect(await refreshServerConfigIfDue()).toBe(true);
      expect(await savedLan()).toBe(MOVED);
    }
  );

  it('a refresh that fails because the internet has just gone leaves the old address for the outage', async () => {
    publicDown = true;
    offered = MOVED;
    await refreshServerConfigIfDue();
    expect(await savedLan()).toBe(OLD);
    expect(lanKeyFor(PUBLIC, 'instance-north')).toEqual({ id: LAN_KEY_ID, key: LAN_KEY });
  });
});

describe('when the refresh does not ask', () => {
  it.each([
    ['the app is in the background', () => appIs('background')],
    ['the server does not answer over the internet', () => reachable(false)],
    ['that is still being found out', () => reachable(null)],
    ['there is no connection', () => reachable(true, false)],
    ['NetInfo cannot be read', () => jest.mocked(NetInfo.fetch).mockRejectedValue(new Error('no native module'))],
  ])('while %s', async (_name, arrange) => {
    arrange();
    expect(await refreshServerConfigIfDue()).toBe(false);
    expect(configAsks).toBe(0);
  });

  it('while the warehouse network is in use', async () => {
    publicDown = true;
    await transportFetch(`${PUBLIC}/rest/v1/items`, undefined, { read: true });
    expect(await refreshServerConfigIfDue()).toBe(false);
    expect(configAsks).toBe(0);
  });
});
