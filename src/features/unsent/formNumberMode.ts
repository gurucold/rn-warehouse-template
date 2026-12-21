/**
 * The number box's mode for the GRN form that is open (WH-161, product/tech/app-offline-new-records.md section 4,
 * Design 10.1 and 10.8): decided once when the form opens (`offlineNew.openNumberMode`) and kept here until the form is reset, so
 * a connection that comes back or an older entry that is sent meanwhile changes nothing under the person's eyes.
 */
import { useSyncExternalStore } from 'react';
import { readCopyOnly } from '@/features/phone-copy/readRoute';
import { getUnsentOverlay } from '@/features/phone-copy/unsentOverlay';
import { useCopyOffline } from '@/features/phone-copy/useCopyOffline';
import { t } from '@/i18n';
import { subscribeNumbering } from './numberingCache';
import { numberMode, openNumberMode, type NumberMode } from './offlineNew';
import { registerSessionScoped } from '@/config/sessionScopedRegistry';

type DocType = 'grn';

const modes: Record<DocType, NumberMode> = { grn: 'online' };
const generation: Record<DocType, number> = { grn: 0 };
// True when "Continue" on an unfinished form decided the mode (WH-693): a fresh open's decision does not overwrite it.
const restoredForOpen: Record<DocType, boolean> = { grn: false };
// How many times "Continue" decided a form's mode: a number asked for before it is out of date (useGRNForm).
const resumes = { count: 0 };
const listeners = new Set<() => void>();
registerSessionScoped('form-number-mode', () => {
  modes.grn = 'online';
  restoredForOpen.grn = false;
  resumes.count = 0;
  for (const listener of [...listeners]) listener();
});
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getFormNumberMode = (type: DocType): NumberMode => modes[type];

/** Called after each change of the form's mode (the GRN form puts a number in when one can be made, WH-693). */
export const subscribeFormNumberMode = subscribe;

function applyMode(type: DocType, mode: NumberMode): void {
  generation[type] += 1;
  if (modes[type] === mode) return;
  modes[type] = mode;
  for (const listener of [...listeners]) listener();
}

export function setFormNumberMode(type: DocType, mode: NumberMode): void {
  restoredForOpen[type] = false;
  applyMode(type, mode);
}

/** Goes up each time "Continue" on an unfinished form starts deciding its mode. */
export const formResumeCount = (): number => resumes.count;

/**
 * "Continue" on an unfinished form, called right after the form's state is put back (WH-693 rules 2 and 5): the mode is
 * decided again from the connection and unsent work now, never taken from what was saved, "Given when sent" included. The
 * listeners are told even when the mode is the same: the GRN form then puts a number in an empty box, or the next free one
 * in place of an untouched suggestion that was used meanwhile (useGRNForm). Nothing changes when the form closed meanwhile.
 */
export async function resumeFormNumberMode(type: DocType): Promise<void> {
  restoredForOpen[type] = true;
  resumes.count += 1;
  const resume = resumes.count;
  const mode = await openNumberMode();
  if (!restoredForOpen[type] || resumes.count !== resume) return;
  generation[type] += 1;
  modes[type] = mode;
  for (const listener of [...listeners]) listener();
}

// The GRN rule reached the phone while a form showed "No number yet" (WH-693, Design 8 Q12): the form's mode is decided again.
// Some tests mock the numbering cache without the subscription.
if (typeof subscribeNumbering === 'function') subscribeNumbering(() => {
  if (modes.grn !== 'noSettings') return;
  const next = numberMode();
  if (next !== 'noSettings') applyMode('grn', next);
});

/** Clears the restored-draft pin when the form closes or starts new. */
export function clearRestoredFormNumberMode(type: DocType): void {
  restoredForOpen[type] = false;
}

/** Decides the mode for a form that opens now, keeps it, and gives it back. */
export async function decideFormNumberMode(type: DocType): Promise<NumberMode> {
  if (restoredForOpen[type]) return modes[type];
  const gen = generation[type];
  const mode = await openNumberMode();
  if (restoredForOpen[type] || generation[type] !== gen) return modes[type];
  applyMode(type, mode);
  return mode;
}

/** The mode of the open form of this kind, drawn again when it changes. */
export function useFormNumberMode(type: DocType): NumberMode {
  return useSyncExternalStore(subscribe, () => modes[type], () => modes[type]);
}

/**
 * The helper line under the number box for the mode (Design 10.1, 10.8): null in `online` mode. The typed mode's line is
 * `numberCheckedHelp` (WH-693 Design 2.1, the dialog's note per section 8); `noSettings` has none (the step's strip says it);
 * `pending` is only an unsent GRN queued without a number by an earlier version.
 */
export function useNumberModeHelp(type: DocType): string | null {
  const mode = useFormNumberMode(type);
  const offline = useCopyOffline();
  if (mode === 'typed') return t('offline.offlineNew.numberCheckedHelp');
  if (mode !== 'pending') return null;
  return t(offline ? 'offline.offlineNew.numberPendingHelpGrn' : 'offline.offlineNew.numberPendingQueuedGrn');
}

/**
 * Whether a number the person typed is already used, on the phone only (Product PQ4): in the copy, or in one of this person's own
 * new documents not sent yet. `ownId` is the GRN being edited (an unsent or held one): its own number is not "used" (WH-693
 * finding 12). Passing promises nothing: the server decides at send.
 */
export async function typedNumberUsed(type: DocType, number: string, ownId: string | null = null): Promise<boolean> {
  const own = getUnsentOverlay().newDocuments(type).some(doc => doc.number === number && (ownId === null || doc.localId !== ownId));
  if (own) return true;
  const found = await readCopyOnly(q =>
    q.get<{ id: string }>('SELECT id FROM goodsreceived WHERE gr_no = ? AND deleted_at IS NULL AND id IS NOT ?', [number, ownId])
  );
  return found.kind === 'answer' && found.answer.value !== null;
}
