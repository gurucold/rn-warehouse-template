/**
 * Rows of the unsent-work file and the writes on them (WH-301, contract sections 1 and 3). The queue, the send engine and the
 * store all go through here; nothing else writes `items` or `item_photos`. Every write announces itself (`onUnsentChange`) so
 * the store reloads its snapshot.
 */
import { File } from 'expo-file-system';
import { createLogger, loggableError } from '@/utils/logger';
import { editedFormRow, type EditFormState } from './keptForm';
import { fileOfStored, formFiles, formTextFromStored, formTextToStored, ownFilesInText, toStored, toStoredOrNull } from './storedPath';
import { draftPhotoDirectory, getUnsentDb, unsentPhotoDirectory, type SqlValue, type UnsentDb } from './unsentDb';

/** A photo row as read: its `file` is the full current address, whatever way it was stored (see storedPath.ts). */
const readPhoto = <T extends { file: string }>(row: T): T => ({ ...row, file: fileOfStored(row.file) });

const logger = createLogger('[unsent]');

export type ItemState = 'saved' | 'sending' | 'sent' | 'refused' | 'waiting' | 'held';

/**
 * The states of an item that is still unsent: the bar, the 2-hour clock and the account refusals count them. A refused item
 * and the items that depend on it still count until the server holds them (Product's sharpened ruling, 2026-11-26); `held`
 * (WH-304: the server holds the item) is left out, and with it the bar, the clock and the account refusals.
 */
export const UNSENT_STATES: readonly ItemState[] = ['saved', 'sending', 'refused'];

export interface ItemRow {
  id: string;
  seq: number;
  scope: string;
  recorder_name: string;
  kind: string;
  request_key: string;
  body: string;
  depends_on: string | null;
  target_ref: string | null;
  what: string;
  customer: string | null;
  state: ItemState;
  attempts: number;
  first_sent_at: number | null;
  last_sent_at: number | null;
  last_error: string | null;
  recorded_at: number;
  recorded_tick: number;
  result: string | null;
  sent_day: string | null;
  /** The unfinished form a saved new record came from (WH-161), as JSON; phone only, never sent. */
  form_row?: string | null;
  /** The id the server gave the item when it holds it (WH-304); null until then. A `refused` photos row may have one while its files go up. */
  held_id?: string | null;
  /** 1 once a hand-over attempt did not end held (WH-304, Design 7.11); the row then reads "Not passed on". */
  handover_failed?: number;
}

export interface PhotoRow {
  item_id: string;
  file: string;
  client_photo_id: string;
  role: string;
  line_ref: string | null;
  done: number;
  missing: number;
  /** 1 once the server was told this missing photo is missing (WH-385: the report, or `mark_held_photo_missing` of a held item). */
  report_queued?: number;
}

export interface NewItem {
  id: string;
  scope: string;
  recorderName: string;
  kind: string;
  requestKey: string;
  body: unknown;
  dependsOn?: string | undefined;
  targetRef?: unknown;
  what: string;
  customer?: string | undefined;
  recordedAt: number;
  recordedTick: number;
  photos: { file: string; clientPhotoId: string; role: string; lineRef?: string | undefined }[];
}

/** A listener list kept in a closure. */
function createEmitter() {
  const listeners = new Set<() => void | Promise<void>>();
  return {
    subscribe: (listener: () => void | Promise<void>): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit: async (): Promise<void> => {
      for (const listener of [...listeners]) {
        try {
          await listener();
        } catch (error) {
          logger.warn('A listener of the unsent store failed', loggableError(error));
        }
      }
    },
  };
}
const changes = createEmitter();

/** Told after every write on the file; a write returns once its listeners have (the snapshot is then current). */
export const onUnsentChange = changes.subscribe;
export const announceUnsentChange = changes.emit;

const SEQ_KEY = 'seq_counter';

/** Moves files back after a failed step; a file that cannot be moved back is logged, never thrown. */
async function moveBack(moved: readonly { from: string; to: string }[]): Promise<void> {
  for (const entry of moved) {
    try {
      await new File(entry.to).move(new File(entry.from));
    } catch {
      logger.warn('A photo file could not be put back after a failed save');
    }
  }
}

/**
 * Saves items, their photo rows and photo files as one step (WH-161). A file is moved into the folder before the commit and moved
 * back when anything fails, so a failed save leaves no row and no moved file. `form` names the unfinished form the items came
 * from: its row is removed in the same step and kept as JSON on the first item (`form_row`, phone only), so `returnToForm` can
 * give it back; the form's own photo files that were not taken over are removed after the commit. A form that is never kept as the
 * unfinished one comes with its `state` (WH-717): that is kept on the item, and the unfinished form, another GRN, stays as it is.
 * A failure writes nothing, leaves the form row and puts every moved file back.
 */
