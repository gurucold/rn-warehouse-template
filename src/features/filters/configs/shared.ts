/** Pieces every list configuration uses to turn filter values into request parameters. */
import { endOfDayIST, startOfDayIST } from '@/utils/formatters';
import { orderedDocumentRange } from '../parseQuickSearch';
import type { FilterContext, PickedOption } from '../types';

/**
 * Start and end of a calendar day as moments, so the last day is included in full.
 * The list RPCs read these as timestamps; the day is the user's day in India.
 */
export const startOfDay = startOfDayIST;
export const endOfDay = endOfDayIST;

/**
 * The two ends of a document-number range as they are sent: trimmed, in capitals
 * (numbers are stored in capitals and the server compares the prefix as written),
 * and in order when both ends are given. An end left empty stays open.
 */
export function documentRange(range: { from?: string; to?: string } | undefined): { from?: string; to?: string } {
  // An end that is empty once trimmed is left open.
  const end = (value: string | undefined) => {
    const trimmed = value?.trim().toUpperCase() ?? '';
    return trimmed === '' ? undefined : trimmed;
  };
  const from = end(range?.from);
  const to = end(range?.to);
  return from && to ? orderedDocumentRange(from, to) : { from, to };
}

/** The ids of a picker field's value. */
export const ids = (value: unknown) => (Array.isArray(value) ? (value as PickedOption[]).map(option => option.id) : []);

/** A customer filter is offered to warehouse roles, and to customer accounts with a choice to make. */
export const customerFilterVisible = (ctx: FilterContext) => ctx.isWarehouseRole || ctx.assignedCustomers.length > 1;

/**
 * The same request with the search the server corrected it to (WH-652, WH-671): paging, refresh and the count of a list
 * whose search is `p_filters.search` use it.
 */
export function withCorrectedSearch<T extends { p_filters?: object }>(request: T, correctedSearch: string): T {
  return { ...request, p_filters: { ...request.p_filters, search: correctedSearch } };
}
