/**
 * The sync activity of this phone (WH-693, spec steps 21 and 22; Design 2.4): what became of a person's queued work, newest
 * first. Kept in the unsent-work file, apart from the phone copy and from unsent work, for 240 days by the server's clock as the
 * phone last saw it, and shown only to its person in its facility. Never logged, never sent, never part of diagnostics.
 */
import * as Crypto from 'expo-crypto';
import type { HeldCopyRow } from '@/features/holding/heldRows';
import { getSessionCacheScope } from '@/utils/cacheManager';
import { createLogger, loggableError } from '@/utils/logger';
import { allServerTimes, facilityOfScope } from './serverTime';
import { getUnsentDb, type SqlValue } from './unsentDb';
import { announceUnsentChange } from './unsentRows';

const logger = createLogger('[sync-activity]');

/** How long an entry is kept (owner, 2026-12-21: "keep the log for 240 days"). */
export const ACTIVITY_KEEP_MS = 240 * 24 * 60 * 60 * 1000;

/**
 * What happened (Design 2.4 tags): `sent`, `notSaved` (refused for its number, kept as a draft), `held` (the holding list has
 * it), `accepted` (a held item a supervisor accepted, Design 10.5), `draftSent`, `deleted` (a draft the person deleted),
 * `cleared` (a draft cleared after 14 days).
 */
export type ActivityEvent = 'sent' | 'notSaved' | 'held' | 'accepted' | 'draftSent' | 'deleted' | 'cleared';

export interface ActivityInput {
  scope: string;
  event: ActivityEvent;
  /** The queue kind of the work (`newGrn`, `photos`, `lotChange`, ...). */
  itemKind: string;
  /** The row's title as the unsent list showed it ("New GRN A0237"). */
  what: string;
  customer?: string | null;
  /** The GRN number it was sent, refused or saved under. */
  number?: string | null;
  /** The refusal or holding code, for the reason sentence. */
  reason?: string | null;
  /** The figures of the reason (a clash's other GRN), as JSON. */
  details?: unknown;
  /** The first request key of the draft an entry is about, so a "Not saved" entry leads to its draft while it exists. */
  draftKey?: string | null;
  /** When it happened on this phone (ms); now when left out. */
  at?: number;
  /** The entry's own id, for an entry that must be written once only (an acceptance, by its held item); a new one when left out. */
  id?: string;
}

export interface ActivityEntry {
  id: string;
  at: number;
  event: ActivityEvent;
  itemKind: string;
  what: string;
  customer: string | null;
  number: string | null;
  reason: string | null;
  details: unknown;
  draftKey: string | null;
}

interface ActivityRow {
  id: string;
  at: number;
  event: ActivityEvent;
  item_kind: string;
  what: string;
  customer: string | null;
  number: string | null;
  reason: string | null;
  details: string | null;
  draft_key: string | null;
}

/** The part of a connection or a transaction this module writes with. */
interface WriteDb {
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
}

