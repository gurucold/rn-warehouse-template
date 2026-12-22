/**
 * WH-725 (atomic markSending + quick-change openSaveWait) & WH-783 (serialized storeLotChange).
 *
 * Real: src/features/unsent (queue, engine, registry, store, lotChangeKind, saveWait, unsentRows),
 * src/features/grn/offline-edit/grnEditKind, src/features/quick-change/lotChangeService.
 * Faked at the edge: server RPC replies, expo-sqlite, files, NetInfo, AppState.
 */
import { eraseEverything, resetEnv, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { bootUnsent, rawRows, server, type RpcAnswer } from '@/tests/unsent/unsentPhone';

const LOT_RPC = 'set_lot_rack_and_mark';
const EDIT_RPC = 'apply_grn_changes';
const GRN = 'g-WH725';
const LOT = 'lot-725';
const META = { grnNumber: 'B725', customer: 'Fictional Traders' };

const rackBody = (from: string, to: string) => ({
  v: 1 as const,
  grnId: GRN,
  loadedAt: '2026-11-25T10:00:00+00:00',
  recordedAt: '2026-11-27T09:00:00.000Z',
  lots: { [LOT]: { rack: { from, to } } },
});
const noteBody = (from: string | null, to: string | null) => ({
  v: 1 as const,
  grnId: GRN,
  loadedAt: '2026-11-25T10:00:00+00:00',
  recordedAt: '2026-11-27T09:05:00.000Z',
  header: { note: { from, to } },
});
const lotOk = (args: Record<string, unknown> = {}): RpcAnswer => ({
  data: {
    success: true,
    grn_trl_id: LOT,
    rack: args.p_rack ?? null,
    package_mark: args.p_package_mark ?? null,
    updated_at: '2026-11-27T09:10:00+00:00',
  },
  error: null,
});
const editOk = (): RpcAnswer => ({
  data: {
    success: true,
    grn_id: GRN,
    gr_no: 'B725',
    updated_at: '2026-11-27T09:10:00+00:00',
    applied: { header: [], lots: { [LOT]: ['rack'] } },
    lines_added: [],
    lines_removed: [],
    replaced: [],
  },
  error: null,
});
const refusal = (code: string): RpcAnswer => ({
  data: { success: false, reason: code, code, error: 'Refused', message: 'Refused' },
  error: null,
});

function defer<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}

type Phone = Awaited<ReturnType<typeof bootUnsent>>;
type LotSvc = typeof import('@/features/quick-change/lotChangeService');
type EditKind = typeof import('@/features/grn/offline-edit/grnEditKind');
type UnsentRows = typeof import('@/features/unsent/unsentRows');
type UnsentQueue = typeof import('@/features/unsent/unsentQueue');
type SaveWait = typeof import('@/features/unsent/saveWait');

let lotSvc: LotSvc;
let editKind: EditKind;
let unsentRows: UnsentRows;
let unsentQueue: UnsentQueue;
let saveWait: SaveWait;

async function start(): Promise<Phone> {
  const phone = await bootUnsent();
  require('@/features/unsent/lotChangeKind');
  lotSvc = require('@/features/quick-change/lotChangeService');
  editKind = require('@/features/grn/offline-edit/grnEditKind');
  unsentRows = require('@/features/unsent/unsentRows');
  unsentQueue = require('@/features/unsent/unsentQueue');
  saveWait = require('@/features/unsent/saveWait');
  await phone.store.initUnsent();
  server.answers[LOT_RPC] = args => lotOk(args);
  server.answers[EDIT_RPC] = () => editOk();
  return phone;
}
async function offline(phone: Phone) {
  await setReachable(false);
  phone.phone.engine.setCopyOffline(true);
}
async function online(phone: Phone) {
  await setReachable(true);
  phone.phone.engine.setCopyOffline(false);
}
async function pass(phone: Phone, ms = 60_000) {
  const done = phone.engine.sendNow('send-now');
  await jest.advanceTimersByTimeAsync(ms);
  await done;
}
const items = () =>
  rawRows<{ id: string; kind: string; state: string; body: string; attempts: number }>('items', 'ORDER BY seq');

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-27T09:00:00+05:30') });
  resetEnv();
  files.reset();
  server.reset();
});
afterEach(async () => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  await eraseEverything();
});

