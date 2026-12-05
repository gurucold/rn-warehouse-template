import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { backendHasFeature } from '@/config/backendFeatures';
import { suggestDocumentNumber } from '@/services/documentNumberingService';
import {
  NextInvoiceNumberResponse,
  InvoiceableGrnsResponse,
  InvoiceFormDataResponse,
  CreateInvoiceResponse,
  CreateInvoicePayload,
  InvoiceableGrn,
  InvoiceItemData,
  InvoiceHeaderData,
  SavedInvoiceDocument,
} from '@/types/invoice.types';
import { t } from '@/i18n';

import { indiaDay, toLocalISODate } from '@/utils/formatters';
import { calculateItemAmounts, hasZeroChargeLine } from '@/utils/invoiceCalculations';
import { parseChargingRule, type ChargingRule } from '@/features/charging/chargingRule';
import { handleGlobalAuthError } from '@/utils/serviceErrorHandler';
import { emptyAnswerAsError, expiredSessionText, isUnsettledFailure, serverReason, serverText } from '@/utils/serverText';
import { isLostAnswer } from '@/utils/lostAnswer';
import { forgetUnfinishedSave, rememberUnfinishedSave } from '@/services/unfinishedSaves';
import { isServerRefusal, markRefusal, reportOutcome, reportSaveError } from '@/utils/reportOutcome';
import { REFUSAL, refusalOf, type ServerRefusal } from '@/utils/serverRefusal';
import { createLogger } from '@/utils/logger';
import { escapeLike } from '@/utils/postgrestFilter';
import { invalidateReportQueries } from '@/lib/queryClient';

const invoiceFormLogger = createLogger('InvoiceFormService');

/**
 * What goes to the device log for a failed call: the error's code and message.
 * A PostgREST error also carries `details` and `hint`, where PostgreSQL repeats
 * row values (a customer name, an amount, a discount reason); those are left out.
 */
const errorForLog = (error: unknown): { code?: string; message: string } => {
  const source = (error ?? {}) as { code?: unknown; message?: unknown };
  return {
    code: typeof source.code === 'string' ? source.code : undefined,
    message: typeof source.message === 'string' ? source.message : String(error),
  };
};

/** The server's words for a GRN that the preview refuses: not fully dispatched, or already invoiced. */
const NOT_INVOICEABLE = /not (be )?ready for invoicing/i;

/**
 * The server's storage figure of a line (`storage_amount`, migration 164) with the charge, duration and days it was worked
 * out from, or undefined when the server sent none (an older backend, or a line without a quantity).
 */
export const serverStorageOf = (
  value: unknown,
  line: { charge: number; duration: number; no_of_days: number },
  rule: ChargingRule | undefined
): InvoiceItemData['server_storage'] => {
  if (value === null || value === undefined || value === '') return undefined;
  const amount = Number(value);
  return Number.isFinite(amount)
    ? {
        amount,
        charge: line.charge,
        duration: line.duration,
        no_of_days: line.no_of_days,
        by_days: rule?.step_days === 1,
        minimum_days: rule?.minimum_days ?? 0,
      }
    : undefined;
};

/** Thrown inside loadInvoiceFormData so the caller can tell this refusal from a failed request. */
class GrnNotInvoiceableError extends Error {}

/**
 * Refusals of a save that the person can act on (the GRN was invoiced by
 * someone else meanwhile, a rate is out of range). They are shown in the app's
 * own words in every language; other server text goes through serverText.
 */
const INVOICE_REFUSAL = /already invoiced|already on another invoice|must be between/i;

const isOneTime = (pricingMode: unknown): boolean => String(pricingMode ?? '').toUpperCase() === 'ONE_TIME';

type RpcClient = Awaited<ReturnType<typeof getAuthenticatedClient>>;

/**
 * WH-511: `other_customer_dispatches` of the invoice form's preview: how many of the GRN's dispatches not billed yet went to
 * another customer (the server leaves their lines out). 0 when there are none, or the server does not send it.
 */
function otherCustomerDispatchesOf(answer: unknown): number {
  if (typeof answer !== 'object' || answer === null || !('other_customer_dispatches' in answer)) return 0;
  const count = answer.other_customer_dispatches;
  return typeof count === 'number' && Number.isInteger(count) && count > 0 ? count : 0;
}

/** A money value the server sent, as a number; null when it sent none. */
function serverAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

/**
 * The total the server stored for an invoice that was just saved.
 *
 * The server recomputes every invoice from its own durations and the GRN's
 * pricing mode and ignores the totals the phone sends (backend migration 24),
 * so the figure to show after a save is the stored one. `save_invoice(jsonb)`
 * returns it as `totals.grand_total`; the three-argument save and
 * `update_invoice` return no totals, so the invoice is read back. null when
 * it cannot be read (or when no connection to the server could be made for it):
 * the save itself has succeeded and stays reported as such.
 */
async function savedInvoiceTotal(client: RpcClient | null, answer: any, invoiceId: string | undefined): Promise<number | null> {
  const fromAnswer = serverAmount(answer?.totals?.grand_total ?? answer?.totals?.total);
  if (fromAnswer !== null) return fromAnswer;
  if (!invoiceId || !client) return null;
  try {
    const { data, error } = await client.rpc('get_invoice_detail', { p_invoice_id: invoiceId });
    if (error || !data?.success) return null;
    return serverAmount(data.invoice?.total);
  } catch {
    return null;
  }
}

/**
 * The header field for a zero charge (backend migration 48). It is sent only
 * when a line of the invoice has a charge of 0: the reason, or null when none
 * was written (the server then refuses staff with "Enter a reason for the zero
 * charge" and lets administrators and supervisors through). Without such a
 * line the key is left out, and the server stores no reason.
 */
function zeroChargeHeader(payload: CreateInvoicePayload): { zero_charge_reason?: string | null } {
  if (!hasZeroChargeLine(payload.items)) return {};
  return { zero_charge_reason: payload.header.zero_charge_reason?.trim() || null };
}

/**
 * The figures the rates lookup gave a line and the fields the person typed (D12, backend migration 129): sent only when the
 * line has them, so an older server (which ignores unknown keys of a line) and an invoice read for editing are unchanged.
 */
function lookedUpFields(item: CreateInvoicePayload['items'][number]): Pick<CreateInvoicePayload['items'][number], 'looked_up' | 'typed'> {
  return {
    ...(item.looked_up ? { looked_up: item.looked_up } : {}),
    ...(item.typed && item.typed.length > 0 ? { typed: item.typed } : {}),
  };
}

/**
 * An invoice number outside 1 to 99999999 (backend migration 73, SQLSTATE
 * WH422). The three-argument save_invoice sends it as the error's code,
 * update_invoice as `error_code` in its answer, save_invoice(jsonb) inside its
 * text ("Database error: … (SQLState: WH422)").
 */
const INVOICE_NUMBER_RANGE = 'WH422';
const isInvoiceNumberRange = (text: unknown, code: unknown): boolean =>
  code === INVOICE_NUMBER_RANGE ||
  (typeof text === 'string' && /\(SQLState:\s*WH422\)/i.test(text));

/**
 * The person's words for a save that failed. Not a `write` text: a failure that may have reached the server (no
 * answer came) is never worded here. It is asked about and sent again by the form (owner rule D22), so "it may have
 * been saved, go and check" never reaches Save invoice or Update invoice. What is worded here is a refusal, or a
 * failure before the request was sent (nothing was saved: "Check your connection and try again").
 */
