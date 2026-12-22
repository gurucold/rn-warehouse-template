/**
 * The `grnEdit` kind (WH-303, product/tech/app-offline-edit-grn.md sections 3 and 14.2): an Edit GRN made on the phone,
 * sent as the field changes the person made (`apply_grn_changes`) with the item's permanent request ID, never as a whole
 * GRN. Lane `record`: in order, one at a time. The last change sent wins; the server tells what it replaced.
 *
 * Several saves of one GRN before any attempt are one item. A save after the item was tried is a new item that depends on
 * it. Photos added or removed in the edit are a separate `photos` item that depends on the edit. A Save of photos only has no edit to
 * send (WH-719): its photos go after an edit that waits already, and fall with it only when they are of a line that edit adds.
 *
 * A Save joined to a waiting edit and refused while its form waits takes back only itself (WH-714): the earlier edit waits again
 * as it was. The form does it when it is told; when the app was closed in between, the next send pass does (`settleRefused`).
 */
import * as Crypto from 'expo-crypto';
import { File } from 'expo-file-system';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { QUICK_CHANGE_WAIT_MS, waitForOutcome } from '@/features/quick-change/quickChangeOutcome';
import { hasFormDraft } from '@/features/unsent/formDrafts';
import { photosWhat } from '@/features/unsent/photosWhat';
import { closeSaveWait, openSaveWait, SAVE_WAIT_SAFETY_MS } from '@/features/unsent/saveWait';
import { refusalCodeOf } from '@/features/unsent/refusalTags';
import { classify, sendNow } from '@/features/unsent/sendEngine';
import { registerSendKind, type SendKind, type SendOutcome } from '@/features/unsent/sendKinds';
import { unsentPhotoDirectory } from '@/features/unsent/unsentDb';
import {
  deleteItem,
  deleteUntriedItem,
  dropLinePhotosIn,
  enqueue,
  enqueueAll,
  mergeInto,
  photosOfItem,
  removePhotoFiles,
  reviveItem,
  rewriteEdit,
  takeOutEdit,
  takeOutEditIn,
  type EnqueueAllInput,
} from '@/features/unsent/unsentQueue';
import { itemById, itemsOfScope, removePhotoFile, type ItemRow, type PhotoRow } from '@/features/unsent/unsentRows';
import { loadedUnsentRows, refreshUnsent } from '@/features/unsent/unsentStore';
import { t, formatIdentifier } from '@/i18n';
import { getSessionCacheScope } from '@/utils/cacheManager';
import { emptyAnswerAsError, withHttpStatus } from '@/utils/serverText';
import { createLogger, loggableError } from '@/utils/logger';
import { addedLinesOf, changedFieldLabels, editToSend, isEarlierEdit, isEmptyGrnEdit, isGrnEditBody, linesTakenOut, lotIdsOf, mergeGrnEdit, overlayOf, type GrnEditBody } from './grnEditChanges';

const logger = createLogger('[grn-edit]');

/** The code an older server's missing function becomes: the item is held whole. */
export const SERVER_TOO_OLD = 'SERVER_TOO_OLD';

async function sendGrnEdit(body: unknown, requestKey: string): Promise<SendOutcome> {
  if (!isGrnEditBody(body)) return { kind: 'refused', reason: 'grnEdit: unreadable body' };
  const client = await getAuthenticatedClient({ quietWrite: true });
  const answer = await client.rpc('apply_grn_changes', { p_grn_id: body.grnId, p_changes: editToSend(body), p_request_key: requestKey });
  // An unreadable HTTP 200, an empty one and a gateway's 502 / 504 are a LOST answer (the edit may be applied), not a plain
  // transient failure: the item then stays tried and is checked by its request key.
  const error = answer.error ?? emptyAnswerAsError({ data: answer.data, error: answer.error, status: answer.status });
  const outcome = classify(answer.data, error ? withHttpStatus(error, answer.status) : null);
  // A server without the function: the item cannot be sent, and the person's work is kept whole for a supervisor.
  if (outcome.kind === 'refused' && outcome.code === 'PGRST202') return { kind: 'refused', code: SERVER_TOO_OLD, reason: SERVER_TOO_OLD };
  return outcome;
}

const grnEditKind: SendKind = {
  lane: 'record',
  send: (body, ctx) => sendGrnEdit(body, ctx.requestKey),
  overlay: body => overlayOf(body),
  dropEmpty: dropEmptyEdit,
  settleRefused: settleLeftRefusal,
  beforeSent: row => settleJoined(row.id),
};

