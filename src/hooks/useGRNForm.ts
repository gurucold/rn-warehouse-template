/**
 * useGRNForm Hook
 *
 * Custom hook that consolidates GRN form logic from multiple screen components.
 * Handles form initialization, validation, navigation, and data management.
 *
 * ## GRN number check
 *
 * When the user types a GRN number, the hook asks the server whether it is taken:
 * - taken by another GRN → the field shows "already exists" and step 1 does not
 *   pass; the form (lines, photos, mode) is left exactly as it was
 * - the number of the GRN being edited → nothing to report
 * - free, or the check failed → nothing to report (`save_grn`/`update_grn`
 *   refuse a duplicate in any case)
 *
 * The check never navigates and never loads or resets the form. Its answer has
 * no lines and no photos; a form filled from it would make `update_grn` delete
 * every photo of that GRN on save.
 *
 * ### Key Patterns Used:
 *
 * 1. **AbortController for Debounce** (`grNoChangeAbortRef`)
 *    - Cancels pending checks when user types quickly
 *    - 750ms debounce before checking database
 *    - Minimum 5 characters before checking
 *
 * 2. **Module-Level Session ID** (`currentGrnFormSession()`, features/grn/utils/grnFormSession.ts)
 *    - Persists across hook instances (survives route changes)
 *    - Incremented before navigation to cancel in-flight async operations
 *    - Checked in async functions before updating Redux state
 *
 * 3. **No loading here**
 *    - The edit form is loaded by its layout (app/grn-edit/[id]/_layout.tsx), which reads the GRN from the
 *      server every time the edit flow is entered and shows the steps only once it is in the form
 *    - This hook only reads the form and changes it
 *
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { router } from 'expo-router';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { createLogger, loggableError } from '@/utils/logger';
import { numberForNewDate, type NumberOffer } from '@/services/documentNumberingService';
import { calculateFinancialYear } from '@/utils/invoiceCalculations';
import { LOCAL_PHOTO_OWNERS, releaseLocalPhotos, releaseLocalPhotosOwnedBy } from '@/utils/localPhotoFiles';
import {
  updateHeader,
  addItem,
  updateItem,
  removeItem,
  setValidationErrors,
  clearValidationError,
  setCurrentStep,
  setTempGrnId,
  resetForm,
  addHeaderImage,
  removeHeaderImage,
  addItemImage,
  removeItemImage,
  selectGRNFormHeader,
  selectGRNFormItems,
  selectGRNFormId,
  selectGRNTempId,
  selectGRNTakenNumberError,
  selectGRNGrNoTyped,
  selectGRNFirstDispatchDate,
  selectGRNLoadedDate,
  selectGRNScan,
  setTakenNumberError,
  setGrNoTyped,
  markDateChosen,
  type GRNHeaderData,
  type GRNItemData,
  type GRNImageData,
} from '@/store/slices/grnFormSlice';
import { checkGrnForm } from '@/features/grn/utils/checkGrnForm';
import {
  decideFormNumberMode,
  formResumeCount,
  getContinueNumberNotice,
  getFormNumberMode,
  setContinueNumberNotice,
  setFormNumberMode,
  subscribeFormNumberMode,
  typedNumberUsed,
} from '@/features/unsent/formNumberMode';
import { getNextGRNNumber, checkGrnExists } from '@/features/grn/services/grnFormService';
import { setOpenDraftLink } from '@/features/unsent/openDraftLink';
import { ownDraftLock } from '@/features/unsent/clashDrafts';
import { draftLockDialogText } from '@/features/unsent/draftLockText';
import { generateTempGRNId } from '@/features/grn/services/imageUploadService';
import { currentGrnFormSession, nextGrnFormSession } from '@/features/grn/utils/grnFormSession';

import { offlineNewOn, queuedNumberMode } from '@/features/unsent/offlineNew';
import { nextGrnNumber, nextGrnNumberForNewDate } from '@/features/unsent/nextNumber';
import { serverIssues } from '@/features/unsent/numberingCache';
import { showAlert } from '@/utils/alert';
import { getAppErrorCode } from '@/utils/appError';
import { toCalendarDay, formatDate } from '@/utils/formatters';
import { t, formatIdentifier } from '@/i18n';
import { documentNumberState } from '@/utils/documentNumberCheck';
import { registerSessionScoped } from '@/config/sessionScopedRegistry';
/** Plain-language list of validation messages for an alert (never raw field keys). */
function describeValidationErrors(errors: Record<string, string>): string {
  const messages = Array.from(new Set(Object.values(errors).filter(Boolean)));
  if (messages.length === 0) return t('errors.grn.form.fillRequired');
  return messages.map(message => `• ${message}`).join('\n');
}

const log = createLogger('useGRNForm');

/** How long the form waits for the server's first number before it makes one on the phone (WH-454; the wait section P5 uses). */
const NUMBER_WAIT_MS = 8000;
const NUMBER_WAITED = Symbol('number-wait-over');

/** True for a failure to reach the server (no connection, no answer); false for a refusal by the server. */
const isUnreachable = (error: unknown): boolean => {
  // The service classified the raw error and kept the class as the code; the wrapped text is never re-read.
  const code = getAppErrorCode(error);
  return code === 'NETWORK' || code === 'TIMEOUT';
};

