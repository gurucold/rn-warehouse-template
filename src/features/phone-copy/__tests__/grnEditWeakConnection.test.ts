/**
 * WH-456: on a weak connection "Edit GRN" opens from the phone copy. `loadGRNDataForEdit` (the Edit route's read) gives the
 * server read one 8 s wait for the whole opening; a connection failure or the wait running out opens the form from the copy;
 * a late server answer is dropped and begins no edit session; a refusal, an imported GRN and a copy that cannot answer keep
 * today's wait and error. `loadGRNData` (the held-edit baseline and "Open it again") stays server-only.
 *
 * Real: `loadGRNDataForEdit`, `loadGRNData`, the sync engine, the copy and its reader. Faked at the edge: the server's answers
 * (src/tests/phoneCopy, as grnEditFromCopy.test.ts) and the clock (setTimeout only).
 */
import { env, eraseEverything, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { grnNamed, seedWarehouse } from '@/tests/phoneCopy/grnDataset';
import { bootWarehouse, goOffline, loadCopy, LOST, settleWrites, type Warehouse } from '@/tests/phoneCopy/wh299Phone';

jest.mock('@/config/backendFeatures', () => ({ backendHasFeature: (feature: string) => feature === 'grnFieldChanges' }));

const GRN = 'g-B1';
const IMPORTED = 'g-X1';
const LOCK_LINE = { id: 'l06', dispatched_qty: 0, has_history: false, on_invoice: false, invoice_label: null, on_order: false, order_customer_name: null };
const LOCK = {
  grn_id: GRN, gr_no: 'B1', date: grnNamed('B1').date, imported: false, invoice_state: 'not_invoiced', rated_item_ids: [],
  updated_at: '2026-11-25T10:00:00+00:00', invoice: null, first_dispatch_date: null, lines: [LOCK_LINE],
};

beforeEach(() => {
  resetEnv();
  seedWarehouse();
  const lock = env.feed.rows.grn_lock.find(r => r.id === GRN);
  if (lock) lock.row = { ...LOCK };
  const importedLock = env.feed.rows.grn_lock.find(r => r.id === IMPORTED);
  if (importedLock) importedLock.row = { ...importedLock.row, lines: [{ ...LOCK_LINE, id: 'l01' }], updated_at: '2026-11-25T10:00:00+00:00' };
});
afterEach(async () => {
  jest.useRealTimers();
  await eraseEverything();
});

type Loaded = { success: boolean; error?: string; data?: any; connection?: boolean };
const service = () => require('@/features/grn/services/grnFormService') as typeof import('@/features/grn/services/grnFormService');
const editRead = (id = GRN) => service().loadGRNDataForEdit(id) as Promise<Loaded>;
const plainRead = (id = GRN) => service().loadGRNData(id) as Promise<Loaded>;
/** Counts the edit sessions the service begins. */
const sessions = () => jest.spyOn(require('@/utils/submissionIdempotency') as typeof import('@/utils/submissionIdempotency'), 'beginGrnEditSession');

type Answer = { data: unknown; error: unknown; count?: number };
const serverRows: Record<string, Answer> = {
  get_grn_edit_state: { data: { success: true, data: { updated_at: 'T', invoice: null, first_dispatch_date: null, lines: [] } }, error: null },
  'from:goodsreceived': { data: { gr_no: 'B1', registration: '', date: 'd', sender_id: null, sender_name: '', customer_id: 'c1', customer_name: 'asha Traders', supervisor_id: null, supervisor_name: '', note: '', leon: false, pricing_mode: 'MONTHLY' }, error: null },
  'from:goodsreceived_trl': { data: [], error: null, count: 0 },
  'from:grn_images': { data: [], error: null, count: 0 },
  get_grn_details: { data: { success: true, data: { grn: { rates: [] } } }, error: null },
};
/** The server answering every read of the form after `ms` (the reads come one after the other). */
const serverAnswersAfter = (w: Warehouse, ms: number) => {
  for (const [name, answer] of Object.entries(serverRows)) {
    w.answers[name] = () => new Promise<Answer>(resolve => setTimeout(() => resolve(answer), ms)) as never;
  }
};
/** The server's first read never answers until the test says so; `answer` settles it. */
const serverSilent = (w: Warehouse) => {
  let answer!: (value: Answer | Error) => void;
  const pending = new Promise<Answer>((resolve, reject) => { answer = value => (value instanceof Error ? reject(value) : resolve(value)); });
  w.answers.get_grn_edit_state = () => pending as never;
  return answer;
};

/** The copy ready and the connection up; the clock is the test's from here. */
async function weakPhone(options: { capability?: boolean } = {}): Promise<Warehouse> {
  const w = await bootWarehouse({ role: 'staff', capability: options.capability ?? true });
  if (options.capability !== false) await loadCopy(w);
  w.serverCalls.length = 0;
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'Date', 'performance', 'setInterval', 'clearInterval', 'clearImmediate'] });
  return w;
}

