/**
 * Locked clash drafts (WH-693, spec step 15a and criterion 18; product/design/grn-number-offline-clash-draft.md 11): one draft
 * never makes two GRNs. While a draft's resend (a new GRN whose save names the draft's first refused request key in
 * `p_replaces_request_key`) is unsent, being sent or waiting for an answer, or is held for a supervisor, the draft is locked: it
 * cannot be saved again or deleted, and its row opens the GRN on its way instead of the form.
 *
 * - Free again when the unsent GRN is deleted (its item is gone), when the resend is refused for its number (it becomes the
 *   draft again), or when a supervisor rejects the held resend.
 * - A held resend a supervisor accepted removes the draft (`accepted`; the removal is `keepDraftsInTime`'s).
 *
 * Read from the unsent-work file (the resend's item), from the phone copy's held items (the recorder's own rows carry the
 * body that was handed over) and from the lock kept with the draft (`drafts.held_lock`, written when the held resend's item
 * leaves the file for the copy). A kept lock frees the draft only when a copy that could be read says the resend was rejected:
 * while the copy cannot be read, what is not known stays locked (Test's check of `11ded96d3`). A draft whose GRN is being saved
 * directly (offline work off, `drafts.direct_lock`, Test's rework 3) is locked too, until the answer removes or frees it, or,
 * when the form never got one, the server says later what became of its request codes (rework 4, `settleDirectDraftLocks`). Nothing
 * of a draft is ever logged.
 */
import { heldCopyReady, heldCopyRows, type HeldCopyRow } from '@/features/holding/heldRows';
import { answerCodeOf } from './refusalAnswer';
import type { UnsentDb } from './unsentDb';
import type { ItemRow } from './unsentRows';

/** What a locked draft's resend is doing, with the number it was saved again under and what its row opens. */
export type DraftLock =
  /** Not sent yet, being sent, or waiting for an answer: the row opens the unsent GRN by its id on this phone. */
  | { kind: 'sending'; number: string; localId: string | null }
  /** Held for a supervisor: the row opens the held item's page. */
  | { kind: 'held'; number: string; heldId: string };

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