registerSendKind('grnEdit', grnEditKind);

export interface GrnEditPhoto {
  file: string;
  role: 'header' | 'item';
  /** For an item photo: the lot id, or the `clientLineId` of a line this edit adds. */
  lineRef?: string;
}
export interface GrnEditMeta {
  /** The GRN number, an identifier (0-9). */
  grnNumber: string;
  customer?: string;
  /** Photos of the GRN the person removed in the form; deleted after the new photos are up. */
  removePhotoIds?: string[];
}
export interface SaveGrnEditResult {
  id: string;
  requestKey: string;
  /** The change went into an item that was already waiting. */
  merged: boolean;
  /** The item of the photos this Save added or removed (the first, when they wait for different edits). */
  photoItemId?: string;
  /** Every changed field was put back before anything was sent: no edit waits any more, only photos may. */
  undone?: true;
}
export interface SaveGrnEditWaitResult extends SaveGrnEditResult {
  outcome: 'sent' | 'later' | 'refused';
  /** The server's words for a refusal. */
  reason: string | null;
  /** A refusal as an answer, for the screen's own refused-save handling. */
  answer?: { success: false; code: string | null; reason: string | null; error: string | null; message: string | null };
}

const parseResult = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

const WAITING_STATES: readonly string[] = ['saved', 'sending', 'waiting'];

const parse = (row: ItemRow): unknown => {
  try {
    return JSON.parse(row.body) as unknown;
  } catch (error) {
    logger.warn('An unsent item could not be read', loggableError(error));
    return null;
  }
};

const whatOf = (grnNumber: string, body: GrnEditBody): string =>
  t('offline.unsent.whatChange', { number: formatIdentifier(grnNumber), fields: changedFieldLabels(body).map(label => t(label)).join(', ') });

interface WaitingEdit {
  row: ItemRow;
  body: GrnEditBody;
}

/** The person's edits of this GRN that wait on the phone, oldest first. */
const waitingEditsOf = (rows: readonly ItemRow[], grnId: string): WaitingEdit[] =>
  rows.flatMap(row => {
    const body = row.kind === 'grnEdit' && WAITING_STATES.includes(row.state) ? parse(row) : null;
    return isGrnEditBody(body) && body.grnId === grnId ? [{ row, body }] : [];
  });

/** The lines an edit in the queue adds; none when it cannot be read. */
const addedLinesOfRow = (row: ItemRow): string[] => {
  const body = row.kind === 'grnEdit' ? parse(row) : null;
  return isGrnEditBody(body) ? addedLinesOf(body) : [];
};

/** Takes out an edit with nothing in it, saved by an earlier version for photos only (WH-719): the server refuses such an edit. */
async function dropEmptyEdit(row: ItemRow): Promise<boolean> {
  const body = parse(row);
  return isGrnEditBody(body) && isEmptyGrnEdit(body) && (await takeOutEdit(row, addedLinesOfRow));
}

/** Thrown inside a transaction to undo it: the edit whose change was put back is not as it was read, its sending has begun. */
class EditInUseError extends Error {}

/**
 * Stores one Save. `formWaits`: the form waits for the answer, so its wait is open before the edit can be sent, and the edit this
 * Save is joined to is kept beside it until then. Sending starts only once the edit and its photos are both stored: a server that
 * refuses at once then finds the form waiting, and nothing is attached to an edit that was put back meanwhile (WH-714).
 *
 * Photos never go with a change (WH-719): a Save of photos only is stored with no edit, and an edit whose change was put back is
 * taken out alone; its photos and those of this Save stay, except those of a line it added, which is gone.
 */
