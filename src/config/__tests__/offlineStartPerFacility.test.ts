/**
 * WH-543, slice 3 (contract product/tech/wh-543-keep-facility-records.md section 1 row `offline_start_v1`, section 9, section 11):
 * the facility's kept public settings become a map `fid -> OfflineStartRecord` in AsyncStorage `offline_start_v2`;
 * `readOfflineStart(server)` reads its entry, `forgetOfflineStart(server)` removes one entry, `rememberOfflineStart` writes one.
 *
 * Real: offlineStart, the facility slot id. Faked: AsyncStorage's own mock.
 *
 * ===== AGREE WITH DEVELOPMENT =====
 *  - `forgetOfflineStart(server)` takes `{origin, instanceId}` (section 1: "removes one"); it was `forgetOfflineStart()`.
 *  - Record shape unchanged: `{origin, instanceId, config, savedAt}` per entry.
 * ==================================
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PublicConfig } from '@/services/configService';
import { facilitySlotId } from '@/features/kept-facilities/facilitySlot';
import { forgetOfflineStart, keepOfflineStart, readOfflineStart, rememberOfflineStart } from '../offlineStart';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '0.1.0' } } }));

const NORTH = { origin: 'https://north-cold.example.test', instanceId: 'instance-north' };
const SOUTH = { origin: 'https://south-cold.example.test', instanceId: 'instance-south' };
const configOf = (facility: typeof NORTH, over: Record<string, unknown> = {}) =>
  ({
    supabaseUrl: facility.origin, anonKey: `anon-key-${facility.instanceId}`, instanceId: facility.instanceId,
    displayName: facility.instanceId, capabilities: { sync: true }, ...over,
  }) as unknown as PublicConfig;
const stored = async () => JSON.parse((await AsyncStorage.getItem('offline_start_v2')) ?? 'null') as Record<string, { origin: string; instanceId: string; config: PublicConfig; savedAt: number }> | null;

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('§1 offline_start_v2: one record per facility', () => {
  it('§1 stores the record under the facility\'s slot id, with origin, instance, config and time', async () => {
    jest.useFakeTimers().setSystemTime(1_800_000_000_000);
    try {
      await rememberOfflineStart(NORTH, configOf(NORTH));
      const map = await stored();
      expect(Object.keys(map ?? {})).toEqual([facilitySlotId(NORTH)]);
      expect(map![facilitySlotId(NORTH)]).toMatchObject({ origin: NORTH.origin, instanceId: NORTH.instanceId, savedAt: 1_800_000_000_000, config: { anonKey: 'anon-key-instance-north' } });
    } finally {
      jest.useRealTimers();
    }
  });

  it('§1 writes no offline_start_v1 any more', async () => {
    await rememberOfflineStart(NORTH, configOf(NORTH));
    expect(await AsyncStorage.getItem('offline_start_v1')).toBeNull();
  });

  it('§1 another facility no longer replaces the record: both are kept and each reads its own', async () => {
    await rememberOfflineStart(NORTH, configOf(NORTH));
    await rememberOfflineStart(SOUTH, configOf(SOUTH));
    expect(await readOfflineStart(NORTH)).toMatchObject({ anonKey: 'anon-key-instance-north' });
    expect(await readOfflineStart(SOUTH)).toMatchObject({ anonKey: 'anon-key-instance-south' });
  });

  it('§1 the newest answer of a facility replaces its own record only', async () => {
    await rememberOfflineStart(NORTH, configOf(NORTH, { displayName: 'North One' }));
    await rememberOfflineStart(SOUTH, configOf(SOUTH));
    await rememberOfflineStart(NORTH, configOf(NORTH, { displayName: 'North Two' }));
    expect((await readOfflineStart(NORTH))?.displayName).toBe('North Two');
    expect((await readOfflineStart(SOUTH))?.displayName).toBe('instance-south');
  });

  it('§1 readOfflineStart answers null unless origin AND instance match', async () => {
    await rememberOfflineStart(NORTH, configOf(NORTH));
    expect(await readOfflineStart({ ...NORTH, instanceId: 'instance-x' })).toBeNull();
    expect(await readOfflineStart({ ...NORTH, origin: 'https://other.example.test' })).toBeNull();
  });

  it('§1 an entry whose own origin or instance is not the facility\'s is not used for it', async () => {
    const fid = facilitySlotId(NORTH);
    await AsyncStorage.setItem('offline_start_v2', JSON.stringify({
      [fid]: { origin: SOUTH.origin, instanceId: SOUTH.instanceId, config: configOf(SOUTH), savedAt: 1 },
    }));
    expect(await readOfflineStart(NORTH)).toBeNull();
  });

  it('§1 an unreadable map reads as nothing kept and throws nothing', async () => {
    await AsyncStorage.setItem('offline_start_v2', 'not json');
    expect(await readOfflineStart(NORTH)).toBeNull();
  });

  it('§1 a record without the public config fields reads as nothing kept', async () => {
    const fid = facilitySlotId(NORTH);
    await AsyncStorage.setItem('offline_start_v2', JSON.stringify({
      [fid]: { origin: NORTH.origin, instanceId: NORTH.instanceId, config: { supabaseUrl: NORTH.origin }, savedAt: 1 },
    }));
    expect(await readOfflineStart(NORTH)).toBeNull();
  });

  it('§1 a failed write is swallowed (the facility then needs the server at the next start)', async () => {
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('storage full'));
    await expect(rememberOfflineStart(NORTH, configOf(NORTH))).resolves.toBeUndefined();
    jest.restoreAllMocks();
  });

  it('§1 keeps no token, key or credential in the map (only what any caller can fetch without signing in)', async () => {
    await rememberOfflineStart(NORTH, configOf(NORTH));
    const raw = (await AsyncStorage.getItem('offline_start_v2'))!;
    expect(raw).not.toMatch(/secure_|refresh|access_token|authToken/i);
  });
});

describe('§1 forgetOfflineStart(server) removes one entry', () => {
  it('§1 removes that facility\'s record and keeps the others', async () => {
    await rememberOfflineStart(NORTH, configOf(NORTH));
    await rememberOfflineStart(SOUTH, configOf(SOUTH));
    await forgetOfflineStart(NORTH);
    expect(await readOfflineStart(NORTH)).toBeNull();
    expect(await readOfflineStart(SOUTH)).not.toBeNull();
  });

  it('§1 never throws, with nothing kept or a failing storage', async () => {
    await expect(forgetOfflineStart(NORTH)).resolves.toBeUndefined();
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('storage failed'));
    await expect(forgetOfflineStart(NORTH)).resolves.toBeUndefined();
    jest.restoreAllMocks();
  });
});

describe('§1 keepOfflineStart (where the app adopts a facility\'s config)', () => {
  it('§1 a facility with the feature gets its record, others untouched', async () => {
    await rememberOfflineStart(SOUTH, configOf(SOUTH));
    await keepOfflineStart(NORTH, configOf(NORTH));
    expect(await readOfflineStart(NORTH)).not.toBeNull();
    expect(await readOfflineStart(SOUTH)).not.toBeNull();
  });

  it('§1 a facility whose config has sync off loses its own record only', async () => {
    await rememberOfflineStart(NORTH, configOf(NORTH));
    await rememberOfflineStart(SOUTH, configOf(SOUTH));
    await keepOfflineStart(NORTH, configOf(NORTH, { capabilities: { sync: false } }));
    expect(await readOfflineStart(NORTH)).toBeNull();
    expect(await readOfflineStart(SOUTH)).not.toBeNull();
  });
});

describe('§9 migration of the single record', () => {
  it.todo('QUESTION for Development (§9): what triggers "offline_start_v1 is read once into offline_start_v2 and removed": the first readOfflineStart, reconcileKept at start, or another call? Tests wait for the name (seed v1 with the old record shape, trigger, expect the entry in v2 under the right fid, v1 removed, a second trigger changes nothing).');
});
