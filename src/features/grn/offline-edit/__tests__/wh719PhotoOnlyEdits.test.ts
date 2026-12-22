/**
 * WH-719 (+ rework 1 M1 & M2): photo-only edits of a sent GRN saved offline or online.
 *
 * Real: src/features/unsent (queue, engine, registry, store, photosKind), src/features/grn/offline-edit (grnEditKind,
 * grnEditChanges, grnEditSave). Faked at the edge: the server's RPC & storage answers, expo-sqlite, files, NetInfo, AppState.
 */
import { eraseEverything, resetEnv, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { addPhoto, bootUnsent, NO_NETWORK, rawRows, rawRun, server, type RpcAnswer } from '@/tests/unsent/unsentPhone';

const EDIT_RPC = 'apply_grn_changes';
const REG_RPC = 'register_grn_image_upload';
const DEL_RPC = 'delete_grn_image';
const GRN = 'g-WH719';
const META = { grnNumber: 'B719', customer: 'Fictional Traders' };

const rackBody = (from: string, to: string, extra: Record<string, unknown> = {}) => ({
  v: 1 as const,
  grnId: GRN,
  loadedAt: '2026-11-25T10:00:00+00:00',
  recordedAt: '2026-11-27T09:00:00.000Z',
  lots: { l06: { rack: { from, to } } },
  ...extra,
});
const addLineBody = (clientLineId: string, name = 'Fictional Wheat') => ({
  v: 1 as const,
  grnId: GRN,
  loadedAt: '2026-11-25T10:00:00+00:00',
  recordedAt: '2026-11-27T09:00:00.000Z',
  linesAdded: [
    {
      clientLineId,
      item_id: 'it-1',
      item_name: name,
      qty: 10,
      weight: 500,
      packaging: null,
      rack: 'A-1',
      package_mark: 'FM',
    },
  ],
});
const removeLineBody = (clientLineId: string) => ({
  v: 1 as const,
  grnId: GRN,
  loadedAt: '2026-11-25T10:00:00+00:00',
  recordedAt: '2026-11-27T09:01:00.000Z',
  linesRemoved: [{ lotId: clientLineId, item_name: 'Fictional Wheat', qty: 10 }],
});
const editSuccess = (linesAdded: { clientLineId: string; lotId: string }[] = []): RpcAnswer => ({
  data: {
    success: true,
    grn_id: GRN,
    gr_no: 'B719',
    updated_at: '2026-11-27T09:10:00+00:00',
    applied: { header: [], lots: { l06: ['rack'] } },
    lines_added: linesAdded.map(l => ({ client_line_id: l.clientLineId, grn_trl_id: l.lotId })),
    lines_removed: [],
    replaced: [],
  },
  error: null,
});
const refusal = (code: string): RpcAnswer => ({
  data: { success: false, reason: code, code, error: 'Refused', message: 'Refused' },
  error: null,
});

function withStorage(): void {
  const supabase = require('@/config/supabaseConfig') as Record<string, unknown>;
  const client = async () => ({
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      server.calls.push({ name, args });
      return (await server.answers[name]?.(args)) ?? NO_NETWORK;
    },
    storage: {
      from: () => ({
        upload: async (path: string) => ({ data: { path }, error: null }),
        remove: async (paths: string[]) => ({ data: paths.map(name => ({ name })), error: null }),
      }),
    },
  });
  supabase.getAuthenticatedClient = client;
  supabase.getSupabaseClient = client;
}

type Phone = Awaited<ReturnType<typeof bootUnsent>>;
type GrnEditKind = typeof import('@/features/grn/offline-edit/grnEditKind');

let kind: GrnEditKind;
let photoSeq = 0;

async function start(): Promise<Phone> {
  const phone = await bootUnsent();
  withStorage();
  require('@/features/unsent/photosKind');
  kind = require('@/features/grn/offline-edit/grnEditKind');
  await phone.store.initUnsent();
  server.answers[EDIT_RPC] = () => editSuccess();
  server.answers[REG_RPC] = args => {
    photoSeq += 1;
    // Mirror the real server: reject unresolved temp clientLineId refs.
    if (typeof args.p_grn_item_id === 'string' && args.p_grn_item_id.startsWith('item-')) {
      return refusal('INVALID_LINE_REF');
    }
    return {
      data: { success: true, image_id: `img-${photoSeq}`, storage_path: `grn/p-${photoSeq}.jpg`, upload_token: 'tok' },
      error: null,
    };
  };
  server.answers.confirm_grn_image_upload = () => ({ data: { success: true }, error: null });
  server.answers[DEL_RPC] = args => ({ data: { success: true, storage_path: `grn/${String(args.p_image_id)}.jpg` }, error: null });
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
    seq: number;
    kind: string;
    state: string;
    body: string;
    target_ref: string | null;
    depends_on: string | null;
    refusal_code?: string | null;
    last_error: string | null;
  }>('items', 'ORDER BY seq');
