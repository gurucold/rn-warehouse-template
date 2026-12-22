/**
 * WH-161 S6 (product/tech/app-offline-new-records.md §8, Design 10.3 and 10.6 DQ4): Edit of a new GRN still waiting on this
 * phone loads the form from the queued item and saves it back in place, with no server call: the same item, `localId`,
 * `request_key` and recorded time; photos kept, added and removed. While the item is being sent or was already tried, Edit is
 * refused with "Being sent. Try again in a moment."
 *
 * Real: src/features/unsent (queue, rows, store, engine, the newGrn kind, editUnsentGrn), the phone copy. Faked at the edge: the
 * server's answers (`server`), expo-sqlite, files, NetInfo, AppState, the signed-in person (newRecordPhone.ts).
 */
import { eraseEverything, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { DOCUMENT_DIRECTORY, files } from '@/tests/phoneCopy/fakeFiles';
import { addPhoto, GATEWAY_TIMEOUT, keptPhotoFiles, NO_NETWORK, rawRows, rawRun, server } from '@/tests/unsent/unsentPhone';
import { bootNewRecords, grnPayload, refusal, type NewRecordPhone } from '@/tests/unsent/newRecordPhone';

type EditModule = typeof import('@/features/unsent/editUnsentGrn');
type ItemRow = { id: string; kind: string; state: string; body: string; form_row: string | null; request_key: string; depends_on: string | null; attempts: number };
type PhotoRow = { item_id: string; file: string; client_photo_id: string; role: string; line_ref: string | null };
type DraftRow = { id: string; number: string; form_row: string | null; body: string };

const edit = () => require('@/features/unsent/editUnsentGrn') as EditModule;
const offlineNew = () => require('@/features/unsent/offlineNew') as typeof import('@/features/unsent/offlineNew');
const store = () => require('@/features/unsent/unsentStore') as typeof import('@/features/unsent/unsentStore');
const storedPath = () => require('@/features/unsent/storedPath') as typeof import('@/features/unsent/storedPath');
const items = () => rawRows<ItemRow>('items', 'ORDER BY seq');
const photos = () => rawRows<PhotoRow>('item_photos', 'ORDER BY rowid');
const drafts = () => rawRows<DraftRow>('drafts', 'ORDER BY rowid');
const image = (uri: string) => ({ id: `img-${uri}`, fileName: uri.slice(uri.lastIndexOf('/') + 1), imageUrl: uri, uploadStatus: 'completed' as const });

function readFormState(formRowRaw: string | null | undefined): Record<string, unknown> {
  expect(typeof formRowRaw).toBe('string');
  const row = JSON.parse(formRowRaw as string) as { state?: unknown; hadForm?: boolean; photos?: string; taken?: { from: string; to: string }[] };
  expect(row.hadForm).toBe(true);
  expect(typeof row.state).toBe('string');
  return JSON.parse(storedPath().formTextFromStored(row.state as string)) as Record<string, unknown>;
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-27T09:00:00+05:30') });
  resetEnv();
  files.reset();
  server.reset();
});
afterEach(async () => {
  jest.useRealTimers();
  await eraseEverything();
});

/** Offline, a new GRN with two header photos is saved on this phone; returns its localId and the item row. */
async function savedOfflineGrn(phone: NewRecordPhone, number?: string) {
  await phone.offline();
  const first = addPhoto('front.jpg');
  const second = addPhoto('back.jpg');
  const base = grnPayload(number ? { number } : {});
  const payload = { ...base, header: { ...base.header, gr_images: [image(first), image(second)] } };
  const saved = await offlineNew().saveNewGrn(payload as never, {
    numberMode: number ? 'typed' : 'pending',
    photos: [{ file: first, role: 'header' }, { file: second, role: 'header' }],
  });
  expect(saved.path).toBe('saved');
  await store().refreshUnsent();
  const record = (await items()).find(row => row.kind === 'newGrn')!;
  return { localId: JSON.parse(record.body).localId as string, record };
}

/**
 * The same GRN as an earlier version of the app queued it: no number, with `p_issue_number` on. This version never queues that
 * (WH-693: a queued GRN carries the number shown), so the stored body is rewritten to it.
 */
