/**
 * The dialogs of saving a GRN (`useGrnSave`): the question before it, photos that did not upload, saved on this phone, and the
 * success dialog with its print dialog. Drawn by the Review step and by the check screen of a photographed page (WH-706).
 */
import { useState } from 'react';
import { router } from 'expo-router';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DocumentSuccessDialog } from '@/components/DocumentSuccessDialog';
import { PrintRangeDialog } from '@/components/PrintRangeDialog';
import type { GrnSave } from '@/features/grn/hooks/useGrnSave';
import { isGrnNumberPending } from '@/features/grn/utils/grnSaveTexts';
import { photosNotUploadedMessage } from '@/features/grn/utils/photoSaveReport';
import { waitForSyncAfterWrite } from '@/features/phone-copy/syncEngine';
import { OfflineSavedDialog } from '@/features/unsent/OfflineSavedDialog';
import { useAfterClosed } from '@/hooks/useAfterClosed';
import type { UseGRNFormReturn } from '@/hooks/useGRNForm';
import { formatIdentifier, t as tr } from '@/i18n';
import { generateGRNPDF, pdfRefusalSentence } from '@/services/pdf-service';
import { printFailureMessage, printGRNRange } from '@/services/print-service';
import { showAlert } from '@/utils/alert';
import { invoiceFileName } from '@/utils/invoiceLabel';
import { createLogger, loggableError } from '@/utils/logger';
import { downloadAndSharePDF } from '@/utils/shareDocument';
import { showToast } from '@/utils/toast';

const log = createLogger('grn');

export interface GrnSaveDialogsProps {
  save: GrnSave;
  form: Pick<UseGRNFormReturn, 'header' | 'items' | 'isCreateMode' | 'resetFormState'>;
  /** The question's button: the same words as the form's own Create or Save button. */
  confirmText: string;
  /** The question's sentence for an edit (with the orders it changes); a new GRN has its own. */
  editMessage?: string;
  onConfirm: () => void;
  /** Opens the camera for the next register page: a GRN from a photographed page only. */
  onScanNext?: () => void;
}