const photoRows = () =>
  rawRows<{ item_id: string; client_photo_id: string; file: string; role: string; line_ref: string | null }>('item_photos');
const callOrder = () => server.calls.filter(c => c.name === EDIT_RPC || c.name === REG_RPC || c.name === DEL_RPC).map(c => c.name);

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-27T09:00:00+05:30') });
  resetEnv();
  files.reset();
  server.reset();
  photoSeq = 0;
});
afterEach(async () => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  await eraseEverything();
});

describe('WH-719: photo-only edits of a sent GRN', () => {
  it('sends header photo, existing-lot line photo, and removed photo alone (offline and online) without holding any', async () => {
    const phone = await start();
    await offline(phone);

    const header = addPhoto('header-only.jpg');
    const line = addPhoto('line-only.jpg');
    const rHeader = await kind.saveGrnEditOffline(GRN, null, [{ file: header, role: 'header' }], META);
    const rLine = await kind.saveGrnEditOffline(GRN, null, [{ file: line, role: 'item', lineRef: 'l06' }], META);
    const rRemove = await kind.saveGrnEditOffline(GRN, null, [], { ...META, removePhotoIds: ['old-img-1'] });

    // Stored as photos-only items, NEVER empty grnEdit items.
    const stored = await items();
    expect(stored.map(r => r.kind)).toEqual(['photos', 'photos', 'photos']);
    expect(stored.map(r => r.id)).toEqual([rHeader.id, rLine.id, rRemove.id]);
    for (const row of stored) expect(JSON.parse(row.target_ref!).photosOnly).toBe(true);

    await online(phone);
    await pass(phone);

    expect(server.calls.filter(c => c.name === EDIT_RPC)).toHaveLength(0);
    expect(server.calls.filter(c => c.name === REG_RPC)).toHaveLength(2);
    expect(server.calls.filter(c => c.name === DEL_RPC)).toHaveLength(1);
    expect(server.calls.find(c => c.name === DEL_RPC)?.args.p_image_id).toBe('old-img-1');
    for (const row of await items()) expect(row.state).toBe('sent');

    // Online photo-only save also goes straight through without grnEdit or holding.
    server.calls.length = 0;
    const onlinePhoto = addPhoto('online-only.jpg');
    const onlineSave = kind.saveGrnEditAndWait(GRN, null, [{ file: onlinePhoto, role: 'header' }], META);
    await jest.advanceTimersByTimeAsync(2_000);
    await onlineSave;
    expect(server.calls.filter(c => c.name === EDIT_RPC)).toHaveLength(0);
    expect(server.calls.filter(c => c.name === REG_RPC)).toHaveLength(1);
    for (const row of await items()) expect(row.state).toBe('sent');
  });

  it('multiple photo-only saves in a row with an app restart between them all arrive', async () => {
    const phone1 = await start();
    await offline(phone1);
    const p1 = addPhoto('restart-1.jpg');
    await kind.saveGrnEditOffline(GRN, null, [{ file: p1, role: 'header' }], META);

    // Simulate app close and reopen before second photo-only save.
    const phone2 = await start();
    await offline(phone2);
    const p2 = addPhoto('restart-2.jpg');
    await kind.saveGrnEditOffline(GRN, null, [{ file: p2, role: 'header' }], META);

    expect((await items()).filter(r => r.kind === 'photos')).toHaveLength(2);
    await online(phone2);
    await pass(phone2);
    expect(server.calls.filter(c => c.name === REG_RPC)).toHaveLength(2);
    for (const row of await items()) expect(row.state).toBe('sent');
  });

  it('sends photo-only save before and after a field edit in order, and does NOT refuse unrelated photo-only save when field edit is refused (WH-719r1 M1)', async () => {
    const phone = await start();
    await offline(phone);

    const before = addPhoto('before.jpg');
    await kind.saveGrnEditOffline(GRN, null, [{ file: before, role: 'header' }], META);
    const edit = await kind.saveGrnEditOffline(GRN, rackBody('D-4', 'C-2'), [], META);
    const afterHeader = addPhoto('after-header.jpg');
    const afterLine = addPhoto('after-line.jpg');
    const after = await kind.saveGrnEditOffline(
      GRN,
      null,
      [
        { file: afterHeader, role: 'header' },
        { file: afterLine, role: 'item', lineRef: 'l06' },
      ],
      { ...META, removePhotoIds: ['old-img-2'] }
    );

    // Unrelated after-photo must NOT depend on the field edit row (only order waits via waitsForEdit).
    const afterRow = (await items()).find(r => r.id === after.id)!;
    expect(afterRow.depends_on).toBeNull();

    // Order when edit succeeds: before photo -> edit -> after photos.
    await online(phone);
    await pass(phone);
    const order = callOrder();
    const firstReg = order.indexOf(REG_RPC);
    const editIdx = order.indexOf(EDIT_RPC);
    const delIdx = order.indexOf(DEL_RPC);
    expect(firstReg).toBeGreaterThanOrEqual(0);
    expect(editIdx).toBeGreaterThan(firstReg);
    expect(delIdx).toBeGreaterThan(editIdx);
    for (const row of await items()) expect(row.state).toBe('sent');

    // Now test M1: field edit is refused -> unrelated photo-only save saved AFTER it STILL succeeds!
    await rawRun(`DELETE FROM items`);
    server.calls.length = 0;
    await offline(phone);
    const edit2 = await kind.saveGrnEditOffline(GRN, rackBody('D-4', 'E-9'), [], META);
    const afterRefused = await kind.saveGrnEditOffline(
      GRN,
      null,
      [{ file: addPhoto('unrelated-after-refused.jpg'), role: 'header' }],
      { ...META, removePhotoIds: ['old-img-3'] }
    );
    expect(edit2.id).not.toBe(afterRefused.id);

    server.answers[EDIT_RPC] = () => refusal('QTY_BELOW_DISPATCHED');
    await online(phone);
    await pass(phone);

    const rows2 = await items();
    expect(rows2.find(r => r.id === edit2.id)?.state).toBe('refused');
    const afterRefusedRow = rows2.find(r => r.id === afterRefused.id)!;
    expect(afterRefusedRow.state).toBe('sent');
    expect(afterRefusedRow.last_error).toBeNull();
    expect(server.calls.filter(c => c.name === REG_RPC)).toHaveLength(1);
    expect(server.calls.filter(c => c.name === DEL_RPC)).toHaveLength(1);
  });

  it('undoing a field edit (merged === null) removes only the edit and keeps valid photos from both edits', async () => {
    const phone = await start();
    await offline(phone);

    const tempLineId = 'item-undo-both';
    const p1 = addPhoto('undo-first.jpg');
    const first = await kind.saveGrnEditOffline(GRN, addLineBody(tempLineId), [{ file: p1, role: 'header' }], META);
    const p2 = addPhoto('undo-second.jpg');
    const second = await kind.saveGrnEditOffline(GRN, removeLineBody(tempLineId), [{ file: p2, role: 'header' }], META);
    expect(second.undone).toBe(true);

    const rows = await items();
    expect(rows.find(r => r.id === first.id)).toBeUndefined();
    expect(rows.filter(r => r.kind === 'grnEdit')).toHaveLength(0);
    expect(rows.filter(r => r.kind === 'photos')).toHaveLength(2);

    await online(phone);
    await pass(phone);
    expect(server.calls.filter(c => c.name === EDIT_RPC)).toHaveLength(0);
    expect(server.calls.filter(c => c.name === REG_RPC)).toHaveLength(2);
    for (const row of await items()) expect(row.state).toBe('sent');
  });

  it('WH-719r1 M2: undoing a newly added line drops the temp-line photo cleanly while sending the header photo', async () => {
    const phone = await start();
    await offline(phone);

    const tempLineId = 'item-temp-719';
    const headerPhoto = addPhoto('m2-header.jpg');
    const tempLinePhoto = addPhoto('m2-templine.jpg');
    const first = await kind.saveGrnEditOffline(
      GRN,
      addLineBody(tempLineId),
      [
        { file: headerPhoto, role: 'header' },
        { file: tempLinePhoto, role: 'item', lineRef: tempLineId },
      ],
      META
    );
    expect((await photoRows()).some(p => p.line_ref === tempLineId)).toBe(true);

    // Undo the added line: field edit becomes null.
    const second = await kind.saveGrnEditOffline(GRN, removeLineBody(tempLineId), [], META);
    expect(second.undone).toBe(true);

    const rows = await items();
    expect(rows.find(r => r.id === first.id)).toBeUndefined();
    // Temp-line photo MUST be dropped; header photo MUST remain.
    const remainingPhotos = await photoRows();
    expect(remainingPhotos.some(p => p.line_ref === tempLineId)).toBe(false);
    expect(remainingPhotos.filter(p => p.role === 'header')).toHaveLength(1);

    await online(phone);
    await pass(phone);
    // Server receives ONLY the valid header photo (never 'item-temp-719') and sends it cleanly.
    const regCalls = server.calls.filter(c => c.name === REG_RPC);
    expect(regCalls).toHaveLength(1);
    expect(regCalls[0].args.p_image_type).toBe('header');
    expect(regCalls.some(c => typeof c.args.p_grn_item_id === 'string' && c.args.p_grn_item_id.startsWith('item-'))).toBe(false);
    for (const row of await items()) expect(row.state).toBe('sent');
  });

  it('drops legacy empty grnEdit rows (waiting, refused, or in doubt) and sends their photos', async () => {
    const phone = await start();
    await offline(phone);

    const { getUnsentDb } = require('@/features/unsent/unsentDb') as typeof import('@/features/unsent/unsentDb');
    const { getSessionCacheScope } = require('@/utils/cacheManager') as typeof import('@/utils/cacheManager');
    const db = await getUnsentDb();
    const scope = (await getSessionCacheScope())!;
    server.answers.get_submission_result = () => ({ data: { found: false }, error: null });
    server.answers[EDIT_RPC] = () => refusal('NOTHING_TO_CHANGE');
    // Seed 3 legacy empty grnEdit rows + attached photos: waiting (saved), refused, and in-doubt (sending).
    for (const [idx, state] of (['saved', 'refused', 'sending'] as const).entries()) {
      const editId = `legacy-edit-${idx}`;
      const photoId = `legacy-photo-${idx}`;
      const legacyBody = JSON.stringify({
        v: 1,
        grnId: GRN,
        loadedAt: '2026-11-25T10:00:00+00:00',
        recordedAt: '2026-11-27T08:00:00.000Z',
      });
      await db.run(
        `INSERT INTO items (id, seq, scope, recorder_name, kind, request_key, body, depends_on, target_ref, what, customer, state, attempts, recorded_at, recorded_tick, last_error)
         VALUES (?, ?, ?, 'Fictional Staff', 'grnEdit', ?, ?, NULL, ?, 'GRN B719', NULL, ?, ?, ?, 0, ?)`,
        [editId, 100 + idx * 2, scope, `rk-e-${idx}`, legacyBody, JSON.stringify({ grnId: GRN, number: 'B719' }), state, state === 'saved' ? 0 : 1, Date.now(), state === 'refused' ? 'There is nothing to change' : null]
      );
      await db.run(
        `INSERT INTO items (id, seq, scope, recorder_name, kind, request_key, body, depends_on, target_ref, what, customer, state, attempts, recorded_at, recorded_tick)
         VALUES (?, ?, ?, 'Fictional Staff', 'photos', ?, ?, ?, ?, '1 photo for GRN B719', NULL, 'saved', 0, ?, 0)`,
        [photoId, 101 + idx * 2, scope, `rk-p-${idx}`, JSON.stringify({ doc: 'grn', recordId: GRN }), editId, JSON.stringify({ grnId: GRN, number: 'B719' }), Date.now()]
      );
      const src = addPhoto(`legacy-${idx}.jpg`);
      await db.run(
        `INSERT INTO item_photos (item_id, file, client_photo_id, role, line_ref, done, missing)
         VALUES (?, ?, ?, 'header', NULL, 0, 0)`,
        [photoId, src, `cp-${idx}`]
      );
    }

    await online(phone);
    await pass(phone);

    const rows = await items();
    expect(rows.filter(r => r.kind === 'grnEdit')).toHaveLength(0);
    // Neither saved nor refused legacy empty edits hit apply_grn_changes; only the already-in-doubt one asks once to settle.
    expect(server.calls.filter(c => c.name === EDIT_RPC).length).toBeLessThanOrEqual(1);
    const photos = rows.filter(r => r.kind === 'photos');
    expect(photos).toHaveLength(3);
    for (const p of photos) expect(p.state).toBe('sent');
    expect(server.calls.filter(c => c.name === REG_RPC)).toHaveLength(3);
  });

  it('a refused photo-only save does not block a later field edit', async () => {
    const phone = await start();
    await offline(phone);

    const photo = await kind.saveGrnEditOffline(GRN, null, [{ file: addPhoto('bad-photo.jpg'), role: 'header' }], META);
    const edit = await kind.saveGrnEditOffline(GRN, rackBody('D-4', 'C-2'), [], META);

    server.answers[REG_RPC] = () => refusal('FILE_REJECTED');
    await online(phone);
    await pass(phone);

    const rows = await items();
    expect(rows.find(r => r.id === photo.id)?.state).toBe('refused');
    expect(rows.find(r => r.id === edit.id)?.state).toBe('sent');
    expect(server.calls.filter(c => c.name === EDIT_RPC)).toHaveLength(1);
  });
});