function invoiceSaveMessage(text: unknown, fallback: string, code?: unknown): string {
  if (isInvoiceNumberRange(text, code)) return t('invoice.validation.invoiceNumberRange');
  // An expired sign-in (PGRST303, "JWT expired") was refused before the save ran and the session is already renewed:
  // "Your sign-in was renewed. Tap Save again." (PGRST301, which cannot be renewed, says to sign in again).
  const expired = expiredSessionText(text, { write: true, code: typeof code === 'string' ? code : undefined });
  if (expired) return expired;
  if (typeof text === 'string' && INVOICE_REFUSAL.test(text)) {
    return serverReason(text) ?? serverText(text, fallback, { code: typeof code === 'string' ? code : undefined });
  }
  return serverText(text, fallback, { code: typeof code === 'string' ? code : undefined });
}
/**
 * The invoice number is taken (I4, backend migration 120): `reason: 'NUMBER_TAKEN'` with the number, in the answer of
 * save_invoice and update_invoice. A server before migration 120 answers with the unique constraint's SQLSTATE 23505
 * (as the answer's `error_code`, or as the error's `code`); its text names `unique_inv_no_per_year`. Null when the
 * answer is any other refusal. `fallbackNumber` is the number that was sent, for an answer that does not repeat it.
 */
type MaybeRefusal = { reason?: unknown; number?: unknown; error?: unknown; message?: unknown; details?: unknown; code?: unknown; error_code?: unknown };
function numberTakenFrom(answer: MaybeRefusal | null | undefined, fallbackNumber: number): { number: number; second?: boolean } | null {
  if (!answer) return null;
  const code = typeof answer.error_code === 'string' ? answer.error_code : typeof answer.code === 'string' ? answer.code : undefined;
  const text = [answer.error, answer.message, answer.details].filter((part) => typeof part === 'string').join(' ');
  const named = answer.reason === 'NUMBER_TAKEN';
  const olderServer = code === '23505' && /unique_inv_no_per_year/i.test(text);
  if (!named && !olderServer) return null;
  const given = Number(answer.number);
  // Migration 173: a save that makes two documents names the SECOND number (`documents` 2), the one after the number sent.
  const second = named && (answer as { documents?: unknown }).documents === 2;
  return { number: Number.isFinite(given) && given > 0 ? given : fallbackNumber, ...(second ? { second: true } : {}) };
}

/** Thrown inside createInvoice so its catch can answer with the taken number instead of a worded failure. */
class NumberTakenError extends Error {
  taken: number;
  second: boolean;

  constructor(taken: number, second = false) {
    super(t('invoice.form.numberTakenNoNext', { number: String(taken) }));
    this.taken = taken;
    this.second = second;
    markRefusal(this, 'NUMBER_TAKEN');
  }
}

/**
 * The refusals of a save that a screen acts on by their reason (wave B): the invoice changed since it was opened (D1),
 * the GRN still has stock (D9), the total the person confirmed is not the server's (D18). Any other refusal keeps the
 * worded message below. The server runs the version check and the total check only after the answer stored under the
 * request code is replayed, so a resend of this same save (same payload, same code) is answered with the stored answer
 * and never refused as STALE_RECORD or TOTAL_CHANGED because of its own first send.
 */
const ACTED_ON_REASONS: ReadonlySet<string> = new Set([
  REFUSAL.STALE_RECORD,
  REFUSAL.GRN_HAS_STOCK,
  REFUSAL.TOTAL_CHANGED,
  // Migration 129: the date, the discount and the looked-up rates are worded by the form from the fields.
  REFUSAL.INVOICE_DATE_FUTURE,
  REFUSAL.INVOICE_BEFORE_DISPATCH,
  // WH-174, WH-178: the date refusals of an edit.
  REFUSAL.INVOICE_PAIR_OTHER_YEAR,
  REFUSAL.INVOICE_AFTER_PAYMENT,
  REFUSAL.DISCOUNT_TOTAL_ZERO,
  REFUSAL.RATES_CHANGED,
  // Migration 164: the facility's charging rule changed since the form opened.
  REFUSAL.CHARGING_CHANGED,
  // Migration 165: a dispatch line is on another live invoice.
  REFUSAL.DISPATCH_LINE_INVOICED,
  // Migration 172: the new total is below what was paid on the invoice (`paid`, `total`).
  REFUSAL.TOTAL_BELOW_PAID,
  // Migration 173 (WH-151): the lines need two documents on an edit; the second number of a two-document save is past the last.
  REFUSAL.EDIT_NEEDS_TWO_DOCUMENTS,
  REFUSAL.NUMBER_OUT_OF_RANGE,
  // WH-205: no GST details saved yet; the form words it by the person's role.
  REFUSAL.GST_DETAILS_REQUIRED,
  // WH-511: the save names the dispatch line it refused (`dispatch_no`, `disp_trl_id`).
  REFUSAL.DISPATCH_LINE_CHANGED,
]);
function actedOnRefusal(answer: unknown): ServerRefusal | undefined {
  const refusal = refusalOf(answer);
  return refusal && ACTED_ON_REASONS.has(refusal.reason) ? refusal : undefined;
}

/** The result of a save that was refused for one of those reasons: the screen words it from `refusal`. */
const refusedResponse = (refusal: ServerRefusal, fallback: string, requestKey?: string): CreateInvoiceResponse => {
  reportOutcome('save_refused', { code: refusal.reason, requestKey });
  return {
    success: false,
    data: { invoice_id: '', invoice_no: 0 },
    message: serverText(refusal.text, fallback),
    refusal,
  };
};

/** A number the app holds for the server's own check (D1, D18): left out of the request when it is not a number. */
const givenTotal = (total: unknown): { expected_total: number } | Record<string, never> =>
  typeof total === 'number' && Number.isFinite(total) ? { expected_total: total } : {};

/**
 * What `createInvoice` and `updateInvoice` are told besides the payload. `resend`: this is the identical request sent
 * again after a lost answer (owner rule D22). A failure of it that is not the server's answer (57014 while it waits
 * behind the original, a failure before sending, a changed session) leaves the attempt unsettled, so the result says
 * `lostAnswer` and the form goes back to the check instead of unlocking.
 */
export interface InvoiceSaveOptions {
  resend?: boolean;
}

/**
 * Sends a save and notes when it was sent. A request that throws is told like one that comes back with an error, so
 * the caller asks one question of both: was the answer lost (owner rule D22)? The HTTP status goes with the error, so
 * a gateway's 502 or 504 (the request reached it and the server did not answer) is told from the server's own
 * refusals. The error is copied field by field: a PostgrestError keeps its message as a non-enumerable property, which
 * a spread would drop.
 */
async function sendSave(
  client: RpcClient,
  name: string,
  args: Record<string, unknown>
): Promise<{ data: any; error: any; sentAt: number }> {
  const sentAt = Date.now();
  try {
    const answered = await client.rpc(name, args);
    const { data, status } = answered;
    // An empty HTTP 200 is no answer of the server's: a lost answer (checked by the request key).
    const error = answered.error ?? emptyAnswerAsError(answered);
    // An ended session ends the sign-in here too, with its reason (create and update both come through here).
    handleGlobalAuthError(error ?? (data?.success === false ? data : null));
    if (error && typeof status === 'number') {
      const { message, code, details, hint } = error as { message?: string; code?: string; details?: string; hint?: string };
      return { data, error: { message, code, details, hint, status }, sentAt };
    }
    return { data, error, sentAt };
  } catch (thrown) {
    handleGlobalAuthError(thrown);
    return { data: null, error: thrown, sentAt };
  }
}

