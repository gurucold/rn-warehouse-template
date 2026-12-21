/// <reference types="node" />
/// <reference types="jest" />
/**
 * WH-693: a new GRN refused for its number becomes a clash draft, which goes only when the server accepts its GRN, when the
 * person deletes it or the account, or after 14 days (specs/grn-number-offline-clash-draft.md, criteria 4 to 9, 16 and 17).
 *
 * Real: the queue, the send engine, the drafts, the activity and the unsent-work file. Faked at the edge: the server's answer
 * to each RPC, expo-sqlite, files, NetInfo and the signed-in person.
 */
import { eraseEverything, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { rawRows, server } from '@/tests/unsent/unsentPhone';
import { bootNewRecords, callsOf, grnPayload, grnSaved, refusal } from '@/tests/unsent/newRecordPhone';

const FIRST_REFUSED = '2026-11-27T04:00:00+00:00';
const SECOND_REFUSED = '2026-11-29T04:00:00+00:00';
const DAY = 24 * 60 * 60 * 1000;

type Saved = { path: string };
const offlineNew = () => require('@/features/unsent/offlineNew') as { saveNewGrn(payload: unknown, form: Record<string, unknown>): Promise<Saved> };
const drafts = () => require('@/features/unsent/clashDrafts') as typeof import('@/features/unsent/clashDrafts');
const scopeNow = async () => (await (require('@/utils/cacheManager') as typeof import('@/utils/cacheManager')).getSessionCacheScope())!;

interface DraftRow { id: string; scope: string; number: string; first_request_key: string; last_request_key: string; first_refused_at: number }
const draftRows = () => rawRows<DraftRow>('drafts');
const items = () => rawRows<{ kind: string; state: string; request_key: string }>('items', 'ORDER BY seq');
const activity = () => rawRows<{ scope: string; event: string; number: string | null; draft_key: string | null }>('activity', 'ORDER BY at, rowid');
const events = async () => (await activity()).map(entry => entry.event).sort();

const taken = (refusedAt: string) =>
  refusal('NUMBER_TAKEN', { draft: true, number: 'A-7', refused_at: refusedAt, holder: { grn_id: 'g-other', gr_no: 'A-7', customer_name: 'Bina Fictional Stores' } });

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

async function save(form: Record<string, unknown> = {}, number = 'A-7') {
  const work = offlineNew().saveNewGrn(grnPayload({ number }), { numberMode: 'typed', ...form });
  await jest.advanceTimersByTimeAsync(100);
  return work;
}

/** A GRN numbered offline and refused when sent: the phone then holds one draft. */
async function phoneWithDraft() {
  const phone = await bootNewRecords();
  await phone.offline();
  expect((await save()).path).toBe('saved');
  server.answers.save_grn = () => taken(FIRST_REFUSED);
  await phone.online();
  await phone.pass();
  const [draft] = await draftRows();
  server.calls.length = 0;
  return { phone, draft: draft!, from: { clashDraft: { id: draft!.id, firstRequestKey: draft!.first_request_key } } };
}

const sentArgs = () => callsOf('save_grn').map(call => call.args as Record<string, unknown>);

describe('a GRN refused for its number', () => {
  it('leaves the unsent list and is kept as one draft under its first request, with a "Not saved" entry', async () => {
    const { draft } = await phoneWithDraft();

    expect(await draftRows()).toHaveLength(1);
    expect(draft).toMatchObject({ number: 'A-7', scope: await scopeNow(), first_refused_at: Date.parse(FIRST_REFUSED) });
    expect(draft.last_request_key).toBe(draft.first_request_key);
    expect(await items()).toEqual([]);
    expect((await activity()).map(entry => [entry.event, entry.number, entry.draft_key])).toEqual([['notSaved', 'A-7', draft.first_request_key]]);
  });
});

describe('a draft sent again', () => {
  it('names its first refused request, and goes once the server accepts it, with one "Draft sent" entry', async () => {
    const { phone, draft, from } = await phoneWithDraft();
    await phone.offline();
    expect((await save(from, 'A-8')).path).toBe('saved');
    // Kept, not sent: the draft stays.
    expect((await draftRows()).map(row => row.id)).toEqual([draft.id]);

    server.answers.save_grn = () => grnSaved('A-8');
    await phone.online();
    await phone.pass();

    expect(sentArgs().map(args => args.p_replaces_request_key)).toEqual([draft.first_request_key]);
    expect(await draftRows()).toEqual([]);
    expect(await events()).toEqual(['draftSent', 'notSaved']);
    expect((await activity()).find(entry => entry.event === 'draftSent')).toMatchObject({ number: 'A-8', draft_key: draft.first_request_key });
  });

  it('refused again from the queue: still one draft, with the first request and the first date', async () => {
    const { phone, draft, from } = await phoneWithDraft();
    await phone.offline();
    await save(from);
    server.answers.save_grn = () => taken(SECOND_REFUSED);
    await phone.online();
    await phone.pass();

    const after = await draftRows();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ first_request_key: draft.first_request_key, first_refused_at: Date.parse(FIRST_REFUSED) });
    expect(after[0]!.last_request_key).not.toBe(draft.first_request_key);
    expect(await items()).toEqual([]);

    // Sent a third time, it still names the first request.
    server.calls.length = 0;
    await phone.offline();
    await save({ clashDraft: { id: after[0]!.id, firstRequestKey: after[0]!.first_request_key } });
    server.answers.save_grn = () => grnSaved('A-7');
    await phone.online();
    await phone.pass();
    expect(sentArgs().map(args => args.p_replaces_request_key)).toEqual([draft.first_request_key]);
    expect(await draftRows()).toEqual([]);
  });

  it('refused inside the Save wait and then discarded: the draft is still there, unchanged', async () => {
    const { draft, from } = await phoneWithDraft();
    server.answers.save_grn = () => taken(SECOND_REFUSED);

    const answer = await save(from);
    // The form is left without saving again: whatever still runs is given its time.
    await jest.advanceTimersByTimeAsync(60_000);

    expect(answer.path).toBe('refused');
    expect(await items()).toEqual([]);
    expect(await draftRows()).toEqual([draft]);
  });

  it('saved directly with offline work off and accepted: the draft goes, with its "Draft sent" entry', async () => {
    const { draft } = await phoneWithDraft();

    await drafts().removeOwnAcceptedDraft(draft.id, 'A-9');

    expect(await draftRows()).toEqual([]);
    expect((await activity()).find(entry => entry.event === 'draftSent')).toMatchObject({ number: 'A-9' });
  });
});

