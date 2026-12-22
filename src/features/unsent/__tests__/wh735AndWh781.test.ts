/**
 * WH-735 (three small repairs from WH-714/WH-722 review) & WH-781 (removed-photo wording in EN/GU across all 3 lists).
 *
 * Real: src/features/unsent (photosWhat, unsentRows, unsentQueue, unsentList), src/features/holding/heldWhat,
 * src/features/grn/offline-edit/grnEditKind, src/i18n.
 * Faked at the edge: expo-sqlite, files, NetInfo, AppState.
 */
import { eraseEverything, resetEnv, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { addPhoto, bootUnsent, keptPhotoFiles, rawRun, server } from '@/tests/unsent/unsentPhone';

const GRN = 'g-WH781';
const META = { grnNumber: '1234', customer: 'Fictional Traders' };

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-27T09:00:00+05:30') });
  resetEnv();
  files.reset();
  server.reset();
});
afterEach(async () => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  try {
    const { setLanguage } = require('@/i18n') as typeof import('@/i18n');
    await setLanguage('en');
  } catch {
    // Module cache may not have i18n loaded.
  }
  await eraseEverything();
});

describe('WH-735: review repairs', () => {
  it('logs a warning when takeOut() returns false because sending began before photo enqueue threw', async () => {
    const phone = await bootUnsent();
    const kind = require('@/features/grn/offline-edit/grnEditKind') as typeof import('@/features/grn/offline-edit/grnEditKind');
    const unsentQueue = require('@/features/unsent/unsentQueue') as typeof import('@/features/unsent/unsentQueue');
    await phone.store.initUnsent();
    await setReachable(false);
    phone.phone.engine.setCopyOffline(true);

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(unsentQueue, 'deleteUntriedItem').mockResolvedValueOnce(false);
    const realEnqueueAll = unsentQueue.enqueueAll;
    jest.spyOn(unsentQueue, 'enqueueAll').mockImplementationOnce(async (inputs, ...rest) => {
      if (inputs.some(i => i.kind === 'photos')) throw new Error('ENOSPC');
      return realEnqueueAll(inputs, ...rest);
    });

    await expect(
      kind.saveGrnEditOffline(
        GRN,
        { v: 1, grnId: GRN, loadedAt: '2026-11-25T10:00:00+00:00', recordedAt: '2026-11-27T09:00:00.000Z', header: { note: { from: null, to: 'x' } } },
        [{ file: addPhoto('wh735-warn.jpg'), role: 'header' }],
        META
      )
    ).rejects.toThrow('ENOSPC');

    expect(warnSpy.mock.calls.some(args => args.join(' ').includes('is being sent already'))).toBe(true);
    warnSpy.mockRestore();
  });

  it('treats a JSON array "[]" form_row in unsentRows.ts as unreadable and preserves photo files during sweep', async () => {
    const phone = await bootUnsent();
    const unsentRows = require('@/features/unsent/unsentRows') as typeof import('@/features/unsent/unsentRows');
    const { getUnsentDb } = require('@/features/unsent/unsentDb') as typeof import('@/features/unsent/unsentDb');
    const { getSessionCacheScope } = require('@/utils/cacheManager') as typeof import('@/utils/cacheManager');
    await phone.store.initUnsent();
    await setReachable(false);
    phone.phone.engine.setCopyOffline(true);

    // Save a valid photo so there is a real file inside the unsent photos directory.
    const kind = require('@/features/grn/offline-edit/grnEditKind') as typeof import('@/features/grn/offline-edit/grnEditKind');
    await kind.saveGrnEditOffline(GRN, null, [{ file: addPhoto('wh735-keep.jpg'), role: 'header' }], META);
    const keptBefore = keptPhotoFiles();
    expect(keptBefore.length).toBeGreaterThanOrEqual(1);

    // Also add an unreferenced file in the unsent photos dir and seed an item with form_row = "[]".
    const orphanUri = 'file:///phone/documents/unsent-work/photos/orphan-735.jpg';
    files.held.set(orphanUri, 500);
    const db = await getUnsentDb();
    const scope = (await getSessionCacheScope())!;
    await db.run(
      `INSERT INTO items (id, seq, scope, recorder_name, kind, request_key, body, depends_on, target_ref, what, customer, state, attempts, recorded_at, recorded_tick, form_row)
       VALUES ('array-row', 999, ?, 'Fictional Staff', 'newGrn', 'rk-arr', '{}', NULL, NULL, 'Draft', NULL, 'refused', 1, ?, 0, '[]')`,
      [scope, Date.now()]
    );

    // Because form_row is "[]" (unreadable array), filesOfNobody must treat it as unreadable and return [] (keep every file).
    expect(await unsentRows.filesOfNobody(db, [orphanUri, ...keptBefore])).toEqual([]);
    expect(files.held.has(orphanUri)).toBe(true);
    for (const f of keptBefore) expect(files.held.has(f)).toBe(true);

    await rawRun("DELETE FROM items WHERE id = 'array-row'");
  });
});