export async function insertItems(
  db: UnsentDb,
  items: readonly NewItem[],
  form?: { scope: string; kind: string; state?: unknown },
  /** More work in the same transaction (WH-693: the clash draft a resend comes from goes with the save). */
  alsoInTx?: (tx: UnsentDb) => Promise<void>
): Promise<void> {
  const moved: { from: string; to: string }[] = [];
  const rowsOf = new Map<string, { uri: string; clientPhotoId: string; role: string; lineRef?: string | undefined }[]>();
  let leftovers: string[] = [];
  try {
    if (items.some(item => item.photos.length > 0)) unsentPhotoDirectory().create({ intermediates: true, idempotent: true });
    for (const item of items) {
      const photoRows: { uri: string; clientPhotoId: string; role: string; lineRef?: string | undefined }[] = [];
      for (const photo of item.photos) {
        const source = new File(photo.file);
        if (!source.exists) throw new Error('A photo file is not on the phone any more');
        const name = photo.file.slice(photo.file.lastIndexOf('/') + 1);
        const target = new File(unsentPhotoDirectory(), `${photo.clientPhotoId}-${name}`);
        await source.move(target);
        moved.push({ from: photo.file, to: target.uri });
        photoRows.push({ ...photo, uri: target.uri });
      }
      rowsOf.set(item.id, photoRows);
    }
    await db.transaction(async tx => {
      const [counter] = await tx.all<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SEQ_KEY]);
      const [highest] = await tx.all<{ top: number | null }>('SELECT max(seq) AS top FROM items');
      let seq = Math.max(Number(counter?.value ?? 0), highest?.top ?? 0);
      for (const item of items) {
        seq += 1;
        await tx.run(
          `INSERT INTO items (id, seq, scope, recorder_name, kind, request_key, body, depends_on, target_ref, what, customer,
             state, attempts, recorded_at, recorded_tick) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'saved', 0, ?, ?)`,
          [
            item.id,
            seq,
            item.scope,
            item.recorderName,
            item.kind,
            item.requestKey,
            JSON.stringify(item.body ?? {}),
            item.dependsOn ?? null,
            item.targetRef === undefined ? null : JSON.stringify(item.targetRef),
            item.what,
            item.customer ?? null,
            item.recordedAt,
            item.recordedTick,
          ]
        );
        for (const photo of rowsOf.get(item.id) ?? []) {
          await tx.run(
            'INSERT INTO item_photos (item_id, file, client_photo_id, role, line_ref, done, missing) VALUES (?, ?, ?, ?, ?, 0, 0)',
            [item.id, toStored(photo.uri), photo.clientPhotoId, photo.role, photo.lineRef ?? null]
          );
        }
      }
      await tx.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [SEQ_KEY, String(seq)]);
      const first = items[0];
      if (form && first) {
        const { state } = form;
        const [row] =
          state === undefined
            ? await tx.all<Record<string, SqlValue>>('SELECT * FROM forms WHERE scope = ? AND kind = ? AND grn_id = ?', [form.scope, form.kind, ''])
            : [];
        const taken = moved.map(entry => ({ from: entry.from, to: toStored(entry.to) }));
        const formFileList = row ? formFiles(row.photos) : [];
        // WH-301: a file the kept form_row's own text names stays unless an item now holds that photo (one file per photo): the
        // saved-form copy `form-<name>` of a photo the item took over is removed and `taken` leads from it to the item's file, so
        // giveBackForm puts the photo back at the address the form's text names. A named file nothing covers stays.
        const stillNamed = new Set(row ? ownFilesInText(JSON.stringify(row)) : []);
        leftovers = [];
        for (const file of formFileList) {
          const name = file.slice(file.lastIndexOf('/') + 1);
          const holder = moved.find(entry => entry.from === file || `form-${entry.from.slice(entry.from.lastIndexOf('/') + 1)}` === name);
          if (holder && stillNamed.has(file)) {
            // No `taken` entry: giveBackForm derives form-<name> from the item's file name.
            leftovers.push(file);
          } else if (!stillNamed.has(file)) {
            leftovers.push(file);
          }
        }
        const ownState = state === undefined ? {} : { state: formTextToStored(JSON.stringify(state)) };
        const keptRow = JSON.stringify({ ...(row ?? ownState), hadForm: row !== undefined, taken });
        await tx.run('UPDATE items SET form_row = ? WHERE id = ?', [keptRow, first.id]);
        if (row) await tx.run('DELETE FROM forms WHERE id = ?', [String(row.id)]);
      }
      if (alsoInTx) await alsoInTx(tx);
    });
  } catch (error) {
    await moveBack(moved);
    throw error;
  }
  for (const uri of leftovers) removePhotoFile(uri);
  await announceUnsentChange();
}

