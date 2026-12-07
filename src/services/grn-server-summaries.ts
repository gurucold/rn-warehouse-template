/**
 * WH-477: a GRN's invoices and dispatches summaries as the server gives them (`get_grn_details`). GRN details read from the
 * phone copy do not know them: the copy holds no invoice and no dispatch (WH-381). With a connection the screen asks the
 * server for them here; offline, or with no answer, they stay unknown and are never shown as none.
 */
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { executeRPC } from '@/utils/serviceErrorHandler';
import type { RpcGrnDetails, RpcGrnDispatchesSummary, RpcGrnInvoicesSummary } from '@/types/rpc-canonical.types';

export interface GrnServerSummaries {
  invoices_summary: RpcGrnInvoicesSummary;
  dispatches_summary: RpcGrnDispatchesSummary;
}

/** A server answer without a summary reads as GRN details always read it: none. One object each, so they can be dependencies. */
const NO_INVOICES: RpcGrnInvoicesSummary = { total_invoices: 0, total_amount: 0, invoice_numbers: [] };
const NO_DISPATCHES: RpcGrnDispatchesSummary = { total_dispatches: 0, dispatch_numbers: [] };

/**
 * The summaries the details carry when the server answered them; null when the details came from the phone copy (an
 * invoices summary whose count is null, no dispatches summary): not known.
 */
export function serverSummariesOf(grn: RpcGrnDetails): GrnServerSummaries | null {
  // Typed as always there; a missing one is read as the screen read it before the copy existed.
  const invoices = grn.invoices_summary as RpcGrnDetails['invoices_summary'] | undefined;
  const dispatches = grn.dispatches_summary as RpcGrnDetails['dispatches_summary'] | undefined;
  if (dispatches === null || invoices?.total_invoices === null) return null;
  return { invoices_summary: invoices ?? NO_INVOICES, dispatches_summary: dispatches ?? NO_DISPATCHES };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Both summaries from a `get_grn_details` answer (its `data`), or null when either is missing or has no count. */
function summariesIn(answer: unknown): GrnServerSummaries | null {
  const grn = isRecord(answer) ? answer.grn : undefined;
  if (!isRecord(grn)) return null;
  const invoices = grn.invoices_summary;
  const dispatches = grn.dispatches_summary;
  if (!isRecord(invoices) || typeof invoices.total_invoices !== 'number') return null;
  if (!isRecord(dispatches) || typeof dispatches.total_dispatches !== 'number') return null;
  return {
    invoices_summary: invoices as unknown as RpcGrnInvoicesSummary,
    dispatches_summary: dispatches as unknown as RpcGrnDispatchesSummary,
  };
}

/**
 * Reads the GRN's summaries from the server (through gatedFetch, as every facility request). Null when the server gives no
 * such answer: no connection, an error, a GRN it does not hold for this person. Never throws.
 */
export async function getGRNServerSummaries(grnId: string): Promise<GrnServerSummaries | null> {
  try {
    const result = await executeRPC<unknown, GrnServerSummaries | null>(
      getAuthenticatedClient,
      'get_grn_details',
      { p_grn_id: grnId },
      { context: 'GRNServerSummaries.getGRNServerSummaries', unwrapNested: true, validateSuccess: true, transform: summariesIn }
    );
    return result.success ? (result.data ?? null) : null;
  } catch {
    return null;
  }
}