async function savedLegacyGrn(phone: NewRecordPhone) {
  const { localId } = await savedOfflineGrn(phone);
  await rawRun(`UPDATE items SET body = replace(body, '"p_issue_number":false', '"p_issue_number":true') WHERE kind = 'newGrn'`);
  await store().refreshUnsent();
  const record = (await items()).find(row => row.kind === 'newGrn')!;
  expect(JSON.parse(record.body).args).toMatchObject({ p_gr_no: '', p_issue_number: true });
  return { localId, record };
}

/** The two bodies Edit can meet: this version's numbered one, and an earlier version's with the number still to be given. */
const QUEUED = [
  ['a GRN numbered on this phone', (phone: NewRecordPhone) => savedOfflineGrn(phone, 'A-7'), 'A-7', 'typed', false],
  ['a GRN queued by an earlier version with no number', savedLegacyGrn, '', 'pending', true],
] as const;

describe('S6: loading an unsent GRN for Edit', () => {
  it.each(QUEUED)('fills the form from the queued item with no server call: %s', async (_name, save, number, mode) => {
    const phone = await bootNewRecords();
    const { localId, record } = await save(phone);
    const callsBefore = server.calls.length;

    const loaded = await edit().loadUnsentGrnForEdit(localId);

    expect(loaded.kind).toBe('loaded');
    if (loaded.kind !== 'loaded') return;
    expect(loaded.data.numberMode).toBe(mode);
    expect(loaded.data.header).toMatchObject({ gr_no: number, customer_id: 'c1', customer_name: 'asha Traders', date: '2026-11-27' });
    expect(loaded.data.items).toHaveLength(1);
    expect(loaded.data.items[0]).toMatchObject({ item_name: 'Peas', packaging: 'Bag', qty: 40, weight: 25, rack: 'A-1' });
    expect(loaded.data.items[0].grn_trl_id).toBe(JSON.parse(record.body).lotLocalIds[0]);
    expect(loaded.data.header.gr_images?.map(img => img.imageUrl)).toEqual(keptPhotoFiles());
    expect(server.calls.length).toBe(callsBefore);
  });

  it('an id that is not an unsent new GRN is not found, and its state is not-new', async () => {
    const phone = await bootNewRecords();
    await savedOfflineGrn(phone);
    expect(await edit().loadUnsentGrnForEdit('grn-server-77')).toEqual({ kind: 'not-found' });
    expect(edit().unsentGrnEditState('grn-server-77')).toBe('not-new');
  });
});