describe('WH-725: atomic markSending prevents losing joined/undone/deleted changes', () => {
  it('Edit GRN: a change joined between reading the row and markSending is NOT lost — server receives the joined text', async () => {
    const phone = await start();
    await offline(phone);
    const first = await editKind.saveGrnEditOffline(GRN, rackBody('D-4', 'C-2'), [], META);

    // Pause markSending just after the lane read `first` (with rack only), join a note change, then resume markSending.
    const realMarkSending = unsentRows.markSending;
    let injected = false;
    const spy = jest.spyOn(unsentRows, 'markSending').mockImplementation(async (row, now) => {
      if (!injected && row.id === first.id) {
        injected = true;
        await editKind.saveGrnEditOffline(GRN, noteBody(null, 'joined-in-race'), [], META);
      }
      return realMarkSending(row, now);
    });

    await online(phone);
    await pass(phone);
    spy.mockRestore();

    expect(injected).toBe(true);
    const editCalls = server.calls.filter(c => c.name === EDIT_RPC);
    expect(editCalls).toHaveLength(1);
    const sent = editCalls[0].args.p_changes as { lots?: Record<string, unknown>; header?: { note?: { to?: string } } };
    expect(sent.lots?.[LOT]).toBeDefined();
    expect(sent.header?.note?.to).toBe('joined-in-race');
    expect((await items()).find(r => r.id === first.id)?.state).toBe('sent');
  });

  it('Edit GRN: an edit deleted between reading the row and markSending is NOT sent', async () => {
    const phone = await start();
    await offline(phone);
    const first = await editKind.saveGrnEditOffline(GRN, rackBody('D-4', 'C-2'), [], META);

    const realMarkSending = unsentRows.markSending;
    let injected = false;
    const spy = jest.spyOn(unsentRows, 'markSending').mockImplementation(async (row, now) => {
      if (!injected && row.id === first.id) {
        injected = true;
        await unsentQueue.deleteUntriedItem(first.id);
      }
      return realMarkSending(row, now);
    });

    await online(phone);
    await pass(phone);
    spy.mockRestore();

    expect(injected).toBe(true);
    expect(server.calls.filter(c => c.name === EDIT_RPC)).toHaveLength(0);
    expect(await items()).toHaveLength(0);
  });

  it('Quick change: a change joined between reading the row and markSending sends the joined text (both rack and mark)', async () => {
    const phone = await start();
    await offline(phone);
    const first = await lotSvc.saveLotChange({
      lotId: LOT,
      grnId: GRN,
      grnNumber: 'B725',
      copy: { rack: 'A-1', package_mark: 'OLD' },
      rack: 'B-2',
    });

    const realMarkSending = unsentRows.markSending;
    let injected = false;
    const spy = jest.spyOn(unsentRows, 'markSending').mockImplementation(async (row, now) => {
      if (!injected && row.id === first.id) {
        injected = true;
        await lotSvc.saveLotChange({
          lotId: LOT,
          grnId: GRN,
          grnNumber: 'B725',
          copy: { rack: 'A-1', package_mark: 'OLD' },
          package_mark: 'NEW-MARK',
        });
      }
      return realMarkSending(row, now);
    });

    await online(phone);
    await pass(phone);
    spy.mockRestore();

    expect(injected).toBe(true);
    const lotCalls = server.calls.filter(c => c.name === LOT_RPC);
    expect(lotCalls).toHaveLength(1);
    const sent = lotCalls[0].args.p_changes as { rack?: { to?: string }; package_mark?: { to?: string } };
    expect(sent.rack?.to).toBe('B-2');
    expect(sent.package_mark?.to).toBe('NEW-MARK');
  });

  it('Quick change: an item undone (back to copy value) between reading and markSending is NOT sent', async () => {
    const phone = await start();
    await offline(phone);
    const first = await lotSvc.saveLotChange({
      lotId: LOT,
      grnId: GRN,
      grnNumber: 'B725',
      copy: { rack: 'A-1', package_mark: 'OLD' },
      rack: 'B-2',
    });

    const realMarkSending = unsentRows.markSending;
    let injected = false;
    const spy = jest.spyOn(unsentRows, 'markSending').mockImplementation(async (row, now) => {
      if (!injected && row.id === first.id) {
        injected = true;
        const undone = await lotSvc.saveLotChange({
          lotId: LOT,
          grnId: GRN,
          grnNumber: 'B725',
          copy: { rack: 'A-1', package_mark: 'OLD' },
          rack: 'A-1',
        });
        expect(undone.dropped).toBe(true);
      }
      return realMarkSending(row, now);
    });

    await online(phone);
    await pass(phone);
    spy.mockRestore();

    expect(injected).toBe(true);
    expect(server.calls.filter(c => c.name === LOT_RPC)).toHaveLength(0);
    expect(await items()).toHaveLength(0);
  });

  it('Quick change: two joined Saves quickly in a row + app restart after joining send the latest values once', async () => {
    const phone1 = await start();
    await offline(phone1);
    await lotSvc.saveLotChange({ lotId: LOT, grnId: GRN, grnNumber: 'B725', copy: { rack: 'A-1', package_mark: 'OLD' }, rack: 'B-2' });
    await lotSvc.saveLotChange({ lotId: LOT, grnId: GRN, grnNumber: 'B725', copy: { rack: 'A-1', package_mark: 'OLD' }, rack: 'C-3' });
    await lotSvc.saveLotChange({ lotId: LOT, grnId: GRN, grnNumber: 'B725', copy: { rack: 'A-1', package_mark: 'OLD' }, package_mark: 'FM-9' });

    // Restart phone before sending.
    const phone2 = await start();
    await online(phone2);
    await pass(phone2);

    const lotCalls = server.calls.filter(c => c.name === LOT_RPC);
    expect(lotCalls).toHaveLength(1);
    const sent = lotCalls[0].args.p_changes as { rack?: { to?: string }; package_mark?: { to?: string } };
    expect(sent.rack?.to).toBe('C-3');
    expect(sent.package_mark?.to).toBe('FM-9');
  });

  it('Quick change: sheetWaits opens saveWait BEFORE enqueue/mergeInto completes and closes it on store error', async () => {
    const phone = await start();
    await online(phone);
    server.answers[LOT_RPC] = () => refusal('LOT_LOCKED');

    // (a) Store error leaves NO wait open.
    const realEnqueue = unsentQueue.enqueue;
    let capturedId = '';
    const failSpy = jest.spyOn(unsentQueue, 'enqueue').mockImplementationOnce(async (_input, opts) => {
      capturedId = opts?.id ?? '';
      expect(saveWait.saveWaitLeft(capturedId)).toBeGreaterThan(0);
      throw new Error('ENOSPC');
    });
    await expect(
      lotSvc.saveLotChange({ lotId: LOT, grnId: GRN, grnNumber: 'B725', copy: { rack: 'A-1', package_mark: 'OLD' }, rack: 'B-2' }, true)
    ).rejects.toThrow('ENOSPC');
    failSpy.mockRestore();
    expect(capturedId).not.toBe('');
    expect(saveWait.saveWaitLeft(capturedId)).toBe(0);

    // (b) Joined save with sheetWaits opens saveWait before mergeInto finishes.
    await offline(phone);
    const first = await lotSvc.saveLotChange({ lotId: LOT, grnId: GRN, grnNumber: 'B725', copy: { rack: 'A-1', package_mark: 'OLD' }, rack: 'B-2' });
    const mergeGate = defer();
    const realMerge = unsentQueue.mergeInto;
    const mergeSpy = jest.spyOn(unsentQueue, 'mergeInto').mockImplementationOnce(async (...args) => {
      expect(saveWait.saveWaitLeft(first.id)).toBeGreaterThan(0);
      await mergeGate.promise;
      return realMerge(...args);
    });
    const run = lotSvc.saveLotChange(
      { lotId: LOT, grnId: GRN, grnNumber: 'B725', copy: { rack: 'A-1', package_mark: 'OLD' }, package_mark: 'Z-1' },
      true
    );
    await Promise.resolve();
    mergeGate.resolve();
    await run;
    mergeSpy.mockRestore();
    expect(saveWait.saveWaitLeft(first.id)).toBeGreaterThan(0);
    // Avoid unused warning on realEnqueue.
    expect(typeof realEnqueue).toBe('function');
  });
});