/**
 * Takes the record item `recordId` and its dependants back out of the queue and puts the unfinished form back (WH-161): the
 * forms row from `form_row`, its state with the photo addresses now pointing at the photo files, which are moved back to the form's
 * folder names. One step; a failure changes nothing (the files are moved back).
 */
export async function giveBackForm(db: UnsentDb, scope: string, recordId: string): Promise<void> {
  const moved: { from: string; to: string }[] = [];
  try {
    const [record] = await db.all<{ id: string; form_row: string | null }>('SELECT id, form_row FROM items WHERE id = ? AND scope = ?', [recordId, scope]);
    if (!record) throw new Error('The saved item is not there any more');
    if (record.form_row === null) throw new Error('The saved item has no form to give back');
    const form = JSON.parse(record.form_row) as Record<string, SqlValue> & { taken?: { from: string; to: string }[]; hadForm?: boolean };
    const dependants = await db.all<{ id: string }>('SELECT id FROM items WHERE scope = ? AND depends_on = ?', [scope, recordId]);
    const ids = [recordId, ...dependants.map(row => row.id)];
    const photos = (await db.all<PhotoRow & { item_id: string }>(`SELECT * FROM item_photos WHERE item_id IN (${ids.map(() => '?').join(', ')}) ORDER BY rowid`, ids)).map(readPhoto);
    const taken = form.taken?.map(entry => ({ from: entry.from, to: fileOfStored(entry.to) }));
    unsentPhotoDirectory().create({ intermediates: true, idempotent: true });
    let state = typeof form.state === 'string' ? formTextFromStored(form.state) : '{}';
    const back: string[] = [];
    for (const photo of photos) {
      const name = photo.file.slice(photo.file.lastIndexOf('/') + 1).replace(/^[0-9a-f-]{36}-/, '');
      const origin = taken?.find(entry => entry.to === photo.file)?.from;
      const inFolder = new File(unsentPhotoDirectory(), `form-${name}`);
      const source = new File(photo.file);
      if (!source.exists) continue;
      // WH-693: the photo goes back to the address the open form names (the form on screen is not reloaded, and its "Save
      // anyway" or next Save uses that address): where it came from when no form was saved, or a saved form's own file of the
      // unsent folder (a form opened from a clash draft or resumed). A photo picked into the cache goes to the saved form's copy.
      const ownOrigin = origin !== undefined && toStoredOrNull(origin) !== null;
      let target = origin && (!form.hadForm || ownOrigin) ? new File(origin) : inFolder;
      try {
        await source.move(target);
      } catch (error) {
        // The cache folder it came from is gone (as after an iOS update): the photo stays in the unsent folder and the form names that.
        if (target === inFolder) throw error;
        logger.warn('A photo could not go back to where it came from; it stays in the unsent folder');
        target = inFolder;
        await source.move(target);
      }
      moved.push({ from: photo.file, to: target.uri });
      back.push(target.uri);
      // The open form names the cache file it was picked to: a copy goes back there too (the saved form keeps its own copy).
      if (form.hadForm && origin && !ownOrigin && target === inFolder) {
        try {
          if (!new File(origin).exists) await target.copy(new File(origin));
        } catch {
          logger.warn('A photo could not be put back where the open form names it');
        }
      }
      // The cache file the form first named is no longer there: the form names the moved file instead.
      const first = taken?.find(entry => entry.to === photo.file);
      if (first) state = state.split(first.from).join(target.uri);
    }
    await db.transaction(async tx => {
      if (form.hadForm) {
        await tx.run('DELETE FROM forms WHERE scope = ? AND kind = ? AND grn_id = ?', [scope, String(form.kind), String(form.grn_id ?? '')]);
        await tx.run('INSERT INTO forms (id, scope, kind, grn_id, state, photos, customer, started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
          String(form.id),
          scope,
          String(form.kind),
          String(form.grn_id ?? ''),
          formTextToStored(state),
          JSON.stringify(back.map(file => toStored(file))),
          typeof form.customer === 'string' ? form.customer : null,
          Number(form.started_at ?? Date.now()),
          Date.now(),
        ]);
      }
      for (const id of ids) {
        await tx.run('DELETE FROM item_photos WHERE item_id = ?', [id]);
        await tx.run('DELETE FROM items WHERE id = ?', [id]);
      }
    });
  } catch (error) {
    await moveBack(moved);
    throw error;
  }
  await announceUnsentChange();
}