/** The answer of a save whose answer was lost: the caller asks the server what became of it (owner rule D22). */
const lostAnswerResponse = (sentAt: number, requestKey?: string): CreateInvoiceResponse => {
  reportOutcome('lost_answer', { requestKey });
  return {
    success: false,
    data: { invoice_id: '', invoice_no: 0 },
    lostAnswer: { sentAt },
  };
};

/** PostgREST found no function that takes the parameters sent (PGRST202). */
const isUnknownFunctionSignature = (error: { code?: string; message?: string }): boolean =>
  error.code === 'PGRST202' || /could not find the function/i.test(error.message ?? '');

/** The calendar year a financial year starts in ("2026-27" -> 2026), as `invoice.inv_fin_year` stores it. */
const financialYearStart = (finYear: string): number | null => {
  const match = /^(\d{4})(?:-\d{2,4})?$/.exec(String(finYear ?? '').trim());
  return match ? Number(match[1]) : null;
};

/**
 * The next free invoice number of a financial year.
 *
 * Numbers are counted per financial year (backend migration 48):
 * `get_next_invoice_number(p_fin_year)` answers with the highest number of that
 * year plus 1 as plain digits ("55"), or refuses with "No invoice number is
 * left in financial year <year>". `finYear` is the form's financial year
 * ("2026-27"), which follows the invoice date.
 *
 * A server without migration 48 has the function without the parameter and
 * refuses the call before running anything (PostgREST `PGRST202`). The
 * question is then asked once more without the parameter; that server counts
 * across all years and answers with a prefixed number ("I0000554").
 *
 * `success: false` when no number could be read: the form then asks for the
 * number to be typed.
 */
export const getNextInvoiceNumber = async (
  finYear: string
): Promise<NextInvoiceNumberResponse> => {
  try {
    const startYear = financialYearStart(finYear);

    // Backend migration 127: the facility's numbering rule answers, for the financial year of the form (1 April of
    // its start year is inside it). A rule with no number left is a failure here: the form asks for the number to be typed.
    if (backendHasFeature('documentNumbering')) {
      const suggestion = await suggestDocumentNumber('invoice', startYear === null ? undefined : `${startYear}-04-01`);
      const suggested = suggestion.number !== null && /^\d+$/.test(suggestion.number) ? Number(suggestion.number) : NaN;
      if (!Number.isSafeInteger(suggested) || suggested < 1) throw new Error(t('invoice.service.nextNumberFailed'));
      return { success: true, data: { next_invoice_number: suggested, prefix: suggestion.prefix, financial_year: finYear } };
    }

    const authenticatedClient = await getAuthenticatedClient();
    let { data, error } =
      startYear === null
        ? await authenticatedClient.rpc('get_next_invoice_number')
        : await authenticatedClient.rpc('get_next_invoice_number', { p_fin_year: startYear });
    if (error && startYear !== null && isUnknownFunctionSignature(error)) {
      ({ data, error } = await authenticatedClient.rpc('get_next_invoice_number'));
    }

    if (error) {
      invoiceFormLogger.error('RPC error:', errorForLog(error));
      throw new Error(serverText(error.message, t('invoice.service.nextNumberFailed')));
    }

    if (data === null || data === undefined || data === '') {
      return {
        success: true,
        data: {
          next_invoice_number: 1,
          financial_year: finYear,
        },
      };
    }

    // Plain digits, or a prefixed number from a server before migration 48.
    const match = /^[A-Z]*(\d+)$/.exec(String(data).trim());
    const invoiceNumber = match ? parseInt(match[1], 10) : NaN;
    if (!Number.isSafeInteger(invoiceNumber) || invoiceNumber < 1) {
      throw new Error(t('invoice.service.nextNumberFailed'));
    }

    return {
      success: true,
      data: {
        next_invoice_number: invoiceNumber,
        financial_year: finYear,
      },
    };
  } catch (error: any) {
    // Handled: the form then asks for the number to be typed.
    invoiceFormLogger.warn('Error in getNextInvoiceNumber:', errorForLog(error));
    return {
      success: false,
      data: {
        next_invoice_number: 1,
        financial_year: finYear,
      },
      message: serverText(error.message, t('invoice.service.nextNumberFailed')),
    };
  }
};

/**
 * Get list of GRNs that are available for invoicing
 * Returns GRNs that have dispatched items that haven't been invoiced yet
 */
export const getInvoiceableGrns = async (
  searchTerm?: string
): Promise<InvoiceableGrnsResponse> => {
  try {
    const authenticatedClient = await getAuthenticatedClient();

    // Use the same RPC as web app: get_invoiceable_grns
    const { data, error } = await authenticatedClient.rpc('get_invoiceable_grns', {
      // The server matches with ILIKE '%' || text || '%': the typed text is
      // sent whole, with its wildcard characters escaped.
      p_search_grn_no: searchTerm ? escapeLike(searchTerm) : null,
    });

    if (error) {
      invoiceFormLogger.error('Error fetching invoiceable GRNs:', errorForLog(error));
      throw new Error(serverText(error.message, t('invoice.service.grnsFailed')));
    }

    // Handle case where RPC returns an object wrapper instead of an array
    // Backend may return: { data: [...] }, { grns: [...] }, { success: true, data: [...] }, or [...]
    let grnArray: any[] = [];
    if (Array.isArray(data)) {
      grnArray = data;
    } else if (data && typeof data === 'object') {
      // Try common wrapper patterns
      if (Array.isArray(data.data)) {
        grnArray = data.data;
      } else if (Array.isArray(data.grns)) {
        grnArray = data.grns;
      } else if (Array.isArray(data.rows)) {
        grnArray = data.rows;
      } else if (Array.isArray(data.items)) {
        grnArray = data.items;
      } else {
        // If backend returns an error object, throw it
        if (data.error || data.message) {
          throw new Error(data.error || data.message);
        }
      }
    }

    // Transform response to match mobile type structure
    // Backend uses snake_case field names
    const grns: InvoiceableGrn[] = grnArray.map((grn: any) => {
      // Handle date field - RPC returns 'gr_date'
      const grnDate = grn.gr_date || grn.grn_date || grn.date || '';

      // Handle dispatched quantity
      const dispatchedQty = grn.total_dispatched_qty || grn.dispatched_qty || grn.total_dispatched || 0;

      return {
        id: grn.grn_id,
        gr_no: grn.gr_no,
        date: grnDate,
        customer_id: grn.customer_id,
        customer_name: grn.customer_name,
        sender_name: grn.sender_name || '',
        supervisor_name: grn.supervisor_name || '',
        total_dispatched_qty: dispatchedQty,
        has_uninvoiced_items: grn.has_uninvoiced_items !== false,
      };
    });

    return {
      success: true,
      data: grns,
    };
  } catch (error: any) {
    invoiceFormLogger.error('Error in getInvoiceableGrns:', errorForLog(error));
    return {
      success: false,
      data: [],
      message: serverText(error.message, t('invoice.service.grnsFailed')),
    };
  }
};

