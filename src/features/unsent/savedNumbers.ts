/**
 * The GRN numbers this phone saved (WH-693, Design's ruling on the all-paths number check): a GRN saved here, directly or
 * by the queue, counts for the next number made on the phone at once, also when the connection drops before the phone
 * copy has it. Kept in the unsent-work file per facility and person (the session's cache scope), the latest `KEEP` only:
 * an older one is in the copy by then. Never logged.
 */
import { getSessionCacheScope } from '@/utils/cacheManager';
import { createLogger, loggableError } from '@/utils/logger';
import { getUnsentDb } from './unsentDb';

const logger = createLogger('[saved-numbers]');

const KEEP = 20;
const keyOf = (scope: string): string => `grn_saved_numbers:${scope}`;

function parse(value: string | undefined): string[] {
  if (value === undefined) return [];
  try {
    const list: unknown = JSON.parse(value);
    return Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === 'string' && entry !== '') : [];
  } catch {
    return [];
  }
}

/** The numbers this person saved on this phone for this facility, newest last; [] when none or the file cannot be read. */
export async function savedGrnNumbers(): Promise<string[]> {
  try {
    const scope = await getSessionCacheScope();
    if (scope === null) return [];
    const db = await getUnsentDb();
    const [row] = await db.all<{ value: string }>('SELECT value FROM meta WHERE key = ?', [keyOf(scope)]);
    return parse(row?.value);
  } catch (error) {
    logger.debug('The saved GRN numbers could not be read', loggableError(error));
    return [];
  }
}

/** Keeps a number of a GRN saved on this phone (sent, or waiting to be sent). Never throws. */
export async function noteSavedGrnNumber(number: string): Promise<void> {
  if (number === '') return;
  try {
    const scope = await getSessionCacheScope();
    if (scope === null) return;
    const key = keyOf(scope);
    const db = await getUnsentDb();
    await db.transaction(async tx => {
      const [row] = await tx.all<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
      const kept = [...parse(row?.value).filter(entry => entry !== number), number].slice(-KEEP);
      await tx.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [key, JSON.stringify(kept)]);
    });
  } catch (error) {
    logger.debug('A saved GRN number could not be kept', loggableError(error));
  }
}
