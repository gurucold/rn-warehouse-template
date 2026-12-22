/**
 * WH-714: a refused edit saved on top of an earlier waiting edit keeps the earlier edit.
 *
 * Real: src/features/unsent (queue, engine, registry, store, formDrafts), src/features/grn/offline-edit/grnEditKind,
 * src/features/grn/offline-edit/grnEditChanges. Faked at the edge: the server's RPC replies, expo-sqlite, files, NetInfo,
 * AppState, the signed-in person.
 */
import { eraseEverything, resetEnv, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { addPhoto, bootUnsent, rawRows, rawRun, server, type RpcAnswer } from '@/tests/unsent/unsentPhone';

const RPC = 'apply_grn_changes';
const GRN = 'g-WH714';
const META = { grnNumber: 'B714', customer: 'Fictional Traders' };
const calls = () => server.calls.filter(c => c.name === RPC);
const rackBody = (from: string, to: string, extra: Record<string, unknown> = {}) => ({
  v: 1 as const,
  grnId: GRN,
  loadedAt: '2026-11-25T10:00:00+00:00',
  recordedAt: '2026-11-27T09:00:00.000Z',
  lots: { l06: { rack: { from, to } } },
  ...extra,
});
const noteBody = (from: string | null, to: string | null) => ({
  v: 1 as const,
  grnId: GRN,
  loadedAt: '2026-11-25T10:00:00+00:00',
  recordedAt: '2026-11-27T09:05:00.000Z',
  header: { note: { from, to } },
});
const success = (): RpcAnswer => ({
  data: {
    success: true,
    grn_id: GRN,
    gr_no: 'B714',
    updated_at: '2026-11-27T09:10:00+00:00',
    applied: { header: [], lots: { l06: ['rack'] } },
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

type Phone = Awaited<ReturnType<typeof bootUnsent>>;
type GrnEditKind = typeof import('@/features/grn/offline-edit/grnEditKind');
type FormDrafts = typeof import('@/features/unsent/formDrafts');
type UnsentQueue = typeof import('@/features/unsent/unsentQueue');
type UnsentDbModule = typeof import('@/features/unsent/unsentDb');

let kind: GrnEditKind;
let formDrafts: FormDrafts;
let unsentQueue: UnsentQueue;
let unsentDb: UnsentDbModule;

async function start(): Promise<Phone> {
  const phone = await bootUnsent();
  kind = require('@/features/grn/offline-edit/grnEditKind');
  formDrafts = require('@/features/unsent/formDrafts');
  unsentQueue = require('@/features/unsent/unsentQueue');
  unsentDb = require('@/features/unsent/unsentDb');
  await phone.store.initUnsent();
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
  rawRows<{
    id: string;
    kind: string;
    state: string;
    body: string;
    what: string;
    depends_on: string | null;
    request_key: string;
    attempts: number;
  }>('items', 'ORDER BY seq');
const photoRows = () =>
  rawRows<{ item_id: string; client_photo_id: string; file: string; role: string }>('item_photos');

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

describe('WH-714: a refused joined edit keeps the earlier waiting edit', () => {
  it('restores the earlier edit with its photos, leaves a dependent item unrefused, sends the earlier edit alone, and returns the newer photo to the open form', async () => {
    const phone = await start();
    await offline(phone);

    // 1. Earlier waiting edit with its own photo.
    const earlierPhoto = addPhoto('earlier-header.jpg');
    const first = await kind.saveGrnEditOffline(
      GRN,
      rackBody('D-4', 'C-2'),
      [{ file: earlierPhoto, role: 'header' }],
      META
    );
    expect(first.photoItemId).toBeTruthy();

    // Dependent record waiting on the earlier edit (e.g. a later dispatch).
    const dependent = await unsentQueue.enqueue({
      kind: 'newDispatch',
      body: { localId: 'dep-dispatch' },
      dependsOn: first.id,
      targetRef: { grnId: GRN, number: META.grnNumber },
      what: 'Dispatch waiting on GRN B714',
    });

    // 2. Reconnect and save a newer edit joined to the waiting one; server refuses the joined edit,
    // and then accepts the restored earlier edit when it sends by itself.
    const newerPhoto = addPhoto('newer-header.jpg');
    server.answers[RPC] = args => {
      const changes = args.p_changes as { header?: { note?: { to?: string } } };
      return changes?.header?.note?.to === 'bad-note' ? refusal('QTY_BELOW_DISPATCHED') : success();
    };
    await online(phone);

    const run = kind.saveGrnEditAndWait(
      GRN,
      noteBody(null, 'bad-note'),
      [{ file: newerPhoto, role: 'header' }],
      META
    );
    await jest.advanceTimersByTimeAsync(1_000);
    const saved = await run;

    expect(saved.merged).toBe(true);
    expect(saved.id).toBe(first.id);
    expect(saved.outcome).toBe('refused');

    // Outgoing RPC payload must NEVER include the internal `previous` key.
    expect(calls().length).toBeGreaterThanOrEqual(1);
    for (const call of calls()) {
      expect('previous' in (call.args.p_changes as Record<string, unknown>)).toBe(false);
    }
    expect(calls()[0].args.p_changes).toEqual({
      v: 1,
      grnId: GRN,
      loadedAt: '2026-11-25T10:00:00+00:00',
      recordedAt: '2026-11-27T09:05:00.000Z',
      lots: { l06: { rack: { from: 'D-4', to: 'C-2' } } },
      header: { note: { from: null, to: 'bad-note' } },
    });

    // Newer photo was copied back to where the open form names it.
    expect(files.held.has(newerPhoto)).toBe(true);

    // Earlier edit is restored (new request_key, without bad-note or previous), its photo item intact,
    // newer photo item removed, and the dependent item is NOT marked refused.
    await pass(phone);
    const rows = await items();
    const restoredEdit = rows.find(r => r.id === first.id)!;
    expect(restoredEdit.request_key).not.toBe(first.requestKey);
    expect(JSON.parse(restoredEdit.body)).toEqual(rackBody('D-4', 'C-2'));
    expect(JSON.parse(restoredEdit.body).previous).toBeUndefined();
    expect(restoredEdit.what).toBe('GRN B714: Rack changed');
    expect(restoredEdit.state).toBe('sent');

    const restoredPhotos = rows.filter(r => r.kind === 'photos');
    expect(restoredPhotos).toHaveLength(1);
    expect(restoredPhotos[0].id).toBe(first.photoItemId);
    expect(restoredPhotos[0].state).toBe('saved');
    const keptPhotoFiles = await photoRows();
    expect(keptPhotoFiles).toHaveLength(1);
    expect(keptPhotoFiles[0].item_id).toBe(first.photoItemId);

    const depRow = rows.find(r => r.id === dependent.id)!;
    expect(depRow.state).toBe('saved');

    // The earlier edit was sent by itself without `bad-note` or `previous`.
    expect(calls()).toHaveLength(2);
    expect(calls()[1].args.p_changes).toEqual(rackBody('D-4', 'C-2'));
    expect('previous' in (calls()[1].args.p_changes as Record<string, unknown>)).toBe(false);
  });

  it('keeps an earlier photo-only edit intact when a subsequent edit is refused', async () => {
    const phone = await start();
    await offline(phone);

    // Earlier save is photo-only (body: null).
    const firstPhoto = addPhoto('photo-only.jpg');
    const photoOnly = await kind.saveGrnEditOffline(
      GRN,
      null,
      [{ file: firstPhoto, role: 'header' }],
      META
    );
    expect(photoOnly.id).toBeTruthy();

    // Now save an edit online that the server refuses. Under WH-719 the earlier photo-only save is a `photos`
    // item that runs ahead of the later field edit (waitsForPhotos), so the edit waits (`calls()` is 0, outcome 'later').
    await online(phone);
    server.answers[RPC] = () => refusal('QTY_BELOW_DISPATCHED');
    const run = kind.saveGrnEditAndWait(GRN, noteBody(null, 'bad-note'), [], META);
    await jest.advanceTimersByTimeAsync(1_000);
    const saved = await run;
    expect(calls()).toHaveLength(0);
    expect(saved.outcome).toBe('later');

    // Photo-only item remains waiting with its file intact ahead of the waiting field edit.
    const rows = await items();
    const photoRow = rows.find(r => r.id === photoOnly.id)!;
    expect(photoRow.kind).toBe('photos');
    expect(photoRow.state).toBe('saved');
    const editRow = rows.find(r => r.kind === 'grnEdit')!;
    expect(editRow.state).toBe('saved');
    const [kept] = await photoRows();
    expect(kept.item_id).toBe(photoOnly.id);
  });

  it('removes a refused edit as today when there is no earlier waiting edit', async () => {
    const phone = await start();
    await online(phone);
    server.answers[RPC] = () => refusal('QTY_BELOW_DISPATCHED');

    const added = addPhoto('standalone.jpg');
    const run = kind.saveGrnEditAndWait(
      GRN,
      rackBody('D-4', 'E-9'),
      [{ file: added, role: 'header' }],
      META
    );
    await jest.advanceTimersByTimeAsync(1_000);
    const saved = await run;

    expect(saved.merged).toBe(false);
    expect(saved.outcome).toBe('refused');
    expect(await items()).toHaveLength(0);
    expect(await photoRows()).toHaveLength(0);
    expect(files.held.has(added)).toBe(true);
  });

  it('removes nothing when the answer is lost instead of refused', async () => {
    const phone = await start();
    await offline(phone);

    const firstPhoto = addPhoto('keep-me.jpg');
    const first = await kind.saveGrnEditOffline(
      GRN,
      rackBody('D-4', 'C-2'),
      [{ file: firstPhoto, role: 'header' }],
      META
    );

    await online(phone);
    server.answers[RPC] = () => ({ data: null, error: null }); // lost answer
    const run = kind.saveGrnEditAndWait(GRN, noteBody(null, 'new-note'), [], META);
    await jest.advanceTimersByTimeAsync(9_000);
    const saved = await run;

    expect(saved.outcome).toBe('later');
    const rows = await items();
    const editRow = rows.find(r => r.id === first.id)!;
    expect(editRow).toBeDefined();
    expect(editRow.state).not.toBe('refused');
    expect(rows.some(r => r.id === first.photoItemId)).toBe(true);
  });

  it('app closed right after refusal WITH unfinished form holding newer change restores earlier edit on next pass', async () => {
    const phone = await start();
    await offline(phone);

    const earlierPhoto = addPhoto('earlier.jpg');
    const first = await kind.saveGrnEditOffline(
      GRN,
      rackBody('D-4', 'C-2'),
      [{ file: earlierPhoto, role: 'header' }],
      META
    );

    // Save the unfinished form draft as GrnReviewStep does before saveGrnEditAndWait.
    await formDrafts.saveFormDraft({
      kind: 'grnEdit',
      grnId: GRN,
      state: { header: { note: 'newer-in-form' }, items: [] },
      customer: META.customer,
    });

    // Simulate app closing right after refusal: item is in state='refused' with `previous` still attached.
    const newerPhoto = addPhoto('newer-left.jpg');
    const joined = await kind.saveGrnEditOffline(
      GRN,
      noteBody(null, 'newer-in-form'),
      [{ file: newerPhoto, role: 'header' }],
      META
    );
    // Write `previous` manually as `saveGrnEditAndWait` does when keepEarlier=true.
    const joinedRow = (await items()).find(r => r.id === joined.id)!;
    const withPrev = {
      ...JSON.parse(joinedRow.body),
      previous: {
        body: rackBody('D-4', 'C-2'),
        what: 'GRN B714: Rack changed',
        photoItems: [first.photoItemId],
      },
    };
    await (await unsentDb.getUnsentDb()).run(
      `UPDATE items SET state = 'refused', attempts = 1, last_error = 'QTY_BELOW_DISPATCHED', body = ? WHERE id = ?`,
      [JSON.stringify(withPrev), joined.id]
    );
    await (require('@/features/unsent/unsentStore') as typeof import('@/features/unsent/unsentStore')).refreshUnsent();

    await online(phone);
    server.answers[RPC] = success;
    await pass(phone);

    // Earlier edit was restored (and sent by the next pass without `previous`).
    const afterRows = await items();
    const restored = afterRows.find(r => r.id === first.id)!;
    expect(restored.state).toBe('sent');
    expect(afterRows.filter(r => r.kind === 'photos').map(r => r.id)).toEqual([first.photoItemId]);
    expect(calls()).toHaveLength(1);
    expect(calls()[0].args.p_changes).toEqual(rackBody('D-4', 'C-2'));
    expect('previous' in (calls()[0].args.p_changes as Record<string, unknown>)).toBe(false);
  });

  it('app closed right after refusal WITHOUT unfinished form keeps both edits refused (nothing lost silently)', async () => {
    const phone = await start();
    await offline(phone);

    const first = await kind.saveGrnEditOffline(GRN, rackBody('D-4', 'C-2'), [], META);
    const joined = await kind.saveGrnEditOffline(GRN, noteBody(null, 'no-form-note'), [], META);
    const joinedRow = (await items()).find(r => r.id === joined.id)!;
    const withPrev = {
      ...JSON.parse(joinedRow.body),
      previous: { body: rackBody('D-4', 'C-2'), what: 'GRN B714: Rack changed', photoItems: [] },
    };
    await (await unsentDb.getUnsentDb()).run(
      `UPDATE items SET state = 'refused', attempts = 1, last_error = 'QTY_BELOW_DISPATCHED', body = ? WHERE id = ?`,
      [JSON.stringify(withPrev), joined.id]
    );
    await (require('@/features/unsent/unsentStore') as typeof import('@/features/unsent/unsentStore')).refreshUnsent();

    await online(phone);
    await pass(phone);

    const [row] = await items();
    expect(row.id).toBe(first.id);
    expect(row.state).toBe('refused');
    expect(JSON.parse(row.body)).toMatchObject({
      lots: { l06: { rack: { from: 'D-4', to: 'C-2' } } },
      header: { note: { from: null, to: 'no-form-note' } },
    });
    expect(JSON.parse(row.body).previous).toBeUndefined();
    expect(calls()).toHaveLength(0);
  });

  it('storage failure during restore leaves the joined edit refused instead of deleting it', async () => {
    const phone = await start();
    await offline(phone);

    const first = await kind.saveGrnEditOffline(GRN, rackBody('D-4', 'C-2'), [], META);
    const reviveSpy = jest.spyOn(unsentQueue, 'reviveItem').mockRejectedValueOnce(new Error('SQLITE_FULL'));

    await online(phone);
    server.answers[RPC] = () => refusal('QTY_BELOW_DISPATCHED');
    const run = kind.saveGrnEditAndWait(GRN, noteBody(null, 'boom'), [], META);
    await jest.advanceTimersByTimeAsync(1_000);
    const saved = await run;
    reviveSpy.mockRestore();

    expect(saved.outcome).toBe('refused');
    const [row] = await items();
    expect(row.id).toBe(first.id);
    expect(row.state).toBe('refused');
    expect(JSON.parse(row.body).lots.l06.rack).toEqual({ from: 'D-4', to: 'C-2' });
  });
});

describe('WH-714 rework 1 & WH-722 #1/#2: save ordering, copy failures, form read error, malformed previous', () => {
  const defer = <T = void>() => {
    let resolve!: (v: T | PromiseLike<T>) => void;
    let reject!: (e?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  it('fast server refusal while photos store slowly (joined edit): saveWait is open, sending waits until photos are stored, and earlier edit + photo restore cleanly', async () => {
    const phone = await start();
    const saveWait = require('@/features/unsent/saveWait') as typeof import('@/features/unsent/saveWait');
    await offline(phone);

    const earlierPhoto = addPhoto('slow-earlier.jpg');
    const first = await kind.saveGrnEditOffline(
      GRN,
      rackBody('D-4', 'C-2'),
      [{ file: earlierPhoto, role: 'header' }],
      META
    );

    const newerPhoto = addPhoto('slow-newer.jpg');
    const photoGate = defer();
    const photoStarted = defer();
    const realEnqueueAll = unsentQueue.enqueueAll;
    const enqueueSpy = jest.spyOn(unsentQueue, 'enqueueAll').mockImplementation(async (inputs, opts, alsoInTx, sendOpts) => {
      if (inputs.some(input => input.kind === 'photos')) {
        photoStarted.resolve();
        await photoGate.promise;
      }
      return realEnqueueAll(inputs, opts, alsoInTx, sendOpts);
    });

    server.answers[RPC] = args => {
      const changes = args.p_changes as { header?: { note?: { to?: string } } };
      return changes?.header?.note?.to === 'bad-note' ? refusal('QTY_BELOW_DISPATCHED') : success();
    };
    await online(phone);

    const run = kind.saveGrnEditAndWait(
      GRN,
      noteBody(null, 'bad-note'),
      [{ file: newerPhoto, role: 'header' }],
      META
    );
    await photoStarted.promise;

    // Wait is already open while photos are still being stored, and sending has NOT started yet.
    expect(saveWait.saveWaitLeft(first.id)).toBeGreaterThan(0);
    expect(calls()).toHaveLength(0);

    // Even if another send pass kicks off while the photo is still storing, the open saveWait holds it safe.
    const earlyPass = phone.engine.sendNow('send-now');
    await jest.advanceTimersByTimeAsync(100);
    await earlyPass;
    expect(saveWait.saveWaitLeft(first.id)).toBeGreaterThan(0);

    photoGate.resolve();
    await jest.advanceTimersByTimeAsync(1_000);
    const saved = await run;
    enqueueSpy.mockRestore();

    expect(saved.merged).toBe(true);
    expect(saved.outcome).toBe('refused');
    expect(files.held.has(newerPhoto)).toBe(true);

    await pass(phone);
    const rows = await items();
    const restored = rows.find(r => r.id === first.id)!;
    expect(restored.state).toBe('sent');
    expect(JSON.parse(restored.body)).toEqual(rackBody('D-4', 'C-2'));
    // Only the earlier photo item remains; the refused newer photo was NOT attached to the revived edit.
    expect(rows.filter(r => r.kind === 'photos').map(r => r.id)).toEqual([first.photoItemId]);
  });

  it('fast server refusal while photos store slowly (standalone new edit): saveWait is open and sending waits until photos are stored', async () => {
    const phone = await start();
    const saveWait = require('@/features/unsent/saveWait') as typeof import('@/features/unsent/saveWait');
    await online(phone);

    const photo = addPhoto('slow-standalone.jpg');
    const photoGate = defer();
    const photoStarted = defer();
    const realEnqueueAll = unsentQueue.enqueueAll;
    const enqueueSpy = jest.spyOn(unsentQueue, 'enqueueAll').mockImplementation(async (inputs, opts, alsoInTx, sendOpts) => {
      if (inputs.some(input => input.kind === 'photos')) {
        photoStarted.resolve();
        await photoGate.promise;
      }
      return realEnqueueAll(inputs, opts, alsoInTx, sendOpts);
    });

    server.answers[RPC] = () => refusal('QTY_BELOW_DISPATCHED');
    const run = kind.saveGrnEditAndWait(GRN, rackBody('D-4', 'E-9'), [{ file: photo, role: 'header' }], META);
    await photoStarted.promise;

    const [storedEdit] = await items();
    expect(storedEdit.kind).toBe('grnEdit');
    expect(saveWait.saveWaitLeft(storedEdit.id)).toBeGreaterThan(0);
    expect(calls()).toHaveLength(0);

    photoGate.resolve();
    await jest.advanceTimersByTimeAsync(1_000);
    const saved = await run;
    enqueueSpy.mockRestore();

    expect(saved.merged).toBe(false);
    expect(saved.outcome).toBe('refused');
    expect(await items()).toHaveLength(0);
    expect(await photoRows()).toHaveLength(0);
    expect(files.held.has(photo)).toBe(true);
  });

  it('fast server refusal while photos store slowly when a send pass is already running: openSaveWait prevents premature settleLeftRefusals', async () => {
    const phone = await start();
    const saveWait = require('@/features/unsent/saveWait') as typeof import('@/features/unsent/saveWait');
    const { registerSendKind } = require('@/features/unsent/sendKinds') as typeof import('@/features/unsent/sendKinds');
    const blockerGate = defer();
    const blockerStarted = defer();
    registerSendKind('wh714Blocker', {
      lane: 'record',
      send: async () => {
        blockerStarted.resolve();
        await blockerGate.promise;
        return { kind: 'sent' as const, result: {} };
      },
    });

    await offline(phone);
    // Enqueue blocker FIRST so the record lane stays blocked on it when reconnecting,
    // ensuring `first` is still waiting (not yet sent) when `saveGrnEditAndWait` merges into it.
    const blocker = await unsentQueue.enqueue({
      kind: 'wh714Blocker',
      body: { ok: true },
      targetRef: { grnId: 'g-other', number: 'B001' },
      what: 'Blocker item',
    });

    const earlierPhoto = addPhoto('running-earlier.jpg');
    const first = await kind.saveGrnEditOffline(
      GRN,
      rackBody('D-4', 'C-2'),
      [{ file: earlierPhoto, role: 'header' }],
      META
    );

    await online(phone);
    server.answers[RPC] = args => {
      const changes = args.p_changes as { header?: { note?: { to?: string } } };
      return changes?.header?.note?.to === 'bad-note' ? refusal('QTY_BELOW_DISPATCHED') : success();
    };

    // Wait until the already-running reconnect/send pass is blocked inside wh714Blocker.
    const runningPass = phone.engine.sendNow('send-now');
    await blockerStarted.promise;

    const newerPhoto = addPhoto('running-newer.jpg');
    const photoGate = defer();
    const photoStarted = defer();
    const realEnqueueAll = unsentQueue.enqueueAll;
    const enqueueSpy = jest.spyOn(unsentQueue, 'enqueueAll').mockImplementation(async (inputs, opts, alsoInTx, sendOpts) => {
      if (inputs.some(input => input.kind === 'photos')) {
        photoStarted.resolve();
        await photoGate.promise;
      }
      return realEnqueueAll(inputs, opts, alsoInTx, sendOpts);
    });

    const run = kind.saveGrnEditAndWait(
      GRN,
      noteBody(null, 'bad-note'),
      [{ file: newerPhoto, role: 'header' }],
      META
    );
    await photoStarted.promise;
    expect(saveWait.saveWaitLeft(first.id)).toBeGreaterThan(0);

    // Let the already-running pass finish the blocker item while the newer photo is still storing.
    blockerGate.resolve();
    await runningPass;
    expect(blocker.id).toBeTruthy();

    // Now finish storing the newer photo and let the form receive the refusal.
    photoGate.resolve();
    await jest.advanceTimersByTimeAsync(1_000);
    const saved = await run;
    enqueueSpy.mockRestore();

    expect(saved.outcome).toBe('refused');
    expect(files.held.has(newerPhoto)).toBe(true);

    await pass(phone);
    const rows = await items();
    const restored = rows.find(r => r.id === first.id)!;
    expect(restored.state).toBe('sent');
    expect(JSON.parse(restored.body)).toEqual(rackBody('D-4', 'C-2'));
    expect(rows.filter(r => r.kind === 'photos').map(r => r.id)).toEqual([first.photoItemId]);
  });

  it('storing a photo fails (enqueue throws): rolls back joined edit and standalone edit, and closes save wait', async () => {
    const phone = await start();
    const saveWait = require('@/features/unsent/saveWait') as typeof import('@/features/unsent/saveWait');
    await offline(phone);

    // (a) Joined edit
    const first = await kind.saveGrnEditOffline(GRN, rackBody('D-4', 'C-2'), [], META);
    const realEnqueueAll = unsentQueue.enqueueAll;
    const enqueueSpy = jest.spyOn(unsentQueue, 'enqueueAll').mockImplementation(async (inputs, opts, alsoInTx, sendOpts) => {
      if (inputs.some(input => input.kind === 'photos')) throw new Error('ENOSPC');
      return realEnqueueAll(inputs, opts, alsoInTx, sendOpts);
    });

    await expect(
      kind.saveGrnEditAndWait(GRN, noteBody(null, 'never-stored'), [{ file: addPhoto('fail-1.jpg'), role: 'header' }], META)
    ).rejects.toThrow('ENOSPC');

    expect(saveWait.saveWaitLeft(first.id)).toBe(0);
    const [rolledBack] = await items();
    expect(rolledBack.id).toBe(first.id);
    expect(JSON.parse(rolledBack.body)).toEqual(rackBody('D-4', 'C-2'));
    expect(rolledBack.what).toBe('GRN B714: Rack changed');

    // (b) Standalone new edit
    await rawRun(`DELETE FROM items`);
    await expect(
      kind.saveGrnEditAndWait(GRN, rackBody('D-4', 'E-9'), [{ file: addPhoto('fail-2.jpg'), role: 'header' }], META)
    ).rejects.toThrow('ENOSPC');
    enqueueSpy.mockRestore();

    expect(await items()).toHaveLength(0);
  });

  it('failed or half copyToForm on joined edit keeps item and all photos refused (nothing deleted)', async () => {
    const phone = await start();
    const { File } = require('expo-file-system') as typeof import('expo-file-system');
    await offline(phone);

    const earlierPhoto = addPhoto('half-j-earlier.jpg');
    const first = await kind.saveGrnEditOffline(GRN, rackBody('D-4', 'C-2'), [{ file: earlierPhoto, role: 'header' }], META);

    await online(phone);
    server.answers[RPC] = () => refusal('QTY_BELOW_DISPATCHED');

    const newer1 = addPhoto('half-j-1.jpg');
    const newer2 = addPhoto('half-j-2.jpg');
    const realCopy = File.prototype.copy;
    const copySpy = jest.spyOn(File.prototype, 'copy').mockImplementation(function (this: InstanceType<typeof File>, to) {
      // Fail when copying the 2nd newer photo back to the form (half copy).
      if (to.uri === newer2) throw new Error('ENOSPC');
      return realCopy.call(this, to);
    });
    const realEnqueueAll = unsentQueue.enqueueAll;
    const enqueueSpy = jest.spyOn(unsentQueue, 'enqueueAll').mockImplementation(async (inputs, opts, alsoInTx, sendOpts) => {
      const saved = await realEnqueueAll(inputs, opts, alsoInTx, sendOpts);
      if (inputs.some(input => input.kind === 'photos')) {
        files.held.delete(newer1);
        files.held.delete(newer2);
      }
      return saved;
    });

    const run = kind.saveGrnEditAndWait(
      GRN,
      noteBody(null, 'bad-note'),
      [
        { file: newer1, role: 'header' },
        { file: newer2, role: 'header' },
      ],
      META
    );
    await jest.advanceTimersByTimeAsync(1_000);
    const saved = await run;
    copySpy.mockRestore();
    enqueueSpy.mockRestore();

    expect(saved.outcome).toBe('refused');
    const rows = await items();
    const editRow = rows.find(r => r.id === first.id)!;
    expect(editRow.state).toBe('refused');
    expect(JSON.parse(editRow.body).previous).toBeUndefined();
    // Both earlier and newer photo items and all photo rows remain intact.
    expect(rows.filter(r => r.kind === 'photos')).toHaveLength(2);
    expect(await photoRows()).toHaveLength(3);
  });

  it('failed copyToForm on standalone edit keeps item and all photos refused (nothing deleted)', async () => {
    const phone = await start();
    const { File } = require('expo-file-system') as typeof import('expo-file-system');
    await online(phone);
    server.answers[RPC] = () => refusal('QTY_BELOW_DISPATCHED');

    const p1 = addPhoto('half-s-1.jpg');
    const p2 = addPhoto('half-s-2.jpg');
    const realCopy = File.prototype.copy;
    const copySpy = jest.spyOn(File.prototype, 'copy').mockImplementation(function (this: InstanceType<typeof File>, to) {
      // Fail when copying the 1st photo back to the form.
      if (to.uri === p1) throw new Error('ENOSPC');
      return realCopy.call(this, to);
    });
    const realEnqueueAll = unsentQueue.enqueueAll;
    const enqueueSpy = jest.spyOn(unsentQueue, 'enqueueAll').mockImplementation(async (inputs, opts, alsoInTx, sendOpts) => {
      const saved = await realEnqueueAll(inputs, opts, alsoInTx, sendOpts);
      if (inputs.some(input => input.kind === 'photos')) {
        files.held.delete(p1);
        files.held.delete(p2);
      }
      return saved;
    });

    const run = kind.saveGrnEditAndWait(
      GRN,
      rackBody('D-4', 'E-9'),
      [
        { file: p1, role: 'header' },
        { file: p2, role: 'header' },
      ],
      META
    );
    await jest.advanceTimersByTimeAsync(1_000);
    const saved = await run;
    copySpy.mockRestore();
    enqueueSpy.mockRestore();

    expect(saved.outcome).toBe('refused');
    const rows = await items();
    const editRow = rows.find(r => r.kind === 'grnEdit')!;
    expect(editRow.state).toBe('refused');
    expect(rows.filter(r => r.kind === 'photos')).toHaveLength(1);
    expect(await photoRows()).toHaveLength(2);
  });

  it('failed half copyToForm when app closed (settleLeftRefusals) keeps item and all photos refused', async () => {
    const phone = await start();
    const { File } = require('expo-file-system') as typeof import('expo-file-system');
    await offline(phone);

    const earlierPhoto = addPhoto('left-half-earlier.jpg');
    const first = await kind.saveGrnEditOffline(GRN, rackBody('D-4', 'C-2'), [{ file: earlierPhoto, role: 'header' }], META);
    await formDrafts.saveFormDraft({
      kind: 'grnEdit',
      grnId: GRN,
      state: { header: { note: 'newer-in-form' }, items: [] },
      customer: META.customer,
    });

    const newer1 = addPhoto('left-half-1.jpg');
    const newer2 = addPhoto('left-half-2.jpg');
    const joined = await kind.saveGrnEditOffline(
      GRN,
      noteBody(null, 'newer-in-form'),
      [
        { file: newer1, role: 'header' },
        { file: newer2, role: 'header' },
      ],
      META
    );
    const joinedRow = (await items()).find(r => r.id === joined.id)!;
    const withPrev = {
      ...JSON.parse(joinedRow.body),
      previous: { body: rackBody('D-4', 'C-2'), what: 'GRN B714: Rack changed', photoItems: [first.photoItemId] },
    };
    await (await unsentDb.getUnsentDb()).run(
      `UPDATE items SET state = 'refused', attempts = 1, last_error = 'QTY_BELOW_DISPATCHED', body = ? WHERE id = ?`,
      [JSON.stringify(withPrev), joined.id]
    );
    await (require('@/features/unsent/unsentStore') as typeof import('@/features/unsent/unsentStore')).refreshUnsent();

    let copyCount = 0;
    const realCopy = File.prototype.copy;
    const copySpy = jest.spyOn(File.prototype, 'copy').mockImplementation(function (this: InstanceType<typeof File>, to) {
      copyCount += 1;
      if (copyCount === 2) throw new Error('ENOSPC');
      return realCopy.call(this, to);
    });

    await online(phone);
    await pass(phone);
    copySpy.mockRestore();

    const rows = await items();
    const editRow = rows.find(r => r.id === first.id)!;
    expect(editRow.state).toBe('refused');
    expect(JSON.parse(editRow.body).previous).toBeUndefined();
    expect(rows.filter(r => r.kind === 'photos')).toHaveLength(2);
    expect(await photoRows()).toHaveLength(3);
    expect(calls()).toHaveLength(0);
  });

  it('WH-722 #1: transient SQLite read error in hasFormDraft during settleLeftRefusals does NOT strip previous', async () => {
    const phone = await start();
    await offline(phone);

    const first = await kind.saveGrnEditOffline(GRN, rackBody('D-4', 'C-2'), [], META);
    await formDrafts.saveFormDraft({
      kind: 'grnEdit',
      grnId: GRN,
      state: { header: { note: 'still-in-form' }, items: [] },
      customer: META.customer,
    });
    const joined = await kind.saveGrnEditOffline(GRN, noteBody(null, 'still-in-form'), [], META);
    const joinedRow = (await items()).find(r => r.id === joined.id)!;
    const withPrev = {
      ...JSON.parse(joinedRow.body),
      previous: { body: rackBody('D-4', 'C-2'), what: 'GRN B714: Rack changed', photoItems: [] },
    };
    await (await unsentDb.getUnsentDb()).run(
      `UPDATE items SET state = 'refused', attempts = 1, last_error = 'QTY_BELOW_DISPATCHED', body = ? WHERE id = ?`,
      [JSON.stringify(withPrev), joined.id]
    );
    await (require('@/features/unsent/unsentStore') as typeof import('@/features/unsent/unsentStore')).refreshUnsent();

    const draftSpy = jest.spyOn(formDrafts, 'hasFormDraft').mockRejectedValue(new Error('SQLITE_BUSY'));
    await online(phone);
    await pass(phone);
    draftSpy.mockRestore();

    const [stillRefused] = await items();
    expect(stillRefused.id).toBe(first.id);
    expect(stillRefused.state).toBe('refused');
    expect(JSON.parse(stillRefused.body).previous).toEqual(withPrev.previous);

    // Next pass succeeds and restores the earlier edit.
    server.answers[RPC] = success;
    await pass(phone);
    const [restored] = await items();
    expect(restored.state).toBe('sent');
    expect(calls()).toHaveLength(1);
    expect(calls()[0].args.p_changes).toEqual(rackBody('D-4', 'C-2'));
  });

  it.each([
    ['wrong body version', { body: { v: 2, grnId: GRN }, what: 'Bad', photoItems: [] }],
    ['non-string what', { body: rackBody('D-4', 'C-2'), what: 123, photoItems: [] }],
    ['non-string photoItems entry', { body: rackBody('D-4', 'C-2'), what: 'Bad', photoItems: [42] }],
  ])('WH-722 #2: malformed previous (%s) is safely rejected by joinedEdit', async (_label, badPrevious) => {
    const phone = await start();
    await offline(phone);

    // Put an unfinished form draft on the phone so a broken `isEarlierEdit` WOULD actually revive the junk payload!
    await formDrafts.saveFormDraft({
      kind: 'grnEdit',
      grnId: GRN,
      state: { header: { note: 'in-form' }, items: [] },
      customer: META.customer,
    });
    const first = await kind.saveGrnEditOffline(GRN, rackBody('D-4', 'C-2'), [], META);
    const body = { ...rackBody('D-4', 'C-2'), previous: badPrevious };
    await (await unsentDb.getUnsentDb()).run(
      `UPDATE items SET state = 'refused', attempts = 1, last_error = 'QTY_BELOW_DISPATCHED', body = ? WHERE id = ?`,
      [JSON.stringify(body), first.id]
    );
    await (require('@/features/unsent/unsentStore') as typeof import('@/features/unsent/unsentStore')).refreshUnsent();

    await online(phone);
    await pass(phone);

    const [row] = await items();
    expect(row.id).toBe(first.id);
    expect(row.state).toBe('refused');
    expect(calls()).toHaveLength(0);
  });
});
