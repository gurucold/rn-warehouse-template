/**
 * The queue of unsent work (WH-301, product/tech/app-offline-unsent-work.md sections 2 and 3): save an item, merge a change
 * into one that has not been tried, delete, list. Own items only, except `otherPeople`, which counts the others' for the
 * strip and never lists them. Sending is `sendEngine.ts`.
 */
import * as Crypto from 'expo-crypto';
import { businessDate } from '@/features/phone-copy/pgCompat';
import { getSessionCacheScope } from '@/utils/cacheManager';
import { holdingOn } from '@/features/holding/handOver';
import { getUnsentDb, type UnsentDb } from './unsentDb';
import { allItems, announceUnsentChange, deleteItems, giveBackForm, insertItems, itemById, itemsOfScope, photosOf, removePhotoFile, replaceItemWithPhotos, UNSENT_STATES, type ItemRow, type ItemState } from './unsentRows';
import { currentPersonName } from './unsentRole';
import type { EditFormState } from './keptForm';
import { photosRemovedBy } from './photosWhat';
import { fileOfStored } from './storedPath';
import { DEPENDS_ON_REFUSED, sendNow } from './sendEngine';
import { persistWorkClock, workNow } from './workClock';

export interface TargetRef {
  grnId?: string;
  lotIds?: string[];
  number?: string;
  /**
   * A photos item that is a Save of its own, with no edit it belongs to (WH-719): it is sent after an edit of the GRN saved before
   * it and before one saved after it, and a refusal of either does not touch it.
   */
  photosOnly?: true;
}

export interface EnqueueInput {
  kind: string;
  body: unknown;
  dependsOn?: string;
  targetRef?: TargetRef;
  what: string;
  customer?: string;
  photos?: { file: string; role: string; lineRef?: string }[];
}

export interface EnqueueOptions {
  /** The item's id, for a caller whose form must wait for it before it is stored (`openSaveWait`, WH-714). */
  id?: string;
  /** False: the caller asks the engine to send (`sendNow`), once everything of its save is stored. */
  send?: boolean;
}

/** The client ids of the lines an edit adds, as the edit's kind reads them from its body: a photo of such a line names that id. */
export type AddedLinesOf = (row: ItemRow) => readonly string[];

export interface UnsentRowView {
  id: string;
  kind: string;
  state: ItemState;
  what: string;
  customer: string | null;
  recordedAt: number;
  /** "Not sent yet", "Held" (refused, with what depends on it) or "Sent today" (Design 4.2, 4.6). */
  section: 'unsent' | 'held' | 'sent';
  tag: 'refused' | null;
  /** The id the server gave the item when it holds it (WH-304), and whether a hand-over attempt has failed (Design 7.11). */
  heldId: string | null;
  handoverFailed: boolean;
  /** The item this one waits for or follows, if any. */
  dependsOn: string | null;
  /** Why a held item was not sent: the server's reason, or `dependsOnRefused` for what follows a refused item. */
  reason: string | null;
  /** The number the server gave, once sent. */
  result: unknown;
  /** The number of the record the item is about (a GRN's number, for its photos), as an identifier. */
  targetNumber: string | null;
  /** The record the item is about, when it already exists on the server (a tap opens it). */
  target: { grnId?: string };
  /** Which kind of document a photos item is for (its body's `doc`), or null for any other item. */
  photoDoc: 'grn' | null;
  /** How many photos a photos item takes off its GRN (WH-781); 0 for any other item. */
  photosRemoved: number;
}

function photoDocOf(kind: string): UnsentRowView['photoDoc'] {
  return kind === 'photos' ? 'grn' : null;
}

async function ownScope(): Promise<string> {
  const scope = await getSessionCacheScope();
  if (!scope) throw new Error('No session: nothing can be saved');
  return scope;
}

/**
 * Saves an item for the signed-in person: the item, its photo rows and its photo files in one step. Its request ID is made
 * here once and never again. Throws without a session, and when the file cannot be written (nothing is kept then).
 */
export async function enqueue(input: EnqueueInput, options: EnqueueOptions = {}): Promise<{ id: string; requestKey: string }> {
  const scope = await ownScope();
  const db = await getUnsentDb();
  const id = options.id ?? Crypto.randomUUID();
  const requestKey = `warehouse-${input.kind}-${Crypto.randomUUID()}`;
  const item = {
    id,
    scope,
    recorderName: currentPersonName(),
    kind: input.kind,
    requestKey,
    body: input.body,
    dependsOn: input.dependsOn,
    targetRef: input.targetRef,
    what: input.what,
    customer: input.customer,
    recordedAt: Date.now(),
    recordedTick: workNow(),
    photos: (input.photos ?? []).map(photo => ({ ...photo, clientPhotoId: Crypto.randomUUID() })),
  };
  await insertItems(db, [item]);
  // The clock is written with every save: a kill right after must not lose the time before it.
  await persistWorkClock(db).catch(() => undefined);
  // Sent at once while reachable (contract section 4); a pass that finds nothing to do ends at once.
  if (options.send !== false) void sendNow('saved');
  return { id, requestKey };
}