/**
 * Load invoice form data for a specific GRN
 * Fetches dispatch items grouped by dispatch, ready for invoice creation
 * Uses the same RPC as web app: generate_invoice_data_for_grn_with_pricing
 */
export const loadInvoiceFormData = async (
  grId: string,
  /** An invoice being edited (including a move to another GRN): the preview prices with that invoice's stored rule (`p_invoice_id`). */
  invoiceId?: string
): Promise<InvoiceFormDataResponse> => {
  try {
    // Extract the actual GRN ID if it includes a reset counter suffix
    const actualGrnId = grId.includes('_') ? grId.split('_')[0] : grId;

    const authenticatedClient = await getAuthenticatedClient();

    // Use the same RPC as web app: generate_invoice_data_for_grn_with_pricing
    const { data: response, error } = await authenticatedClient.rpc(
      'generate_invoice_data_for_grn_with_pricing',
      {
        p_gr_id: actualGrnId,
        ...(invoiceId ? { p_invoice_id: invoiceId } : {}),
      }
    );

    if (error) {
      invoiceFormLogger.error('Error loading invoice form data:', errorForLog(error));
      throw new Error(serverText(error.message, t('invoice.service.formDataFailed')));
    }

    // Handle the wrapped response structure from RPC
    // The RPC returns { success: boolean, header: {...}, rows: [...], totals: {...} }
    const responseData = response;

    if (!responseData) {
      throw new Error(t('invoice.service.noResponse'));
    }

    // Check if this is an error response from the RPC
    if (responseData.success === false && responseData.error) {
      const errorMsg = responseData.error || 'RPC operation failed';

      // Provide user-friendly error messages for common issues
      if (errorMsg.includes('column') && errorMsg.includes('does not exist')) {
        throw new Error(t('invoice.service.schemaError'));
      } else if (NOT_INVOICEABLE.test(errorMsg)) {
        throw new GrnNotInvoiceableError(t('invoice.review.grnNotInvoiceable'));
      } else {
        throw new Error(errorMsg);
      }
    }

    // Validate response structure
    // Handle both 'items' and 'rows' keys (backend may use either)
    const itemsData = responseData.items || responseData.rows;

    if (!responseData.header || !itemsData) {
      throw new Error(t('invoice.service.invalidResponse'));
    }

    const headerData = responseData.header;

    // The rule the figures were made under (migration 164); absent on an older backend.
    const previewRule = parseChargingRule(responseData.charging);
    const rule = previewRule ?? undefined;

    // Check if there are any items to invoice
    if (!itemsData || itemsData.length === 0) {
      throw new Error(t('invoice.service.noDispatchedItemsLong'));
    }

    // Determine one_time_charge from GRN's pricing_mode
    // Check first item for pricing_mode (ONE_TIME means one_time_charge = true)
    // Also check header for pricing_mode (backend may return it at header level)
    // Handle both snake_case (grn_items_pricing_mode) and camelCase (grnItems_pricing_mode)
    const firstItem = itemsData[0];
    const rawPricingMode =
      headerData.pricing_mode ||
      firstItem?.grn_items_pricing_mode ||  // snake_case from RPC
      firstItem?.grnItems_pricing_mode ||   // camelCase variation
      firstItem?.pricing_mode ||
      'MONTHLY';
    const isOneTimeCharge = isOneTime(rawPricingMode);

    // WH-511: the GRN's dispatches to another customer, whose lines the server left out (absent from an older server).
    const otherCustomerDispatches = otherCustomerDispatchesOf(responseData);

    // Transform header to mobile format
    const header = {
      customer_id: headerData.customer_id,
      customer_name: headerData.customer_name,
      gr_id: headerData.grn_id,
      gr_no: headerData.grn_no,
      one_time_charge: isOneTimeCharge,
      ...(rule ? { charging: rule } : {}),
      ...(otherCustomerDispatches > 0 ? { other_customer_dispatches: otherCustomerDispatches } : {}),
    };

    // Transform items to include temp_id and mobile-specific fields
    // Backend uses snake_case exclusively for all field names
    const items: InvoiceItemData[] = (itemsData || []).map((item: any, index: number) => {
      // Extract fields using snake_case naming from RPC response
      // grn_items_id is the GRN item record ID (goodsreceived_trl.id)
      const grnItemId = item.grn_items_id || item.grn_item_id || '';
      const catalogItemId = item.grn_items_item_id || item.item_id || '';
      const itemName = item.grn_items_item_name || item.items_catalog_name || item.item_name || '';
      const qty = item.dispatches_items_disp_qty || item.qty || 0;
      const grnOriginalQty = item.grn_items_original_qty || item.grn_original_qty || 0;
      const packageMark = item.grn_items_package_mark || item.package_mark || '';
      const rack = item.grn_items_rack || item.rack || '';
      const weight = item.grn_items_weight || item.weight || 0;
      const packaging = item.grn_items_packaging || item.packaging || null;

      const dispatchId = item.dispatches_id || item.dispatch_id || '';
      const dispatchNo = item.dispatches_no || item.dispatch_no || '';
      const dispatchDate = item.dispatches_date || item.dispatch_date || '';

      const grnId = item.grn_id || actualGrnId;
      const grnNo = item.grn_no || headerData.grn_no;
      const grnDate = item.grn_date || '';

      // Duration can be fractional (e.g., 7.5 months), don't round it
      const duration = item.duration || 1;
      const noOfDays = Math.round(item.no_of_days || item.billable_days || 30);

      // Pricing fields - snake_case from RPC
      const charge = item.unit_price || item.charge || 0;
      const labourRate = item.labour_rate || 0;
      const tax = item.tax_percent || item.tax || 0;

      // The GRN's pricing mode decides how the line is charged. Every row of
      // the preview carries it; the header value covers a row that does not.
      const oneTime = item.grn_items_pricing_mode || item.grnItems_pricing_mode || item.pricing_mode
        ? isOneTime(item.grn_items_pricing_mode || item.grnItems_pricing_mode || item.pricing_mode)
        : isOneTimeCharge;
      // The storage the server worked out for the line (migration 164): shown as it is, not worked out again here.
      const serverStorage = serverStorageOf(item.storage_amount, { charge, duration, no_of_days: noOfDays }, rule);

      return {
        // Generate temp_id for React keys
        temp_id: `temp_${Date.now()}_${index}`,

        // Dispatch item reference (required for RPC)
        disp_trl_id: item.dispatches_items_id || item.disp_trl_id || '',

        // GRN item reference (required for RPC - goodsreceived_trl.id)
        grn_item_id: grnItemId,

        // Item details
        item_id: catalogItemId,
        item_name: itemName,
        qty: qty,
        grn_original_qty: grnOriginalQty,
        package_mark: packageMark,
        rack: rack,
        weight: weight,
        packaging,

        // Dispatch details
        dispatch_id: dispatchId,
        dispatch_no: dispatchNo,
        dispatch_date: dispatchDate,

        // GRN details
        grn_id: grnId,
        grn_no: grnNo,
        grn_date: grnDate,

        // Pricing fields with defaults
        duration: duration,
        no_of_days: noOfDays,
        charge: charge,
        labour_rate: labourRate,
        tax: tax,

        // Amounts as the server computes them for this pricing mode
        one_time: oneTime,
        ...(serverStorage ? { server_storage: serverStorage } : {}),
        ...calculateItemAmounts(qty, charge, labourRate, tax, duration, oneTime, serverStorage, noOfDays),
      };
    });

    return {
      success: true,
      data: {
        header,
        items,
      },
    };
  } catch (error: any) {
    invoiceFormLogger.error('Error in loadInvoiceFormData:', errorForLog(error));
    return {
      success: false,
      code: error instanceof GrnNotInvoiceableError ? 'not_invoiceable' : undefined,
      data: {
        header: {
          customer_id: '',
          customer_name: '',
          gr_id: '',
          gr_no: '',
        },
        items: [],
      },
      message: serverText(error.message, t('invoice.service.formDataFailed')),
    };
  }
};

