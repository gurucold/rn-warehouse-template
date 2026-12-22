/**
 * The number and the date of the GRN form (WH-447, WH-592).
 *
 * `useGrnNumberDate` holds the rules (who may change the number and when, "Given when sent" offline, the note about typed
 * numbers, the locked date of an invoiced GRN) and what opens the "GRN number" dialog and the date picker.
 * `GrnNumberDateDialogs` draws them. `idLine` passes only the GRN number to `GRNStepIndicator` across all three steps,
 * while `GrnHeaderStep` (Step 1) renders the Date field and calls `openDatePicker` / reads `dateLocked`. The dialogs are
 * the shared `NumberDateDialogs`, as on the Dispatch form (`useDispatchNumberDate`).
 */
import React, { useState } from 'react';
import { NumberDateDialogs } from '@/components/NumberDateDialogs';
import type { StepHeaderIdLineProps } from '@/components/StepHeaderIdLine';
import { checkGrnExists } from '@/features/grn/services/grnFormService';
import { step1Schema } from '@/features/grn/schemas/grnValidation';
import { heldIdOfRoute } from '@/features/holding/heldForm';
import { numberBoxNote, numberBoxPlaceholder } from '@/features/numbering/numberingModel';
import { getFormNumberMode, typedNumberUsed, useFormNumberMode, useNumberModeHelp } from '@/features/unsent/formNumberMode';
import { useUnsentGrnEditState } from '@/features/unsent/editUnsentGrn';
import type { UseGRNFormReturn } from '@/hooks/useGRNForm';
import { formatIdentifier, normalizeDigits, t as tr } from '@/i18n';
import { useAppSelector } from '@/store/hooks';
import { selectGRNFirstDispatchDate, selectGRNInvoice, selectGRNLoadedDate, selectGRNScan } from '@/store/slices/grnFormSlice';
import { documentNumberState } from '@/utils/documentNumberCheck';
import { showAlert } from '@/utils/alert';
import { toCalendarDay, toLocalISODate } from '@/utils/formatters';

/** The parts of the form the two buttons need. */
export type GrnNumberDateForm = Pick<
  UseGRNFormReturn,
  | 'header'
  | 'validationErrors'
  | 'isCreateMode'
  | 'isGeneratingNumber'
  | 'numberHint'
  | 'numberReason'
  | 'updateHeaderField'
  | 'handleGrNoChange'
>;

export interface GrnNumberDateOptions {
  form: GrnNumberDateForm;
  /** The route's GRN id (edit), to tell an unsent or held GRN from a saved one. */
  id: string | undefined;
  /** Step 1 only: the dialog opens by itself when no number was offered, and when a number is refused (required, used). */
  autoOpen?: boolean;
}

/** The end of a calendar day ("YYYY-MM-DD"), or null when it is not one. */
function endOfDay(value: string | null): Date | null {
  const [year, month, day] = (value ?? '').split('-').map(Number);
  return year && month && day ? new Date(year, month - 1, day, 23, 59, 59) : null;
}

/**
 * The latest day the date picker offers: today, or for an edited GRN the day of its first dispatch when that is
 * earlier (a GRN is not dated after its first dispatch, owner decision D3). A date the GRN was opened with that is
 * already later than that day (older data) stays inside the range, so the picker still shows it; the check of the
 * form still refuses the days in between.
 */
function latestPickableDate(firstDispatchDate: string | null, loadedDate: string | null): Date {
  const today = new Date();
  const firstDispatch = endOfDay(firstDispatchDate);
  if (!firstDispatch) return today;
  const stored = endOfDay(loadedDate ? toCalendarDay(loadedDate) : null);
  const limit = stored && stored > firstDispatch ? stored : firstDispatch;
  return limit < today ? limit : today;
}

