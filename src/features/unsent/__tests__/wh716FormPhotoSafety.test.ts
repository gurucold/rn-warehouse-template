/**
 * WH-716: an unfinished form never deletes photo files belonging to an unsent item (waiting, held, or refused).
 *
 * Real: src/features/unsent (formDrafts, unsentRows, unsentQueue, unsentStore). Faked at the edge: expo-sqlite, files,
 * NetInfo, the clock.
 */
import { files } from '@/tests/phoneCopy/fakeFiles';
import { env, eraseEverything, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { addPhoto, bootUnsent, keptPhotoFiles, rawRun, restart, server } from '@/tests/unsent/unsentPhone';
import { ROOT_A } from '@/tests/unsent/moveContainer';

const PHOTOS = `${ROOT_A}unsent-work/photos/`;
const exists = (uri: string) => files.held.has(uri);
const plant = (name: string) => {
  const uri = `${PHOTOS}${name}`;
  files.held.set(uri, 1400);
  return uri;
};

type Phone = Awaited<ReturnType<typeof bootUnsent>>;
type FormDrafts = typeof import('@/features/unsent/formDrafts');
type UnsentDb = typeof import('@/features/unsent/unsentDb');

async function start(): Promise<{ phone: Phone; formDrafts: FormDrafts; unsentDb: UnsentDb }> {
  const phone = await bootUnsent();
  await phone.store.initUnsent();
  const formDrafts = require('@/features/unsent/formDrafts') as FormDrafts;
  const unsentDb = require('@/features/unsent/unsentDb') as UnsentDb;
  return { phone, formDrafts, unsentDb };
}

/** Seeds an unsent item in the given state with a header photo AND a line photo in `item_photos`. */
async function seedUnsentWithPhotos(phone: Phone, state: 'saved' | 'held' | 'refused', tag: string) {
  const headerFile = addPhoto(`${tag}-header.jpg`);
  const lineFile = addPhoto(`${tag}-line.jpg`);
  const saved = await phone.queue.enqueue({
    kind: 'photos',
    body: { doc: 'grn', recordId: `grn-${tag}` },
    what: `GRN ${tag} photos`,
    photos: [
      { file: headerFile, role: 'header' },
      { file: lineFile, role: 'item', lineRef: 'lot-1' },
    ],
  });
  const unsentDb = require('@/features/unsent/unsentDb') as UnsentDb;
  const db = await unsentDb.getUnsentDb();
  if (state !== 'saved') {
    await db.run('UPDATE items SET state = ? WHERE id = ?', [state, saved.id]);
  }
  const photoRows = await db.all<{ file: string; role: string }>('SELECT file, role FROM item_photos WHERE item_id = ?', [saved.id]);
  const { fileOfStored } = require('@/features/unsent/storedPath') as typeof import('@/features/unsent/storedPath');
  const headerUri = fileOfStored(photoRows.find(p => p.role === 'header')!.file);
  const lineUri = fileOfStored(photoRows.find(p => p.role === 'item')!.file);
  return { itemId: saved.id, grnId: `grn-${tag}`, headerUri, lineUri };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-27T09:00:00+05:30') });
  resetEnv();
  files.reset();
  server.reset();
  env.subject = 'user-1';
});
afterEach(async () => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  await eraseEverything();
});