/**
 * An input of `enqueueAll`: a later input names an earlier one by its position (`dependsOn: 0`), as no id exists yet, and an item
 * that is stored already by its id.
 */
export type EnqueueAllInput = Omit<EnqueueInput, 'dependsOn'> & { dependsOn?: number | string };

/**
 * Saves a record and the items that follow it (its photos) in one step, in input order, and removes the person's unfinished
 * form of `form.kind` in the same step, taking over its photo files (WH-161). `form.state` is the form itself when it is not the
 * unfinished one (WH-717): it is kept with the record, and the unfinished form stays. A failure writes nothing and leaves the form.
 */
export async function enqueueAll(
  inputs: readonly EnqueueAllInput[],
  form?: { kind: 'grn'; state?: unknown },
  /** More work in the same transaction, with the person's scope (WH-693: the clash draft a resend comes from goes with it). */
  alsoInTx?: (tx: UnsentDb, scope: string) => Promise<void>,
  options: Pick<EnqueueOptions, 'send'> = {}
): Promise<{ id: string; requestKey: string }[]> {
  const scope = await ownScope();
  const db = await getUnsentDb();
  const made = inputs.map(input => ({ id: Crypto.randomUUID(), requestKey: `warehouse-${input.kind}-${Crypto.randomUUID()}` }));
  const recordedAt = Date.now();
  const recordedTick = workNow();
  await insertItems(
    db,
    inputs.map((input, index) => {
      const earlier = typeof input.dependsOn === 'number' ? made[input.dependsOn] : undefined;
      if (typeof input.dependsOn === 'number' && (!earlier || input.dependsOn >= index)) throw new Error('An item can only wait for one before it');
      return {
        id: made[index]?.id ?? '',
        scope,
        recorderName: currentPersonName(),
        kind: input.kind,
        requestKey: made[index]?.requestKey ?? '',
        body: input.body,
        dependsOn: typeof input.dependsOn === 'string' ? input.dependsOn : earlier?.id,
        targetRef: input.targetRef,
        what: input.what,
        customer: input.customer,
        recordedAt,
        recordedTick,
        photos: (input.photos ?? []).map(photo => ({ ...photo, clientPhotoId: Crypto.randomUUID() })),
      };
    }),
    form ? { scope, ...form } : undefined,
    alsoInTx ? tx => alsoInTx(tx, scope) : undefined
  );
  await persistWorkClock(db).catch(() => undefined);
  if (options.send !== false) void sendNow('saved');
  return made;
}

/**
 * Takes a saved record and its photos item back out and gives the person's unfinished form back, photo files included
 * (WH-161: a refusal during the Save wait is told on the form). One step; a failure throws and changes nothing.
 */
export async function returnToForm(itemId: string): Promise<void> {
  await giveBackForm(await getUnsentDb(), await ownScope(), itemId);
}

/**
 * Changes the body of an item that has not been tried yet. False once it has been (`attempts > 0`): its request is frozen
 * and the change becomes a new item that depends on it (the caller's). `what` is the row's new title, when the change makes
 * the old one wrong (WH-302); without it the title stays. `alsoInTx` is more work in the same transaction, only when it is changed.
 */
export async function mergeInto(id: string, patch: (body: unknown) => unknown, what?: string, alsoInTx?: (tx: UnsentDb, scope: string) => Promise<void>): Promise<boolean> {
  const scope = await ownScope();
  const db = await getUnsentDb();
  let merged = false;
  await db.transaction(async tx => {
    const [row] = await tx.all<ItemRow>('SELECT * FROM items WHERE id = ? AND scope = ?', [id, scope]);
    if (!row || row.attempts > 0 || row.state !== 'saved') return;
    const next = patch(JSON.parse(row.body) as unknown);
    const done =
      what === undefined
        ? await tx.run('UPDATE items SET body = ? WHERE id = ? AND attempts = 0 AND state = ?', [JSON.stringify(next), id, 'saved'])
        : await tx.run('UPDATE items SET body = ?, what = ? WHERE id = ? AND attempts = 0 AND state = ?', [JSON.stringify(next), what, id, 'saved']);
    merged = done.changes > 0;
    if (merged) await alsoInTx?.(tx, scope);
  });
  if (merged) await announceUnsentChange();
  return merged;
}