/**
 * Ask the server again, just before a new invoice is saved, whether the GRN
 * can still be invoiced and still has the dispatch lines the form holds. The
 * form may have been open for a while: another user can have invoiced the GRN,
 * or a dispatch can have been changed. The server refuses a second invoice by
 * itself (migration 41); this check gives the reason before anything is sent
 * and catches lines that changed.
 */
export const checkGrnStillInvoiceable = async (
  grId: string,
  formItems: Pick<InvoiceItemData, 'disp_trl_id' | 'qty'>[]
): Promise<{ ok: true } | { ok: false; message: string; linesChanged?: true }> => {
  const fresh = await loadInvoiceFormData(grId);
  if (!fresh.success) {
    return {
      ok: false,
      message:
        fresh.code === 'not_invoiceable'
          ? t('invoice.review.grnNotInvoiceable')
          : serverText(fresh.message, t('invoice.service.formDataFailed')),
    };
  }

  const lines = (items: Pick<InvoiceItemData, 'disp_trl_id' | 'qty'>[]) =>
    items.map((item) => `${item.disp_trl_id}:${Number(item.qty)}`).sort().join('|');
  if (lines(fresh.data.items) !== lines(formItems)) {
    // The caller offers to load the lines again (I3).
    return { ok: false, message: t('invoice.review.grnChanged'), linesChanged: true };
  }
  return { ok: true };
};

/** The documents a save made (migration 173, `documents` of the answer): empty on an older backend. The figures are the server's. */
function savedDocuments(answer: any): SavedInvoiceDocument[] {
  const list: unknown = answer?.documents;
  if (!Array.isArray(list)) return [];
  return list
    .filter((doc): doc is Record<string, unknown> => typeof doc === 'object' && doc !== null)
    .map((doc) => ({
      invoice_id: String(doc.invoice_id ?? ''),
      inv_no: Number(doc.inv_no),
      ...(typeof doc.invoice_label === 'string' && doc.invoice_label !== '' ? { invoice_label: doc.invoice_label } : {}),
      inv_fin_year: typeof doc.inv_fin_year === 'string' || typeof doc.inv_fin_year === 'number' ? doc.inv_fin_year : undefined,
      doc_type: typeof doc.doc_type === 'string' ? doc.doc_type : 'invoice',
      total: serverAmount(doc.total),
    }))
    .filter((doc) => doc.invoice_id !== '' && Number.isFinite(doc.inv_no));
}

/** The result of a save_invoice that succeeded: the invoice, and the total the server stored for it. */
async function createdInvoice(
  client: RpcClient | null,
  answer: any,
  payload: CreateInvoicePayload
): Promise<CreateInvoiceResponse> {
  // The write changed what reports count: a report on screen asks again (SR-10).
  void invalidateReportQueries();
  const documents = savedDocuments(answer);
  return {
    success: true,
    data: {
      invoice_id: answer.invoice_id,
      invoice_no: answer.invoice_no || payload.header.inv_no,
      ...(typeof answer.invoice_label === 'string' && answer.invoice_label !== '' ? { invoice_label: answer.invoice_label } : {}),
      // Two documents: the first one's own total (each document's is in `documents`).
      total: documents.length > 1 ? documents[0].total : await savedInvoiceTotal(client, answer, answer.invoice_id),
      ...(typeof answer.doc_type === 'string' ? { doc_type: answer.doc_type } : {}),
      ...(documents.length > 0 ? { documents } : {}),
    },
  };
}

/** The result of an update_invoice that succeeded. */
async function updatedInvoice(
  client: RpcClient | null,
  answer: any,
  invoiceId: string,
  payload: CreateInvoicePayload
): Promise<CreateInvoiceResponse> {
  // The write changed what reports count: a report on screen asks again (SR-10).
  void invalidateReportQueries();
  return {
    success: true,
    data: {
      invoice_id: answer.invoice_id,
      invoice_no: parseInt(answer.invoice_number) || payload.header.inv_no,
      ...(typeof answer.invoice_label === 'string' && answer.invoice_label !== '' ? { invoice_label: answer.invoice_label } : {}),
      total: await savedInvoiceTotal(client, answer, answer.invoice_id || invoiceId),
      ...(typeof answer.doc_type === 'string' ? { doc_type: answer.doc_type } : {}),
    },
    message: serverText(answer.message, t('invoice.service.updated')),
  };
}

/**
 * The save went through, but its answer was lost, and the server gave back the answer it stored under the request code
 * (`get_submission_result`, owner rule D22). The result is the one the save would have had: the invoice and its stored
 * total, and the reports told as after any save. Null when the stored answer is no success (it is then not used, and
 * the save is sent again: the code makes the server answer with what it stored or save it once).
 * `invoiceId` is the invoice being edited, null for a new invoice.
 */
export const invoiceFromStoredAnswer = async (
  invoiceId: string | null,
  payload: CreateInvoicePayload,
  stored: unknown
): Promise<CreateInvoiceResponse | null> => {
  const answer = stored as { success?: unknown } | null | undefined;
  if (!answer || answer.success !== true) return null;
  // The total is read back like after any save; when the connection is not there for it, the save stays reported
  // as done and the total as not read.
  let client: RpcClient | null;
  try {
    client = await getAuthenticatedClient();
  } catch {
    client = null;
  }
  return invoiceId ? updatedInvoice(client, answer, invoiceId, payload) : createdInvoice(client, answer, payload);
};

/**
 * Create a new invoice
 * Calls the save_invoice RPC with header and items data
 * Uses the same RPC and payload structure as web app
 *
 * `requestKey` is the save's request code (owner rule D22, backend migration 120): the server stores the answer under
 * it, so a repeat of the same save answers with the stored answer and the app can ask whether a save that lost its
 * answer went through. When the answer is lost the result has `lostAnswer` (and no worded message): the caller waits
 * and asks the server, and sends this same save again only if the server holds no answer for the code.
 */
export const createInvoice = async (
  payload: CreateInvoicePayload,
  requestKey?: string,
  options: InvoiceSaveOptions = {}
): Promise<CreateInvoiceResponse> => {
  // Written down before the request goes out: if the app dies with the answer still lost, the next start asks the
  // server about this code (src/services/unfinishedSaves.ts), as for a GRN and a dispatch.
  if (requestKey && !options.resend) {
    await rememberUnfinishedSave({
      kind: 'invoice',
      requestKey,
      number: String(payload.header.inv_no),
      customerName: payload.header.customer_name,
    });
  }
  const result = await sendCreateInvoice(payload, requestKey, options);
  // The server's own answer (saved or refused), or a failure before the request left: nothing is left in doubt. A lost
  // answer keeps its note, and so does a number refused on a resend (the first send may have saved it): the caller's
  // check settles those.
  if (requestKey && !result.lostAnswer && !(options.resend && result.numberTaken)) await forgetUnfinishedSave(requestKey);
  return result;
};

