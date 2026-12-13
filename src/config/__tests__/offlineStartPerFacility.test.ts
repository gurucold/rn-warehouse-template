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
 *  - `moveOfflineStartV1()` (section 15 answer 2) is the one trigger of the v1 -> v2 move, called by `adoptSingleSlot` at every
 *    start (`@/features/kept-facilities/adoptSingleSlot`), never lazily by `readOfflineStart`.
 * ==================================
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PublicConfig } from '@/services/configService';
import { facilitySlotId } from '@/features/kept-facilities/facilitySlot';
import { forgetOfflineStart, keepOfflineStart, moveOfflineStartV1, readOfflineStart, rememberOfflineStart } from '../offlineStart';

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

describe('§9, §15.2 moveOfflineStartV1: the single record moves into the map once', () => {
  const v1 = (facility: typeof NORTH, over: Record<string, unknown> = {}) =>
    JSON.stringify({ origin: facility.origin, instanceId: facility.instanceId, config: configOf(facility, over), savedAt: 1_700_000_000_000 });

  it('§15.2 a v1 record goes into offline_start_v2 under its facility\'s slot id, unchanged, and v1 is removed', async () => {
    await AsyncStorage.setItem('offline_start_v1', v1(NORTH));
    await moveOfflineStartV1();
    expect(await stored()).toEqual({ [facilitySlotId(NORTH)]: JSON.parse(v1(NORTH)) });
    expect(await AsyncStorage.getItem('offline_start_v1')).toBeNull();
    expect(await readOfflineStart(NORTH)).toMatchObject({ anonKey: 'anon-key-instance-north' });
  });

  it('§15.2 the other facilities\' records in the map stay', async () => {
    await rememberOfflineStart(SOUTH, configOf(SOUTH));
    await AsyncStorage.setItem('offline_start_v1', v1(NORTH));
    await moveOfflineStartV1();
    expect(Object.keys((await stored()) ?? {}).sort()).toEqual([facilitySlotId(NORTH), facilitySlotId(SOUTH)].sort());
    expect(await readOfflineStart(SOUTH)).toMatchObject({ anonKey: 'anon-key-instance-south' });
  });

  it('§15.2 v2 wins: a facility that already has an entry keeps it, and v1 is removed', async () => {
    await rememberOfflineStart(NORTH, configOf(NORTH, { displayName: 'North newer' }));
    await AsyncStorage.setItem('offline_start_v1', v1(NORTH, { displayName: 'North older' }));
    await moveOfflineStartV1();
    expect((await readOfflineStart(NORTH))?.displayName).toBe('North newer');
    expect(await AsyncStorage.getItem('offline_start_v1')).toBeNull();
  });

  it('§15.2 a v1 that does not parse is removed and nothing is written', async () => {
    await AsyncStorage.setItem('offline_start_v1', '{ not json');
    await moveOfflineStartV1();
    expect(await AsyncStorage.getItem('offline_start_v1')).toBeNull();
    expect(await stored()).toBeNull();
  });

  it('§15.2 a failed v2 write leaves v1 for the next start, which then moves it', async () => {
    await AsyncStorage.setItem('offline_start_v1', v1(NORTH));
    // AsyncStorage's mock is a jest.fn: its own implementation is taken, replaced, and put back.
    const realSet = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
    jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value, ...rest) => {
      if (key === 'offline_start_v2') throw new Error('storage full');
      return realSet(key, value, ...rest);
    });
    try {
      await expect(moveOfflineStartV1()).resolves.toBeUndefined();
    } finally {
      jest.mocked(AsyncStorage.setItem).mockImplementation(realSet);
    }
    expect(await AsyncStorage.getItem('offline_start_v1')).toBe(v1(NORTH));
    await moveOfflineStartV1();
    expect(await AsyncStorage.getItem('offline_start_v1')).toBeNull();
    expect(await readOfflineStart(NORTH)).not.toBeNull();
  });

  it('§15.2 a second run changes nothing', async () => {
    await AsyncStorage.setItem('offline_start_v1', v1(NORTH));
    await moveOfflineStartV1();
    const first = await AsyncStorage.getItem('offline_start_v2');
    await moveOfflineStartV1();
    expect(await AsyncStorage.getItem('offline_start_v2')).toBe(first);
    expect(await AsyncStorage.getItem('offline_start_v1')).toBeNull();
  });

  it('§15.2 with no v1 nothing is written', async () => {
    await moveOfflineStartV1();
    expect(await stored()).toBeNull();
  });

  it('§15.2 never throws, with a storage that cannot be read', async () => {
    const realGet = jest.mocked(AsyncStorage.getItem).getMockImplementation()!;
    jest.mocked(AsyncStorage.getItem).mockRejectedValue(new Error('storage failed'));
    try {
      await expect(moveOfflineStartV1()).resolves.toBeUndefined();
    } finally {
      jest.mocked(AsyncStorage.getItem).mockImplementation(realGet);
    }
  });

  it('§15.2 the move is its own step: readOfflineStart does not read v1 and does not move it', async () => {
    await AsyncStorage.setItem('offline_start_v1', v1(NORTH));
    expect(await readOfflineStart(NORTH)).toBeNull();
    expect(await AsyncStorage.getItem('offline_start_v1')).toBe(v1(NORTH));
    expect(await stored()).toBeNull();
  });

  it('§15.2 (a) adoptSingleSlot runs the move first, at every start, whatever is selected', async () => {
    const { adoptSingleSlot } = require('@/features/kept-facilities/adoptSingleSlot') as typeof import('@/features/kept-facilities/adoptSingleSlot');
    await AsyncStorage.setItem('offline_start_v1', v1(NORTH));
    await adoptSingleSlot(null);
    expect(await AsyncStorage.getItem('offline_start_v1')).toBeNull();
    expect(await readOfflineStart(NORTH)).toMatchObject({ anonKey: 'anon-key-instance-north' });
  });

  it('§15.2 (a) the move runs even when the kept index is unreadable (the rest of the adoption waits)', async () => {
    const { adoptSingleSlot } = require('@/features/kept-facilities/adoptSingleSlot') as typeof import('@/features/kept-facilities/adoptSingleSlot');
    await AsyncStorage.setItem('offline_start_v1', v1(NORTH));
    await AsyncStorage.setItem('kept_facilities_v1', '{ not json');
    await adoptSingleSlot(null);
    expect(await AsyncStorage.getItem('offline_start_v1')).toBeNull();
    expect(await readOfflineStart(NORTH)).not.toBeNull();
    expect(await AsyncStorage.getItem('kept_facilities_v1')).toBe('{ not json');
  });
});
