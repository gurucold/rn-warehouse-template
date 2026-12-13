/**
 * WH-543, slice 1 (contract sections 1 "the kept-facility index", 10, 11): the index of kept facilities in AsyncStorage
 * `kept_facilities_v1`. Imports from `@/features/kept-facilities/keptIndex` (section 10): `loadKept`, `subscribeKept`, `isKept`.
 * Real: the module and AsyncStorage's own mock. The index is seeded in the shape section 1 gives.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getKeptOrigins, isKept, loadKept, subscribeKept, updateKept } from '@/features/kept-facilities/keptIndex';

const INDEX_KEY = 'kept_facilities_v1'; // gitleaks:allow
const NORTH = { origin: 'https://north-cold.example.test', instanceId: 'instance-north', displayName: 'North', companyName: 'North Cold Store' };
const SOUTH = { origin: 'https://south-cold.example.test', instanceId: 'instance-south', displayName: 'South', companyName: 'South Cold Store' };

type State = 'open' | 'parked' | 'erasing';
const entry = (fid: string, server: typeof NORTH, state: State) => ({
  fid, server, state, lastOpenedAt: 1_700_000_000_000, checkedAt: null as number | null,
});
const seed = (value: unknown) => AsyncStorage.setItem(INDEX_KEY, typeof value === 'string' ? value : JSON.stringify(value));

beforeEach(async () => {
  await AsyncStorage.clear();
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('§1 loadKept', () => {
  it('§1 returns the owner and the entries as stored', async () => {
    const stored = { owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked'), entry('bbbbbbbbbbbbbbbb', SOUTH, 'open')] };
    await seed(stored);
    expect(await loadKept()).toEqual(stored);
  });

  it('§1 an owner of null is kept as null', async () => {
    await seed({ owner: null, entries: [] });
    expect(await loadKept()).toEqual({ owner: null, entries: [] });
  });

  it('§1 an index that is not valid JSON is "unreadable", not empty (nothing is opened or erased for it)', async () => {
    await seed('{"owner": "central-user-1", "entries": [');
    expect(await loadKept()).toBe('unreadable');
  });

  it('§1 an index of the wrong shape is "unreadable"', async () => {
    await seed({ owner: 'central-user-1', entries: 'not a list' });
    expect(await loadKept()).toBe('unreadable');
  });

  it('§1 an unreadable index is not repaired by loading it (the stored text is left as it was)', async () => {
    await seed('not json');
    await loadKept();
    expect(await AsyncStorage.getItem(INDEX_KEY)).toBe('not json');
  });

  it('§1 an index that cannot be read from storage is "unreadable"', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('storage failed'));
    expect(await loadKept()).toBe('unreadable');
  });

  it('§1 keeps the whole OperatorServer record of an entry (a return with no connection cannot ask the facility for it)', async () => {
    const server = { ...NORTH, lan: 'http://192.168.1.50:8000' };
    await seed({ owner: 'central-user-1', entries: [{ ...entry('aaaaaaaaaaaaaaaa', NORTH, 'parked'), server }] });
    const kept = await loadKept();
    if (kept === 'unreadable') throw new Error('the index should be readable');
    const [firstEntry] = kept.entries;
    expect(firstEntry).toBeDefined();
    if (!firstEntry) throw new Error('Expected kept entry');
    expect(firstEntry.server).toEqual(server);
  });

  it('§1 keeps legacyFiles, lastOpenedAt and checkedAt of an entry', async () => {
    await seed({ owner: 'central-user-1', entries: [{ ...entry('aaaaaaaaaaaaaaaa', NORTH, 'open'), legacyFiles: true, checkedAt: 1_700_000_500_000 }] });
    const kept = await loadKept();
    if (kept === 'unreadable') throw new Error('the index should be readable');
    expect(kept.entries[0]).toMatchObject({ legacyFiles: true, lastOpenedAt: 1_700_000_000_000, checkedAt: 1_700_000_500_000 });
  });
});

describe('§10 isKept (drives the "Records on this phone" footnote)', () => {
  it('§10 is true for a parked facility', async () => {
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked')] });
    await loadKept();
    expect(isKept(NORTH.origin)).toBe(true);
  });

  it('§10 is false for the open facility', async () => {
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'open')] });
    await loadKept();
    expect(isKept(NORTH.origin)).toBe(false);
  });

  it('§10 is false for a facility being erased', async () => {
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'erasing')] });
    await loadKept();
    expect(isKept(NORTH.origin)).toBe(false);
  });

  it('§10 is false for a facility that was never opened on this phone', async () => {
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked')] });
    await loadKept();
    expect(isKept(SOUTH.origin)).toBe(false);
  });

  it('§10 tells each facility apart', async () => {
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked'), entry('bbbbbbbbbbbbbbbb', SOUTH, 'open')] });
    await loadKept();
    expect([isKept(NORTH.origin), isKept(SOUTH.origin)]).toEqual([true, false]);
  });

  it('§10 follows the index when it is loaded again (a parked facility that became open)', async () => {
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked')] });
    await loadKept();
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'open')] });
    await loadKept();
    expect(isKept(NORTH.origin)).toBe(false);
  });

  it('§1 is false when the index is unreadable (nothing is shown as kept for it)', async () => {
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked')] });
    await loadKept();
    await seed('not json');
    await loadKept();
    expect(isKept(NORTH.origin)).toBe(false);
  });
});

describe('§10 subscribeKept', () => {
  it('§10 returns an unsubscribe function', () => {
    const stop = subscribeKept(jest.fn());
    expect(typeof stop).toBe('function');
    stop();
  });

  it('§10 listeners run after a load whose parked set differs from the cache', async () => {
    const listener = jest.fn();
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'open')] });
    await loadKept();
    const stop = subscribeKept(listener);
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked')] });
    await loadKept();
    stop();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(isKept(NORTH.origin)).toBe(true);
  });

  it('§10 listeners do not run on a load that changes nothing', async () => {
    const listener = jest.fn();
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked')] });
    await loadKept();
    const stop = subscribeKept(listener);
    await loadKept();
    stop();
    expect(listener).not.toHaveBeenCalled();
  });

  it('§10 a load that changes only an unparked entry does not run listeners (the parked set is what is watched)', async () => {
    const listener = jest.fn();
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked'), entry('bbbbbbbbbbbbbbbb', SOUTH, 'open')] });
    await loadKept();
    const stop = subscribeKept(listener);
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked'), entry('bbbbbbbbbbbbbbbb', SOUTH, 'erasing')] });
    await loadKept();
    stop();
    expect(listener).not.toHaveBeenCalled();
  });

  it('§10 listeners run when an unreadable index empties the cache', async () => {
    const listener = jest.fn();
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked')] });
    await loadKept();
    const stop = subscribeKept(listener);
    await seed('not json');
    await loadKept();
    stop();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('§10 an unsubscribed listener is not run again', async () => {
    const listener = jest.fn();
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'open')] });
    await loadKept();
    const stop = subscribeKept(listener);
    stop();
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked')] });
    await loadKept();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('§1, §10 answers of Development, 2026-12-09', () => {
  it('§1 a missing index answers { owner: null, entries: [] }', async () => {
    expect(await loadKept()).toEqual({ owner: null, entries: [] });
  });

  it('§10 isKept is false before the first loadKept, and true after it', async () => {
    let fresh!: typeof import('@/features/kept-facilities/keptIndex');
    let storage!: typeof AsyncStorage;
    jest.isolateModules(() => {
      fresh = require('@/features/kept-facilities/keptIndex');
      const asyncStorageModule = require('@react-native-async-storage/async-storage');
      storage = asyncStorageModule.default ?? asyncStorageModule;
    });
    await storage.setItem(INDEX_KEY, JSON.stringify({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked')] }));
    expect(fresh.isKept(NORTH.origin)).toBe(false);
    await fresh.loadKept();
    expect(fresh.isKept(NORTH.origin)).toBe(true);
  });
});

describe('WH-585 getKeptOrigins snapshot stability', () => {
  it('returns the exact same ReadonlySet reference across repeated calls and when loadKept or updateKept leaves parked origins unchanged', async () => {
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked'), entry('bbbbbbbbbbbbbbbb', SOUTH, 'open')] });
    await loadKept();
    const initial = getKeptOrigins();

    expect(getKeptOrigins()).toBe(initial);
    expect(Array.from(initial)).toEqual([NORTH.origin]);

    await loadKept();
    expect(getKeptOrigins()).toBe(initial);

    await updateKept((current) => ({
      ...current,
      entries: current.entries.map((item) =>
        item.server.origin === SOUTH.origin
          ? { ...item, state: 'erasing' }
          : { ...item, checkedAt: 1_700_000_123_000 }
      ),
    }));
    expect(getKeptOrigins()).toBe(initial);
  });

  it('returns a new ReadonlySet reference with the updated origins when a parked entry is added or removed', async () => {
    await seed({ owner: 'central-user-1', entries: [entry('aaaaaaaaaaaaaaaa', NORTH, 'parked'), entry('bbbbbbbbbbbbbbbb', SOUTH, 'open')] });
    await loadKept();
    const initial = getKeptOrigins();
    expect(Array.from(initial)).toEqual([NORTH.origin]);

    await updateKept((current) => ({
      ...current,
      entries: current.entries.map((item) =>
        item.server.origin === SOUTH.origin ? { ...item, state: 'parked' } : item
      ),
    }));
    const afterAdd = getKeptOrigins();
    expect(afterAdd).not.toBe(initial);
    expect(afterAdd).toEqual(new Set([NORTH.origin, SOUTH.origin]));

    await updateKept((current) => ({
      ...current,
      entries: current.entries.filter((item) => item.server.origin !== NORTH.origin),
    }));
    const afterRemove = getKeptOrigins();
    expect(afterRemove).not.toBe(afterAdd);
    expect(afterRemove).toEqual(new Set([SOUTH.origin]));
  });
});