describe('Delete my account', () => {
  it("erases that person-and-facility's drafts and activity, and nothing of another's", async () => {
    const { draft } = await phoneWithDraft();
    const scope = await scopeNow();
    const other = `${scope}-another`;
    const db = await (require('@/features/unsent/unsentDb') as typeof import('@/features/unsent/unsentDb')).getUnsentDb();
    await db.run(
      `INSERT INTO drafts (id, scope, facility, kind, body, form_row, what, customer, number, first_request_key, last_request_key,
         first_notice_id, notice_id, first_refused_at, refused_at, holder, recorded_at, drafted_at, opened)
       SELECT 'other-draft', ?, facility, kind, body, form_row, what, customer, number, 'other-key', 'other-key',
         first_notice_id, notice_id, first_refused_at, refused_at, holder, recorded_at, drafted_at, opened FROM drafts WHERE id = ?`,
      [other, draft.id]
    );
    await db.run(
      `INSERT INTO activity (id, scope, facility, at, event, item_kind, what, customer, number, reason, details, draft_key)
       SELECT 'other-entry', ?, facility, at, event, item_kind, what, customer, number, reason, details, 'other-key' FROM activity`,
      [other]
    );

    await drafts().deleteOwnDraftsAndActivity(null);
    expect(await draftRows()).toHaveLength(2);

    await drafts().deleteOwnDraftsAndActivity(scope);

    expect((await draftRows()).map(row => row.id)).toEqual(['other-draft']);
    expect((await activity()).map(entry => entry.scope)).toEqual([other]);
  });
});

describe('the 14 days of a draft', () => {
  it("keeps it until 14 days from the first refusal by the server's clock, then clears it with a \"Cleared\" entry", async () => {
    await phoneWithDraft();
    const after = (ms: number) => new Date(Date.parse(FIRST_REFUSED) + ms).toISOString();

    await drafts().noteSyncServerTime(after(14 * DAY - 1000));
    expect(await drafts().clearExpiredDrafts()).toBe(0);
    expect(await draftRows()).toHaveLength(1);

    await drafts().noteSyncServerTime(after(14 * DAY));
    expect(await drafts().clearExpiredDrafts()).toBe(1);
    expect(await draftRows()).toEqual([]);
    expect(await events()).toEqual(['cleared', 'notSaved']);
  });
});

describe('a number saved on this phone', () => {
  it('counts for the next one at once, the last twenty kept', async () => {
    const phone = await bootNewRecords();
    await phone.offline();
    const saved = require('@/features/unsent/savedNumbers') as typeof import('@/features/unsent/savedNumbers');
    expect(await saved.savedGrnNumbers()).toEqual([]);

    await save({}, 'A-7');
    expect(await saved.savedGrnNumbers()).toEqual(['A-7']);

    for (let n = 1; n <= 20; n += 1) await saved.noteSavedGrnNumber(`B-${n}`);
    const kept = await saved.savedGrnNumbers();
    expect(kept).toHaveLength(20);
    expect(kept).toContain('B-20');
    expect(kept).not.toContain('A-7');
  });
});
