/**
 * Invoice step 2, Items: the lines of the GRN grouped by item, with their
 * prices, as one card for each item and mark (InvoiceItemsEditor). The dispatch
 * lines of a card are closed behind a toggle at its bottom; Next (checkAll) opens a
 * closed card whose figure is wrong. One screen
 * for a new invoice and for an edit (`mode`); the logic is
 * useInvoiceForm({ mode, step: 2 }).
 */

import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { InlineValidation } from '@/components/fiori/InlineValidation';
import { Button } from '@/components/ui/Button';
import { space } from '@/theme/tokens';
import WizardBottomBar from '@/components/WizardBottomBar';
import { router, type Href } from 'expo-router';
import { useThemedStyles } from '@/hooks/useTheme';
import { useInvoiceForm } from '@/hooks/useInvoiceForm';
import { useAppStore } from '@/store/hooks';
import { useBlurOnKeyboardHide } from '@/hooks/useBlurOnKeyboardHide';
import { useBackHandler } from '@/hooks/useBackHandler';
import { InvoiceItemsEditor, type InvoiceItemsEditorHandle } from '@/features/invoice/components/items/InvoiceItemsEditor';
import { useRevealScrollRef } from '@/hooks/useRevealFocusedField';
import { InvoiceStepIndicator, invoiceSteps } from '@/components/InvoiceStepIndicator';
import { STEP_NUMBERS, getCompletedSteps, makeInvoiceWizardStyles } from '@/constants/invoiceSteps';
import { t as tr } from '@/i18n';
import { getLanguage } from '@/i18n/language';
import type { InvoiceStepProps } from './InvoiceDetailsStep';
import { invoiceFormExitRoute, takeAutoAdvance } from '@/features/invoice/utils/invoiceFormOrigin';

