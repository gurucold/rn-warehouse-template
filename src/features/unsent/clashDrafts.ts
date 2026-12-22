/**
 * Clash drafts (WH-693, spec section C; product/tech/WH-693-build-plan.md "Draft store"): a queued new GRN the server refused
 * because its number was already used (`NUMBER_TAKEN` with `draft: true`) leaves the queue and is kept here with everything
 * entered, photos included, for its recorder in its facility.
 *
 * - Not unsent work: not counted for the bar, the 2-hour rule or the account refusals; never handed to the holding list.
 * - Kept in the unsent-work file, so a sign-out, a reload of the copy and a facility switch erase nothing (Product, Q8, Q9).
 * - Gone only by the person's own delete, the server's acceptance of its GRN (by whichever path it was saved; never at the
 *   Save itself, spec step 15), 14 days after the first refusal by the server's clock as the phone last saw it
 *   (`serverTime.ts`), whoever is signed in, or the deletion of the person's account (with their activity).
 * - Photo files are copied to `unsent-work/drafts/` before the step and the queue's own files removed only after it, so an app
 *   killed in between loses no photo (Test's review of WH-693, Medium): the queue item and its files are still there, and the
 *   copies, named by no draft, are removed by the start-up sweep of the drafts folder.
 * - `first_request_key` is the key of the draft's first refused request; a resend names it in `p_replaces_request_key`, also
 *   after a second refusal (Test's review, WH-698). `last_request_key` is the latest refused one.
 *
 * Nothing of a draft is ever logged.
 */
import * as Crypto from 'expo-crypto';
import { File } from 'expo-file-system';
import { registerSessionScoped } from '@/config/sessionScopedRegistry';
import { getSyncSnapshot } from '@/features/phone-copy/syncStore';
import { getSessionCacheScope } from '@/utils/cacheManager';
import { createLogger, loggableError } from '@/utils/logger';
import { heldCopyReady, heldCopyRows } from '@/features/holding/heldRows';
import { askSubmission, LOST_ANSWER_MIN_WAIT_MS } from '@/utils/lostAnswer';
import { directLockOf, directLockText, keptLockOf, readDraftLocks, type DirectLock, type DraftLock } from './draftLocks';
import type { OwnDraftLock } from './draftLockText';
import type { LotField } from './lotChangeKind';
import { answerCodeOf } from './refusalAnswer';
import { allServerTimes, facilityOfScope, noteServerTime, serverMs, serverTimeOf } from './serverTime';
import { fileOfStored, toStored, toStoredOrNull } from './storedPath';
import { addActivity, deleteActivityInTx, pruneActivity, recordAcceptedHeld } from './syncActivity';
import { draftPhotoDirectory, getUnsentDb, type UnsentDb } from './unsentDb';
import { announceUnsentChange, removePhotoFile, withFormFileGuard, type ItemRow, type PhotoRow } from './unsentRows';

const logger = createLogger('[clash-drafts]');

/** A draft is cleared this long after its first refusal (owner, 2026-12-21). */
export const DRAFT_KEEP_MS = 14 * 24 * 60 * 60 * 1000;

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** The GRN that holds the refused number, as the server named it (`holder.customer_name` only when the person may see it). */
export interface ClashHolder {
  grnId: string | null;
  grNo: string | null;
  date: string | null;
  customerName: string | null;
}

/**
 * A quick change of a lot of the GRN that could not be put into one of the draft's lines (WH-693, spec criterion 16; Design 14):
 * kept with the draft and shown in the opened draft as not applied, never sent on its own, held or dropped. One per lot and
 * field, in the order first made, with the latest new value.
 */
export interface NotAppliedChange {
  lotId: string;
  /** The line's item name, when the queued GRN names the line; null when it is not known. */
  item: string | null;
  field: LotField;
  /** The value before the change, when the change says it (`fromKnown`); null is an empty value. */
  from: string | null;
  fromKnown: boolean;
  /** The new value; null is an empty value. */
  to: string | null;
}

/** A draft as the lists show it. */
export interface DraftView {
  id: string;
  /** The refused number. */
  number: string;
  what: string;
  customer: string | null;
  holder: ClashHolder;
  /** The server's time of the first refusal (ms); the 14 days count from it. */
  firstRefusedAt: number;
  /** When the clearing may remove it (ms, server clock). */
  clearsAt: number;
  refusedAt: number;
  opened: boolean;
  firstRequestKey: string;
  lastRequestKey: string;
  /**
   * Set while the draft's resend is on its way or held for a supervisor (spec step 15a, Design 11): the draft cannot be saved
   * again or deleted, and its row opens the GRN on its way. Null for a draft that is free.
   */
  lock: DraftLock | null;
  /** The quick changes that could not be put into the draft (Design 14); [] for none. */
  notApplied: NotAppliedChange[];
}

export interface DraftPhoto {
  /** The full current address of the draft's file ('' when it was missing at the refusal). */
  file: string;
  /** The address the saved form's text names for this photo, when it named one. */
  origin: string | null;
  clientPhotoId: string;
  role: string;
  lineRef: string | null;
  missing: boolean;
}

/** A draft with what the form needs to open it (A5): the queued body, the kept form row and the photos. */
export interface DraftDetail extends DraftView {
  /** The `newGrn` body as it was queued (`NewGrnBody`). */
  body: unknown;
  /** The unfinished form the GRN was saved from, as the queue kept it (`items.form_row`), or null. */
  formRow: unknown;
  photos: DraftPhoto[];
}

