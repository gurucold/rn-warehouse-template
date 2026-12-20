import NetInfo from '@react-native-community/netinfo';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { backendHasFeature } from '@/config/backendFeatures';
import { getLanStatus } from '@/config/lanTransport';
import { isOfflineState } from '@/config/netOffline';
import { customerDetail } from '@/utils/customerDetail';
import { invoiceStateLabel, parseInvoiceState } from '@/features/charging/invoiceState';
import { forCustomerAccounts, readVia } from '@/features/phone-copy/readRoute';
import { readGrnNames } from '@/features/phone-copy/reads/grnNames';
import { readCustomerSearch, readItemSearch } from '@/features/phone-copy/reads/pickers';
import { executeRPC } from '@/utils/serviceErrorHandler';

import { formatDate, toLocalISODate } from '@/utils/formatters';
import { t } from '@/i18n';
import { createLogger, loggableError } from '@/utils/logger';

// Identifiers, counts and error codes only: what is typed into a search and
// what the server answers (names, mobile numbers, cities) are never logged.
const log = createLogger('search');
export interface SearchResult {
  label: string;
  value: string;
  detail?: string;
  city?: string;
  mobile?: string;
  type: 'customer' | 'item' | 'dispatch' | 'grn';
  /** A customer the facility has deactivated (only when the search asked for them: `includeInactive`). */
  inactive?: boolean;
}

/** `includeInactive` also lists deactivated customers (the dispatch and order customer pickers; never the GRN pickers). */
export interface CustomerSearchOptions {
  includeInactive?: boolean;
}

/** `search_customers` and `search_similar_customers` answer the same rows: id, name, mobile, city, email, address, active. */
interface RpcCustomerResult {
  id: string;
  name: string;
  mobile?: string;
  city?: string;
  email?: string;
  address?: string;
  active?: boolean;
}

function customerRows(data: unknown, options: CustomerSearchOptions): SearchResult[] {
  // Handle wrapped response format: { data: [...], message, success }
  const customerData = Array.isArray(data) ? data : ((data as { data?: unknown[] } | null)?.data ?? []);
  return (customerData as RpcCustomerResult[]).map(customer => ({
    label: customer.name,
    value: customer.id,
    // Prioritize address (first line) for distinguishing customers with same name
    detail: customerDetail(customer.address, customer.city),
    city: customer.city,
    mobile: customer.mobile,
    type: 'customer' as const,
    // Only a search that asked for deactivated customers can return one.
    ...(options.includeInactive && customer.active === false ? { inactive: true } : {}),
  }));
}

/** At most this many similar names (design similar-customer-names.md, section 2). */
const SIMILAR_LIMIT = 5;
// A search with no letter (a mobile number, a GRN number) never gets similar names; the server says the same, this only
// saves the call. The comparison of names itself is the server's alone.
const HAS_LETTER = /\p{L}/u;

/** A digit in any script the server reads (0-9, ૦-૯, ०-९): such a text is a GRN number, a vehicle or a rack (WH-652). */
const HAS_DIGIT = /\p{Nd}/u;

/** A customer or an item named by `search_grn_names` (WH-652). `detail` is the customer's city or the item's packing word. */
export interface GrnSearchName {
  kind: 'customer' | 'item';
  id: string;
  name: string;
  detail: string | null;
  /** The typed words, as typed, that a tap on this name takes out of the search. */
  replaces: string[];
  /** Suggest mode only: how the name was found. `similar` names have no bold. */
  tier?: 'all_words' | 'last_word' | 'similar';
}

/** Left out: customers and items. 'customer': customer names only (the Invoices search, WH-671). */
export type SearchNameKind = 'customer';

/** False for a server too old for what is asked: no smart search, or none that can give customers only. */
const hasNameLookup = (kind: SearchNameKind | undefined): boolean => backendHasFeature(kind ? 'searchNamesByKind' : 'smartSearch');

