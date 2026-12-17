jest.mock('@/services/recent-customers-service', () => ({
  RecentCustomersService: { clearRecentCustomers: jest.fn(async () => {}) },
}));
jest.mock('@/services/session-recent-items-service', () => ({
  SessionRecentItemsService: { clearAllSessionRecentItems: jest.fn(async () => {}) },
}));
jest.mock('@/services/recent-items-service', () => ({
  RecentItemsService: { clearCache: jest.fn(async () => {}) },
}));
jest.mock('@/config/sentryConfig', () => ({
  setSentryUser: jest.fn(),
  clearSentryUser: jest.fn(),
}));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/sessionScopedState', () => ({
  clearSessionScopedState: jest.fn(async () => {}),
}));
jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));
jest.mock('@/utils/secureSessionMarker', () => ({
  clearSecureSessionMarker: jest.fn(),
}));
jest.mock('@/utils/otpRateLimiter', () => ({
  checkOTPRateLimit: jest.fn(),
  recordOTPRequest: jest.fn(),
  clearAllRateLimits: jest.fn(async () => {}),
}));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    configure: jest.fn(),
    addEventListener: jest.fn(() => () => {}),
    fetch: jest.fn(),
    refresh: jest.fn(async () => ({})),
  },
}));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { version: '0.1.0' } },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { saveOperatorServer, type OperatorServer } from '@/config/operatorServer';
import { advanceSessionGeneration } from '@/config/sessionLifecycle';
import {
  registeredSessionScopedNames,
  runSessionScopedClears,
} from '@/config/sessionScopedRegistry';
import { getEnrollmentStatus, initializeSupabase } from '@/config/supabaseConfig';
import ConfigService, { type FullConfig } from '@/services/configService';
import {
  clearFacilityContact,
  ensureFacilityContactLoaded,
  getCachedFacilityContact,
  setFacilityContactFromConfig,
  subscribeFacilityContact,
} from '../facilityContactStore';

const FACILITY_A: OperatorServer = {
  origin: 'https://facility-a.example.test',
  instanceId: 'instance-a',
  displayName: 'Facility A',
  companyName: 'Facility A Cold Store',
};

const FACILITY_B: OperatorServer = {
  origin: 'https://facility-b.example.test',
  instanceId: 'instance-b',
  displayName: 'Facility B',
  companyName: 'Facility B Cold Store',
};

const BASE_FULL_CONFIG = {
  apiKeys: { supabase: { url: 'https://facility-a.example.test', anonKey: 'anon' } },
  features: {
    testMode: false,
    otpEnabled: true,
    smsProvider: 'sms',
    maxFileUploadSize: 1024,
    allowedFileTypes: ['image/jpeg'],
    enabledFeatures: [],
  },
  environment: {
    name: 'production',
    version: '1.0.0',
    buildDate: '2026-01-01',
    region: 'ap-south-1',
  },
  urls: {
    api: 'https://facility-a.example.test',
    storage: 'https://facility-a.example.test',
    auth: 'https://facility-a.example.test',
  },
  limits: {
    otpHourlyLimit: 5,
    otpDailyLimit: 20,
    sessionTimeout: 3600,
    refreshTokenExpiry: 86400,
    apiRateLimitPerMinute: 60,
    apiRateLimitPerHour: 1000,
  },
} as FullConfig;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const originalFetch = global.fetch;

beforeEach(async () => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  await AsyncStorage.clear();
  await saveOperatorServer(FACILITY_A, false);
  clearFacilityContact();
});

afterAll(() => {
  global.fetch = originalFetch;
});