export function InvoiceItemsStep({ mode }: InvoiceStepProps) {
  // Closing the keyboard lets go of the field it was for (its text is formatted and checked).
  useBlurOnKeyboardHide();
  const isEdit = mode === 'edit';
  const styles = useThemedStyles(makeInvoiceWizardStyles);

  const {
    header,
    items,
    itemOverrides,
    invoiceId,
    isChanged: editChanged,
    updateItemPricing,
    applyGroupPricing,
    applySavedRatesToLines,
    navigateToStep,
    resetFormState,
  } = useInvoiceForm({ mode, step: STEP_NUMBERS.ITEMS });

  const editorRef = useRevealScrollRef<InvoiceItemsEditorHandle>();

  // Dialog states for dark mode compliance
  const [errorDialog, setErrorDialog] = useState<{ visible: boolean; title: string; message: string }>({
    visible: false,
    title: '',
    message: '',
  });
  const [helpVisible, setHelpVisible] = useState(false);

  const showError = useCallback((title: string, message: string) => {
    setErrorDialog({ visible: true, title, message });
  }, []);

  // The steps of this form, for the Android Back key: Back goes to the step before.
  const stepBasePath = isEdit ? `/invoice-edit/${invoiceId}/step` : '/invoice-form/step';
  useBackHandler({
    currentStep: STEP_NUMBERS.ITEMS,
    totalSteps: 3,
    stepBasePath,
    exitRoute: '/invoices',
  });

  // Stable between keystrokes, so the editor (and its memos) see the same props when only a figure changed.
  const handleItemUpdate = useCallback(
    (tempId: string, field: string, value: number) => updateItemPricing(tempId, { [field]: value }),
    [updateItemPricing]
  );
  const language = getLanguage();
  // WH-511: the GRN's dispatches to another customer are not on this invoice. Said above the first line, and read first.
  const otherCustomerDispatches = header.other_customer_dispatches ?? 0;
  const listHeader = useMemo(
    () => (
      <>
        {otherCustomerDispatches > 0 && (
          <View style={localStyles.notice}>
            <InlineValidation
              variant="info"
              message={tr('invoice.items.otherCustomerDispatches', { count: otherCustomerDispatches })}
              testID="invoice-items-other-customer-dispatches"
            />
          </View>
        )}
        <Button
          type="tertiary"
          leftIcon="information-outline"
          onPress={() => setHelpVisible(true)}
        >
          {tr('invoice.items.howPricingWorks')}
        </Button>
      </>
    ),
    // `language` is not read inside: the texts are, and they follow it.
    [language, otherCustomerDispatches]
  );

  // The handlers below are stable: they read what they need at press time (the latest hook functions from this ref,
  // the lines from the store), so a figure typed on a line does not give the step indicator, the bottom bar or the
  // dialogs new props, and only what shows the changed figures draws again.
  const store = useAppStore();
  const latest = useRef({ navigateToStep, resetFormState, isEdit, invoiceId, showError });
  latest.current = { navigateToStep, resetFormState, isEdit, invoiceId, showError };

  const handleBack = useCallback(async () => {
    await latest.current.navigateToStep(STEP_NUMBERS.HEADER);
  }, []);

  const handleCancel = useCallback(() => {
    const { isEdit: editing, invoiceId: id, resetFormState: reset } = latest.current;
    if (editing) {
      router.dismissTo(`/invoice-details/${id}` as Href);
      return;
    }
    // WH-162: back to the GRN details the form was opened from, else the Invoices tab.
    const exitRoute = invoiceFormExitRoute();
    reset();
    router.dismissTo(exitRoute as Href);
  }, []);

  const handleNext = useCallback(async () => {
    // A figure still holds text that was not accepted: show it, focus the first, and stay.
    if ((editorRef.current?.checkAll() ?? 0) > 0) return;

    // A charge of 0 is allowed; its reason is asked for on the review step.
    // A line without a duration is not: it would be charged for no time at all.
    const invalidItems = store.getState().invoiceForm.items.filter((item) => item.duration === 0);

    if (invalidItems.length > 0) {
      latest.current.showError(
        tr('invoice.items.checkPricesTitle'),
        tr('invoice.items.zeroDuration', { count: invalidItems.length })
      );
      return;
    }

    // Everything else the items check refuses (a duration under half a month,
    // days below 0, a rate out of range) is reported in its own words.
    await latest.current.navigateToStep(STEP_NUMBERS.REVIEW);
  }, [store]);

  // WH-162: a form opened from GRN details goes on to Review as Next would, with Next's own checks: a line the form
  // would not let through (no rate, no duration) keeps it here with today's message. Once, when the step opens.
  useEffect(() => {
    if (isEdit || !takeAutoAdvance('items')) return;
    void handleNext();
  }, []);

  const handleStepPress = useCallback(async (stepNumber: number) => {
    if (stepNumber === STEP_NUMBERS.ITEMS) return; // Already on this step
    if (stepNumber === STEP_NUMBERS.HEADER) {
      await handleBack();
    } else if (stepNumber === STEP_NUMBERS.REVIEW) {
      await handleNext();
    }
  }, [handleBack, handleNext]);

  const invoiceNo = header.inv_no > 0 ? `${header.inv_prefix ?? ''}${header.inv_no}` : undefined;
  // Elements kept between keystrokes (same element, no draw). The texts follow `language`.
  const stepIndicator = useMemo(
    () => (
      <InvoiceStepIndicator
        steps={invoiceSteps()}
        currentStep={STEP_NUMBERS.ITEMS}
        completedSteps={getCompletedSteps(STEP_NUMBERS.ITEMS)}
        onCancel={handleCancel}
        // An edited invoice asks before the X only when something was changed since it opened; Back here goes to the step before.
        backOnFirstStep={isEdit ? { hasData: editChanged, enabled: false, exitRoute: '/invoices' } : undefined}
        onStepPress={handleStepPress}
        invoiceNo={invoiceNo}
        isEditMode={isEdit}
      />
    ),
    // `language` is not read inside: the texts are, and they follow it.
    [handleCancel, handleStepPress, invoiceNo, isEdit, editChanged, language]
  );
  const bottomBar = useMemo(
    () => (
      <WizardBottomBar
        currentStep={STEP_NUMBERS.ITEMS}
        totalSteps={3}
        scrollRef={editorRef}
        onPrevious={handleBack}
        previousAccessibilityLabel={tr('invoice.items.backToDetails')}
        onNext={handleNext}
        nextLabel={tr('components.wizard.review')}
      />
    ),
    [handleBack, handleNext, language]
  );
  const closeHelp = useCallback(() => setHelpVisible(false), []);
  const closeError = useCallback(() => setErrorDialog({ visible: false, title: '', message: '' }), []);
  const dialogs = useMemo(
    () => (
      <>
        {/* How pricing works */}
        <ConfirmDialog
          visible={helpVisible}
          title={tr('invoice.items.howPricingWorks')}
          message={tr('invoice.items.helpMessage')}
          confirmText={tr('common.close')}
          cancelText=""
          onConfirm={closeHelp}
          onCancel={closeHelp}
          icon="information"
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
        />
      </>
    ),
    [helpVisible, errorDialog, closeHelp, closeError, language]
  );

  return (
    <View style={styles.container}>
      {stepIndicator}

      {/* The editor is the page's scroll container: the content above the cards goes in its header */}
      <InvoiceItemsEditor
        ref={editorRef}
        {...editorRef.revealHandlers}
        items={items}
        oneTime={!!header.one_time_charge}
        itemOverrides={itemOverrides}
        onItemUpdate={handleItemUpdate}
        onBulkEdit={applyGroupPricing}
        onRestoreRates={applySavedRatesToLines}
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        ListHeaderComponent={listHeader}
      />

      {bottomBar}

      {dialogs}
    </View>
  );
}

// The list header lines its content up at the start; the strip takes the full width, with the help button under it.
const localStyles = StyleSheet.create({
  notice: { alignSelf: 'stretch', marginBottom: space.sm },
});

export default InvoiceItemsStep;
