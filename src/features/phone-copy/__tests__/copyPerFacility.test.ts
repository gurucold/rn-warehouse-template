/**
 * WH-543, slice 2 (contract product/tech/wh-543-keep-facility-records.md sections 1, 8, 9, 10, 13): the copy file, its key
 * and the photo folder are named per facility (slot id `fid`), so each kept facility has its own file, its own key and its
 * own photos, and the key of a facility that is not open is never read.
 *
 * Real: copyDb, copyKey, copyDriver, photoFolder, copySchema, the sync engine. Faked at the edge: expo-sqlite, secure store,
 * expo-file-system, the server (tests/phoneCopy/*), as the other phone-copy tests do.
 *
 * ===== AGREE WITH DEVELOPMENT (names section 10 gives; assumptions are marked ASSUMED) =====
 *  - `@/features/kept-facilities/facilitySlot`: `facilitySlotId({origin, instanceId})` (slice 1).
 *  - `@/features/phone-copy/copyDriver`: `copyFileOf(fid)` = 'phone-copy-<fid>.db'; `COPY_FILE` is removed and the old name is
 *    `LEGACY_COPY_FILE = 'phone-copy.db'` (section 15 answer 1).
 *  - `@/features/kept-facilities/facilitySlot`: `fidOfScope(scope)` (answer 1): the fid of a copy from its scope, null when it does not parse.
 *  - `@/features/kept-facilities/adoptSingleSlot`: `adoptSingleSlot(selected)` (answer 2), which uses `eraseLegacyCopy()` of copyDb.
 *  - `@/features/kept-facilities/keptIndex`: `legacyFid()`, `clearLegacyFiles(fid)` (answer 3).
 *  - `bootPhone()` loads every module afresh, AsyncStorage's mock included: the index is written and read through `phoneStorage()`,
 *    the storage of the app that is running, after the last boot.
 *  - `@/features/phone-copy/copyKey`: `loadCopyKey(fid)`, `makeCopyKey(fid, scope)`, `forgetCopyKey(fid)`; secure-store key
 *    `secure_phone_copy_key.<fid>`, same JSON `{scope, keyHex}`, same WHEN_UNLOCKED_THIS_DEVICE_ONLY.
 *  - `@/features/phone-copy/photoFolder`: `photoDirectory(fid)` = `phone-copy-photos/<fid>/`, `erasePhotoFolder(fid)`.
 *  - `@/features/phone-copy/copyDb`: `openCopy(scope)` (fid taken from the scope's origin and instance), `closeCopy()`,
 *    `eraseCopy()` (the open facility's), `eraseCopyOf(fid)` (a kept one), `replaceWithEmptyCopy(scope)`.
 *  - The legacy slot (section 9) is seeded through the kept index `kept_facilities_v1` with `legacyFiles: true`.
 * ===========================================================================================
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { env, eraseEverything, mockFactories, resetEnv, bootPhone, type Phone } from '@/tests/phoneCopy/phoneEnv';
import { fakeDatabaseNames } from '@/tests/phoneCopy/fakeExpoSqlite';
import { DOCUMENT_DIRECTORY, fileSystemModule, files } from '@/tests/phoneCopy/fakeFiles';
import { grnRow } from '@/tests/phoneCopy/fakeFeed';
import { facilitySlotId } from '@/features/kept-facilities/facilitySlot';

jest.mock('@/lib/queryClient', () => ({ queryClient: { cancelQueries: jest.fn(async () => {}), clear: jest.fn() } }));
jest.mock('@/features/item-pricing/useItemRates', () => ({ clearItemRatesCache: jest.fn() }));
jest.mock('@/features/item-pricing/useStandardRate', () => ({ clearStandardRateCache: jest.fn() }));
jest.mock('@/services/autocomplete-service', () => ({ clearAutocompleteCache: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ sweepSharedDocuments: jest.fn(async () => {}) }));
jest.mock('@/config/lanPhotos', () => ({ sweepLanPhotos: jest.fn(async () => {}) }));
jest.mock('expo-image', () => ({ Image: { clearDiskCache: jest.fn(async () => true), clearMemoryCache: jest.fn(async () => true) } }));
jest.mock('expo-file-system/legacy', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule(), { virtual: true });

// bootPhone() takes the phone's files from here: this file's fake holds them (as photoStore.test.ts does).
const plainFiles = mockFactories.fileSystem;
beforeAll(() => { mockFactories.fileSystem = fileSystemModule as never; });
afterAll(() => { mockFactories.fileSystem = plainFiles; });

const NORTH = { origin: 'https://north-cold.example.test', instanceId: 'instance-north' };
const SOUTH = { origin: 'https://south-cold.example.test', instanceId: 'instance-south' };
const FID_N = facilitySlotId(NORTH);
const FID_S = facilitySlotId(SOUTH);
const scopeOf = (facility: { origin: string; instanceId: string }, user = 'user-1') =>
  JSON.stringify([facility.origin, facility.instanceId, user]);
const SCOPE_N = scopeOf(NORTH);
const SCOPE_S = scopeOf(SOUTH);
const keyName = (fid: string) => `secure_phone_copy_key.${fid}`;
const LEGACY_KEY = 'secure_phone_copy_key';
const dbName = (fid: string) => `phone-copy-${fid}.db`;
/** AsyncStorage as the app started by the last bootPhone() sees it (each boot has its own mock). */
const phoneStorage = () => {
  const loaded = require('@react-native-async-storage/async-storage') as { default?: typeof AsyncStorage };
  return loaded.default ?? (loaded as unknown as typeof AsyncStorage);
};