describe('WH-781: removed-photo wording in English and Gujarati across all lists', () => {
  it('formats removed-only (1 & several), added+removed, and unknown-count in English and never says "0 photos"', async () => {
    const phone = await bootUnsent();
    await phone.store.initUnsent();
    const { setLanguage } = require('@/i18n') as typeof import('@/i18n');
    const { photosWhat } = require('@/features/unsent/photosWhat') as typeof import('@/features/unsent/photosWhat');
    const { heldWhatOf, heldWhatText } = require('@/features/holding/heldWhat') as typeof import('@/features/holding/heldWhat');
    await setLanguage('en');

    expect(photosWhat(0, 1, '1234')).toBe('1 photo removed from GRN 1234');
    expect(photosWhat(0, 3, '1234')).toBe('3 photos removed from GRN 1234');
    expect(photosWhat(2, 1, '1234')).toBe('Photos of GRN 1234: 2 added, 1 removed');
    expect(photosWhat(0, 0, '1234')).toBe('Photos of GRN 1234 changed');
    expect(photosWhat(2, 0, '1234')).toBe('2 photos for GRN 1234');

    // Holding list keeps legacy key `offline.unsent.whatPhotos` with `removed` value beside `count`.
    const heldRemoved = heldWhatOf(
      { kind: 'photos', body: JSON.stringify({ doc: 'grn', recordId: GRN, remove: ['img-1'] }), target_ref: JSON.stringify({ grnId: GRN, number: '1234' }), what: 'ignored' },
      0
    );
    expect(heldRemoved.key).toBe('offline.unsent.whatPhotos');
    expect(heldRemoved.params).toEqual({ count: 0, number: '1234', removed: 1 });
    expect(heldWhatText(heldRemoved)).toBe('1 photo removed from GRN 1234');

    // Legacy held item already on server (count: 0, no removed): shows whatPhotosChanged, NEVER "0 photos".
    expect(heldWhatText({ key: 'offline.unsent.whatPhotos', params: { count: 0, number: '1234' } })).toBe('Photos of GRN 1234 changed');
  });

  it('formats removed-only (1 & several), added+removed, and unknown-count in Gujarati and never says "૧ ફોટો" for 0', async () => {
    const phone = await bootUnsent();
    await phone.store.initUnsent();
    const { setLanguage } = require('@/i18n') as typeof import('@/i18n');
    const { photosWhat } = require('@/features/unsent/photosWhat') as typeof import('@/features/unsent/photosWhat');
    const { heldWhatOf, heldWhatText } = require('@/features/holding/heldWhat') as typeof import('@/features/holding/heldWhat');
    await setLanguage('gu');

    expect(photosWhat(0, 1, '1234')).toBe('આવક પાવતી 1234 માંથી ૧ ફોટો કાઢ્યો');
    expect(photosWhat(0, 2, '1234')).toBe('આવક પાવતી 1234 માંથી ૨ ફોટો કાઢ્યા');
    expect(photosWhat(1, 2, '1234')).toBe('આવક પાવતી 1234 ના ફોટો: ઉમેરેલા ૧, કાઢેલા ૨');
    expect(photosWhat(0, 0, '1234')).toBe('આવક પાવતી 1234 ના ફોટો બદલ્યા');

    const heldBoth = heldWhatOf(
      { kind: 'photos', body: JSON.stringify({ doc: 'grn', recordId: GRN, remove: ['a', 'b'] }), target_ref: JSON.stringify({ grnId: GRN, number: '1234' }), what: 'ignored' },
      1
    );
    expect(heldWhatText(heldBoth)).toBe('આવક પાવતી 1234 ના ફોટો: ઉમેરેલા ૧, કાઢેલા ૨');
    expect(heldWhatText({ key: 'offline.unsent.whatPhotos', params: { count: 0, number: '1234' } })).toBe('આવક પાવતી 1234 ના ફોટો બદલ્યા');
  });

  it('unsentList and saveGrnEditOffline derive removal wording from the item body (even for legacy stored "0 photos" titles)', async () => {
    const phone = await bootUnsent();
    await phone.store.initUnsent();
    const kind = require('@/features/grn/offline-edit/grnEditKind') as typeof import('@/features/grn/offline-edit/grnEditKind');
    const unsentList = require('@/features/unsent/unsentList') as typeof import('@/features/unsent/unsentList');
    const { setLanguage } = require('@/i18n') as typeof import('@/i18n');
    await setLanguage('en');
    await setReachable(false);
    phone.phone.engine.setCopyOffline(true);

    const saved = await kind.saveGrnEditOffline(GRN, null, [], { ...META, removePhotoIds: ['img-1', 'img-2'] });
    const list = await unsentList.loadUnsentList();
    const entry = list.rows.find(r => r.id === saved.id);
    expect(entry?.title).toBe('2 photos removed from GRN 1234');

    // Overwrite stored `what` to simulate an older app build that saved "0 photos for GRN 1234".
    await rawRun(`UPDATE items SET what = '0 photos for GRN 1234' WHERE id = '${saved.id}'`);
    const afterLegacy = await unsentList.loadUnsentList();
    const legacyEntry = afterLegacy.rows.find(r => r.id === saved.id);
    expect(legacyEntry?.title).toBe('2 photos removed from GRN 1234');
  });
});