interface DraftRow {
  id: string;
  scope: string;
  facility: string;
  kind: string;
  body: string;
  form_row: string | null;
  what: string;
  customer: string | null;
  number: string;
  first_request_key: string;
  last_request_key: string;
  first_notice_id: string | null;
  notice_id: string | null;
  first_refused_at: number;
  refused_at: number;
  holder: string | null;
  recorded_at: number;
  drafted_at: number;
  opened: number;
  held_lock?: string | null;
  not_applied?: string | null;
}

interface DraftPhotoRow {
  draft_id: string;
  file: string;
  origin: string | null;
  client_photo_id: string;
  role: string;
  line_ref: string | null;
  missing: number;
}

/** True for the refusal that makes a draft: `NUMBER_TAKEN` with `draft: true` (contract, migration 287). */
export function isClashDraftAnswer(answer: unknown): answer is Fields {
  return isFields(answer) && answer.success === false && answerCodeOf(answer) === 'NUMBER_TAKEN' && answer.draft === true;
}

function holderOf(value: unknown): ClashHolder {
  const holder = isFields(value) ? value : {};
  return { grnId: textOrNull(holder.grn_id), grNo: textOrNull(holder.gr_no), date: textOrNull(holder.date), customerName: textOrNull(holder.customer_name) };
}

