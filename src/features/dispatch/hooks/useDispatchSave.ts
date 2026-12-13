/**
 * The save of the Dispatch form (WH-444: moved from the Review step to the Items step).
 *
 * "Create dispatch" (or "Save changes" in an edit) is the one deliberate tap that saves: it checks the photos and the 2-hour
 * rule, asks the server what the save will do to customers' orders, asks "Create dispatch?" and then sends it. What the
 * answer shows (success dialog, print, photos not uploaded, a used number, a refused date, someone else's change, an order
 * that moved, a possible duplicate) is the Review step's, unchanged. Nothing is saved by moving between steps.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { router, type Href } from 'expo-router';
import { triggerSuccess, triggerError, triggerWarning } from '@/hooks/useHaptics';
import { uploadDeferredDispatchImages, unpreparedDispatchPhotos, giveUpDispatchPhotos } from '@/features/dispatch/services/dispatchImageService';
import { abandonLocalPhotoUpload, releaseLocalPhotos } from '@/utils/localPhotoFiles';
import { formatDate, toDate } from '@/utils/formatters';
import { t as tr, formatIdentifier } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { showToast } from '@/utils/toast';
import { askStaleRecord } from '@/utils/staleRecordDialog';
import type { DocumentData } from '@/components/DocumentSuccessDialog';
import { useOrderEffectsPreview } from '@/hooks/useOrderEffectsPreview';
import { orderEffectLines, type OrderEffect, previewCreateDispatch, previewUpdateDispatch } from '@/services/orderEffects';
import { generateDispatchPDF, pdfRefusalSentence } from '@/services/pdf-service';
import { downloadAndSharePDF } from '@/utils/shareDocument';
import type { UseDispatchFormReturn, DispatchSubmitResult } from '@/hooks/useDispatchForm';
import { askPossibleDuplicate } from '@/utils/possibleDuplicate';
import type { DispatchImageData } from '@/types/dispatch.types';
import { countUniqueDispatchGrns } from '@/features/dispatch/utils/grnIdentity';
import { DISPATCH_STEP_NUMBERS } from '@/constants/dispatchSteps';
import { invoiceFileName } from '@/utils/invoiceLabel';
import { refuseAtLimit } from '@/features/unsent/limitDialog';
import { useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { waitForSyncAfterWrite } from '@/features/phone-copy/syncEngine';

/** The parts of the form the save needs. */
export type DispatchSaveForm = Pick<
  UseDispatchFormReturn,
  | 'header'
  | 'items'
  | 'images'
  | 'isSaving'
  | 'isCheckingAnswer'
  | 'isReloading'
  | 'isCreateMode'
  | 'navigateToStep'
  | 'submitForm'
  | 'getLoadedUpdatedAt'
  | 'reloadDispatch'
  | 'resetFormState'
> & Partial<Pick<UseDispatchFormReturn, 'returnToCaller'>>;