/** A read started and watched: `result()` is undefined until it settles. */
function watch(read: Promise<Loaded>) {
  let out: Loaded | undefined;
  let failed: unknown;
  read.then(value => { out = value; }, error => { failed = error; });
  return { result: () => out, failed: () => failed };
}
/** Moves the clock and lets what is waiting on it (and the copy's reads) finish. */
const pass = async (ms: number) => {
  await jest.advanceTimersByTimeAsync(ms);
  await settleWrites();
};

describe('the server gives no answer', () => {
  it('opens the form from the copy at 8 s, with no error, and nothing before', async () => {
    const w = await weakPhone();
    serverSilent(w);
    const read = watch(editRead());

    await pass(7999);
    expect(read.result()).toBeUndefined();

    await pass(1);
    const out = read.result();
    expect(out?.success).toBe(true);
    expect(out?.error).toBeUndefined();
    expect(out?.data.source).toBe('copy');
    expect(out?.data.header).toMatchObject({ gr_no: 'B1', customer_name: 'asha Traders' });
    expect(out?.data.items[0]).toMatchObject({ item_name: 'Peas', rack: 'D-4' });
  });

  it('ignores a late server answer: the form is not replaced and no edit session begins', async () => {
    const w = await weakPhone();
    const answer = serverSilent(w);
    for (const [name, rows] of Object.entries(serverRows)) if (name !== 'get_grn_edit_state') w.answers[name] = () => rows as never;
    const begun = sessions();
    const read = watch(editRead());
    await pass(8000);
    const opened = read.result();
    expect(opened?.data.source).toBe('copy');

    answer(serverRows.get_grn_edit_state);
    await pass(20_000);

    expect(read.result()).toBe(opened);
    expect(begun).not.toHaveBeenCalled();
  });

  it('ignores a late failure of the server: nothing changes, no unhandled error, no edit session', async () => {
    const w = await weakPhone();
    const answer = serverSilent(w);
    const begun = sessions();
    const read = watch(editRead());
    await pass(8000);
    const opened = read.result();
    expect(opened?.data.source).toBe('copy');

    answer(new Error('Network request failed'));
    await pass(20_000);

    expect(read.result()).toBe(opened);
    expect(read.failed()).toBeUndefined();
    expect(begun).not.toHaveBeenCalled();
  });

  it('counts the 8 s once for the whole opening: five reads of 2.5 s each open the copy at 8 s', async () => {
    const w = await weakPhone();
    serverAnswersAfter(w, 2500);
    const begun = sessions();
    const read = watch(editRead());

    await pass(7999);
    expect(read.result()).toBeUndefined();
    await pass(1);

    expect(read.result()?.data.source).toBe('copy');
    // The reads that were still going on did not begin a session when they ended.
    await pass(20_000);
    expect(begun).not.toHaveBeenCalled();
  });

  it('gives the server its answer when the reads add up to less than 8 s: the full form, with its edit session', async () => {
    const w = await weakPhone();
    serverAnswersAfter(w, 1000);
    const begun = sessions();
    const read = watch(editRead());

    await pass(6000);

    expect(read.result()?.success).toBe(true);
    expect(read.result()?.data.source ?? 'server').toBe('server');
    expect(begun).toHaveBeenCalledTimes(1);
    expect(begun).toHaveBeenCalledWith(GRN);
  });
});

