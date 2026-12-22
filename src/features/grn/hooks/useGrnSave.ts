/**
 * Saving a GRN, shared by the Review step and the check screen of a photographed page (WH-706): the checks before the question,
 * the one save at a time, the create with its duplicate question, a lost answer, and what happens to the photos after.
 * `GrnSaveDialogs` draws the dialogs of this state. An edit saves through its own request in the Review step.
 */
import { useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import type { DocumentData } from '@/components/DocumentSuccessDialog';
import { noteSavePressed } from '@/config/connectionHistory';
import type { GrnFormRates } from '@/features/grn/hooks/useGrnFormRates';
import { missingCount } from '@/features/grn/rates/grnRateModel';
import { asTypedForm } from '@/features/grn/register-photo/scanState';
import { createGRN, getNextGRNNumber, type GRNLostAnswer, type GRNPhotoSaveReport } from '@/features/grn/services/grnFormService';
import { unpreparedGRNPhotos, uploadGRNPhotos, type FailedGRNPhoto } from '@/features/grn/services/imageUploadService';
import { currentGrnFormSession, newSubmissionNonce } from '@/features/grn/utils/grnFormSession';
import { connectionHint, formatReviewDate, isGrnNumberPending, refusalText, refusedGrnField, saveFailedTitle, type RefusedGrnField } from '@/features/grn/utils/grnSaveTexts';
import { markItemRatesStale } from '@/features/item-pricing/useItemRates';
import { endDirectSave, freeDirectDraftLock, lockDraftForDirectSave, noteDirectSaveKey, ownDraftLock, removeOwnAcceptedDraft } from '@/features/unsent/clashDrafts';
import { draftLockDialogText } from '@/features/unsent/draftLockText';
import { getFormNumberMode } from '@/features/unsent/formNumberMode';
import { keepFailedPhotos } from '@/features/unsent/keepFailedPhotos';
import { refuseAtLimit } from '@/features/unsent/limitDialog';
import { offlineNewOn } from '@/features/unsent/offlineNew';
import { getOpenDraftLink } from '@/features/unsent/openDraftLink';
import { runQueuedGrnSave } from '@/features/unsent/queuedGrnSave';
import { noteSavedGrnNumber } from '@/features/unsent/savedNumbers';
import type { UseGRNFormReturn } from '@/hooks/useGRNForm';
import { triggerError, triggerSuccess, triggerWarning } from '@/hooks/useHaptics';
import { formatIdentifier, t as tr, type TranslationKey } from '@/i18n';
import { getGrnItemRates } from '@/services/item-pricing-service';
import { forgetUnfinishedSave, releaseUnfinishedSave } from '@/services/unfinishedSaves';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import {
  selectGRNGrNoTyped,
  selectGRNSubmissionNonce,
  selectScannedForm,
  setGrNoTyped,
  setIsSaving,
  setSubmissionNonce,
  setTakenNumberError,
  updateHeader,
} from '@/store/slices/grnFormSlice';
import { showAlert } from '@/utils/alert';
import { abandonLocalPhotoUpload, releaseLocalPhotos } from '@/utils/localPhotoFiles';
import { createLogger, loggableError } from '@/utils/logger';
import { checkSubmission } from '@/utils/lostAnswer';
import { isNumberFormatRefusal, numberFormatText } from '@/utils/numberFormatRefusal';
import { askPossibleDuplicate, type PossibleDuplicate } from '@/utils/possibleDuplicate';
import { serverText } from '@/utils/serverText';
import { showToast } from '@/utils/toast';

const log = createLogger('grn');

export interface GrnSaveOptions {
  form: Pick<UseGRNFormReturn, 'header' | 'items' | 'resetFormState'>;
  rates: GrnFormRates;
  /** The screen's own check of the form; it says itself what is wrong. */
  validate: () => Promise<boolean>;
  /** A value of the new GRN was refused, with the reason in the app's words: says it and takes the person to that value. */
  showFieldRefusal: (field: RefusedGrnField, message: string) => void;
}

/** What the checks before a save leave out (an edit). */
export interface GrnSaveSkips {
  /** The details, items and photos are not sent (an imported GRN). */
  form?: boolean;
  /** Whether no rates are sent, asked when the rates are checked. */
  rates?: () => boolean;
  /** The photos are not in this form (a held GRN). */
  photoRequired?: boolean;
}

export type GrnSave = ReturnType<typeof useGrnSave>;

export function useGrnSave({ form, rates, validate, showFieldRefusal }: GrnSaveOptions) {
  const { header, items, resetFormState } = form;
  const dispatch = useAppDispatch();
  // The form's session id for the create's idempotency key: null until the first Create makes it, then kept for
  // every retry of this form (a reset clears it).
  const submissionNonce = useAppSelector(selectGRNSubmissionNonce);
  // The number was typed by the person, not offered by the form (see handleNumberTakenAtCreate).
  const grNoTyped = useAppSelector(selectGRNGrNoTyped);
  // The form of a photographed page, which the phone does not keep as the unfinished one: its Save hands it over (WH-717).
  const scannedForm = useAppSelector(selectScannedForm);
  // Set once this form has created its GRN. A further press of Create never creates again:
  // save_grn would answer the repeat with the same GRN and every photo would go up twice.
  const createdRef = useRef(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  // Photos of the GRN just saved that did not upload; the user is asked to try again or go on.
  const [photosNotUploaded, setPhotosNotUploaded] = useState<{ grnId: string; failed: FailedGRNPhoto[] } | null>(null);
  const [isRetryingPhotos, setIsRetryingPhotos] = useState(false);
  // The save got no answer (owner rule D22): the form stays locked while the server is asked about that request.
  // The X alone leaves, with a warning that the GRN may be saved, and stops the check.
  const [lostChecking, setLostChecking] = useState(false);
  const lostAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => lostAbortRef.current?.abort(), []);
  const saveInFlightRef = useRef(false);
  const [documentNumber, setDocumentNumber] = useState('');
  const [showSuccessDialog, setShowSuccessDialog] = useState(false);
  const [successDialogData, setSuccessDialogData] = useState<DocumentData | null>(null);
  // A new GRN kept on the phone and not sent (WH-161): the dialog that says so.
  const [offlineSaved, setOfflineSaved] = useState<{ localId: string; customer: string; number: string | undefined; afterEarlierEntries: boolean } | null>(null);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const totalQty = items.reduce((sum, item) => sum + item.qty, 0);

  /**
   * What must hold before the question "Create GRN?" is asked: the form's own check, a rate for every item, and the photos.
   * Each failure says itself what is wrong. `skip` is for an edit: what it does not send, the server checks or has already.
   */
  const checkBeforeSave = async (skip: GrnSaveSkips = {}): Promise<boolean> => {
    // The 2-hour rule: old unsent work stops a new save; the form stays as it is (WH-301, Design 4.3).
    if (refuseAtLimit({ formOpen: true })) return false;
    // Counted by the connection history when a gap is open (WH-177).
    noteSavePressed();

    // WH-180: an imported GRN is saved for its rates only. Its details, photos and items are not checked or sent
    // as changes (the server accepts the save only when they equal what is stored); every rate check below stays.
    if (!skip.form) {
      const isValid = await validate();
      if (!isValid) return false;
    }

    // Every line needs a rate before the GRN is saved (and the rates must be known).
    const checksRates = rates.canSetRates && !skip.rates?.() && !rates.ratesOffline;
    if (checksRates && rates.stored.status !== 'ready') {
      showAlert(tr('grn.review.ratesNotLoadedTitle'), tr('grn.review.ratesNotLoadedMessage'));
      rates.showRates();
      return false;
    }
    // An invoiced GRN is not checked: its invoice keeps its own figures and the server skips the check too.
    if (checksRates && !rates.invoiced && missingCount(rates.pricedRows) > 0) {
      showAlert(tr('grn.review.ratesMissingTitle'), tr('grn.review.ratesMissingMessage'));
      rates.showRates();
      return false;
    }

    if (skip.form) return true;
    // Only the prepared copy of a photo is uploaded, never the camera or gallery file. A
    // photo still being prepared holds the save; one that could not be prepared has to go.
    const photoState = unpreparedGRNPhotos(header.gr_images || [], items.map((item) => ({ images: item.trl_images })));
    if (photoState === 'preparing') {
      showAlert(tr('grn.review.photosPreparingTitle'), tr('grn.review.photosPreparingMessage'));
      return false;
    }
    if (photoState === 'failed') {
      showAlert(tr('grn.review.photoNotPreparedTitle'), tr('grn.review.photoNotPreparedMessage'));
      return false;
    }

    // A held GRN's photos are on the server with the held item, not in this form (A-6): the check cannot be made here.
    if (!skip.photoRequired && (!header.gr_images || header.gr_images.length === 0)) {
      showAlert(
        tr('grn.review.photoRequiredTitle'),
        isGrnNumberPending(header.gr_no)
          ? tr('grn.review.photoRequiredMessagePending')
          : tr('grn.review.photoRequiredMessage', { number: formatIdentifier(header.gr_no) })
      );
      return false;
    }
    return true;
  };

  /**
   * Runs one save after the person confirmed it. One save at a time: a second tap on Confirm before the dialog closes would
   * save again, and every photo picked in the form would be uploaded twice.
   */
  const saveOnce = async (perform: (formSession: number) => Promise<void>): Promise<void> => {
    setShowConfirmDialog(false);
    if (saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    // The form's session as Confirm is pressed: if it has changed when the save answers, the form was left (and
    // maybe a new one started), and the answer must not touch the form, its photo files or this screen.
    const formSession = currentGrnFormSession();
    try {
      await perform(formSession);
    } finally {
      saveInFlightRef.current = false;
    }
  };

  /** "Create GRN" was confirmed. */
  const confirmCreate = async (): Promise<void> => {
    if (createdRef.current) {
      setShowConfirmDialog(false);
      return;
    }
    await saveOnce(async (formSession) => {
      // A likely duplicate (backend migration 124) is a warning, never a block. The person answers it once the save has
      // ended (the busy flags are down, the form is as it was): Cancel leaves the form as it is, Save anyway sends
      // the same GRN again with the warning off. Nothing else can start a save meanwhile (`saveInFlightRef`).
      let warnDuplicate = true;
      // What the first attempt settled for this form: its number and its id. "Save anyway" is the same GRN, so it uses
      // them; this render's `header` and `submissionNonce` are older than the first attempt (it may have fetched the
      // number and made the id after this render).
      let carried: { grNo: string; nonce: string } | undefined;
      for (;;) {
        const attempt = await performCreate(formSession, warnDuplicate, carried);
        if (!attempt) break;
        const choice = await askPossibleDuplicate(attempt.duplicate);
        if (choice !== 'save' || currentGrnFormSession() !== formSession) break;
        warnDuplicate = false;
        carried = { grNo: attempt.grNo, nonce: attempt.nonce };
      }
    });
  };

  /**
   * The GRN of this form is created already: Create shows its success dialog again and never saves twice (save_grn would
   * answer the repeat with the same GRN and every photo would go up twice). False when it is not created yet.
   */
  const showCreatedAgain = (): boolean => {
    if (!createdRef.current) return false;
    if (!photosNotUploaded) setShowSuccessDialog(true);
    return true;
  };

  /** The person leaves while a lost answer is checked: the check stops. */
  const abortLostCheck = () => lostAbortRef.current?.abort();

  /**
   * The GRN is saved. Say what happened to its photos before the success dialog:
   * photos that did not upload are listed with a retry, never passed over.
   */
  const finishSave = (savedGrnId: string | undefined, photos: GRNPhotoSaveReport | undefined) => {
    void noteItemsWithoutRate(savedGrnId);
    if (photos && photos.removalFailures > 0) {
      showToast(photos.removalRefusal ?? tr('grn.review.photosNotRemoved', { count: photos.removalFailures }));
    }
    if (savedGrnId && photos && photos.failed.length > 0) {
      const failed = photos.failed;
      // With the offline feature the photos are kept on the phone and sent later; the success dialog says so (Design 4.9).
      void keepFailedGrnPhotos(savedGrnId, failed).then(kept => {
        if (kept === null) {
          // Every photo that was still uploading went through meanwhile.
          setShowSuccessDialog(true);
          return;
        }
        if (kept > 0) {
          setSuccessDialogData(current => (current ? { ...current, messageAddition: tr('offline.photosKept', { count: kept }) } : current));
          setShowSuccessDialog(true);
          return;
        }
        void triggerWarning();
        setPhotosNotUploaded({ grnId: savedGrnId, failed });
      });
      return;
    }
    setShowSuccessDialog(true);
  };

  /** Keeps photos that did not upload; waits briefly for one still uploading so it is not sent twice. 0 when not kept, null when none is left to keep. */
  const keepFailedGrnPhotos = async (savedGrnId: string, failed: FailedGRNPhoto[]): Promise<number | null> => {
    const settled = await Promise.all(
      failed.map(async photo => {
        if (!photo.inFlight) return photo;
        const wait = new Promise<null>(resolve => setTimeout(() => resolve(null), 10_000));
        const outcome = await Promise.race([photo.inFlight.catch(() => ({ success: false })), wait]);
        return outcome?.success === true ? null : photo;
      })
    );
    const left = settled.filter((photo): photo is FailedGRNPhoto => photo !== null);
    if (left.length === 0) return null;
    return keepFailedPhotos({
      doc: 'grn',
      recordId: savedGrnId,
      number: header.gr_no || '',
      customer: header.customer_name,
      photos: left.map(photo => ({
        file: photo.image.imageUrl,
        role: photo.imageType,
        ...(photo.itemId ? { lineRef: photo.itemId } : {}),
      })),
    });
  };

  /**
   * Staff do not see or set rates (owner decision D11): a GRN with an item that has no rate yet is still saved. What
   * they may read is the rate each lot is invoiced at (get_grn_item_rates), so the success dialog tells them which
   * items have none. A failed or missing read says nothing; the save is not affected.
   */
  const noteItemsWithoutRate = async (savedGrnId: string | undefined) => {
    // Said again after the save even when Review showed it: the success dialog is what staff keep in front of them.
    if (rates.canSetRates || rates.invoiced || !savedGrnId) return;
    try {
      const answer = await getGrnItemRates(savedGrnId);
      const names = [...new Set((answer?.rates ?? []).filter((rate) => rate.source === null).map((rate) => rate.item_name))];
      if (names.length === 0) return;
      setSuccessDialogData((current) => (current ? { ...current, notices: [tr('grn.review.noRateYet', { items: names.join(', ') })] } : current));
    } catch (rateError) {
      log.warn('Could not read the rates of the saved GRN', loggableError(rateError));
    }
  };

  const retryPhotos = async () => {
    if (!photosNotUploaded || isRetryingPhotos) return;
    const { grnId: savedGrnId, failed } = photosNotUploaded;
    // The form's saving flag goes with the retry: the create route's Back key reads it, and leaving while the
    // photos upload would drop the retry (it did leave step 3 before).
    const formSession = currentGrnFormSession();
    setPhotosNotUploaded(null);
    setIsRetryingPhotos(true);
    dispatch(setIsSaving(true));
    try {
      const outcome = await uploadGRNPhotos(savedGrnId, failed);
      if (outcome.failed.length > 0) {
        void triggerWarning();
        setPhotosNotUploaded({ grnId: savedGrnId, failed: outcome.failed });
        return;
      }
      void triggerSuccess();
      showToast(tr('grn.review.photosUploaded'));
      setShowSuccessDialog(true);
    } finally {
      setIsRetryingPhotos(false);
      // A form that was left (or reset) already has its own saving flag.
      if (currentGrnFormSession() === formSession) dispatch(setIsSaving(false));
    }
  };

  const continueWithoutPhotos = () => {
    // The photos are given up, retry included: their files on the phone go (the
    // registry keeps a file while an upload of it still runs, until it ends).
    if (photosNotUploaded) {
      const files = photosNotUploaded.failed.map((photo) => photo.image.imageUrl);
      files.forEach(abandonLocalPhotoUpload);
      void releaseLocalPhotos(files);
    }
    setPhotosNotUploaded(null);
    setShowSuccessDialog(true);
  };

  /**
   * A save finished after its form was left (the session changed since Confirm): the GRN is saved but the form,
   * its photo files and this screen belong to someone else now, so only the person is told, in a dialog, that it
   * is saved. Otherwise a person who believes the form was discarded enters the same GRN again.
   */
  const reportSavedAfterLeaving = (grNo: string | undefined, photos: GRNPhotoSaveReport | undefined) => {
    markItemRatesStale();
    const withPhotos = (photos?.failed.length ?? 0) > 0;
    // The server's number is what is told, whatever the form's number mode was.
    const pending = !grNo?.trim();
    let key: TranslationKey;
    if (withPhotos) key = pending ? 'grn.review.savedAfterLeavingPhotosPending' : 'grn.review.savedAfterLeavingPhotos';
    else key = pending ? 'grn.review.savedAfterLeavingPending' : 'grn.review.savedAfterLeaving';
    showAlert(tr('grn.review.savedAfterLeavingTitle'), tr(key, { number: formatIdentifier(grNo ?? '') }));
  };

  /**
   * Sends a save and settles a lost answer before anything else happens (owner rule D22). When the save was sent and
   * got no answer it may be applied, so the form stays locked (`lostChecking`: the strip, no edits, X only with its
   * warning) and the server is asked about that request's code once the phone is online and 10 s have passed since it
   * was sent. Found: `send` is called with the stored answer, which is handled like the answer that was lost. Not
   * found: the identical request is sent once more, byte for byte (`send` is given the lost attempt: its body and its
   * code), and its answer is handled the same way.
   *
   * Once an answer is lost the attempt is settled only by the server's answer to it: a resend that fails without one
   * (57014 while it waits behind the original, a failure before sending, a changed session, a gateway error) comes
   * back as a lost answer again (the service sets it), and the form stays locked and goes back to the check. A resend
   * refused for the number (`numberTaken` with a lost answer) means the first send may have saved it: it goes back to
   * the check too, and when the check finds nothing and the resend is refused for the number again the result says
   * `numberMaybeSaved`: no next number is offered. A 57014 on the FIRST send is an answer, not a lost one: nothing was
   * saved.
   *
   * @returns the answer to handle, or null when the form was left while the check ran (the X's warning said so).
   */
  const sendUntilAnswered = async <R extends { lostAnswer?: GRNLostAnswer; numberTaken?: { number: string } }>(
    send: (resend?: GRNLostAnswer, storedAnswer?: unknown) => Promise<R>,
    formLeft: () => boolean
  ): Promise<(R & { numberMaybeSaved?: boolean }) | null> => {
    try {
      let result = await send();
      let takenOnResend = false;
      while (result.lostAnswer) {
        // The person left: this screen gives the unfinished-save note up (the start-up check may settle it).
        if (formLeft()) {
          releaseUnfinishedSave(result.lostAnswer.key);
          return null;
        }
        if (result.numberTaken) {
          // The second refusal for the number after a check that found nothing: the person looks in the list. They are
          // told to check it, so nothing is left in doubt for the start-up check.
          if (takenOnResend) {
            await forgetUnfinishedSave(result.lostAnswer.key);
            return { ...result, lostAnswer: undefined, numberMaybeSaved: true };
          }
          takenOnResend = true;
        }
        const lost = result.lostAnswer;
        const controller = new AbortController();
        lostAbortRef.current = controller;
        setLostChecking(true);
        let check: { found: boolean; response?: unknown };
        try {
          check = await checkSubmission(lost.key, lost.sentAt, controller.signal);
        } catch (checkError) {
          // Aborted: the person left through the X. Anything else is not expected (the check retries by itself).
          if (!controller.signal.aborted) throw checkError;
          releaseUnfinishedSave(lost.key);
          return null;
        } finally {
          lostAbortRef.current = null;
        }
        if (controller.signal.aborted || formLeft()) {
          releaseUnfinishedSave(lost.key);
          return null;
        }
        // The server has the stored answer of the lost request: it is the answer, and nothing is left in doubt for the
        // next start of the app (a request that is sent again settles its own note in createGRN).
        if (check.found) await forgetUnfinishedSave(lost.key);
        result = check.found ? await send(undefined, check.response ?? undefined) : await send(lost);
      }
      return result;
    } finally {
      setLostChecking(false);
    }
  };

  /**
   * Another GRN holds the form's number (it was free when the form got it): the person is told and taken to
   * the number. A number the form offered is replaced by the next free one (like the dispatch and invoice forms);
   * a number the person typed is not changed behind their back, the form refuses it until they do.
   */
  const handleNumberTakenAtCreate = async (takenNumber: string, formLeft: () => boolean) => {
    void triggerError();
    if (!grNoTyped) {
      let next: string | null = null;
      try {
        next = await getNextGRNNumber(header.date);
      } catch (numberError) {
        log.error('Could not get the next GRN number', loggableError(numberError));
      }
      if (formLeft()) return;
      if (next && next !== takenNumber) {
        dispatch(updateHeader({ gr_no: next }));
        showFieldRefusal('number', tr('grn.review.numberUsedNext', { number: formatIdentifier(takenNumber), next: formatIdentifier(next) }));
        return;
      }
    }
    const message = tr('grn.form.numberTaken', { number: formatIdentifier(takenNumber) });
    dispatch(setTakenNumberError(message));
    showFieldRefusal('number', message);
  };

  /**
   * The create was refused for its number again after a lost answer and a check that found nothing: the first send may
   * have saved it. The form stays locked behind this one dialog, whose only button leaves the form for the list; no
   * next number is offered and nothing can be sent again from here.
   */
  const showNumberMaybeSaved = (number: string) => {
    showAlert(
      saveFailedTitle(),
      tr('grn.form.numberMaybeSaved', { number: formatIdentifier(number) }),
      [
        {
          text: tr('common.close'),
          onPress: () => {
            resetFormState();
            void router.replace('/grn');
          },
        },
      ],
      { cancelable: false }
    );
  };

  /**
   * @param carried the number and the form id an earlier attempt of this same create settled ("Save anyway" repeats the GRN).
   * @returns the earlier GRN this one looks like, when the server warned about it (nothing was saved), with the number and
   * the form id this attempt used.
   */
  const performCreate = async (
    formSession: number,
    warnDuplicate = true,
    carried?: { grNo: string; nonce: string }
  ): Promise<{ duplicate: PossibleDuplicate; grNo: string; nonce: string } | undefined> => {
    const formLeft = () => currentGrnFormSession() !== formSession;
    // Set when the form must stay locked after this call (see showNumberMaybeSaved).
    let keepLocked = false;
    let possibleDuplicate: { duplicate: PossibleDuplicate; grNo: string; nonce: string } | undefined;
    // The clash draft this call locked for a direct save: handed to the later check when the call ends (rework 4).
    let lockedForDirectSave: string | null = null;
    setIsSubmitting(true);
    dispatch(setIsSaving(true));
    try {
      // A form of a clash draft whose resend was already saved is never saved again (WH-693, spec step 15a, Design 11): the
      // locked strip's sentence in a dialog with today's OK. Nothing is saved.
      const lockedDraft = getOpenDraftLink();
      if (lockedDraft !== null) {
        const lock = await ownDraftLock(lockedDraft.id);
        if (formLeft()) return;
        if (lock !== null) {
          showAlert(draftLockDialogText(lock), undefined, [{ text: tr('common.ok') }]);
          return;
        }
      }

      // The number is fetched once and kept in the form before the first send: a second press, or a retry after an
      // answer that never came, then sends the same body and gets the same idempotency key. (createGRN does not
      // ask for a number: a new one per press would save the GRN twice.)
      let grNo = carried?.grNo ?? header.gr_no;
      if (!grNo && getFormNumberMode('grn') !== 'pending') {
        try {
          grNo = await getNextGRNNumber(header.date);
        } catch (numberError) {
          if (formLeft()) return;
          void triggerError();
          log.error('Could not get the GRN number', loggableError(numberError));
          showAlert(tr('errors.grn.form.numberFailedTitle'), connectionHint());
          return;
        }
        if (formLeft()) return;
        // The facility's rule offers no number (free text, a full series): the person types one on step 1.
        if (!grNo) {
          void triggerError();
          showFieldRefusal('number', tr('numbering.typeGrnNumber'));
          return;
        }
        dispatch(updateHeader({ gr_no: grNo }));
        dispatch(setGrNoTyped(false));
      }

      // The form's session id, made by the first Create and kept for every retry of this form (it is part of the
      // request code; a reset after a save clears it).
      let nonce = carried?.nonce ?? submissionNonce;
      if (!nonce) {
        nonce = newSubmissionNonce();
        dispatch(setSubmissionNonce(nonce));
      }

      // Built once: a send after a lost answer is the identical request, the same body under the same request code.
      const request = {
        header: { ...header, gr_no: grNo },
        items: items.map((item) => ({
          item_table_id: item.item_table_id,
          item_name: item.item_name,
          packaging: item.packaging,
          qty: item.qty,
          weight: item.weight,
          rack: item.rack,
          package_mark: item.package_mark,
          trl_images: item.trl_images || [],
        })),
        rates: rates.ratesToSave(),
        nonce,
        warnDuplicate,
      };

      // On the queue (offline, an older entry unsent, or no rates on the phone): the same Save, kept on the phone (WH-161).
      // The clash draft this form was opened from (WH-693), read before the Save can reset the form.
      const openDraft = getOpenDraftLink();
      const queued = await runQueuedGrnSave(request, { ratesNotOnPhone: rates.ratesOffline, ...(scannedForm ? { scannedForm: asTypedForm(scannedForm) } : {}) }, createGRN);
      if (formLeft()) return;
      if (queued.kind === 'alert') {
        void triggerError();
        showFieldRefusal('number', queued.message);
        return;
      }
      if (queued.kind === 'saved') {
        createdRef.current = true;
        void triggerSuccess();
        resetFormState();
        setOfflineSaved({ localId: queued.localId, customer: header.customer_name || tr('common.unknown'), number: queued.number, afterEarlierEntries: queued.afterEarlierEntries });
        return;
      }

      // Saved directly (offline work off) from a clash draft (WH-693, Test's rework 3): the draft is locked before the request
      // goes, so an app killed, a form left or a removal failed after the server accepted it never leaves it free to be saved
      // twice. A queued Save's draft is locked by its item and goes when the send engine marks the item sent.
      const directDraft = openDraft !== null && queued.kind === 'not-queued' ? openDraft : null;
      if (directDraft !== null) {
        const stop = await lockDraftForDirectSave(directDraft.id, { nonce, number: grNo ?? '' });
        if (formLeft()) {
          // Nothing was sent: the lock this call wrote goes again.
          if (stop === null) await freeDirectDraftLock(directDraft.id);
          return;
        }
        if (stop !== null && stop !== 'noDraft') {
          showAlert(draftLockDialogText(stop), undefined, [{ text: tr('common.ok') }]);
          return;
        }
        // A draft deleted or cleared while its form was open has no lock to write codes into: a normal save.
        if (stop === null) lockedForDirectSave = directDraft.id;
      }
      // Each request code goes into the draft's lock before its request leaves: a save whose answer this form never gets is
      // settled later from the server (`settleDirectDraftLocks`), never by sending it again.
      const lockedId = lockedForDirectSave;
      const onRequestKey = lockedId === null ? undefined : (key: string, sentAt: number) => noteDirectSaveKey(lockedId, key, sentAt);

      const result = await sendUntilAnswered(
        (resend, storedAnswer) =>
          queued.kind === 'result' ? Promise.resolve(queued.result) : createGRN({
            ...request,
            ...(onRequestKey ? { onRequestKey } : {}),
            ...(storedAnswer === undefined ? {} : { storedAnswer }),
            ...(resend ? { resend } : {}),
          }),
        formLeft
      );

      // The draft of a direct save: accepted, it goes with its lock in one step; refused, it is free again. An outcome not known
      // (the form left while the answer was checked, the number maybe saved, an error) keeps it locked until the server is asked.
      if (directDraft !== null && result) {
        if (result.success && result.data) await removeOwnAcceptedDraft(directDraft.id, result.data.gr_no);
        else if (!result.numberMaybeSaved) await freeDirectDraftLock(directDraft.id);
      }

      // The form was left while the answer was being checked: nothing more to do here.
      if (!result) return;

      // A GRN saved here counts for the next number made on the phone at once, also before the copy has it (WH-693).
      if (result.success && result.data && offlineNewOn()) await noteSavedGrnNumber(result.data.gr_no);

      if (formLeft()) {
        if (result.success && result.data) reportSavedAfterLeaving(result.data.gr_no, result.data.photos);
        return;
      }

      const refusedField = refusedGrnField(result.refusal);
      if (result.success && result.data) {
        createdRef.current = true;
        // The rates saved with the GRN change which items have a rate: the Items list reads them again.
        markItemRatesStale();
        void triggerSuccess();
        resetFormState();
        const grNo = result.data.gr_no;
        setDocumentNumber(grNo);
        setSuccessDialogData({
          documentNo: grNo,
          customerName: header.customer_name || tr('common.unknown'),
          date: formatReviewDate(header.date),
          itemCount: items.length,
          totalQuantity: totalQty,
        });
        finishSave(result.data.id, result.data.photos);
      } else if (result.duplicate) {
        // Nothing was saved: the person is asked once this call has ended (see handleConfirmSubmit).
        void triggerWarning();
        possibleDuplicate = { duplicate: result.duplicate, grNo, nonce };
      } else if (result.numberMaybeSaved) {
        void triggerError();
        keepLocked = true;
        showNumberMaybeSaved(result.numberTaken?.number ?? header.gr_no);
      } else if (result.numberTaken) {
        await handleNumberTakenAtCreate(result.numberTaken.number, formLeft);
      } else if (result.refusal && refusedField !== null) {
        // The date or the number is refused (migration 130): said in the app's words, and the person is taken to it.
        void triggerError();
        const message = refusalText(result.refusal);
        if (message) showFieldRefusal(refusedField, message);
      } else if (isNumberFormatRefusal(result.refusal)) {
        // The number does not follow the facility's numbering (migration 127): step 1 refuses it until it is changed.
        void triggerError();
        const message = numberFormatText(result.refusal);
        dispatch(setTakenNumberError(message));
        showFieldRefusal('number', message);
      } else {
        void triggerError();
        if (result.rateError) rates.showRateRefusal(result.rateError, result.error);
        else showAlert(saveFailedTitle(), serverText(result.error, connectionHint(), { write: true, form: true }));
      }
    } catch (error) {
      if (formLeft()) return;
      void triggerError();
      log.error('Submission error', loggableError(error));
      showAlert(saveFailedTitle(), connectionHint());
    } finally {
      if (lockedForDirectSave !== null) endDirectSave(lockedForDirectSave);
      if (!keepLocked) {
        setIsSubmitting(false);
        // A form that was left (or reset by this very save) already has its own saving flag.
        if (!formLeft()) dispatch(setIsSaving(false));
      }
    }
    return possibleDuplicate;
  };

  return {
    isSubmitting,
    isRetryingPhotos,
    lostChecking,
    abortLostCheck,
    checkBeforeSave,
    showCreatedAgain,
    showConfirmDialog,
    setShowConfirmDialog,
    saveOnce,
    confirmCreate,
    sendUntilAnswered,
    reportSavedAfterLeaving,
    finishSave,
    photosNotUploaded,
    retryPhotos,
    continueWithoutPhotos,
    offlineSaved,
    setOfflineSaved,
    documentNumber,
    setDocumentNumber,
    showSuccessDialog,
    setShowSuccessDialog,
    successDialogData,
    setSuccessDialogData,
  };
}
