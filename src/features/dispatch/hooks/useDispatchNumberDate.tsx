/**
 * The number and the date of the Dispatch form, as the header's two buttons (WH-444, both steps).
 *
 * `useDispatchNumberDate` holds what the buttons open: the "Dispatch number" dialog (a new dispatch only; any number may be
 * typed, a used one is refused in the dialog with today's message) and the date picker (not for a dispatch that is on an
 * invoice). `DispatchNumberDateDialogs` draws them. `indicator` is spread on the `DispatchStepIndicator`.
 */
import React, { useState } from 'react';
import { NumberDateDialogs } from '@/components/NumberDateDialogs';
import { checkDispatchExists } from '@/features/dispatch/services/dispatchFormService';
import { numberBoxPlaceholder } from '@/features/numbering/numberingModel';
import { formatIdentifier, normalizeDigits, t as tr } from '@/i18n';
import { showAlert } from '@/utils/alert';
import type { UseDispatchFormReturn } from '@/hooks/useDispatchForm';
import { documentNumberState } from '@/utils/documentNumberCheck';
import { toLocalISODate } from '@/utils/formatters';

/** The parts of the form the two buttons need. */
export type DispatchNumberDateForm = Pick<
  UseDispatchFormReturn,
  | 'header'
  | 'validationErrors'
  | 'isCreateMode'
  | 'isGeneratingNumber'
  | 'invoicedNumber'
  | 'numberHint'
  | 'numberReason'
  | 'updateHeaderField'
  | 'handleDispNoChange'
>;

export function useDispatchNumberDate(form: DispatchNumberDateForm) {
  const { header, validationErrors, isCreateMode, isGeneratingNumber, invoicedNumber, numberHint, numberReason, updateHeaderField, handleDispNoChange } = form;

  // Open from the start when a refused number sent the person back to step 1 (the dialog then shows the error).
  const [numberDialogOpen, setNumberDialogOpen] = useState(isCreateMode && !!validationErrors.disp_no);
  const [numberDraft, setNumberDraft] = useState(header.disp_no);
  const [numberDialogError, setNumberDialogError] = useState<string | null>(null);
  const [numberChecking, setNumberChecking] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);

  // Edit: a dispatch that is on an invoice keeps its date and its number until the invoice is deleted or edited (D2).
  const dateAndNumberLocked = !isCreateMode && invoicedNumber !== null && invoicedNumber !== undefined;

  // Why the date of an invoiced dispatch cannot be changed.
  const invoicedReason = tr('dispatch.refusal.dispatchInvoiced', { dispatch: formatIdentifier(header.disp_no), invoice: formatIdentifier(invoicedNumber ?? '') });

  const openNumberDialog = () => {
    setNumberDraft(header.disp_no);
    setNumberDialogError(null);
    setNumberDialogOpen(true);
  };

  // Save: a used number is refused in the dialog with today's message; any other number the server accepts is kept.
  const saveNumber = async () => {
    if (numberChecking) return;
    const number = normalizeDigits(numberDraft).toUpperCase().replace(/\s+/g, '');
    setNumberChecking(true);
    try {
      const result = await checkDispatchExists(number);
      const state = documentNumberState({ exists: result.exists, id: result.dispatchId, error: result.error }, null);
      if (state === 'taken') {
        const taken = result.dispNo ?? number;
        setNumberDialogError(
          result.customerName
            ? tr('dispatch.wizard.numberTakenFor', { number: formatIdentifier(taken), customer: result.customerName })
            : tr('dispatch.wizard.numberTaken', { number: formatIdentifier(taken) })
        );
        return;
      }
      handleDispNoChange(number);
      setNumberDialogOpen(false);
    } finally {
      setNumberChecking(false);
    }
  };

  const confirmDate = (params: { date: Date | undefined }) => {
    setShowDatePicker(false);
    if (params.date) updateHeaderField('disp_date', toLocalISODate(params.date));
  };

  return {
    dateAndNumberLocked,
    numberDialogOpen,
    /** What to spread on `DispatchStepIndicator`: the number and the date as buttons. */
    indicator: {
      // With no number offered the button says what it opens ("Dispatch number").
      dispNo: header.disp_no || (isCreateMode && !isGeneratingNumber ? tr('dispatch.form.numberDialogTitle') : ''),
      dispDate: header.disp_date,
      // Edit: the number is kept; it shows with a lock and a tap says why (design section 9).
      onNumberPress: isCreateMode
        ? isGeneratingNumber
          ? undefined
          : openNumberDialog
        : () => showAlert(tr('dispatch.form.numberDialogTitle'), tr('dispatch.form.numberLockedReason'), [{ text: tr('common.ok') }]),
      numberLocked: !isCreateMode,
      numberHint: tr('dispatch.form.numberLockedReason'),
      dateLocked: dateAndNumberLocked,
      dateHint: invoicedReason,
      onDatePress: dateAndNumberLocked
        ? () =>
            showAlert(tr('common.date'), invoicedReason, [{ text: tr('common.ok') }])
        : () => setShowDatePicker(true),
    },
    dialogs: {
      numberDialogOpen,
      numberDraft,
      numberDialogError,
      numberChecking,
      showDatePicker,
      numberHint,
      numberReason,
      refusedNumber: validationErrors.disp_no,
      date: header.disp_date,
      setNumberDraft,
      setNumberDialogError,
      closeNumberDialog: () => setNumberDialogOpen(false),
      closeDatePicker: () => setShowDatePicker(false),
      saveNumber,
      confirmDate,
    },
  };
}

export type DispatchNumberDate = ReturnType<typeof useDispatchNumberDate>;

export function DispatchNumberDateDialogs({ control }: { control: DispatchNumberDate }) {
  const d = control.dialogs;
  // The number of a new dispatch: any number may be typed; a used one is refused in the dialog with today's message
  return (
    <NumberDateDialogs
      numberDialogOpen={d.numberDialogOpen}
      numberTitle={tr('dispatch.form.numberDialogTitle')}
      numberDraft={d.numberDraft}
      numberDialogError={d.numberDialogError}
      refusedNumber={d.refusedNumber}
      numberChecking={d.numberChecking}
      placeholder={numberBoxPlaceholder(d.numberHint, d.numberReason, 'I####')}
      numberTestID="dispatch-number-field"
      setNumberDraft={d.setNumberDraft}
      setNumberDialogError={d.setNumberDialogError}
      closeNumberDialog={d.closeNumberDialog}
      saveNumber={d.saveNumber}
      showDatePicker={d.showDatePicker}
      date={d.date}
      latestDate={new Date()}
      dateLabel={tr('dispatch.form.chooseDate')}
      closeDatePicker={d.closeDatePicker}
      confirmDate={d.confirmDate}
    />
  );
}
