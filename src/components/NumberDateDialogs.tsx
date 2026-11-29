/**
 * What the number and date buttons of a wizard header open (WH-444 Dispatch, WH-447 GRN): the number's dialog
 * (`ConfirmInputDialog` with the number in a field) and the date picker. The form's own hook holds the state and the rules.
 */
import React from 'react';
import { DatePickerModal } from 'react-native-paper-dates';
import { ConfirmInputDialog } from '@/components/ConfirmInputDialog';
import { DOCUMENT_NUMBER_MAX_LENGTH } from '@/constants/documentNumber';
import { getLanguage, normalizeDigits, t as tr } from '@/i18n';

export interface NumberDateDialogsProps {
  numberDialogOpen: boolean;
  /** The dialog's title and the field's spoken label ("Dispatch number", "GRN number"). */
  numberTitle: string;
  numberDraft: string;
  numberDialogError: string | null;
  /** An error the form holds for the number (required, format, used, refused at save); shown when the dialog has none of its own. */
  refusedNumber?: string | null;
  numberChecking: boolean;
  placeholder: string;
  /** The quiet line under the field (the note about typed numbers). */
  note?: string | null;
  numberTestID: string;
  setNumberDraft: (draft: string) => void;
  setNumberDialogError: (error: string | null) => void;
  closeNumberDialog: () => void;
  saveNumber: () => Promise<void>;
  showDatePicker: boolean;
  /** The form's date (ISO), the picker opens on it. */
  date: string | undefined;
  /** The latest day the picker offers. */
  latestDate: Date;
  dateLabel: string;
  closeDatePicker: () => void;
  confirmDate: (params: { date: Date | undefined }) => void;
}

export function NumberDateDialogs(p: NumberDateDialogsProps) {
  return (
    <>
      <ConfirmInputDialog
        visible={p.numberDialogOpen}
        title={p.numberTitle}
        message=""
        confirmText={tr('common.save')}
        cancelText={tr('common.cancel')}
        onConfirm={() => void p.saveNumber()}
        onCancel={p.closeNumberDialog}
        variant="default"
        busy={p.numberChecking}
        confirmDisabled={p.numberDraft.trim() === ''}
        field={{
          value: p.numberDraft,
          onChangeText: (text) => {
            p.setNumberDraft(normalizeDigits(text).toUpperCase().replace(/\s+/g, ''));
            p.setNumberDialogError(null);
          },
          placeholder: p.placeholder,
          accessibilityLabel: p.numberTitle,
          maxLength: DOCUMENT_NUMBER_MAX_LENGTH,
          helper: p.note ?? undefined,
          error: p.numberDialogError ?? p.refusedNumber ?? null,
          testID: p.numberTestID,
        }}
      />

      {/* Date Picker Modal - Pure JS with dark mode support */}
      <DatePickerModal
        locale={getLanguage()}
        mode="single"
        visible={p.showDatePicker}
        onDismiss={p.closeDatePicker}
        date={p.date ? new Date(p.date) : new Date()}
        onConfirm={p.confirmDate}
        onChange={p.confirmDate}
        validRange={{ endDate: p.latestDate }}
        label={p.dateLabel}
      />
    </>
  );
}

export default NumberDateDialogs;
