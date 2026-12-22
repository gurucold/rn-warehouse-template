/**
 * Sends the unsent work (WH-301, product/tech/app-offline-unsent-work.md sections 3 and 4).
 *
 * Own items only (the scope of the signed-in person), oldest first. The record lane sends one record at a time, strictly in
 * the order saved, and stops at one whose answer is in doubt; an item that waits for another is skipped and does not hold
 * the ones after it. The photo lane sends the waiting photos of records that are sent, up to four at a time, and never holds
 * the record lane; only a later edit of the same GRN waits for photos that were saved on their own before it (WH-719). Each item
 * keeps one request ID and one body for ever (`attempts > 0` freezes it), so every resend is the same request. An answer that never
 * came is asked about with `checkSubmission`; nothing else of that lane is sent meanwhile. Offline, a customer account and another
 * person's session send nothing.
 */
import { File } from 'expo-file-system';
import { isCopyOffline, subscribeCopyOffline, subscribeSyncRunEnd, syncNow } from '@/features/phone-copy/syncEngine';
import { businessDate } from '@/features/phone-copy/pgCompat';
import { ROLE_RECHECK_BACKOFF_MS } from '@/config/roleRecheck';
import { onSessionChange } from '@/config/sessionLifecycle';
import { registerSessionScoped } from '@/config/sessionScopedRegistry';
import { getSessionCacheScope } from '@/utils/cacheManager';
import { checkSubmission, isAbortError, isLostAnswer } from '@/utils/lostAnswer';
import { createLogger, loggableError } from '@/utils/logger';
import { handOverRefused } from '@/features/holding/handOver';
import { formatIdentifier } from '@/i18n';
import { answerCodeOf } from './refusalAnswer';
import { isClashDraftAnswer, keepDraftsInTime, markSentWithDraft, toDraft } from './clashDrafts';
import { photosRemovedBy, photosWhat } from './photosWhat';
import { SAVE_WAIT_MS, saveWaitLeft } from './saveWait';
import { recordActivity } from './syncActivity';
import { getSendKind, type SendContext, type SendKind, type SendOutcome } from './sendKinds';
import { hasCapability } from '@/config/facilityCapabilities';
import { getUnsentDb, unsentFileExists } from './unsentDb';
import { cannotSendUnsent } from './unsentRole';
import {
  itemById,
  itemsOfScope,
  markPhoto,
  markSending,
  photosOf,
  refuseWithParent,
  removePhotoFile,
  setLastSentAt,
  sweepSentRows,
  updateItem,
  type ItemRow,
} from './unsentRows';

const logger = createLogger('[unsent-send]');

export type SendTrigger = 'open' | 'foreground' | 'reconnect' | 'saved' | 'send-now' | 'sync' | 'retry-timer' | 'doubt-settled';

/** Photo items sent at once (the same number as the GRN photo upload, `GRN_PHOTO_UPLOAD_CONCURRENCY`). */
const PHOTO_LANE_SLOTS = 4;

const engine = {
  running: null as Promise<void> | null,
  again: false,
  retryTimer: null as ReturnType<typeof setTimeout> | null,
  /** When the pending retry timer fires (Date.now() ms); null while none waits. */
  retryDue: null as number | null,
  retryStep: 0,
  started: false,
  /** An item was sent, or the server accepted another change of a pass, since the last sync was asked for. */
  sentAny: false,
  /** Items being sent now, or whose answer is being asked about. */
  active: new Set<string>(),
  /**
   * Items whose lost-answer check failed with an error (WH-420), or on which the phone's store failed (WH-421): none is
   * sent, handed over or asked about again before its wait is over.
   */
  held: new Map<string, { failures: number; wait: number; until: number }>(),
  /** Aborts the questions about a lost answer when the session ends. */
  abort: new AbortController(),
};

const textOf = (error: unknown): string => {
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null) {
    const { message } = error as { message?: unknown };
    if (typeof message === 'string') return message;
  }
  return '';
};
const fieldOf = (error: unknown, name: 'status' | 'code'): unknown =>
  typeof error === 'object' && error !== null ? (error as Record<string, unknown>)[name] : undefined;

/**
 * What an answer means (contract section 4). `result` is the RPC's answer, `error` what the call failed with. A lost answer
 * is asked about; a refusal ends the item; "transient" says the request never ran and is sent again; "stop" ends the pass.
 */
