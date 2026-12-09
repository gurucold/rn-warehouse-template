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
 *  - `@/features/phone-copy/copyDriver`: `copyFileOf(fid)` = 'phone-copy-<fid>.db' (section 1 table). ASSUMED module: the table row
 *    that replaces COPY_FILE (copyDriver.ts:29) names `copyFileOf(fid)`; section 10 gives no path.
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
  const seedIndex = (legacyFiles: boolean) => AsyncStorage.setItem('kept_facilities_v1', JSON.stringify({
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
    await seedIndex(true);
    const phone = bootPhone();
    expect(await markerOf(phone, SCOPE_N)).toBe('old-record');
    expect(fakeDatabaseNames()).toEqual([LEGACY_FILE]);
    expect(env.secure.has(keyName(FID_N))).toBe(false);
  });

  it('§9 when that copy is next reloaded, the new copy has the per-facility file and key and the legacy ones are gone', async () => {
    bootPhone();
    await oldInstall(SCOPE_N);
    await seedIndex(true);
    const phone = bootPhone();
    await phone.copyDb.openCopy(SCOPE_N);
    await phone.copyDb.replaceWithEmptyCopy(SCOPE_N);
    expect(fakeDatabaseNames()).toEqual([dbName(FID_N)]);
    expect(env.secure.has(keyName(FID_N))).toBe(true);
    expect(env.secure.has(LEGACY_KEY)).toBe(false);
    const stored = JSON.parse((await AsyncStorage.getItem('kept_facilities_v1'))!) as { entries: Array<{ legacyFiles?: true }> };
    expect(stored.entries[0]!.legacyFiles).toBeUndefined();
  });

  it('§9 erasing the legacy facility\'s copy removes the single file and key', async () => {
    bootPhone();
    await oldInstall(SCOPE_N);
    await seedIndex(true);
    const phone = bootPhone();
    await phone.copyDb.eraseCopy();
    expect(fakeDatabaseNames()).toEqual([]);
    expect(env.secure.has(LEGACY_KEY)).toBe(false);
  });

  it('§9 a single-slot file for a facility with no legacyFiles entry is never opened for it', async () => {
    bootPhone();
    await oldInstall(SCOPE_N);
    await seedIndex(false);
    const phone = bootPhone();
    expect(await markerOf(phone, SCOPE_N)).toBeNull();
  });

  it.todo('QUESTION for Development (§9): which function adopts the single slot at the first start (writes the index entry with legacyFiles: true)? Section 10 names none; reconcileKept is "at every start", the adoption is "at the first start of the new build". Tests of the adoption (a selected facility + secure_phone_copy_key whose scope names it -> entry with legacyFiles; no selected facility or no matching key -> legacy copy erased; repeating it changes nothing) wait for the name.');
  it.todo('QUESTION for Development (§9): photoDirectory(fid) and erasePhotoFolder(fid) are synchronous/plain in section 10; for the legacy facility they must point at phone-copy-photos/ itself. How do they know the entry is legacy (index read first, or a cached flag)?');
  it.todo('QUESTION for Development (§1): the module that exports copyFileOf(fid) (copyDriver.ts replaces COPY_FILE), and is COPY_FILE still exported for the legacy name?');
});
