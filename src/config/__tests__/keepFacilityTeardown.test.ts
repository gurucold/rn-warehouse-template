/**
 * WH-543, slice 4 (contract product/tech/wh-543-keep-facility-records.md sections 0 decision 2, 1 last rows, 2 step 4, 10, 11):
 * the teardown flag `keepFacility`. `runSessionScopedClears({ dispatch, keepFacility })`: with it the copy is CLOSED (file, key and
 * photos stay) and the facility's settings record stays; every other registered clear still runs as on any end of session.
 *
 * Real: the session-scoped registry, sessionScopedState's registrations, copyDb, offlineStart, the sync store.
 * Faked at the edge: expo-sqlite, secure store, expo-file-system (tests/phoneCopy/*), AsyncStorage's mock; the query client
 * and a few cache modules that need the native app are stubbed as the existing teardown tests stub them.
 *
 * ===== AGREE WITH DEVELOPMENT =====
 *  - `runSessionScopedClears(context)` gives the whole context (`dispatch`, `keepFacility`) to every clear (section 10).
 *  - `clearSessionScopedState(dispatch, options?: { keepFacility?: boolean })` passes the flag on to the registry (section 15
 *    answer 16); only the `phone-copy` and `offline-start` registrations read it.
 * ==================================
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { bootPhone, env, eraseEverything, mockFactories, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { fakeDatabaseNames } from '@/tests/phoneCopy/fakeExpoSqlite';
import { fileSystemModule, files } from '@/tests/phoneCopy/fakeFiles';
import { facilitySlotId } from '@/features/kept-facilities/facilitySlot';

const mockQueryClear = jest.fn();
jest.mock('@/lib/queryClient', () => ({ queryClient: { cancelQueries: jest.fn(async () => {}), clear: (...args: unknown[]) => mockQueryClear(...args) } }));
jest.mock('@/features/item-pricing/useItemRates', () => ({ clearItemRatesCache: jest.fn() }));
jest.mock('@/features/item-pricing/useStandardRate', () => ({ clearStandardRateCache: jest.fn() }));
const mockClearAutocomplete = jest.fn();
jest.mock('@/services/autocomplete-service', () => ({ clearAutocompleteCache: (...args: unknown[]) => mockClearAutocomplete(...args) }));
jest.mock('@/utils/shareDocument', () => ({ sweepSharedDocuments: jest.fn(async () => {}) }));
jest.mock('@/config/lanPhotos', () => ({ sweepLanPhotos: jest.fn(async () => {}) }));
jest.mock('expo-image', () => ({ Image: { clearDiskCache: jest.fn(async () => true), clearMemoryCache: jest.fn(async () => true) } }));
jest.mock('expo-file-system/legacy', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule(), { virtual: true });
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '0.1.0' } } }));

const plainFiles = mockFactories.fileSystem;
beforeAll(() => { mockFactories.fileSystem = fileSystemModule as never; });
afterAll(() => { mockFactories.fileSystem = plainFiles; });

const NORTH = { origin: 'https://north-cold.example.test', instanceId: 'instance-north', displayName: 'North', companyName: 'North Cold Store' };
const SOUTH = { origin: 'https://south-cold.example.test', instanceId: 'instance-south', displayName: 'South', companyName: 'South Cold Store' };
const FID_N = facilitySlotId(NORTH);
const SCOPE_N = JSON.stringify([NORTH.origin, NORTH.instanceId, 'user-1']);
const configOf = (facility: typeof NORTH) => ({
  supabaseUrl: facility.origin, anonKey: `anon-${facility.instanceId}`, instanceId: facility.instanceId, displayName: facility.displayName, capabilities: { sync: true },
}) as never;

beforeEach(async () => {
  resetEnv();
  files.reset();
  mockQueryClear.mockClear();
  mockClearAutocomplete.mockClear();
  await AsyncStorage.clear();
});
afterEach(async () => { await eraseEverything(); });

/** A phone with North's copy open and its settings record kept, North selected. */
async function phoneAtNorth() {
  const phone = bootPhone();
  const operatorServer = require('@/config/operatorServer') as typeof import('@/config/operatorServer');
  const offlineStart = require('@/config/offlineStart') as typeof import('@/config/offlineStart');
  require('@/store/sessionScopedState');
  await operatorServer.loadOperatorServer();
  await operatorServer.saveOperatorServer(NORTH, false);
  await offlineStart.rememberOfflineStart(NORTH, configOf(NORTH));
  const db = await phone.copyDb.openCopy(SCOPE_N);
  await db.run("INSERT OR REPLACE INTO meta(k, v) VALUES ('marker', 'north-record')");
  return { phone, offlineStart, registry: phone.registry };
}