/**
 * Offline new records on and the server issuing the numbers, and the server's first number did not come: the open form takes
 * the next number made on the phone, or "No number yet" when the phone holds no rule, and the GRN saves by the unsent queue
 * (WH-454, WH-693). False (nothing changed) when this does not hold, so the caller keeps today's alert.
 */
function numberFromPhoneInstead(): boolean {
  if (!offlineNewOn() || serverIssues('grn') !== true) return false;
  setFormNumberMode('grn', queuedNumberMode());
  return true;
}

// The fill of the number box that runs now, per form session, "Continue" and source (WH-693): the three steps' hooks share it.
const numberFills = new Map<string, Promise<void>>();
// The last "Continue" whose number was looked at: one step's hook does it.
const resumeSeen = { count: 0 };
// A new session starts with none running; `formNumberMode` counts its "Continue"s from 0 again at the same time.
registerSessionScoped('grn-form-number-fills', () => {
  numberFills.clear();
  resumeSeen.count = 0;
});

/**
 * The form is being reset or discarded: the photo files the app wrote for it
 * go, also those of photos removed from it earlier. A file whose upload is
 * still running, or failed and may be retried, is kept until that is settled
 * (see localPhotoFiles); gallery photos are never touched.
 */
function releaseFormPhotoFiles(header: GRNHeaderData, items: GRNItemData[]): void {
  const uris = [...(header.gr_images || []), ...items.flatMap(item => item.trl_images || [])].map(
    image => image.imageUrl
  );
  const resetAt = Date.now();
  void releaseLocalPhotos(uris);
  void releaseLocalPhotosOwnedBy(LOCAL_PHOTO_OWNERS.grnForm, { createdBefore: resetAt });
}

export type GRNFormMode = 'create' | 'edit';

export interface UseGRNFormOptions {
  mode: GRNFormMode;
  grnIdParam?: string;
  /** The person tapped "OK" on the alert that names what must be fixed on a step (WH-447: a date error opens the date picker). */
  onCheckAlertClosed?: (errors: Record<string, string>) => void;
}

export interface UseGRNFormReturn {
  // State
  header: GRNHeaderData;
  items: GRNItemData[];
  grnId: string | null;
  tempGrnId: string | null;
  isGeneratingNumber: boolean;
  /** The pattern of the facility's numbering ("A####"), null when not known (older backend) or the rule is free text. */
  numberHint: string | null;
  /** Why the box was left empty: the rule is typed by hand (TYPE_IT) or the series is used up (SERIES_FULL); else null. */
  numberReason: NumberOffer['reason'];
  isSaving: boolean;
  validationErrors: Record<string, string>;
  isCreateMode: boolean;

  // Initialization
  initializeForm: () => Promise<void>;

  // Header actions
  updateHeaderField: (field: keyof GRNHeaderData, value: unknown) => void;
  updateHeaderFields: (updates: Partial<GRNHeaderData>) => void;
  handleGrNoChange: (newGrNo: string) => void;
  /** Puts the number the "Continue" strip offers in the box (WH-693, Design 9). */
  takeOfferedNumber: (number: string) => void;
  /** The next number the form could take, not put in the box (WH-693, an opened clash draft's "Use number"); null when none. */
  offerNextNumber: () => Promise<string | null>;

  // Item actions
  addFormItem: (item: GRNItemData) => void;
  updateFormItem: (grnTrlId: string, updates: Partial<GRNItemData>) => void;
  removeFormItem: (grnTrlId: string) => void;

  // Image actions
  addHeaderImageToForm: (image: GRNImageData) => void;
  removeHeaderImageFromForm: (imageId: string) => void;
  addItemImageToForm: (itemId: string, image: GRNImageData) => void;
  removeItemImageFromForm: (itemId: string, imageId: string) => void;

  // Validation
  validateCurrentStep: (step: number) => Promise<{ isValid: boolean; errors: Record<string, string> }>;
  clearFieldError: (field: string) => void;

  // Navigation
  navigateToStep: (step: number) => Promise<boolean>;
  canNavigateToStep: (targetStep: number, currentStep: number) => Promise<boolean>;

  // Reset
  resetFormState: () => void;
}

/**
 * Custom hook for GRN form management
 *
 * Consolidates form logic that was previously spread across multiple screen components:
 * - GrnHeaderStep.tsx
 * - GrnItemsStep.tsx
 * - GrnReviewStep.tsx
 */