/** What `correct` mode answers. `typed` is the corrected word or words only; `correctedSearch` is the whole search as sent. */
export type GrnSearchCorrection =
  | { outcome: 'none' }
  | { outcome: 'one'; typed: string; correctedSearch: string; names: GrnSearchName[] }
  | { outcome: 'several'; typed: string; names: GrnSearchName[] };

const NO_CORRECTION: GrnSearchCorrection = { outcome: 'none' };

/** How long the parts of one lookup took, in milliseconds (WH-652, development builds' timing log). */
export interface GrnLookupTiming {
  /** The signed-in client: the stored session read and, when due, renewed. */
  clientMs?: number;
  /** The request and the server's answer. */
  callMs?: number;
}

export interface SuggestOptions {
  /** The connection as the screen follows it; when left out, the phone is asked. */
  offline?: boolean;
  /** Filled in with the parts' durations when given. */
  timing?: GrnLookupTiming;
  kind?: SearchNameKind;
}

/** `utils.success_response` wraps the answer in `{ success, data }`; an answer without the wrapper is read as it is. */
function unwrapData(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const inner = record.data;
  return inner && typeof inner === 'object' && !Array.isArray(inner) ? (inner as Record<string, unknown>) : record;
}

const TIERS = new Set(['all_words', 'last_word', 'similar']);

/** The names of an answer, at most five; a name the app cannot read is left out. */
function grnNames(value: unknown): GrnSearchName[] {
  if (!Array.isArray(value)) return [];
  const names: GrnSearchName[] = [];
  for (const entry of value as unknown[]) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    if ((row.kind !== 'customer' && row.kind !== 'item') || typeof row.id !== 'string' || typeof row.name !== 'string') continue;
    const replaces = Array.isArray(row.replaces) ? (row.replaces as unknown[]).filter((word): word is string => typeof word === 'string') : [];
    names.push({
      kind: row.kind,
      id: row.id,
      name: row.name,
      detail: typeof row.detail === 'string' && row.detail.trim() !== '' ? row.detail : null,
      replaces,
      ...(typeof row.tier === 'string' && TIERS.has(row.tier) ? { tier: row.tier as GrnSearchName['tier'] } : null),
    });
  }
  return names.slice(0, SIMILAR_LIMIT);
}

function grnCorrection(data: Record<string, unknown> | null): GrnSearchCorrection {
  if (!data) return NO_CORRECTION;
  const names = grnNames(data.names);
  const typed = typeof data.typed === 'string' ? data.typed : '';
  if (names.length === 0 || typed === '') return NO_CORRECTION;
  if (data.outcome === 'one' && typeof data.corrected_search === 'string' && data.corrected_search.trim() !== '') {
    return { outcome: 'one', typed, correctedSearch: data.corrected_search, names };
  }
  if (data.outcome === 'several') return { outcome: 'several', typed, names };
  return NO_CORRECTION;
}

/** Offline by the app's one rule (src/config/netOffline.ts), read now: no wait for a server that cannot answer. */
async function phoneIsOffline(): Promise<boolean> {
  try {
    return isOfflineState(await NetInfo.fetch(), getLanStatus());
  } catch {
    return false;
  }
}

/** The first of the values that is a non-empty text or a number, as text; '' when none is. */
function firstText(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value !== '') return value;
    if (typeof value === 'number') return String(value);
  }
  return '';
}

class SearchService {
  // Search customers by name using RPC for proper security.
  // A search that fails answers [] (see searchCustomersOrThrow for a picker that says so).
  async searchCustomers(query: string, options: CustomerSearchOptions = {}): Promise<SearchResult[]> {
    try {
      return await this.searchCustomersOrThrow(query, options);
    } catch {
      return [];
    }
  }