async function save(grnId: string, body: GrnEditBody | null, photos: GrnEditPhoto[], meta: GrnEditMeta, formWaits: boolean): Promise<SaveGrnEditResult> {
  const scope = await getSessionCacheScope();
  if (!scope) throw new Error('No session: nothing can be saved');
  let rows = await itemsOfScope(scope);
  let dropped = false;
  for (const { row } of waitingEditsOf(rows, grnId)) if (row.state === 'saved' && (await dropEmptyEdit(row))) dropped = true;
  if (dropped) rows = await itemsOfScope(scope);
  const own = waitingEditsOf(rows, grnId).at(-1);

  const remove = meta.removePhotoIds ?? [];
  const hasPhotos = photos.length > 0 || remove.length > 0;
  const photosInput = (some: GrnEditPhoto[], removed: string[], dependsOn: string | undefined, alone: boolean): EnqueueAllInput => ({
    kind: 'photos',
    body: { doc: 'grn', recordId: grnId, ...(removed.length > 0 ? { remove: removed } : {}) },
    ...(dependsOn === undefined ? {} : { dependsOn }),
    targetRef: { grnId, number: meta.grnNumber, ...(alone ? { photosOnly: true } : {}) },
    what: photosWhat(some.length, removed.length, formatIdentifier(meta.grnNumber)),
    photos: some,
  });
  /**
   * Stores the photos of this Save in one step: one item that falls with `edit`, this Save's edit. With no edit of its own they are
   * photos saved on their own, and those of a line that another edit adds are an item that falls with that one. That item comes
   * first: photos are taken off after the new ones are up.
   */
  const storePhotos = async (edit: string | undefined, alsoInTx?: Parameters<typeof enqueueAll>[2]): Promise<{ id: string; requestKey: string } | null> => {
    const inputs: EnqueueAllInput[] = [];
    if (edit !== undefined) inputs.push(photosInput(photos, remove, edit, false));
    else {
      const ofAdder = new Map<string, GrnEditPhoto[]>();
      const others: GrnEditPhoto[] = [];
      for (const photo of photos) {
        const { lineRef } = photo;
        const adder = lineRef === undefined ? undefined : rows.findLast(row => addedLinesOfRow(row).includes(lineRef));
        if (adder) ofAdder.set(adder.id, [...(ofAdder.get(adder.id) ?? []), photo]);
        else others.push(photo);
      }
      for (const [id, some] of ofAdder) inputs.push(photosInput(some, [], id, true));
      if (others.length > 0 || remove.length > 0) inputs.push(photosInput(others, remove, undefined, true));
    }
    const [first] = await enqueueAll(inputs, undefined, alsoInTx, { send: false });
    return first ?? null;
  };

  let result: SaveGrnEditResult | null = null;
  let current = body;
  let photoItem: { id: string; requestKey: string } | null = null;
  let endWait = (): void => undefined;
  const openWait = (id: string): void => {
    endWait = openSaveWait(id, QUICK_CHANGE_WAIT_MS + SAVE_WAIT_SAFETY_MS);
  };
  let takeOut: (() => Promise<boolean>) | null = null;
  try {
    if (body !== null && own?.row.state === 'saved' && own.row.attempts === 0) {
      const { row: earlier, body: old } = own;
      const merged = mergeGrnEdit(old, body);
      if (merged === null) {
        // Everything was undone before anything was sent: the change goes, in one step with the storing of this Save's photos. When
        // sending has begun the undo is a new change that waits for the item, as below (WH-387).
        try {
          if (hasPhotos) {
            const files: string[] = [];
            photoItem = await storePhotos(undefined, async tx => {
              const gone = await takeOutEditIn(tx, earlier, addedLinesOfRow);
              if (gone === null) throw new EditInUseError();
              files.push(...gone);
            });
            removePhotoFiles(files);
          } else if (!(await takeOutEdit(earlier, addedLinesOfRow))) throw new EditInUseError();
          current = null;
          result = { id: earlier.id, requestKey: earlier.request_key, merged: true, undone: true };
        } catch (error) {
          if (!(error instanceof EditInUseError)) throw error;
        }
      } else {
        // The earlier edit stays beside the joined one until all of this Save is stored, and as long as the form waits: until then
        // it can be put back, with the photos of a line that this Save took out.
        const joined = {
          ...merged,
          previous: { body: editToSend(old), what: earlier.what, photoItems: rows.filter(row => row.kind === 'photos' && row.depends_on === earlier.id).map(row => row.id) },
        };
        const files: string[] = [];
        openWait(earlier.id);
        const done = await mergeInto(earlier.id, () => joined, whatOf(meta.grnNumber, merged), async (tx, owner) => {
          files.push(...(await dropLinePhotosIn(tx, owner, earlier.id, linesTakenOut(old, joined))));
        });
        if (done) {
          removePhotoFiles(files);
          current = merged;
          result = { id: earlier.id, requestKey: earlier.request_key, merged: true };
          takeOut = () => mergeInto(earlier.id, () => old, earlier.what);
        } else {
          // Sending has begun: this Save is a new item below, and nobody waits for that one.
          endWait();
        }
      }
    }
    if (body !== null && result === null) {
      const id = Crypto.randomUUID();
      if (formWaits) openWait(id);
      const saved = await enqueue(
        {
          kind: 'grnEdit',
          body,
          ...(own ? { dependsOn: own.row.id } : {}),
          targetRef: { grnId, lotIds: lotIdsOf(body), number: meta.grnNumber },
          ...(meta.customer ? { customer: meta.customer } : {}),
          what: whatOf(meta.grnNumber, body),
        },
        { id, send: false }
      );
      result = { id: saved.id, requestKey: saved.requestKey, merged: false };
      takeOut = () => deleteUntriedItem(id);
    }
    if (hasPhotos && photoItem === null) photoItem = await storePhotos(result?.id);
  } catch (error) {
    // The form says that nothing was saved and holds all of it: the part that was stored goes, unless it is being sent already.
    try {
      if (takeOut && !(await takeOut())) logger.warn('A part of an edit that could not be saved is being sent already');
    } catch (failed) {
      logger.warn('A part of an edit that could not be saved stays on the phone', loggableError(failed));
    }
    endWait();
    throw error;
  }
  if (!formWaits && result?.merged && !result.undone) {
    // No form waits: the joined edits are one item from now on.
    await forgetEarlier(result.id);
    endWait();
  }
  void sendNow('saved');
  // The screens read the phone's own work from this snapshot: it holds the edit before the form closes onto the GRN.
  await refreshUnsent();
  logger.info(`Edit of a GRN saved on the phone with ${current ? changedFieldLabels(current).length : 0} changed fields`);
  // Photos only: the photos item is what was saved.
  if (result === null) return { id: photoItem?.id ?? '', requestKey: photoItem?.requestKey ?? '', merged: false };
  return photoItem === null ? result : { ...result, photoItemId: photoItem.id };
}

