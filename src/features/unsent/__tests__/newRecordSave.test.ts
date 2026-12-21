/**
 * WH-161, test first (product/tech/app-offline-new-records.md sections 3, 4, 5 and 10; cases K2, P1-P5, P7-P9, N6). The card's
 * PQ1, PQ2, PQ6 and Design 10.8 change no name here. The backend (B) has its own tests.
 *
 * Real: src/features/unsent (queue, engine, registry, store), the two kinds, the Save path, the number mode, the phone copy and
 * the services that build the save arguments. Faked at the edge: the server's answer to each RPC (`server`), expo-sqlite, files,
 * NetInfo, AppState, the signed-in person.
 *
 * ===== AGREE WITH DEVELOPMENT (the contract is silent; ASSUMED) =====
 *  - `@/features/unsent/offlineNew` (named in section 3) exports `offlineNewOn()`, `numberMode(type)` (section 4: it reads the
 *    phone: reachability, `numbering`, own record-lane items) and the two Save paths `saveNewGrn(payload, form)` and
 *    `saveNewDispatch(payload, form)`. `form` = `{ numberMode, suggestedNumber?, photos?, ratesNotOnPhone? }`; the payload is what
 *    `createGRN` / `createDispatch` take today.
 *  - They answer `{ path: 'direct', result } | { path: 'sent', result } | { path: 'saved', itemId } | { path: 'refused',
 *    answer } | { path: 'duplicate', warning }`. `sent` = queued and sent within the 8 s wait; `saved` = "Saved on this phone".
 *    `refused` and `duplicate` leave no item (PQ2). `direct` = today's `createGRN`/`createDispatch`, called unchanged.
 *  - `confirmDuplicate` is the form's second call: `saveNewGrn(payload, { ...form, warnDuplicate: false })`.
 *  - The item's body is `{ v, localId, lotLocalIds, args, show }` (section 5); a dispatch's `{ v, localId, args, show }`.
 *    `args.p_issue_number` / `args.p_dispatch_data.issue_number` hold the issue flag; the blank number is `''`.
 *  - A refused item keeps the server's `reason` in `items.last_error` (as C301 section 3 in the lotChange tests).
 * ====================================================================
 */
import { eraseEverything, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { addPhoto, rawRows, server } from '@/tests/unsent/unsentPhone';
import { bootNewRecords, callsOf, duplicateWarning, grnPayload, grnSaved, LETTERS_RULE, rateFailure, refusal } from '@/tests/unsent/newRecordPhone';
import type { RpcAnswer } from '@/tests/unsent/unsentPhone';

type Saved = { path: string; result?: any; itemId?: string; answer?: any; warning?: unknown };
type Form = Record<string, unknown>;
const offlineNew = () =>
  require('@/features/unsent/offlineNew') as {
    offlineNewOn(): boolean;
    numberMode(type: 'grn'): 'online' | 'pending' | 'typed';
    saveNewGrn(payload: unknown, form: Form): Promise<Saved>;
  };
const items = () => rawRows<{ id: string; kind: string; state: string; body: string; last_error: string | null; depends_on: string | null; request_key: string }>('items', 'ORDER BY seq');
const bodyOf = (row: { body: string }) => JSON.parse(row.body);
const GRN_RPC = 'save_grn';

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-27T09:00:00+05:30') });
  resetEnv();
  files.reset();
  server.reset();
});
afterEach(async () => {
  // A send pass still running ends by arming a retry: let it end on the fake clock, reset the session, drop the timers,
  // so no retry fires or logs after the file is torn down.
  await jest.advanceTimersByTimeAsync(50);
  await eraseEverything();
  await jest.advanceTimersByTimeAsync(50);
  jest.clearAllTimers();
  jest.useRealTimers();
});

/** Runs the Save and moves the clock, so the 8 s wait of section 3 can end. */
async function saving<T>(work: Promise<T>, ms = 0): Promise<T> {
  if (ms > 0) await jest.advanceTimersByTimeAsync(ms);
  return work;
}