  // The same search, but a search that could not be made throws instead of answering [],
  // so a picker can tell "could not search" from "nothing matches".
  async searchCustomersOrThrow(query: string, options: CustomerSearchOptions = {}): Promise<SearchResult[]> {
    try {
      if (!query || query.length < 1) {
        return [];
      }

      // The phone copy answers when it can (WH-299): the same rows as the server's function.
      const copy = await readVia('stage1', forCustomerAccounts(q => readCustomerSearch(q, query, 20, options.includeInactive === true)));
      let data: unknown;
      if (copy) {
        data = copy.value;
      } else {
        // Get authenticated client with JWT tokens
        const authenticatedClient = await getAuthenticatedClient();
        const answer = await authenticatedClient
          .rpc('search_customers', {
            p_search_query: query,
            p_limit: 20,
            ...(options.includeInactive ? { p_include_inactive: true } : {}),
          });
        if (answer.error) {
          throw answer.error; // logged once, by the catch below
        }
        data = answer.data;
      }

      const results = customerRows(data, options);

      log.debug('searchCustomers', { results: results.length });

      return results;
    } catch (error) {
      log.error('Exception in searchCustomers', loggableError(error));
      throw error;
    }
  }

  /**
   * Customers with names like the search, closest first (WH-647): asked only after the exact search answered nothing, and
   * only of a server that has `search_similar_customers`. Never throws: offline, an older server, a failure or a refusal
   * all answer [], and the picker shows its no-match state as before.
   */
  async searchSimilarCustomers(query: string, options: CustomerSearchOptions = {}): Promise<SearchResult[]> {
    if (!backendHasFeature('similarCustomerNames') || !HAS_LETTER.test(query)) return [];
    if (await phoneIsOffline()) return [];
    try {
      const authenticatedClient = await getAuthenticatedClient();
      const answer = await authenticatedClient.rpc('search_similar_customers', {
        p_search_query: query,
        p_limit: SIMILAR_LIMIT,
        ...(options.includeInactive ? { p_include_inactive: true } : {}),
      });
      if (answer.error) throw answer.error;
      const results = customerRows(answer.data, options).slice(0, SIMILAR_LIMIT);
      log.debug('searchSimilarCustomers', { results: results.length });
      return results;
    } catch (error) {
      log.warn('searchSimilarCustomers failed', loggableError(error));
      return [];
    }
  }

  /**
   * Close names for a GRN list search that found nothing (WH-652, `search_grn_names` in `correct` mode). Asked only after
   * the exact search answered with no GRNs, only online and of a server that has it. Never throws: offline, an older
   * server, a failure or a refusal all answer `none`, and the list shows today's "no match".
   */
  async correctGrnSearch(search: string, kind?: SearchNameKind): Promise<GrnSearchCorrection> {
    if (!hasNameLookup(kind) || !HAS_LETTER.test(search)) return NO_CORRECTION;
    if (await phoneIsOffline()) return NO_CORRECTION;
    try {
      const client = await getAuthenticatedClient();
      const answer = await client.rpc('search_grn_names', { p_search: search, p_mode: 'correct', p_limit: SIMILAR_LIMIT, ...(kind ? { p_kind: kind } : {}) });
      if (answer.error) throw answer.error;
      const correction = grnCorrection(unwrapData(answer.data));
      log.debug('correctGrnSearch', { outcome: correction.outcome, names: correction.outcome === 'none' ? 0 : correction.names.length });
      return correction;
    } catch (error) {
      log.warn('correctGrnSearch failed', loggableError(error));
      return NO_CORRECTION;
    }
  }

  /**
   * The names that hold every typed word, from the phone copy, also offline (WH-659). [] when the copy has none (the
   * server is then asked for close names); null when there is no usable copy, and every name is the server's. Never
   * throws: a copy that cannot be read is null.
   */
  async suggestGrnNamesFromCopy(
    search: string,
    exclude: { customerIds: string[]; itemIds: string[] },
    kind?: SearchNameKind
  ): Promise<GrnSearchName[] | null> {
    if (!hasNameLookup(kind) || search.trim().length < 2 || HAS_DIGIT.test(search)) return null;
    const copy = await readVia('stage1', forCustomerAccounts(q => readGrnNames(q, search, exclude, SIMILAR_LIMIT, kind)));
    return copy ? copy.value : null;
  }

