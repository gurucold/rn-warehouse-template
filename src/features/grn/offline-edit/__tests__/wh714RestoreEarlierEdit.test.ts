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

    // Now save an edit online that the server refuses. Because the older photo-only item sits ahead in sequence,
    // waitForOutcome answers 'later', while the send pass sends the edit and receives the refusal.
    await online(phone);
    server.answers[RPC] = () => refusal('QTY_BELOW_DISPATCHED');
    const run = kind.saveGrnEditAndWait(GRN, noteBody(null, 'bad-note'), [], META);
    await jest.advanceTimersByTimeAsync(1_000);
    const saved = await run;
    expect(calls()).toHaveLength(1);
    expect(saved.outcome).toBe('later');

    // Photo-only item remains waiting with its file intact; only the refused edit is marked refused.
    const rows = await items();
    const photoRow = rows.find(r => r.id === photoOnly.id)!;
    expect(photoRow.kind).toBe('photos');
    expect(photoRow.state).toBe('saved');
    const editRow = rows.find(r => r.kind === 'grnEdit')!;
    expect(editRow.state).toBe('refused');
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