describe('S6: saving the edited GRN in place', () => {
  it.each(QUEUED)('keeps the item, localId, request_key, number, lot id and recorded time; changes the lines; keeps one photo, adds one, removes one: %s', async (_name, save, number, _mode, issue) => {
    const phone = await bootNewRecords();
    const { localId, record } = await save(phone);
    const before = JSON.parse(record.body);
    const [keptFront, droppedBack] = keptPhotoFiles();
    const added = addPhoto('side.jpg');
    const callsBefore = server.calls.length;

    // The form holds the number it was loaded with.
    const base = grnPayload(number ? { number } : {});
    const edited = {
      ...base,
      header: { ...base.header, gr_images: [image(keptFront), image(added)] },
      items: [{ ...base.items[0], qty: 55 }],
    };
    const outcome = await edit().saveEditedUnsentGrn(localId, edited as never, { ratesNotOnPhone: false, lineIds: [before.lotLocalIds[0]] });

    expect(outcome).toBe('replaced');
    const rows = await items();
    const grnRows = rows.filter(row => row.kind === 'newGrn');
    expect(grnRows).toHaveLength(1);
    expect(grnRows[0]).toMatchObject({ id: record.id, request_key: record.request_key, state: 'saved', attempts: 0 });
    const after = JSON.parse(grnRows[0].body);
    expect(after.localId).toBe(localId);
    expect(after.lotLocalIds).toEqual(before.lotLocalIds);
    expect(after.args).toMatchObject({ p_gr_no: number, p_issue_number: issue, p_recorded_at: before.args.p_recorded_at });
    expect(after.args.p_items[0].qty).toBe(55);

    const photosItem = rows.filter(row => row.kind === 'photos');
    expect(photosItem).toHaveLength(1);
    expect(photosItem[0].depends_on).toBe(record.id);
    const kept = await photos();
    expect(kept).toHaveLength(2);
    // Stored relative to the documents folder (WH-301p); the read side gives full current addresses.
    expect(kept[0].file).toBe(keptFront.slice(DOCUMENT_DIRECTORY.length));
    expect(kept[0].file.startsWith('unsent-work/photos/')).toBe(true);
    expect(kept[1].file).toMatch(/^unsent-work\/photos\/.*side\.jpg$/);
    const read = await (require('@/features/unsent/unsentQueue') as typeof import('@/features/unsent/unsentQueue')).photosOfItem(photosItem[0].id);
    expect(read.map(row => row.file)).toEqual([keptFront, `${DOCUMENT_DIRECTORY}${kept[1].file}`]);
    expect(files.held.has(droppedBack)).toBe(false);
    expect(files.held.has(added)).toBe(false); // moved into the unsent folder
    expect(server.calls.length).toBe(callsBefore);
  });

  it('removing every photo removes the photos item and its files', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await savedOfflineGrn(phone);
    const oldFiles = keptPhotoFiles();

    const outcome = await edit().saveEditedUnsentGrn(localId, grnPayload() as never, {
      ratesNotOnPhone: false,
      lineIds: [JSON.parse(record.body).lotLocalIds[0]],
    });

    expect(outcome).toBe('replaced');
    expect((await items()).map(row => row.kind)).toEqual(['newGrn']);
    expect(await photos()).toHaveLength(0);
    for (const file of oldFiles) expect(files.held.has(file)).toBe(false);
  });

  it('preserves p_replaces_request_key when editing a waiting GRN created from a clash draft (WH-693 criterion 18)', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await savedOfflineGrn(phone, 'A-8');
    const bodyWithKey = { ...JSON.parse(record.body), args: { ...JSON.parse(record.body).args, p_replaces_request_key: 'clash-first-req-key' } };
    await rawRun(`UPDATE items SET body = '${JSON.stringify(bodyWithKey).replace(/'/g, "''")}' WHERE id = '${record.id}'`);
    await store().refreshUnsent();

    const base = grnPayload({ number: 'A-8' });
    const outcome = await edit().saveEditedUnsentGrn(
      localId,
      { ...base, items: [{ ...base.items[0], qty: 60 }] } as never,
      { ratesNotOnPhone: false, lineIds: [bodyWithKey.lotLocalIds[0]] }
    );

    expect(outcome).toBe('replaced');
    const after = JSON.parse((await items()).find(row => row.id === record.id)!.body);
    expect(after.args.p_replaces_request_key).toBe('clash-first-req-key');
    expect(after.args.p_items[0].qty).toBe(60);
  });

  it('omits p_replaces_request_key when editing a normal waiting GRN', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await savedOfflineGrn(phone, 'A-9');
    const before = JSON.parse(record.body);

    const base = grnPayload({ number: 'A-9' });
    const outcome = await edit().saveEditedUnsentGrn(
      localId,
      { ...base, items: [{ ...base.items[0], qty: 42 }] } as never,
      { ratesNotOnPhone: false, lineIds: [before.lotLocalIds[0]] }
    );

    expect(outcome).toBe('replaced');
    const after = JSON.parse((await items()).find(row => row.id === record.id)!.body);
    expect('p_replaces_request_key' in after.args).toBe(false);
    expect(after.args.p_items[0].qty).toBe(42);
  });
});

describe('S6: Edit while the GRN is being sent', () => {
  it('a waiting GRN is editable; while it is sending, Edit is refused and the item is left as it was', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await savedOfflineGrn(phone);
    expect(edit().unsentGrnEditState(localId)).toBe('editable');

    await phone.online();
    server.answers.save_grn = () => new Promise(() => undefined); // the send never answers: the item stays `sending`
    void phone.engine.sendNow('send-now');
    await jest.advanceTimersByTimeAsync(100);
    await store().refreshUnsent();
    expect((await items()).find(row => row.id === record.id)!.state).toBe('sending');

    expect(edit().unsentGrnEditState(localId)).toBe('being-sent');
    expect(await edit().loadUnsentGrnForEdit(localId)).toEqual({ kind: 'being-sent' });
    const base = grnPayload();
    const outcome = await edit().saveEditedUnsentGrn(localId, { ...base, items: [{ ...base.items[0], qty: 99 }] } as never, { ratesNotOnPhone: false });
    expect(outcome).toBe('being-sent');
    expect((await items()).find(row => row.id === record.id)!.body).toBe(record.body);
  });

  it('a GRN that was already tried once (answer lost) stays refused for Edit', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await savedOfflineGrn(phone);

    await phone.online();
    server.answers.save_grn = () => GATEWAY_TIMEOUT; // the request may have run: the item keeps its attempt
    await phone.pass(1_000);
    server.answers.save_grn = () => NO_NETWORK;
    await store().refreshUnsent();
    const row = (await items()).find(r => r.id === record.id)!;
    expect(row.attempts).toBe(1);

    expect(edit().unsentGrnEditState(localId)).toBe('being-sent');
    expect(await edit().loadUnsentGrnForEdit(localId)).toEqual({ kind: 'being-sent' });
    expect(await edit().saveEditedUnsentGrn(localId, grnPayload() as never, { ratesNotOnPhone: false })).toBe('being-sent');
  });

  it('the disabled Edit says why: the sentence and the spoken label', async () => {
    await bootNewRecords();
    const { t } = require('@/i18n') as typeof import('@/i18n');
    expect(t('offline.offlineNew.beingSent')).toBe('Being sent. Try again in a moment.');
    expect(edit().beingSentLabel('Edit')).toBe('Edit, being sent');
  });
});