describe('a connection failure before 8 s', () => {
  it.each([
    ['an answer saying so', (w: Warehouse) => { w.answers.get_grn_edit_state = () => LOST; }],
    ['a request thrown by the fetch layer (TypeError: Network request failed)', (w: Warehouse) => {
      w.answers.get_grn_edit_state = () => { throw new TypeError('Network request failed'); };
    }],
  ])('opens the copy form at once: %s', async (_name, fail) => {
    const w = await weakPhone();
    fail(w);
    const begun = sessions();
    const read = watch(editRead());

    await pass(0);

    const out = read.result();
    expect(out?.success).toBe(true);
    expect(out?.data.source).toBe('copy');
    expect(begun).not.toHaveBeenCalled();
  });
});

describe('a refusal keeps today\'s error', () => {
  const { AppError } = require('@/utils/appError') as typeof import('@/utils/appError');
  it.each([
    ['a refusal by the server', { message: 'permission denied for table goodsreceived', code: '42501' }],
    ['a statement timeout (57014)', { message: 'canceling statement due to statement timeout', code: '57014' }],
    ['the upgrading 503', { message: "The facility's server is being updated. Try again in a few minutes.", code: 'upgrading' }],
  ])('%s: the error, not the copy form', async (_name, error) => {
    const w = await weakPhone();
    w.answers.get_grn_edit_state = () => ({ data: null, error });
    const begun = sessions();
    const read = watch(editRead());

    await pass(0);

    const out = read.result();
    expect(out?.success).toBe(false);
    expect(out?.data).toBeUndefined();
    expect(begun).not.toHaveBeenCalled();
  });

  it('"Session changed": the error, not the copy form', async () => {
    const w = await weakPhone();
    w.answers.get_grn_edit_state = () => { throw new AppError('SESSION_CHANGED', 'The session changed.'); };
    const read = watch(editRead());

    await pass(0);

    expect(read.result()?.success).toBe(false);
    expect(read.result()?.data).toBeUndefined();
    expect(read.result()?.error).toBe('The session changed.');
  });

  it('a refusal that comes after 8 s does not take the copy form back', async () => {
    const w = await weakPhone();
    const answer = serverSilent(w);
    const read = watch(editRead());
    await pass(8000);
    const opened = read.result();

    answer(new AppError('SESSION_CHANGED', 'The session changed.'));
    await pass(1000);

    expect(read.result()).toBe(opened);
    expect(opened?.data.source).toBe('copy');
  });
});

describe('what the copy cannot answer is awaited on the server, as today', () => {
  it('an imported GRN waits past 8 s for the server and gets its answer', async () => {
    const w = await weakPhone();
    const answer = serverSilent(w);
    for (const [name, rows] of Object.entries(serverRows)) if (name !== 'get_grn_edit_state') w.answers[name] = () => rows as never;
    const begun = sessions();
    const read = watch(editRead(IMPORTED));

    await pass(30_000);
    expect(read.result()).toBeUndefined();

    answer(serverRows.get_grn_edit_state);
    await pass(0);
    expect(read.result()?.success).toBe(true);
    expect(read.result()?.data.source ?? 'server').toBe('server');
    expect(begun).toHaveBeenCalledTimes(1);
  });

  it('an imported GRN with the connection lost gives the failure, not the copy', async () => {
    const w = await weakPhone();
    w.answers.get_grn_edit_state = () => LOST;
    const read = watch(editRead(IMPORTED));

    await pass(0);

    expect(read.result()?.success).toBe(false);
    expect(read.result()?.data).toBeUndefined();
  });

  it('a GRN the copy does not hold waits for the server and gives its failure', async () => {
    const w = await weakPhone();
    const answer = serverSilent(w);
    const read = watch(editRead('g-nothing'));

    await pass(30_000);
    expect(read.result()).toBeUndefined();

    answer(new Error('Network request failed'));
    await pass(0);
    expect(read.result()?.success).toBe(false);
  });

  it('a copy that fails to read waits for the server and gives its answer', async () => {
    const w = await weakPhone();
    const answer = serverSilent(w);
    jest.spyOn(require('@/features/phone-copy/reads/grnEditForm') as typeof import('@/features/phone-copy/reads/grnEditForm'), 'readGrnEditForm')
      .mockRejectedValue(new Error('The copy could not be read'));
    for (const [name, rows] of Object.entries(serverRows)) if (name !== 'get_grn_edit_state') w.answers[name] = () => rows as never;
    const read = watch(editRead());

    await pass(8000);
    expect(read.result()).toBeUndefined();

    answer(serverRows.get_grn_edit_state);
    await pass(0);
    expect(read.result()?.success).toBe(true);
    expect(read.result()?.data.source ?? 'server').toBe('server');
  });
});

