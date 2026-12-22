/**
 * Texts and small facts of saving a GRN that the Review step and the check screen of a photographed page (WH-706) share.
 */
import { getFormNumberMode } from '@/features/unsent/formNumberMode';
import { t as tr } from '@/i18n';
import { formatDate } from '@/utils/formatters';
import { REFUSAL, refusalString, type ServerRefusal } from '@/utils/serverRefusal';

/** "09/10/26" (§12.3); today when no date is set yet. */
export function formatReviewDate(value: string | undefined): string {
  // An empty text is no date either.
  return value ? formatDate(value) : formatDate(new Date());
}

/** True while the GRN has no number to show: none given yet, or the store gives it when the GRN is sent (design 10.10). */
export function isGrnNumberPending(grNo: string | undefined): boolean {
  return !grNo || getFormNumberMode('grn') === 'pending';
}

// Alert texts as functions, so they follow the app's language (docs/I18N.md rule 2).
export const saveFailedTitle = () => tr('grn.review.saveFailedTitle');
export const connectionHint = () => tr('common.checkConnection');

/** The value of a new GRN a refusal is about: the person fixes it where that value is. */
export type RefusedGrnField = 'number' | 'date' | 'sender' | 'supervisor';

/** Which value of a new GRN the server's refusal is about; null for any other reason. */
export function refusedGrnField(refusal: ServerRefusal | undefined): RefusedGrnField | null {
  if (!refusal) return null;
  switch (refusal.reason) {
    case REFUSAL.GRN_DATE_FUTURE:
      return 'date';
    case REFUSAL.GRN_NUMBER_SPACES:
      return 'number';
    case REFUSAL.SENDER_REQUIRED:
      return 'sender';
    case REFUSAL.SUPERVISOR_REQUIRED:
      return 'supervisor';
    default:
      return null;
  }
}

/** The app's sentence for a refusal about the date or the number of a GRN; undefined for any other reason. */
export function refusalText(refusal: ServerRefusal): string | undefined {
  if (refusal.reason === REFUSAL.GRN_DATE_FUTURE) {
    const today = refusalString(refusal, 'today')?.slice(0, 10);
    return tr('grn.refusal.dateFuture', { date: today ? formatDate(today) : '' });
  }
  if (refusal.reason === REFUSAL.GRN_NUMBER_SPACES) return tr('grn.refusal.numberSpaces');
  if (refusal.reason === REFUSAL.SENDER_REQUIRED) return tr('grn.validation.senderRequired');
  if (refusal.reason === REFUSAL.SUPERVISOR_REQUIRED) return tr('grn.validation.supervisorRequired');
  return undefined;
}