beforeEach(async () => {
  resetEnv();
  files.reset();
  await AsyncStorage.clear();
});
afterEach(async () => { await eraseEverything(); });

const marker = async (phone: Phone, scope: string, value = 'kept') => {
  const db = await phone.copyDb.openCopy(scope);
  await db.run("INSERT OR REPLACE INTO meta(k, v) VALUES ('marker', ?)", [value]);
};
const markerOf = async (phone: Phone, scope: string) => {
  const db = await phone.copyDb.openCopy(scope);
  return (await db.all<{ v: string }>("SELECT v FROM meta WHERE k = 'marker'"))[0]?.v ?? null;
};
const photoUri = (fid: string, name = 'photo-1') => `${DOCUMENT_DIRECTORY}phone-copy-photos/${fid}/${name}`;

describe('§1 file name', () => {
  it('§1 the copy file is phone-copy-<fid>.db', () => {
    const { copyFileOf } = require('@/features/phone-copy/copyDriver') as typeof import('@/features/phone-copy/copyDriver');
    expect(copyFileOf(FID_N)).toBe(`phone-copy-${FID_N}.db`);
  });

  it('§15.1 the single-slot name is LEGACY_COPY_FILE, and COPY_FILE is no longer exported', () => {
    const driver = require('@/features/phone-copy/copyDriver') as typeof import('@/features/phone-copy/copyDriver');
    expect(driver.LEGACY_COPY_FILE).toBe('phone-copy.db');
    expect('COPY_FILE' in driver).toBe(false);
  });

  it('§15.1 fidOfScope gives the slot id of the scope\'s facility, whoever the person is', () => {
    const { fidOfScope } = require('@/features/kept-facilities/facilitySlot') as typeof import('@/features/kept-facilities/facilitySlot');
    expect(fidOfScope(SCOPE_N)).toBe(FID_N);
    expect(fidOfScope(scopeOf(NORTH, 'user-2'))).toBe(FID_N);
    expect(fidOfScope(SCOPE_S)).toBe(FID_S);
  });

  it('§15.1 fidOfScope is null for a scope that does not parse', () => {
    const { fidOfScope } = require('@/features/kept-facilities/facilitySlot') as typeof import('@/features/kept-facilities/facilitySlot');
    expect(fidOfScope('not json')).toBeNull();
    expect(fidOfScope('')).toBeNull();
  });

  it('§1 openCopy makes the file of the scope\'s facility, and no single phone-copy.db', async () => {
    const phone = bootPhone();
    await phone.copyDb.openCopy(SCOPE_N);
    expect(fakeDatabaseNames()).toEqual([dbName(FID_N)]);
  });

  it('§1 two facilities have two files side by side', async () => {
    const phone = bootPhone();
    await phone.copyDb.openCopy(SCOPE_N);
    await phone.copyDb.openCopy(SCOPE_S);
    expect([...fakeDatabaseNames()].sort()).toEqual([dbName(FID_N), dbName(FID_S)].sort());
  });
});