describe('K2: what the kind sends for each number mode', () => {
  it('a number made on the phone: sent as shown with issue off, recorded time and the duplicate warning on, no source order', async () => {
    const phone = await bootNewRecords();
    await phone.offline();
    const saved = await offlineNew().saveNewGrn(grnPayload({ number: 'A-7' }), { numberMode: 'typed' });
    expect(saved.path).toBe('saved');
    const [row] = await items();
    const { args } = bodyOf(row);
    expect(args).toMatchObject({ p_gr_no: 'A-7', p_issue_number: false, p_warn_duplicate: true, p_customer_id: 'c1' });
    expect(typeof args.p_recorded_at).toBe('string');
    expect(args).not.toHaveProperty('p_idempotency_key');
  });

  it('typed: the number the person typed and issue off', async () => {
    const phone = await bootNewRecords({ scheme: 'free' });
    await phone.offline();
    await offlineNew().saveNewGrn(grnPayload({ number: 'G-501' }), { numberMode: 'typed' });
    expect(bodyOf((await items())[0]).args).toMatchObject({ p_gr_no: 'G-501', p_issue_number: false });
  });

  it('an online form that ends in the queue (an own item is unsent): the number shown is sent, the suggestion and a changed one alike', async () => {
    const phone = await bootNewRecords();
    await phone.offline();
    await offlineNew().saveNewGrn(grnPayload({ number: 'A-6' }), { numberMode: 'typed' }); // an own record item is unsent
    await phone.online();
    server.answers[GRN_RPC] = () => new Promise(() => undefined); // the older item stays unsent, so both saves go to the queue (section 3)
    const unchanged = offlineNew().saveNewGrn(grnPayload({ number: 'A-7' }), { numberMode: 'online', suggestedNumber: 'A-7' });
    expect((await saving(unchanged, 8_500)).path).toBe('saved');
    const changed = offlineNew().saveNewGrn(grnPayload({ number: 'A-9' }), { numberMode: 'online', suggestedNumber: 'A-7' });
    expect((await saving(changed, 8_500)).path).toBe('saved');
    const rows = await items();
    expect(bodyOf(rows[1]).args).toMatchObject({ p_gr_no: 'A-7', p_issue_number: false });
    expect(bodyOf(rows[2]).args).toMatchObject({ p_gr_no: 'A-9', p_issue_number: false });
  });
});

describe('P1, P2, P3: which path Save takes', () => {
  it('P1: the facility without the topic keeps today\'s call and queues nothing', async () => {
    const phone = await bootNewRecords();
    require('@/config/backendFeatures').resetFacilityRelease();
    expect(offlineNew().offlineNewOn()).toBe(false);
    server.answers[GRN_RPC] = () => grnSaved('A-1');
    const saved = await offlineNew().saveNewGrn(grnPayload({ number: 'A-1' }), { numberMode: 'online', suggestedNumber: 'A-1' });
    expect(saved.path).toBe('direct');
    expect(await items()).toHaveLength(0);
    expect(callsOf(GRN_RPC)).toHaveLength(1);
    expect(phone.gate.canStartWork()).toEqual({ ok: true });
  });

  it('P2: reachable, nothing unsent, a number from the server: a direct save and no item', async () => {
    await bootNewRecords();
    server.answers[GRN_RPC] = () => grnSaved('A-1');
    const saved = await offlineNew().saveNewGrn(grnPayload({ number: 'A-1' }), { numberMode: 'online', suggestedNumber: 'A-1' });
    expect(saved.path).toBe('direct');
    expect(await items()).toHaveLength(0);
  });

  it('P3: offline, the form is saved as an item and the server is not called', async () => {
    const phone = await bootNewRecords();
    await phone.offline();
    const saved = await offlineNew().saveNewGrn(grnPayload(), { numberMode: 'pending' });
    expect(saved.path).toBe('saved');
    const [row] = await items();
    expect(row).toMatchObject({ kind: 'newGrn', state: 'saved' });
    expect(callsOf(GRN_RPC)).toHaveLength(0);
  });
});

/**
 * A Save that goes by the queue while the phone is reachable with nothing unsent: the rates footnote sends it that way (P9). Since
 * WH-693 the phone numbers the GRN itself, so a "pending" number no longer does.
 */
const QUEUED = { numberMode: 'typed', ratesNotOnPhone: true };

