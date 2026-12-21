/**
 * The server's clock as this phone last saw it, per facility (WH-693, spec step 17): the latest sync's `as_of` and the time a
 * refusal carried, kept in the unsent-work file (the phone copy's own meta is erased by a reload). It never goes down, so a phone
 * clock set forward or back cannot make a draft or an activity entry go early. Kept per facility, not per person: the 14-day
 * clearing removes a draft whoever is signed in (Product, Q8).
 */
import type { SqlValue } from './unsentDb';

const KEY_PREFIX = 'server_time:';

/** The part of a connection or a transaction this module uses. */
interface MetaDb {
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
  all<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
}

/** The facility a session scope belongs to (its server's origin and instance), as a stable text; null for a scope it cannot read. */
export function facilityOfScope(scope: string): string | null {
  try {
    const parts: unknown = JSON.parse(scope);
    if (!Array.isArray(parts) || parts.length < 2) return null;
    const [origin, instance] = parts as unknown[];
    return typeof origin === 'string' && typeof instance === 'string' ? JSON.stringify([origin, instance]) : null;
  } catch {
    return null;
  }
}

/** A server time as ms since the epoch: a number as it is, an ISO text parsed; null for anything else. */
export function serverMs(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== 'string' || value === '') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/** Keeps `at` as the facility's server time when it is later than the one kept. */
export async function noteServerTime(db: MetaDb, facility: string, at: number): Promise<void> {
  const key = `${KEY_PREFIX}${facility}`;
  const [row] = await db.all<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  const kept = row ? Number(row.value) : NaN;
  if (Number.isFinite(kept) && kept >= at) return;
  await db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [key, String(at)]);
}

/** The facility's server time as last seen (ms), or null before the first. */
export async function serverTimeOf(db: MetaDb, facility: string): Promise<number | null> {
  const [row] = await db.all<{ value: string }>('SELECT value FROM meta WHERE key = ?', [`${KEY_PREFIX}${facility}`]);
  const at = row ? Number(row.value) : NaN;
  return Number.isFinite(at) ? at : null;
}

/** Every facility's server time as last seen. */
export async function allServerTimes(db: MetaDb): Promise<{ facility: string; at: number }[]> {
  const rows = await db.all<{ key: string; value: string }>('SELECT key, value FROM meta WHERE key LIKE ?', [`${KEY_PREFIX}%`]);
  return rows.flatMap(row => {
    const at = Number(row.value);
    // LIKE reads `_` as any one character: the prefix is checked exactly here.
    return row.key.startsWith(KEY_PREFIX) && Number.isFinite(at) ? [{ facility: row.key.slice(KEY_PREFIX.length), at }] : [];
  });
}