describe('WH-693 criterion 16a: clash draft opens with the last edit of a waiting GRN', () => {
  const takenAnswer = (number: string) =>
    refusal('NUMBER_TAKEN', {
      draft: true,
      number,
      refused_at: '2026-11-27T04:00:00+00:00',
      holder: { grn_id: 'g-other', gr_no: number, customer_name: 'Bina Fictional Stores' },
    });

  const sampleGrnRate = {
    scope: 'grn' as const,
    item_id: 'i1',
    weight_min: 0,
    weight_max: 50,
    unit_price: 4.5,
    labour_rate: 1.5,
    tax_percent: 5,
  };
  const sampleChangeRate = {
    scope: 'customer' as const,
    item_id: 'i1',
    weight_min: 0,
    weight_max: 50,
    unit_price: 5.25,
    labour_rate: 2,
    tax_percent: 12,
    to: '2026-12-31',
    seen_ids: ['rate-1', 'rate-2'],
  };

  async function saveWithInitialRate(phone: NewRecordPhone, number = 'A-10') {
    await phone.offline();
    const first = addPhoto('first.jpg');
    const second = addPhoto('second.jpg');
    const base = grnPayload({ number });
    const payload = {
      ...base,
      header: { ...base.header, gr_images: [image(first), image(second)] },
      rates: [sampleGrnRate, sampleChangeRate],
    };
    const saved = await offlineNew().saveNewGrn(payload as never, {
      numberMode: 'typed',
      photos: [{ file: first, role: 'header' }, { file: second, role: 'header' }],
    });
    expect(saved.path).toBe('saved');
    await store().refreshUnsent();
    const record = (await items()).find(row => row.kind === 'newGrn')!;
    return { localId: JSON.parse(record.body).localId as string, record };
  }

  it('edited once, then refused for number clash -> draft opens with edited header, lines, rates, and photos', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await saveWithInitialRate(phone, 'A-10');
    const before = JSON.parse(record.body);
    const [keptPhoto, droppedPhoto] = keptPhotoFiles();
    const addedPhoto = addPhoto('added.jpg');

    const base = grnPayload({ number: 'A-10' });
    const edited = {
      ...base,
      header: { ...base.header, note: 'Edited note once', gr_images: [image(keptPhoto), image(addedPhoto)] },
      items: [{ ...base.items[0], qty: 77, rack: 'Z-3' }],
      rates: [sampleGrnRate, sampleChangeRate],
    };
    expect(await edit().saveEditedUnsentGrn(localId, edited as never, { ratesNotOnPhone: false, lineIds: [before.lotLocalIds[0]] })).toBe('replaced');

    server.answers.save_grn = () => takenAnswer('A-10');
    await phone.online();
    await phone.pass();

    const [draft] = await drafts();
    expect(draft).toBeDefined();
    expect(draft.number).toBe('A-10');
    const state = readFormState(draft.form_row);
    expect(state.header).toMatchObject({ gr_no: 'A-10', note: 'Edited note once' });
    expect((state.items as { qty: number; rack: string }[])[0]).toMatchObject({ qty: 77, rack: 'Z-3' });
    expect(state.grnRates).toEqual([
      { item_id: 'i1', price_type: 'monthly', weight_min: 0, weight_max: 50, unit_price: 4.5, labour_rate: 1.5, tax_percent: 5 },
    ]);
    expect(state.rateChanges).toEqual([
      { item_id: 'i1', price_type: 'monthly', weight_min: 0, weight_max: 50, unit_price: 5.25, labour_rate: 2, tax_percent: 12, scope: 'customer', to: '2026-12-31', ctx: 'c1|2026-11-27|monthly', seen_ids: ['rate-1', 'rate-2'] },
    ]);
    // Photos: kept + added are in the draft form; dropped photo is gone.
    const formImages = (state.header as { gr_images: { imageUrl: string }[] }).gr_images.map(img => img.imageUrl);
    expect(formImages).toHaveLength(2);
    expect(formImages.some(uri => uri.includes('first.jpg'))).toBe(true);
    expect(formImages.some(uri => uri.includes('added.jpg'))).toBe(true);
    expect(formImages.some(uri => uri.includes('second.jpg'))).toBe(false);
    expect(files.held.has(droppedPhoto)).toBe(false);
  });

  it('edited 3 times in sequence -> clash draft shows the LAST edit', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await saveWithInitialRate(phone, 'A-11');
    const before = JSON.parse(record.body);
    const [kept] = keptPhotoFiles();
    const base = grnPayload({ number: 'A-11' });

    for (const step of [
      { number: 'A-11', note: 'Edit 1', qty: 41, rack: 'B-1' },
      { number: 'A-12', note: 'Edit 2', qty: 42, rack: 'B-2' },
      { number: 'A-13', note: 'Edit 3 final', qty: 43, rack: 'B-3' },
    ]) {
      const payload = {
        ...base,
        header: { ...base.header, gr_no: step.number, note: step.note, gr_images: [image(kept)] },
        items: [{ ...base.items[0], qty: step.qty, rack: step.rack }],
        rates: [sampleGrnRate],
      };
      expect(await edit().saveEditedUnsentGrn(localId, payload as never, { ratesNotOnPhone: false, lineIds: [before.lotLocalIds[0]] })).toBe('replaced');
    }

    server.answers.save_grn = () => takenAnswer('A-13');
    await phone.online();
    await phone.pass();

    const [draft] = await drafts();
    const state = readFormState(draft.form_row);
    expect(state.header).toMatchObject({ gr_no: 'A-13', note: 'Edit 3 final' });
    expect((state.items as { qty: number; rack: string }[])[0]).toMatchObject({ qty: 43, rack: 'B-3' });
    expect(state.grNoTyped).toBe(true);
  });

  it('keeps one file per photo when adding and removing photos during edit', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await saveWithInitialRate(phone, 'A-14');
    const before = JSON.parse(record.body);
    const [kept, dropped] = keptPhotoFiles();
    const added = addPhoto('new-angle.jpg');
    const base = grnPayload({ number: 'A-14' });

    const edited = {
      ...base,
      header: { ...base.header, gr_images: [image(kept), image(added)] },
      items: base.items,
      rates: [sampleGrnRate],
    };
    expect(await edit().saveEditedUnsentGrn(localId, edited as never, { ratesNotOnPhone: false, lineIds: [before.lotLocalIds[0]] })).toBe('replaced');

    const row = (await items()).find(r => r.id === record.id)!;
    const formRow = JSON.parse(row.form_row!) as { photos: string; taken: { from: string; to: string }[] };
    const storedPhotos = JSON.parse(formRow.photos) as string[];
    const itemPhotos = await photos();
    expect(itemPhotos).toHaveLength(2);
    expect(storedPhotos).toHaveLength(2);
    expect(formRow.taken).toHaveLength(2);
    // Every `taken` entry points to an existing item photo file, and no form-* duplicate exists in storage.
    expect(formRow.taken.map(t => t.to)).toEqual(itemPhotos.map(p => p.file));
    expect(Array.from(files.held.keys()).filter(path => path.includes('form-'))).toEqual([]);
    expect(files.held.has(dropped)).toBe(false);
    expect(files.held.has(added)).toBe(false);
  });

  it.each([
    ['NULL', null],
    ['unreadable JSON', '{not-valid-json'],
  ])('older waiting item with %s form_row gets a fresh form_row on edit so its clash draft can open', async (_label, oldFormRow) => {
    const phone = await bootNewRecords();
    const { localId, record } = await saveWithInitialRate(phone, 'A-15');
    const before = JSON.parse(record.body);
    if (oldFormRow === null) {
      await rawRun(`UPDATE items SET form_row = NULL WHERE id = '${record.id}'`);
    } else {
      await rawRun(`UPDATE items SET form_row = '${oldFormRow.replace(/'/g, "''")}' WHERE id = '${record.id}'`);
    }
    await store().refreshUnsent();

    const base = grnPayload({ number: 'A-15' });
    const edited = {
      ...base,
      header: { ...base.header, note: 'Fresh form row note' },
      items: [{ ...base.items[0], qty: 66 }],
      rates: [sampleGrnRate],
    };
    expect(await edit().saveEditedUnsentGrn(localId, edited as never, { ratesNotOnPhone: false, lineIds: [before.lotLocalIds[0]] })).toBe('replaced');

    server.answers.save_grn = () => takenAnswer('A-15');
    await phone.online();
    await phone.pass();

    const [draft] = await drafts();
    const state = readFormState(draft.form_row);
    expect(state.header).toMatchObject({ gr_no: 'A-15', note: 'Fresh form row note' });
    expect((state.items as { qty: number }[])[0].qty).toBe(66);
    expect(state.grnRates).toEqual([
      { item_id: 'i1', price_type: 'monthly', weight_min: 0, weight_max: 50, unit_price: 4.5, labour_rate: 1.5, tax_percent: 5 },
    ]);
  });

  it('failed replace (being-sent) leaves original form_row and photos untouched', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await saveWithInitialRate(phone, 'A-16');
    const originalFormRow = record.form_row;
    const originalPhotos = await photos();
    const originalFiles = keptPhotoFiles();

    await phone.online();
    server.answers.save_grn = () => new Promise(() => undefined);
    void phone.engine.sendNow('send-now');
    await jest.advanceTimersByTimeAsync(100);
    await store().refreshUnsent();

    const added = addPhoto('never-saved.jpg');
    const base = grnPayload({ number: 'A-16' });
    const edited = {
      ...base,
      header: { ...base.header, note: 'Should not land', gr_images: [image(added)] },
      items: [{ ...base.items[0], qty: 999 }],
    };
    expect(await edit().saveEditedUnsentGrn(localId, edited as never, { ratesNotOnPhone: false })).toBe('being-sent');

    const after = (await items()).find(r => r.id === record.id)!;
    expect(after.form_row).toBe(originalFormRow);
    expect(await photos()).toEqual(originalPhotos);
    for (const f of originalFiles) expect(files.held.has(f)).toBe(true);
  });
});