const parse = (text: string | null): unknown => {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

const isLotField = (value: unknown): value is LotField => value === 'rack' || value === 'package_mark';
const valueOrNull = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** The kept not-applied changes of a draft (`drafts.not_applied`); [] when there are none or the text cannot be read. */
function notAppliedOf(text: string | null | undefined): NotAppliedChange[] {
  const kept = parse(text ?? null);
  if (!Array.isArray(kept)) return [];
  return (kept as unknown[]).flatMap(entry => {
    if (!isFields(entry) || typeof entry.lotId !== 'string' || !isLotField(entry.field)) return [];
    return [{ lotId: entry.lotId, item: textOrNull(entry.item), field: entry.field, from: valueOrNull(entry.from), fromKnown: entry.fromKnown === true, to: valueOrNull(entry.to) }];
  });
}

/**
 * Adds `change` to `list` (Design 14): one entry per lot and field, where it was first made, with the first value before it and
 * the latest new value.
 */
function addNotApplied(list: NotAppliedChange[], change: NotAppliedChange): void {
  const same = list.find(entry => entry.lotId === change.lotId && entry.field === change.field);
  if (same === undefined) {
    list.push(change);
    return;
  }
  same.to = change.to;
  same.item ??= change.item;
  if (!same.fromKnown && change.fromKnown) {
    same.from = change.from;
    same.fromKnown = true;
  }
}

function viewOf(row: DraftRow, locks: ReadonlyMap<string, DraftLock>): DraftView {
  return {
    id: row.id,
    number: row.number,
    what: row.what,
    customer: row.customer,
    holder: holderOf(parse(row.holder)),
    firstRefusedAt: row.first_refused_at,
    clearsAt: row.first_refused_at + DRAFT_KEEP_MS,
    refusedAt: row.refused_at,
    opened: row.opened === 1,
    firstRequestKey: row.first_request_key,
    lastRequestKey: row.last_request_key,
    lock: locks.get(row.first_request_key) ?? null,
    notApplied: notAppliedOf(row.not_applied),
  };
}

function fileExists(uri: string): boolean {
  try {
    return uri !== '' && new File(uri).exists;
  } catch {
    return false;
  }
}


/** The request key the draft is known by: the one a resend named (its first refused key), else the refused request's own. */
function firstKeyOf(body: unknown, requestKey: string): string {
  const args = isFields(body) && isFields(body.args) ? body.args : {};
  return textOrNull(args.p_replaces_request_key) ?? requestKey;
}

function numberOf(answer: Fields, body: unknown): string {
  const args = isFields(body) && isFields(body.args) ? body.args : {};
  return textOrNull(answer.number) ?? textOrNull(args.p_gr_no) ?? '';
}

/** What the kept form row says each photo was named in the form's text (`taken`: from that address to the item's file). */
function originsOf(formRow: string | null): Map<string, string> {
  const kept = parse(formRow);
  const origins = new Map<string, string>();
  if (!isFields(kept) || !Array.isArray(kept.taken)) return origins;
  for (const entry of kept.taken as unknown[]) {
    if (isFields(entry) && typeof entry.from === 'string' && typeof entry.to === 'string') origins.set(fileOfStored(entry.to), entry.from);
  }
  return origins;
}

const LOT_FIELDS: readonly LotField[] = ['rack', 'package_mark'];

/**
 * Folds the person's quick changes of the refused GRN's lots into the draft (WH-693, spec criterion 16, Product's ruling): the
 * draft shows the GRN as last left, and the change leaves the queue; it is never sent alone or held. A change is taken only
 * when the server cannot have applied it (`saved`, or refused and not held); any other stays in the queue as before. One
 * whose line both the queued body and the kept form name is put into that line; one that cannot be matched to a line goes
 * with the draft as not applied (`notApplied`, Design 14). Gives back the body and form texts to keep, the ids to delete and
 * the changes not applied.
 */
async function foldLotChanges(
  tx: UnsentDb,
  record: ItemRow,
  bodyText: string,
  formRowText: string | null
): Promise<{ body: string; formRow: string | null; folded: string[]; notApplied: NotAppliedChange[] }> {
  const body = parse(bodyText);
  if (!isFields(body) || typeof body.localId !== 'string' || !Array.isArray(body.lotLocalIds) || !isFields(body.args) || !Array.isArray(body.args.p_items)) {
    return { body: bodyText, formRow: formRowText, folded: [], notApplied: [] };
  }
  const shownLines = isFields(body.show) && Array.isArray(body.show.lines) ? (body.show.lines as unknown[]) : [];
  const notApplied: NotAppliedChange[] = [];
  let matched = 0;
  const localId = body.localId;
  const lotIds = body.lotLocalIds as unknown[];
  const lines = body.args.p_items as unknown[];
  const kept = parse(formRowText);
  const state = isFields(kept) && typeof kept.state === 'string' ? parse(kept.state) : null;
  const formLines = isFields(state) && Array.isArray(state.items) ? (state.items as unknown[]) : null;
  const changes = await tx.all<ItemRow>("SELECT * FROM items WHERE scope = ? AND kind = 'lotChange' ORDER BY seq", [record.scope]);
  const folded: string[] = [];
  for (const change of changes) {
    const changeBody = parse(change.body);
    if (!isFields(changeBody) || changeBody.grnId !== localId || !isFields(changeBody.changes)) continue;
    // Only a change the server cannot hold: not in doubt, not held, not sent.
    const open = change.state === 'saved' || (change.state === 'refused' && (change.held_id ?? null) === null);
    if (!open) continue;
    const index = lotIds.indexOf(changeBody.lotId);
    const line = index < 0 ? undefined : lines[index];
    const formLine = index < 0 || formLines === null ? undefined : formLines[index];
    if (!isFields(line) || !isFields(formLine)) {
      // Not matched to a line (Design 14): kept with the draft as not applied, and it leaves the queue with the GRN.
      const shown = index < 0 ? undefined : shownLines[index];
      const item = isFields(shown) ? textOrNull(shown.itemName) : null;
      const lotId = typeof changeBody.lotId === 'string' ? changeBody.lotId : '';
      for (const field of LOT_FIELDS) {
        const value = changeBody.changes[field];
        if (!isFields(value) || !('to' in value)) continue;
        addNotApplied(notApplied, { lotId, item, field, from: valueOrNull(value.from), fromKnown: 'from' in value, to: valueOrNull(value.to) });
      }
      folded.push(change.id);
      continue;
    }
    for (const field of LOT_FIELDS) {
      const value = changeBody.changes[field];
      if (!isFields(value) || !('to' in value)) continue;
      const to = typeof value.to === 'string' && value.to !== '' ? value.to : null;
      line[field] = to;
      formLine[field] = to ?? '';
    }
    matched += 1;
    folded.push(change.id);
  }
  if (matched === 0 || !isFields(kept) || !isFields(state)) return { body: bodyText, formRow: formRowText, folded, notApplied };
  return { body: JSON.stringify(body), formRow: JSON.stringify({ ...kept, state: JSON.stringify(state) }), folded, notApplied };
}

/**
 * Turns the refused `newGrn` item `record` (and the photos items that follow it) into a draft, in one transaction: the draft and
 * its photo rows are written, the items and their photo rows deleted, and the "Not saved" activity entry written. The photo files
 * are copied to the drafts folder first, and the queue's files removed once the step has committed; when anything fails the
 * copies are removed, so a failure changes nothing (the engine then tries again;
 * the server answers the same refusal for the same request key). The person's quick changes of its lots go with the draft
 * (`foldLotChanges`). A draft refused again keeps its first refusal's time.
 */
export function toDraft(record: ItemRow, answer: Fields): Promise<void> {
  // Under the form-file guard, as a form save: the start-up sweep never lists the drafts folder while copies are being made.
  return withFormFileGuard(() => toDraftGuarded(record, answer));
}

async function toDraftGuarded(record: ItemRow, answer: Fields): Promise<void> {
  const facility = facilityOfScope(record.scope);
  if (facility === null) throw new Error('The item has no facility');
  const db = await getUnsentDb();
  const followers = await db.all<{ id: string }>("SELECT id FROM items WHERE scope = ? AND depends_on = ? AND kind = 'photos'", [record.scope, record.id]);
  const ids = [record.id, ...followers.map(row => row.id)];
  const marks = ids.map(() => '?').join(', ');
  const photos = (await db.all<PhotoRow>(`SELECT * FROM item_photos WHERE item_id IN (${marks}) ORDER BY rowid`, ids)).map(photo => ({ ...photo, file: fileOfStored(photo.file) }));
  const [current] = await db.all<ItemRow>('SELECT * FROM items WHERE id = ? AND scope = ?', [record.id, record.scope]);
  if (!current) throw new Error('The refused item is not there any more');
  const body = parse(current.body);
  const firstKey = firstKeyOf(body, current.request_key);
  const origins = originsOf(current.form_row ?? null);
  const known = await serverTimeOf(db, facility);
  const refusedAt = serverMs(answer.refused_at);
  // No server time in the answer (never expected): the later of the phone's clock and the server's as last seen, so it is never early.
  const refusedOrLater = refusedAt ?? Math.max(known ?? 0, Date.now());
  const firstRefusedAt = serverMs(answer.first_refused_at) ?? refusedOrLater;

  const copied: { from: string; to: string }[] = [];
  const kept: { file: string; origin: string | null; clientPhotoId: string; role: string; lineRef: string | null; missing: boolean }[] = [];
  let superseded: string[] = [];
  const draftId = Crypto.randomUUID();
  try {
    for (const photo of photos) {
      const origin = origins.get(photo.file) ?? null;
      if (!fileExists(photo.file)) {
        // Kept without its file, with a note (spec edge case): the form shows today's missing-photo note.
        kept.push({ file: toStoredOrNull(photo.file) ?? '', origin, clientPhotoId: photo.client_photo_id, role: photo.role, lineRef: photo.line_ref, missing: true });
        continue;
      }
      draftPhotoDirectory().create({ intermediates: true, idempotent: true });
      // The draft's id in the name: a file of an earlier draft of the same photo never stands in the way.
      const target = new File(draftPhotoDirectory(), `${draftId}-${photo.file.slice(photo.file.lastIndexOf('/') + 1)}`);
      await new File(photo.file).copy(target);
      copied.push({ from: photo.file, to: target.uri });
      kept.push({ file: toStored(target.uri), origin, clientPhotoId: photo.client_photo_id, role: photo.role, lineRef: photo.line_ref, missing: false });
    }
    await db.transaction(async tx => {
      const [still] = await tx.all<{ id: string }>('SELECT id FROM items WHERE id = ? AND scope = ?', [record.id, record.scope]);
      if (!still) throw new Error('The refused item is not there any more');
      // A draft already kept under the same first key (a resend that was not taken out of it): the new refusal replaces it.
      const [older] = await tx.all<DraftRow>('SELECT * FROM drafts WHERE first_request_key = ?', [firstKey]);
      if (older) {
        superseded = (await tx.all<{ file: string }>('SELECT file FROM draft_photos WHERE draft_id = ?', [older.id])).map(row => fileOfStored(row.file));
        await tx.run('DELETE FROM draft_photos WHERE draft_id = ?', [older.id]);
        await tx.run('DELETE FROM drafts WHERE id = ?', [older.id]);
      }
      const first = Math.min(firstRefusedAt, older?.first_refused_at ?? firstRefusedAt);
      const number = numberOf(answer, body);
      const fold = await foldLotChanges(tx, current, current.body, current.form_row ?? null);
      // The changes not applied stay with the draft, also when it is refused again (Design 14): the earlier ones first.
      const notApplied = notAppliedOf(older?.not_applied);
      for (const change of fold.notApplied) addNotApplied(notApplied, change);
      await tx.run(
        `INSERT INTO drafts (id, scope, facility, kind, body, form_row, what, customer, number, first_request_key, last_request_key,
           first_notice_id, notice_id, first_refused_at, refused_at, holder, recorded_at, drafted_at, opened, not_applied)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        [
          draftId,
          current.scope,
          facility,
          current.kind,
          fold.body,
          fold.formRow,
          current.what,
          current.customer,
          number,
          firstKey,
          current.request_key,
          textOrNull(answer.first_notice_id) ?? older?.first_notice_id ?? null,
          textOrNull(answer.notice_id),
          first,
          refusedOrLater,
          isFields(answer.holder) ? JSON.stringify(answer.holder) : null,
          current.recorded_at,
          Date.now(),
          notApplied.length === 0 ? null : JSON.stringify(notApplied),
        ]
      );
      for (const photo of kept) {
        await tx.run('INSERT INTO draft_photos (draft_id, file, origin, client_photo_id, role, line_ref, missing) VALUES (?, ?, ?, ?, ?, ?, ?)', [
          draftId,
          photo.file,
          photo.origin,
          photo.clientPhotoId,
          photo.role,
          photo.lineRef,
          photo.missing ? 1 : 0,
        ]);
      }
      for (const id of [...ids, ...fold.folded]) {
        await tx.run('DELETE FROM item_photos WHERE item_id = ?', [id]);
        await tx.run('DELETE FROM items WHERE id = ?', [id]);
      }
      if (refusedAt !== null) await noteServerTime(tx, facility, refusedAt);
      await addActivity(tx, {
        scope: current.scope,
        event: 'notSaved',
        itemKind: current.kind,
        what: current.what,
        customer: current.customer,
        number,
        reason: 'NUMBER_TAKEN',
        details: { holder: answer.holder ?? null },
        draftKey: firstKey,
      });
    });
  } catch (error) {
    for (const entry of copied) removePhotoFile(entry.to);
    throw error;
  }
  // The step has committed: the queue's own files are named by nothing now.
  for (const entry of copied) removePhotoFile(entry.from);
  const now = new Set(copied.map(entry => entry.to));
  for (const uri of superseded) if (!now.has(uri)) removePhotoFile(uri);
  await announceUnsentChange();
}

/** The signed-in person's drafts in this facility, newest refusal first. [] without a session or when the file cannot be read. */
export async function listOwnDrafts(): Promise<DraftView[]> {
  try {
    const scope = await getSessionCacheScope();
    if (!scope) return [];
    const db = await getUnsentDb();
    const rows = await db.all<DraftRow>('SELECT * FROM drafts WHERE scope = ? ORDER BY refused_at DESC, id', [scope]);
    const { locks } = await readDraftLocks(db, scope);
    return rows.map(row => viewOf(row, locks));
  } catch (error) {
    logger.warn('The drafts could not be read', loggableError(error));
    return [];
  }
}

/** How many free drafts the signed-in person has in this facility (a locked one is not counted, Design 11); 0 when they cannot be counted. */
export async function countOwnDrafts(): Promise<number> {
  try {
    const scope = await getSessionCacheScope();
    if (!scope) return 0;
    const db = await getUnsentDb();
    const keys = await db.all<{ first_request_key: string }>('SELECT first_request_key FROM drafts WHERE scope = ?', [scope]);
    const { locks } = await readDraftLocks(db, scope);
    return keys.filter(row => !locks.has(row.first_request_key)).length;
  } catch (error) {
    logger.warn('The drafts could not be counted', loggableError(error));
    return 0;
  }
}

/** One of the signed-in person's drafts with what the form needs to open it; null when it is not theirs or gone. */
export async function ownDraftDetail(id: string): Promise<DraftDetail | null> {
  try {
    const scope = await getSessionCacheScope();
    if (!scope) return null;
    const db = await getUnsentDb();
    const [row] = await db.all<DraftRow>('SELECT * FROM drafts WHERE id = ? AND scope = ?', [id, scope]);
    if (!row) return null;
    const photos = await db.all<DraftPhotoRow>('SELECT * FROM draft_photos WHERE draft_id = ? ORDER BY rowid', [id]);
    const { locks } = await readDraftLocks(db, scope);
    return {
      ...viewOf(row, locks),
      body: parse(row.body),
      formRow: parse(row.form_row),
      photos: photos.map(photo => ({
        file: photo.missing === 1 ? '' : fileOfStored(photo.file),
        origin: photo.origin,
        clientPhotoId: photo.client_photo_id,
        role: photo.role,
        lineRef: photo.line_ref,
        missing: photo.missing === 1,
      })),
    };
  } catch (error) {
    logger.warn('A draft could not be read', loggableError(error));
    return null;
  }
}

/**
 * The lock of the signed-in person's draft `id` (spec step 15a): what its resend is doing, or null for a free draft or one that
 * is gone. When it cannot be read the answer is `unknown`: nothing is saved then (Design 13 point 5).
 */
export async function ownDraftLock(id: string): Promise<OwnDraftLock | null> {
  try {
    const scope = await getSessionCacheScope();
    if (!scope) return null;
    const db = await getUnsentDb();
    const [row] = await db.all<{ first_request_key: string }>('SELECT first_request_key FROM drafts WHERE id = ? AND scope = ?', [id, scope]);
    if (!row) return null;
    return (await readDraftLocks(db, scope)).locks.get(row.first_request_key) ?? null;
  } catch (error) {
    logger.warn('Whether a draft is being sent could not be read', loggableError(error));
    return { kind: 'unknown' };
  }
}

/** Notes that the person has opened the draft (the GRN tab's strip counts the ones not opened). Never throws. */
export async function markDraftOpened(id: string): Promise<void> {
  try {
    const scope = await getSessionCacheScope();
    if (!scope) return;
    const db = await getUnsentDb();
    const done = await db.run('UPDATE drafts SET opened = 1 WHERE id = ? AND scope = ? AND opened = 0', [id, scope]);
    if (done.changes > 0) await announceUnsentChange();
  } catch (error) {
    logger.warn('A draft could not be marked as opened', loggableError(error));
  }
}

/**
 * Deletes a draft's rows in the caller's transaction and gives back its photo files, to be removed once that transaction has
 * committed (a resend copies them first, A5). Only a draft of `scope`. With `event`, the activity entry is written in the same step.
 */
export async function removeDraftInTx(tx: UnsentDb, scope: string, id: string, event?: 'deleted' | 'cleared' | 'draftSent', number?: string | null): Promise<string[] | null> {
  const [row] = await tx.all<DraftRow>('SELECT * FROM drafts WHERE id = ? AND scope = ?', [id, scope]);
  if (!row) return null;
  const files = (await tx.all<{ file: string; missing: number }>('SELECT file, missing FROM draft_photos WHERE draft_id = ?', [id]))
    .filter(photo => photo.missing === 0)
    .map(photo => fileOfStored(photo.file));
  await tx.run('DELETE FROM draft_photos WHERE draft_id = ?', [id]);
  await tx.run('DELETE FROM drafts WHERE id = ?', [id]);
  if (event) {
    await addActivity(tx, {
      scope: row.scope,
      event,
      itemKind: row.kind,
      what: row.what,
      customer: row.customer,
      number: number ?? row.number,
      reason: event === 'cleared' ? 'CLEARED_AFTER_14_DAYS' : null,
      draftKey: row.first_request_key,
    });
  }
  return files;
}

/**
 * The person's own Delete of a draft (Design 2.4): the draft, its photos and files go; Activity shows "Deleted". A locked draft
 * (its resend on its way or held, spec step 15a) is never deleted: false, nothing changes.
 */
export async function deleteOwnDraft(id: string): Promise<boolean> {
  try {
    const scope = await getSessionCacheScope();
    if (!scope) return false;
    const db = await getUnsentDb();
    const removed = await db.transaction(async tx => {
      const [row] = await tx.all<{ first_request_key: string }>('SELECT first_request_key FROM drafts WHERE id = ? AND scope = ?', [id, scope]);
      if (!row || (await readDraftLocks(tx, scope)).locks.has(row.first_request_key)) return null;
      return removeDraftInTx(tx, scope, id, 'deleted');
    });
    if (removed === null) return false;
    for (const uri of removed) removePhotoFile(uri);
    await announceUnsentChange();
    return true;
  } catch (error) {
    logger.warn('A draft could not be deleted', loggableError(error));
    return false;
  }
}

/**
 * Removes the draft whose GRN the server has accepted (WH-693, spec step 15, Product's ruling 2): named by its first refused
 * request key (a queued resend, `p_replaces_request_key`) or by its id (a direct save, offline work off). Only a draft of `scope`.
 * With `number`, the "Draft sent" entry is written in the same step (the queued path writes its own when the item is sent).
 * Never throws: a draft that could not be removed stays until the person deletes it or its 14 days end.
 */
export async function removeAcceptedDraft(scope: string, match: { id: string } | { firstRequestKey: string }, number?: string | null): Promise<void> {
  try {
    const db = await getUnsentDb();
    const removed = await db.transaction(async tx => {
      const rows =
        'id' in match
          ? await tx.all<{ id: string }>('SELECT id FROM drafts WHERE scope = ? AND id = ?', [scope, match.id])
          : await tx.all<{ id: string }>('SELECT id FROM drafts WHERE scope = ? AND first_request_key = ?', [scope, match.firstRequestKey]);
      const files: string[] = [];
      for (const row of rows) {
        const gone = number === undefined ? await removeDraftInTx(tx, scope, row.id) : await removeDraftInTx(tx, scope, row.id, 'draftSent', number);
        if (gone !== null) files.push(...gone);
      }
      return { count: rows.length, files };
    });
    for (const uri of removed.files) removePhotoFile(uri);
    if (removed.count > 0) await announceUnsentChange();
  } catch (error) {
    logger.warn('An accepted draft could not be removed', loggableError(error));
  }
}

/**
 * Marks the sent item `itemId` sent (its `result` and `sent_day`) and, for a resent clash draft (`firstRequestKey`), removes that
 * draft in the same transaction (WH-693, spec step 15; Test's check of `11ded96d3`): an app killed in between, or a removal that
 * fails, never leaves the draft free while its GRN exists. Throws when the step fails; then nothing has changed. The draft's
 * photo files are removed once the step has committed.
 */
export async function markSentWithDraft(itemId: string, scope: string, sent: { result: string; sentDay: string }, firstRequestKey: string | null): Promise<void> {
  const db = await getUnsentDb();
  const files = await db.transaction(async tx => {
    await tx.run('UPDATE items SET state = ?, result = ?, sent_day = ?, last_error = NULL WHERE id = ?', ['sent', sent.result, sent.sentDay, itemId]);
    if (firstRequestKey === null) return [];
    const gone: string[] = [];
    for (const row of await tx.all<{ id: string }>('SELECT id FROM drafts WHERE scope = ? AND first_request_key = ?', [scope, firstRequestKey])) {
      gone.push(...((await removeDraftInTx(tx, scope, row.id)) ?? []));
    }
    return gone;
  });
  for (const uri of files) removePhotoFile(uri);
  await announceUnsentChange();
}

/**
 * Frees the signed-in person's drafts whose held resend a supervisor rejected (the lock kept with the draft, spec step 15a): read
 * only from a copy that is ready, so a lock is never dropped on what is not known. Never throws.
 */
async function forgetRejectedHeldLocks(): Promise<void> {
  try {
    const scope = await getSessionCacheScope();
    if (!scope || !heldCopyReady()) return;
    const rejected = new Set(heldCopyRows().filter(row => row.state === 'rejected').map(row => row.id));
    if (rejected.size === 0) return;
    const db = await getUnsentDb();
    const kept = await db.all<{ id: string; held_lock: string }>('SELECT id, held_lock FROM drafts WHERE scope = ? AND held_lock IS NOT NULL', [scope]);
    let freed = 0;
    for (const row of kept) {
      const lock = keptLockOf(row.held_lock);
      if (lock === null || !rejected.has(lock.heldId)) continue;
      const done = await db.run('UPDATE drafts SET held_lock = NULL WHERE id = ? AND scope = ? AND held_lock = ?', [row.id, scope, row.held_lock]);
      freed += done.changes;
    }
    if (freed > 0) await announceUnsentChange();
  } catch (error) {
    logger.warn('The locks of rejected resends could not be freed', loggableError(error));
  }
}

/**
 * Locks the signed-in person's free draft `id` before its GRN is saved directly (offline work off; Test's rework 3), in one step
 * with the check that it is free: an app killed, a form left or a removal failed after the server accepted it never leaves the
 * draft free to be saved a second time. Gives back null once locked, `noDraft` when the draft is gone (deleted or cleared while
 * its form was open: no lock is written, the save is a normal one), the lock that stops the save, or `unknown` when it could not
 * be checked or written: nothing is saved then.
 */
export async function lockDraftForDirectSave(id: string, save: { nonce: string; number: string }): Promise<OwnDraftLock | 'noDraft' | null> {
  try {
    const scope = await getSessionCacheScope();
    if (!scope) return 'noDraft';
    const facility = facilityOfScope(scope);
    const db = await getUnsentDb();
    const stop = await db.transaction(async tx => {
      const [row] = await tx.all<{ first_request_key: string }>('SELECT first_request_key FROM drafts WHERE id = ? AND scope = ?', [id, scope]);
      if (!row) return 'noDraft' as const;
      const lock = (await readDraftLocks(tx, scope)).locks.get(row.first_request_key);
      if (lock) return lock;
      const serverAt = facility === null ? null : await serverTimeOf(tx, facility);
      await tx.run('UPDATE drafts SET direct_lock = ? WHERE id = ? AND scope = ?', [directLockText({ ...save, serverAt, keys: [] }), id, scope]);
      return 'locked' as const;
    });
    if (stop === 'locked') {
      // The form that locked it settles it; the later check leaves it alone until `endDirectSave`.
      directSavesRunning.add(id);
      await announceUnsentChange();
      return null;
    }
    return stop;
  } catch (error) {
    logger.warn('A draft could not be locked before its save', loggableError(error));
    return { kind: 'unknown' };
  }
}

/**
 * Draft ids whose direct save a form of this run of the app is still running: their lock is that form's to settle, so
 * `settleDirectDraftLocks` leaves them alone (it might free a draft whose request the form is about to send again).
 */
const directSavesRunning = new Set<string>();
// Emptied when the session is torn down (sign-out, server switch): the forms that ran those saves are gone with it, so a
// lock they left is the later check's. Not on every change of session generation: a token refresh during a save must not
// free a draft whose form may still send its request again.
registerSessionScoped('clash-drafts-direct-saves', () => {
  directSavesRunning.clear();
});

/** The form's direct save of draft `id` has ended (answered, given up or failed): a lock it left is the later check's. */
export function endDirectSave(id: string): void {
  directSavesRunning.delete(id);
}

/**
 * Adds the request code `key`, about to be sent at `sentAt`, to the direct lock of the signed-in person's draft `id` (rework 4):
 * written before the request leaves, so an app killed or a form left with the answer lost can be settled later from the server.
 * Throws when it cannot be written, or the lock is gone: then the request is not sent.
 */
export async function noteDirectSaveKey(id: string, key: string, sentAt: number): Promise<void> {
  const scope = await getSessionCacheScope();
  if (!scope) throw new Error('No session for the draft lock');
  const db = await getUnsentDb();
  const written = await db.transaction(async tx => {
    const [row] = await tx.all<{ direct_lock: string | null }>('SELECT direct_lock FROM drafts WHERE id = ? AND scope = ?', [id, scope]);
    const lock = directLockOf(row?.direct_lock);
    const keys = lock?.keys ?? null;
    if (lock === null || keys === null) return false;
    if (keys.some(entry => entry.key === key)) return true;
    const next = directLockText({ ...lock, keys: [...keys, { key, sentAt }] });
    await tx.run('UPDATE drafts SET direct_lock = ? WHERE id = ? AND scope = ?', [next, id, scope]);
    return true;
  });
  if (!written) throw new Error('The draft lock is not there');
}

/** How long the server keeps a save's answer for `get_submission_result` (`save_grn`: 7 days), less a day for clock drift. */
const DIRECT_ANSWER_TRUSTED_MS = 6 * 24 * 60 * 60 * 1000;
/** A request younger than this may still be running on the server, so "not found" says nothing yet (as the start-up check). */
const DIRECT_ASK_AFTER_MS = LOST_ANSWER_MIN_WAIT_MS + 20_000;

type DirectOutcome = { kind: 'saved'; number: string | null } | { kind: 'notSaved' } | { kind: 'unknown' };

/** The GRN number in a stored `save_grn` success answer; undefined when the answer is not one. */
function savedNumberOf(response: unknown): string | null | undefined {
  if (!isFields(response) || response.success !== true || !isFields(response.data)) return undefined;
  return textOrNull(response.data.gr_no);
}

/**
 * What became of a direct save, asked of the server by each of its request codes (`get_submission_result`, one question each,
 * no retry). Saved: a code has a stored success answer (its GRN exists). Not saved: no code was sent, or every code was asked
 * and the server has none, each old enough to be finished and young enough that its answer would still be kept. Anything else,
 * an unreadable lock, a lock with no codes kept, or a question with no answer, is not known.
 */
async function directSaveOutcome(lock: DirectLock | null, now: number, serverNow: number | null): Promise<DirectOutcome> {
  const keys = lock?.keys ?? null;
  if (lock === null || keys === null) return { kind: 'unknown' };
  if (keys.length === 0) return { kind: 'notSaved' };
  let known = true;
  for (const entry of keys) {
    const answer = await askSubmission(entry.key);
    if (answer === undefined) {
      known = false;
      continue;
    }
    if (!answer.found) continue;
    const number = savedNumberOf(answer.response);
    if (number !== undefined) return { kind: 'saved', number };
    known = false;
  }
  if (!known) return { kind: 'unknown' };
  const inWindow = keys.every(entry => now - entry.sentAt >= DIRECT_ASK_AFTER_MS && now - entry.sentAt <= DIRECT_ANSWER_TRUSTED_MS);
  const serverInWindow = lock.serverAt === null || serverNow === null || serverNow - lock.serverAt <= DIRECT_ANSWER_TRUSTED_MS;
  return inWindow && serverInWindow ? { kind: 'notSaved' } : { kind: 'unknown' };
}

/**
 * Settles the signed-in person's drafts left locked by a direct save whose form never got the answer (offline work off; the app
 * killed, the form left, a lost answer, a failure; Test's rework 4). Asks the server, never sends anything: saved, the draft goes
 * with its lock and a "Draft sent" entry in one step; known not saved, it is free again; not known, it stays locked. A save still
 * running in this run of the app is its form's. Never throws.
 */
export async function settleDirectDraftLocks(): Promise<void> {
  try {
    const scope = await getSessionCacheScope();
    if (!scope) return;
    const facility = facilityOfScope(scope);
    const db = await getUnsentDb();
    const rows = await db.all<{ id: string; direct_lock: string }>('SELECT id, direct_lock FROM drafts WHERE scope = ? AND direct_lock IS NOT NULL', [scope]);
    if (rows.length === 0) return;
    const serverNow = facility === null ? null : await serverTimeOf(db, facility);
    let freed = 0;
    for (const row of rows) {
      if (directSavesRunning.has(row.id)) continue;
      const outcome = await directSaveOutcome(directLockOf(row.direct_lock), Date.now(), serverNow);
      if (outcome.kind === 'saved') await removeAcceptedDraft(scope, { id: row.id }, outcome.number);
      else if (outcome.kind === 'notSaved') {
        // Only the lock that was asked about: one written since by another save is that save's.
        const done = await db.run('UPDATE drafts SET direct_lock = NULL WHERE id = ? AND scope = ? AND direct_lock = ?', [row.id, scope, row.direct_lock]);
        freed += done.changes;
      }
    }
    if (freed > 0) await announceUnsentChange();
  } catch (error) {
    logger.warn('The locks of direct saves could not be settled', loggableError(error));
  }
}

/**
 * Frees the signed-in person's draft `id` after its direct save was refused (nothing saved). Never throws: a lock that could not
 * be freed keeps the draft locked, never a second GRN.
 */
export async function freeDirectDraftLock(id: string): Promise<void> {
  try {
    const scope = await getSessionCacheScope();
    if (!scope) return;
    const db = await getUnsentDb();
    const done = await db.run('UPDATE drafts SET direct_lock = NULL WHERE id = ? AND scope = ? AND direct_lock IS NOT NULL', [id, scope]);
    if (done.changes > 0) await announceUnsentChange();
  } catch (error) {
    logger.warn('A draft could not be freed after its refused save', loggableError(error));
  }
}

/**
 * A GRN opened from the signed-in person's draft `id` was saved directly and the server accepted it as `number` (offline work
 * off, WH-693 Product's ruling 2): the draft goes, with its "Draft sent" entry. Never throws.
 */
export async function removeOwnAcceptedDraft(id: string, number: string | null): Promise<void> {
  try {
    const scope = await getSessionCacheScope();
    if (scope) await removeAcceptedDraft(scope, { id }, number);
  } catch (error) {
    logger.warn('An accepted draft could not be removed', loggableError(error));
  }
}

/**
 * Deletes every draft of `scope` (one person in one facility), its photo rows and files, and that scope's sync activity, in one
 * step (Delete my account: the dialog promises it). `scope` is read before the account is deleted; without one nothing is
 * deleted, so no other person's or facility's work is touched. Never throws.
 */
export async function deleteOwnDraftsAndActivity(scope: string | null): Promise<void> {
  if (!scope) return;
  try {
    const db = await getUnsentDb();
    const files = await db.transaction(async tx => {
      const gone: string[] = [];
      for (const row of await tx.all<{ id: string }>('SELECT id FROM drafts WHERE scope = ?', [scope])) {
        gone.push(...((await removeDraftInTx(tx, scope, row.id)) ?? []));
      }
      await deleteActivityInTx(tx, scope);
      return gone;
    });
    for (const uri of files) removePhotoFile(uri);
    await announceUnsentChange();
  } catch (error) {
    logger.warn('The drafts and activity could not be deleted', loggableError(error));
  }
}

/**
 * Keeps the facility's server time from the latest sync (`as_of`) for the signed-in person's facility. Never throws.
 */
export async function noteSyncServerTime(asOf: unknown): Promise<void> {
  const at = serverMs(asOf);
  if (at === null) return;
  try {
    const scope = await getSessionCacheScope();
    const facility = scope === null ? null : facilityOfScope(scope);
    if (facility === null) return;
    const db = await getUnsentDb();
    await noteServerTime(db, facility, at);
  } catch (error) {
    logger.warn('The server time could not be kept', loggableError(error));
  }
}

/**
 * Clears every draft, of anyone on this phone, whose 14 days are over by its facility's server time as last seen (spec step 17,
 * Product Q8); a facility whose server time is not known yet clears nothing. Each gets a "Cleared" entry for its person. Never
 * throws; gives back how many went.
 */
export async function clearExpiredDrafts(): Promise<number> {
  try {
    const db = await getUnsentDb();
    const files: string[] = [];
    let cleared = 0;
    await db.transaction(async tx => {
      for (const { facility, at } of await allServerTimes(tx)) {
        const due = await tx.all<{ id: string; scope: string }>('SELECT id, scope FROM drafts WHERE facility = ? AND first_refused_at + ? <= ?', [facility, DRAFT_KEEP_MS, at]);
        for (const draft of due) {
          const gone = await removeDraftInTx(tx, draft.scope, draft.id, 'cleared');
          if (gone === null) continue;
          files.push(...gone);
          cleared += 1;
        }
      }
    });
    for (const uri of files) removePhotoFile(uri);
    if (cleared > 0) await announceUnsentChange();
    return cleared;
  } catch (error) {
    logger.warn('The drafts could not be cleared', loggableError(error));
    return 0;
  }
}

/**
 * Removes the signed-in person's drafts whose resend was held and then accepted by a supervisor (spec step 15a): the GRN exists,
 * so the draft goes. Read from the phone copy's held items as last synced. Never throws.
 */
export async function removeDraftsAcceptedOnHold(): Promise<void> {
  try {
    const scope = await getSessionCacheScope();
    if (!scope) return;
    const db = await getUnsentDb();
    const { accepted } = await readDraftLocks(db, scope);
    for (const firstRequestKey of accepted) await removeAcceptedDraft(scope, { firstRequestKey });
  } catch (error) {
    logger.warn('The drafts of accepted GRNs could not be removed', loggableError(error));
  }
}

/** The "Accepted" entries of the signed-in person's held items a supervisor accepted (Design 10.5). Never throws. */
async function noteAcceptedHeld(): Promise<void> {
  try {
    const scope = await getSessionCacheScope();
    if (scope) await recordAcceptedHeld(scope, heldCopyRows());
  } catch (error) {
    logger.warn('The accepted entries could not be kept', loggableError(error));
  }
}

/**
 * The housekeeping of the drafts and the activity (WH-693, build plan "14 days"): keeps the latest sync's server time, removes
 * the drafts whose held resend was accepted, frees those whose held resend was rejected, writes an "Accepted" entry per accepted held item, then clears the drafts past their 14 days and the activity entries past their
 * 240. At app start, at the end of each sync run, when the copy's held items are read again, and when Sync activity opens
 * (A4). Never throws.
 */
export async function keepDraftsInTime(): Promise<void> {
  await noteSyncServerTime(getSyncSnapshot().asOf);
  await removeDraftsAcceptedOnHold();
  await forgetRejectedHeldLocks();
  // Before the 14 days are counted: a draft whose GRN was saved goes as "Draft sent", not "Cleared".
  await settleDirectDraftLocks();
  await noteAcceptedHeld();
  await clearExpiredDrafts();
  await pruneActivity();
}