describe('WH-716: unfinished forms preserve photo files referenced by unsent items', () => {
  it.each(['saved', 'held', 'refused'] as const)(
    'Discard edit preserves header and line photos of a %s item (including after app restart)',
    async state => {
      const { phone, formDrafts } = await start();
      const { grnId, headerUri, lineUri } = await seedUnsentWithPhotos(phone, state, `discard-${state}`);

      // Open edit form pointing at the item's own header and line photos, plus a newly added edit photo.
      const addedPick = addPhoto(`added-${state}.jpg`);
      await formDrafts.saveFormDraft({
        kind: 'grnEdit',
        grnId,
        state: {
          header: { gr_images: [{ imageUrl: headerUri }] },
          items: [{ trl_images: [{ imageUrl: lineUri }, { imageUrl: addedPick }] }],
        },
        customer: 'Fictional Traders',
      });
      const addedCopy = keptPhotoFiles().find(uri => uri.includes(`form-added-${state}.jpg`))!;
      expect(exists(addedCopy)).toBe(true);

      // Restart the app between editing and discarding.
      await restart();
      const afterRestartDrafts = require('@/features/unsent/formDrafts') as FormDrafts;
      await afterRestartDrafts.endFormDraft('grnEdit', grnId);

      // Item's own header and line photos are preserved; the added-then-discarded photo is cleaned up.
      expect(exists(headerUri)).toBe(true);
      expect(exists(lineUri)).toBe(true);
      expect(exists(addedCopy)).toBe(false);
    }
  );

  it.each(['saved', 'held', 'refused'] as const)(
    'removing a photo inside the edit form preserves header and line photos of a %s item',
    async state => {
      const { phone, formDrafts } = await start();
      const { grnId, headerUri, lineUri } = await seedUnsentWithPhotos(phone, state, `remove-${state}`);
      const addedPick = addPhoto(`removed-added-${state}.jpg`);

      await formDrafts.saveFormDraft({
        kind: 'grnEdit',
        grnId,
        state: {
          header: { gr_images: [{ imageUrl: headerUri }] },
          items: [{ trl_images: [{ imageUrl: lineUri }, { imageUrl: addedPick }] }],
        },
      });
      const addedCopy = keptPhotoFiles().find(uri => uri.includes(`form-removed-added-${state}.jpg`))!;
      expect(exists(addedCopy)).toBe(true);

      // Remove header photo, line photo, AND the added photo in the next draft save.
      await formDrafts.saveFormDraft({
        kind: 'grnEdit',
        grnId,
        state: { header: { gr_images: [] }, items: [{ trl_images: [] }] },
      });

      expect(exists(headerUri)).toBe(true);
      expect(exists(lineUri)).toBe(true);
      expect(exists(addedCopy)).toBe(false);
    }
  );

  it.each(['saved', 'held', 'refused'] as const)(
    'deleteOwnForms (sign-out) preserves header and line photos of a %s item',
    async state => {
      const { phone, formDrafts } = await start();
      const { grnId, headerUri, lineUri } = await seedUnsentWithPhotos(phone, state, `signout-${state}`);
      const addedPick = addPhoto(`signout-added-${state}.jpg`);

      await formDrafts.saveFormDraft({
        kind: 'grnEdit',
        grnId,
        state: {
          header: { gr_images: [{ imageUrl: headerUri }] },
          items: [{ trl_images: [{ imageUrl: lineUri }, { imageUrl: addedPick }] }],
        },
      });
      const addedCopy = keptPhotoFiles().find(uri => uri.includes(`form-signout-added-${state}.jpg`))!;
      expect(exists(addedCopy)).toBe(true);

      await formDrafts.deleteOwnForms();

      expect(exists(headerUri)).toBe(true);
      expect(exists(lineUri)).toBe(true);
      expect(exists(addedCopy)).toBe(false);
    }
  );

  it('unreadable/corrupt item form_row fail-safe keeps EVERY file on discard, edit removal, and deleteOwnForms', async () => {
    const { phone, formDrafts } = await start();
    const { itemId, grnId, headerUri, lineUri } = await seedUnsentWithPhotos(phone, 'saved', 'corrupt');
    const addedPick = addPhoto('corrupt-added.jpg');

    await formDrafts.saveFormDraft({
      kind: 'grnEdit',
      grnId,
      state: {
        header: { gr_images: [{ imageUrl: headerUri }] },
        items: [{ trl_images: [{ imageUrl: lineUri }, { imageUrl: addedPick }] }],
      },
    });
    const addedCopy = keptPhotoFiles().find(uri => uri.includes('form-corrupt-added.jpg'))!;

    // Corrupt form_row so namedFiles throws when reading items.
    await rawRun(`UPDATE items SET form_row = '{not-valid-json' WHERE id = '${itemId}'`);

    await formDrafts.saveFormDraft({
      kind: 'grnEdit',
      grnId,
      state: { header: { gr_images: [] }, items: [{ trl_images: [] }] },
    });
    expect(exists(headerUri)).toBe(true);
    expect(exists(lineUri)).toBe(true);
    expect(exists(addedCopy)).toBe(true);

    await formDrafts.endFormDraft('grnEdit', grnId);
    expect(exists(headerUri)).toBe(true);
    expect(exists(lineUri)).toBe(true);
    expect(exists(addedCopy)).toBe(true);
  });

  it('unreadable/malformed form_row.photos in items keeps every photo file (fail-safe)', async () => {
    const { phone, formDrafts } = await start();
    const { itemId, grnId, headerUri, lineUri } = await seedUnsentWithPhotos(phone, 'saved', 'bad-item-photos');
    const addedPick = addPhoto('bad-item-photos-added.jpg');

    await formDrafts.saveFormDraft({
      kind: 'grnEdit',
      grnId,
      state: {
        header: { gr_images: [{ imageUrl: headerUri }] },
        items: [{ trl_images: [{ imageUrl: lineUri }, { imageUrl: addedPick }] }],
      },
    });
    const addedCopy = keptPhotoFiles().find(uri => uri.includes('form-bad-item-photos-added.jpg'))!;

    const itemsDb = await (require('@/features/unsent/unsentDb') as UnsentDb).getUnsentDb();
    await itemsDb.run(
      `UPDATE items SET form_row = ? WHERE id = ?`,
      [JSON.stringify({ photos: '{not-valid-json' }), itemId]
    );

    await formDrafts.saveFormDraft({
      kind: 'grnEdit',
      grnId,
      state: { header: { gr_images: [] }, items: [{ trl_images: [] }] },
    });
    expect(exists(headerUri)).toBe(true);
    expect(exists(lineUri)).toBe(true);
    expect(exists(addedCopy)).toBe(true);

    await formDrafts.endFormDraft('grnEdit', grnId);
    expect(exists(headerUri)).toBe(true);
    expect(exists(lineUri)).toBe(true);
    expect(exists(addedCopy)).toBe(true);

    // Non-string array entry in form_row.photos also fails safe.
    await itemsDb.run(
      `UPDATE items SET form_row = ? WHERE id = ?`,
      [JSON.stringify({ photos: [123] }), itemId]
    );
    await formDrafts.deleteOwnForms();
    expect(exists(headerUri)).toBe(true);
    expect(exists(lineUri)).toBe(true);
    expect(exists(addedCopy)).toBe(true);
  });

  it('unreadable/malformed form_row.photos in drafts keeps every photo file (fail-safe)', async () => {
    const { phone, formDrafts } = await start();
    const { grnId, headerUri, lineUri } = await seedUnsentWithPhotos(phone, 'saved', 'bad-draft-photos');
    const addedPick = addPhoto('bad-draft-photos-added.jpg');

    await formDrafts.saveFormDraft({
      kind: 'grnEdit',
      grnId,
      state: {
        header: { gr_images: [{ imageUrl: headerUri }] },
        items: [{ trl_images: [{ imageUrl: lineUri }, { imageUrl: addedPick }] }],
      },
    });
    const addedCopy = keptPhotoFiles().find(uri => uri.includes('form-bad-draft-photos-added.jpg'))!;

    const db = await (require('@/features/unsent/unsentDb') as UnsentDb).getUnsentDb();
    const now = Date.now();
    await db.run(
      `INSERT INTO drafts (id, scope, facility, kind, body, form_row, what, number, first_request_key, last_request_key, first_refused_at, refused_at, recorded_at, drafted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['draft-bad-photos', 'user-1', 'fac-1', 'grnEdit', '{}', JSON.stringify({ photos: '{not-valid-json' }), 'Draft with bad photos', 'B716', 'req-bad-1', 'req-bad-1', now, now, now, now]
    );

    await formDrafts.saveFormDraft({
      kind: 'grnEdit',
      grnId,
      state: { header: { gr_images: [] }, items: [{ trl_images: [] }] },
    });
    expect(exists(headerUri)).toBe(true);
    expect(exists(lineUri)).toBe(true);
    expect(exists(addedCopy)).toBe(true);

    // Non-string array entry in drafts.form_row.photos also fails safe.
    await db.run(
      `UPDATE drafts SET form_row = ? WHERE id = ?`,
      [JSON.stringify({ photos: [42] }), 'draft-bad-photos']
    );
    await formDrafts.endFormDraft('grnEdit', grnId);
    expect(exists(headerUri)).toBe(true);
    expect(exists(lineUri)).toBe(true);
    expect(exists(addedCopy)).toBe(true);
  });

  it('start-up sweep still removes real leftover form-* files while keeping referenced item photos', async () => {
    const { phone } = await start();
    const { headerUri, lineUri } = await seedUnsentWithPhotos(phone, 'saved', 'sweep');
    const realOrphan = plant('form-real-leftover.jpg');

    await restart();

    expect(exists(realOrphan)).toBe(false);
    expect(exists(headerUri)).toBe(true);
    expect(exists(lineUri)).toBe(true);
  });
});