export function classify(result: unknown, error: unknown): SendOutcome {
  if (error !== null && error !== undefined && error !== false) {
    const status = fieldOf(error, 'status');
    const code = fieldOf(error, 'code');
    const text = textOf(error);
    if (status === 401 || /Session changed/i.test(text)) return { kind: 'stop' };
    // Nothing ran: a held write that was given up, too many requests, the server being upgraded.
    if (status === 429 || code === '429' || code === 'upgrading' || /identity verification required/i.test(text)) return { kind: 'transient' };
    if (isLostAnswer(error)) return { kind: 'lost' };
    const codeText = typeof code === 'string' ? code : '';
    const answered = typeof status === 'number' && status >= 400 && status < 500;
    if ((codeText !== '' && codeText !== 'NETWORK' && codeText !== 'TIMEOUT') || answered) {
      return { kind: 'refused', reason: text, ...(codeText ? { code: codeText } : {}) };
    }
    return { kind: 'transient' };
  }
  if (typeof result === 'object' && result !== null) {
    const answer = result as { success?: unknown; error?: unknown; message?: unknown };
    if (answer.success === true) return { kind: 'sent', result };
    if (answer.success === false) {
      const reason = typeof answer.error === 'string' ? answer.error : typeof answer.message === 'string' ? answer.message : '';
      // The code by the one rule (`reason`, else `error_code` unless WH409, else `code`), and the whole answer kept with it.
      const code = answerCodeOf(result);
      return { kind: 'refused', reason, ...(code ? { code } : {}), answer: result };
    }
  }
  // An answer with nothing readable in it: the request may have been applied.
  return { kind: 'lost' };
}

const parse = (text: string | null): unknown => (text === null ? null : (JSON.parse(text) as unknown));

interface Pass {
  scope: string;
  /** The signal of the session the pass started in: nothing is started or written once it is aborted (WH-413). */
  signal: AbortSignal;
  transient: boolean;
  stop: boolean;
  tasks: Set<Promise<void>>;
  /** A photo item ended since the record lane last looked: an edit that waited for it may go now (WH-719). */
  photosEnded: boolean;
  /** Look again after this many ms: a form is still waiting for the answer of a record (WH-304). */
  deferMs: number | null;
}

/**
 * What a pass calls when the server accepted a change of its own that is not a sent item (a hand-over, some photos of an
 * item): its requests are quiet, so the pass asks for the sync at its end (WH-393). Nothing once its session ended.
 */
const writeNoteFor = (signal: AbortSignal) => (): void => {
  if (!signal.aborted) engine.sentAny = true;
};

/**
 * Makes a clash draft of each refused new GRN its form no longer waits for (WH-693): one a form waited for and then left (its
 * wait ended before it read the refusal), or one whose first try at the draft failed. Runs once a pass has sent what it could,
 * before its last hand-over; the hand-over itself never takes one (`handOverRefused`). A failure holds the item: it waits like
 * a failed store write, then is tried again.
 */
async function settleClashDrafts(pass: Pass): Promise<void> {
  if (pass.stop) return;
  for (const row of await itemsOfScope(pass.scope)) {
    if (pass.signal.aborted) return;
    if (isUnmarkedNumberRow(row) && saveWaitLeft(row.id) === 0) {
      try {
        await resendWithMarker(row);
        // Sent by the next pass, with the marker: the form's wait is over.
        deferPass(pass, 0);
      } catch (error) {
        logger.warn('A refused GRN could not be queued again', loggableError(error));
        holdItem(row.id, pass.signal);
      }
      continue;
    }
    const answer = keptAnswerOf(row);
    if (!isClashRow(row) || !isClashDraftAnswer(answer) || waits(pass, row.id)) continue;
    const left = formWaitLeft(row);
    if (left > 0) {
      deferPass(pass, left);
      continue;
    }
    try {
      await toDraft(row, answer);
    } catch (error) {
      logger.warn('A refused GRN could not be kept as a draft', loggableError(error));
      holdItem(row.id, pass.signal);
    }
  }
}

/**
 * Lets the kind of each item settle what was left undone, before the item can be sent or handed over: takes out one with nothing
 * to send (WH-719), and settles a refused one whose form was never told (WH-714). An item a form still waits for is left to that
 * form; a failure of the phone's store holds the item, so it is neither sent nor handed over.
 */
async function settleLeftItems(pass: Pass): Promise<void> {
  for (const row of await itemsOfScope(pass.scope)) {
    if (pass.signal.aborted) return;
    const refused = row.state === 'refused';
    const kind = (refused || row.state === 'saved') && (row.held_id ?? null) === null ? getSendKind(row.kind) : undefined;
    const settles = kind?.dropEmpty !== undefined || (refused && kind?.settleRefused !== undefined);
    // The hand-over defers the pass for a form that still waits.
    if (!settles || saveWaitLeft(row.id) > 0 || waits(pass, row.id)) continue;
    try {
      const again = (await kind?.dropEmpty?.(row)) === true || (refused && (await kind?.settleRefused?.(row)) === true);
      if (again) deferPass(pass, 0);
    } catch (error) {
      logger.warn('An item could not be settled', loggableError(error));
      holdItem(row.id, pass.signal);
    }
  }
}

/** Hands the refused items to the server's holding list (WH-304); a feature that is off hands over nothing. */
async function handOver(pass: Pass): Promise<void> {
  if (pass.stop) return;
  await settleLeftItems(pass);
  const handed = await handOverRefused(pass.scope, pass.signal, {
    quietWrite: true,
    onWrite: writeNoteFor(pass.signal),
    isHeld: id => waits(pass, id),
    onStoreFailure: id => holdItem(id, pass.signal),
    onStored: id => engine.held.delete(id),
  });
  if (handed.stop) pass.stop = true;
  if (handed.transient) pass.transient = true;
  if (handed.deferMs !== null) pass.deferMs = pass.deferMs === null ? handed.deferMs : Math.min(pass.deferMs, handed.deferMs);
}