export interface ReplaceItemInput {
  body: unknown;
  targetRef?: unknown;
  what: string;
  customer?: string | undefined;
  /** The replacement photos item's details; an empty `photos` array removes any dependent photos item. */
  photos: { file: string; clientPhotoId: string; role: string; lineRef?: string | undefined }[];
  photoDoc: 'grn';
  photoWhat: string;
  newPhotosItemId: string;
  newPhotosRequestKey: string;
  /** Unfinished `grnEdit` form id to clear in the same step, when present. */
  formGrnId?: string;
  /** The Create form as the edit leaves it, its photos named as in `photos`: kept with the item in the same step (WH-693). */
  formState: EditFormState;
}

/**
 * Replaces the body and photo rows of an unsent record item that has not been attempted yet (`state = 'saved'`, `attempts = 0`),
 * keeping the same `id` and `request_key` (WH-161 §8). Photos already kept in the unsent folder stay where they are; new files
 * are moved in before the commit (and moved back if anything fails or the item started sending meanwhile); removed old files are
 * deleted after the commit. The form kept with the item (`form_row`) follows the edit in the same transaction, so a refusal gives
 * back what the person last saved (WH-693, criterion 16a). Returns false when the item is gone, sending, or already attempted.
 */
export async function replaceItemWithPhotos(db: UnsentDb, scope: string, itemId: string, next: ReplaceItemInput): Promise<boolean> {
  const [current] = await db.all<ItemRow>('SELECT * FROM items WHERE id = ? AND scope = ?', [itemId, scope]);
  if (current?.state !== 'saved' || current.attempts > 0) return false;
  const [existingPhotosItem] = await db.all<ItemRow>(
    "SELECT * FROM items WHERE scope = ? AND depends_on = ? AND kind = 'photos' ORDER BY seq LIMIT 1",
    [scope, itemId]
  );
  const existingPhotos = existingPhotosItem
    ? (await db.all<PhotoRow>('SELECT * FROM item_photos WHERE item_id = ? ORDER BY rowid', [existingPhotosItem.id])).map(readPhoto)
    : [];
  const existingByFile = new Map(existingPhotos.map(photo => [photo.file, photo]));

  const moved: { from: string; to: string }[] = [];
  const prepared: { named: string; uri: string; clientPhotoId: string; role: string; lineRef?: string | undefined }[] = [];
  let replaced = false;
  let removedFormFiles: string[] = [];

  try {
    if (next.photos.some(photo => !existingByFile.has(photo.file))) {
      unsentPhotoDirectory().create({ intermediates: true, idempotent: true });
    }
    for (const photo of next.photos) {
      const kept = existingByFile.get(photo.file);
      if (kept) {
        prepared.push({ named: photo.file, uri: kept.file, clientPhotoId: kept.client_photo_id, role: photo.role, lineRef: photo.lineRef });
        continue;
      }
      const source = new File(photo.file);
      if (!source.exists) throw new Error('A photo file is not on the phone any more');
      const name = photo.file.slice(photo.file.lastIndexOf('/') + 1);
      const target = new File(unsentPhotoDirectory(), `${photo.clientPhotoId}-${name}`);
      await source.move(target);
      moved.push({ from: photo.file, to: target.uri });
      prepared.push({ named: photo.file, uri: target.uri, clientPhotoId: photo.clientPhotoId, role: photo.role, lineRef: photo.lineRef });
    }

    await db.transaction(async tx => {
      const [row] = await tx.all<ItemRow>('SELECT * FROM items WHERE id = ? AND scope = ?', [itemId, scope]);
      if (row?.state !== 'saved' || row.attempts > 0) return;
      const formRow = editedFormRow(row.form_row, {
        itemId,
        scope,
        kind: next.photoDoc,
        recordedAt: row.recorded_at,
        customer: next.customer ?? null,
        state: next.formState,
        photos: prepared.map(photo => ({ named: photo.named, file: photo.uri, clientPhotoId: photo.clientPhotoId })),
      });
      const done = await tx.run(
        `UPDATE items SET body = ?, target_ref = ?, what = ?, customer = ?, form_row = ? WHERE id = ? AND scope = ? AND state = 'saved' AND attempts = 0`,
        [
          JSON.stringify(next.body ?? {}),
          next.targetRef === undefined ? null : JSON.stringify(next.targetRef),
          next.what,
          next.customer ?? null,
          formRow,
          itemId,
          scope,
        ]
      );
      if (done.changes === 0) return;

      const [dep] = await tx.all<ItemRow>(
        "SELECT * FROM items WHERE scope = ? AND depends_on = ? AND kind = 'photos' ORDER BY seq LIMIT 1",
        [scope, itemId]
      );
      if (prepared.length === 0) {
        if (dep) {
          await tx.run('DELETE FROM item_photos WHERE item_id = ?', [dep.id]);
          await tx.run('DELETE FROM items WHERE id = ?', [dep.id]);
        }
      } else if (dep) {
        await tx.run('UPDATE items SET what = ?, customer = ? WHERE id = ?', [next.photoWhat, next.customer ?? null, dep.id]);
        await tx.run('DELETE FROM item_photos WHERE item_id = ?', [dep.id]);
        for (const photo of prepared) {
          await tx.run(
            'INSERT INTO item_photos (item_id, file, client_photo_id, role, line_ref, done, missing) VALUES (?, ?, ?, ?, ?, 0, 0)',
            [dep.id, toStored(photo.uri), photo.clientPhotoId, photo.role, photo.lineRef ?? null]
          );
        }
      } else {
        const [counter] = await tx.all<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SEQ_KEY]);
        const [highest] = await tx.all<{ top: number | null }>('SELECT max(seq) AS top FROM items');
        const seq = Math.max(Number(counter?.value ?? 0), highest?.top ?? 0) + 1;
        await tx.run(
          `INSERT INTO items (id, seq, scope, recorder_name, kind, request_key, body, depends_on, target_ref, what, customer,
             state, attempts, recorded_at, recorded_tick) VALUES (?, ?, ?, ?, 'photos', ?, ?, ?, NULL, ?, ?, 'saved', 0, ?, ?)`,
          [
            next.newPhotosItemId,
            seq,
            scope,
            row.recorder_name,
            next.newPhotosRequestKey,
            JSON.stringify({ doc: next.photoDoc }),
            itemId,
            next.photoWhat,
            next.customer ?? null,
            row.recorded_at,
            row.recorded_tick,
          ]
        );
        await tx.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [SEQ_KEY, String(seq)]);
        for (const photo of prepared) {
          await tx.run(
            'INSERT INTO item_photos (item_id, file, client_photo_id, role, line_ref, done, missing) VALUES (?, ?, ?, ?, ?, 0, 0)',
            [next.newPhotosItemId, toStored(photo.uri), photo.clientPhotoId, photo.role, photo.lineRef ?? null]
          );
        }
      }

      if (next.formGrnId !== undefined) {
        const [formRow] = await tx.all<Record<string, SqlValue>>(
          "SELECT * FROM forms WHERE scope = ? AND kind = 'grnEdit' AND grn_id = ?",
          [scope, next.formGrnId]
        );
        if (formRow) {
          await tx.run('DELETE FROM forms WHERE id = ?', [String(formRow.id)]);
          removedFormFiles = formFiles(formRow.photos);
        }
      }
      replaced = true;
    });
  } catch (error) {
    await moveBack(moved);
    throw error;
  }

  if (!replaced) {
    await moveBack(moved);
    return false;
  }
  const keptUris = new Set(prepared.map(photo => photo.uri));
  for (const old of existingPhotos) {
    if (!keptUris.has(old.file)) removePhotoFile(old.file);
  }
  for (const uri of removedFormFiles) {
    if (!keptUris.has(uri)) removePhotoFile(uri);
  }
  await announceUnsentChange();
  return true;
}

