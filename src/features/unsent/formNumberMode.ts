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
// The open decision of the form with this GRN form session (`currentGrnFormSession`): every step of one form shares it, so
// the mode is decided once when the form opens and a later step's mount does not change it (WH-693).
const deciding: Record<DocType, { session: number; done: Promise<void> } | null> = { grn: null };
const listeners = new Set<() => void>();

/**
 * What "Continue" found about the number of the form it put back (WH-693, Design 9): `changed` when an untouched suggestion
 * had been used and the next free one took its place, `used` when a number the person typed had been used (`next` is the
 * number the strip's button offers, null when none can be made). `shown` is the number in the box the notice is about: the
 * notice goes once the box holds another number.
 */
export type ContinueNumberNotice =
  | { kind: 'changed'; number: string; next: string; shown: string }
  | { kind: 'used'; number: string; next: string | null; shown: string };
let notice: ContinueNumberNotice | null = null;
const noticeListeners = new Set<() => void>();
function putNotice(next: ContinueNumberNotice | null): void {
  if (notice === next) return;
  notice = next;
  for (const listener of [...noticeListeners]) listener();
}

registerSessionScoped('form-number-mode', () => {
  modes.grn = 'online';
  restoredForOpen.grn = false;
  resumes.count = 0;
  deciding.grn = null;
  putNotice(null);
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
  deciding[type] = null;
  putNotice(null);
  applyMode(type, mode);
}

/** Shows the strip about a continued form's number, or takes it away (null). */
export const setContinueNumberNotice = (next: ContinueNumberNotice | null): void => putNotice(next);

/** The strip about a continued form's number, drawn again when it changes. */
export function useContinueNumberNotice(): ContinueNumberNotice | null {
  return useSyncExternalStore(
    listener => {
      noticeListeners.add(listener);
      return () => {
        noticeListeners.delete(listener);
      };
    },
    () => notice,
    () => notice
  );
}

/** The strip about a continued form's number as it stands now. */
export const getContinueNumberNotice = (): ContinueNumberNotice | null => notice;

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
  putNotice(null);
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

/**
 * Decides the mode for a form that opens now, keeps it, and gives it back. With the form's `session` it is decided once for
 * that form: a step that mounts later gets the mode already decided (or waits for the decision still running).
 */
export async function decideFormNumberMode(type: DocType, session?: number): Promise<NumberMode> {
  if (restoredForOpen[type]) return modes[type];
  const running = deciding[type];
  if (session !== undefined && running?.session === session) {
    await running.done;
    return modes[type];
  }
  // A form that opens afresh: a strip left by an earlier form's "Continue" is not about it.
  putNotice(null);
  const gen = generation[type];
  const done = openNumberMode().then(mode => {
    if (!restoredForOpen[type] && generation[type] === gen) applyMode(type, mode);
  });
  const entry = session === undefined ? null : { session, done };
  if (entry) deciding[type] = entry;
  try {
    await done;
  } catch (error) {
    // A decision that failed is made again by the next step that opens.
    if (entry && deciding[type] === entry) deciding[type] = null;
    throw error;
  }
  return modes[type];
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