describe('WH-783: concurrent saveLotChange calls on the same lot are serialized', () => {
  it('two overlapping saveLotChange calls on different fields keep BOTH changes and never drop either', async () => {
    const phone = await start();
    await offline(phone);
    // Seed an initial waiting item so both concurrent saves enter the mergeInto path.
    const base = await lotSvc.saveLotChange({
      lotId: LOT,
      grnId: GRN,
      grnNumber: 'B725',
      copy: { rack: 'A-1', package_mark: 'OLD' },
      rack: 'B-1',
    });

    const p1 = lotSvc.saveLotChange({
      lotId: LOT,
      grnId: GRN,
      grnNumber: 'B725',
      copy: { rack: 'A-1', package_mark: 'OLD' },
      rack: 'D-4',
    });
    const p2 = lotSvc.saveLotChange({
      lotId: LOT,
      grnId: GRN,
      grnNumber: 'B725',
      copy: { rack: 'A-1', package_mark: 'OLD' },
      package_mark: 'NEW-783',
    });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.id).toBe(base.id);
    expect(r2.id).toBe(base.id);

    await online(phone);
    await pass(phone);
    const lotCalls = server.calls.filter(c => c.name === LOT_RPC);
    expect(lotCalls).toHaveLength(1);
    const sent = lotCalls[0].args.p_changes as { rack?: { to?: string }; package_mark?: { to?: string } };
    expect(sent.rack?.to).toBe('D-4');
    expect(sent.package_mark?.to).toBe('NEW-783');
  });
});