export async function allItems(): Promise<ItemRow[]> {
  const db = await getUnsentDb();
  return db.all<ItemRow>('SELECT * FROM items ORDER BY seq');
}

export async function itemsOfScope(scope: string): Promise<ItemRow[]> {
  const db = await getUnsentDb();
  return db.all<ItemRow>('SELECT * FROM items WHERE scope = ? ORDER BY seq', [scope]);
}

export async function photosOf(itemId: string): Promise<PhotoRow[]> {
  const db = await getUnsentDb();
  return (await db.all<PhotoRow>('SELECT * FROM item_photos WHERE item_id = ? ORDER BY rowid', [itemId])).map(readPhoto);
}

export async function itemById(id: string): Promise<ItemRow | null> {
  const db = await getUnsentDb();
  const [row] = await db.all<ItemRow>('SELECT * FROM items WHERE id = ?', [id]);
  return row ?? null;
}

/** Changes columns of one item and announces it. */
export async function updateItem(id: string, fields: Record<string, SqlValue>): Promise<void> {
  const names = Object.keys(fields);
  if (names.length === 0) return;
  const db = await getUnsentDb();
  await db.run(`UPDATE items SET ${names.map(name => `${name} = ?`).join(', ')} WHERE id = ?`, [...names.map(name => fields[name] ?? null), id]);
  await announceUnsentChange();
}

/**
 * Marks an item as being sent, decided in the write itself (WH-725): only while it is as `row` was read. False, with nothing
 * written, when a change was joined to it since, or it was undone or deleted: what was read is then not what is to be sent.
 */