  /**
   * Customers and items to offer under the GRN list's search field while typing (WH-652, `search_grn_names` in `suggest`
   * mode). None for a text with a digit, offline or of an older server. Names already in a filter are left out. Never
   * throws: a failure or a refusal answers [].
   */
  async suggestGrnNames(
    search: string,
    exclude: { customerIds: string[]; itemIds: string[] },
    options: SuggestOptions = {}
  ): Promise<GrnSearchName[]> {
    if (!hasNameLookup(options.kind) || search.trim().length < 2 || HAS_DIGIT.test(search)) return [];
    // A screen that follows the connection says so; asked here only when it does not.
    if (options.offline ?? (await phoneIsOffline())) return [];
    const timing = options.timing;
    try {
      let started = Date.now();
      const client = await getAuthenticatedClient();
      if (timing) {
        timing.clientMs = Date.now() - started;
        started = Date.now();
      }
      const answer = await client.rpc('search_grn_names', {
        p_search: search,
        p_mode: 'suggest',
        p_limit: SIMILAR_LIMIT,
        p_exclude_customer_ids: exclude.customerIds.length > 0 ? exclude.customerIds : null,
        p_exclude_item_ids: exclude.itemIds.length > 0 ? exclude.itemIds : null,
        ...(options.kind ? { p_kind: options.kind } : {}),
      });
      if (timing) timing.callMs = Date.now() - started;
      if (answer.error) throw answer.error;
      const names = grnNames(unwrapData(answer.data)?.names);
      log.debug('suggestGrnNames', { results: names.length });
      return names;
    } catch (error) {
      log.warn('suggestGrnNames failed', loggableError(error));
      return [];
    }
  }

  // Search items catalog by name or packaging
  async searchGRNItems(query: string): Promise<SearchResult[]> {
    interface RpcItemResult {
      id: string;
      name: string;
      packaging?: string;
    }
    try {
      if (!query || query.length < 1) {
        return [];
      }

      const copy = await readVia('stage1', forCustomerAccounts(q => readItemSearch(q, query, true)));
      let data: { items?: RpcItemResult[] } | null;
      if (copy) {
        data = copy.value as unknown as { items?: RpcItemResult[] };
      } else {
        // Get authenticated client with JWT tokens
        const authenticatedClient = await getAuthenticatedClient();
        const answer = await authenticatedClient.rpc('search_items_autocomplete', {
          p_search_query: query,
          p_active_only: true,
          p_limit: 20
        });
        if (answer.error) {
          log.error('searchGRNItems error', loggableError(answer.error));
          return [];
        }
        data = answer.data as { items?: RpcItemResult[] } | null;
      }

      if (!data?.items) {
        return [];
      }

      const results = data.items.map((item: RpcItemResult) => ({
        label: item.name,
        value: item.id,
        detail: item.packaging,
        type: 'item' as const
      }));

      log.debug('searchGRNItems', { results: results.length });

      return results;
    } catch (error) {
      log.error('Exception in searchGRNItems', loggableError(error));
      return [];
    }
  }