describe('one read as today, with no 8 s wait', () => {
  /** How many timers the read leaves waiting while the server has not answered. */
  const timersWhileWaiting = async (read: () => Promise<Loaded>) => {
    const before = jest.getTimerCount();
    const pending = watch(read());
    await pass(0);
    return { added: jest.getTimerCount() - before, pending };
  };

  it('feature off: one server read, the answer after 8 s is the server\'s, no copy', async () => {
    const w = await weakPhone({ capability: false });
    const answer = serverSilent(w);
    for (const [name, rows] of Object.entries(serverRows)) if (name !== 'get_grn_edit_state') w.answers[name] = () => rows as never;

    const { added, pending } = await timersWhileWaiting(() => editRead());
    expect(added).toBe(0);
    await pass(30_000);
    expect(pending.result()).toBeUndefined();
    answer(serverRows.get_grn_edit_state);
    await pass(0);

    expect(pending.result()?.data.source ?? 'server').toBe('server');
    expect(w.serverCalls.filter(c => c.name === 'get_grn_edit_state')).toHaveLength(1);
  });

  it('the phone already judged offline: the copy at once, no server read, no wait', async () => {
    const w = await bootWarehouse({ role: 'staff' });
    await loadCopy(w);
    await goOffline(w);
    w.serverCalls.length = 0;
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'Date', 'performance', 'setInterval', 'clearInterval', 'clearImmediate'] });

    const { added, pending } = await timersWhileWaiting(() => editRead());

    expect(added).toBe(0);
    expect(pending.result()?.data.source).toBe('copy');
    expect(w.serverCalls).toEqual([]);
  });

  it('the copy not ready: one server read with no 8 s wait, and nothing taken from the copy', async () => {
    // The first load of the copy never ran: the phone is signed in with the feature on, and the copy is not ready.
    const fresh = await bootWarehouse({ role: 'staff' });
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'Date', 'performance', 'setInterval', 'clearInterval', 'clearImmediate'] });
    const answer = serverSilent(fresh);
    const copyRead = jest.spyOn(require('@/features/phone-copy/reads/grnEditForm') as typeof import('@/features/phone-copy/reads/grnEditForm'), 'readGrnEditForm');

    const { added, pending } = await timersWhileWaiting(() => editRead());
    await pass(30_000);

    expect(added).toBe(0);
    expect(pending.result()).toBeUndefined();
    expect(copyRead).not.toHaveBeenCalled();
    answer(new Error('Network request failed'));
    await pass(0);
    expect(pending.result()?.success).toBe(false);
    expect(fresh.serverCalls.filter(c => c.name === 'get_grn_edit_state')).toHaveLength(1);
  });
});

describe('the held-edit baseline and "Open it again" read the server only (loadGRNData)', () => {
  it('loadGRNData with no answer waits on the server past 8 s and never opens the copy', async () => {
    const w = await weakPhone();
    const answer = serverSilent(w);
    const read = watch(plainRead());

    await pass(60_000);
    expect(read.result()).toBeUndefined();

    answer(new Error('Network request failed'));
    await pass(0);
    expect(read.result()?.success).toBe(false);
    expect(read.result()?.data).toBeUndefined();
  });

  it('loadGRNData with the connection lost is the failure, not the copy form', async () => {
    const w = await weakPhone();
    w.answers.get_grn_edit_state = () => LOST;
    const read = watch(plainRead());

    await pass(0);

    expect(read.result()?.success).toBe(false);
    expect(read.result()?.data).toBeUndefined();
  });
});
