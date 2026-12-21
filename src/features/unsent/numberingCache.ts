/**
 * The facility's `numbering` setting as the phone's copy holds it (WH-161, product/tech/app-offline-new-records.md section 4):
 * `{ grn: { scheme, server_issues }, dispatch: {...}, invoice: {...} }`, kept in memory so the number box's mode can be decided
 * without a read. Read again after every sync run; kept when the copy cannot be read now, cleared when the read gives no row.
 */
import { registerSessionScoped } from '@/config/sessionScopedRegistry';
import { readSetting } from '@/features/phone-copy/copyQueries';
import { subscribeSyncRunEnd } from '@/features/phone-copy/syncEngine';
import { createLogger, loggableError } from '@/utils/logger';

const logger = createLogger('[numbering-cache]');

type Row = Record<string, ({ server_issues?: unknown } & Record<string, unknown>) | undefined>;
const cache: { row: Row | null } = { row: null };
const listeners = new Set<() => void>();

// Back to "not known yet" at every session change and server switch, so one facility's rule never decides another's (WH-391).
registerSessionScoped('numbering-cache', () => {
  cache.row = null;
}, { onGenerationChange: true });

/** Reads the numbering row from the copy. */
export async function refreshNumbering(): Promise<void> {
  try {
    const row = await readSetting('numbering');
    // A read that gives no row means "not known yet" (WH-391): the earlier row may be another facility's.
    cache.row = typeof row === 'object' && row !== null ? (row as Row) : null;
    for (const listener of [...listeners]) listener();
  } catch (error) {
    logger.debug('The numbering row could not be read', loggableError(error));
  }
}

/** Whether the server issues this document's numbers (`server_issues`); null when the phone does not know. */
export function serverIssues(type: 'grn' | 'dispatch'): boolean | null {
  const entry = cache.row?.[type];
  return entry === undefined ? null : entry.server_issues === true;
}

/** The GRN numbering rule the next-number suggestion reads (WH-693); null when the phone does not hold it whole. */
export interface GrnNumberingRule {
  scheme: 'letters' | 'year' | 'sequence' | 'free';
  prefix: string;
  width: number;
  start: number;
  firstLetter: string;
  perLetter: number;
}

const wholeIn = (value: unknown, min: number, max: number): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;

/** The GRN rule as the copy holds it (staff phones receive it from backend migration 287), or null when it is not there or not whole. */
export function grnRule(): GrnNumberingRule | null {
  const entry = cache.row?.grn;
  const scheme = entry?.scheme;
  if (!entry || (scheme !== 'letters' && scheme !== 'year' && scheme !== 'sequence' && scheme !== 'free')) return null;
  if (scheme === 'free') return { scheme, prefix: '', width: 1, start: 1, firstLetter: 'A', perLetter: 1 };
  const width = wholeIn(entry.width, 1, 7);
  if (width === null) return null;
  if (scheme === 'letters') {
    const firstLetter = typeof entry.first_letter === 'string' && /^[A-Z]$/.test(entry.first_letter) ? entry.first_letter : null;
    const perLetter = wholeIn(entry.per_letter, 1, 9999999);
    return firstLetter === null || perLetter === null ? null : { scheme, prefix: '', width, start: 1, firstLetter, perLetter };
  }
  const prefix = typeof entry.prefix === 'string' && /^[A-Z0-9/-]{0,10}$/.test(entry.prefix) ? entry.prefix : null;
  const start = wholeIn(entry.start, 1, 9999999);
  return prefix === null || start === null ? null : { scheme, prefix, width, start, firstLetter: 'A', perLetter: 1 };
}

/** Called after each read of the numbering row (the form leaves "no number yet" when the rule arrives). */
export function subscribeNumbering(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

subscribeSyncRunEnd(() => void refreshNumbering());
void refreshNumbering();