  // M3 Fix: Using executeRPC wrapper
  // Search dispatches by number using RPC
  // Updated 2026-01-03: Use get_dispatch_list_with_items which has correct filter structure
  async searchDispatches(query: string): Promise<SearchResult[]> {
    if (!query || query.length < 1) {
      return [];
    }

    // Use get_dispatch_list_with_items RPC with disp_no filter (prefix matching)
    // This RPC supports: disp_no (string), disp_no_from, disp_no_to filters
    interface DispatchListResponse {
      dispatches: {
        id: string;
        dispNo?: string;
        disp_no?: string;
        customerName?: string;
        customer_name?: string;
        dispDate?: string;
        disp_date?: string;
        dispatch_date?: string;
      }[];
    }

    const result = await executeRPC<DispatchListResponse, SearchResult[]>(
      getAuthenticatedClient,
      'get_dispatch_list_with_items',
      {
        p_filters: { disp_no: query },  // String for prefix match
        p_sort_by: 'disp_no',
        p_sort_order: 'asc',
        p_page: 1,
        p_limit: 20,
        p_include_items: false  // Don't need items for search results
      },
      {
        context: 'SearchService.searchDispatches',
        errorMessage: t('errors.dispatch.searchFailed'),
        transform: (data) => {
          const dispatches = Array.isArray(data?.dispatches) ? data.dispatches : [];
          return dispatches.map((dispatch: Record<string, unknown>) => {
            // Handle both camelCase and snake_case field names
            const dispNo = firstText(dispatch.dispNo, dispatch.disp_no);
            const customerName = firstText(dispatch.customerName, dispatch.customer_name);
            const dispDate = firstText(dispatch.dispDate, dispatch.disp_date, dispatch.dispatch_date);
            return {
              label: `#${dispNo}`,
              value: dispatch.id as string,
              detail: `${customerName} • ${dispDate ? formatDate(dispDate) : ''}`,
              type: 'dispatch' as const
            };
          });
        }
      }
    );

    log.debug('searchDispatches', { success: result.success, results: result.data?.length ?? 0 });

    return result.success && result.data ? result.data : [];
  }

  // M3 Fix: Using executeRPC wrapper
  // Search GRN numbers using RPC
  async searchGRNNumbers(query: string): Promise<SearchResult[]> {
    if (!query || query.length < 1) {
      return [];
    }

    // Use get_grn_list RPC with gr_no filter
    // Use wide date range to search all GRNs
    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 2);
    const oneYearAhead = new Date();
    oneYearAhead.setFullYear(oneYearAhead.getFullYear() + 1);

    interface GRNListResponse {
      grns: {
        id: string;
        gr_no: string;
        customer_name: string;
        date: string;
        invoice_state?: unknown;
      }[];
    }

    const result = await executeRPC<GRNListResponse, SearchResult[]>(
      getAuthenticatedClient,
      'get_grn_list',
      {
        p_date_from: toLocalISODate(oneYearAgo),
        p_date_to: toLocalISODate(oneYearAhead),
        p_sort_by: 'gr_no',
        p_sort_order: 'asc',
        p_limit: 20,
        p_offset: 0,
        p_filters: { gr_no: query }
      },
      {
        context: 'SearchService.searchGRNNumbers',
        errorMessage: t('errors.grn.searchNumbersFailed'),
        transform: (data) => {
          const grns = Array.isArray(data?.grns) ? data.grns : [];
          return grns.map((grn) => ({
            label: grn.gr_no,
            value: grn.id,
            detail: `${grn.customer_name} • ${formatDate(grn.date)}${
              parseInvoiceState(grn.invoice_state) === 'partly_invoiced' ? ` • ${invoiceStateLabel('partly_invoiced')}` : ''
            }`,
            type: 'grn' as const
          }));
        }
      }
    );

    return result.success && result.data ? result.data : [];
  }

  // Combined search for multiple types
  async searchAll(query: string): Promise<{
    customers: SearchResult[];
    items: SearchResult[];
    dispatches: SearchResult[];
    grnNumbers: SearchResult[];
  }> {
    try {
      const [customers, items, dispatches, grnNumbers] = await Promise.all([
        this.searchCustomers(query),
        this.searchGRNItems(query),
        this.searchDispatches(query),
        this.searchGRNNumbers(query)
      ]);

      return {
        customers,
        items,
        dispatches,
        grnNumbers
      };
    } catch (error) {
      log.error('Exception in searchAll', loggableError(error));
      return {
        customers: [],
        items: [],
        dispatches: [],
        grnNumbers: []
      };
    }
  }
}

export const searchService = new SearchService();