export function GrnSaveDialogs({ save, form, confirmText, editMessage, onConfirm, onScanNext }: GrnSaveDialogsProps) {
  const { header, items, isCreateMode, resetFormState } = form;
  const { documentNumber, offlineSaved, photosNotUploaded, setOfflineSaved, setShowConfirmDialog, setShowSuccessDialog } = save;
  const [isShareLoading, setIsShareLoading] = useState(false);
  const [showPrintDialog, setShowPrintDialog] = useState(false);
  const successClosed = useAfterClosed(save.showSuccessDialog);

  const handleSharePDF = async () => {
    if (!documentNumber) return;
    setIsShareLoading(true);
    try {
      const pdfResult = await generateGRNPDF(documentNumber);
      if (!pdfResult.success || !pdfResult.pdfUrl) {
        showToast(pdfResult.refusal ? pdfRefusalSentence(pdfResult.refusal) : tr('grn.review.pdfCreateFailed'));
        return;
      }

      const shareResult = await downloadAndSharePDF(pdfResult.pdfUrl, `GRN_${invoiceFileName(documentNumber)}.pdf`);
      if (!shareResult.success) {
        showToast(tr('grn.review.pdfShareFailed'));
      }
    } catch (error) {
      log.error('Share PDF error', loggableError(error));
      showToast(tr('grn.review.pdfShareFailed'));
    } finally {
      setIsShareLoading(false);
    }
  };

  const handleCreateAnother = async () => {
    setShowSuccessDialog(false);
    // The list this leaves onto must show the GRN just saved (WH-299): wait, bounded, for the sync that brings it in.
    await waitForSyncAfterWrite();
    resetFormState();
    router.replace(isCreateMode ? '/grn-form/step1' : '/grn');
  };

  const handleViewList = async () => {
    setShowSuccessDialog(false);
    // The list shows the GRN just saved (WH-299): wait, bounded, for the sync that brings it in.
    await waitForSyncAfterWrite();
    if (!isCreateMode) {
      resetFormState();
    }
    router.replace('/grn');
  };

  const handlePrint = () => {
    if (!documentNumber && header.gr_no) {
      save.setDocumentNumber(header.gr_no);
    }
    setShowSuccessDialog(false);
    setShowPrintDialog(true);
  };

  return (
    <>
      <ConfirmDialog
        visible={save.showConfirmDialog}
        title={tr(
          isCreateMode ? (isGrnNumberPending(header.gr_no) ? 'grn.review.confirmCreateTitlePending' : 'grn.review.confirmCreateTitle') : 'grn.review.confirmSaveTitle',
          { number: formatIdentifier(header.gr_no) }
        )}
        message={editMessage ?? tr('grn.review.confirmCreateMessage', { count: items.length })}
        confirmText={confirmText}
        cancelText={tr('common.cancel')}
        onConfirm={onConfirm}
        onCancel={() => setShowConfirmDialog(false)}
        variant="default"
        icon={isCreateMode ? 'check-circle' : 'pencil-outline'}
      />

      {/* Photos of the saved GRN that did not upload */}
      <ConfirmDialog
        visible={photosNotUploaded !== null}
        title={tr('grn.review.photosNotUploadedTitle')}
        message={photosNotUploaded ? photosNotUploadedMessage(documentNumber, photosNotUploaded.failed) : ''}
        confirmText={tr('grn.review.retryPhotos')}
        cancelText={tr('grn.review.continueWithoutPhotos')}
        onConfirm={() => void save.retryPhotos()}
        onCancel={save.continueWithoutPhotos}
        variant="warning"
        icon="image-off-outline"
        dismissible={false}
      />

      <OfflineSavedDialog
        isVisible={offlineSaved !== null}
        document="grn"
        customer={offlineSaved?.customer ?? ''}
        number={offlineSaved?.number}
        afterEarlierEntries={offlineSaved?.afterEarlierEntries ?? false}
        onView={() => {
          const localId = offlineSaved?.localId;
          setOfflineSaved(null);
          void router.replace(localId ? `/grn-details/${localId}` : '/grn');
        }}
        onCreateAnother={() => {
          setOfflineSaved(null);
          void router.replace('/grn-form/step1');
        }}
      />

      <DocumentSuccessDialog
        isVisible={save.showSuccessDialog}
        entity="grn"
        documentData={save.successDialogData}
        onCreateAnother={() => void handleCreateAnother()}
        onViewList={() => void handleViewList()}
        onPrint={handlePrint}
        onSharePDF={() => void handleSharePDF()}
        isShareLoading={isShareLoading}
        isEditMode={!isCreateMode}
        onScanNext={
          onScanNext
            ? () => {
                // The camera is a Modal too: it opens once this one is gone.
                successClosed.later(onScanNext);
                setShowSuccessDialog(false);
              }
            : undefined
        }
        onDismissed={successClosed.onDismissed}
      />

      <PrintRangeDialog
        visible={showPrintDialog}
        onDismiss={() => {
          setShowPrintDialog(false);
          if (!isCreateMode) {
            // The form is reset only when the screen is left, so no empty form shows during the wait (WH-394).
            void waitForSyncAfterWrite().then(() => {
              resetFormState();
              router.replace('/grn');
            });
          } else {
            // Back to the choices of the created GRN, not to a form that could be sent again.
            setShowSuccessDialog(true);
          }
        }}
        onConfirm={async (start, end) => {
          const result = await printGRNRange(start, end);
          if (result.success) {
            showToast(tr('grn.review.printSent'));
          } else {
            // A dialog, not the toast: the screen is left (edit) or covered by the success
            // dialog (create) at once, and a failure is something the person must act on.
            // The unconfirmed one must not invite a reprint.
            showAlert(
              tr(result.unconfirmed ? 'grn.review.printUnconfirmedTitle' : 'grn.review.printFailedTitle'),
              result.kind === 'tooMany' ? printFailureMessage(result) : tr(result.unconfirmed ? 'grn.review.printUnconfirmed' : 'grn.review.printFailed')
            );
          }
          // Leaving the step is the dialog's onDismiss above, which the dialog calls after this.
          setShowPrintDialog(false);
        }}
        title={tr('grn.details.printTitle')}
        defaultNumber={documentNumber || header.gr_no || ''}
        entity="grn"
        placeholder={tr('grn.form.forExample', { example: 'Z0797' })}
      />
    </>
  );
}