describe('facilityContactStore', () => {
  it('registers its clear handler with the session-scoped registry', () => {
    expect(registeredSessionScopedNames()).toContain('facility-contact');
  });

  it('populates cache and notifies subscribers via setFacilityContactFromConfig', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeFacilityContact(listener);

    setFacilityContactFromConfig({ name: '  Rohan Mehta  ', phone: '  +919876543210  ' });

    expect(getCachedFacilityContact()).toEqual({ name: 'Rohan Mehta', phone: '+919876543210' });
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    setFacilityContactFromConfig({ name: 'Asha Patel', phone: '+919000012345' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent ensureFacilityContactLoaded calls to one getFullConfig request', async () => {
    const pending = deferred<FullConfig | null>();
    const getFullConfigSpy = jest.spyOn(ConfigService, 'getFullConfig').mockReturnValue(pending.promise);
    const listener = jest.fn();
    const unsubscribe = subscribeFacilityContact(listener);

    const first = ensureFacilityContactLoaded();
    const second = ensureFacilityContactLoaded();

    expect(getFullConfigSpy).toHaveBeenCalledTimes(1);

    pending.resolve({
      ...BASE_FULL_CONFIG,
      contact: { name: 'Rohan Mehta', phone: '+919876543210' },
    });
    await Promise.all([first, second]);

    expect(getCachedFacilityContact()).toEqual({ name: 'Rohan Mehta', phone: '+919876543210' });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('silently ignores null, rejected fetches, and older backends without contact', async () => {
    jest.spyOn(ConfigService, 'getFullConfig').mockResolvedValueOnce(null);
    await expect(ensureFacilityContactLoaded()).resolves.toBeUndefined();
    expect(getCachedFacilityContact()).toBeNull();

    jest.spyOn(ConfigService, 'getFullConfig').mockRejectedValueOnce(new Error('Network offline'));
    await expect(ensureFacilityContactLoaded()).resolves.toBeUndefined();
    expect(getCachedFacilityContact()).toBeNull();

    jest.spyOn(ConfigService, 'getFullConfig').mockResolvedValueOnce(BASE_FULL_CONFIG);
    await expect(ensureFacilityContactLoaded()).resolves.toBeUndefined();
    expect(getCachedFacilityContact()).toBeNull();
  });

  it('clears cached contact on clearFacilityContact, session change, server switch, and session teardown', async () => {
    setFacilityContactFromConfig({ name: 'Admin One', phone: '+919876543210' });
    expect(getCachedFacilityContact()).not.toBeNull();

    clearFacilityContact();
    expect(getCachedFacilityContact()).toBeNull();

    setFacilityContactFromConfig({ name: 'Admin One', phone: '+919876543210' });
    advanceSessionGeneration();
    expect(getCachedFacilityContact()).toBeNull();

    setFacilityContactFromConfig({ name: 'Admin One', phone: '+919876543210' });
    await saveOperatorServer(FACILITY_B, true);
    expect(getCachedFacilityContact()).toBeNull();

    setFacilityContactFromConfig({ name: 'Admin Two', phone: '+919000012345' });
    await runSessionScopedClears({ dispatch: jest.fn() });
    expect(getCachedFacilityContact()).toBeNull();
  });

  it('does not overwrite cache when an in-flight getFullConfig resolves after a session generation bump', async () => {
    const staleRequest = deferred<FullConfig | null>();
    jest.spyOn(ConfigService, 'getFullConfig').mockReturnValueOnce(staleRequest.promise);

    const loadPromise = ensureFacilityContactLoaded();
    advanceSessionGeneration();
    setFacilityContactFromConfig({ name: 'New Session Admin', phone: '+919000012345' });

    staleRequest.resolve({
      ...BASE_FULL_CONFIG,
      contact: { name: 'Stale Session Admin', phone: '+919876543210' },
    });
    await loadPromise;

    expect(getCachedFacilityContact()).toEqual({
      name: 'New Session Admin',
      phone: '+919000012345',
    });
  });

  it('does not overwrite cache when an in-flight getFullConfig resolves after switching facility server', async () => {
    const staleRequest = deferred<FullConfig | null>();
    jest.spyOn(ConfigService, 'getFullConfig').mockReturnValueOnce(staleRequest.promise);

    const loadPromise = ensureFacilityContactLoaded();
    await saveOperatorServer(FACILITY_B, true);

    staleRequest.resolve({
      ...BASE_FULL_CONFIG,
      contact: { name: 'Facility A Admin', phone: '+919876543210' },
    });
    await loadPromise;

    expect(getCachedFacilityContact()).toBeNull();
  });
});

describe('getEnrollmentStatus contact extraction', () => {
  const mockStatusFetch = (data: Record<string, unknown>) => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue('enrollment-token-hex');
    initializeSupabase('http://localhost:18000', 'local-test-anon');
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ success: true, data }),
    })) as unknown as typeof fetch;
  };

  it.each(['pending', 'rejected', 'disabled'] as const)(
    'extracts contact when returned for %s status',
    async (status) => {
      mockStatusFetch({
        status,
        contact: { name: '  Rohan Mehta  ', phone: '  +919876543210  ' },
      });

      const result = await getEnrollmentStatus();

      expect(result).toEqual({
        success: true,
        status,
        contact: { name: 'Rohan Mehta', phone: '+919876543210' },
      });
    },
  );

  it('omits contact when status is approved or when an older backend omits it', async () => {
    mockStatusFetch({ status: 'approved' });
    const approved = await getEnrollmentStatus();
    expect(approved).toEqual({ success: true, status: 'approved' });
    expect('contact' in approved).toBe(false);

    mockStatusFetch({ status: 'pending' });
    const olderPending = await getEnrollmentStatus();
    expect(olderPending).toEqual({ success: true, status: 'pending' });
    expect('contact' in olderPending).toBe(false);
  });
});