export function useGRNForm({ mode, grnIdParam, onCheckAlertClosed }: UseGRNFormOptions): UseGRNFormReturn {
  const dispatch = useAppDispatch();
  const { userProfile } = useAppSelector((state) => state.auth);
  const grnFormState = useAppSelector((state) => state.grnForm);

  // Selectors
  const header = useAppSelector(selectGRNFormHeader);
  const items = useAppSelector(selectGRNFormItems);
  const grnId = useAppSelector(selectGRNFormId);
  const tempGrnId = useAppSelector(selectGRNTempId);

  const isCreateMode = mode === 'create';

  // Message for a typed number that another GRN already holds; step 1 does not pass while it
  // is set. It lives in the form slice: a screen's own copy was lost when step 1 was left
  // and reopened, and the taken number then passed until save_grn refused it.
  const takenNumberError = useAppSelector(selectGRNTakenNumberError);

  // Edit only (get_grn_edit_state, backend migration 121): the GRN may not be dated after its first dispatch. The
  // server refuses only a date that was changed, so a date that was already later when the GRN was opened is left alone.
  const firstDispatchDate = useAppSelector(selectGRNFirstDispatchDate);
  const loadedDate = useAppSelector(selectGRNLoadedDate);

  // Local state
  const [validationErrors, setLocalValidationErrors] = useState<Record<string, string>>(
    (): Record<string, string> => (takenNumberError ? { gr_no: takenNumberError } : {})
  );
  // A GRN filled from a photo of the register page (WH-706): its number is the one on the page or the person's own, so none is
  // ever offered, and a supervisor that could not be read is left open.
  const scanned = useAppSelector(selectGRNScan) !== null;
  const [isGeneratingNumber, setIsGeneratingNumber] = useState(isCreateMode && !header.gr_no && !scanned);
  // What the facility's rule said with the last number it gave (pattern, reason for no number).
  const [numberOffer, setNumberOffer] = useState<NumberOffer | null>(null);

  // AbortController for cancelling pending GRN number change operations
  const grNoChangeAbortRef = useRef<AbortController | null>(null);

  // Cleanup AbortController on unmount to prevent memory leaks
  // @see PR14 - AbortController Refs Not Cleaned Up
  useEffect(() => {
    return () => {
      grNoChangeAbortRef.current?.abort();
      grNoChangeAbortRef.current = null;
    };
  }, []);

  // The 8 s waits for the server's first number (WH-454): each ends when its request ends, and all when the form goes away
  // (an answer then changes nothing: `mounted`).
  const mounted = useRef(true);
  const numberWaits = useRef(new Set<() => void>());
  useEffect(() => {
    mounted.current = true;
    const waits = numberWaits.current;
    return () => {
      mounted.current = false;
      for (const end of [...waits]) end();
    };
  }, []);

  // The fills of this hook that still count: the box says "Getting number" while one runs, so the number dialog does not
  // open before the number is there (WH-693 finding 10). One of an earlier form or before a "Continue" does not count.
  const fillsRunning = useRef(new Set<{ session: number; resume: number }>());
  const showGenerating = useCallback(() => {
    if (!mounted.current) return;
    const session = currentGrnFormSession();
    const resume = formResumeCount();
    setIsGeneratingNumber([...fillsRunning.current].some(fill => fill.session === session && fill.resume === resume));
  }, []);
  const whileGenerating = useCallback(async (work: () => Promise<void>) => {
    const fill = { session: currentGrnFormSession(), resume: formResumeCount() };
    fillsRunning.current.add(fill);
    showGenerating();
    try {
      await work();
    } finally {
      fillsRunning.current.delete(fill);
      showGenerating();
    }
  }, [showGenerating]);

  // The form's photos as last rendered, for the reset paths below (a ref, so
  // resetFormState keeps its identity while the form changes).
  const formPhotosRef = useRef({ header, items });
  useEffect(() => {
    formPhotosRef.current = { header, items };
  }, [header, items]);

  // Requests for the number of the form: the first suggestion and every re-ask for a new date are numbered in one sequence.
  // An answer is dropped when a newer request already put a number in the box (`appliedRequest`), or when the date went back
  // to the year of the number the form holds (`supersededUpTo`: what was still on its way is out of date). A newer request
  // that has not answered, or answered "leave the number" (null), drops nothing.
  const dateNumberRequest = useRef(0);
  const appliedRequest = useRef(0);
  const supersededUpTo = useRef(0);
  // The financial year of the number the form holds (not of one being fetched); null when no request has settled it. A form
  // that starts with a number holds one for its date. A request that fails leaves it, so the next date change asks again.
  const numberYear = useRef<string | null>(isCreateMode && header.gr_no && header.date ? calculateFinancialYear(header.date) : null);

  // Whether the number was typed by the person, and the number and date in the box, as the last render saw them.
  const grNoTyped = useAppSelector(selectGRNGrNoTyped);
  const grNoTypedRef = useRef(grNoTyped || scanned);
  // A form opened from a clash draft (WH-693): its refused number is the person's own and is not checked by "Continue".
  const clashDraft = useAppSelector((state) => state.grnForm.clashDraft ?? null);
  const clashDraftRef = useRef(clashDraft);
  const boxRef = useRef({ number: header.gr_no, date: header.date });
  useLayoutEffect(() => {
    grNoTypedRef.current = grNoTyped || scanned;
    clashDraftRef.current = clashDraft;
    // The queued Save reads which draft the new GRN form was opened from (an edit form never has one).
    if (isCreateMode) setOpenDraftLink(clashDraft === null ? null : { id: clashDraft.id, firstRequestKey: clashDraft.firstRequestKey });
    boxRef.current = { number: header.gr_no, date: header.date };
    // The strip about a continued form's number goes once the box holds another number (WH-693, Design 9 rule 5).
    const notice = getContinueNumberNotice();
    if (notice && notice.shown !== header.gr_no) setContinueNumberNotice(null);
  }, [grNoTyped, scanned, clashDraft, isCreateMode, header.gr_no, header.date]);

  /**
   * The server's first number for the box, with the 8 s rule (WH-454): '' when it offers none (the person types it), null when
   * the form took a number made on the phone instead, or the answer no longer counts (`counts`).
   */
  const serverNumber = useCallback(async (date: string | null | undefined, answered: { offer: NumberOffer | null }, counts: () => boolean): Promise<string | null> => {
    const numberRequest = getNextGRNNumber(date, offer => { answered.offer = offer; });
    let endWait = (): void => undefined;
    try {
      // The 8 s rule applies only when the box could take a number made on the phone; otherwise the request is awaited as before.
      let got: string | typeof NUMBER_WAITED = await (offlineNewOn() && serverIssues('grn') === true
        ? Promise.race([
            numberRequest,
            new Promise<typeof NUMBER_WAITED>(resolve => {
              const timer = setTimeout(() => resolve(NUMBER_WAITED), NUMBER_WAIT_MS);
              endWait = () => {
                clearTimeout(timer);
                numberWaits.current.delete(endWait);
                resolve(NUMBER_WAITED);
              };
              numberWaits.current.add(endWait);
            }),
          ])
        : numberRequest);
      if (got === NUMBER_WAITED) {
        // The request is abandoned when the box changed meanwhile (a number put back by "Continue" or typed, the form left,
        // WH-693 finding 5) or the form takes the phone's number: its late answer is dropped and a late failure is not an
        // unhandled rejection.
        if (!counts() || getFormNumberMode('grn') !== 'online' || numberFromPhoneInstead()) {
          numberRequest.catch(() => undefined);
          return null;
        }
        // The box cannot change (state moved meanwhile): wait for the request as today.
        got = await numberRequest;
      }
      return got;
    } catch (error) {
      log.error('Could not get the GRN number', loggableError(error));
      // A form that already left the online mode (an answer that came late, a "Continue") shows no alert. A connection
      // failure is told from the server's refusal by the class the service keeps (isUnreachable).
      if (counts() && getFormNumberMode('grn') === 'online' && !(isUnreachable(error) && numberFromPhoneInstead())) {
        showAlert(t('errors.grn.form.numberFailedTitle'), t('common.checkConnection'));
      }
      return null;
    } finally {
      endWait();
    }
  }, []);

  /**
   * Puts the next number in the box (WH-693): from the server (`online`), or from the phone's rule (`typed`). `replacing` is
   * the number the box holds and that may be replaced: '' for an empty box, or an untouched suggestion that was used
   * meanwhile. A number the person typed, or one put in meanwhile, is never replaced (findings 4 and 5), and an answer
   * asked for before a "Continue" or for an earlier form changes nothing. `onFilled` hears the number put in ('' when the box
   * is emptied for the person to type), just before it is.
   */
  const fillNumber = useCallback((fromServer: boolean, replacing = '', onFilled?: (number: string) => void): Promise<void> => {
    const session = currentGrnFormSession();
    const resume = formResumeCount();
    const key = `${session}:${resume}:${fromServer ? 'server' : 'phone'}`;
    const running = numberFills.get(key);
    if (running) return running;
    if (grNoTypedRef.current || boxRef.current.number !== replacing) return Promise.resolve();
    const request = ++dateNumberRequest.current;
    const counts = () =>
      mounted.current &&
      currentGrnFormSession() === session &&
      formResumeCount() === resume &&
      request > appliedRequest.current &&
      request > supersededUpTo.current &&
      !grNoTypedRef.current &&
      boxRef.current.number === replacing;
    const fill = whileGenerating(async () => {
      const date = boxRef.current.date;
      const answered: { offer: NumberOffer | null } = { offer: null };
      let number: string | null;
      try {
        if (fromServer) {
          number = await serverNumber(date, answered, counts);
        } else {
          const next = await nextGrnNumber(date);
          if (next) answered.offer = { hint: next.hint, reason: next.reason };
          number = next ? (next.number ?? '') : null;
        }
      } catch (error) {
        log.error('Could not make the GRN number', loggableError(error));
        return;
      }
      if (number === null || !counts() || getFormNumberMode('grn') !== (fromServer ? 'online' : 'typed')) return;
      setNumberOffer(answered.offer);
      numberYear.current = date ? calculateFinancialYear(date) : null;
      // '' is no suggestion (free text, a full series): the box is emptied for the person to type.
      if (number || replacing) {
        onFilled?.(number);
        dispatch(updateHeader({ gr_no: number }));
        appliedRequest.current = request;
      }
    }).finally(() => numberFills.delete(key));
    numberFills.set(key, fill);
    return fill;
  }, [dispatch, serverNumber, whileGenerating]);

  /** The next number the form could take, without putting it in the box: null when none can be made or the ask failed. */
  const offeredNumber = useCallback(async (fromServer: boolean, date: string | null | undefined): Promise<string | null> => {
    try {
      const next = fromServer ? await getNextGRNNumber(date) : ((await nextGrnNumber(date))?.number ?? null);
      // '' is no suggestion (free text, a full series): nothing to offer.
      return next === '' ? null : next;
    } catch (error) {
      log.error('Could not get the next GRN number for a continued form', loggableError(error));
      return null;
    }
  }, []);

  /**
   * After "Continue" (WH-693 rules 2 and 3, findings 1, 2, 6 and 8; Design 9): the mode was decided again. An empty box gets
   * the next number, from the server when connected, from the phone when not, and nothing is said. A number still free is
   * kept and nothing is said. An untouched suggestion that was used meanwhile gets the next free one, and the strip says so.
   * A number the person typed that was used stays, and the strip says so with the next number to take.
   */
  const checkResumedNumber = useCallback(async () => {
    const session = currentGrnFormSession();
    const resume = formResumeCount();
    const mode = getFormNumberMode('grn');
    const { number, date } = boxRef.current;
    const typed = grNoTypedRef.current;
    numberYear.current = number && date ? calculateFinancialYear(date) : null;
    // An opened clash draft has its own strip (Design 9 checks): its number is not checked here.
    if (clashDraftRef.current !== null) return;
    if ((typed && !number) || (mode !== 'online' && mode !== 'typed')) return;
    const stale = () => currentGrnFormSession() !== session || formResumeCount() !== resume || getFormNumberMode('grn') !== mode || boxRef.current.number !== number;
    if (number) {
      let used: boolean;
      try {
        if (mode === 'typed') {
          used = await typedNumberUsed('grn', number);
        } else {
          const result = await checkGrnExists(number);
          used = documentNumberState({ exists: result.exists, id: result.grnId, error: result.error }) === 'taken';
        }
      } catch (error) {
        log.error('Could not check the GRN number of a continued form', loggableError(error));
        return;
      }
      if (!used || stale()) return;
      if (typed) {
        // The person's own number stays (Design 9 case 3): the strip at once, its "Use number" button once the next is known.
        setContinueNumberNotice({ kind: 'used', number, next: null, shown: number });
        const next = await offeredNumber(mode === 'online', date);
        const shown = getContinueNumberNotice();
        if (!next || next === number || stale() || shown?.kind !== 'used' || shown.number !== number) return;
        setContinueNumberNotice({ ...shown, next });
        return;
      }
    }
    await fillNumber(mode === 'online', number, filled => {
      // An empty box that gets its first number: nothing is said (Design 9 rule 7). No next number to take: the box is emptied
      // and the person chooses one.
      if (!number) return;
      setContinueNumberNotice(filled ? { kind: 'changed', number, next: filled, shown: filled } : { kind: 'used', number, next: null, shown: '' });
    });
  }, [fillNumber, offeredNumber]);

  useEffect(() => {
    if (!isCreateMode) return undefined;
    let before = getFormNumberMode('grn');
    return subscribeFormNumberMode(() => {
      const now = getFormNumberMode('grn');
      const was = before;
      before = now;
      // A fill asked for before a "Continue" no longer shows "Getting number".
      showGenerating();
      if (resumeSeen.count !== formResumeCount()) {
        resumeSeen.count = formResumeCount();
        void checkResumedNumber();
        return;
      }
      if (was === now) return;
      if (now === 'typed') void fillNumber(false);
      else if (now === 'online' && was === 'noSettings') void fillNumber(true);
    });
  }, [isCreateMode, fillNumber, checkResumedNumber, showGenerating]);

  // Refs to prevent duplicate operations
  const hasInitialized = useRef(false);
  const hasGeneratedGRN = useRef(false);
  const hasSetSupervisor = useRef(false);
  const previousModeRef = useRef<GRNFormMode | null>(null);

  /**
   * Initialize form for create mode
   * - Generates GRN number
   * - Generates temp ID for image uploads
   * - Sets default supervisor
   */
  const initializeForm = useCallback(async () => {
    log.debug('initializeForm called:', {
      isCreateMode,
      hasInitialized: hasInitialized.current,
      globalSessionId: currentGrnFormSession(),
    });

    if (!isCreateMode || hasInitialized.current) {
      log.debug('initializeForm skipped - not create mode or already initialized');
      return;
    }
    hasInitialized.current = true;

    // Capture global session ID at start of operation
    const currentSessionId = currentGrnFormSession();
    log.debug('initializeForm started with session:', currentSessionId);

    // How the number box works for this form: today's fetch, or a number made on the phone (WH-161, WH-693).
    // Decided once for the form: a later step that mounts gets the same mode.
    const numberMode = await decideFormNumberMode('grn', currentSessionId);
    if (currentGrnFormSession() !== currentSessionId) return;

    // The first number: from the server, or made on the phone. Also when the mode was already `typed` before this form
    // (no change for the listener to see, WH-693 finding 3). A form put back by "Continue" is looked at by its own check.
    if (!header.gr_no && !hasGeneratedGRN.current && (numberMode === 'online' || numberMode === 'typed')) {
      hasGeneratedGRN.current = true;
      const fill = fillNumber(numberMode === 'online');
      await whileGenerating(() => fill);
    } else {
      showGenerating();
    }

    // Check session again before continuing
    if (currentGrnFormSession() !== currentSessionId) return;

    // Generate temp ID for image uploads
    if (!grnId && !tempGrnId) {
      const tempId = generateTempGRNId();
      dispatch(setTempGrnId(tempId));
    }

    // Check session again before supervisor update
    if (currentGrnFormSession() !== currentSessionId) return;

    // Auto-set supervisor to current user
    if (!header.supervisor_id && userProfile && !hasSetSupervisor.current && !scanned) {
      hasSetSupervisor.current = true;
      log.debug('Auto-setting supervisor to the current user');
      dispatch(updateHeader({
        supervisor_id: userProfile.id,
        supervisor_name: userProfile.name,
      }));
    }
  }, [isCreateMode, header.gr_no, header.supervisor_id, grnId, tempGrnId, userProfile, scanned, dispatch, fillNumber, whileGenerating, showGenerating]);

  // The screens read the local copy of the errors, so a changed field has to be cleared there too.
  const clearLocalErrors = useCallback((fields: string[]) => {
    setLocalValidationErrors((prev) => {
      if (!fields.some((field) => field in prev)) return prev;
      const next = { ...prev };
      fields.forEach((field) => { delete next[field]; });
      return next;
    });
  }, []);

  const offerNextNumber = useCallback(
    () => offeredNumber(getFormNumberMode('grn') === 'online', boxRef.current.date),
    [offeredNumber]
  );

  /** The strip's "Use number" (Design 9 case 3): the number offered goes in the box as a suggestion. */
  const takeOfferedNumber = useCallback((number: string) => {
    grNoChangeAbortRef.current?.abort();
    const date = boxRef.current.date;
    numberYear.current = date ? calculateFinancialYear(date) : null;
    dispatch(updateHeader({ gr_no: number }));
    dispatch(setGrNoTyped(false));
    dispatch(clearValidationError('gr_no'));
    dispatch(setTakenNumberError(null));
    clearLocalErrors(['gr_no']);
  }, [dispatch, clearLocalErrors]);

  /**
   * The date moved to another financial year (1 April): under a financial-year rule the number the form fetched belonged
   * to the year before, so the suggestion is asked again for the new date. A number the person typed is never replaced,
   * and under another rule nothing changes (the server says which rule it is). The year compared with is the one the
   * form's number was fetched for, not the previous date: a request that failed is asked again on the next change.
   */
  const askNumberForDate = useCallback(async (newDate: unknown) => {
    // A number made on the phone (WH-693) follows the date the same way, from the phone's rule.
    const onPhone = getFormNumberMode('grn') === 'typed';
    if (!isCreateMode || typeof newDate !== 'string' || !newDate || grNoTypedRef.current || (getFormNumberMode('grn') !== 'online' && !onPhone)) return;
    const year = calculateFinancialYear(newDate);
    if (numberYear.current === year) {
      // The number the form holds is right for this date: an answer still on its way for another year is out of date.
      supersededUpTo.current = dateNumberRequest.current;
      return;
    }
    const request = ++dateNumberRequest.current;
    const session = currentGrnFormSession();
    const resume = formResumeCount();
    const answered: { offer: NumberOffer | null } = { offer: null };
    try {
      const number = onPhone
        ? await nextGrnNumberForNewDate(newDate, offer => { answered.offer = offer; })
        : await numberForNewDate('grn', newDate, offer => { answered.offer = offer; });
      if (currentGrnFormSession() !== session || formResumeCount() !== resume || request <= appliedRequest.current || request <= supersededUpTo.current) return;
      if (answered.offer) setNumberOffer(answered.offer);
      if (grNoTypedRef.current) return;
      if (number === null) {
        // Another rule, or a backend without it: the number held fits any date. Only the newest request says so.
        if (request === dateNumberRequest.current) numberYear.current = year;
        return;
      }
      dispatch(updateHeader({ gr_no: number }));
      appliedRequest.current = request;
      numberYear.current = year;
    } catch (error) {
      // The number stays, and so does its year: the next change of the date asks again. The server checks the number
      // when the GRN is saved.
      log.error('Could not ask for the GRN number of the new date', loggableError(error));
    }
  }, [isCreateMode, dispatch]);

  // Header actions
  const updateHeaderField = useCallback((field: keyof GRNHeaderData, value: unknown) => {
    if (field === 'date') {
      void askNumberForDate(value);
      dispatch(markDateChosen());
    }
    dispatch(updateHeader({ [field]: value }));
    dispatch(clearValidationError(field));
    clearLocalErrors([field]);
  }, [dispatch, clearLocalErrors, askNumberForDate]);

  const updateHeaderFields = useCallback((updates: Partial<GRNHeaderData>) => {
    if ('date' in updates) void askNumberForDate(updates.date);
    dispatch(updateHeader(updates));
    Object.keys(updates).forEach((field) => {
      dispatch(clearValidationError(field));
    });
    clearLocalErrors(Object.keys(updates));
  }, [dispatch, clearLocalErrors, askNumberForDate]);

  /**
   * Handle GRN number change
   *
   * This function:
   * 1. Updates Redux immediately so UI is responsive
   * 2. Waits 750ms (debounce) before checking if number exists
   * 3. If another GRN holds the number, reports it on the field
   *
   * It never navigates and never resets or reloads the form.
   * Uses AbortController to cancel pending operations when user types more
   */
  const handleGrNoChange = useCallback((typedGrNo: string) => {
    // A GRN number has no spaces; "G0001 " would be stored next to "G0001".
    const newGrNo = typedGrNo.replace(/\s+/g, '');

    // Cancel any pending operation
    grNoChangeAbortRef.current?.abort();
    grNoChangeAbortRef.current = new AbortController();
    const signal = grNoChangeAbortRef.current.signal;

    // Update Redux immediately so UI is responsive. A number the person typed is theirs: a refusal at Create
    // because another GRN holds it does not replace it with the next free number (a cleared field is not typed).
    dispatch(updateHeader({ gr_no: newGrNo }));
    dispatch(setGrNoTyped(newGrNo.length > 0));
    dispatch(clearValidationError('gr_no'));
    dispatch(setTakenNumberError(null));
    clearLocalErrors(['gr_no']);

    // Start async operation
    void (async () => {
      // Skip check if < 5 chars
      if (newGrNo.length < 5) {
        log.debug('Number check skipped: fewer than 5 characters');
        return;
      }

      // Debounce 750ms
      await new Promise(r => setTimeout(r, 750));
      if (signal.aborted) {
        log.debug('Number check dropped after the wait');
        return;
      }

      // No connection, or older entries still unsent (WH-161): the phone's copy answers, and the server decides at send.
      if (getFormNumberMode('grn') !== 'online') {
        if ((await typedNumberUsed('grn', newGrNo, mode === 'edit' ? (grnIdParam ?? null) : null)) && !signal.aborted) {
          const used = t('grn.form.numberTaken', { number: formatIdentifier(newGrNo) });
          dispatch(setTakenNumberError(used));
          setLocalValidationErrors((prev) => ({ ...prev, gr_no: used }));
        }
        return;
      }

      // The typed number is not logged.
      log.debug('Checking whether the typed GRN number exists');

      // Check existence
      const result = await checkGrnExists(newGrNo);
      if (signal.aborted) {
        log.debug('Number check dropped after the answer');
        return;
      }

      // In edit mode the GRN's own number is not a duplicate.
      const state = documentNumberState(
        { exists: result.exists, id: result.grnId, error: result.error },
        mode === 'edit' ? grnIdParam : null
      );
      log.debug('Number check result', { state });
      if (state !== 'taken') return;

      const takenNumber = result.grNo ?? newGrNo;
      const message = result.customerName
        ? t('grn.form.numberTakenFor', { number: formatIdentifier(takenNumber), customer: result.customerName })
        : t('grn.form.numberTaken', { number: formatIdentifier(takenNumber) });
      dispatch(setTakenNumberError(message));
      setLocalValidationErrors((prev) => ({ ...prev, gr_no: message }));
    })();
  }, [grnIdParam, mode, dispatch, clearLocalErrors]);

  // Item actions
  const addFormItem = useCallback((item: GRNItemData) => {
    dispatch(addItem(item));
  }, [dispatch]);

  const updateFormItem = useCallback((grnTrlId: string, updates: Partial<GRNItemData>) => {
    dispatch(updateItem({ grn_trl_id: grnTrlId, item: updates }));
  }, [dispatch]);

  const removeFormItem = useCallback((grnTrlId: string) => {
    dispatch(removeItem(grnTrlId));
  }, [dispatch]);

  // Image actions
  const addHeaderImageToForm = useCallback((image: GRNImageData) => {
    dispatch(addHeaderImage(image));
  }, [dispatch]);

  const removeHeaderImageFromForm = useCallback((imageId: string) => {
    dispatch(removeHeaderImage(imageId));
  }, [dispatch]);

  const addItemImageToForm = useCallback((itemId: string, image: GRNImageData) => {
    dispatch(addItemImage({ itemId, imageData: image }));
  }, [dispatch]);

  const removeItemImageFromForm = useCallback((itemId: string, imageId: string) => {
    dispatch(removeItemImage({ itemId, imageId }));
  }, [dispatch]);

  /**
   * Validate a specific step
   */
  const validateCurrentStep = useCallback(async (step: number): Promise<{ isValid: boolean; errors: Record<string, string> }> => {
    // The shared check (the stored-number filter in edit mode); see checkGrnForm.
    let result: { isValid: boolean; errors: Record<string, string> } =
      step >= 1 && step <= 3
        ? await checkGrnForm(step as 1 | 2 | 3, { header, items }, { isCreateMode, numberPending: getFormNumberMode('grn') === 'pending' })
        : { isValid: true, errors: {} };

    // A number another GRN holds keeps step 1 from passing until it is changed.
    if (step === 1 && takenNumberError) {
      result = { isValid: false, errors: { ...result.errors, gr_no: takenNumberError } };
    }

    // A GRN is not dated after its first dispatch (owner decision D3): a changed date later than that day is refused.
    if (step === 1 && !isCreateMode && firstDispatchDate && header.date && !result.errors.date) {
      const day = toCalendarDay(header.date);
      if (day > firstDispatchDate && (!loadedDate || day !== toCalendarDay(loadedDate))) {
        result = {
          isValid: false,
          errors: {
            ...result.errors,
            date: t('grn.validation.dateAfterDispatch', { grn: formatIdentifier(header.gr_no), date: formatDate(firstDispatchDate) }),
          },
        };
      }
    }

    if (!result.isValid) {
      setLocalValidationErrors(result.errors);
      dispatch(setValidationErrors(result.errors));
    } else {
      setLocalValidationErrors({});
      dispatch(setValidationErrors({}));
    }

    return result;
  }, [header, items, dispatch, takenNumberError, isCreateMode, firstDispatchDate, loadedDate]);

  const clearFieldError = useCallback((field: string) => {
    setLocalValidationErrors((prev) => {
      const updated = { ...prev };
      delete updated[field];
      return updated;
    });
    dispatch(clearValidationError(field));
  }, [dispatch]);

  /**
   * Check if navigation to a target step is allowed
   */
  const canNavigateToStep = useCallback(async (targetStep: number, currentStep: number): Promise<boolean> => {
    // Can always go back
    if (targetStep < currentStep) return true;

    // Validate all steps before target
    for (let step = currentStep; step < targetStep; step++) {
      const validation = await validateCurrentStep(step);
      if (!validation.isValid) {
        showAlert(t('errors.grn.form.checkDetailsTitle'), describeValidationErrors(validation.errors), [
          { text: t('common.ok'), onPress: () => onCheckAlertClosed?.(validation.errors) },
        ]);
        return false;
      }
    }

    return true;
  }, [validateCurrentStep, onCheckAlertClosed]);

  /**
   * Navigate to a specific step
   */
  const navigateToStep = useCallback(async (step: number): Promise<boolean> => {
    const currentStep = grnFormState.currentStep;
    // A form of a clash draft whose resend was already saved does not go on (WH-693, spec step 15a, Design 11): on a later step
    // the locked strip's sentence in a dialog with today's OK. Nothing is saved.
    const openDraft = isCreateMode ? clashDraftRef.current : null;
    if (openDraft !== null && step > currentStep) {
      const lock = await ownDraftLock(openDraft.id);
      if (lock !== null) {
        showAlert(draftLockDialogText(lock), undefined, [{ text: t('common.ok') }]);
        return false;
      }
    }
    const canNavigate = await canNavigateToStep(step, currentStep);

    if (!canNavigate) return false;

    dispatch(setCurrentStep(step));
    // The strip saying the number was changed on "Continue" goes with the step (Design 9 rule 5).
    if (getContinueNumberNotice()?.kind === 'changed') setContinueNumberNotice(null);

    // Determine route based on mode. In edit mode the route's own id: the form's id is only what was last loaded.
    const baseRoute = isCreateMode ? '/grn-form' : `/grn-edit/${grnIdParam ?? grnId}`;

    switch (step) {
      case 1:
        router.push(`${baseRoute}/step1`);
        break;
      case 2:
        router.push(`${baseRoute}/step2`);
        break;
      case 3:
        router.push(`${baseRoute}/step3`);
        break;
    }

    return true;
  }, [grnFormState.currentStep, canNavigateToStep, isCreateMode, grnIdParam, grnId, dispatch]);

  /**
   * Reset form to initial state
   *
   * NOTE: We intentionally do NOT reset instance-local refs (hasInitialized, hasGeneratedGRN, etc.)
   * because they are component-scoped - when we navigate, a new component with fresh refs is created.
   */
  const resetFormState = useCallback(() => {
    log.debug('resetFormState called');

    // Cancel any pending GRN number change operation
    grNoChangeAbortRef.current?.abort();

    // Increment GLOBAL session ID to invalidate any pending async operations across all hook instances
    nextGrnFormSession();
    log.debug('Global session incremented to:', currentGrnFormSession());

    setFormNumberMode('grn', 'online');
    setLocalValidationErrors({});
    releaseFormPhotoFiles(formPhotosRef.current.header, formPhotosRef.current.items);
    dispatch(resetForm());
  }, [dispatch]);

  // Track mode changes (for cases where component is reused with different mode)
  // NOTE: With router.replace(), a new component instance is created, so this effect rarely fires.
  // When it does fire (same component, different mode), we increment session to invalidate old operations.
  // We do NOT reset instance refs because that would trigger re-initialization race conditions.
  useEffect(() => {
    if (previousModeRef.current !== null && previousModeRef.current !== mode) {
      log.debug('Mode changed from', previousModeRef.current, 'to', mode, '- incrementing session');
      // Increment session to invalidate any pending operations from the old mode
      nextGrnFormSession();
      log.debug('Global session incremented to:', currentGrnFormSession(), 'due to mode change');
      // DO NOT reset instance refs - let the new mode's useEffect handle initialization
    }
    previousModeRef.current = mode;
  }, [mode]);

  // Auto-initialize for create mode
  useEffect(() => {
    log.debug('Auto-init effect running:', {
      isCreateMode,
      hasInitialized: hasInitialized.current,
    });

    if (isCreateMode && !hasInitialized.current) {
      log.debug('Auto-init calling initializeForm()');
      void initializeForm();
    }
  }, [isCreateMode, initializeForm]);

  return {
    // State
    header,
    items,
    grnId,
    tempGrnId,
    isGeneratingNumber,
    numberHint: numberOffer?.hint ?? null,
    numberReason: numberOffer?.reason ?? null,
    isSaving: grnFormState.isSaving,
    validationErrors,
    isCreateMode,

    // Initialization
    initializeForm,

    // Header actions
    updateHeaderField,
    updateHeaderFields,
    handleGrNoChange,
    takeOfferedNumber,
    offerNextNumber,

    // Item actions
    addFormItem,
    updateFormItem,
    removeFormItem,

    // Image actions
    addHeaderImageToForm,
    removeHeaderImageFromForm,
    addItemImageToForm,
    removeItemImageFromForm,

    // Validation
    validateCurrentStep,
    clearFieldError,

    // Navigation
    navigateToStep,
    canNavigateToStep,

    // Reset
    resetFormState,
  };
}

export default useGRNForm;