/**
 * Puts a refused item back to a waiting one (WH-302 PQ7): the body and title it had before the newer save was merged in,
 * not tried, no error, with a new request ID, and the items that went with it (refused only because it was) waiting again. One transaction.
 * False when the item is not a refused one of this person. `photoItems` (WH-714) names the photo items that belong to it: any
 * other that waits for it came with the newer save and goes with its files in the same step.
 */
export async function reviveItem(id: string, body: unknown, what: string, photoItems?: readonly string[]): Promise<boolean> {
  const scope = await ownScope();
  const db = await getUnsentDb();
  let revived = false;
  const files: string[] = [];
  await db.transaction(async tx => {
    const [row] = await tx.all<ItemRow>('SELECT * FROM items WHERE id = ? AND scope = ?', [id, scope]);
    if (row?.state !== 'refused') return;
    const newer = photoItems ? (await tx.all<{ id: string }>("SELECT id FROM items WHERE scope = ? AND depends_on = ? AND kind = 'photos'", [scope, id])).filter(photos => !photoItems.includes(photos.id)) : [];
    for (const photos of newer) {
      files.push(...(await tx.all<{ file: string }>('SELECT file FROM item_photos WHERE item_id = ?', [photos.id])).map(photo => fileOfStored(photo.file)));
      await tx.run('DELETE FROM item_photos WHERE item_id = ?', [photos.id]);
      await tx.run('DELETE FROM items WHERE id = ?', [photos.id]);
    }
    // A new request ID, made as a new item's is: the refused send may have left an answer under the old one, and the
    // earlier change never reached the server (a merge only happens at attempts 0). Dependants follow by `depends_on` (the id).
    const requestKey = `warehouse-${row.kind}-${Crypto.randomUUID()}`;
    await tx.run(
      'UPDATE items SET body = ?, what = ?, request_key = ?, state = ?, attempts = 0, first_sent_at = NULL, last_sent_at = NULL, last_error = NULL, result = NULL WHERE id = ?',
      [JSON.stringify(body), what, requestKey, 'saved', id]
    );
    await wakeFollowers(tx, scope, id);
    revived = true;
  });
  for (const uri of files) removePhotoFile(uri);
  if (revived) await announceUnsentChange();
  return revived;
}

/** The items that waited for `id` and were refused only for that wait again, to any depth, as the engine marked them. */
async function wakeFollowers(tx: UnsentDb, scope: string, id: string): Promise<void> {
  let next = [id];
  while (next.length > 0) {
    const found: string[] = [];
    for (const parent of next) {
      const rows = await tx.all<{ id: string }>('SELECT id FROM items WHERE scope = ? AND depends_on = ? AND state = ? AND last_error = ?', [scope, parent, 'refused', DEPENDS_ON_REFUSED]);
      for (const dependant of rows) {
        await tx.run('UPDATE items SET state = ?, last_error = NULL WHERE id = ?', ['saved', dependant.id]);
        found.push(dependant.id);
      }
    }
    next = found;
  }
}

/**
 * Takes out an edit that has nothing left to send and leaves what waits for it (WH-719). Its photos are photos saved on their own
 * from now on, which fall with an earlier edit only when they are of a line that one adds; those of a line it adds itself go with
 * the line. Anything else waits for what the edit itself waited for. Only while the edit is as `row` was read; false, with nothing
 * done, when it is not (its sending has begun, another change was joined to it, it is gone or the server holds it).
 */
export async function takeOutEdit(row: ItemRow, linesOf: AddedLinesOf): Promise<boolean> {
  const db = await getUnsentDb();
  let files: string[] | null = null;
  await db.transaction(async tx => {
    files = await takeOutEditIn(tx, row, linesOf);
  });
  if (files === null) return false;
  removePhotoFiles(files);
  await announceUnsentChange();
  return true;
}

