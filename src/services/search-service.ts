import NetInfo from '@react-native-community/netinfo';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { backendHasFeature } from '@/config/backendFeatures';
import { getLanStatus } from '@/config/lanTransport';
import { isOfflineState } from '@/config/netOffline';
import { customerDetail } from '@/utils/customerDetail';
import { invoiceStateLabel, parseInvoiceState } from '@/features/charging/invoiceState';
import { forCustomerAccounts, readVia } from '@/features/phone-copy/readRoute';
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