// Calls for one phone go one at a time, so two taps on Save are one item.
let chain: Promise<unknown> = Promise.resolve();

function saveInTurn(...args: Parameters<typeof save>): Promise<SaveGrnEditResult> {
  const run = chain.then(() => save(...args));
  chain = run.catch(() => undefined);
  return run;
}

/** Stores the edit on the phone. Throws when the file cannot be written (nothing is kept then). No form waits: a refusal is of the whole item. */
export function saveGrnEditOffline(grnId: string, body: GrnEditBody | null, photos: GrnEditPhoto[], meta: GrnEditMeta): Promise<SaveGrnEditResult> {
  return saveInTurn(grnId, body, photos, meta, false);
}

/** The body of a refused edit that still holds the waiting edit it was joined to, or null. */
function joinedEdit(row: ItemRow | null): (GrnEditBody & Required<Pick<GrnEditBody, 'previous'>>) | null {
  const body = row === null ? null : parse(row);
  return isGrnEditBody(body) && isEarlierEdit(body.previous) ? { ...body, previous: body.previous } : null;
}

/** The joined edits are one item from now on: a later refusal is of both, and the photos of a line the newer one took out go. */
async function settleJoined(id: string): Promise<void> {
  const row = await itemById(id);
  const joined = joinedEdit(row);
  if (row === null || joined === null) return;
  const alone = editToSend(joined);
  await rewriteEdit(row, alone, linesTakenOut(joined, alone));
}

/** `settleJoined`, kept as it is when it cannot be written. */
async function forgetEarlier(id: string): Promise<void> {
  try {
    await settleJoined(id);
  } catch (error) {
    logger.warn('A joined edit could not be settled', loggableError(error));
  }
}

/**
 * Copies the photos of a refused Save to where the form names them: the item's own files go with the item. False when one could not
 * be put back: the item then holds its last copy and is not deleted. Never throws.
 */
async function copyToForm(photos: readonly PhotoRow[], addressOf: (photo: PhotoRow, index: number) => string | undefined): Promise<boolean> {
  let all = true;
  for (const [index, photo] of photos.entries()) {
    try {
      // A file that is gone from the phone already cannot be lost with the item.
      if (!new File(photo.file).exists) continue;
      const address = addressOf(photo, index);
      if (address === undefined) throw new Error('The form has no place for the photo');
      if (!new File(address).exists) await copyWhole(photo.file, address);
    } catch (error) {
      all = false;
      logger.warn('A photo could not be put back in the form', loggableError(error));
    }
  }
  return all;
}

/** Copies a file to a place where none is. What a full phone left of a failed copy is removed: it would pass for the photo. */
async function copyWhole(from: string, to: string): Promise<void> {
  try {
    await new File(from).copy(new File(to));
  } catch (error) {
    removePhotoFile(to);
    throw error;
  }
}

/** The file an unfinished form keeps of a photo: `form-<the picked file's name>` in the unsent folder. */
function keptFormFile(photo: PhotoRow): string {
  const name = photo.file.slice(photo.file.lastIndexOf('/') + 1).replace(`${photo.client_photo_id}-`, '');
  return new File(unsentPhotoDirectory(), name.startsWith('form-') ? name : `form-${name}`).uri;
}