describe('§10 the registry hands the flag to every clear', () => {
  it('§10 a clear receives keepFacility: true when the teardown was asked to keep the facility', async () => {
    const phone = bootPhone();
    const seen: unknown[] = [];
    phone.registry.registerSessionScoped('test-probe', ctx => { seen.push((ctx as { keepFacility?: boolean }).keepFacility); });
    await phone.registry.runSessionScopedClears({ dispatch: jest.fn(), keepFacility: true } as never);
    await phone.registry.runSessionScopedClears({ dispatch: jest.fn() });
    expect(seen).toEqual([true, undefined]);
  });
});

describe('§1, §2 step 4 a teardown that keeps the facility', () => {
  it('§1 the copy is closed, not erased: the file, its key and its records stay', async () => {
    const { phone, registry } = await phoneAtNorth();
    await registry.runSessionScopedClears({ dispatch: jest.fn(), keepFacility: true } as never);
    expect(phone.copyDb.currentCopy()).toBeNull();
    expect(fakeDatabaseNames()).toEqual([`phone-copy-${FID_N}.db`]);
    expect(env.secure.has(`secure_phone_copy_key.${FID_N}`)).toBe(true);
    const reopened = await phone.copyDb.openCopy(SCOPE_N);
    expect(await reopened.all('SELECT v FROM meta WHERE k = ?', ['marker'])).toEqual([{ v: 'north-record' }]);
  });

  it('§1 the facility\'s settings record stays', async () => {
    const { offlineStart, registry } = await phoneAtNorth();
    await registry.runSessionScopedClears({ dispatch: jest.fn(), keepFacility: true } as never);
    expect(await offlineStart.readOfflineStart(NORTH)).not.toBeNull();
  });

  it('§0 decision 2 the caches are still cleared on every switch (query client and autocomplete)', async () => {
    const { registry } = await phoneAtNorth();
    await registry.runSessionScopedClears({ dispatch: jest.fn(), keepFacility: true } as never);
    expect(mockQueryClear).toHaveBeenCalled();
    expect(mockClearAutocomplete).toHaveBeenCalled();
  });

  it('§1 the published copy state goes back to a phone with no copy (the open facility shows nothing of it)', async () => {
    const { phone, registry } = await phoneAtNorth();
    await registry.runSessionScopedClears({ dispatch: jest.fn(), keepFacility: true } as never);
    expect(phone.syncStore.getSyncSnapshot().phase).toBe('empty');
  });
});

describe('§15.16 clearSessionScopedState(dispatch, { keepFacility }) passes the flag on', () => {
  const sessionScopedState = () => require('@/store/sessionScopedState') as typeof import('@/store/sessionScopedState');

  it('§15.16 with keepFacility: true the copy is closed and kept, the settings record stays, and the caches are cleared', async () => {
    const { phone, offlineStart } = await phoneAtNorth();
    await sessionScopedState().clearSessionScopedState(jest.fn(), { keepFacility: true });
    expect(phone.copyDb.currentCopy()).toBeNull();
    expect(fakeDatabaseNames()).toEqual([`phone-copy-${FID_N}.db`]);
    expect(env.secure.has(`secure_phone_copy_key.${FID_N}`)).toBe(true);
    expect(await offlineStart.readOfflineStart(NORTH)).not.toBeNull();
    expect(mockQueryClear).toHaveBeenCalled();
  });

  it('§15.16 with no options (every caller but logout) the copy and the settings record are erased, as today', async () => {
    const { offlineStart } = await phoneAtNorth();
    await sessionScopedState().clearSessionScopedState(jest.fn());
    expect(fakeDatabaseNames()).toEqual([]);
    expect(env.secure.has(`secure_phone_copy_key.${FID_N}`)).toBe(false);
    expect(await offlineStart.readOfflineStart(NORTH)).toBeNull();
  });

  it('§15.16 keepFacility: false is the same as no flag: erased', async () => {
    const { offlineStart } = await phoneAtNorth();
    await sessionScopedState().clearSessionScopedState(jest.fn(), { keepFacility: false });
    expect(fakeDatabaseNames()).toEqual([]);
    expect(await offlineStart.readOfflineStart(NORTH)).toBeNull();
  });
});

describe('§1 a teardown that does not keep the facility is as today', () => {
  it('§1 the open facility\'s copy, key and settings record are erased', async () => {
    const { phone, offlineStart, registry } = await phoneAtNorth();
    await registry.runSessionScopedClears({ dispatch: jest.fn() });
    expect(phone.copyDb.currentCopy()).toBeNull();
    expect(fakeDatabaseNames()).toEqual([]);
    expect(env.secure.has(`secure_phone_copy_key.${FID_N}`)).toBe(false);
    expect(await offlineStart.readOfflineStart(NORTH)).toBeNull();
  });

  it('§1 it erases the open facility\'s settings record only, not a kept facility\'s', async () => {
    const { offlineStart, registry } = await phoneAtNorth();
    await offlineStart.rememberOfflineStart(SOUTH, configOf(SOUTH));
    await registry.runSessionScopedClears({ dispatch: jest.fn() });
    expect(await offlineStart.readOfflineStart(NORTH)).toBeNull();
    expect(await offlineStart.readOfflineStart(SOUTH)).not.toBeNull();
  });
});