describe('P4: reachable with a pending number waits for this item', () => {
  it('an item sent within 8 s ends in the success path with the issued number', async () => {
    await bootNewRecords();
    server.answers[GRN_RPC] = () => grnSaved('312');
    const saved = await saving(offlineNew().saveNewGrn(grnPayload({ number: 'A-7' }), QUEUED), 100);
    expect(saved.path).toBe('sent');
    expect(saved.result).toMatchObject({ grn_id: 'grn-server-1', gr_no: '312' });
    expect((await items())[0].state).toBe('sent');
    expect(callsOf(GRN_RPC)[0].args).toMatchObject({ p_gr_no: 'A-7', p_issue_number: false, p_idempotency_key: (await items())[0].request_key });
  });

  it('no answer in 8 s: "Saved on this phone", and the item goes on by itself', async () => {
    await bootNewRecords();
    server.answers[GRN_RPC] = () => new Promise(() => undefined); // never answers
    const saved = await saving(offlineNew().saveNewGrn(grnPayload({ number: 'A-7' }), QUEUED), 8_500);
    expect(saved.path).toBe('saved');
    expect((await items())).toHaveLength(1);
  });

  it('a second tap while it waits makes no second item', async () => {
    await bootNewRecords();
    server.answers[GRN_RPC] = () => grnSaved('312');
    const first = offlineNew().saveNewGrn(grnPayload({ number: 'A-7' }), QUEUED);
    const second = offlineNew().saveNewGrn(grnPayload({ number: 'A-7' }), QUEUED);
    await saving(Promise.all([first, second]), 100);
    expect(await items()).toHaveLength(1);
    expect(callsOf(GRN_RPC)).toHaveLength(1);
  });
});

describe('P5: reachable with an own unsent record', () => {
  it('queues behind it and waits: "Saved on this phone" when the older item is still waiting, in order', async () => {
    const phone = await bootNewRecords();
    await phone.offline();
    await offlineNew().saveNewGrn(grnPayload(), { numberMode: 'pending' });
    await phone.online();
    server.answers[GRN_RPC] = () => new Promise(() => undefined); // the older one is not answered
    const saved = await saving(offlineNew().saveNewGrn(grnPayload(), { numberMode: 'pending' }), 8_500);
    expect(saved.path).toBe('saved');
    const rows = await items();
    expect(rows.map(row => row.kind)).toEqual(['newGrn', 'newGrn']);
    // Only the older GRN was sent; the second stays queued behind it (criterion 15).
    expect(callsOf(GRN_RPC).map(call => call.args.p_idempotency_key)).toEqual([rows[0].request_key]);
  });
});

describe('P7: a refusal within the wait is told on the form and nothing is kept', () => {
  it.each<[string, RpcAnswer, Record<string, unknown>]>([
    ['number taken', refusal('NUMBER_TAKEN', { number: 'G-501' }), { reason: 'NUMBER_TAKEN' }],
    // a rate failure has its code in error_code and no reason (grn_rate_failure): the app must read error_code
    ['a rate', rateFailure('RATE_MISSING', { lines: [{ index: 0, item_name: 'Peas' }] }), { error_code: 'RATE_MISSING', data: { lines: [{ index: 0, item_name: 'Peas' }] } }],
    ['SERIES_FULL', refusal('SERIES_FULL'), { reason: 'SERIES_FULL' }],
  ])('%s: no item, the form is given back with its photos', async (_name, answer, expected) => {
    // reachable with nothing unsent and a typed number would save directly (P2); the rates footnote (P9) is what sends this Save by the queue
    await bootNewRecords({ scheme: 'free' });
    const photo = addPhoto('bags.jpg');
    server.answers[GRN_RPC] = () => answer;
    const saved = await saving(
      offlineNew().saveNewGrn(grnPayload({ number: 'G-501' }), { numberMode: 'typed', ratesNotOnPhone: true, photos: [{ file: photo, role: 'header' }] }),
      100
    );
    expect(saved.path).toBe('refused');
    expect(saved.answer).toMatchObject({ success: false, ...expected }); // the server's answer, unchanged (17.1)
    expect(await items()).toHaveLength(0);
    expect(files.held.has(photo)).toBe(true); // the photo file is not erased
    expect(server.calls.filter(call => call.name.includes('image'))).toHaveLength(0);
  });

  it('the same refusal after the wait is a refused item (C301 section 3)', async () => {
    const phone = await bootNewRecords();
    await phone.offline();
    await offlineNew().saveNewGrn(grnPayload({ number: 'G-501' }), { numberMode: 'typed' });
    server.answers[GRN_RPC] = () => refusal('NUMBER_TAKEN', { number: 'G-501' });
    await phone.online();
    await phone.pass();
    const [row] = await items();
    expect(row.state).toBe('refused');
    expect(row.last_error).toContain('NUMBER_TAKEN');
  });
});

