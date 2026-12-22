/**
 * The dialogs of the Dispatch form's save (WH-444: moved from the Review step): "Create dispatch?" (busy until the save has
 * answered), photos not uploaded, the success dialog with print and share (new dispatch), the print range, and the
 * "saved" dialog of an edit that changed orders. Fed by `useDispatchSave`.
 */
import React from 'react';
import { router } from 'expo-router';
import { t as tr, formatIdentifier } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DocumentSuccessDialog } from '@/components/DocumentSuccessDialog';
import { PrintRangeDialog } from '@/components/PrintRangeDialog';
import { withOrderEffects } from '@/services/orderEffects';
import { printFailureMessage, printDispatchRange } from '@/services/print-service';
import type { DispatchSave } from '@/features/dispatch/hooks/useDispatchSave';

export function DispatchSaveDialogs({ save }: { save: DispatchSave }) {
  const d = save.dialogs;
  const submitLabel = d.isCreateMode ? tr('dispatch.review.createDispatch') : tr('dispatch.review.saveChanges');

  return (
    <>
      {/* Confirm Submit Dialog; busy until the save has answered */}
      <ConfirmDialog
        visible={d.showConfirmDialog}
        title={tr(d.isCreateMode ? 'dispatch.review.confirmCreateTitle' : 'dispatch.review.confirmSaveTitle', {
          number: formatIdentifier(d.header.disp_no),
        })}
        message={withOrderEffects(
          tr(d.isCreateMode ? 'dispatch.review.confirmCreateMessage' : 'dispatch.review.confirmSaveMessage', {
            count: d.itemCount,
          }),
          d.orderEffects
        )}
        confirmText={submitLabel}
        cancelText={tr('common.cancel')}
        onConfirm={d.handleConfirmSubmit}
        onCancel={() => d.setShowConfirmDialog(false)}
        variant="default"
        icon={d.isCreateMode ? 'check-circle' : 'pencil-outline'}
        busy={d.isSubmitting || d.isSaving}
        onDismissed={d.runAfterDialog}
      />

      {/* Photos of the created dispatch that did not upload */}
      <ConfirmDialog
        visible={d.photosNotUploaded !== null}
        title={tr('dispatch.review.photosNotUploadedTitle')}
        message={d.photosNotUploaded ? d.photosNotUploadedMessage(d.photosNotUploaded.failed) : ''}
        confirmText={tr('dispatch.review.retryPhotos')}
        cancelText={tr('dispatch.review.continueWithoutPhotos')}
        onConfirm={() => void d.handleRetryPhotos()}
        onCancel={d.handleContinueWithoutPhotos}
        variant="warning"
        icon="image-off-outline"
        dismissible={false}
        // Giving the photos up is the button's choice, not the Back key's (it used to take that way and drop the files unasked).
        ignoreBack
        busy={d.isRetryingPhotos}
        onDismissed={d.runAfterDialog}
      />

      {/* Success Dialog (create mode) */}
      {d.isCreateMode && (
        <DocumentSuccessDialog
          isVisible={d.showSuccessDialog}
          entity="dispatch"
          documentData={d.successDialogData}
          onCreateAnother={() => void d.handleCreateAnother()}
          onViewList={() => void d.handleViewList()}
          onPrint={d.handlePrint}
          onSharePDF={() => void d.handleSharePDF()}
          isShareLoading={d.isShareLoading}
          shareError={d.shareError}
        />
      )}

      {/* Print Dialog (create mode) */}
      {d.isCreateMode && (
        <PrintRangeDialog
          visible={d.showPrintDialog}
          onDismiss={() => {
            d.setShowPrintDialog(false);
            d.resetFormState();
            void router.replace('/dispatch');
            // After a failed print the toasts wait for the alert's button: a toast under the alert is lost
            if (!d.isPrintAlertOpen()) d.flushToasts();
          }}
          onConfirm={async (start, end) => {
            const result = await printDispatchRange(start, end);
            if (result.success) {
              d.queueToast(
                result.print_job?.cups_job_id
                  ? tr('dispatch.review.printSentWithJob', { job: String(result.print_job.cups_job_id) })
                  : tr('dispatch.review.printSent')
              );
            } else {
              // A dialog, not a toast: the step is left at once, and a failure is
              // something the person must act on. The unconfirmed one must not invite a reprint.
              // The queued toasts ("Order fulfilled...") are said when the person closes it.
              d.setPrintAlertOpen(true);
              showAlert(
                tr(result.unconfirmed ? 'dispatch.review.printUnconfirmedTitle' : 'dispatch.review.printFailedTitle'),
                result.kind === 'tooMany' ? printFailureMessage(result) : tr(result.unconfirmed ? 'dispatch.review.printUnconfirmed' : 'dispatch.review.printFailed'),
                [{ text: tr('common.ok'), onPress: () => { d.setPrintAlertOpen(false); d.flushToasts(); } }],
                { onDismiss: () => { d.setPrintAlertOpen(false); d.flushToasts(); } }
              );
            }
            // Leaving the step is the dialog's onDismiss above, which the dialog calls after this.
            d.setShowPrintDialog(false);
          }}
          title={tr('dispatch.review.printTitle')}
          defaultNumber={d.createdDispatchNumber}
          entity="dispatch"
          placeholder={tr('dispatch.review.printPlaceholder', { example: 'D001' })}
        />
      )}

      {/* Edit Success Dialog (edit mode) */}
      <ConfirmDialog
        visible={d.showEditSuccessDialog}
        title={tr('dispatch.review.savedTitle', { number: formatIdentifier(d.header.disp_no) })}
        message={withOrderEffects([tr('dispatch.review.savedMessage'), d.editOrderSynced ? tr('dispatch.refusal.orderSynced') : null].filter(Boolean).join('\n'), d.editOrderEffects, 'doneLead')}
        confirmText={tr('dispatch.review.viewDispatch')}
        cancelText=""
        onConfirm={() => d.finishEdit(false)}
        onCancel={() => d.finishEdit(false)}
        variant="default"
        icon="check-circle"
      />
    </>
  );
}

export default DispatchSaveDialogs;