/**
 * A refused edit whose form was never told (the app was closed). Joined to an earlier one, it is taken back only when the newer
 * change is still in the unfinished form, photos included, where the person finds it; else both stay together, refused, and nothing
 * is lost. Throws when the phone's store cannot be read: the engine then keeps the item and asks again.
 */
async function settleLeftRefusal({ id, scope }: ItemRow): Promise<boolean> {
  // Read again: its form may have settled it since the pass read its rows.
  const row = await itemById(id);
  const joined = row?.state === 'refused' ? joinedEdit(row) : null;
  if (!joined) return false;
  const { previous } = joined;
  let inForm = await hasFormDraft(scope, 'grnEdit', joined.grnId);
  if (inForm) {
    const newer = (await itemsOfScope(scope)).filter(item => item.kind === 'photos' && item.depends_on === id && !previous.photoItems.includes(item.id));
    for (const item of newer) inForm = (await copyToForm(await photosOfItem(item.id), keptFormFile)) && inForm;
  }
  if (inForm) return reviveItem(id, previous.body, previous.what, previous.photoItems);
  await settleJoined(id);
  return false;
}

/**
 * Stores the edit and waits up to `QUICK_CHANGE_WAIT_MS` for the server's answer (Design DQ2). A refusal during the wait is
 * told at once and nothing is kept: the item and its photo item are removed (Product PQ9), or, when it was joined to an edit that
 * waited already, that edit waits again as it was (WH-714). The photos added go back to where the form names them.
 */
export async function saveGrnEditAndWait(grnId: string, body: GrnEditBody | null, photos: GrnEditPhoto[], meta: GrnEditMeta): Promise<SaveGrnEditWaitResult> {
  const saved = await saveInTurn(grnId, body, photos, meta, true);
  // Photos only: they go in the photo lane after the person has left the form; there is nothing to wait for.
  if (body === null || saved.undone) return { ...saved, outcome: 'later', reason: null };
  try {
    return await answerOf(saved, photos);
  } finally {
    // The refused item is gone (or the outcome handled): only now may the hand-over see this item.
    closeSaveWait(saved.id);
  }
}

/**
 * A refusal the open form is told of: only this Save is taken back. What cannot be put back stays refused, under unsent work, and
 * is never deleted: a joined item with both edits, and an item with a photo the form could not be given again.
 */
async function takeBack(saved: SaveGrnEditResult, photos: readonly GrnEditPhoto[]): Promise<void> {
  if (saved.photoItemId !== undefined && !(await copyToForm(await photosOfItem(saved.photoItemId), (_photo, index) => photos[index]?.file))) {
    if (saved.merged) await forgetEarlier(saved.id);
    return;
  }
  if (!saved.merged) {
    await deleteItem(saved.id);
    return;
  }
  const previous = joinedEdit(await itemById(saved.id))?.previous;
  if (!previous || !(await reviveItem(saved.id, previous.body, previous.what, previous.photoItems))) logger.warn('An earlier edit could not be put back; it stays refused');
}

async function answerOf(saved: SaveGrnEditResult, photos: readonly GrnEditPhoto[]): Promise<SaveGrnEditWaitResult> {
  const outcome = await waitForOutcome(saved.id, QUICK_CHANGE_WAIT_MS);
  if (outcome.kind !== 'refused') {
    // The form closes on "saved": from now on a refusal is of the whole item.
    if (saved.merged && outcome.kind === 'later') await forgetEarlier(saved.id);
    return { ...saved, outcome: outcome.kind, reason: null };
  }
  const row = loadedUnsentRows().find(each => each.id === saved.id);
  const kept = row?.result ? parseResult(row.result) : null;
  const code = refusalCodeOf(kept);
  const reason = row?.last_error ?? null;
  await takeBack(saved, photos).catch(error => logger.warn('A refused edit could not be taken back; it stays refused', loggableError(error)));
  // The server's whole refusal (its figures included) when the engine kept it, as `{ code, answer }`; the code and message otherwise.
  const answered = typeof kept === 'object' && kept !== null ? (kept as { answer?: unknown }).answer : undefined;
  const fields = typeof answered === 'object' && answered !== null ? (answered as Record<string, unknown>) : {};
  const reasonCode = typeof fields.reason === 'string' ? fields.reason : code;
  return { ...saved, outcome: 'refused', reason, answer: { ...fields, success: false, code, reason: reasonCode, error: reason, message: reason } };
}