export async function markSending(row: ItemRow, now: number): Promise<boolean> {
  const db = await getUnsentDb();
  const marked = await db.run(
    `UPDATE items SET state = 'sending', attempts = ?, first_sent_at = ?, last_sent_at = ?
       WHERE id = ? AND state = ? AND attempts = ? AND request_key = ? AND body = ?`,
    [row.attempts + 1, row.first_sent_at ?? now, now, row.id, row.state, row.attempts, row.request_key, row.body]
  );
  if (marked.changes === 0) return false;
  await announceUnsentChange();
  return true;
}

/**
 * Refuses an item because the one it waits for was refused, is held or is gone. Decided in the write itself: a refused save taken
 * back meanwhile (WH-302, WH-714) waits again, and what waits for it must not be left refused.
 */
export async function refuseWithParent(id: string, reason: string): Promise<void> {
  const db = await getUnsentDb();
  await db.run(
    `UPDATE items SET state = 'refused', last_error = ? WHERE id = ?
       AND NOT EXISTS (SELECT 1 FROM items parent WHERE parent.id = items.depends_on AND parent.state NOT IN ('refused', 'held'))`,
    [reason, id]
  );
  await announceUnsentChange();
}

export async function markPhoto(itemId: string, clientPhotoId: string, fields: { done?: 1; missing?: 1; report_queued?: 1 }): Promise<void> {
  const db = await getUnsentDb();
  const names = Object.keys(fields);
  if (names.length === 0) return;
  await db.run(
    `UPDATE item_photos SET ${names.map(name => `${name} = 1`).join(', ')} WHERE item_id = ? AND client_photo_id = ?`,
    [itemId, clientPhotoId]
  );
  await announceUnsentChange();
}