const sendCreateInvoice = async (
  payload: CreateInvoicePayload,
  requestKey?: string,
  options: InvoiceSaveOptions = {}
): Promise<CreateInvoiceResponse> => {
  try {
    const authenticatedClient = await getAuthenticatedClient();

    // Validate required fields
    if (!payload.header.customer_id) {
      throw new Error(t('invoice.service.customerRequired'));
    }
    if (!payload.header.gr_id) {
      throw new Error(t('invoice.service.grnRequired'));
    }
    if (!payload.header.inv_date) {
      throw new Error(t('invoice.validation.invoiceDateRequired'));
    }

    // Convert financial year string to number (e.g., '2025-26' -> 2025)
    const invFinYearString = String(payload.header.inv_fin_year);
    const invFinYear = parseInt(invFinYearString.split('-')[0]);

    // Format date to match web app format: 'YYYY-MM-DD' + 'T00:00:00Z'
    const formattedDate = payload.header.inv_date.includes('T')
      ? payload.header.inv_date
      : payload.header.inv_date + 'T00:00:00Z';

    // Prepare RPC payload matching web app structure
    const invoiceData = {
      customer_id: payload.header.customer_id,
      customer_name: payload.header.customer_name,
      gr_id: payload.header.gr_id,
      gr_no: payload.header.gr_no,
      inv_no: payload.header.inv_no,
      inv_fin_year: invFinYear,
      inv_date: formattedDate,
      discount: payload.header.discount || 0,
      discount_reason: payload.header.discount_reason?.trim() || null,
      labour: payload.header.labour || 0,
      tax_amount: payload.header.tax_amount || 0,
      total: payload.header.total || 0,
      one_time_charge: Boolean(payload.header.one_time_charge),
      is_auto_generated: false, // Manual creation
      ...zeroChargeHeader(payload),
      // The total the person confirmed: the server refuses the save when its own total differs by more than 1 (D18).
      ...givenTotal(payload.header.expected_total),
      // The rule the form showed: the server refuses the save when the facility's rule is another now (CHARGING_CHANGED).
      ...(payload.header.charging ? { charging: payload.header.charging } : {}),
      ...(requestKey ? { request_key: requestKey } : {}),
    };

    // Transform items to match RPC expected format
    // Both disp_trl_id and grn_item_id are required by backend validation
    const invoiceItems = payload.items.map((item, index) => {
      // Validate required IDs
      if (!item.disp_trl_id) {
        throw new Error(t('invoice.service.itemMissingDispatch', { index: index + 1 }));
      }
      if (!item.grn_item_id) {
        throw new Error(t('invoice.service.itemMissingGrnItem', { index: index + 1 }));
      }

      return {
        disp_trl_id: item.disp_trl_id,
        grn_item_id: item.grn_item_id, // GRN item record ID (goodsreceived_trl.id)
        qty: item.qty || 0,
        charge: item.charge || 0, // Storage rate per unit per duration
        labour_rate: item.labour_rate || 0, // Labour rate per unit
        tax: item.tax || 0, // Tax percentage (e.g., 18 for 18%)
        duration: item.duration, // Duration in months
        no_of_days: item.no_of_days, // Number of days
        ...lookedUpFields(item),
      };
    });

    invoiceFormLogger.debug('Calling save_invoice RPC with payload:', {
      invoiceNo: invoiceData.inv_no,
      itemsCount: invoiceItems.length,
    });

    // Call the save_invoice RPC
    const rpcPayload = {
      p_invoice_id: null, // NULL for create operation
      p_invoice_data: invoiceData,
      p_invoice_items: invoiceItems,
    };

    const { data, error, sentAt } = await sendSave(authenticatedClient, 'save_invoice', rpcPayload);

    if (error) {
      // A number taken is the server's answer, not a fault: info, no red banner.
      (numberTakenFrom(error, payload.header.inv_no) || isLostAnswer(error) ? invoiceFormLogger.info : invoiceFormLogger.error).call(invoiceFormLogger, 'RPC error:', errorForLog(error));
      // No answer came, and the request may have reached the server: nothing is worded for the person (D22). Nor is
      // a failure of a resend that is not the server's answer: that attempt is not settled either.
      if (isLostAnswer(error) || (options.resend && isUnsettledFailure(error))) return lostAnswerResponse(sentAt, requestKey);
      const taken = numberTakenFrom(error, payload.header.inv_no);
      if (taken) throw new NumberTakenError(taken.number, taken.second === true);
      throw new Error(invoiceSaveMessage(error.message, t('invoice.service.createFailed'), error.code));
    }

    if (!data || !data.success) {
      const taken = numberTakenFrom(data, payload.header.inv_no);
      if (taken) throw new NumberTakenError(taken.number, taken.second === true);
      const refusal = actedOnRefusal(data);
      // WH-205: the server's English for this refusal is never shown; the form words it by the person's role.
      if (refusal?.reason === REFUSAL.GST_DETAILS_REQUIRED) return refusedResponse({ ...refusal, text: undefined }, t('gst.billsBlocked.other'), requestKey);
      if (refusal) return refusedResponse(refusal, t('invoice.service.createFailed'), requestKey);
      const errorMsg = invoiceSaveMessage(data?.error || data?.message, t('invoice.service.createFailed'), data?.error_code);
      // The server answered success: false by one of its rules; with no answer at all it is a failure.
      throw data ? markRefusal(new Error(errorMsg), typeof data.error_code === 'string' ? data.error_code : undefined) : new Error(errorMsg);
    }
    return await createdInvoice(authenticatedClient, data, payload);
  } catch (error: any) {
    (error instanceof NumberTakenError || isServerRefusal(error) ? invoiceFormLogger.info : invoiceFormLogger.error).call(invoiceFormLogger, 'Error in createInvoice:', errorForLog(error));
    // A resend whose session client or request could not be got is not settled either: the lock stays (D22).
    if (options.resend && isUnsettledFailure(error)) return lostAnswerResponse(Date.now(), requestKey);
    reportSaveError(error, { requestKey });
    if (error instanceof NumberTakenError) {
      return {
        success: false,
        data: { invoice_id: '', invoice_no: 0 },
        message: error.message,
        numberTaken: { number: error.taken, ...(error.second ? { second: true } : {}) },
      };
    }
    return {
      success: false,
      data: {
        invoice_id: '',
        invoice_no: 0,
      },
      message: serverText(error.message, t('invoice.service.createFailed')),
    };
  }
};

/**
 * How the GRN of a saved invoice is priced ('ONE_TIME' or 'MONTHLY').
 * `read: false` when the server could not be asked or refused; `mode: null`
 * when it answered without a mode, in which case the caller falls back.
 */
async function invoiceGrnPricingMode(
  client: RpcClient,
  invoiceId: string
): Promise<{ read: true; mode: string | null } | { read: false }> {
  try {
    const { data, error } = await client.rpc('get_invoice_data', { p_invoice_id: invoiceId });
    if (error || !data?.success) return { read: false };
    return { read: true, mode: data.data?.header?.grn?.pricing_mode || null };
  } catch {
    return { read: false };
  }
}