/** Whether an item may go now: its dependency is sent (`ready`), is not sent yet (`wait`), or ended in a refusal (`refused`). */
function settle(row: ItemRow, byId: Map<string, ItemRow>): 'ready' | 'wait' | 'refused' {
  if (row.depends_on === null) return 'ready';
  const dependency = byId.get(row.depends_on);
  if (!dependency) return 'refused';
  if (dependency.state === 'sent') return 'ready';
  // What follows an item the server holds (WH-304) is handed over after it, never sent past it.
  return dependency.state === 'refused' || dependency.state === 'held' ? 'refused' : 'wait';
}

const resolvedFor = (row: ItemRow, byId: Map<string, ItemRow>): Record<string, unknown> => {
  const dependency = row.depends_on === null ? undefined : byId.get(row.depends_on);
  return dependency && row.depends_on ? { [row.depends_on]: parse(dependency.result) } : {};
};

function fileExists(uri: string): boolean {
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

async function markMissingPhotos(row: ItemRow): Promise<void> {
  for (const photo of await photosOf(row.id)) {
    if (!photo.done && !photo.missing && !fileExists(photo.file)) await markPhoto(row.id, photo.client_photo_id, { missing: 1 });
  }
}

/**
 * The reason kept on an item that goes with the refused item it depends on (Product's ruling, WH-301): the reason
 * exactly `dependsOnRefused` (the id of the item it follows stays in `depends_on`), never the refused item's own reason.
 */
export const DEPENDS_ON_REFUSED = 'dependsOnRefused';

/** What a refused item keeps, as `{ code, answer }`: the code when the kind found one and the server's whole answer. */
function refusalResult(outcome: Extract<SendOutcome, { kind: 'refused' }>): string | null {
  const { code, answer, noDraftMarker } = outcome;
  if (!code && answer === undefined) return null;
  return JSON.stringify({ ...(code ? { code } : {}), ...(answer !== undefined ? { answer } : {}), ...(noDraftMarker ? { noDraftMarker } : {}) });
}

/**
 * How long a form may still be waiting for this record's answer (WH-161: its Save wait, or the first 8 s after a form saved it):
 * a refusal then goes back to that form as today (WH-693, Product Q5), never to a draft.
 */
export function formWaitLeft(row: ItemRow): number {
  const byRow = (row.form_row ?? null) !== null ? SAVE_WAIT_MS - (Date.now() - row.recorded_at) : 0;
  return Math.max(0, byRow, saveWaitLeft(row.id));
}

const isFields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The server's whole answer kept with a refused item, or null. */
function keptAnswerOf(row: ItemRow): unknown {
  try {
    const kept = parse(row.result);
    return isFields(kept) ? kept.answer : null;
  } catch {
    return null;
  }
}

/**
 * A new GRN refused for its number while a form waited for it, sent without the draft marker (WH-693, Product Q5), which no
 * form took back (its wait closed first). It is sent again with the marker, never handed to the holding list.
 */
export function isUnmarkedNumberRow(row: ItemRow): boolean {
  if (row.kind !== 'newGrn' || row.state !== 'refused' || (row.held_id ?? null) !== null) return false;
  try {
    const kept = parse(row.result);
    return isFields(kept) && kept.noDraftMarker === true && answerCodeOf(kept.answer) === 'NUMBER_TAKEN';
  } catch {
    return false;
  }
}

/**
 * Puts an unmarked number refusal back in the queue with its own request key (the server kept nothing of it), with the items
 * that were refused only because it was, in one step.
 */
async function resendWithMarker(row: ItemRow): Promise<void> {
  const db = await getUnsentDb();
  await db.transaction(async tx => {
    const done = await tx.run('UPDATE items SET state = ?, last_error = NULL, result = NULL WHERE id = ? AND scope = ? AND state = ?', ['saved', row.id, row.scope, 'refused']);
    if (done.changes === 0) return;
    let next = [row.id];
    while (next.length > 0) {
      const found: string[] = [];
      for (const parent of next) {
        const rows = await tx.all<{ id: string }>('SELECT id FROM items WHERE scope = ? AND depends_on = ? AND state = ? AND last_error = ?', [row.scope, parent, 'refused', DEPENDS_ON_REFUSED]);
        for (const dependant of rows) {
          await tx.run('UPDATE items SET state = ?, last_error = NULL WHERE id = ?', ['saved', dependant.id]);
          found.push(dependant.id);
        }
      }
      next = found;
    }
  });
}

/**
 * A quick change of a lot of the person's own new GRN that was refused for its number (WH-693, spec criterion 16): it goes with
 * the draft when the draft is made, so it is never sent alone or handed to the holding list meanwhile.
 */
export function followsClashGrn(row: ItemRow, rows: readonly ItemRow[]): boolean {
  if (row.kind !== 'lotChange') return false;
  let grnId: unknown;
  try {
    const body = parse(row.body);
    grnId = isFields(body) ? body.grnId : undefined;
  } catch {
    return false;
  }
  if (typeof grnId !== 'string') return false;
  return rows.some(other => {
    if (other.scope !== row.scope || !(isClashRow(other) || isUnmarkedNumberRow(other))) return false;
    try {
      const body = parse(other.body);
      return isFields(body) && body.localId === grnId;
    } catch {
      return false;
    }
  });
}

/**
 * Whether an item not tried yet goes after photos that were saved on their own before it for the same GRN (WH-719): a later edit,
 * and photos taken off later (the server keeps a GRN's last photo). Photos of an edit hold nothing back, and neither do photos that
 * were refused or whose kind is not loaded.
 */
function waitsForPhotos(row: ItemRow, rows: readonly ItemRow[]): boolean {
  if (row.state !== 'saved') return false;
  if (row.kind !== 'grnEdit' && !(row.kind === 'photos' && takesPhotosOff(row))) return false;
  const grnId = targetGrnOf(row);
  if (grnId === null || !getSendKind('photos')) return false;
  return rows.some(
    other => other.seq < row.seq && other.kind === 'photos' && (other.state === 'saved' || other.state === 'sending') && isPhotosOnly(other) && targetGrnOf(other) === grnId
  );
}

/**
 * Whether photos saved on their own still wait for an edit of the same GRN that was saved before them (WH-719). For the order only:
 * once that edit is sent, refused or gone they go, unless they are of a line it adds (`depends_on` then names it).
 */
function waitsForEdit(row: ItemRow, rows: readonly ItemRow[]): boolean {
  if (row.state !== 'saved' || row.kind !== 'photos' || !isPhotosOnly(row)) return false;
  const grnId = targetGrnOf(row);
  if (grnId === null) return false;
  return rows.some(other => other.seq < row.seq && other.kind === 'grnEdit' && (other.state === 'saved' || other.state === 'sending' || other.state === 'waiting') && targetGrnOf(other) === grnId);
}

/** A new GRN refused for its number with the server's `draft: true` (WH-693): it becomes a clash draft, never a held item. */
export function isClashRow(row: ItemRow): boolean {
  return row.kind === 'newGrn' && row.state === 'refused' && (row.held_id ?? null) === null && isClashDraftAnswer(keptAnswerOf(row));
}

/** The server's id of the GRN an item was made to, from its target (a new GRN's target is its id on this phone: none). */
function targetGrnOf(row: ItemRow): string | null {
  if (row.kind === 'newGrn' || row.target_ref === null) return null;
  try {
    const target = parse(row.target_ref);
    return isFields(target) && typeof target.grnId === 'string' && target.grnId !== '' ? target.grnId : null;
  } catch {
    return null;
  }
}

/** Whether a photos item is a Save of its own, with no edit it belongs to (its target says so). */
function isPhotosOnly(row: ItemRow): boolean {
  try {
    const target = parse(row.target_ref);
    return isFields(target) && target.photosOnly === true;
  } catch {
    return false;
  }
}

/** Whether a photos item takes photos off its GRN. */
function takesPhotosOff(row: ItemRow): boolean {
  try {
    const body = parse(row.body);
    return isFields(body) && Array.isArray(body.remove) && body.remove.length > 0;
  } catch {
    return false;
  }
}

/** The first refused request key of the clash draft a new GRN was resent from (WH-693), or null. */
function replacesKeyOf(row: ItemRow): string | null {
  let body: unknown = null;
  try {
    body = row.kind === 'newGrn' ? parse(row.body) : null;
  } catch {
    // An unreadable body was refused before it was sent: no draft.
  }
  const args = isFields(body) && isFields(body.args) ? body.args : {};
  return typeof args.p_replaces_request_key === 'string' && args.p_replaces_request_key !== '' ? args.p_replaces_request_key : null;
}

/** The number of the GRN an item is about, from its target; null when it has none yet. */
function targetNumberOf(row: ItemRow): string | null {
  try {
    const target = parse(row.target_ref);
    return isFields(target) && typeof target.number === 'string' && target.number !== '' ? target.number : null;
  } catch {
    return null;
  }
}

/**
 * The words of a sent item's activity entry. Photos are named as the unsent list names them, from the item itself: how many were
 * added and removed (WH-781), and for photos saved with a new GRN the number the server gave it once that GRN is sent (WH-693,
 * Design). Anything else keeps its words.
 */
async function sentWhatOf(row: ItemRow, photoCount: number): Promise<string> {
  if (row.kind !== 'photos') return row.what;
  const known = targetNumberOf(row);
  if (known !== null) return photosWhat(photoCount, photosRemovedBy(row.body), formatIdentifier(known));
  if (row.depends_on === null || photoCount === 0) return row.what;
  const parent = await itemById(row.depends_on);
  if (parent?.kind !== 'newGrn' || parent.state !== 'sent') return row.what;
  let result: unknown;
  try {
    result = parse(parent.result);
  } catch {
    return row.what;
  }
  const number = isFields(result) && typeof result.gr_no === 'string' && result.gr_no !== '' ? result.gr_no : null;
  return number === null ? row.what : photosWhat(photoCount, 0, formatIdentifier(number));
}

/**
 * What a sent item's activity entry says: a resent clash draft is "Draft sent", anything else "Sent" (WH-693, Design 2.4). An item
 * sent with a photo file missing on the phone keeps that fact with its entry (`photoMissing`, Design 12), so the sentence stays
 * after the item is gone.
 */
async function noteSent(row: ItemRow, result: unknown, photoMissing: boolean, photoCount: number): Promise<void> {
  const replaces = replacesKeyOf(row);
  const number = isFields(result) && typeof result.gr_no === 'string' ? result.gr_no : null;
  // The record a tap on the entry opens (Design 2.4): the GRN the server saved, else the one the change was made to.
  const grnId = isFields(result) && typeof result.grn_id === 'string' && result.grn_id !== '' ? result.grn_id : targetGrnOf(row);
  const details = { ...(grnId === null ? {} : { grnId }), ...(photoMissing ? { photoMissing: true } : {}) };
  await recordActivity({
    ...(Object.keys(details).length === 0 ? {} : { details }),
    scope: row.scope,
    event: replaces === null ? 'sent' : 'draftSent',
    itemKind: row.kind,
    what: await sentWhatOf(row, photoCount),
    customer: row.customer,
    number,
    draftKey: replaces,
  });
}

/** The outcome of one send, written to the item. */
async function apply(row: ItemRow, outcome: SendOutcome, before: ItemRow): Promise<void> {
  switch (outcome.kind) {
    case 'sent': {
      engine.sentAny = true;
      await getSendKind(row.kind)?.beforeSent?.(row);
      await setLastSentAt(Date.now()).catch(error => logger.warn('The time of the last send was not kept', loggableError(error)));
      // A resent clash draft's GRN was accepted: only now does the draft go, in the same step as the item (WH-693, spec step 15).
      await markSentWithDraft(row.id, row.scope, { result: JSON.stringify(outcome.result ?? null), sentDay: businessDate(Date.now()) }, replacesKeyOf(row));
      const photos = await photosOf(row.id);
      for (const photo of photos) removePhotoFile(photo.file);
      await noteSent(row, outcome.result, photos.some(photo => photo.missing === 1), photos.length);
      return;
    }
    case 'refused':
      // WH-693: refused for its number and no form waits for it: a clash draft, in one step. A draft that cannot be made now
      // changes nothing; the item is kept refused below, and the next hand-over makes the draft (never the holding list).
      if (row.kind === 'newGrn' && isClashDraftAnswer(outcome.answer) && formWaitLeft(row) === 0) {
        try {
          await toDraft(row, outcome.answer);
          return;
        } catch (error) {
          logger.warn('A refused GRN could not be kept as a draft yet', loggableError(error));
        }
      }
      await updateItem(row.id, { state: 'refused', last_error: outcome.reason, result: refusalResult(outcome) });
      return;
    case 'transient':
    case 'stop':
      // The request never ran: back to what it was, and mergeable again if it had not been tried.
      // A resend of a lost answer (`before` is already `sending`) keeps its new time: the next question waits from it (WH-413).
      await updateItem(row.id, {
        state: before.state,
        attempts: before.attempts,
        first_sent_at: before.first_sent_at,
        ...(before.state === 'sending' ? {} : { last_sent_at: before.last_sent_at }),
      });
      return;
    case 'lost':
      return;
  }
}

/**
 * Marks an attempt before the request leaves (a kill in flight must find it) and sends it; `changed` when the item is no longer as
 * `row` was read: nothing was marked or sent, and the caller reads it again (WH-725). Once `signal` (the session's) is
 * aborted nothing is started or written for that session: the outcome is `stop` and the item is left as it is (WH-413).
 */
async function sendOnce(
  row: ItemRow,
  kind: SendKind,
  byId: Map<string, ItemRow>,
  signal: AbortSignal,
  noteStoreFailure: () => void
): Promise<SendOutcome | { kind: 'changed' }> {
  const before = row;
  if (signal.aborted) return { kind: 'stop' };
  await markMissingPhotos(row);
  if (signal.aborted) return { kind: 'stop' };
  if (!(await markSending(row, Date.now()))) return { kind: 'changed' };
  if (signal.aborted) return { kind: 'stop' };
  const context: SendContext = {
    itemId: row.id,
    requestKey: row.request_key,
    resolved: resolvedFor(row, byId),
    noteWrite: writeNoteFor(signal),
    noteStoreFailure,
  };
  let outcome: SendOutcome;
  try {
    outcome = await (kind as { send(body: unknown, ctx: SendContext): Promise<SendOutcome> }).send(JSON.parse(row.body) as unknown, context);
  } catch (error) {
    outcome = classify(null, error);
  }
  // The answer came after the session ended: the store it would be written to belongs to that session.
  if (signal.aborted) return { kind: 'stop' };
  await apply(row, outcome, before);
  return outcome;
}

/** The pass is to be looked at again after `ms`; the shortest wait counts. */
function deferPass(pass: Pass, ms: number): void {
  pass.deferMs = pass.deferMs === null ? ms : Math.min(pass.deferMs, ms);
}

/** What is left of an item's wait after a failed check; 0 when there is none, or the phone clock was set back. */
function heldFor(id: string): number {
  const held = engine.held.get(id);
  if (!held) return 0;
  const left = held.until - Date.now();
  return left > 0 && left <= held.wait ? left : 0;
}

/** True while the item waits; the pass then looks again when the wait is over. */
function waits(pass: Pass, id: string): boolean {
  const left = heldFor(id);
  if (left > 0) deferPass(pass, left);
  return left > 0;
}

/** Holds an item on which the phone's store failed (WH-421); nothing once its session ended. */
function holdItem(id: string, signal: AbortSignal): void {
  if (!signal.aborted) holdDoubt(id, engine.abort);
}

/** A failed check or store write waits like any other retry, longer each time, then the retry timer looks again. */
function holdDoubt(id: string, abort: AbortController): void {
  const failures = engine.held.get(id)?.failures ?? 0;
  const wait = ROLE_RECHECK_BACKOFF_MS[Math.min(failures, ROLE_RECHECK_BACKOFF_MS.length - 1)];
  engine.held.set(id, { failures: failures + 1, wait, until: Date.now() + wait });
  armRetry(abort, wait);
}

/** Asks what became of a request whose answer was lost; sends the identical request once more when the server never had it. */
async function resolveDoubt(id: string, byId: () => Promise<Map<string, ItemRow>>): Promise<void> {
  const abort = engine.abort;
  const { signal } = abort;
  let failed = false;
  try {
    for (;;) {
      const row = await itemById(id);
      if (row?.state !== 'sending') return;
      const kind = getSendKind(row.kind);
      if (!kind) return;
      const answer = await checkSubmission(row.request_key, row.last_sent_at ?? Date.now(), signal);
      if (answer.found) {
        const outcome = kind.outcomeOf ? kind.outcomeOf(answer.response) : classify(answer.response, null);
        if (outcome.kind === 'sent' || outcome.kind === 'refused') {
          if (!signal.aborted) await apply(row, outcome, row);
          return;
        }
      }
      if (signal.aborted) return;
      const outcome = await sendOnce(row, kind, await byId(), signal, () => {
        failed = true;
      });
      // The kind could not record on the phone what the server accepted: nothing more until the wait is over (WH-421).
      if (failed) return;
      if (outcome.kind === 'sent' || outcome.kind === 'refused') return;
      if (outcome.kind === 'stop') return;
      // Lost again, or the request did not leave: ask again (each round waits at least 10 s after the send).
    }
  } catch (error) {
    failed = true;
    if (!isAbortError(error)) logger.warn('A lost answer could not be settled', loggableError(error));
  } finally {
    engine.active.delete(id);
    // A session that ended starts nothing (WH-413); a new one has its own triggers. After an error nothing starts at once:
    // the phone's store may keep failing (WH-420).
    if (!signal.aborted) {
      if (failed) holdDoubt(id, abort);
      else {
        engine.held.delete(id);
        void sendNow('doubt-settled');
      }
    }
  }
}

const rowsById = async (scope: string): Promise<Map<string, ItemRow>> => new Map((await itemsOfScope(scope)).map(row => [row.id, row]));

/** Sends one item that is `saved` (or takes up the question about one that is `sending`). False ends the lane. */
async function handle(row: ItemRow, pass: Pass, byId: Map<string, ItemRow>): Promise<boolean> {
  const kind = getSendKind(row.kind);
  if (!kind) return false;
  // A held record ends its lane: nothing saved after it goes ahead of it.
  if (waits(pass, row.id)) return false;
  if (row.state === 'sending') {
    if (!engine.active.has(row.id)) {
      engine.active.add(row.id);
      void resolveDoubt(row.id, () => rowsById(pass.scope));
    }
    return false;
  }
  if (engine.active.has(row.id)) return false;
  // Taken before the first wait: two looks at the photo lane at the same time must not both send the item.
  engine.active.add(row.id);
  let outcome: Awaited<ReturnType<typeof sendOnce>>;
  let storeFailed = false;
  try {
    // Still the same person, and still connected: the answer to either may have changed while an earlier item was sent.
    if (isCopyOffline() || (await getSessionCacheScope()) !== pass.scope) {
      pass.stop = true;
      return false;
    }
    try {
      outcome = await sendOnce(row, kind, byId, pass.signal, () => {
        storeFailed = true;
      });
    } catch (error) {
      // The kind's own errors are outcomes: what throws here is the phone's store.
      storeFailed = true;
      throw error;
    }
  } finally {
    engine.active.delete(row.id);
    // The store may keep failing, and a write the server accepted asks for a sync whose end starts a pass (WH-421).
    if (storeFailed) holdItem(row.id, pass.signal);
  }
  // A lost answer keeps the count: the question about it clears or lengthens the wait.
  if (!storeFailed && outcome.kind !== 'lost') engine.held.delete(row.id);
  switch (outcome.kind) {
    case 'sent':
    case 'refused':
      return true;
    case 'changed':
      // Not sent: a change was joined to it, or it was taken out, since the lane read it. The lane reads the items again (WH-725).
      return true;
    case 'transient':
      pass.transient = true;
      return false;
    case 'stop':
      pass.stop = true;
      return false;
    case 'lost':
      // A held item is asked about by the pass that follows its wait.
      if (!storeFailed) {
        engine.active.add(row.id);
        void resolveDoubt(row.id, () => rowsById(pass.scope));
      }
      return false;
  }
}

/** Starts the waiting photos whose record is sent, up to the slots free. */
async function pumpPhotos(pass: Pass): Promise<void> {
  if (pass.stop) return;
  const rows = await itemsOfScope(pass.scope);
  const byId = new Map(rows.map(row => [row.id, row]));
  for (const row of rows) {
    if (pass.stop || pass.tasks.size >= PHOTO_LANE_SLOTS) return;
    if (row.state !== 'saved' && row.state !== 'sending') continue;
    if (getSendKind(row.kind)?.lane !== 'photo' || engine.active.has(row.id)) continue;
    const verdict = settle(row, byId);
    if (verdict === 'refused') {
      await refuseWithParent(row.id, DEPENDS_ON_REFUSED);
      continue;
    }
    if (verdict === 'wait' || waitsForEdit(row, rows) || waitsForPhotos(row, rows)) continue;
    // A held item gets no task: a task that ends at once would start the next look at once (WH-420).
    if (waits(pass, row.id)) continue;
    const task = handle(row, pass, byId)
      .then(() => undefined)
      .catch(error => {
        // The item may be as it was: it waits for the retry timer, not for the look that follows this task (WH-420).
        pass.transient = true;
        logger.warn('A photo item failed', loggableError(error));
      })
      .finally(() => {
        pass.tasks.delete(task);
        pass.photosEnded = true;
        // A transient answer waits for the next trigger; trying again here would loop.
        if (!pass.transient) void pumpPhotos(pass);
      });
    pass.tasks.add(task);
  }
}

/** The next record to send: a row, `null` when nothing is left, `'again'` after a dependant was refused (read the list again). */
async function nextRecord(pass: Pass): Promise<{ row: ItemRow; byId: Map<string, ItemRow> } | null | 'again'> {
  const rows = await itemsOfScope(pass.scope);
  const byId = new Map(rows.map(row => [row.id, row]));
  // The GRNs with an edit that waits for photos: what was saved for the GRN after that edit stays behind it.
  const behindPhotos = new Set<string>();
  for (const row of rows) {
    if (row.state !== 'saved' && row.state !== 'sending') continue;
    const kind = getSendKind(row.kind);
    if (!kind) {
      // Not sent and not thrown away: it waits, shown in the unsent list. What depends on it waits with it (`settle`); the
      // others go on, as past an item that waits for another (WH-693: a kind not loaded at a cold start stopped them all).
      logger.warn('An item of an unknown kind is waiting; it is skipped', { kind: row.kind });
      continue;
    }
    if (kind.lane !== 'record') continue;
    // A change of a GRN that is becoming a clash draft waits for the draft, which takes it (WH-693).
    if (followsClashGrn(row, rows)) continue;
    const verdict = settle(row, byId);
    if (verdict === 'refused') {
      // A dependant goes with what it depended on (contract section 3).
      await refuseWithParent(row.id, DEPENDS_ON_REFUSED);
      return 'again';
    }
    const grnId = targetGrnOf(row);
    if (grnId !== null && (behindPhotos.has(grnId) || (verdict === 'ready' && waitsForPhotos(row, rows)))) {
      behindPhotos.add(grnId);
      continue;
    }
    if (verdict === 'ready') return { row, byId };
  }
  return null;
}

async function recordLane(pass: Pass): Promise<void> {
  while (!pass.stop) {
    const next = await nextRecord(pass);
    if (next === 'again') continue;
    if (next === null) return;
    if (!(await handle(next.row, pass, next.byId))) return;
    await pumpPhotos(pass);
  }
}

/** Drops a waiting retry and its back-off: a retry belongs to the session that armed it. */
function clearRetry(): void {
  if (engine.retryTimer) {
    clearTimeout(engine.retryTimer);
    engine.retryTimer = null;
  }
  engine.retryDue = null;
  engine.retryStep = 0;
  engine.held.clear();
}

/** Arms a retry for the session `abort` belongs to; the timer looks again at that session before it sends. */
function armRetry(abort: AbortController, wait: number): void {
  // One retry timer, at the earliest due time: a later, longer wait never pushes back a retry that is due sooner. Held items
  // are still protected by their own wait (an early pass defers them).
  const due = Date.now() + wait;
  if (engine.retryTimer) {
    if (engine.retryDue !== null && engine.retryDue <= due) return;
    clearTimeout(engine.retryTimer);
  }
  const timer = setTimeout(() => {
    if (engine.retryTimer === timer) {
      engine.retryTimer = null;
      engine.retryDue = null;
    }
    if (engine.abort !== abort || abort.signal.aborted) return;
    void sendNow('retry-timer');
  }, wait);
  // Under Node (tests) a waiting retry must not keep the process alive.
  (timer as { unref?: () => void }).unref?.();
  engine.retryTimer = timer;
  engine.retryDue = due;
}

/**
 * True when the pass ended clean: a trigger that arrived meanwhile may be answered with one more look. 'session-changed'
 * when the session changed while the pass ran: it armed nothing, and a trigger that joined it still gets a pass (WH-406).
 */
async function onePass(): Promise<boolean | 'session-changed'> {
  if (engine.retryTimer) {
    clearTimeout(engine.retryTimer);
    engine.retryTimer = null;
    engine.retryDue = null;
  }
  // The session this pass starts in: a session change replaces `engine.abort`, so a pass that ended in another one arms nothing.
  const sessionAbort = engine.abort;
  if (isCopyOffline() || cannotSendUnsent()) return false;
  if (!hasCapability('sync') && unsentFileExists() === false) return false;
  const scope = await getSessionCacheScope();
  if (!scope) return false;
  try {
    await getUnsentDb();
  } catch {
    return false;
  }
  await sweepSentRows(businessDate(Date.now()));
  const pass: Pass = { scope, signal: sessionAbort.signal, transient: false, stop: false, tasks: new Set(), photosEnded: false, deferMs: null };
  // Refused items go to the server's holding list at the start of a pass (a hand-over that failed is tried again) and at its end.
  await handOver(pass);
  await pumpPhotos(pass);
  do {
    pass.photosEnded = false;
    await recordLane(pass);
    await pumpPhotos(pass);
    while (pass.tasks.size > 0) await Promise.all([...pass.tasks]);
  } while (pass.photosEnded && !pass.transient && !pass.stop);
  await settleClashDrafts(pass);
  if (!pass.transient && !pass.stop) await handOver(pass);
  const sameSession = engine.abort === sessionAbort && !sessionAbort.signal.aborted;
  if (!sameSession) return 'session-changed';
  if (pass.deferMs !== null && !pass.transient && !pass.stop) {
    // A form is still waiting for its record's answer: look again when that wait is over.
    armRetry(sessionAbort, pass.deferMs + 50);
  }
  if (pass.transient && !pass.stop) {
    const wait = ROLE_RECHECK_BACKOFF_MS[Math.min(engine.retryStep, ROLE_RECHECK_BACKOFF_MS.length - 1)];
    engine.retryStep += 1;
    armRetry(sessionAbort, wait);
  } else {
    engine.retryStep = 0;
  }
  return !pass.transient && !pass.stop;
}

// The unsent-only bar says "Sending…" only while a pass runs. Session state: `sendingShown` is reset on a session or server
// change and the subscribers are told; the subscriber set holds components (not session data), so it is kept.
const sendingListeners = new Set<() => void>();
let sendingShown = false;
export const isSendingUnsent = (): boolean => sendingShown;
export const subscribeSendingUnsent = (listener: () => void): (() => void) => {
  sendingListeners.add(listener);
  return () => {
    sendingListeners.delete(listener);
  };
};
const tellSending = (): void => {
  for (const listener of [...sendingListeners]) listener();
};
registerSessionScoped('unsent-sending-flag', () => {
  clearRetry();
  sendingShown = false;
  tellSending();
});

/**
 * Sends what can be sent now. Single flight: a second call while a pass runs joins it (and asks for one more look when it
 * ends). It never rejects; what it could not do is tried again by the retry timer and by the next trigger.
 */
export function sendNow(reason: SendTrigger): Promise<void> {
  // The person asking ends a store-error wait: one check now. Its count is kept, so a failure waits longer again (WH-420).
  if (reason === 'send-now') for (const held of engine.held.values()) held.until = 0;
  if (engine.running) {
    engine.again = true;
    return engine.running;
  }
  const run = (async () => {
    try {
      do {
        engine.again = false;
        logger.debug(`Send pass (${reason})`);
        // A pass ended by a session change keeps `again`: the joined trigger's next pass reads the new session's scope and
        // controller from the start of onePass, and arms its retry only for that session.
        const ended = await onePass();
        if (ended === false) engine.again = false;
      } while (engine.again);
    } catch (error) {
      logger.warn('A send pass failed', loggableError(error));
    } finally {
      engine.running = null;
      sendingShown = false;
      tellSending();
    }
    // What the passes changed on the server changes what the copy holds: ask for one sync (C298 6.6).
    if (engine.sentAny) {
      engine.sentAny = false;
      void syncNow('after-send');
    }
  })();
  engine.running = run;
  sendingShown = true;
  tellSending();
  return run;
}

/** Wires the triggers that are not a call: the connection coming back, and the end of a session. Once. */
export function startSendEngine(): void {
  if (engine.started) return;
  engine.started = true;
  subscribeCopyOffline(() => {
    if (!isCopyOffline()) void sendNow('reconnect');
  });
  // WH-693: the sync's server time may end a draft's 14 days or an activity entry's 240; looked at once the pass has ended.
  subscribeSyncRunEnd(() => void sendNow('sync').then(keepDraftsInTime));
  onSessionChange(() => {
    clearRetry();
    engine.abort.abort();
    engine.abort = new AbortController();
  });
}