export function useGrnNumberDate({ form, id, autoOpen = false }: GrnNumberDateOptions) {
  const { header, validationErrors, isCreateMode, isGeneratingNumber, numberHint, numberReason, updateHeaderField, handleGrNoChange } = form;

  // The server gives the number at send (WH-161): the number is not changed and the header says so.
  const numberMode = useFormNumberMode('grn');
  const unsentEditState = useUnsentGrnEditState(typeof id === 'string' ? id : '');
  // A held GRN being corrected (WH-304) is edited like an unsent one: no GRN of this id is on the server.
  const editingUnsent = !isCreateMode && (unsentEditState !== 'not-new' || heldIdOfRoute(typeof id === 'string' ? id : null) !== null);
  const numberPending = (isCreateMode || editingUnsent) && numberMode === 'pending';
  // No GRN rule on the phone (WH-693, Design 8 Q12): "No number yet", not pressable; step 1 says why in its strip.
  // Not on a photographed page (WH-706): its number is on the paper and needs no rule.
  const scanned = useAppSelector(selectGRNScan) !== null;
  const numberNone = isCreateMode && !scanned && numberMode === 'noSettings';
  const canEditNumber = (isCreateMode || (editingUnsent && numberMode === 'typed')) && !numberPending && !numberNone;
  const modeHelp = useNumberModeHelp('grn');

  // Edit only (get_grn_edit_state): the date of a GRN that is on an invoice is locked (D23), and a GRN is not dated after
  // its first dispatch (D3).
  const editInvoice = useAppSelector(selectGRNInvoice);
  const firstDispatchDate = useAppSelector(selectGRNFirstDispatchDate);
  const loadedDate = useAppSelector(selectGRNLoadedDate);
  const dateLocked = !isCreateMode && editInvoice !== null;

  // Why the number is empty, when the facility's numbering offered none (typed by hand, or the series is used up).
  const numberNote =
    (isCreateMode || editingUnsent ? modeHelp : null) ??
    (isCreateMode && !isGeneratingNumber && !header.gr_no && !validationErrors.gr_no ? numberBoxNote('grn', numberReason) : null);

  const [tapped, setTapped] = useState(false);
  const [numberDraft, setNumberDraft] = useState(header.gr_no);
  const [numberDialogError, setNumberDialogError] = useState<string | null>(null);
  const [numberChecking, setNumberChecking] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  // What the person closed without a number: the form's errors as they were (each check makes a new object, so "Next"
  // opens the dialog again with the error), and the empty number the form opened with.
  const [closedErrors, setClosedErrors] = useState<Record<string, string> | null>(null);
  const [closedEmpty, setClosedEmpty] = useState(false);

  // Step 1 opens the dialog by itself: when a number is refused (required, used, refused at save), and, once, when no
  // number was offered and one must be typed (the facility types numbers by hand, or the series is used up).
  const numberError = validationErrors.gr_no;
  const refused = autoOpen && canEditNumber && !!numberError && closedErrors !== validationErrors;
  const asksForNumber = autoOpen && isCreateMode && canEditNumber && !isGeneratingNumber && !header.gr_no && !closedEmpty;
  const numberDialogOpen = tapped || refused || asksForNumber;

  // Sync the draft whenever the dialog transitions closed -> open (via tap, refused, or asksForNumber), so a Step 1
  // hook that stayed mounted in the stack never shows a stale mount-time draft when auto-opened later.
  const [wasOpen, setWasOpen] = useState(numberDialogOpen);
  if (numberDialogOpen !== wasOpen) {
    setWasOpen(numberDialogOpen);
    if (numberDialogOpen) {
      setNumberDraft(header.gr_no);
      setNumberDialogError(null);
    }
  }

  const openNumberDialog = () => {
    setNumberDraft(header.gr_no);
    setNumberDialogError(null);
    setTapped(true);
  };

  const closeNumberDialog = () => {
    setTapped(false);
    setClosedErrors(validationErrors);
    setClosedEmpty(true);
    setNumberDraft(header.gr_no);
    setNumberDialogError(null);
  };

  // Save: a number another GRN holds is refused in the dialog with today's message; any other is kept (the server
  // decides again at send).
  const saveNumber = async () => {
    if (numberChecking) return;
    const number = normalizeDigits(numberDraft).toUpperCase().replace(/\s+/g, '');
    setNumberChecking(true);
    try {
      // The format today's step 1 checks, so a refused number stays in the dialog with the error.
      try {
        await step1Schema.validateAt('gr_no', { gr_no: number });
      } catch (error) {
        setNumberDialogError(error instanceof Error ? error.message : tr('grn.validation.numberMax'));
        return;
      }
      if (number.length >= 5) {
        let taken: string | null = null;
        if (getFormNumberMode('grn') !== 'online') {
          // No connection, or older entries still unsent: the phone's copy answers.
          if (await typedNumberUsed('grn', number, isCreateMode ? null : (id ?? null))) taken = tr('grn.form.numberTaken', { number: formatIdentifier(number) });
        } else {
          const result = await checkGrnExists(number);
          const state = documentNumberState({ exists: result.exists, id: result.grnId, error: result.error }, isCreateMode ? null : (id ?? null));
          if (state === 'taken') {
            const used = result.grNo ?? number;
            taken = result.customerName
              ? tr('grn.form.numberTakenFor', { number: formatIdentifier(used), customer: result.customerName })
              : tr('grn.form.numberTaken', { number: formatIdentifier(used) });
          }
        }
        if (taken) {
          setNumberDialogError(taken);
          return;
        }
      }
      handleGrNoChange(number);
      setTapped(false);
      setClosedErrors(validationErrors);
      setClosedEmpty(true);
    } finally {
      setNumberChecking(false);
    }
  };

  const confirmDate = (params: { date: Date | undefined }) => {
    setShowDatePicker(false);
    // The day, not the instant: local midnight in India is the day before in UTC.
    if (params.date) updateHeaderField('date', toLocalISODate(params.date));
  };

  const number = formatIdentifier(header.gr_no);
  // A saved GRN's number may not be changed: shown with a lock, a tap says why (design section 8).
  const numberLocked = !isCreateMode && !editingUnsent;

  // The number's button, by state (design: grn-header-number-date.md 2.1).
  let numberPart: Pick<StepHeaderIdLineProps, 'numberText' | 'onNumberPress' | 'numberLabel' | 'numberLoadingLabel' | 'numberLocked' | 'numberHint'>;
  if (numberPending) {
    numberPart = { numberText: tr('offline.offlineNew.numberPending') };
  } else if (numberNone) {
    numberPart = { numberText: tr('offline.offlineNew.numberNone') };
  } else if (isCreateMode && isGeneratingNumber) {
    numberPart = { numberLoadingLabel: tr('grn.header.gettingNumber') };
  } else if (!number) {
    numberPart = canEditNumber
      ? { numberText: tr('grn.header.enterNumber'), onNumberPress: openNumberDialog, numberLabel: tr('grn.header.enterNumber') }
      : {};
  } else {
    numberPart = canEditNumber
      ? { numberText: number, onNumberPress: openNumberDialog, numberLabel: tr('grn.header.numberButton', { number }) }
      : numberLocked
        ? {
            numberText: number,
            numberLocked: true,
            numberLabel: `${tr('common.grnNumber')} ${number}, ${tr('common.locked')}`,
            numberHint: tr('grn.refusal.numberLocked'),
            onNumberPress: () => showAlert(tr('common.grnNumber'), tr('grn.refusal.numberLocked'), [{ text: tr('common.ok') }]),
          }
        : { numberText: number };
  }

  return {
    numberDialogOpen,
    dateLocked,
    /** True while the phone holds no GRN rule and the queue would be used: step 1 shows its strip and does not go on. */
    numberNone,
    /** Opens the date picker (not for a locked date). */
    openDatePicker: () => {
      if (!dateLocked) setShowDatePicker(true);
    },
    /** What to pass as `idLine` on `GRNStepIndicator`: the GRN number as a button (Date lives in Step 1). */
    idLine: {
      ...numberPart,
      numberTestID: 'grn-header-number',
    } satisfies StepHeaderIdLineProps,
    dialogs: {
      numberDialogOpen,
      numberDraft,
      numberDialogError,
      refusedNumber: numberError,
      numberChecking,
      showDatePicker,
      date: header.date,
      latestDate: latestPickableDate(isCreateMode ? null : firstDispatchDate, isCreateMode ? null : loadedDate),
      placeholder: numberBoxPlaceholder(numberHint, numberReason, tr('grn.header.numberPlaceholder')),
      note: numberNote,
      setNumberDraft,
      setNumberDialogError,
      closeNumberDialog,
      closeDatePicker: () => setShowDatePicker(false),
      saveNumber,
      confirmDate,
    },
  };
}

export type GrnNumberDate = ReturnType<typeof useGrnNumberDate>;

export function GrnNumberDateDialogs({ control }: { control: GrnNumberDate }) {
  const d = control.dialogs;
  return (
    <NumberDateDialogs
      numberDialogOpen={d.numberDialogOpen}
      numberTitle={tr('common.grnNumber')}
      numberDraft={d.numberDraft}
      numberDialogError={d.numberDialogError}
      refusedNumber={d.refusedNumber}
      numberChecking={d.numberChecking}
      placeholder={d.placeholder}
      note={d.note}
      numberTestID="grn-number-field"
      setNumberDraft={d.setNumberDraft}
      setNumberDialogError={d.setNumberDialogError}
      closeNumberDialog={d.closeNumberDialog}
      saveNumber={d.saveNumber}
      showDatePicker={d.showDatePicker}
      date={d.date}
      latestDate={d.latestDate}
      dateLabel={tr('grn.header.selectDate')}
      closeDatePicker={d.closeDatePicker}
      confirmDate={d.confirmDate}
    />
  );
}