/**
 * Load existing invoice data for editing
 * Calls get_invoice_detail RPC to fetch complete invoice with items
 */
export const loadInvoiceData = async (
  invoiceId: string
): Promise<InvoiceFormDataResponse> => {
  try {
    const authenticatedClient = await getAuthenticatedClient();

    // get_invoice_detail has the invoice and its lines. The GRN's pricing mode,
    // which decides how every line is charged, comes with it as
    // invoice.grn_pricing_mode (the key is there, even when its value is null).
    // Only an older server leaves the key out: then get_invoice_data is asked.
    const { data, error } = await authenticatedClient.rpc('get_invoice_detail', { p_invoice_id: invoiceId });

    if (error) {
      invoiceFormLogger.error('RPC error:', errorForLog(error));
      throw new Error(serverText(error.message, t('invoice.service.fetchFailed')));
    }

    if (!data || !data.success) {
      const errorMsg = serverText(data?.error, t('invoice.details.notFoundTitle'));
      return {
        success: false,
        data: {
          header: { customer_id: '', customer_name: '', gr_id: '', gr_no: '' },
          items: [],
        },
        message: errorMsg,
      };
    }

    // Transform response to flat form state format
    // Backend returns: { success, invoice: {...}, items: [...] }
    const header = data.invoice;
    const items = data.items || [];

    // A cancelled invoice cannot be changed (server migration 134): the edit wizard is not opened for it.
    if (header?.cancelled_at) {
      return {
        success: false,
        data: { header: { customer_id: '', customer_name: '', gr_id: '', gr_no: '' }, items: [] },
        message: t('invoice.cancel.cannotChange'),
        // Nothing a second try can change: the screen offers no Try again.
        code: 'cancelled',
      };
    }

    // Defensive check: ensure we have the invoice header
    if (!header) {
      return {
        success: false,
        data: {
          header: { customer_id: '', customer_name: '', gr_id: '', gr_no: '' },
          items: [],
        },
        message: t('invoice.service.dataMissing'),
      };
    }

    // Normalize financial year to "YYYY-YY" format (e.g., "2025-26")
    // Backend may return: "2025-26" (string), 2025 (number), or "2025" (string)
    let finYear = '';
    if (header.inv_fin_year) {
      const finYearStr = String(header.inv_fin_year);
      if (/^\d{4}-\d{2}$/.test(finYearStr)) {
        // Already in correct format "2025-26"
        finYear = finYearStr;
      } else if (/^\d{4}$/.test(finYearStr)) {
        // Just a year "2025" - convert to "2025-26"
        const year = parseInt(finYearStr, 10);
        finYear = `${year}-${String(year + 1).slice(-2)}`;
      } else if (/^\d{4}-\d{4}$/.test(finYearStr)) {
        // Full format "2025-2026" - convert to "2025-26"
        const parts = finYearStr.split('-');
        finYear = `${parts[0]}-${parts[1].slice(-2)}`;
      }
    }

    const grnPricing: { read: true; mode: string | null } | { read: false } =
      'grn_pricing_mode' in header
        ? { read: true, mode: header.grn_pricing_mode || null }
        : await invoiceGrnPricingMode(authenticatedClient, invoiceId);

    // Without the GRN's pricing mode the form cannot say what a line costs: a
    // one-time invoice priced as monthly shows, and after any change totals,
    // amounts the server will not charge. The form is not opened on a guess.
    if (!grnPricing.read) {
      return {
        success: false,
        data: {
          header: { customer_id: '', customer_name: '', gr_id: '', gr_no: '' },
          items: [],
        },
        message: t('invoice.details.loadFailed'),
      };
    }

    // A GRN without a mode of its own: the invoice's pricing_mode column is
    // the fallback, and without either the lines are monthly.
    const oneTime = isOneTime(grnPricing.mode ?? header.pricing_mode);

    const editRule = parseChargingRule(header.charging) ?? undefined;

    // Convert header data - full InvoiceHeaderData format
    const formattedHeader: InvoiceHeaderData = {
      customer_id: header.customer_id || '',
      customer_name: header.customer_name || '',
      gr_id: header.gr_id || '',
      gr_no: header.gr_no || '',
      // The day the invoice has on India's calendar, as the details screen shows it. The server sends a UTC
      // timestamp; its date part is the day before for an invoice stamped after 18:30 UTC (I13).
      // A text that is not a date at all keeps its first ten characters, as before, and no text gives today.
      inv_date: indiaDay(header.inv_date) || header.inv_date?.slice(0, 10) || toLocalISODate(new Date()),
      inv_fin_year: finYear,
      inv_prefix: typeof header.inv_prefix === 'string' ? header.inv_prefix : '',
      inv_no: typeof header.inv_no === 'string' ? parseInt(header.inv_no.replace(/\D/g, ''), 10) || 0 : header.inv_no || 0,
      // The GRN's pricing mode, not the flag stored with the invoice: the
      // server charges by the GRN whatever that flag says.
      one_time_charge: oneTime,
      discount: header.discount || 0,
      discount_reason: header.discount_reason || '',
      zero_charge_reason: header.zero_charge_reason || '',
      labour: header.labour || 0,
      tax_amount: header.tax_amount || 0,
      total: header.total || 0,
      // The rule the invoice was made with (migration 164); an edit keeps it.
      ...(editRule ? { charging: editRule } : {}),
    };

    // Convert items data - backend now returns all needed fields
    // Available: id, disp_trl_id, item_name, qty, dispatch_no, dispatch_date,
    //            duration, no_of_days, charge, tax, labour_rate, and from migration 109
    //            item_id, dispatch_id, rack

    const formattedItems: InvoiceItemData[] = items.map((item: any, index: number) => {
      const charge = item.charge || 0;
      // Duration can be fractional (e.g., 7.5 months), don't round it
      const duration = item.duration || 1;
      const labour_rate = item.labour_rate || 0;
      const tax = item.tax || 0;
      const no_of_days = Math.round(item.no_of_days ?? 30);
      const qty = item.qty || 0;
      // The storage the server worked out under the invoice's own rule: shown as it is, not worked out again here.
      const serverStorage = serverStorageOf(item.storage_amount, { charge, duration, no_of_days }, editRule);

      return {
        // Generate temp_id for React keys
        temp_id: `edit_${item.id}_${index}`,

        // Dispatch item reference (required for RPC)
        disp_trl_id: item.disp_trl_id || '',

        // GRN item reference
        grn_item_id: item.grn_item_id || item.gr_trl_id || '',

        // Item details - now available from backend
        item_id: item.item_id || '',
        item_name: item.item_name || '',
        qty: qty,
        grn_original_qty: item.grn_original_qty || 0,
        package_mark: item.package_mark || '',
        rack: item.rack || '',
        weight: item.weight || 0,
        packaging: item.packaging || null,

        // Dispatch details - now available from backend
        dispatch_id: item.dispatch_id || '',
        dispatch_no: item.dispatch_no || '',
        dispatch_date: item.dispatch_date ? item.dispatch_date.split('T')[0] : '',

        // GRN details - use header values
        grn_id: header.gr_id || '',
        grn_no: header.gr_no || '',
        grn_date: '',

        // Pricing fields (editable) - from invoice_trl
        duration: duration,
        no_of_days: no_of_days,
        charge: charge,
        labour_rate: labour_rate,
        tax: tax,

        // Calculated fields, as the server computes them for this pricing mode
        one_time: oneTime,
        ...(serverStorage ? { server_storage: serverStorage } : {}),
        ...calculateItemAmounts(qty, charge, labour_rate, tax, duration, oneTime, serverStorage, no_of_days),
      };
    });

    return {
      success: true,
      data: {
        header: formattedHeader,
        items: formattedItems,
        // The version token of the invoice (D1), as the server wrote it: sent back unchanged with the update.
        // An older server sends none.
        ...(typeof header.updated_at === 'string' && header.updated_at !== '' ? { updated_at: header.updated_at } : {}),
      },
      message: t('invoice.service.loaded'),
    };
  } catch (error: any) {
    invoiceFormLogger.error('Error loading invoice:', errorForLog(error));
    return {
      success: false,
      data: {
        header: { customer_id: '', customer_name: '', gr_id: '', gr_no: '' },
        items: [],
      },
      message: serverText(error.message, t('invoice.service.loadFailed')),
    };
  }
};