describe('§1, §8 the key', () => {
  it('§1 is kept under secure_phone_copy_key.<fid> with the same value shape and WHEN_UNLOCKED_THIS_DEVICE_ONLY', async () => {
    const phone = bootPhone();
    const made = await phone.copyKey.makeCopyKey(FID_N, SCOPE_N);
    const write = env.secureWrites.find(w => w.key === keyName(FID_N))!;
    expect(JSON.parse(write.value)).toEqual({ scope: SCOPE_N, keyHex: made.keyHex });
    expect(write.options).toMatchObject({ keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' });
    expect(made.keyHex).toMatch(/^[0-9a-f]{64}$/);
    expect(env.secure.has(LEGACY_KEY)).toBe(false);
  });

  it('§8 each facility has its own key: never shared, and one does not replace the other', async () => {
    const phone = bootPhone();
    const north = await phone.copyKey.makeCopyKey(FID_N, SCOPE_N);
    const south = await phone.copyKey.makeCopyKey(FID_S, SCOPE_S);
    expect(north.keyHex).not.toBe(south.keyHex);
    expect((await phone.copyKey.loadCopyKey(FID_N))?.keyHex).toBe(north.keyHex);
    expect((await phone.copyKey.loadCopyKey(FID_S))?.keyHex).toBe(south.keyHex);
  });

  it('§1 loadCopyKey of a facility with no key is null', async () => {
    const phone = bootPhone();
    await phone.copyKey.makeCopyKey(FID_N, SCOPE_N);
    expect(await phone.copyKey.loadCopyKey(FID_S)).toBeNull();
  });

  it('§1 forgetCopyKey(fid) removes that facility\'s key only, and never throws', async () => {
    const phone = bootPhone();
    await phone.copyKey.makeCopyKey(FID_N, SCOPE_N);
    await phone.copyKey.makeCopyKey(FID_S, SCOPE_S);
    await phone.copyKey.forgetCopyKey(FID_N);
    expect(await phone.copyKey.loadCopyKey(FID_N)).toBeNull();
    expect(await phone.copyKey.loadCopyKey(FID_S)).not.toBeNull();
    const SecureStore = require('expo-secure-store') as { deleteItemAsync: jest.Mock };
    SecureStore.deleteItemAsync.mockRejectedValueOnce(new Error('keystore locked'));
    await expect(phone.copyKey.forgetCopyKey(FID_S)).resolves.toBeUndefined();
  });

  it('§8 opening the open facility\'s copy never reads the key of a facility that is not open', async () => {
    const phone = bootPhone();
    await phone.copyKey.makeCopyKey(FID_S, SCOPE_S);
    const SecureStore = require('expo-secure-store') as { getItemAsync: jest.Mock };
    SecureStore.getItemAsync.mockClear();
    await phone.copyDb.openCopy(SCOPE_N);
    const read = SecureStore.getItemAsync.mock.calls.map(call => call[0] as string);
    expect(read).toContain(keyName(FID_N));
    expect(read).not.toContain(keyName(FID_S));
  });

  it('§13 a key that cannot be read at reopen counts as unreadable and erases nothing (WH-365)', async () => {
    await marker(bootPhone(), SCOPE_N);
    const second = bootPhone();
    const SecureStore = require('expo-secure-store') as { getItemAsync: jest.Mock };
    SecureStore.getItemAsync.mockRejectedValueOnce(new Error('keystore locked'));
    await expect(second.copyDb.openCopy(SCOPE_N)).rejects.toMatchObject({ name: 'CopyKeyUnreadableError' });
    expect(fakeDatabaseNames()).toEqual([dbName(FID_N)]);
    expect(env.secure.has(keyName(FID_N))).toBe(true);
    expect(await markerOf(bootPhone(), SCOPE_N)).toBe('kept');
  });
});

describe('§1, §2 one handle, the file chosen from the scope\'s facility', () => {
  it('§3 a facility\'s records are still there after another facility was open (switch and reopen)', async () => {
    const phone = bootPhone();
    await marker(phone, SCOPE_N, 'north-record');
    const keyBefore = (await phone.copyKey.loadCopyKey(FID_N))!.keyHex;
    await marker(phone, SCOPE_S, 'south-record');
    expect(await markerOf(phone, SCOPE_N)).toBe('north-record');
    expect(await markerOf(phone, SCOPE_S)).toBe('south-record');
    expect((await phone.copyKey.loadCopyKey(FID_N))!.keyHex).toBe(keyBefore);
  });

  it('§3 the records are there after the app was killed and started again', async () => {
    await marker(bootPhone(), SCOPE_N, 'north-record');
    expect(await markerOf(bootPhone(), SCOPE_N)).toBe('north-record');
  });

  it('§13 a kept copy that is another person\'s is erased and made again for the new person, the other facility untouched', async () => {
    const phone = bootPhone();
    await marker(phone, SCOPE_N, 'first-person');
    await marker(phone, SCOPE_S, 'south-record');
    const oldKey = (await phone.copyKey.loadCopyKey(FID_N))!.keyHex;
    const next = bootPhone();
    expect(await markerOf(next, scopeOf(NORTH, 'user-2'))).toBeNull();
    expect((await next.copyKey.loadCopyKey(FID_N))!.keyHex).not.toBe(oldKey);
    expect(await markerOf(next, SCOPE_S)).toBe('south-record');
  });

  it('§3 replaceWithEmptyCopy(scope) goes into the same fid with a new key, the other facility untouched', async () => {
    const phone = bootPhone();
    await marker(phone, SCOPE_N, 'north-record');
    await marker(phone, SCOPE_S, 'south-record');
    const oldKey = (await phone.copyKey.loadCopyKey(FID_N))!.keyHex;
    await phone.copyDb.replaceWithEmptyCopy(SCOPE_N);
    expect([...fakeDatabaseNames()].sort()).toEqual([dbName(FID_N), dbName(FID_S)].sort());
    expect((await phone.copyKey.loadCopyKey(FID_N))!.keyHex).not.toBe(oldKey);
    expect(await markerOf(phone, SCOPE_N)).toBeNull();
    expect(await markerOf(phone, SCOPE_S)).toBe('south-record');
  });
});

describe('§1, §4 erasing', () => {
  it('§4 eraseCopy() erases the open facility\'s file, key and photos, and keeps a kept facility\'s', async () => {
    const phone = bootPhone();
    await marker(phone, SCOPE_S, 'south-record');
    await marker(phone, SCOPE_N, 'north-record');
    files.held.set(photoUri(FID_N), 10);
    files.held.set(photoUri(FID_S), 10);
    await phone.copyDb.eraseCopy();
    expect(fakeDatabaseNames()).toEqual([dbName(FID_S)]);
    expect(env.secure.has(keyName(FID_N))).toBe(false);
    expect(env.secure.has(keyName(FID_S))).toBe(true);
    expect(files.photos()).toEqual([photoUri(FID_S)]);
  });

  it('§4 eraseCopyOf(fid) erases a kept facility\'s file, key and photos and leaves the open one', async () => {
    const phone = bootPhone();
    await marker(phone, SCOPE_S, 'south-record');
    await marker(phone, SCOPE_N, 'north-record');
    files.held.set(photoUri(FID_N), 10);
    files.held.set(photoUri(FID_S), 10);
    await phone.copyDb.eraseCopyOf(FID_S);
    expect(fakeDatabaseNames()).toEqual([dbName(FID_N)]);
    expect(env.secure.has(keyName(FID_S))).toBe(false);
    expect(env.secure.has(keyName(FID_N))).toBe(true);
    expect(files.photos()).toEqual([photoUri(FID_N)]);
    expect(await markerOf(phone, SCOPE_N)).toBe('north-record');
  });

  it('§4 eraseCopyOf never throws, with nothing on the phone', async () => {
    const phone = bootPhone();
    await expect(phone.copyDb.eraseCopyOf(FID_S)).resolves.toBeUndefined();
  });

  it('§4 the key goes before the file (a file with no key is unreadable from then on)', async () => {
    const phone = bootPhone();
    await marker(phone, SCOPE_S, 'south-record');
    await marker(phone, SCOPE_N, 'north-record');
    const SecureStore = require('expo-secure-store') as { deleteItemAsync: jest.Mock };
    let fileWhenKeyWentAway: string[] | null = null;
    SecureStore.deleteItemAsync.mockImplementation(async (key: string) => {
      if (key === keyName(FID_S)) fileWhenKeyWentAway = fakeDatabaseNames();
      env.secure.delete(key);
    });
    await phone.copyDb.eraseCopyOf(FID_S);
    expect(fileWhenKeyWentAway).toContain(dbName(FID_S));
    expect(fakeDatabaseNames()).not.toContain(dbName(FID_S));
  });
});

describe('§3, §10 closeCopy (a switch keeps the file and key)', () => {
  const DROPPED = new Set(['dispatch', 'dispatch_trl', 'dispatch_images', 'invoice', 'invoice_trl', 'payments', 'orders', 'order_items']);
  function filterKeptFeed() {
    const rpc = env.feed.rpc;
    env.feed.rpc = async (name: string, args: Record<string, unknown> = {}) => {
      const answer = await rpc(name, args);
      const data = answer.data as { entities?: unknown[] } | null;
      if (!data?.entities) return answer;
      if (name === 'get_sync_start') return { ...answer, data: { ...data, entities: (data.entities as string[]).filter(e => !DROPPED.has(e)) } };
      if (name === 'get_sync_checksums') return { ...answer, data: { ...data, entities: (data.entities as Array<{ e: string }>).filter(e => !DROPPED.has(e.e)) } };
      return answer;
    };
  }

  it('§3 closes the handle but leaves the file, its key and its records', async () => {
    const phone = bootPhone();
    await marker(phone, SCOPE_N, 'north-record');
    await phone.copyDb.closeCopy();
    expect(phone.copyDb.currentCopy()).toBeNull();
    expect(fakeDatabaseNames()).toEqual([dbName(FID_N)]);
    expect(env.secure.has(keyName(FID_N))).toBe(true);
    expect(await markerOf(bootPhone(), SCOPE_N)).toBe('north-record');
  });

  it('§3 stops the engine and returns the published state to a phone with no copy, the file kept', async () => {
    filterKeptFeed();
    env.feed.rows.goodsreceived.push(grnRow('g1'));
    const phone = bootPhone();
    await phone.engine.startPhoneCopy();
    expect(await phone.engine.syncNow('open')).toBe('done');
    expect(phone.syncStore.getSyncSnapshot().phase).toBe('ready');
    await phone.copyDb.closeCopy();
    expect(phone.syncStore.getSyncSnapshot().phase).toBe('empty');
    // The engine opens the copy of the facility bootPhone() signs in at.
    expect(fakeDatabaseNames()).toEqual([dbName(facilitySlotId({ origin: 'https://warehouse.example.test', instanceId: 'instance-a' }))]);
  });

  it('§3 never throws, with no copy open', async () => {
    const phone = bootPhone();
    await expect(phone.copyDb.closeCopy()).resolves.toBeUndefined();
  });
});

describe('§1 photo folder', () => {
  it('§1 photoDirectory(fid) is phone-copy-photos/<fid>', () => {
    const phone = bootPhone();
    void phone;
    const { photoDirectory } = require('@/features/phone-copy/photoFolder') as typeof import('@/features/phone-copy/photoFolder');
    expect(photoDirectory(FID_N).uri.replace(/\/+$/, '')).toBe(`${DOCUMENT_DIRECTORY}phone-copy-photos/${FID_N}`);
  });

  it('§1 erasePhotoFolder(fid) removes that facility\'s photos only, and never throws', async () => {
    bootPhone();
    const { erasePhotoFolder } = require('@/features/phone-copy/photoFolder') as typeof import('@/features/phone-copy/photoFolder');
    files.held.set(photoUri(FID_N, 'a'), 5);
    files.held.set(photoUri(FID_N, 'b'), 5);
    files.held.set(photoUri(FID_S, 'a'), 5);
    await erasePhotoFolder(FID_N);
    expect(files.photos()).toEqual([photoUri(FID_S, 'a')]);
    await expect(erasePhotoFolder(FID_N)).resolves.toBeUndefined();
  });
});

describe('§9 an install that already has a copy (the single slot)', () => {
  const LEGACY_FILE = 'phone-copy.db';
  const server = { ...NORTH, displayName: 'North', companyName: 'North Cold Store' };
  const seedIndex = (legacyFiles: boolean) => phoneStorage().setItem('kept_facilities_v1', JSON.stringify({
    owner: 'central-user-1',
    entries: [{ fid: FID_N, server, state: 'open', ...(legacyFiles ? { legacyFiles: true } : {}), lastOpenedAt: 1_700_000_000_000, checkedAt: null }],
  }));
  /** What today's build left: the single file and the single key, made the way the old openCopy made them. */
  async function oldInstall(scope: string) {
    const { openExpoDriver } = require('@/features/phone-copy/copyDriver') as typeof import('@/features/phone-copy/copyDriver');
    const { createSchema, SCHEMA_VERSION } = require('@/features/phone-copy/copySchema') as typeof import('@/features/phone-copy/copySchema');
    const keyHex = 'ab'.repeat(32);
    const db = await openExpoDriver(LEGACY_FILE, keyHex);
    await db.transaction(async tx => {
      await createSchema(tx);
      await tx.run("INSERT OR REPLACE INTO meta (k, v) VALUES ('schema_version', ?), ('scope', ?), ('phase', 'empty'), ('marker', 'old-record')", [String(SCHEMA_VERSION), scope]);
    });
    await db.close();
    env.secure.set(LEGACY_KEY, JSON.stringify({ scope, keyHex }));
    return keyHex;
  }

  it('§9 a facility marked legacyFiles goes on using phone-copy.db and the single key: nobody downloads again', async () => {
    bootPhone();
    await oldInstall(SCOPE_N);
    const phone = bootPhone();
    await seedIndex(true);
    expect(await markerOf(phone, SCOPE_N)).toBe('old-record');
    expect(fakeDatabaseNames()).toEqual([LEGACY_FILE]);
    expect(env.secure.has(keyName(FID_N))).toBe(false);
  });

  it('§9 when that copy is next reloaded, the new copy has the per-facility file and key and the legacy ones are gone', async () => {
    bootPhone();
    await oldInstall(SCOPE_N);
    const phone = bootPhone();
    await seedIndex(true);
    await phone.copyDb.openCopy(SCOPE_N);
    await phone.copyDb.replaceWithEmptyCopy(SCOPE_N);
    expect(fakeDatabaseNames()).toEqual([dbName(FID_N)]);
    expect(env.secure.has(keyName(FID_N))).toBe(true);
    expect(env.secure.has(LEGACY_KEY)).toBe(false);
    const rawIndex = await phoneStorage().getItem('kept_facilities_v1');
    expect(rawIndex).not.toBeNull();
    if (!rawIndex) throw new Error('Expected kept_facilities_v1');
    const stored = JSON.parse(rawIndex) as { entries: Array<{ legacyFiles?: true }> };
    const [firstEntry] = stored.entries;
    expect(firstEntry).toBeDefined();
    if (!firstEntry) throw new Error('Expected index entry');
    expect(firstEntry.legacyFiles).toBeUndefined();
  });

  it('§9 erasing the legacy facility\'s copy removes the single file and key', async () => {
    bootPhone();
    await oldInstall(SCOPE_N);
    const phone = bootPhone();
    await seedIndex(true);
    await phone.copyDb.eraseCopy();
    expect(fakeDatabaseNames()).toEqual([]);
    expect(env.secure.has(LEGACY_KEY)).toBe(false);
  });

  it('§9 a single-slot file for a facility with no legacyFiles entry is never opened for it', async () => {
    bootPhone();
    await oldInstall(SCOPE_N);
    const phone = bootPhone();
    await seedIndex(false);
    expect(await markerOf(phone, SCOPE_N)).toBeNull();
  });

  describe('§15.3 the legacy facility\'s photos are the files directly in phone-copy-photos/', () => {
    const legacyPhoto = (name: string) => `${DOCUMENT_DIRECTORY}phone-copy-photos/${name}`;
    const keptIndex = () => require('@/features/kept-facilities/keptIndex') as typeof import('@/features/kept-facilities/keptIndex');
    const photoFolder = () => require('@/features/phone-copy/photoFolder') as typeof import('@/features/phone-copy/photoFolder');

    it('§15.3 legacyFid() is null before the first loadKept, and the legacy entry\'s fid after it', async () => {
      bootPhone();
      await seedIndex(true);
      expect(keptIndex().legacyFid()).toBeNull();
      await keptIndex().loadKept();
      expect(keptIndex().legacyFid()).toBe(FID_N);
    });

    it('§15.3 legacyFid() is null when no entry is legacy, and for an unreadable index', async () => {
      bootPhone();
      await seedIndex(false);
      await keptIndex().loadKept();
      expect(keptIndex().legacyFid()).toBeNull();
      await seedIndex(true);
      await keptIndex().loadKept();
      expect(keptIndex().legacyFid()).toBe(FID_N);
      await phoneStorage().setItem('kept_facilities_v1', '{ not json');
      await keptIndex().loadKept();
      expect(keptIndex().legacyFid()).toBeNull();
    });

    it('§15.3 photoDirectory(fid) is phone-copy-photos/ itself for the legacy facility, and <fid>/ for every other', async () => {
      bootPhone();
      await seedIndex(true);
      await keptIndex().loadKept();
      expect(photoFolder().photoDirectory(FID_N).uri.replace(/\/+$/, '')).toBe(`${DOCUMENT_DIRECTORY}phone-copy-photos`);
      expect(photoFolder().photoDirectory(FID_S).uri.replace(/\/+$/, '')).toBe(`${DOCUMENT_DIRECTORY}phone-copy-photos/${FID_S}`);
    });

    it('§15.3 erasePhotoFolder(legacy fid) deletes the files directly in the folder, never another facility\'s sub-folder', async () => {
      bootPhone();
      await seedIndex(true);
      await keptIndex().loadKept();
      files.held.set(legacyPhoto('old-1'), 5);
      files.held.set(legacyPhoto('old-2'), 5);
      files.held.set(photoUri(FID_S, 'a'), 5);
      await photoFolder().erasePhotoFolder(FID_N);
      expect(files.photos()).toEqual([photoUri(FID_S, 'a')]);
    });

    it('§15.3 erasePhotoFolder of another facility leaves the legacy facility\'s files', async () => {
      bootPhone();
      await seedIndex(true);
      await keptIndex().loadKept();
      files.held.set(legacyPhoto('old-1'), 5);
      files.held.set(photoUri(FID_S, 'a'), 5);
      await photoFolder().erasePhotoFolder(FID_S);
      expect(files.photos()).toEqual([legacyPhoto('old-1')]);
    });

    it('§15.3 clearLegacyFiles(fid) removes the flag and keeps the entry; legacyFid() is null from then on', async () => {
      bootPhone();
      await seedIndex(true);
      await keptIndex().loadKept();
      await keptIndex().clearLegacyFiles(FID_N);
      const stored = JSON.parse((await phoneStorage().getItem('kept_facilities_v1'))!) as { owner: string; entries: Array<Record<string, unknown>> };
      expect(stored.owner).toBe('central-user-1');
      expect(stored.entries).toEqual([{ fid: FID_N, server, state: 'open', lastOpenedAt: 1_700_000_000_000, checkedAt: null }]);
      expect(keptIndex().legacyFid()).toBeNull();
    });

    it('§15.3 erasing the legacy facility\'s copy removes its photos and clears the flag; another facility\'s photos stay', async () => {
      bootPhone();
      await oldInstall(SCOPE_N);
      const phone = bootPhone();
      await seedIndex(true);
      files.held.set(legacyPhoto('old-1'), 5);
      files.held.set(photoUri(FID_S, 'a'), 5);
      await phone.copyDb.openCopy(SCOPE_N);
      await phone.copyDb.eraseCopy();
      expect(files.photos()).toEqual([photoUri(FID_S, 'a')]);
      const stored = JSON.parse((await phoneStorage().getItem('kept_facilities_v1'))!) as { entries: Array<{ fid: string; legacyFiles?: true }> };
      expect(stored.entries.find(entry => entry.fid === FID_N)?.legacyFiles).toBeUndefined();
    });
  });

  describe('§15.2 adoptSingleSlot(selected): the first start of the new build', () => {
    const legacyPhoto = (name: string) => `${DOCUMENT_DIRECTORY}phone-copy-photos/${name}`;
    const adopt = (selected: typeof server | null) =>
      (require('@/features/kept-facilities/adoptSingleSlot') as typeof import('@/features/kept-facilities/adoptSingleSlot')).adoptSingleSlot(selected);
    const indexText = () => phoneStorage().getItem('kept_facilities_v1');
    const index = async () => JSON.parse((await indexText()) ?? 'null') as { owner: string | null; entries: Array<Record<string, unknown>> } | null;
    /** The old build's phone, then the new build started on it. */
    async function upgraded(scope = SCOPE_N) {
      bootPhone();
      await oldInstall(scope);
      files.held.set(legacyPhoto('old-1'), 5);
      return bootPhone();
    }

    it('§15.2 (d) the selected facility whose scope the single key names gets one entry: open, legacyFiles, owner unchanged', async () => {
      await upgraded();
      const before = Date.now();
      await adopt(server);
      const stored = await index();
      expect(stored).not.toBeNull();
      if (!stored) throw new Error('Expected index');
      expect(stored.owner).toBeNull();
      expect(stored.entries).toHaveLength(1);
      const [firstEntry] = stored.entries;
      expect(firstEntry).toBeDefined();
      if (!firstEntry) throw new Error('Expected adopted entry');
      expect(firstEntry).toMatchObject({ fid: FID_N, server, state: 'open', legacyFiles: true, checkedAt: null });
      expect(firstEntry.lastOpenedAt as number).toBeGreaterThanOrEqual(before);
      expect(firstEntry.lastOpenedAt as number).toBeLessThanOrEqual(Date.now());
    });

    it('§15.2 (d) nothing of the old copy is touched, and it opens with its records: nobody downloads again', async () => {
      const phone = await upgraded();
      await adopt(server);
      expect(fakeDatabaseNames()).toEqual([LEGACY_FILE]);
      expect(env.secure.has(LEGACY_KEY)).toBe(true);
      expect(files.photos()).toEqual([legacyPhoto('old-1')]);
      expect(await markerOf(phone, SCOPE_N)).toBe('old-record');
      expect(fakeDatabaseNames()).toEqual([LEGACY_FILE]);
    });

    it('§15.2 (d) the owner and the other entries of an index that exists stay as they were', async () => {
      await upgraded();
      const south = { fid: FID_S, server: { ...SOUTH, displayName: 'South', companyName: 'South Cold Store' }, state: 'parked', lastOpenedAt: 1_700_000_000_000, checkedAt: null };
      await phoneStorage().setItem('kept_facilities_v1', JSON.stringify({ owner: 'central-user-1', entries: [south] }));
      await adopt(server);
      const stored = (await index())!;
      expect(stored.owner).toBe('central-user-1');
      expect(stored.entries).toHaveLength(2);
      expect(stored.entries.find(entry => entry.fid === FID_S)).toEqual(south);
      expect(stored.entries.find(entry => entry.fid === FID_N)).toMatchObject({ state: 'open', legacyFiles: true });
    });

    it('§15.2 it is safe to repeat: a second start changes nothing', async () => {
      await upgraded();
      await adopt(server);
      const first = await indexText();
      await adopt(server);
      expect(await indexText()).toBe(first);
      expect(fakeDatabaseNames()).toEqual([LEGACY_FILE]);
      expect(env.secure.has(LEGACY_KEY)).toBe(true);
    });

    it('§15.2 (c) an index that already has a legacyFiles entry is left alone, with the old copy', async () => {
      await upgraded();
      await seedIndex(true);
      const before = await indexText();
      await adopt(null);
      expect(await indexText()).toBe(before);
      expect(fakeDatabaseNames()).toEqual([LEGACY_FILE]);
      expect(env.secure.has(LEGACY_KEY)).toBe(true);
    });

    it('§15.2 (e) no facility selected: the old copy is erased (key, file, the photos directly in the folder) and no entry is written', async () => {
      await upgraded();
      files.held.set(photoUri(FID_S, 'a'), 5);
      await adopt(null);
      expect(env.secure.has(LEGACY_KEY)).toBe(false);
      expect(fakeDatabaseNames()).toEqual([]);
      expect(files.photos()).toEqual([photoUri(FID_S, 'a')]);
      expect((await index())?.entries ?? []).toEqual([]);
    });

    it('§15.2 (e) the single key names another facility than the selected one: the old copy is erased and no entry is written', async () => {
      await upgraded(SCOPE_S);
      await adopt(server);
      expect(env.secure.has(LEGACY_KEY)).toBe(false);
      expect(fakeDatabaseNames()).toEqual([]);
      expect(files.photos()).toEqual([]);
      expect((await index())?.entries ?? []).toEqual([]);
    });

    it('§15.2 (e) the selected facility already has an entry without legacyFiles: the old copy is erased and the entry stays as it was', async () => {
      await upgraded();
      await seedIndex(false);
      const before = await indexText();
      await adopt(server);
      expect(await indexText()).toBe(before);
      expect(env.secure.has(LEGACY_KEY)).toBe(false);
      expect(fakeDatabaseNames()).toEqual([]);
    });

    it('§15.2 (e) a file with no key at all is erased too', async () => {
      await upgraded();
      env.secure.delete(LEGACY_KEY);
      await adopt(server);
      expect(fakeDatabaseNames()).toEqual([]);
      expect((await index())?.entries ?? []).toEqual([]);
    });

    it('§15.2 (e) the key goes before the file', async () => {
      await upgraded();
      const SecureStore = require('expo-secure-store') as { deleteItemAsync: jest.Mock };
      let filesWhenKeyWent: string[] | null = null;
      SecureStore.deleteItemAsync.mockImplementation(async (key: string) => {
        if (key === LEGACY_KEY) filesWhenKeyWent = fakeDatabaseNames();
        env.secure.delete(key);
      });
      await adopt(null);
      expect(filesWhenKeyWent).toEqual([LEGACY_FILE]);
      expect(fakeDatabaseNames()).toEqual([]);
    });

    it('§15.2 (b) an unreadable index: nothing more this start, nothing erased and nothing written', async () => {
      await upgraded();
      await phoneStorage().setItem('kept_facilities_v1', '{ not json');
      await adopt(null);
      expect(await indexText()).toBe('{ not json');
      expect(fakeDatabaseNames()).toEqual([LEGACY_FILE]);
      expect(env.secure.has(LEGACY_KEY)).toBe(true);
      expect(files.photos()).toEqual([legacyPhoto('old-1')]);
    });

    it('§15.2 (b) secure storage does not answer for the single key: nothing erased, nothing written, and it does not throw', async () => {
      await upgraded();
      const SecureStore = require('expo-secure-store') as { getItemAsync: jest.Mock };
      SecureStore.getItemAsync.mockImplementation(async (key: string) => {
        if (key === LEGACY_KEY) throw new Error('keystore locked');
        return env.secure.get(key) ?? null;
      });
      await expect(adopt(server)).resolves.toBeUndefined();
      expect(await indexText()).toBeNull();
      expect(fakeDatabaseNames()).toEqual([LEGACY_FILE]);
      expect(env.secure.has(LEGACY_KEY)).toBe(true);
    });

    it('§15.2 a phone with no old copy: nothing is written and nothing is erased', async () => {
      const phone = bootPhone();
      await marker(phone, SCOPE_S, 'south-record');
      await phone.copyDb.closeCopy();
      await adopt(server);
      expect((await index())?.entries ?? []).toEqual([]);
      expect(fakeDatabaseNames()).toEqual([dbName(FID_S)]);
      expect(env.secure.has(keyName(FID_S))).toBe(true);
    });

    it('§15.2 never throws, with a storage that fails', async () => {
      await upgraded();
      const setItem = jest.spyOn(phoneStorage(), 'setItem').mockRejectedValue(new Error('storage full'));
      try {
        await expect(adopt(server)).resolves.toBeUndefined();
      } finally {
        setItem.mockRestore();
      }
    });
  });
});