const parse = (text: string | null | undefined): unknown => {
  if (text === null || text === undefined) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

/** The resend facts a new GRN's body carries: the draft key it names, its number and its id on this phone. */
function resendOf(body: unknown): { key: string; number: string; localId: string | null } | null {
  if (!isFields(body) || !isFields(body.args)) return null;
  const key = textOrNull(body.args.p_replaces_request_key);
  if (key === null) return null;
  return { key, number: textOrNull(body.args.p_gr_no) ?? '', localId: textOrNull(body.localId) };
}

/** A refused item whose refusal was for its number: the draft is free again (it becomes the draft once more). */
function refusedForNumber(row: ItemRow): boolean {
  const kept = parse(row.result);
  return isFields(kept) && answerCodeOf(kept.answer) === 'NUMBER_TAKEN';
}

/** A held resend's lock as kept with its draft (`drafts.held_lock`), by the draft's first refused request key. */
export interface KeptLock {
  firstRequestKey: string;
  /** The `held_lock` text: `{ "heldId": …, "number": … }`. */
  heldLock: string;
}

/** The held id and number a kept lock (`keptLockText`, unsentRows.ts) names, or null when its text cannot be read. */
export function keptLockOf(text: string | null | undefined): { heldId: string; number: string } | null {
  const kept = parse(text);
  if (!isFields(kept)) return null;
  const heldId = textOrNull(kept.heldId);
  return heldId === null ? null : { heldId, number: textOrNull(kept.number) ?? '' };
}

export interface DraftLocks {
  /** The lock of each locked draft, by its first refused request key. */
  locks: Map<string, DraftLock>;
  /** The first keys of drafts whose held resend a supervisor accepted: those drafts are to be removed. */
  accepted: Set<string>;
}

/**
 * The locks of a person's drafts from their new GRN items of the unsent-work file (`items`, any state), the copy's held rows
 * (`copy`) and the locks kept with the drafts (`kept`). A held item a supervisor rejected locks nothing; an accepted one is
 * reported in `accepted` and keeps its lock until the draft is removed. A kept lock is freed only by a rejection read in a copy
 * that is ready (`copyReady`); not ready, or its row not found, it stays locked.
 */
export function draftLocksOf(items: readonly ItemRow[], copy: readonly HeldCopyRow[], kept: readonly KeptLock[] = [], copyReady = true): DraftLocks {
  const locks = new Map<string, DraftLock>();
  const accepted = new Set<string>();
  const copyById = new Map(copy.map(row => [row.id, row]));
  const hold = (key: string, lock: DraftLock) => {
    // A held lock says more than a sending one: the supervisor's page is where the GRN can be read.
    if (!locks.has(key) || lock.kind === 'held') locks.set(key, lock);
  };
  for (const row of items) {
    if (row.kind !== 'newGrn' || row.state === 'sent') continue;
    const resend = resendOf(parse(row.body));
    if (resend === null) continue;
    const heldId = row.held_id ?? null;
    if (heldId !== null) {
      const decided = copyById.get(heldId)?.state;
      if (decided === 'rejected') continue;
      if (decided === 'accepted') accepted.add(resend.key);
      hold(resend.key, { kind: 'held', number: resend.number, heldId });
      continue;
    }
    if (row.state === 'refused' && refusedForNumber(row)) continue;
    // Saved, sending, waiting, or refused for another reason and being handed over: waiting for an answer.
    hold(resend.key, { kind: 'sending', number: resend.number, localId: resend.localId });
  }
  for (const row of copy) {
    if (!row.own || row.kind !== 'newGrn') continue;
    const resend = resendOf(row.raw.body);
    if (resend === null) continue;
    if (row.state === 'held') hold(resend.key, { kind: 'held', number: resend.number, heldId: row.id });
    else if (row.state === 'accepted') {
      accepted.add(resend.key);
      hold(resend.key, { kind: 'held', number: resend.number, heldId: row.id });
    }
  }
  for (const entry of kept) {
    if (locks.has(entry.firstRequestKey)) continue;
    const lock = keptLockOf(entry.heldLock);
    if (lock === null) {
      // Never expected: a lock that cannot be read is a lock with no number known (Design 13 point 5), never a free draft.
      locks.set(entry.firstRequestKey, { kind: 'sending', number: '', localId: null });
      continue;
    }
    if (copyReady && copyById.get(lock.heldId)?.state === 'rejected') continue;
    hold(entry.firstRequestKey, { kind: 'held', number: lock.number, heldId: lock.heldId });
  }
  return { locks, accepted };
}

/** The locks of the drafts of `scope`, read in `db` (the caller's handle or transaction) and the copy as last read. */
export async function readDraftLocks(db: Pick<UnsentDb, 'all'>, scope: string): Promise<DraftLocks> {
  const items = await db.all<ItemRow>("SELECT * FROM items WHERE scope = ? AND kind = 'newGrn' AND state != 'sent'", [scope]);
  const kept = await db.all<{ first_request_key: string; held_lock: string }>(
    'SELECT first_request_key, held_lock FROM drafts WHERE scope = ? AND held_lock IS NOT NULL',
    [scope]
  );
  const ready = heldCopyReady();
  const found = draftLocksOf(items, heldCopyRows(), kept.map(row => ({ firstRequestKey: row.first_request_key, heldLock: row.held_lock })), ready);
  const direct = await db.all<{ first_request_key: string; direct_lock: string }>(
    'SELECT first_request_key, direct_lock FROM drafts WHERE scope = ? AND direct_lock IS NOT NULL',
    [scope]
  );
  for (const row of direct) {
    if (found.locks.has(row.first_request_key)) continue;
    found.locks.set(row.first_request_key, { kind: 'sending', number: directLockOf(row.direct_lock)?.number ?? '', localId: null });
  }
  return found;
}

/** A request code a draft's direct save went out under, with when it went (phone clock, ms). */
export interface DirectSaveKey {
  key: string;
  sentAt: number;
}

/** What a `direct_lock` holds: the form's id and number, the server's time as last seen when it was written, and its request codes. */
export interface DirectLock {
  nonce: string;
  number: string;
  /** The facility's server time as last seen when the lock was written (ms); null when not known. */
  serverAt: number | null;
  /** Every request code the save went out under, written before each request left; null in a lock written before they were kept. */
  keys: DirectSaveKey[] | null;
}

/**
 * The `direct_lock` text written before a draft's GRN is saved directly (offline work off, rework 3 and 4): the form's id and
 * number, the server time as last seen, and the request codes, none yet (`noteDirectSaveKey` adds each before it is sent).
 */
export const directLockText = (lock: DirectLock): string => JSON.stringify(lock);

const keyOf = (value: unknown): DirectSaveKey | null => {
  if (!isFields(value)) return null;
  const key = textOrNull(value.key);
  return key !== null && typeof value.sentAt === 'number' && Number.isFinite(value.sentAt) ? { key, sentAt: value.sentAt } : null;
};

/** The lock a `direct_lock` text names, or null when it cannot be read (then nothing about the save is known). */
export function directLockOf(text: string | null | undefined): DirectLock | null {
  const kept = parse(text);
  if (!isFields(kept)) return null;
  let keys: DirectSaveKey[] | null = null;
  if (Array.isArray(kept.keys)) {
    keys = [];
    for (const entry of kept.keys as unknown[]) {
      const key = keyOf(entry);
      // A code that cannot be read: what it saved is not known.
      if (key === null) return null;
      keys.push(key);
    }
  }
  return {
    nonce: textOrNull(kept.nonce) ?? '',
    number: textOrNull(kept.number) ?? '',
    serverAt: typeof kept.serverAt === 'number' && Number.isFinite(kept.serverAt) ? kept.serverAt : null,
    keys,
  };
}