/** Writes one entry in the caller's transaction (a draft and its entry are one step). No facility: nothing is written. */
export async function addActivity(db: WriteDb, input: ActivityInput): Promise<void> {
  const facility = facilityOfScope(input.scope);
  if (facility === null) return;
  await db.run(
    // An entry with its own id is written once: a second write of it changes nothing.
    `INSERT OR IGNORE INTO activity (id, scope, facility, at, event, item_kind, what, customer, number, reason, details, draft_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.id ?? Crypto.randomUUID(),
      input.scope,
      facility,
      input.at ?? Date.now(),
      input.event,
      input.itemKind,
      input.what,
      input.customer ?? null,
      input.number ?? null,
      input.reason ?? null,
      input.details === undefined ? null : JSON.stringify(input.details),
      input.draftKey ?? null,
    ]
  );
}

/** Deletes every entry of `scope` (one person in one facility) in the caller's transaction (Delete my account). */
export async function deleteActivityInTx(db: WriteDb, scope: string): Promise<void> {
  await db.run('DELETE FROM activity WHERE scope = ?', [scope]);
}

/** Writes one entry on its own. Never throws: a lost entry must not stop the work it describes. */
export async function recordActivity(input: ActivityInput): Promise<void> {
  try {
    const db = await getUnsentDb();
    await addActivity(db, input);
    await announceUnsentChange();
  } catch (error) {
    logger.warn('An activity entry could not be kept', loggableError(error));
  }
}

const textOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/**
 * Writes an "Accepted" entry for each of the person's held items a supervisor accepted (Design 10.5: it must not vanish without a
 * word), once per held item, dated when it was decided: `rows` are the copy's held items as last read, `scope` the person's. A
 * photos item that follows another goes with it and gets none. Never throws.
 */
export async function recordAcceptedHeld(scope: string, rows: readonly HeldCopyRow[]): Promise<void> {
  try {
    const accepted = rows.filter(row => row.own && row.state === 'accepted' && row.kind !== 'photos');
    if (accepted.length === 0) return;
    const facility = facilityOfScope(scope);
    if (facility === null) return;
    const db = await getUnsentDb();
    let written = 0;
    for (const row of accepted) {
      const raw = row.raw;
      const result = typeof raw.result === 'object' && raw.result !== null ? (raw.result as Record<string, unknown>) : {};
      const grnId = textOf(result.grn_id);
      const decidedAt = Date.parse(textOf(raw.decided_at) ?? '');
      const done = await db.run(
        `INSERT OR IGNORE INTO activity (id, scope, facility, at, event, item_kind, what, customer, number, reason, details, draft_key)
           VALUES (?, ?, ?, ?, 'accepted', ?, ?, ?, ?, NULL, ?, NULL)`,
        [
          `accepted:${scope}:${row.id}`,
          scope,
          facility,
          Number.isNaN(decidedAt) ? Date.now() : decidedAt,
          row.kind,
          // The held item's words are kept as the server has them (a key and values) and read in the person's language when shown.
          '',
          textOf(raw.customer_name),
          textOf(result.gr_no),
          JSON.stringify({ ...(grnId === null ? {} : { grnId }), heldWhat: raw.what ?? null }),
        ]
      );
      written += done.changes;
    }
    if (written > 0) await announceUnsentChange();
  } catch (error) {
    logger.warn('The accepted entries could not be kept', loggableError(error));
  }
}

const parse = (text: string | null): unknown => {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

/**
 * The signed-in person's entries in this facility, newest first, a page at a time: `before` is the `at` and `id` of the last
 * entry of the page before (none for the first page). [] without a session or when the file cannot be read.
 */
export async function listOwnActivity(page: { limit: number; before?: { at: number; id: string } }): Promise<ActivityEntry[]> {
  try {
    const scope = await getSessionCacheScope();
    if (!scope) return [];
    const db = await getUnsentDb();
    const limit = Math.max(1, Math.min(200, Math.floor(page.limit)));
    const rows = page.before
      ? await db.all<ActivityRow>('SELECT * FROM activity WHERE scope = ? AND (at < ? OR (at = ? AND id < ?)) ORDER BY at DESC, id DESC LIMIT ?', [
          scope,
          page.before.at,
          page.before.at,
          page.before.id,
          limit,
        ])
      : await db.all<ActivityRow>('SELECT * FROM activity WHERE scope = ? ORDER BY at DESC, id DESC LIMIT ?', [scope, limit]);
    return rows.map(row => ({
      id: row.id,
      at: row.at,
      event: row.event,
      itemKind: row.item_kind,
      what: row.what,
      customer: row.customer,
      number: row.number,
      reason: row.reason,
      details: parse(row.details),
      draftKey: row.draft_key,
    }));
  } catch (error) {
    logger.warn('The activity could not be read', loggableError(error));
    return [];
  }
}

/**
 * Removes the entries older than 240 days by each facility's server time as last seen; a facility whose server time is not known
 * yet keeps everything. Never throws; gives back how many went.
 */
export async function pruneActivity(): Promise<number> {
  try {
    const db = await getUnsentDb();
    let removed = 0;
    for (const { facility, at } of await allServerTimes(db)) {
      removed += (await db.run('DELETE FROM activity WHERE facility = ? AND at < ?', [facility, at - ACTIVITY_KEEP_MS])).changes;
    }
    if (removed > 0) await announceUnsentChange();
    return removed;
  } catch (error) {
    logger.warn('The activity could not be pruned', loggableError(error));
    return 0;
  }
}
