/**
 * WH-717: a register-page GRN saved through the queue keeps its own form (stripped of WH-706 scan marks),
 * leaves any other half-typed unfinished GRN form untouched, and opens cleanly as a clash draft.
 *
 * Real: offlineNew, queuedGrnSave, editUnsentGrn, clashDrafts, formDrafts, sendEngine, unsentQueue, unsentRows,
 * scanState.asTypedForm. Faked at the edge: server RPC replies, expo-sqlite, files, NetInfo, signed-in person.
 */
import { eraseEverything, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { addPhoto, keptPhotoFiles, rawRows, restart, server } from '@/tests/unsent/unsentPhone';
import { bootNewRecords, grnPayload, refusal, type NewRecordPhone } from '@/tests/unsent/newRecordPhone';
import { asTypedForm } from '@/features/grn/register-photo/scanState';
import type { GRNFormState } from '@/store/slices/grnFormSlice';

const offlineNew = () => require('@/features/unsent/offlineNew') as typeof import('@/features/unsent/offlineNew');
const queuedGrnSave = () => require('@/features/unsent/queuedGrnSave') as typeof import('@/features/unsent/queuedGrnSave');
const editUnsent = () => require('@/features/unsent/editUnsentGrn') as typeof import('@/features/unsent/editUnsentGrn');
const clashDrafts = () => require('@/features/unsent/clashDrafts') as typeof import('@/features/unsent/clashDrafts');
const formDrafts = () => require('@/features/unsent/formDrafts') as typeof import('@/features/unsent/formDrafts');
const store = () => require('@/features/unsent/unsentStore') as typeof import('@/features/unsent/unsentStore');
const storedPath = () => require('@/features/unsent/storedPath') as typeof import('@/features/unsent/storedPath');

interface DraftRow {
  id: string;
  number: string;
  first_request_key: string;
  last_request_key: string;
  form_row: string | null;
}
const draftRows = () => rawRows<DraftRow>('drafts');
const items = () => rawRows<{ id: string; kind: string; state: string; body: string; form_row: string | null }>('items', 'ORDER BY seq');
const forms = () => rawRows<{ id: string; kind: string; grn_id: string; state: string }>('forms');

const taken = (number: string) =>
  refusal('NUMBER_TAKEN', {
    draft: true,
    number,
    refused_at: '2026-11-27T04:00:00+00:00',
    holder: { grn_id: 'g-other', gr_no: number, customer_name: 'Fictional Holder Ltd' },
  });

const readFormState = (formRowRaw: string | null): GRNFormState => {
  const row = JSON.parse(formRowRaw as string) as { state?: unknown };
  return JSON.parse(storedPath().formTextFromStored(row.state as string)) as GRNFormState;
};

const pageRate = {
  item_id: 'item-p1',
  price_type: 'monthly' as const,
  weight_min: 0,
  weight_max: 50,
  unit_price: 4.5,
  labour_rate: 1.5,
  tax_percent: 5,
};

/** Builds a fictional register-page GRNFormState (including WH-706 scan marks, unweighed item, marks, rates, page photo). */
function makeScannedForm(pagePhoto: string, number = 'P-717'): { payload: ReturnType<typeof grnPayload>; scanned: GRNFormState } {
  const weighedLine = {
    grn_trl_id: 'line-weighed-1',
    item_table_id: 'item-p1',
    item_name: 'Turmeric',
    packaging: 'Bag',
    track_weight: true,
    qty: 25,
    weight: 40,
    rack: 'A-1',
    package_mark: 'FX-MARK-1',
    trl_images: [],
  };
  const unweighedLine = {
    grn_trl_id: 'line-unweighed-2',
    item_table_id: 'item-p2',
    item_name: 'Cardamom',
    packaging: 'Box',
    track_weight: false,
    qty: 10,
    weight: 0,
    rack: 'B-2',
    package_mark: 'FX-MARK-2',
    trl_images: [],
  };
  const base = grnPayload({ number });
  const header = {
    ...base.header,
    gr_no: number,
    date: '2026-11-27',
    customer_id: 'cust-fictional-page',
    customer_name: 'Kiran Fictional Traders',
    sender_id: 'sender-fictional-1',
    sender_name: 'Dev Fictional',
    registration: 'GJ01FX1234',
    vehicle_no: 'GJ01FX1234',
    note: 'Read from fictional register page',
    gr_images: [{ id: 'img-page-1', imageUrl: pagePhoto, isLocal: true }],
    pricing_mode: 'MONTHLY' as const,
  };
  const payload = {
    ...base,
    header,
    items: [weighedLine, unweighedLine],
    rates: [{ scope: 'grn' as const, item_id: 'item-p1', weight_min: 0, weight_max: 50, unit_price: 4.5, labour_rate: 1.5, tax_percent: 5 }],
  };
  const scanned = {
    header,
    items: [weighedLine, unweighedLine],
    grnRates: [pageRate],
    rateChanges: [],
    removedGrnRates: [],
    removedImages: [],
    snapshot: null,
    grNoTyped: true,
    loadedSignature: 'sig-scan-706',
    submissionNonce: 'nonce-scan-706',
    scan: {
      pagePhoto,
      senderFollows: false,
      lines: {
        'line-weighed-1': { marks: [{ key: 'qty', reason: 'unclear' }] },
      },
      heading: null,
      pageTotal: 35,
    },
  } as unknown as GRNFormState;
  return { payload, scanned };
}

async function savePageOffline(phone: NewRecordPhone, number = 'P-717') {
  const pagePhoto = addPhoto(`register-page-${number}.jpg`);
  const { payload, scanned } = makeScannedForm(pagePhoto, number);
  await phone.offline();
  const saved = await offlineNew().saveNewGrn(payload as never, {
    numberMode: 'typed',
    photos: [{ file: pagePhoto, role: 'header' }],
    scannedForm: asTypedForm(scanned),
  });
  expect(saved.path).toBe('saved');
  await store().refreshUnsent();
  return { pagePhoto, payload, scanned };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-27T09:00:00+05:30') });
  resetEnv();
  files.reset();
  server.reset();
});
afterEach(async () => {
  await jest.advanceTimersByTimeAsync(50);
  await eraseEverything();
  await jest.advanceTimersByTimeAsync(50);
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('WH-717: register-page GRN clash drafts', () => {
  it('opens draft at once with header, weighed + unweighed lines, marks, rates, page photo, and NO WH-706 scan marks', async () => {
    const phone = await bootNewRecords();
    await savePageOffline(phone, 'P-717');

    server.answers.save_grn = () => taken('P-717');
    await phone.online();
    await phone.pass();

    const [draft] = await draftRows();
    expect(draft.number).toBe('P-717');
    const state = readFormState(draft.form_row);
    expect(state.header).toMatchObject({
      gr_no: 'P-717',
      customer_name: 'Kiran Fictional Traders',
      note: 'Read from fictional register page',
    });
    expect(state.items).toHaveLength(2);
    expect(state.items[0]).toMatchObject({ item_name: 'Turmeric', qty: 25, weight: 40, rack: 'A-1', package_mark: 'FX-MARK-1' });
    expect(state.items[1]).toMatchObject({ item_name: 'Cardamom', qty: 10, track_weight: false, rack: 'B-2', package_mark: 'FX-MARK-2' });
    expect(state.grnRates).toEqual([pageRate]);
    expect(state.header.gr_images).toHaveLength(1);
    expect(state.scan).toBeNull();
    expect(state.loadedSignature).toBeNull();
    expect(state.submissionNonce).toBeNull();
  });

  it('draft opens cleanly after an app restart with all values and no scan marks', async () => {
    const phone = await bootNewRecords();
    await savePageOffline(phone, 'P-718');

    server.answers.save_grn = () => taken('P-718');
    await phone.online();
    await phone.pass();

    await restart();
    const [draft] = await draftRows();
    expect(draft.number).toBe('P-718');
    const detail = await clashDrafts().ownDraftDetail(draft.id);
    expect(detail).not.toBeNull();
    const state = readFormState(JSON.stringify(detail!.formRow));
    expect(state.header).toMatchObject({ gr_no: 'P-718', customer_name: 'Kiran Fictional Traders' });
    expect(state.items).toHaveLength(2);
    expect(state.grnRates).toEqual([pageRate]);
    expect(state.scan).toBeNull();
    expect(detail!.photos).toHaveLength(1);
    expect(detail!.photos[0].missing).toBe(false);
  });

  it('draft follows one edit of the waiting register-page GRN', async () => {
    const phone = await bootNewRecords();
    const { payload } = await savePageOffline(phone, 'P-719');
    const [waiting] = await items();
    const parsed = JSON.parse(waiting.body) as { localId: string; lotLocalIds: string[] };
    const [keptPhoto] = keptPhotoFiles();

    const edited = {
      ...payload,
      header: { ...payload.header, note: 'Updated note before send', gr_images: [{ id: 'img-page-1', imageUrl: keptPhoto, isLocal: true }] },
      items: [{ ...payload.items[0], rack: 'Z-9', package_mark: 'UPDATED-MARK' }, payload.items[1]],
    };
    expect(await editUnsent().saveEditedUnsentGrn(parsed.localId, edited as never, { ratesNotOnPhone: false, lineIds: parsed.lotLocalIds })).toBe('replaced');

    server.answers.save_grn = () => taken('P-719');
    await phone.online();
    await phone.pass();

    const [draft] = await draftRows();
    const state = readFormState(draft.form_row);
    expect(state.header).toMatchObject({ gr_no: 'P-719', note: 'Updated note before send' });
    expect(state.items[0]).toMatchObject({ rack: 'Z-9', package_mark: 'UPDATED-MARK' });
    expect(state.grnRates).toEqual([pageRate]);
  });

  it('draft still opens cleanly when the page photo file is missing from disk', async () => {
    const phone = await bootNewRecords();
    await savePageOffline(phone, 'P-720');

    server.answers.save_grn = () => taken('P-720');
    await phone.online();
    await phone.pass();

    // Remove all stored photo files to simulate a missing photo on disk; draft detail still opens cleanly.
    files.held.clear();
    const [draft] = await draftRows();
    const detail = await clashDrafts().ownDraftDetail(draft.id);
    expect(detail).not.toBeNull();
    const state = readFormState(JSON.stringify(detail!.formRow));
    expect(state.header).toMatchObject({ gr_no: 'P-720', customer_name: 'Kiran Fictional Traders' });
    expect(detail!.photos).toHaveLength(1);
    expect(files.held.has(detail!.photos[0].file)).toBe(false);
  });

  it('leaves another half-typed unfinished GRN form completely untouched, and draft holds only the register-page GRN values', async () => {
    const phone = await bootNewRecords();

    // User already has a DIFFERENT half-typed GRN in progress on the phone.
    await formDrafts().saveFormDraft({
      kind: 'grn',
      state: {
        header: { gr_no: 'HALF-TYPED-99', customer_name: 'Meera Half-Typed Co', note: 'Do NOT steal this form' },
        items: [{ item_table_id: 'other-item', item_name: 'Ginger', qty: 77, weight: 15, rack: 'H-9' }],
        grnRates: [],
        rateChanges: [],
        removedGrnRates: [],
        removedImages: [],
        snapshot: null,
      },
      customer: 'Meera Half-Typed Co',
    });

    await savePageOffline(phone, 'P-721');

    // Half-typed form MUST still exist untouched in `forms`.
    const keptForms = await forms();
    expect(keptForms).toHaveLength(1);
    const halfTyped = JSON.parse(storedPath().formTextFromStored(keptForms[0].state)) as GRNFormState;
    expect(halfTyped.header).toMatchObject({ gr_no: 'HALF-TYPED-99', customer_name: 'Meera Half-Typed Co', note: 'Do NOT steal this form' });

    // Trigger clash refusal on the register-page GRN.
    server.answers.save_grn = () => taken('P-721');
    await phone.online();
    await phone.pass();

    const [draft] = await draftRows();
    const draftState = readFormState(draft.form_row);
    expect(draftState.header).toMatchObject({ gr_no: 'P-721', customer_name: 'Kiran Fictional Traders', note: 'Read from fictional register page' });
    expect(draftState.items[0]).toMatchObject({ item_name: 'Turmeric', qty: 25 });
  });

  it('refused again after resending keeps one draft with first request key and register-page values', async () => {
    const phone = await bootNewRecords();
    const { scanned } = await savePageOffline(phone, 'P-722');

    server.answers.save_grn = () => taken('P-722');
    await phone.online();
    await phone.pass();

    const [firstDraft] = await draftRows();
    await phone.offline();
    const pagePhoto2 = addPhoto('register-page-resend.jpg');
    const resentPayload = { ...grnPayload({ number: 'P-722' }), header: { ...scanned.header, gr_no: 'P-722', gr_images: [{ id: 'img-2', imageUrl: pagePhoto2, isLocal: true }] } };
    await offlineNew().saveNewGrn(resentPayload as never, {
      numberMode: 'typed',
      photos: [{ file: pagePhoto2, role: 'header' }],
      scannedForm: asTypedForm(scanned),
      clashDraft: { id: firstDraft.id, firstRequestKey: firstDraft.first_request_key },
    });

    await phone.online();
    await phone.pass();

    const after = await draftRows();
    expect(after).toHaveLength(1);
    expect(after[0].first_request_key).toBe(firstDraft.first_request_key);
    expect(readFormState(after[0].form_row).header).toMatchObject({ gr_no: 'P-722', customer_name: 'Kiran Fictional Traders' });
  });

  it('runQueuedGrnSave forwards scannedForm cleanly so a GRN kept during Save wait opens as a full clash draft on refusal', async () => {
    const phone = await bootNewRecords();
    const pagePhoto = addPhoto('register-page-wait.jpg');
    const { payload, scanned } = makeScannedForm(pagePhoto, 'P-723');

    // First attempt is slow/lost while Save waits -> queued with scannedForm -> next pass hits NUMBER_TAKEN.
    let first = true;
    server.answers.save_grn = () => {
      if (first) {
        first = false;
        return new Promise(() => undefined);
      }
      return taken('P-723');
    };
    await phone.online();
    const savePromise = queuedGrnSave().runQueuedGrnSave(
      payload as never,
      { ratesNotOnPhone: true, scannedForm: asTypedForm(scanned) },
      async () => ({ success: false, reason: 'NUMBER_TAKEN' }) as never
    );
    await jest.advanceTimersByTimeAsync(10_000);
    const result = await savePromise;
    expect(result.kind).toBe('saved');

    // Next pass receives NUMBER_TAKEN refusal -> clash draft holds full register-page values and no scan marks.
    const [waiting] = await items();
    expect(waiting.form_row).toBeTruthy();
    const keptState = readFormState(waiting.form_row);
    expect(keptState.header).toMatchObject({ gr_no: 'P-723', customer_name: 'Kiran Fictional Traders' });
    expect(keptState.items).toHaveLength(2);
    expect(keptState.grnRates).toEqual([pageRate]);
    expect(keptState.scan).toBeNull();
  });
});