/** Removes a photo file; a file already gone is not an error. */
export function removePhotoFile(uri: string): void {
  try {
    if (uri === '') return;
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch (error) {
    logger.warn('A photo file could not be removed', loggableError(error));
  }
}

/**
 * Deletes the items `ids` (and the items that wait for them, to any depth) with their photo rows, and their photo files
 * after the rows are gone. Only rows of `scope` are touched. With `untriedOnly` (an undo, WH-387) nothing at all is deleted unless
 * every item of `ids` is still `saved` with no attempt, checked in the same transaction as the delete; gives back whether
 * anything was deleted.
 */
export async function deleteItems(scope: string, ids: string[], untriedOnly = false): Promise<boolean> {
  const db = await getUnsentDb();
  const files: string[] = [];
  let deleted = false;
  await db.transaction(async tx => {
    const doomed = new Set<string>();
    let next = ids;
    let first = true;
    while (next.length > 0) {
      // A row the server holds is never deleted here (WH-304): it is already on the server, with its own outcome.
      const own = await tx.all<{ id: string }>(
        `SELECT id FROM items WHERE scope = ? AND state <> 'held' AND id IN (${next.map(() => '?').join(', ')})${first && untriedOnly ? " AND state = 'saved' AND attempts = 0" : ''}`,
        [scope, ...next]
      );
      if (first && untriedOnly && own.length !== new Set(next).size) return;
      first = false;
      const fresh = own.map(row => row.id).filter(id => !doomed.has(id));
      for (const id of fresh) doomed.add(id);
      next = [];
      for (const id of fresh) {
        const dependants = await tx.all<{ id: string }>('SELECT id FROM items WHERE scope = ? AND depends_on = ?', [scope, id]);
        next.push(...dependants.map(row => row.id).filter(other => !doomed.has(other)));
      }
    }
    for (const id of doomed) {
      const photos = await tx.all<{ file: string }>('SELECT file FROM item_photos WHERE item_id = ?', [id]);
      files.push(...photos.map(photo => fileOfStored(photo.file)));
      await tx.run('DELETE FROM item_photos WHERE item_id = ?', [id]);
      await tx.run('DELETE FROM items WHERE id = ?', [id]);
      deleted = true;
    }
  });
  for (const uri of files) removePhotoFile(uri);
  await announceUnsentChange();
  return deleted;
}

/**
 * At start-up (no form is open yet): removes the `form-*` files of the unsent folder that no photo row, no unfinished form,
 * no kept `form_row` and no clash draft (WH-693) names, such as a photo given back with no saved form when the app was then closed, and
 * the files of the drafts folder that no draft names (a draft's copy whose step never committed). Never touches any other file or a
 * file a row names. Never throws.
 *
 * WH-390: it runs under `withFormFileGuard`, which a form save also holds from copying its files to committing its row, so the
 * sweep sees a save wholly before (files and row both there) or wholly after it. In addition a file changed since this run began is
 * kept: a file of this run cannot be an orphan of an earlier one.
 */
export function sweepOrphanFormFiles(): Promise<void> {
  return withFormFileGuard(sweepOrphanFormFilesGuarded);
}

/** When this run of the app began; files changed after it are never swept. */
const RUN_STARTED_AT = Date.now();

let formFileGuard: Promise<unknown> = Promise.resolve();

/** Runs `work` after every earlier guarded work has finished (one at a time); a failure of one does not stop the next. */
export function withFormFileGuard<T>(work: () => Promise<T>): Promise<T> {
  const run = formFileGuard.then(() => work());
  formFileGuard = run.catch(() => undefined);
  return run;
}

/** The files a form's photo list names (none without a list). Throws for a list that cannot be read: `formFiles` answers that with none. */
function listedFiles(photos: unknown): string[] {
  if (photos === null || photos === undefined) return [];
  const list: unknown = typeof photos === 'string' ? JSON.parse(photos) : null;
  if (!Array.isArray(list) || !list.every(entry => typeof entry === 'string')) throw new TypeError('A form has an unreadable photo list');
  return formFiles(photos);
}

/** The files a form kept with an item or a draft (`form_row`) names, in its text or its photo list. Throws when it cannot be read. */
function keptRowFiles(formRow: unknown): string[] {
  const kept: unknown = typeof formRow === 'string' ? JSON.parse(formRow) : null;
  if (typeof formRow !== 'string' || typeof kept !== 'object' || kept === null || Array.isArray(kept)) throw new TypeError('A kept form row is not readable');
  return [...ownFilesInText(formRow), ...listedFiles((kept as { photos?: unknown }).photos)];
}

/**
 * Every photo file a row names: an item's or a clash draft's photo, an unfinished form, or a form kept with an item or a draft.
 * Throws when a row cannot be read, so that no caller removes a file whose owner is not known.
 */
async function namedFiles(db: UnsentDb): Promise<Set<string>> {
  const named = new Set<string>();
  for (const row of await db.all<{ file: string }>('SELECT file FROM item_photos', [])) named.add(fileOfStored(row.file));
  // WH-301: a file is also named by the text of a form (its state) or of a kept form_row, whatever the photos column says, and
  // any row that cannot be read or parsed throws, so nothing is removed.
  for (const row of await db.all<{ state: unknown; photos: unknown }>('SELECT state, photos FROM forms', [])) {
    if (typeof row.state !== 'string') throw new TypeError('A form row has no readable text');
    for (const file of [...ownFilesInText(row.state), ...listedFiles(row.photos)]) named.add(file);
  }
  for (const row of await db.all<{ form_row: unknown }>('SELECT form_row FROM items WHERE form_row IS NOT NULL', [])) {
    for (const file of keptRowFiles(row.form_row)) named.add(file);
  }
  // WH-693: a clash draft names its photo files and the text of the form it was saved from; a draft's file is never an orphan
  // (it lives in the drafts folder, unless it could not be moved there).
  for (const row of await db.all<{ file: unknown }>('SELECT file FROM draft_photos', [])) {
    if (typeof row.file !== 'string') throw new TypeError('A draft photo row is not readable');
    named.add(fileOfStored(row.file));
  }
  for (const row of await db.all<{ form_row: unknown }>('SELECT form_row FROM drafts WHERE form_row IS NOT NULL', [])) {
    for (const file of keptRowFiles(row.form_row)) named.add(file);
  }
  return named;
}

/**
 * Those of `files` that no row names any more, for an unfinished form that ends or no longer uses them (WH-716): the form of a
 * waiting GRN names the item's own photos, and these stay with the item. None when a row cannot be read: a file too many is
 * harmless, a lost one is not. Asked in the transaction that changes the form.
 */
export async function filesOfNobody(tx: UnsentDb, files: readonly string[]): Promise<string[]> {
  if (files.length === 0) return [];
  try {
    const named = await namedFiles(tx);
    return files.filter(file => !named.has(file));
  } catch (error) {
    logger.warn('The photo files of an unfinished form are kept: a row could not be read', loggableError(error));
    return [];
  }
}

async function sweepOrphanFormFilesGuarded(): Promise<void> {
  try {
    const db = await getUnsentDb();
    const named = await namedFiles(db);
    const folder = unsentPhotoDirectory();
    if (folder.exists) {
      for (const entry of folder.list()) {
        if (!(entry instanceof File) || !entry.name.startsWith('form-') || named.has(entry.uri)) continue;
        if ((entry.lastModified ?? 0) >= RUN_STARTED_AT) continue;
        removePhotoFile(entry.uri);
      }
    }
    // WH-693 (Test's review, Medium): a copy made for a draft whose step never committed (the app was killed) is named by no
    // draft. A draft's step holds this guard from its first copy to its commit, so none is being made now.
    const drafts = draftPhotoDirectory();
    if (drafts.exists) {
      for (const entry of drafts.list()) {
        if (entry instanceof File && !named.has(entry.uri)) removePhotoFile(entry.uri);
      }
    }
  } catch (error) {
    logger.warn('The unsent folder could not be swept', loggableError(error));
  }
}

/**
 * Removes the "Sent" rows of an earlier day (Product: a sent item stays listed, with its number, until the end of that day).
 * A sent item that others still wait for is kept: they need its answer.
 */
export async function sweepSentRows(today: string): Promise<void> {
  const db = await getUnsentDb();
  const files: string[] = [];
  await db.transaction(async tx => {
    const old = await tx.all<{ id: string }>(
      `SELECT id FROM items WHERE state = 'sent' AND (sent_day IS NULL OR sent_day <> ?)
         AND NOT EXISTS (SELECT 1 FROM items d WHERE d.depends_on = items.id AND d.state <> 'sent')`,
      [today]
    );
    for (const { id } of old) {
      const photos = await tx.all<{ file: string }>('SELECT file FROM item_photos WHERE item_id = ?', [id]);
      files.push(...photos.map(photo => fileOfStored(photo.file)));
      await tx.run('DELETE FROM item_photos WHERE item_id = ?', [id]);
      await tx.run('DELETE FROM items WHERE id = ?', [id]);
    }
  });
  for (const uri of files) removePhotoFile(uri);
  await announceUnsentChange();
}

/** The `held_lock` text kept with a clash draft when its held resend's item leaves the file (WH-693; read by draftLocks.ts). */
export function keptLockText(heldId: string, number: string): string {
  return JSON.stringify({ heldId, number });
}

/** The draft a held new GRN was resent from, with its held id and number, or null (WH-693: `p_replaces_request_key`). */
function resendLockOf(row: Pick<ItemRow, 'kind' | 'body' | 'held_id'>): { key: string; text: string } | null {
  if (row.kind !== 'newGrn' || !row.held_id) return null;
  let body: unknown;
  try {
    body = JSON.parse(row.body) as unknown;
  } catch {
    return null;
  }
  const args = typeof body === 'object' && body !== null && 'args' in body ? body.args : null;
  if (typeof args !== 'object' || args === null) return null;
  const { p_replaces_request_key: key, p_gr_no: number } = args as Record<string, unknown>;
  if (typeof key !== 'string' || key === '') return null;
  return { key, text: keptLockText(row.held_id, typeof number === 'string' ? number : '') };
}

/**
 * Removes the rows the server holds and the copy has the row of (WH-304: "a held row leaves the phone at the first sync run that
 * ends after its hand-over and whose copy holds its `held_items` row"). A photos row that still has files to send is not a held
 * row (it stays `refused`), so it is never removed here. A held resend of a clash draft leaves its lock with the draft in the
 * same step (WH-693, Test's check of `11ded96d3`), so the draft never reads free while the copy cannot be read.
 */
export async function sweepHeldRows(heldIds: readonly string[]): Promise<void> {
  if (heldIds.length === 0) return;
  const db = await getUnsentDb();
  const files: string[] = [];
  let removed = 0;
  await db.transaction(async tx => {
    const marks = heldIds.map(() => '?').join(', ');
    const rows = await tx.all<Pick<ItemRow, 'id' | 'scope' | 'kind' | 'body' | 'held_id'>>(
      `SELECT id, scope, kind, body, held_id FROM items WHERE state = 'held' AND held_id IN (${marks})`,
      [...heldIds]
    );
    for (const row of rows) {
      const { id } = row;
      const lock = resendLockOf(row);
      if (lock !== null) await tx.run('UPDATE drafts SET held_lock = ? WHERE scope = ? AND first_request_key = ?', [lock.text, row.scope, lock.key]);
      const photos = await tx.all<{ file: string }>('SELECT file FROM item_photos WHERE item_id = ?', [id]);
      files.push(...photos.map(photo => fileOfStored(photo.file)));
      await tx.run('DELETE FROM item_photos WHERE item_id = ?', [id]);
      await tx.run('DELETE FROM items WHERE id = ?', [id]);
      removed += 1;
    }
  });
  for (const uri of files) removePhotoFile(uri);
  if (removed > 0) await announceUnsentChange();
}

const LAST_SENT_KEY = 'last_sent_at';

/** When anything was last sent from this phone (ms), for "Last sent" on the Unsent items screen; null before the first. */
export async function getLastSentAt(): Promise<number | null> {
  const db = await getUnsentDb();
  const [row] = await db.all<{ value: string }>('SELECT value FROM meta WHERE key = ?', [LAST_SENT_KEY]);
  const at = row ? Number(row.value) : NaN;
  return Number.isFinite(at) ? at : null;
}

export async function setLastSentAt(at: number): Promise<void> {
  const db = await getUnsentDb();
  await db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [LAST_SENT_KEY, String(at)]);
}