export function useDispatchSave(form: DispatchSaveForm, id: string | undefined) {
  const {
    header,
    items,
    images,
    isSaving,
    isCheckingAnswer,
    isReloading,
    isCreateMode,
    returnToCaller = false,
    navigateToStep,
    submitForm,
    getLoadedUpdatedAt,
    reloadDispatch,
    resetFormState,
  } = form;

  // What saving does to customers' orders (migration 128), read when the step opens and again when Save is tapped.
  // An older server has no preview: null, and the question is asked as it always was.
  const effectsKey = JSON.stringify([header.customer_id, header.disp_date, header.source_order_id, items.map((item) => [item.grnItems_id, item.disp_quantity])]);
  const { effects: orderEffects, refresh: refreshOrderEffects } = useOrderEffectsPreview(
    items.length > 0 && !!header.customer_id,
    effectsKey,
    () => (isCreateMode ? previewCreateDispatch(header, items) : previewUpdateDispatch(id ?? '', header, items, getLoadedUpdatedAt()))
  );
  const [isPreviewing, setIsPreviewing] = useState(false);

  // Print dialog state (create mode)
  const [showPrintDialog, setShowPrintDialog] = useState(false);
  const [createdDispatchNumber, setCreatedDispatchNumber] = useState('');
  // The order lines a saved edit changed (migration 128), told in the edit's success dialog.
  const [editOrderEffects, setEditOrderEffects] = useState<OrderEffect[] | null>(null);
  // Toasts wait until the success or print dialog is gone: a dialog is a modal and would hide them.
  const pendingToasts = useRef<string[]>([]);
  // Set while the print error alert is on screen
  const printAlertOpen = useRef(false);
  const queueToast = (message: string) => {
    pendingToasts.current.push(message);
  };
  const flushToasts = () => {
    const messages = pendingToasts.current;
    pendingToasts.current = [];
    if (messages.length > 0) showToast(messages.join(' '));
  };

  // Success dialog state (create mode)
  const [showSuccessDialog, setShowSuccessDialog] = useState(false);
  const [successDialogData, setSuccessDialogData] = useState<DocumentData | null>(null);
  // A dispatch is recorded only with the server (WH-381): with no connection the form stays as typed and its button waits.
  const needsConnection = useNeedsConnection();
  const [isShareLoading, setIsShareLoading] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  // Local submitting state - prevents duplicate submissions
  // This is set immediately when user confirms dialog, before any async work
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Photos of the dispatch just created that did not upload; the user is asked to try again or go on.
  const [photosNotUploaded, setPhotosNotUploaded] = useState<{ dispatchId: string; failed: DispatchImageData[] } | null>(null);
  const [isRetryingPhotos, setIsRetryingPhotos] = useState(false);

  // Confirm dialog state
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [showEditSuccessDialog, setShowEditSuccessDialog] = useState(false);
  // The edit also changed the order (bags given back to it or taken from it): the saved dialog says so (wave B D4).
  const [editOrderSynced, setEditOrderSynced] = useState(false);

  // A new dispatch from an order that has no line left after the order was read again (wave B D5): nothing to create.
  const orderEmpty = isCreateMode && !!header.source_order_id && items.length === 0;

  // The X in the step header asks before it calls this, so there is no second question here.
  const handleCancel = () => {
    resetFormState();
    if (isCreateMode) {
      if (returnToCaller) {
        if (router.canGoBack()) {
          void router.back();
        } else {
          void router.replace('/(tabs)/dispatch');
        }
      } else {
        void router.replace('/dispatch');
      }
    } else {
      void router.back();
    }
  };

  // The totals: units in all and the number of GRNs. No weight: a lot stores the weight of one bag, and
  // total weights are not shown (style guide 12.3).
  const totals = useMemo(() => {
    let totalQuantity = 0;
    items.forEach((item) => {
      totalQuantity += item.disp_quantity;
    });
    return { totalQuantity, uniqueGRNs: countUniqueDispatchGrns(items) };
  }, [items]);

  // Format date (guide 12.3: "09/10/26")
  const formatDisplayDate = (isoDate: string) => (toDate(isoDate) ? formatDate(isoDate) : '');

  // What waits for the dialog that is closing: the success dialog, "Photos not uploaded", "Dispatch saved" or the alert
  // for a refused save. A Modal cannot be presented over another that is still closing on iOS (nothing would appear,
  // and Print, Share and Create another would be out of reach), so it runs from that dialog's `onDismissed` (iOS) or
  // once both are hidden (Android).
  const afterDialog = useRef<(() => void) | null>(null);
  const runAfterDialog = () => {
    const next = afterDialog.current;
    afterDialog.current = null;
    next?.();
  };
  useEffect(() => {
    if (!showConfirmDialog && photosNotUploaded === null && Platform.OS !== 'ios') runAfterDialog();
  }, [showConfirmDialog, photosNotUploaded]);

  // The save or create got no answer: the screen is locked and says so (owner rule D22), which the busy confirm would
  // hide (and it has no X). The confirm closes now, so `performSubmit` has no closing of it to wait for later.
  const confirmClosedEarly = useRef(false);
  useEffect(() => {
    if (isCheckingAnswer && showConfirmDialog) confirmClosedEarly.current = true;
  }, [isCheckingAnswer, showConfirmDialog]);
  // The question is shown only while the answer is not being checked for.
  const confirmVisible = showConfirmDialog && !isCheckingAnswer;

  const finishEdit = (withToast: boolean) => {
    setShowEditSuccessDialog(false);
    resetFormState();
    if (withToast) showToast(tr('dispatch.review.savedToast', { number: formatIdentifier(header.disp_no) }));
    // The edit was opened over the dispatch's page, which asks again when it comes back: go back to that page,
    // not on to a second copy of it. The dispatch is the one of the route, not whatever the form holds.
    if (id) void router.dismissTo(`/dispatch-details/${id}` as Href);
    else void router.back();
  };

  // What the answer of the save shows. The next dialog is queued in `afterDialog`; it is drawn once the confirm has
  // finished closing.
  const showResult = (result: DispatchSubmitResult) => {
    if (!result.success) {
      // A likely duplicate is a warning, not a failure.
      if (result.duplicate) void triggerWarning();
      else void triggerError();
      // The identical request was refused for the number after a lost answer, and again after the check: the first
      // send may have saved it. The form stays locked (busy) and its only way out is Close, which leaves the form;
      // no next number is offered and nothing can be sent again from here.
      if (result.numberMaybeSaved) {
        const { message } = result.numberMaybeSaved;
        afterDialog.current = () =>
          showAlert(tr('dispatch.wizard.errorTitle'), message, [{ text: tr('common.close'), onPress: handleCancel }], { cancelable: false });
        return;
      }
      // Re-enable button on error so user can retry
      setIsSubmitting(false);
      // A likely duplicate (migration 124): nothing was saved. Once the confirm is gone the person is asked
      // "Possible duplicate" [Cancel | Save anyway]; Cancel leaves the form as it was, Save anyway sends the same
      // dispatch again with the warning off.
      if (result.duplicate) {
        const { duplicate } = result;
        afterDialog.current = () => {
          void askPossibleDuplicate(duplicate).then((choice) => {
            if (choice !== 'save') return;
            setIsSubmitting(true);
            void performSubmit({ warnDuplicate: false });
          });
        };
      }
      // The error is shown by `afterDialog`, once the confirm is gone. When another dispatch holds the number,
      // the number says so (and may already hold the next free number): the alert takes the person to step 1, where
      // the number's dialog opens with the message. Everything entered is kept.
      if (result.numberTaken) {
        const { message } = result.numberTaken;
        afterDialog.current = () =>
          showAlert(tr('dispatch.wizard.errorTitle'), message, [
            { text: tr('common.ok'), onPress: () => { void navigateToStep(DISPATCH_STEP_NUMBERS.INFO); } },
          ]);
      }
      // Wave B: the date is refused (D3), or the date and number are locked by an invoice (D2): the same way, to step 1.
      if (result.toDetails) {
        const { message } = result.toDetails;
        afterDialog.current = () =>
          showAlert(tr('dispatch.wizard.errorTitle'), message, [
            { text: tr('common.ok'), onPress: () => { void navigateToStep(DISPATCH_STEP_NUMBERS.INFO); } },
          ]);
      }
      // Someone else changed the dispatch (D1): keep what was typed, or read the dispatch again.
      if (result.stale) {
        afterDialog.current = () => {
          void (async () => {
            if ((await askStaleRecord('dispatch')) === 'reload') await reloadDispatch();
          })();
        };
      }
      // The order the new dispatch was made from changed (D5): its lines were read again into the form. The person
      // checks the quantities in the list, or, when no line is left, stays here with Create disabled.
      if (result.orderChanged) {
        const { empty } = result.orderChanged;
        afterDialog.current = () =>
          showAlert(
            tr('dispatch.refusal.orderChangedTitle'),
            tr(empty ? 'dispatch.refusal.orderEmpty' : 'dispatch.refusal.orderChangedMessage'),
            [{ text: tr('common.ok') }]
          );
      }
      return;
    }

    void triggerSuccess();
    if (isCreateMode) {
      setCreatedDispatchNumber(header.disp_no);
      setSuccessDialogData({
        documentNo: header.disp_no,
        customerName: header.customer_name || tr('dispatch.review.noCustomer'),
        date: formatDisplayDate(header.disp_date),
        itemCount: items.length,
        totalQuantity: totals.totalQuantity,
        orderNotes: orderEffectLines(result.orderEffects),
      });

      // Said once the success dialog is gone, for a dispatch made from an order: the order is gone from the
      // queue only when this dispatch used up its last line. The server says how many lines are left; an
      // older server says nothing and nothing is said.
      if (result.orderLinesLeft === 0) {
        queueToast(tr('dispatch.review.orderFulfilled'));
      } else if (typeof result.orderLinesLeft === 'number' && result.orderLinesLeft > 0) {
        queueToast(tr('dispatch.review.orderLinesLeft', { count: result.orderLinesLeft }));
      }

      // The dispatch is saved. Photos that did not upload are named with a
      // retry before the success dialog, never passed over.
      if (result.dispatchId && result.failedPhotos && result.failedPhotos.length > 0) {
        void triggerWarning();
        const failure = { dispatchId: result.dispatchId, failed: result.failedPhotos };
        afterDialog.current = () => setPhotosNotUploaded(failure);
        return;
      }
      afterDialog.current = () => setShowSuccessDialog(true);
    } else {
      setEditOrderSynced(result.orderSynced === true);
      setEditOrderEffects(result.orderEffects ?? null);
      // A saved edit with nothing more to tell goes back to the dispatch's page with a toast (WH-217). One that
      // changed orders keeps its dialog: the lines about the orders must be read, and a toast is gone in 4 s.
      const hasOrderNotes = result.orderSynced === true || orderEffectLines(result.orderEffects ?? null).length > 0;
      afterDialog.current = hasOrderNotes ? () => setShowEditSuccessDialog(true) : () => finishEdit(true);
    }
  };

  // `warnDuplicate: false` is "Save anyway" after the duplicate warning: the confirm is not open then (the person has
  // answered the warning), so the next dialog is opened here, as when the confirm closed early.
  const performSubmit = async (options?: { warnDuplicate?: boolean }) => {
    const result = await submitForm(false, (title, message) => {
      afterDialog.current = () => showAlert(title, message);
    }, options);
    // The person left (the X) while the server was still being asked what became of the request: nobody to tell.
    if (result.aborted) return;
    setShowConfirmDialog(false);

    showResult(result);

    // The confirm was closed earlier (the screen was locked): no "finished closing" is still to come, so the next
    // dialog is opened here.
    if (confirmClosedEarly.current || options?.warnDuplicate === false) {
      confirmClosedEarly.current = false;
      runAfterDialog();
    }
  };

  /** The one deliberate tap: "Create dispatch" / "Save changes". */
  const handleSubmit = async () => {
    if (orderEmpty) return;
    // The 2-hour record limit stops a new save (WH-576, Design N1); dispatch forms are not kept as unfinished.
    if (refuseAtLimit()) return;
    // Only the prepared copy of a photo is uploaded, never the camera or gallery file. A
    // photo still being prepared holds the save; one that could not be prepared has to go.
    if (isCreateMode) {
      const photoState = unpreparedDispatchPhotos(images);
      if (photoState === 'preparing') {
        showAlert(tr('grn.review.photosPreparingTitle'), tr('grn.review.photosPreparingMessage'));
        return;
      }
      if (photoState === 'failed') {
        showAlert(tr('grn.review.photoNotPreparedTitle'), tr('grn.review.photoNotPreparedMessage'));
        return;
      }
    }
    // The orders this save changes are asked again, so the question names what the server says now.
    if (isPreviewing) return;
    setIsPreviewing(true);
    try {
      await refreshOrderEffects();
    } finally {
      setIsPreviewing(false);
    }
    // Show custom confirm dialog (dark mode compliant)
    setShowConfirmDialog(true);
  };

  // The confirm dialog stays open and busy until the save has answered.
  const handleConfirmSubmit = () => {
    if (isSubmitting) return;
    // Set submitting immediately to prevent duplicate taps
    setIsSubmitting(true);
    void performSubmit();
  };

  /** How each photo that was not uploaded is named: its place among the photos picked in the form. */
  const photosNotUploadedMessage = (failed: DispatchImageData[]) =>
    tr('dispatch.review.photosNotUploadedMessage', {
      number: formatIdentifier(header.disp_no),
      photos: failed
        .map((photo) => `• ${tr('dispatch.review.failedPhoto', { position: images.findIndex((img) => img.id === photo.id) + 1 || failed.indexOf(photo) + 1 })}`)
        .join('\n'),
    });

  // The question stays on screen, busy, while the photos go: a busy dialog does not close for the Back key or a tap
  // outside it, so the retry always ends on this screen, and the success dialog (with the ways out, which empty the
  // form) follows. Leaving in the middle left the saved dispatch's form behind, ready to be created again.
  const handleRetryPhotos = async () => {
    if (!photosNotUploaded || isRetryingPhotos) return;
    const { dispatchId: savedDispatchId, failed } = photosNotUploaded;
    setIsRetryingPhotos(true);
    try {
      const outcome = await uploadDeferredDispatchImages(savedDispatchId, failed);
      if (outcome.failed.length > 0) {
        void triggerWarning();
        setPhotosNotUploaded({ dispatchId: savedDispatchId, failed: outcome.failed });
        return;
      }
      void triggerSuccess();
      queueToast(tr('dispatch.review.photosUploaded'));
      // The success dialog opens once this one has finished closing
      afterDialog.current = () => setShowSuccessDialog(true);
      setPhotosNotUploaded(null);
    } finally {
      setIsRetryingPhotos(false);
    }
  };

  const handleContinueWithoutPhotos = () => {
    // The photos are given up, retry included: their files on the phone go (the
    // registry keeps a file while an upload of it still runs, until it ends).
    if (photosNotUploaded) {
      giveUpDispatchPhotos(photosNotUploaded.dispatchId, photosNotUploaded.failed);
      const files = photosNotUploaded.failed.map((photo) => photo.image_url);
      files.forEach((file) => abandonLocalPhotoUpload(file));
      void releaseLocalPhotos(files);
    }
    // Success dialog after "Photos not uploaded" has finished closing
    afterDialog.current = () => setShowSuccessDialog(true);
    setPhotosNotUploaded(null);
  };

  // Handle Share PDF (create mode); a failure is said inside the dialog, which is open
  const handleSharePDF = async () => {
    if (!createdDispatchNumber) return;

    setShareError(null);
    setIsShareLoading(true);
    try {
      const pdfResult = await generateDispatchPDF(createdDispatchNumber);
      if (!pdfResult.success || !pdfResult.pdfUrl) {
        setShareError(pdfResult.refusal ? pdfRefusalSentence(pdfResult.refusal) : tr('dispatch.review.pdfFailed'));
        return;
      }

      const shareResult = await downloadAndSharePDF(
        pdfResult.pdfUrl,
        `Dispatch_${invoiceFileName(String(createdDispatchNumber))}.pdf`
      );
      if (!shareResult.success) {
        setShareError(tr('dispatch.review.shareFailed'));
      }
    } catch {
      setShareError(tr('dispatch.review.shareFailed'));
    } finally {
      setIsShareLoading(false);
    }
  };

  // Success dialog handlers (create mode)
  // A dispatch changes the stock the copy holds (WH-299): the next form and the lists read it after the sync that brings it in.
  const handleCreateAnother = async () => {
    setShowSuccessDialog(false);
    await waitForSyncAfterWrite();
    resetFormState();
    void router.replace('/dispatch-form/step1');
    flushToasts();
  };

  const handleViewList = async () => {
    setShowSuccessDialog(false);
    await waitForSyncAfterWrite();
    resetFormState();
    void router.replace('/dispatch');
    flushToasts();
  };

  const handlePrint = () => {
    setShowSuccessDialog(false);
    setShowPrintDialog(true);
  };

  const isBusy = isSaving || isSubmitting || isRetryingPhotos || isCheckingAnswer || isReloading || isPreviewing;

  return {
    handleSubmit,
    isBusy,
    needsConnection,
    orderEmpty,
    orderEffects,
    // Read by the dialogs
    dialogs: {
      isCreateMode,
      header,
      itemCount: items.length,
      orderEffects,
      showConfirmDialog: confirmVisible,
      setShowConfirmDialog,
      isSubmitting,
      isSaving,
      handleConfirmSubmit,
      runAfterDialog,
      photosNotUploaded,
      photosNotUploadedMessage,
      handleRetryPhotos,
      handleContinueWithoutPhotos,
      isRetryingPhotos,
      showSuccessDialog,
      successDialogData,
      handleCreateAnother,
      handleViewList,
      handlePrint,
      handleSharePDF,
      isShareLoading,
      shareError,
      showPrintDialog,
      setShowPrintDialog,
      createdDispatchNumber,
      queueToast,
      flushToasts,
      isPrintAlertOpen: () => printAlertOpen.current,
      setPrintAlertOpen: (open: boolean) => {
        printAlertOpen.current = open;
      },
      resetFormState,
      showEditSuccessDialog,
      editOrderSynced,
      editOrderEffects,
      finishEdit,
    },
  };
}

export type DispatchSave = ReturnType<typeof useDispatchSave>;