/** `takeOutEdit` as a step of the caller's transaction: the files to remove once that is written, or null when nothing was done. */
export async function takeOutEditIn(tx: UnsentDb, row: ItemRow, linesOf: AddedLinesOf): Promise<string[] | null> {
  const gone = await tx.run('DELETE FROM items WHERE id = ? AND scope = ? AND state = ? AND attempts = ? AND body = ? AND held_id IS NULL', [row.id, row.scope, row.state, row.attempts, row.body]);
  if (gone.changes === 0) return null;
  await wakeFollowers(tx, row.scope, row.id);
  const files = await dropLinePhotosIn(tx, row.scope, row.id, linesOf(row));
  const photos = await tx.all<{ id: string; target_ref: string | null }>("SELECT id, target_ref FROM items WHERE scope = ? AND depends_on = ? AND kind = 'photos'", [row.scope, row.id]);
  for (const item of photos) {
    const target: TargetRef = { ...(JSON.parse(item.target_ref ?? '{}') as TargetRef), photosOnly: true };
    const lines = (await tx.all<{ line_ref: string | null }>('SELECT line_ref FROM item_photos WHERE item_id = ?', [item.id])).map(photo => photo.line_ref);
    await tx.run('UPDATE items SET target_ref = ?, depends_on = ? WHERE id = ?', [JSON.stringify(target), await adderOf(tx, row.depends_on, lines, linesOf), item.id]);
  }
  await tx.run('UPDATE items SET depends_on = ? WHERE scope = ? AND depends_on = ?', [row.depends_on, row.scope, row.id]);
  return files;
}

/** The nearest of `id` and the items it waits for that adds one of these lines, or null. */
async function adderOf(tx: UnsentDb, id: string | null, lines: readonly (string | null)[], linesOf: AddedLinesOf): Promise<string | null> {
  const seen = new Set<string>();
  for (let at = id; at !== null && !seen.has(at); ) {
    seen.add(at);
    const [item] = await tx.all<ItemRow>('SELECT * FROM items WHERE id = ?', [at]);
    if (!item) return null;
    if (linesOf(item).some(line => lines.includes(line))) return at;
    at = item.depends_on;
  }
  return null;
}

/**
 * Takes the photos of lines an edit does not add any more out of the photos items that wait for it, and an item that is left with
 * nothing to do (WH-719): such a line never gets an id from the server, which then refuses every photo of the item. Gives the files
 * to remove once the transaction is written.
 */
export async function dropLinePhotosIn(tx: UnsentDb, scope: string, editId: string, lines: readonly string[]): Promise<string[]> {
  const files: string[] = [];
  if (lines.length === 0) return files;
  const items = await tx.all<{ id: string; body: string }>("SELECT id, body FROM items WHERE scope = ? AND depends_on = ? AND kind = 'photos'", [scope, editId]);
  for (const item of items) {
    const photos = await tx.all<{ file: string; client_photo_id: string; line_ref: string | null }>('SELECT file, client_photo_id, line_ref FROM item_photos WHERE item_id = ?', [item.id]);
    const gone = photos.filter(photo => photo.line_ref !== null && lines.includes(photo.line_ref));
    for (const photo of gone) {
      await tx.run('DELETE FROM item_photos WHERE item_id = ? AND client_photo_id = ?', [item.id, photo.client_photo_id]);
      files.push(fileOfStored(photo.file));
    }
    const { remove } = JSON.parse(item.body) as { remove?: unknown[] };
    if (gone.length > 0 && gone.length === photos.length && !remove?.length) await tx.run('DELETE FROM items WHERE id = ?', [item.id]);
  }
  return files;
}

/** Writes a waiting edit anew and takes the photos of `lines` out with it, in one step. Nothing is done when it is not as `row` was read. */
export async function rewriteEdit(row: ItemRow, body: unknown, lines: readonly string[]): Promise<void> {
  const db = await getUnsentDb();
  let files: string[] | null = null;
  await db.transaction(async tx => {
    const done = await tx.run('UPDATE items SET body = ? WHERE id = ? AND body = ?', [JSON.stringify(body), row.id, row.body]);
    if (done.changes > 0) files = await dropLinePhotosIn(tx, row.scope, row.id, lines);
  });
  if (files === null) return;
  removePhotoFiles(files);
  await announceUnsentChange();
}

/** Removes photo files whose rows are gone. */
export function removePhotoFiles(files: readonly string[]): void {
  for (const uri of files) removePhotoFile(uri);
}

function targetNumberOf(raw: string | null): string | null {
  if (raw === null) return null;
  const { number } = JSON.parse(raw) as TargetRef;
  return typeof number === 'string' ? number : null;
}

function targetOf(raw: string | null): UnsentRowView['target'] {
  if (raw === null) return {};
  const { grnId } = JSON.parse(raw) as TargetRef;
  return grnId === undefined ? {} : { grnId };
}

/**
 * Replaces a waiting item's body and photos in place, keeping its id and request key (WH-161 §8).
 * Returns false once the item is sending or has been attempted.
 */