describe('P8: a possible duplicate within the wait', () => {
  const warning = () => duplicateWarning('grn');

  it('asks today\'s duplicate question and keeps nothing; confirming saves again as a new item with the warning off and a new key', async () => {
    await bootNewRecords();
    server.answers[GRN_RPC] = () => warning();
    const asked = await saving(offlineNew().saveNewGrn(grnPayload({ number: 'A-7' }), QUEUED), 100);
    expect(asked.path).toBe('duplicate');
    expect(asked.warning).toMatchObject({ reason: 'POSSIBLE_DUPLICATE', existing_number: 'A-3', existing_id: 'grn-existing-1', kind: 'grn', window_minutes: 30 });
    expect(await items()).toHaveLength(0);
    const firstKey = callsOf(GRN_RPC)[0].args.p_idempotency_key;

    server.answers[GRN_RPC] = args => (args.p_warn_duplicate === false ? grnSaved('313') : warning());
    const saved = await saving(offlineNew().saveNewGrn(grnPayload({ number: 'A-7' }), { ...QUEUED, warnDuplicate: false }), 100);
    expect(saved.path).toBe('sent');
    const second = callsOf(GRN_RPC)[1].args;
    expect(second.p_warn_duplicate).toBe(false);
    expect(second.p_idempotency_key).not.toBe(firstKey);
    expect(await items()).toHaveLength(1);
  });

  it('cancelling leaves no item', async () => {
    await bootNewRecords();
    server.answers[GRN_RPC] = () => warning();
    expect((await saving(offlineNew().saveNewGrn(grnPayload({ number: 'A-7' }), QUEUED), 100)).path).toBe('duplicate');
    expect(await items()).toHaveLength(0);
    expect(callsOf(GRN_RPC)).toHaveLength(1);
  });
});

describe('P9: a GRN form with the rates footnote (PQ1)', () => {
  it('reachable with nothing unsent and a typed number still takes the queue path, with no p_rates', async () => {
    await bootNewRecords({ scheme: 'free' });
    server.answers[GRN_RPC] = () => grnSaved('G-502');
    const saved = await saving(
      offlineNew().saveNewGrn(grnPayload({ number: 'G-502' }), { numberMode: 'typed', ratesNotOnPhone: true }),
      100
    );
    expect(saved.path).toBe('sent');
    expect(await items()).toHaveLength(1);
    expect(callsOf(GRN_RPC)[0].args).not.toHaveProperty('p_rates');
  });
});

describe('N6: the number box when an own record-lane item is unsent (PQ6)', () => {
  it('reachable with an unsent record, the server issues: the phone numbers the GRN until the older one is sent', async () => {
    const phone = await bootNewRecords({ rule: LETTERS_RULE });
    expect(offlineNew().numberMode('grn')).toBe('online');
    await phone.offline();
    await offlineNew().saveNewGrn(grnPayload({ number: 'A-6' }), { numberMode: 'typed' });
    await phone.online();
    server.answers[GRN_RPC] = () => new Promise(() => undefined);
    expect(offlineNew().numberMode('grn')).toBe('typed');
    // an open form keeps the mode it was opened with (formNumberMode), so asking again after the send changes nothing for it
    server.answers[GRN_RPC] = () => grnSaved('312');
    await phone.pass();
    expect((await items())[0].state).toBe('sent');
    expect(offlineNew().numberMode('grn')).toBe('online'); // a form opened now is online again; one already open keeps its mode
  });

  it('a lot quick change counts as an unsent record-lane item', async () => {
    const phone = await bootNewRecords({ rule: LETTERS_RULE });
    await phone.offline();
    require('@/features/unsent/lotChangeKind');
    const service = require('@/features/quick-change/lotChangeService');
    await service.saveLotChange({ lotId: 'l06', grnId: 'g-B1', grnNumber: 'B1', customer: 'asha Traders', copy: { rack: 'D-4', package_mark: 'pk-99' }, rack: 'D-5' });
    await phone.online();
    expect(offlineNew().numberMode('grn')).toBe('typed');
  });

  it('a store that types its numbers stays editable, and the number is sent as typed', async () => {
    const phone = await bootNewRecords({ scheme: 'free' });
    await phone.offline();
    await offlineNew().saveNewGrn(grnPayload({ number: 'G-1' }), { numberMode: 'typed' });
    await phone.online();
    expect(offlineNew().numberMode('grn')).toBe('typed');
    await offlineNew().saveNewGrn(grnPayload({ number: 'G-2' }), { numberMode: 'typed' });
    expect(bodyOf((await items())[1]).args).toMatchObject({ p_gr_no: 'G-2', p_issue_number: false });
  });
});
