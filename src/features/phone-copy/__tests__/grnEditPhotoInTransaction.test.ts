/**
 * WH-455: offline, "Edit GRN" stayed on "Loading GRN details…" when the GRN had a photo. The form's read runs in one
 * transaction on the phone copy, and its photo lookup went to the copy's own connection, which runs one job at a time
 * and was waiting for that transaction. The lookup now uses the transaction's reader.
 *
 * Real: `loadGRNData`, the copy's driver (one job at a time) over Node's SQLite, the photo store, the sync engine.
 * Faked at the edge: the server's answers and the phone's files and native modules (src/tests/phoneCopy).
 */
import { env, eraseEverything, mockFactories, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { DOCUMENT_DIRECTORY, fileSystemModule, files } from '@/tests/phoneCopy/fakeFiles';
import { grnNamed, seedWarehouse } from '@/tests/phoneCopy/grnDataset';
import { photoRow } from '@/tests/phoneCopy/documentsDataset';
import { bootWarehouse, goOffline, loadCopy, type Warehouse } from '@/tests/phoneCopy/wh299Phone';

jest.mock('@/config/backendFeatures', () => ({ backendHasFeature: (feature: string) => feature === 'grnFieldChanges' }));
const plainFiles = mockFactories.fileSystem;
beforeAll(() => { mockFactories.fileSystem = fileSystemModule as never; });
afterAll(() => { mockFactories.fileSystem = plainFiles; });
jest.mock('expo-file-system/legacy', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule(), { virtual: true });

const GRN = 'g-B1';
const PHOTO = photoRow('ph-edit', { grn_id: GRN, grn_item_id: null, image_type: 'header' });
const PATH = String(PHOTO.storage_path);
const URL = 'https://warehouse.example.test/signed/ph-edit.jpg?token=fictional';
const LOCK = {
  grn_id: GRN, gr_no: 'B1', date: grnNamed('B1').date, imported: false, invoice_state: 'not_invoiced', rated_item_ids: [],
  updated_at: '2026-11-25T10:00:00+00:00', invoice: null, first_dispatch_date: null,
  lines: [{ id: 'l06', dispatched_qty: 0, has_history: false, on_invoice: false, invoice_label: null, on_order: false, order_customer_name: null }],
};

beforeEach(() => {
  resetEnv();
  files.reset();
  seedWarehouse();
  const lock = env.feed.rows.grn_lock.find(r => r.id === GRN);
  if (lock) lock.row = { ...LOCK };
});
afterEach(async () => { await eraseEverything(); });

const photos = () => require('@/features/phone-copy/photoStore') as typeof import('@/features/phone-copy/photoStore');
type Loaded = { success: boolean; data?: any };
const load = () => (require('@/features/grn/services/grnFormService') as typeof import('@/features/grn/services/grnFormService')).loadGRNData(GRN) as Promise<Loaded>;

/** Rejects when the read has not answered within two seconds, so a deadlock fails the test and does not hang it. */
const answered = (read: Promise<Loaded>) =>
  Promise.race([read, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The edit form read did not answer')), 2000))]);

async function offline(withPhoto: boolean): Promise<Warehouse> {
  if (withPhoto) env.feed.rows.grn_images.push({ id: String(PHOTO.id), row: PHOTO });
  const w = await bootWarehouse({ role: 'staff' });
  await loadCopy(w);
  if (withPhoto) await photos().keepPhoto(PATH, URL);
  await goOffline(w);
  return w;
}

it('opens the edit form of a GRN with a kept header photo, offline, and shows the photo', async () => {
  await offline(true);
  const out = await answered(load());
  expect(out.success).toBe(true);
  expect(out.data.source).toBe('copy');
  expect(out.data.header).toMatchObject({ gr_no: 'B1', customer_name: 'asha Traders' });
  expect(out.data.items).toEqual([expect.objectContaining({ grn_trl_id: 'l06', item_name: 'Peas', qty: 50 })]);
  expect(files.photos()[0]).toMatch(new RegExp(`^${DOCUMENT_DIRECTORY}phone-copy-photos/[^/]+/[0-9a-f]+$`));
  expect(out.data.header.gr_images).toEqual([
    expect.objectContaining({ id: 'ph-edit', storagePath: PATH, imageUrl: files.photos()[0] }),
  ]);
});

it('a photo of the GRN that was never kept on the phone opens as an empty frame, not a hang', async () => {
  env.feed.rows.grn_images.push({ id: String(PHOTO.id), row: PHOTO });
  const w = await bootWarehouse({ role: 'staff' });
  await loadCopy(w);
  await goOffline(w);
  const out = await answered(load());
  expect(out.success).toBe(true);
  expect(out.data.header.gr_images).toEqual([expect.objectContaining({ id: 'ph-edit', imageUrl: '' })]);
});

it('a GRN without a photo opens the same way', async () => {
  await offline(false);
  const out = await answered(load());
  expect(out.success).toBe(true);
  expect(out.data.source).toBe('copy');
  expect(out.data.header).toMatchObject({ gr_no: 'B1', customer_name: 'asha Traders' });
  expect(out.data.items[0]).toMatchObject({ grn_trl_id: 'l06', trl_images: [] });
  expect(out.data.header.gr_images).toEqual([]);
});

describe('a photo row whose file has gone', () => {
  async function staleRow() {
    const w = await bootWarehouse({ role: 'staff' });
    await loadCopy(w);
    await photos().keepPhoto(PATH, URL);
    for (const file of files.photos()) files.held.delete(file); // the file is gone, its row stays
    const db = await w.phone.copyDb.openCopy((await w.phone.scope())!);
    const rows = () => db.all<{ storage_path: string }>('SELECT storage_path FROM photo_files');
    expect(await rows()).toHaveLength(1);
    return { db, rows };
  }

  it('is not deleted by a lookup made with a reader (inside a copy read)', async () => {
    const { db, rows } = await staleRow();
    expect(await photos().photoFile(PATH, db)).toBeNull();
    expect(await rows()).toHaveLength(1);
  });

  it('is deleted by the same lookup outside a transaction, as before', async () => {
    const { rows } = await staleRow();
    expect(await photos().photoFile(PATH)).toBeNull();
    expect(await rows()).toEqual([]);
  });
});
