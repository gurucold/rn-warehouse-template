/**
 * The words of a locked clash draft (WH-693, spec step 15a; product/design/grn-number-offline-clash-draft.md 11, 13 point 5):
 * never a sentence with a blank where the number belongs.
 */
import { formatIdentifier, t as tr } from '@/i18n';
import type { DraftLock } from './draftLocks';

/** What `ownDraftLock` answers: the lock, or `unknown` when it could not be read (nothing is saved then). */
export type OwnDraftLock = DraftLock | { kind: 'unknown' };

/** The locked strip's sentence (step 1 and the dialog): with the number the resend was saved under, or without one. */
export function lockedStripText(lock: DraftLock): string {
  return lock.number === '' ? tr('offline.drafts.lockedNoNumber') : tr('offline.drafts.lockedStrip', { number: formatIdentifier(lock.number) });
}

/** The dialog shown when a draft's form may not go on or be saved: the lock's sentence, or that it could not be checked. */
export function draftLockDialogText(lock: OwnDraftLock): string {
  return lock.kind === 'unknown' ? tr('offline.drafts.lockUnknown') : lockedStripText(lock);
}