/**
 * Update an existing invoice
 * Calls the update_invoice RPC with invoice ID and updated data
 *
 * `requestKey` and `lostAnswer` work as for createInvoice (owner rule D22).
 */
export const updateInvoice = async (
  invoiceId: string,
  payload: CreateInvoicePayload,
  requestKey?: string,
  options: InvoiceSaveOptions = {}
): Promise<CreateInvoiceResponse> => {
  try {
    const authenticatedClient = await getAuthenticatedClient();

    // Validate required fields
    if (!payload.header.customer_id) {
      throw new Error(t('invoice.service.customerRequired'));
    }
    if (!payload.header.gr_id) {
      throw new Error(t('invoice.service.grnRequired'));
    }
    if (!payload.header.inv_date) {
      throw new Error(t('invoice.validation.invoiceDateRequired'));
    }

    // Convert financial year string to number (e.g., '2025-26' -> 2025)
    const invFinYearString = String(payload.header.inv_fin_year);
    const invFinYear = parseInt(invFinYearString.split('-')[0]);

    // Format date to match web app format: 'YYYY-MM-DD' + 'T00:00:00Z'
    const formattedDate = payload.header.inv_date.includes('T')
      ? payload.header.inv_date
      : payload.header.inv_date + 'T00:00:00Z';

    // Prepare RPC payload for update_invoice
    const invoiceData = {
      customer_id: payload.header.customer_id,
      customer_name: payload.header.customer_name,
      gr_id: payload.header.gr_id,
      gr_no: payload.header.gr_no,
      inv_no: payload.header.inv_no,
      inv_fin_year: invFinYear,
      inv_date: formattedDate,
      discount: payload.header.discount || 0,
      discount_reason: payload.header.discount_reason?.trim() || null,
      labour: payload.header.labour || 0,
      tax_amount: payload.header.tax_amount || 0,
      total: payload.header.total || 0,
      one_time_charge: payload.header.one_time_charge || false,
      ...zeroChargeHeader(payload),
      // The version the form was loaded from: the server refuses the update when the invoice changed since (D1).
      ...(payload.header.expected_updated_at ? { expected_updated_at: payload.header.expected_updated_at } : {}),
      // The total the person confirmed: the server refuses the update when its own total differs by more than 1 (D18).
      ...givenTotal(payload.header.expected_total),
      // The invoice's own stored rule, as read. The server edits under that rule whatever the facility's is now.
      ...(payload.header.charging ? { charging: payload.header.charging } : {}),
      ...(requestKey ? { request_key: requestKey } : {}),
    };

    const invoiceItems = payload.items.map((item) => ({
      disp_trl_id: item.disp_trl_id,
      grn_item_id: item.grn_item_id, // GRN item record ID (goodsreceived_trl.id)
      duration: item.duration,
      no_of_days: item.no_of_days,
      charge: item.charge,
      tax: item.tax,
      labour_rate: item.labour_rate,
      ...lookedUpFields(item),
    }));

    // Call update_invoice RPC
    const { data, error, sentAt } = await sendSave(authenticatedClient, 'update_invoice', {
      p_invoice_id: invoiceId,
      p_invoice_data: invoiceData,
      p_invoice_items: invoiceItems,
    });

    if (error) {
      // A number taken, or no answer at all, is not a fault of the app: info, no red banner (as createInvoice).
      (numberTakenFrom(error, payload.header.inv_no) || isLostAnswer(error) ? invoiceFormLogger.info : invoiceFormLogger.error).call(invoiceFormLogger, 'RPC error:', errorForLog(error));
      // No answer came, and the request may have reached the server: nothing is worded for the person (D22). Nor is
      // a failure of a resend that is not the server's answer: that attempt is not settled either.
      if (isLostAnswer(error) || (options.resend && isUnsettledFailure(error))) return lostAnswerResponse(sentAt, requestKey);
      const taken = numberTakenFrom(error, payload.header.inv_no);
      if (taken) {
        reportOutcome('save_refused', { code: 'NUMBER_TAKEN', requestKey });
        return {
          success: false,
          data: { invoice_id: '', invoice_no: 0 },
          message: t('invoice.form.numberTakenNoNext', { number: String(taken.number) }),
          numberTaken: { number: taken.number },
        };
      }
      throw new Error(invoiceSaveMessage(error.message, t('invoice.service.updateFailed'), error.code));
    }

    // RPC returns an object directly
    const result = data;

    if (!result || !result.success) {
      const taken = numberTakenFrom(result, payload.header.inv_no);
      if (taken) {
        reportOutcome('save_refused', { code: 'NUMBER_TAKEN', requestKey });
        return {
          success: false,
          data: { invoice_id: '', invoice_no: 0 },
          message: t('invoice.form.numberTakenNoNext', { number: String(taken.number) }),
          numberTaken: { number: taken.number },
        };
      }
      const refusal = actedOnRefusal(result);
      if (refusal) return refusedResponse(refusal, t('invoice.service.updateFailed'), requestKey);
      const errorMsg = invoiceSaveMessage(result?.error, t('invoice.service.updateFailed'), result?.error_code);
      if (result) reportOutcome('save_refused', { code: typeof result.error_code === 'string' ? result.error_code : undefined, requestKey });
      return {
        success: false,
        data: { invoice_id: '', invoice_no: 0 },
        message: errorMsg,
      };
    }
    return await updatedInvoice(authenticatedClient, result, invoiceId, payload);
  } catch (error: any) {
    (error instanceof NumberTakenError || isServerRefusal(error) ? invoiceFormLogger.info : invoiceFormLogger.error).call(invoiceFormLogger, 'Error updating invoice:', errorForLog(error));
    // A resend whose session client or request could not be got is not settled either: the lock stays (D22).
    if (options.resend && isUnsettledFailure(error)) return lostAnswerResponse(Date.now(), requestKey);
    reportSaveError(error, { requestKey });
    return {
      success: false,
      data: { invoice_id: '', invoice_no: 0 },
      message: serverText(error.message, t('invoice.service.updateFailed')),
    };
  }
};

export { transformFormDataToPayload } from '../utils/invoicePayload';
