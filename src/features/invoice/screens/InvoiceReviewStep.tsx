/**
 * Invoice step 3, Review: the invoice's details, its quantities, the amounts
 * with the discount, and the save. One screen for a new invoice and for an
 * edit (`mode`); the logic is useInvoiceForm({ mode, step: 3 }).
 *
 * After the save the invoice dialog offers View, Share PDF, Print and (new
 * invoices) Create another. Print succeeds with a toast on the screen that is
 * left; a failure is an alert. A failure of the sharing is drawn inside the
 * dialog, because a message under it would be hidden by it.
 */

import { noteSavePressed } from '@/config/connectionHistory';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useRevealScrollRef } from '@/hooks/useRevealFocusedField';
import { router, type Href } from 'expo-router';
import { useThemedStyles } from '@/hooks/useTheme';
import { useInvoiceForm } from '@/hooks/useInvoiceForm';
import { useRoleBasedAccess } from '@/hooks/useRoleBasedAccess';
import {
  calculateInvoiceBreakdown,
  discountNeedsReason,
  formatInvoiceAmount,
  invoiceConfirmMessage,
  zeroChargeNeedsReason,
} from '@/utils/invoiceCalculations';
import { useBlurOnKeyboardHide } from '@/hooks/useBlurOnKeyboardHide';
import { useBackHandler } from '@/hooks/useBackHandler';
import { useAfterClosed } from '@/hooks/useAfterClosed';
import WizardBottomBar from '@/components/WizardBottomBar';
import { useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { ReviewCard, ReviewKeyValue, ReviewKeyValues, ReviewSection, useReviewSections } from '@/components/review/ReviewSections';
import { InvoiceReviewItemsTable } from '@/features/invoice/components/review/InvoiceReviewItemsTable';
import { InvoiceCalculationSummary } from '@/features/invoice/components/InvoiceCalculationSummary';
import { discountFieldText, parseDiscountInput } from '@/features/invoice/utils/amountInput';
import { InvoiceSuccessDialog } from '@/features/invoice/components/InvoiceSuccessDialog';
import { LostAnswerNotice } from '@/features/invoice/components/LostAnswerNotice';
import { PrintRangeDialog } from '@/components/PrintRangeDialog';
import { printFailureMessage, printInvoiceRange } from '@/services/print-service';
import { printSkippedNote } from '@/features/gst/printSkipped';
import { generateInvoicePDF, pdfRefusalSentence } from '@/services/pdf-service';
import { downloadAndSharePDF } from '@/utils/shareDocument';
import { invoiceFileName, invoiceLabelOf } from '@/utils/invoiceLabel';
import { showAlert } from '@/utils/alert';
import { askStaleRecord } from '@/utils/staleRecordDialog';
import { showToast } from '@/utils/toast';
import type { SavedInvoiceData } from '@/types/invoice.types';
import { InvoiceStepIndicator, invoiceSteps } from '@/components/InvoiceStepIndicator';
import {
  STEP_NUMBERS,
  getCompletedSteps,
  formatInvoiceDate,
  formatSpokenInvoiceDate,
  makeInvoiceWizardStyles,
} from '@/constants/invoiceSteps';
import { t as tr, formatIdentifier } from '@/i18n';
import { formatFinancialYear } from '@/utils/formatters';
import { formatPackages, sharedPackaging } from '@/utils/packagingWord';
import { createLogger } from '@/utils/logger';
import { invoiceGroupKey } from '@/features/invoice/utils/groupInvoiceItems';
import { useDocumentsPreview } from '@/features/gst/useDocumentsPreview';
import { DocumentsPreviewNote } from '@/features/gst/DocumentsPreviewNote';
import type { InvoiceStepProps } from './InvoiceDetailsStep';
import { invoiceFormExitRoute } from '@/features/invoice/utils/invoiceFormOrigin';

const log = createLogger('InvoiceReviewStep');

/** The folding sections of the step, top to bottom. */
type ReviewSectionId = 'details' | 'items' | 'charges';

/** Shown for a value that is not set. */
const EMPTY = '—';

// The invoice's own financial year ("2025-26" -> 2025): numbers restart every April.
const printFinYear = (finYear: string): number | undefined => {
  const year = parseInt(finYear.split('-')[0], 10);
  return Number.isFinite(year) ? year : undefined;
};

export function InvoiceReviewStep({ mode }: InvoiceStepProps) {
  // Closing the keyboard lets go of the field it was for (its text is formatted and checked).
  useBlurOnKeyboardHide();
  const isEdit = mode === 'edit';
  // An invoice is recorded only with the server (WH-381): with no connection the form stays as typed and its button waits.
  const needsConnection = useNeedsConnection();
  const styles = useThemedStyles(makeInvoiceWizardStyles);

  const {
    header,
    items,
    invoiceId,
    isChanged: editChanged,
    isSaving,
    hasTypedRates,
    updateDiscountAmount,
    updateHeaderField,
    loadGRNData,
    reloadInvoice,
    reloading,
    navigateToStep,
    submitForm,
    lostAnswer,
    leaveAfterLostAnswer,
    resetFormState,
  } = useInvoiceForm({ mode, step: STEP_NUMBERS.REVIEW });

  // WH-151: which document(s) the server will make from these lines (its own answer; nothing is worked out here).
  const documentsPreview = useDocumentsPreview(header.gr_id, items.map((item) => item.disp_trl_id), isEdit ? invoiceId : null);

  const [showSuccessDialog, setShowSuccessDialog] = useState(false);
  const [savedInvoiceData, setSavedInvoiceData] = useState<SavedInvoiceData | null>(null);
  const [showPrintDialog, setShowPrintDialog] = useState(false);
  const [isShareLoading, setIsShareLoading] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  // The print question calls onDismiss after onConfirm has answered it; that call is not a Cancel.
  const printAnswered = useRef(false);
  const scrollRef = useRevealScrollRef<KeyboardAwareScrollView>();

  // Dialog states for dark mode compliance
  const [errorDialog, setErrorDialog] = useState<{ visible: boolean; title: string; message: string }>({
    visible: false,
    title: '',
    message: '',
  });
  const [showConfirmSubmitDialog, setShowConfirmSubmitDialog] = useState(false);
  // Every hop from one dialog to the next waits for the first to finish closing (iOS cannot present a Modal over
  // one that is still closing: nothing would appear, and Print, Share and Create another would be out of reach).
  const confirmClosed = useAfterClosed(showConfirmSubmitDialog);
  const successClosed = useAfterClosed(showSuccessDialog);
  const printClosed = useAfterClosed(showPrintDialog);
  const errorClosed = useAfterClosed(errorDialog.visible);
  // The answer of the save is lost (D22): the question that sent it closes, and the screen shows what is being done
  // about it (the strip under the header). The result is told when the server has answered.
  useEffect(() => {
    if (lostAnswer) setShowConfirmSubmitDialog(false);
  }, [lostAnswer]);
  // A refused save moves focus to the first field that needs fixing, once its message has been closed.
  const [focusRequest, setFocusRequest] = useState(0);
  const focusAfterError = useRef(false);

  const [discountError, setDiscountError] = useState<string | null>(null);
  // Set by a refused save: the reasons that are still needed are drawn red (they are only asked for before that).
  const [showErrors, setShowErrors] = useState(false);
  // CHARGES is open when the step opens, and opened again by a refused save.
  const { open: openSection, toggle, show } = useReviewSections<ReviewSectionId>('charges');
  const refuseSave = () => {
    setShowErrors(true);
    show('charges');
    focusAfterError.current = true;
  };

  const { role } = useRoleBasedAccess();
  // The full number as it will read: the prefix in front of the digits (WH-139).
  const formLabel = `${header.inv_prefix ?? ''}${header.inv_no}`;
  const reasonRequired = discountNeedsReason(header, role);
  // Stable, so that the memoized charges card is not drawn again when only something else changed.
  const handleDiscountReasonChange = useCallback((reason: string) => {
    updateHeaderField('discount_reason', reason);
  }, [updateHeaderField]);
  // A line with a charge of 0 needs a reason from staff (server migration 48).
  const zeroChargeReasonRequired = zeroChargeNeedsReason(header, items, role);
  const handleZeroChargeReasonChange = useCallback((reason: string) => {
    updateHeaderField('zero_charge_reason', reason);
  }, [updateHeaderField]);

  const showError = (title: string, message: string) => {
    setErrorDialog({ visible: true, title, message });
  };
  const closeError = () => {
    if (focusAfterError.current) {
      focusAfterError.current = false;
      errorClosed.later(() => setFocusRequest((n) => n + 1));
    }
    setErrorDialog({ visible: false, title: '', message: '' });
  };

  // Where the form goes when it is left: the invoice's page after an edit, the Invoices tab (or the GRN details it was opened from) for a new one.
  const leaveForm = (savedId?: string) => {
    if (isEdit) {
      router.dismissTo(`/invoice-details/${savedId || invoiceId}` as Href);
      return;
    }
    // WH-162: back to the GRN details the form was opened from, else the Invoices tab.
    const exitRoute = invoiceFormExitRoute();
    resetFormState();
    router.dismissTo(exitRoute as Href);
  };

  // Leaving while the answer of the save is lost (D22): the server is not asked any more and nothing is sent. The
  // person was warned that the invoice may have been saved.
  const handleCancel = () => {
    if (lostAnswer) leaveAfterLostAnswer();
    leaveForm();
  };

  // The Android Back key while the answer is lost: the form is not left by a step, and Back asks whether to leave at
  // all (the close button asks the same, in the header), with the warning that the invoice may have been saved.
  const askLeaveWithoutAnswer = () => {
    showAlert(tr('invoice.steps.lostLeaveTitle'), tr('errors.lostAnswer.leaveWarning'), [
      { text: tr('orders.catalog.keepWaiting'), style: 'cancel' },
      { text: tr('orders.catalog.leaveAnyway'), style: 'destructive', onPress: handleCancel },
    ]);
  };

  // The steps of this form, for the Android Back key: Back goes to the step before. While the server is asked about a
  // lost answer (D22) Back asks whether to leave instead.
  useBackHandler({
    currentStep: STEP_NUMBERS.REVIEW,
    totalSteps: 3,
    stepBasePath: isEdit ? `/invoice-edit/${invoiceId}/step` : '/invoice-form/step',
    exitRoute: '/invoices',
    onBackPress: lostAnswer
      ? () => {
          askLeaveWithoutAnswer();
          return true;
        }
      : undefined,
  });

  const handleBack = async () => {
    await navigateToStep(STEP_NUMBERS.ITEMS);
  };

  const handleSubmit = () => {
    // Counted by the connection history when a gap is open (WH-177).
    noteSavePressed();
    // Final validation check
    if (items.length === 0) {
      showError(tr('invoice.form.noItemsTitle'), tr('invoice.review.noItemsMessage'));
      return;
    }

    if (!header.gr_id || !header.customer_id) {
      showError(tr('invoice.review.selectGrnTitle'), tr('invoice.review.selectGrnMessage'));
      return;
    }

    if (isEdit && !invoiceId) {
      showError(tr('invoice.review.notFoundTitle'), tr('invoice.review.notFoundMessage'));
      return;
    }

    // The discount field shows text that was not accepted, so the invoice
    // still holds the previous discount: saving now would not save what is shown.
    // The discount the invoice holds is checked against the amount before discount as it stands now (a charge,
    // labour or tax may have changed since it was typed), so a total of ₹0 from it is refused before the question.
    const heldDiscountError = parseDiscountInput(discountFieldText(header.discount), calculateInvoiceBreakdown(items, header).base, formatInvoiceAmount).error;
    const refusedDiscount = discountError ?? heldDiscountError;
    if (refusedDiscount) {
      refuseSave();
      showError(
        tr('invoice.review.discountCheckTitle'),
        `${refusedDiscount}\n${tr('invoice.review.discountNotApplied', { amount: formatInvoiceAmount(header.discount) })}`
      );
      return;
    }

    if (reasonRequired) {
      refuseSave();
      showError(
        tr('invoice.review.discountReasonTitle'),
        tr(isEdit ? 'invoice.review.discountReasonUpdateMessage' : 'invoice.review.discountReasonCreateMessage')
      );
      return;
    }

    if (zeroChargeReasonRequired) {
      refuseSave();
      showError(
        tr('invoice.review.zeroChargeReasonTitle'),
        tr(isEdit ? 'invoice.review.zeroChargeReasonUpdateMessage' : 'invoice.review.zeroChargeReasonCreateMessage')
      );
      return;
    }

    // Show confirm submission dialog
    setShowConfirmSubmitDialog(true);
  };

  // The GRN's dispatch lines changed after they were read (I3): read them again, after a question when rates were
  // typed on the lines (only they are lost). The GRN, its discount and reasons stay, so they are not asked about.
  const reloadLines = () => {
    void loadGRNData(header.gr_id).then((loaded) => {
      if (loaded) showToast(tr('invoice.review.linesReloaded'));
    });
  };
  const handleReloadLines = () => {
    if (!hasTypedRates) {
      reloadLines();
      return;
    }
    showAlert(tr('invoice.review.reloadLinesTitle'), tr('invoice.review.reloadLinesMessage'), [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('invoice.review.reloadLines'), onPress: reloadLines },
    ]);
  };

  // The question stays open, busy, until the save is over, so that a second tap on its button does nothing.
  const performSubmit = async () => {
    // A refusal is told once the question has closed, never over it. One call only: the latest `later` is the one kept.
    const result = await submitForm((title, message, info) => {
      confirmClosed.later(() => {
        if (info?.stale) {
          // Someone else changed the invoice (D1), or the server's total is one the form cannot work out (D18): nothing
          // was saved. "Keep editing" leaves the form exactly as it is (a later Save is refused again until the invoice
          // is opened again); "Open it again" replaces the form with the invoice as it is now and goes back to step 1.
          // The bottom bar and the step links wait while it is read (`reloading`).
          void askStaleRecord('invoice').then(async (choice) => {
            if (choice !== 'reload') return;
            if (await reloadInvoice()) void navigateToStep(STEP_NUMBERS.HEADER);
          });
          return;
        }
        if (info?.totalUnmatched) {
          // D18, a total the form cannot work out: the only way on is to read the invoice (or its lines) again.
          showAlert(title, message, [
            { text: tr('common.close'), style: 'cancel' },
            {
              text: tr('errors.refusal.stale.reload'),
              onPress: () => {
                if (!isEdit) {
                  handleReloadLines();
                  return;
                }
                void reloadInvoice().then((reloaded) => {
                  if (reloaded) void navigateToStep(STEP_NUMBERS.HEADER);
                });
              },
            },
          ]);
          return;
        }
        if (info?.numberMaybeSaved) {
          // The save may already be on the server under this number: the only way out is to close the form and look in
          // the list. Nothing can be sent again from here, and no next number is offered.
          showAlert(title, message, [{ text: tr('common.close'), onPress: () => leaveForm() }], { cancelable: false });
          return;
        }
        if (info?.reloadLines) {
          showAlert(title, message, [
            { text: tr('common.close'), style: 'cancel' },
            { text: tr('invoice.review.reloadLines'), onPress: handleReloadLines },
          ]);
        } else {
          showAlert(title, message);
        }
        // The invoice number is taken (I4): the step with the number field, which holds the next free number.
        // The GRN still has stock (D9): the step with the GRN field, which is marked.
        // The server refused the invoice date (D10, App 15): the step with the date field, which says why.
        // The server refused the edit's new GRN (WH-726): the step with the GRN field, which says why.
        if (info?.numberTaken || info?.grnHasStock || info?.dateRefused || info?.grnRefused) void navigateToStep(STEP_NUMBERS.HEADER);
        // The server's total differs (D18): the Charges section is open, with the figures worked out again.
        // A looked-up rate changed (D12): the lines now show the new figures; the Charges section shows them.
        if (info?.totalChanged || info?.ratesChanged) show('charges');
      });
    });
    if (result === 'busy') return;
    // The person left the form while the server was asked about a lost answer: nothing is told.
    if (!result.success && result.left) return;

    if (result.success) {
      // Prepare saved invoice data for dialog
      const saved: SavedInvoiceData = {
        invoice_id: result.invoiceId || invoiceId || '',
        invoice_no: result.invoiceNo || 0,
        // The server's full number; an older server sends none, and the prefix of the form (none there) goes in front.
        invoice_label: result.invoiceLabel || `${header.inv_prefix ?? ''}${result.invoiceNo || 0}`,
        fin_year: header.inv_fin_year,
        customer_name: header.customer_name,
        // The server's stored total; the form's figure was only an estimate.
        total: result.total ?? null,
        // Two documents: the form's total is for both, so there is no estimate to compare with the first one's.
        ...(result.documents && result.documents.length > 1 ? {} : { estimated_total: header.total }),
        ...(result.docType ? { doc_type: result.docType } : {}),
        ...(result.documents ? { documents: result.documents } : {}),
      };
      confirmClosed.later(() => {
        setSavedInvoiceData(saved);
        setShareError(null);
        setShowSuccessDialog(true);
      });
    }
    setShowConfirmSubmitDialog(false);
  };

  const handleCreateAnother = () => {
    setShowSuccessDialog(false);
    setSavedInvoiceData(null);
    resetFormState();
    // Step 1 of the stack is still open under this step: it asks for a fresh number itself.
    router.dismissTo('/invoice-form/step1');
  };

  const handleViewList = () => {
    const savedId = savedInvoiceData?.invoice_id;
    setShowSuccessDialog(false);
    setSavedInvoiceData(null);
    leaveForm(savedId);
  };

  const handlePrint = () => {
    printAnswered.current = false;
    successClosed.later(() => setShowPrintDialog(true));
    setShowSuccessDialog(false);
  };

  const handleSharePDF = async () => {
    if (!savedInvoiceData) return;

    setIsShareLoading(true);
    setShareError(null);
    try {
      // Extract year from fin_year string (e.g., '2025-26' -> 2025)
      const finYearNum = parseInt(header.inv_fin_year.split('-')[0], 10);

      // WH-151: a save that made two documents shares both, one after the other (the share API takes one file at a time).
      // WH-139: the file name carries the full number ("SRT/12" as "SRT-12").
      const documents = savedInvoiceData.documents && savedInvoiceData.documents.length > 1
        ? savedInvoiceData.documents.map((doc) => ({ number: doc.inv_no, label: invoiceLabelOf(doc.invoice_label, doc.inv_no) }))
        : [{ number: savedInvoiceData.invoice_no, label: invoiceLabelOf(savedInvoiceData.invoice_label, savedInvoiceData.invoice_no) }];
      for (const { number, label } of documents) {
        const pdfResult = await generateInvoicePDF(number, finYearNum);
        if (!pdfResult.success || !pdfResult.pdfUrl) {
          setShareError(pdfResult.refusal ? pdfRefusalSentence(pdfResult.refusal) : tr('invoice.review.pdfCreateFailed'));
          return;
        }
        const shareResult = await downloadAndSharePDF(pdfResult.pdfUrl, `Invoice_${invoiceFileName(label)}_FY${header.inv_fin_year}.pdf`);
        if (!shareResult.success) {
          setShareError(tr('invoice.review.pdfShareFailed'));
          return;
        }
      }
    } catch (error) {
      log.error('Share PDF error:', error);
      setShareError(tr('invoice.review.pdfShareFailed'));
    } finally {
      setIsShareLoading(false);
    }
  };

  // Cancelling Print returns to the dialog it was opened from.
  const handlePrintDismiss = () => {
    if (printAnswered.current) {
      printAnswered.current = false;
      return;
    }
    printClosed.later(() => setShowSuccessDialog(true));
    setShowPrintDialog(false);
  };

  const handlePrintConfirm = async (start: string, end: string) => {
    const result = await printInvoiceRange(start, end, printFinYear(header.inv_fin_year));
    printAnswered.current = true;
    if (result.success) {
      // WH-151: invoices the form did not print are named in the dialog, which stays open (Close returns to the saved-invoice
      // dialog); the form is left from there.
      const skippedNote = printSkippedNote(result);
      if (skippedNote) {
        printAnswered.current = false;
        showToast(tr('invoice.print.sent'));
        return skippedNote;
      }
      setShowPrintDialog(false);
      // The toast shows on the screen the form returns to.
      const message = end && end !== start
        ? tr('invoice.print.sentRange', { start: String(start), end: String(end) })
        : tr('invoice.print.sentOne', { number: formatIdentifier(start) });
      const savedId = savedInvoiceData?.invoice_id;
      setSavedInvoiceData(null);
      leaveForm(savedId);
      showToast(message);
    } else {
      // A failed or unconfirmed print needs a decision: the invoice dialog is back, with the reason drawn in it
      // (an alert over it would be a second Modal opening at the same time).
      printClosed.later(() => {
        setShareError(result.kind === 'tooMany' ? printFailureMessage(result) : tr(result.unconfirmed ? 'invoice.print.unconfirmed' : 'invoice.print.failed'));
        setShowSuccessDialog(true);
      });
      setShowPrintDialog(false);
    }
  };

  // Both walk every line: once per set of lines, not on each draw of the step.
  const totalQty = useMemo(() => items.reduce((sum, item) => sum + item.qty, 0), [items]);
  const groupCount = useMemo(() => new Set(items.map(invoiceGroupKey)).size, [items]);

  // The text of the save question is worked out only while it is open, and keeps its last text while it closes.
  const confirmMessage = useRef('');
  if (showConfirmSubmitDialog) confirmMessage.current = invoiceConfirmMessage(header, items);

  // The step circles and the Edit links go to the steps already in the stack.
  const handleStepPress = async (stepNumber: number) => {
    if (stepNumber === STEP_NUMBERS.REVIEW) return; // Already on this step
    await navigateToStep(stepNumber);
  };

  const confirmTitle = isEdit
    ? tr('invoice.review.updateTitle', { number: formatIdentifier(formLabel) })
    : tr('invoice.review.saveTitle', { number: formatIdentifier(formLabel) });
  const toggleSection = (section: string) => toggle(section as ReviewSectionId);
  const saveLabel = isEdit ? tr('invoice.review.saveInvoice') : tr('invoice.review.createInvoice');

  return (
    <View style={styles.container}>
      <InvoiceStepIndicator
        steps={invoiceSteps()}
        currentStep={STEP_NUMBERS.REVIEW}
        completedSteps={getCompletedSteps(STEP_NUMBERS.REVIEW)}
        onCancel={handleCancel}
        // The close button is the one way out while the answer is lost, and it warns that the invoice may be saved.
        cancelTitle={lostAnswer ? tr('invoice.steps.lostLeaveTitle') : undefined}
        // An edited invoice asks before the X only when something was changed since it opened; Back here goes to the step before.
        backOnFirstStep={isEdit ? { hasData: editChanged, enabled: false, exitRoute: '/invoices' } : undefined}
        // The question's buttons then read "Keep waiting" / "Leave anyway" (see GenericStepIndicatorHeader).
        disabled={lostAnswer}
        leaveWarning={lostAnswer ? tr('errors.lostAnswer.leaveWarning') : undefined}
        // The step circles go nowhere while the answer is lost, or while the invoice is read again (D1).
        onStepPress={lostAnswer || reloading ? undefined : handleStepPress}
        invoiceNo={header.inv_no > 0 ? formLabel : undefined}
        isEditMode={isEdit}
      />
      {lostAnswer && <LostAnswerNotice />}

      <KeyboardAwareScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={true}
        keyboardShouldPersistTaps="handled"
        enableOnAndroid={true}
        // WizardBottomBar keeps the focused field above itself (useRevealFocusedField): no automatic scroll, no keyboard room.
        enableAutomaticScroll={false}
        ref={scrollRef}
        {...scrollRef.revealHandlers}
      >
        <DocumentsPreviewNote state={documentsPreview} hasDiscount={header.discount > 0} />
        <ReviewCard testID="invoice-review">
          {/* Invoice details */}
          <ReviewSection
            id="details"
            testIDPrefix="invoice-review"
            title={tr('invoice.review.invoiceDetails')}
            onEdit={lostAnswer || reloading ? undefined : () => handleStepPress(STEP_NUMBERS.HEADER)}
            editLabel={tr('invoice.review.editDetailsA11y')}
            closedLine={[
              header.inv_no > 0 ? tr('invoice.review.closedInvoice', { number: formatIdentifier(formLabel) }) : null,
              formatInvoiceDate(header.inv_date) || null,
              header.customer_name || null,
            ].filter(Boolean).join(' · ')}
            spokenClosedLine={[
              header.inv_no > 0 ? tr('invoice.review.closedInvoice', { number: formatIdentifier(formLabel) }) : null,
              formatSpokenInvoiceDate(header.inv_date) || null,
              header.customer_name || null,
            ].filter(Boolean).join(' · ')}
            open={openSection === 'details'}
            onToggle={toggleSection}
            first
          >
            <ReviewKeyValues>
              <ReviewKeyValue label={tr('common.invoiceNumber')} value={header.inv_no > 0 ? formatIdentifier(formLabel) : EMPTY} emphasized first />
              <ReviewKeyValue label={tr('invoice.form.invoiceDate')} value={formatInvoiceDate(header.inv_date) || EMPTY} spokenValue={formatSpokenInvoiceDate(header.inv_date) || EMPTY} />
              <ReviewKeyValue label={tr('invoice.label.financialYear')} value={header.inv_fin_year ? formatFinancialYear(header.inv_fin_year) : EMPTY} />
              <ReviewKeyValue label={tr('common.grn')} value={header.gr_no ? formatIdentifier(header.gr_no) : EMPTY} />
              <ReviewKeyValue label={tr('common.customer')} value={header.customer_name || EMPTY} />
              <ReviewKeyValue label={tr('invoice.label.oneTimeCharge')} value={header.one_time_charge ? tr('common.yes') : tr('common.no')} />
            </ReviewKeyValues>
          </ReviewSection>

          {/* Items: one row per group */}
          <ReviewSection
            id="items"
            testIDPrefix="invoice-review"
            title={tr('common.items')}
            count={groupCount}
            onEdit={lostAnswer || reloading ? undefined : () => handleStepPress(STEP_NUMBERS.ITEMS)}
            editLabel={tr('invoice.review.editItemsA11y')}
            closedLine={formatPackages(totalQty, sharedPackaging(items.map((item) => item.packaging)))}
            open={openSection === 'items'}
            onToggle={toggleSection}
            deferBody
          >
            <InvoiceReviewItemsTable items={items} />
          </ReviewSection>

          {/* Charges: storage, labour, tax, discount, rounding and the one total */}
          <ReviewSection
            id="charges"
            testIDPrefix="invoice-review"
            title={tr('invoice.review.charges')}
            tag={reasonRequired || zeroChargeReasonRequired ? tr('invoice.review.reasonNeeded') : undefined}
            closedLine={reasonRequired || zeroChargeReasonRequired ? null : tr('invoice.review.closedCharges', { amount: formatInvoiceAmount(header.total) })}
            open={openSection === 'charges'}
            onToggle={toggleSection}
          >
            <InvoiceCalculationSummary
              header={header}
              items={items}
              onDiscountChange={updateDiscountAmount}
              onDiscountErrorChange={setDiscountError}
              onDiscountReasonChange={handleDiscountReasonChange}
              reasonRequired={reasonRequired}
              onZeroChargeReasonChange={handleZeroChargeReasonChange}
              zeroChargeReasonRequired={zeroChargeReasonRequired}
              showErrors={showErrors}
              focusRequest={focusRequest}
              locked={lostAnswer}
            />
          </ReviewSection>
        </ReviewCard>
      </KeyboardAwareScrollView>

      {/* Bottom action bar */}
      <WizardBottomBar
        currentStep={STEP_NUMBERS.REVIEW}
        totalSteps={3}
        scrollRef={scrollRef}
        onPrevious={handleBack}
        // No way to another step while the answer of the save is lost (D22) or the invoice is read again (D1), and no
        // second Save or Update.
        showPrevious={!lostAnswer && !reloading}
        previousAccessibilityLabel={tr('invoice.review.backToItems')}
        onNext={handleSubmit}
        nextLabel={saveLabel}
        nextDisabled={lostAnswer || reloading}
        isLoading={isSaving}
        loadingLabel={tr(isEdit ? 'invoice.review.saving' : 'invoice.review.creating')}
        needsConnectionTestID={needsConnection ? 'invoice-form-bottom-bar-needs-connection' : undefined}
      />

      {/* Success Dialog */}
      <InvoiceSuccessDialog
        isVisible={showSuccessDialog}
        invoiceData={savedInvoiceData}
        onCreateAnother={handleCreateAnother}
        onViewList={handleViewList}
        onPrint={handlePrint}
        onSharePDF={handleSharePDF}
        isShareLoading={isShareLoading}
        shareError={shareError}
        isEditMode={isEdit}
        onDismissed={successClosed.onDismissed}
      />

      {/* Print Dialog */}
      <PrintRangeDialog
        visible={showPrintDialog}
        onDismiss={handlePrintDismiss}
        onDismissed={printClosed.onDismissed}
        onConfirm={handlePrintConfirm}
        title={tr('invoice.print.title')}
        defaultNumber={savedInvoiceData?.invoice_no?.toString() || ''}
        defaultEndNumber={
          savedInvoiceData?.documents && savedInvoiceData.documents.length > 1
            ? String(savedInvoiceData.documents[savedInvoiceData.documents.length - 1].inv_no)
            : undefined
        }
        entity="invoice"
        placeholder={tr('invoice.print.example', { example: '123' })}
      />

      {/* Error Dialog */}
      <ConfirmDialog
        visible={errorDialog.visible}
        title={errorDialog.title}
        message={errorDialog.message}
        confirmText={tr('common.close')}
        cancelText=""
        onConfirm={closeError}
        onCancel={closeError}
        variant="warning"
        icon="alert-circle"
        onDismissed={errorClosed.onDismissed}
      />

      {/* Confirm Submit Dialog: busy while the save runs */}
      <ConfirmDialog
        visible={showConfirmSubmitDialog}
        title={confirmTitle}
        message={confirmMessage.current}
        confirmText={saveLabel}
        cancelText={tr('common.cancel')}
        onConfirm={performSubmit}
        onCancel={() => setShowConfirmSubmitDialog(false)}
        variant="default"
        icon={isEdit ? 'pencil-outline' : 'check-circle'}
        busy={isSaving}
        onDismissed={confirmClosed.onDismissed}
      />
    </View>
  );
}

export default InvoiceReviewStep;
