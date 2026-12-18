import { router, type Href } from 'expo-router';

/**
 * Opens GRN details → Dispatches at a dispatch's own row: the View button of an open line on a dispatch card (style guide
 * 13.7). An older server, and the recently dispatched orders, send no line id (`lotId`): the dispatch alone finds the row.
 */
export function openGrnAtDispatch(grnId: string, lotId: string | undefined, dispatchId: string): void {
  const lot = lotId ? `&lot=${encodeURIComponent(lotId)}` : '';
  router.push(`/grn-details/${grnId}?tab=dispatches${lot}&dispatch=${encodeURIComponent(dispatchId)}` as Href);
}
