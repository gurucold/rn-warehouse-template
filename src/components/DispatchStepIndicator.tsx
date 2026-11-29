/**
 * Dispatch Step Indicator with integrated cancel button - SAP Fiori Compliant
 * Thin wrapper around GenericStepIndicatorHeader for Dispatch forms
 *
 * The line under the title reads the dispatch's number and date, each its own button in the link colour (WH-444,
 * docs/STYLE_GUIDE.md §14.3). The number is a button in a new dispatch only; in an edit it is plain text.
 */

import React from 'react';
import type { StepConfig } from '@/components/StepIndicator';
import { StepHeaderIdLine } from '@/components/StepHeaderIdLine';
import {
  GenericStepIndicatorHeader,
  type GenericStepIndicatorHeaderProps,
} from './GenericStepIndicatorHeader';
import { formatDate, formatSpokenDate, toDate } from '@/utils/formatters';
import { formatIdentifier, t } from '@/i18n';

/**
 * The wizard's steps with their names in the app's language. The names live in
 * the `dispatch.steps` texts, by step id (1 details, 2 items), in the
 * same order as DISPATCH_STEP_NUMBERS in src/constants/dispatchSteps.ts. Call it while
 * rendering (docs/I18N.md rule 2).
 */
export const dispatchSteps = (): StepConfig[] => [
  { label: t('dispatch.steps.details'), shortLabel: t('dispatch.steps.detailsShort') },
  { label: t('dispatch.steps.items'), shortLabel: t('dispatch.steps.itemsShort') },
];

export interface DispatchStepIndicatorProps {
  steps: StepConfig[];
  currentStep: number;
  completedSteps: number[];
  onCancel: () => void;
  cancelMessage?: string;
  /** The question the X asks. Default: "Discard this dispatch?" in a new dispatch, "Discard changes to this dispatch?" in an edit. */
  cancelTitle?: string;
  dispNo?: string;
  /** The dispatch's date (ISO): shown after the number. */
  dispDate?: string;
  /** A tap on the number (a new dispatch only; leave out in an edit and the number is plain text). */
  onNumberPress?: () => void;
  /** A tap on the date; leave out and the date is plain text (a locked date). */
  onDatePress?: () => void;
  /** A saved dispatch's number, or the date of an invoiced one, cannot be changed: a lock, still a button; `numberHint` and `dateHint` say why. */
  numberLocked?: boolean;
  dateLocked?: boolean;
  numberHint?: string;
  dateHint?: string;
  onStepPress?: (stepNumber: number) => void;
  /** First step of a new dispatch: what the Android Back key does (see GenericStepIndicatorHeader). */
  backOnFirstStep?: GenericStepIndicatorHeaderProps['backOnFirstStep'];
  isEditMode?: boolean;
  /** The server is being asked what became of a request: the close button still asks, with `leaveWarning` (see GenericStepIndicatorHeader). */
  disabled?: boolean;
  leaveWarning?: string;
}

export const DispatchStepIndicator: React.FC<DispatchStepIndicatorProps> = ({
  steps,
  currentStep,
  completedSteps,
  onCancel,
  cancelMessage,
  cancelTitle,
  dispNo,
  dispDate,
  onNumberPress,
  onDatePress,
  numberLocked = false,
  dateLocked = false,
  numberHint,
  dateHint,
  onStepPress,
  backOnFirstStep,
  isEditMode = false,
  disabled = false,
  leaveWarning,
}) => {
  const hasDate = !!dispDate && toDate(dispDate) !== null;
  const number = dispNo ? formatIdentifier(dispNo) : '';

  const idLine =
    number || hasDate ? (
      <StepHeaderIdLine
        numberText={number}
        onNumberPress={onNumberPress}
        numberLabel={numberLocked ? `${t('dispatch.form.numberDialogTitle')} ${number}, ${t('common.locked')}` : t('dispatch.form.numberButton', { number })}
        numberLocked={numberLocked}
        numberHint={numberHint}
        numberTestID={onNumberPress ? 'dispatch-header-number-button' : undefined}
        dateText={hasDate ? formatDate(dispDate) : undefined}
        onDatePress={onDatePress}
        dateLabel={dateLocked ? `${t('common.date')}, ${formatSpokenDate(dispDate)}, ${t('common.locked')}` : t('dispatch.form.dateButton', { date: formatSpokenDate(dispDate) })}
        dateLocked={dateLocked}
        dateHint={dateHint}
        dateTestID={onDatePress ? 'dispatch-header-date-button' : undefined}
      />
    ) : undefined;

  return (
    <GenericStepIndicatorHeader
      steps={steps}
      currentStep={currentStep}
      completedSteps={completedSteps}
      onCancel={onCancel}
      entity="dispatch"
      mode={isEditMode ? 'edit' : 'create'}
      entityName={isEditMode ? t('dispatch.wizard.editTitle') : t('dispatch.wizard.createTitle')}
      entityIdSlot={idLine}
      entityIcon="truck-delivery-outline"
      cancelTitle={cancelTitle ?? (isEditMode ? t('dispatch.wizard.discardChangesTitle') : t('dispatch.wizard.discardTitle'))}
      cancelMessage={cancelMessage ?? (isEditMode ? t('dispatch.wizard.discardChangesMessage') : t('dispatch.wizard.discardDetailsMessage'))}
      discardText={isEditMode ? t('dispatch.wizard.discardChanges') : t('dispatch.wizard.discardDispatch')}
      onStepPress={onStepPress}
      backOnFirstStep={backOnFirstStep}
      disabled={disabled}
      leaveWarning={leaveWarning}
    />
  );
};

export default DispatchStepIndicator;