describe('WH-711: rates on waiting GRN edit', () => {
  const takenAnswer = (number: string) =>
    refusal('NUMBER_TAKEN', {
      draft: true,
      number,
      refused_at: '2026-11-27T04:00:00+00:00',
      holder: { grn_id: 'g-other', gr_no: number, customer_name: 'Bina Fictional Stores' },
    });
  const grnRate = {
    scope: 'grn' as const,
    item_id: 'i1',
    weight_min: 0,
    weight_max: 50,
    unit_price: 4.5,
    labour_rate: 1.5,
    tax_percent: 5,
  };
  const changeRate = {
    scope: 'customer' as const,
    item_id: 'i1',
    weight_min: 0,
    weight_max: 50,
    unit_price: 5.5,
    labour_rate: 2,
    tax_percent: 12,
    to: '2026-12-31',
    seen_ids: ['seen-1'],
  };
  const secondItemRate = {
    scope: 'grn' as const,
    item_id: 'i2',
    weight_min: 0,
    weight_max: 40,
    unit_price: 3.25,
    labour_rate: 1,
    tax_percent: 5,
  };

  async function saveWithRates(phone: NewRecordPhone, rates: unknown[], extraItems: Record<string, unknown>[] = []) {
    await phone.offline();
    const base = grnPayload({ number: 'A-20' });
    const payload = { ...base, items: [...base.items, ...extraItems], rates };
    const saved = await offlineNew().saveNewGrn(payload as never, { numberMode: 'typed' });
    expect(saved.path).toBe('saved');
    await store().refreshUnsent();
    const record = (await items()).find(row => row.kind === 'newGrn')!;
    return { localId: JSON.parse(record.body).localId as string, record };
  }

  it('Case 1: load returns saved grnRates and rateChanges (with seen_ids); editing rack without touching rates keeps exact rates', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await saveWithRates(phone, [grnRate, changeRate]);
    const loaded = await edit().loadUnsentGrnForEdit(localId);
    expect(loaded.kind).toBe('loaded');
    if (loaded.kind !== 'loaded') return;
    expect(loaded.data.grnRates).toEqual([
      { item_id: 'i1', price_type: 'monthly', weight_min: 0, weight_max: 50, unit_price: 4.5, labour_rate: 1.5, tax_percent: 5 },
    ]);
    expect(loaded.data.rateChanges).toEqual([
      { item_id: 'i1', price_type: 'monthly', weight_min: 0, weight_max: 50, unit_price: 5.5, labour_rate: 2, tax_percent: 12, scope: 'customer', to: '2026-12-31', ctx: 'c1|2026-11-27|monthly', seen_ids: ['seen-1'] },
    ]);

    const base = grnPayload({ number: 'A-20' });
    const edited = { ...base, items: [{ ...base.items[0], rack: 'R-9' }], rates: [grnRate, changeRate] };
    expect(await edit().saveEditedUnsentGrn(localId, edited as never, { ratesNotOnPhone: false, lineIds: JSON.parse(record.body).lotLocalIds })).toBe('replaced');
    const after = JSON.parse((await items()).find(r => r.id === record.id)!.body);
    expect(after.args.p_items[0].rack).toBe('R-9');
    expect(after.args.p_rates).toEqual([grnRate, changeRate]);
  });

  it('Case 2: changing the rate during edit sends the changed rate', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await saveWithRates(phone, [grnRate]);
    const updatedRate = { ...grnRate, unit_price: 8.75 };
    const base = grnPayload({ number: 'A-20' });
    expect(await edit().saveEditedUnsentGrn(localId, { ...base, rates: [updatedRate] } as never, { ratesNotOnPhone: false, lineIds: JSON.parse(record.body).lotLocalIds })).toBe('replaced');
    const after = JSON.parse((await items()).find(r => r.id === record.id)!.body);
    expect(after.args.p_rates).toEqual([updatedRate]);
  });

  it('Case 3: explicitly removing rates during edit (rates: []) sends an empty p_rates list', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await saveWithRates(phone, [grnRate]);
    const base = grnPayload({ number: 'A-20' });
    expect(await edit().saveEditedUnsentGrn(localId, { ...base, rates: [] } as never, { ratesNotOnPhone: false, lineIds: JSON.parse(record.body).lotLocalIds })).toBe('replaced');
    const after = JSON.parse((await items()).find(r => r.id === record.id)!.body);
    expect(after.args.p_rates).toEqual([]);
  });

  it('Case 4a & 4b: staff (rates omitted) and ratesNotOnPhone both preserve original saved rates unchanged', async () => {
    const phone = await bootNewRecords();
    const { localId, record } = await saveWithRates(phone, [grnRate, changeRate]);
    const lineIds = JSON.parse(record.body).lotLocalIds;
    const base = grnPayload({ number: 'A-20' });

    // 4a: staff omits `rates` (buildRates emits pending changes before grn-only entries)
    expect(await edit().saveEditedUnsentGrn(localId, { ...base, items: [{ ...base.items[0], rack: 'S-1' }] } as never, { ratesNotOnPhone: false, lineIds })).toBe('replaced');
    expect(JSON.parse((await items()).find(r => r.id === record.id)!.body).args.p_rates).toEqual([changeRate, grnRate]);

    // 4b: ratesNotOnPhone ignores form rates and preserves saved rates
    expect(await edit().saveEditedUnsentGrn(localId, { ...base, items: [{ ...base.items[0], rack: 'S-2' }], rates: [] } as never, { ratesNotOnPhone: true, lineIds })).toBe('replaced');
    expect(JSON.parse((await items()).find(r => r.id === record.id)!.body).args.p_rates).toEqual([changeRate, grnRate]);
  });

  it('Case 6: removing an item or changing context with omitted rates drops only the invalidated rates', async () => {
    const phone = await bootNewRecords();
    const secondLine = { item_table_id: 'i2', item_name: 'Rice', packaging: 'Bag', qty: 10, weight: 20, rack: 'A-2', package_mark: '', trl_images: [] };
    const { localId, record } = await saveWithRates(phone, [grnRate, secondItemRate, changeRate], [secondLine]);
    const lineIds = JSON.parse(record.body).lotLocalIds;
    const base = grnPayload({ number: 'A-20' });

    // Remove item i1 and change customer -> i1 grnRate and i1 changeRate drop, i2 grnRate stays.
    const edited = {
      ...base,
      header: { ...base.header, customer_id: 'c2', customer_name: 'Beta Traders' },
      items: [secondLine],
    };
    expect(await edit().saveEditedUnsentGrn(localId, edited as never, { ratesNotOnPhone: false, lineIds: [lineIds[1]] })).toBe('replaced');
    expect(JSON.parse((await items()).find(r => r.id === record.id)!.body).args.p_rates).toEqual([secondItemRate]);
  });

  it.each([
    [
      'item removal',
      (base: ReturnType<typeof grnPayload>, lineIds: string[]) => ({
        payload: {
          ...base,
          items: [{ item_table_id: 'i2', item_name: 'Rice', packaging: 'Bag', qty: 10, weight: 20, rack: 'A-2', package_mark: '', trl_images: [] }],
        },
        lineIds: [lineIds[0]],
      }),
    ],
    [
      'weight outside band',
      (base: ReturnType<typeof grnPayload>, lineIds: string[]) => ({
        payload: {
          ...base,
          items: [{ ...base.items[0], weight: 999 }],
        },
        lineIds,
      }),
    ],
    [
      'price type switch',
      (base: ReturnType<typeof grnPayload>, lineIds: string[]) => ({
        payload: {
          ...base,
          header: { ...base.header, pricing_mode: 'ONE_TIME' as const },
        },
        lineIds,
      }),
    ],
  ])('Medium 1: dropping ALL saved rates via %s clears kept form_row rates so clash draft has no stale rates', async (_reason, buildEdit) => {
    const phone = await bootNewRecords();
    const { saveFormDraft } = require('@/features/unsent/formDrafts') as typeof import('@/features/unsent/formDrafts');
    const base = grnPayload({ number: 'A-20' });
    await saveFormDraft({
      kind: 'grn',
      state: {
        header: base.header,
        items: base.items,
        grnRates: [{ item_id: 'i1', price_type: 'monthly', weight_min: 0, weight_max: 50, unit_price: 4.5, labour_rate: 1.5, tax_percent: 5 }],
        rateChanges: [{ item_id: 'i1', price_type: 'monthly', weight_min: 0, weight_max: 50, unit_price: 5.5, labour_rate: 2, tax_percent: 12, scope: 'customer', to: '2026-12-31', ctx: 'c1|2026-11-27|monthly', seen_ids: ['seen-1'] }],
        removedGrnRates: [{ item_id: 'i1', price_type: 'monthly', weight_min: 0, weight_max: 50, unit_price: 1, labour_rate: 0, tax_percent: 0 }],
        removedImages: [],
        snapshot: null,
      },
      customer: base.header.customer_name,
    });
    const { localId, record } = await saveWithRates(phone, [grnRate, changeRate]);
    const lineIds = JSON.parse(record.body).lotLocalIds as string[];

    // Sanity check: the kept form_row initially holds the saved rates.
    const beforeState = readFormState((await items()).find(r => r.id === record.id)!.form_row);
    expect(beforeState.grnRates).toHaveLength(1);
    expect(beforeState.rateChanges).toHaveLength(1);

    const { payload, lineIds: editedLineIds } = buildEdit(grnPayload({ number: 'A-20' }), lineIds);
    expect(await edit().saveEditedUnsentGrn(localId, payload as never, { ratesNotOnPhone: false, lineIds: editedLineIds })).toBe('replaced');

    const afterItem = (await items()).find(r => r.id === record.id)!;
    expect(JSON.parse(afterItem.body).args.p_rates).toBeUndefined();
    const afterState = readFormState(afterItem.form_row);
    expect(afterState.grnRates).toEqual([]);
    expect(afterState.rateChanges).toEqual([]);
    expect(afterState.removedGrnRates).toEqual([]);

    // Trigger a number clash: the draft must NOT resurrect the dropped rates.
    server.answers.save_grn = () => takenAnswer('A-20');
    await phone.online();
    await phone.pass();

    const [draft] = await drafts();
    const draftState = readFormState(draft.form_row);
    expect(draftState.grnRates).toEqual([]);
    expect(draftState.rateChanges).toEqual([]);
    expect(draftState.removedGrnRates).toEqual([]);
  });
});