export async function replaceItem(
  id: string,
  next: {
    body: unknown;
    targetRef?: TargetRef;
    what: string;
    customer?: string;
    photos: { file: string; role: string; lineRef?: string }[];
    photoDoc: 'grn';
    photoWhat: string;
    formGrnId?: string;
    formState: EditFormState;
  }
): Promise<boolean> {
  const scope = await ownScope();
  const db = await getUnsentDb();
  const ok = await replaceItemWithPhotos(db, scope, id, {
    body: next.body,
    targetRef: next.targetRef,
    what: next.what,
    customer: next.customer,
    photos: next.photos.map(photo => ({ ...photo, clientPhotoId: Crypto.randomUUID() })),
    photoDoc: next.photoDoc,
    photoWhat: next.photoWhat,
    newPhotosItemId: Crypto.randomUUID(),
    newPhotosRequestKey: Crypto.randomUUID(),
    formGrnId: next.formGrnId,
    formState: next.formState,
  });
  if (ok) void sendNow('saved');
  return ok;
}

/** Deletes one of the signed-in person's items, the items that wait for it and their photo files. */
export async function deleteItem(id: string): Promise<void> {
  await deleteItems(await ownScope(), [id]);
}

/**
 * Deletes an item for an undo (WH-387): only while it is still `saved` with no attempt, decided in the same transaction as the
 * delete. False when it was not deleted (sending has begun, or it is gone); the undo is then a new change.
 */
export async function deleteUntriedItem(id: string): Promise<boolean> {
  return deleteItems(await ownScope(), [id], true);
}

/**
 * The section of a row (Design 4.2, 4.6, 7.9). Sent rows are "Sent today"; a row the server holds is "Held"; a refused row is
 * "Held" too, except while its hand-over is still to come and the holding list is on (Product PQ1: it is "Not sent yet", counted,
 * until the server holds it).
 */
function sectionOf(row: ItemRow, handingOver: boolean): UnsentRowView['section'] {
  if (row.state === 'sent') return 'sent';
  if (row.state === 'held') return 'held';
  if (row.state === 'refused') return handingOver && (row.held_id ?? null) === null ? 'unsent' : 'held';
  return 'unsent';
}

/** The signed-in person's items, oldest first. Another person's are never listed. */
export async function listItems(): Promise<UnsentRowView[]> {
  const scope = await getSessionCacheScope();
  if (!scope) return [];
  const today = businessDate(Date.now());
  const handingOver = holdingOn();
  return (await itemsOfScope(scope))
    .filter(row => row.state !== 'sent' || row.sent_day === today)
    .map(row => ({
      id: row.id,
      kind: row.kind,
      state: row.state,
      what: row.what,
      customer: row.customer,
      recordedAt: row.recorded_at,
      section: sectionOf(row, handingOver),
      dependsOn: row.depends_on,
      reason: row.last_error,
      tag: row.state === 'refused' || row.state === 'held' ? ('refused' as const) : null,
      heldId: row.held_id ?? null,
      handoverFailed: row.handover_failed === 1,
      result: row.result === null ? null : (JSON.parse(row.result) as unknown),
      targetNumber: targetNumberOf(row.target_ref),
      target: targetOf(row.target_ref),
      photoDoc: photoDocOf(row.kind),
      photosRemoved: row.kind === 'photos' ? photosRemovedBy(row.body) : 0,
    }));
}

/** Other people's unsent items on this phone for this facility: their name and how many, nothing more (spec step 27). */
export async function otherPeople(): Promise<{ name: string; count: number }[]> {
  return (await otherPeopleBySubject()).map(({ name, count }) => ({ name, count }));
}

/** The same people with the subject each is kept under, for an administrator's "Move to the holding list" (WH-304). */
export async function otherPeopleBySubject(): Promise<{ subject: string; name: string; count: number }[]> {
  const scope = await getSessionCacheScope();
  if (!scope) return [];
  const [origin, instance, subject] = JSON.parse(scope) as [string, string, string];
  const people = new Map<string, { subject: string; name: string; count: number }>();
  for (const row of await allItems()) {
    if (!UNSENT_STATES.includes(row.state)) continue;
    const [rowOrigin, rowInstance, rowSubject] = JSON.parse(row.scope) as [string, string, string];
    if (rowOrigin !== origin || rowInstance !== instance || rowSubject === subject) continue;
    const person = people.get(rowSubject) ?? { subject: rowSubject, name: row.recorder_name, count: 0 };
    person.count += 1;
    people.set(rowSubject, person);
  }
  return [...people.values()];
}

/** The photo rows of an item (the screen's "photo missing" line and the photos kind read them). */
export const photosOfItem = photosOf;
export { itemById };
