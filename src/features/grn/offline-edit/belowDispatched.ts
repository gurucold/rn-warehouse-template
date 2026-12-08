/**
 * The phone's own check of a quantity typed in an edit (WH-303, Design 6.x DQ7): below what has left the lot is refused
 * here before the server is asked. What has left is what the lock data says (no dispatch is kept on the phone, WH-381).
 * With no lock it never fires, so the online form is as today.
 */
import { t } from '@/i18n';
import type { GRNLineLocks } from '@/store/slices/grnFormSlice';
import { formatQuantity } from '@/utils/formatters';
import { displayPackaging } from '@/utils/packagingWord';

/** Bags that have left the lot as far as this phone knows. */
export const dispatchedFromLot = (_lotId: string, locks: GRNLineLocks | undefined): number => locks?.dispatchedQty ?? 0;

/**
 * WH-566: the stock of a lot whose quantity is corrected (a held quantity on the Correct form) follows the quantity: what has
 * left stays gone. The server works the stock out itself and the app never sends it; this keeps the form's own stock check
 * (stock at most the quantity) true for any quantity from what has left upward.
 */
export const stockFollowingQuantity = (lotId: string, quantity: number, locks: GRNLineLocks | undefined): number =>
  Math.max(0, quantity - dispatchedFromLot(lotId, locks));

/** The field error under Quantity, or null when the quantity covers what has left. */
export function belowDispatchedMessage(lotId: string, quantity: number, packaging: string, locks: GRNLineLocks | undefined): string | null {
  const dispatched = dispatchedFromLot(lotId, locks);
  if (dispatched <= 0 || quantity >= dispatched) return null;
  const word = displayPackaging(packaging);
  return t('offline.belowDispatched', { quantity: formatQuantity(quantity, word), dispatched: formatQuantity(dispatched, word) });
}
