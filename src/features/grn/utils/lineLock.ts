import type { GRNItemData } from '@/store/slices/grnFormSlice';
import { t as tr } from '@/i18n';

/**
 * What locks a stored line of an edited GRN, as far as the screen says it: 'invoiced' (quantity, item, packing and
 * weight), 'dispatched' (quantity, item and packing) from the server's locks, or 'quantity' on an older server that
 * sends none (the line's stock differs from its quantity), or 'dispatchedQtyOpen' (item and packing: a dispatched line whose
 * held quantity is being corrected, WH-566, Design 7.11i). null: nothing is locked, or a new GRN.
 */
export type LineLock = 'invoiced' | 'dispatched' | 'dispatchedQtyOpen' | 'quantity' | null;

export function lineLock(item: Pick<GRNItemData, 'locks' | 'qty' | 'stock'>, isCreateMode: boolean): LineLock {
  if (isCreateMode) return null;
  if (item.locks) {
    if (item.locks.invoiced) return 'invoiced';
    if (item.locks.dispatched) return item.locks.heldQty === true ? 'dispatchedQtyOpen' : 'dispatched';
    return null;
  }
  return item.qty !== item.stock ? 'quantity' : null;
}

/** The tag text and the spoken text of a line's lock. */
export const LOCK_TAG: Record<Exclude<LineLock, null>, () => string> = {
  invoiced: () => tr('grn.item.lockedInvoiced'),
  dispatched: () => tr('grn.item.lockedDispatched'),
  dispatchedQtyOpen: () => tr('grn.item.lockedDispatchedQtyOpen'),
  quantity: () => tr('grn.item.quantityLocked'),
};
export const LOCK_A11Y: Record<Exclude<LineLock, null>, () => string> = {
  invoiced: () => tr('grn.review.a11yInvoicedLocked'),
  dispatched: () => tr('grn.review.a11yDispatchedLockedAll'),
  // Design 7.11i: the same words as the tag.
  dispatchedQtyOpen: () => tr('grn.item.lockedDispatchedQtyOpen'),
  quantity: () => tr('grn.review.a11yDispatchedLocked'),
};
