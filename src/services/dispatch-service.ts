import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { compareDocumentNumbers } from '@/utils/documentNumber';
import { offsetToPage, hasMoreItems } from '@/utils/paginationUtils';
import { createBoundedCache, generateScopedCacheKey, getSessionCacheScope } from '@/utils/cacheManager';
import { getSessionGeneration } from '@/config/sessionLifecycle';
import { isMissingFunction, noteRpcSupport, rpcSupport } from '@/config/facilityRpcSupport';
import { unwrapNestedData } from '@/utils/responseUtils';
import { createErrorResponse, executeRPC, handleGlobalAuthError, isOfflineFailure, type RPCResult } from '@/utils/serviceErrorHandler';
import { deduplicatedRequest, generateRequestKey } from '@/utils/requestDedup';
import { BackendDispatchData, RecentDispatchedOrdersResponse } from '@/types/dispatch.types';
import { CACHE_DURATION_LAST_PAGE_MS, CACHE_PREFIXES, PAGINATION } from '@/config/cacheConfig';
import { matchesSearch, searchTerms } from '@/features/filters/searchMatch';
// Import canonical types for migration
import type { RpcPagination } from '@/types/rpc-canonical.types';
import { t } from '@/i18n';
import { importedReadOnlyText } from '@/utils/importedRefusal';
import { customerHistory } from './customerHistoryCache';
import { isUnsettledFailure, serverText } from '@/utils/serverText';
import { waitForServer } from '@/utils/lostAnswer';
import { rpcRefusal } from '@/utils/rpcRefusal';
import { invalidateReportQueries } from '@/lib/queryClient';

// Cache configuration for dispatch data (DRY-7: Using shared cacheManager)
const DISPATCH_CACHE_PREFIX = CACHE_PREFIXES.DISPATCH_LIST;
const DISPATCH_CACHE_EXPIRY_MS = CACHE_DURATION_LAST_PAGE_MS;

/**
 * The offline copies of dispatch list answers are bounded (one entry per page,
 * search, filter and sort): Android keeps all of AsyncStorage in one 6 MB
 * database that also holds the drafts and the report cache.
 */
export const DISPATCH_CACHE_MAX_ENTRIES = 24;
/** All dispatch entries together: about a sixth of Android's 6 MB storage database. */
export const DISPATCH_CACHE_MAX_TOTAL_CHARS = 1024 * 1024;
/** Longest answer kept; a longer page is fetched again rather than stored. */
export const DISPATCH_CACHE_MAX_ENTRY_CHARS = 256 * 1024;

const dispatchCache = createBoundedCache(DISPATCH_CACHE_PREFIX, {
  maxEntries: DISPATCH_CACHE_MAX_ENTRIES,
  maxTotalChars: DISPATCH_CACHE_MAX_TOTAL_CHARS,
  maxEntryChars: DISPATCH_CACHE_MAX_ENTRY_CHARS,
  expiryMs: DISPATCH_CACHE_EXPIRY_MS,
});

/**
 * Generate a dispatch-specific cache key scoped to the signed-in session on the
 * selected server. Without a session scope there is no key: nothing is read
 * from or written to the cache.
 */
const generateDispatchCacheKey = async (
  params: GetDispatchListWithItemsParams & { offset?: number }
): Promise<string | null> => {
  const scope = await getSessionCacheScope();
  if (!scope) return null;
  return generateScopedCacheKey(DISPATCH_CACHE_PREFIX, scope, {
    customerId: params.p_customer_id || 'all',
    sortBy: params.p_sort_by || 'dispatch_date',
    sortOrder: params.p_sort_order || 'desc',
    limit: params.p_limit || PAGINATION.DEFAULT_LIMIT,
    offset: params.offset || 0,
    filters: params.p_filters || {},
  });
};

/**
 * P13: Invalidate all dispatch list caches after mutations
 * Clears all cached dispatch data to ensure fresh data is fetched
 */
export const invalidateDispatchCache = async (): Promise<void> => {
  // Queued behind the cache writes already sent, so none of them can put an entry back.
  await dispatchCache.clear();
};

/**
 * Dispatch item - uses snake_case matching backend RPC response
 */
export interface DispatchItem {
  id: string;
  dispatch_id: string;
  disp_no: string;
  disp_date: string;
  customer_name: string;
  supervisor_name: string | null;
  registration: string | null;
  disp_qty: number;
  grn_item_id: string;
  item_name: string;
  original_qty: number;
  current_stock: number;
  weight: number | null;
  rack: string | null;
  package_mark: string | null;
  created_at: string;
  updated_at: string;
  note?: string | null;
  grn_id: string;
  item_id: string;
  packaging: string | null;
  customer_id: string;
  pricing_mode: string | null;
  supervisor_id: string | null;
  source_order_id?: string | null;
  source_order_no?: string | null;
}

/**
 * Dispatch filters - uses snake_case matching backend RPC parameters
 */
export interface DispatchFilters {
  customer_name?: string;       // Partial customer name search
  disp_no?: string;            // Partial dispatch number search
  disp_no_from?: string;       // Dispatch number range start
  disp_no_to?: string;         // Dispatch number range end
  supervisor_name?: string;    // Partial supervisor name search
  item_name?: string;          // Search dispatches containing this item
  registration?: string;       // Registration number filter
  gr_no?: string;              // GRN number filter
}

/**
 * Dispatch entity - uses snake_case matching backend RPC response
 */
export interface Dispatch {
  id: string;
  dispatch_id: string;
  disp_no: string;
  disp_date: string;
  registration?: string | null;
  note?: string | null;
  customer_id: string;
  customer_name: string;
  supervisor_id: string | null;
  supervisor_name?: string | null;
  total_items?: number;
  total_qty?: number;
  item_summary?: DispatchItemSummary[];
  grn_summary?: {
    unique_grns: number;
    grn_numbers: string[];
  };
  items?: DispatchItemDetail[];
  created_at: string;
  updated_at: string;
  /** Migration 191 (WH-180): imported from the previous system, so read-only. Absent on an older server. */
  imported?: boolean;
}

/**
 * Dispatch item summary - uses snake_case
 */
export interface DispatchItemSummary {
  item_id: string;
  item_name?: string;
  disp_qty?: number;
  weight?: number | null;
  package_mark?: string | null;
  rack?: string | null;
  gr_no?: string;
  grn_item_id: string;
}

/**
 * Dispatch item detail from get_dispatch_list_with_items RPC
 */
export interface DispatchItemDetail {
  item_id: string;
  item_name: string;
  disp_qty: number;
  weight: number | null;
  /** Whether the item tracks weight; false hides the weight (WH-605). Absent: as before. */
  track_weight?: boolean;
  gr_no: string;
  grn_item_id: string;
  package_mark: string | null;
  /** What the lot was received as; not sent to a customer account for a lot of another customer's GRN. */
  grn_qty?: number;
  rack?: string | null;
  /** The GRN the line was taken from (backend 0.7.x and newer); absent from an older backend. */
  grn_id?: string | null;
  /** What the lot is counted in (Bag, Box, Crate), when the backend sends it. */
  packaging?: string | null;
  /** The customer of the line's GRN (WH-537); absent from an older backend. */
  grn_customer_id?: string;
  grn_customer_name?: string;
  /** Whether the caller may open this GRN (WH-551); absent on an older server (treat as openable). */
  can_open_grn?: boolean;
}

/**
 * Dispatch aggregations - uses snake_case
 */
export interface DispatchAggregations {
  total_dispatches: number;
  total_dispatched_qty: number;
  unique_customers: number;
  unique_grns: number;
}

/**
 * Dispatch user access info - uses snake_case
 */
export interface DispatchUserAccess {
  user_id: string;
  role: string;
  is_admin: boolean;
  is_supervisor: boolean;
  accessible_customers: number;
}

/**
 * Dispatch list response - uses snake_case
 */
export interface DispatchListResponseNew {
  success: boolean;
  message: string;
  /** The code of the failure (the gateway's `upgrading`, a PostgREST or SQL state code) when the request failed with one. */
  errorCode?: string;
  /** True when the network failed and this is the list kept on the phone from an earlier load, not a fresh answer. */
  fromCache?: boolean;
  /** With `fromCache`: when (ms since 1970) the kept list was stored, i.e. really loaded. */
  cachedAt?: number;
  data: {
    dispatches: Dispatch[];
    pagination: RpcPagination;
    aggregations: DispatchAggregations;
    filters: {
      date_from: string | null;
      date_to: string | null;
      applied_filters: DispatchFilters;
      sort_by: string;
      sort_order: string;
    };
    user_access: DispatchUserAccess;
  };
}

/**
 * Get dispatch list with items parameters
 */
export interface GetDispatchListWithItemsParams {
  p_customer_id?: string;
  p_filters?: Record<string, unknown>;
  p_sort_by?: 'dispatch_date' | 'disp_no' | 'customer_name';
  p_sort_order?: 'asc' | 'desc';
  p_page?: number;
  p_limit?: number;
  p_include_items?: boolean;
}

export interface GetCustomerDispatchListParams {
  p_customer_id: string;
  p_limit?: number;
  p_offset?: number;
  p_include_items?: boolean;
}

/** A quantity the server leaves out stays unset, never 0: the list card then shows the GRN number alone, not "/0". */
const optionalQuantity = (value: number | string | null | undefined): number | undefined =>
  value === null || value === undefined ? undefined : Number(value) || 0;

export const mapBackendDispatch = (dispatch: BackendDispatchData): Dispatch => {
  const items = dispatch.items || [];
  const calculatedTotalItems = items.length;
  const calculatedTotalQty = items.reduce(
    (sum, item) => sum + (Number(item.dispQty || item.disp_qty) || 0),
    0
  );

  return {
    id: dispatch.id,
    dispatch_id: dispatch.id,
    disp_no: dispatch.dispNo || dispatch.disp_no || '',
    note: dispatch.notes || dispatch.note || null,
    disp_date:
      dispatch.dispDate ||
      dispatch.dispatchDate ||
      dispatch.disp_date ||
      dispatch.dispatch_date ||
      dispatch.date ||
      '',
    registration: dispatch.registration || dispatch.truck_no || null,
    customer_id: dispatch.customerId || dispatch.customer_id || '',
    customer_name: dispatch.customerName || dispatch.customer_name || '',
    supervisor_id: dispatch.supervisorId || dispatch.supervisor_id || null,
    supervisor_name: dispatch.supervisorName || dispatch.supervisor_name || null,
    total_items: dispatch.totalItems || dispatch.total_items || calculatedTotalItems,
    total_qty: dispatch.totalQty || dispatch.total_qty || calculatedTotalQty,
    items: items.map(item => ({
      item_id: item.itemId || item.item_id || '',
      item_name: item.itemName || item.item_name || '',
      disp_qty: Number(item.dispQty || item.disp_qty) || 0,
      weight: Number(item.weight) || null,
      ...(typeof item.track_weight === 'boolean' ? { track_weight: item.track_weight } : {}),
      gr_no: item.grNo || item.gr_no || '',
      grn_item_id: item.grnItemId || item.grn_item_id || '',
      package_mark: item.packageMark || item.package_mark || null,
      grn_qty: optionalQuantity(item.grnQty ?? item.grn_qty),
      rack: item.rack || null,
      // The GRN cell of the list opens it from this id; an older backend sends none.
      grn_id: item.grnId || item.grn_id || null,
      // Boxes and crates are counted as such on the list card; an older backend sends none (counted as bags).
      packaging: item.packaging || null,
      // Whose GRN the line comes from (WH-537); an older backend sends neither, and the line is then unmarked.
      grn_customer_id: item.grn_customer_id ?? undefined,
      grn_customer_name: item.grn_customer_name ?? undefined,
      ...(typeof item.can_open_grn === 'boolean' ? { can_open_grn: item.can_open_grn } : {}),
    })),
    created_at: dispatch.createdAt || dispatch.created_at || '',
    updated_at: dispatch.updatedAt || dispatch.updated_at || '',
    ...(dispatch.imported === true ? { imported: true } : {}),
  };
};

/**
 * @deprecated Use DispatchFilters instead
 * Legacy filters for backward compatibility
 */
export interface LegacyDispatchFilters {
  disp_no?: string;
  customer_name?: string;
  item_name?: string;
  package_mark?: string;
  rack?: string;
}

/**
 * Dispatch list response - uses snake_case
 */
export interface DispatchListResponse {
  success: boolean;
  message: string;
  error?: string;
  data?: {
    items: DispatchItem[];
    pagination: RpcPagination;
    aggregations: {
      total_dispatches: number;
      total_dispatch_qty: number;
    };
    user_access: DispatchUserAccess;
  };
}

/**
 * Get all dispatch items parameters - uses snake_case for sort fields
 */
export interface GetAllDispatchItemsParams {
  p_filters?: LegacyDispatchFilters;
  p_date_from?: string;
  p_date_to?: string;
  p_sort_by?: 'date' | 'disp_no' | 'customer_name' | 'item_name' | 'disp_qty';
  p_sort_order?: 'asc' | 'desc';
  p_limit?: number;
  p_offset?: number;
}

export const getAllDispatchItems = async (
  params: GetAllDispatchItemsParams
): Promise<DispatchListResponse> => {
  try {
    // Get authenticated client with JWT tokens
    const authenticatedClient = await getAuthenticatedClient();
    const { data, error } = await authenticatedClient.rpc('get_all_dispatch_items', params);

    if (error) {
      // Global auth error handling - auto logout on auth failures
      handleGlobalAuthError(error);
      return {
        success: false,
        message: t('errors.dispatch.fetchItemsFailed'),
        error: serverText(error.message || error.details, t('errors.general.unknownDatabase'))
      };
    }

    if (!data) {
      return {
        success: false,
        message: t('errors.general.noDataFromServer'),
        error: t('errors.general.emptyResponse')
      };
    }

    // A denial comes back as the answer: {success:false, data:null, message}. It is not an empty list.
    const refusal = rpcRefusal(data);
    if (refusal) {
      return {
        success: false,
        message: t('errors.dispatch.fetchItemsFailed'),
        error: serverText(refusal.text, t('errors.dispatch.fetchItemsFailed')),
      };
    }

    // The RPC returns data in a nested structure: { data: { items: [...], pagination: {...}, ... } }
    // Using unwrapNestedData utility for consistent response handling (M4 fix)
    const responseData = unwrapNestedData(data) || data;

    // Calculate pagination based on the response structure using standardized utility
    const totalItems = responseData.pagination?.total || responseData.aggregations?.totalDispatches || 0;
    const currentOffset = params.p_offset || 0;
    const currentLimit = params.p_limit || PAGINATION.DEFAULT_LIMIT;
    const itemsReturned = responseData.items?.length || 0;
    // hasMoreItems(offset, pageSize, total): returns true if offset + pageSize < total
    const hasMore = hasMoreItems(currentOffset, itemsReturned, totalItems);

    return {
      success: true,
      message: t('errors.dispatch.itemsFetched'),
      data: {
        items: responseData.items || [],
        pagination: {
          total_count: totalItems,
          limit: currentLimit,
          offset: currentOffset,
          has_more: hasMore
        },
        aggregations: {
          total_dispatches: responseData.aggregations?.totalDispatches || responseData.aggregations?.total_dispatches || 0,
          total_dispatch_qty: responseData.aggregations?.totalDispatchQty || responseData.aggregations?.total_dispatch_qty || 0
        },
        user_access: responseData.userAccess || responseData.user_access || {
          user_id: '',
          role: 'customer',
          is_admin: false,
          is_supervisor: false,
          accessible_customers: 0
        }
      }
    };

  } catch (error) {
    return createErrorResponse(error, t('errors.general.unexpected'), 'DispatchService.getAllDispatchItems');
  }
};

// New function using get_dispatch_list_with_items RPC with optional item details
export const getDispatchListWithItems = async (
  params: GetDispatchListWithItemsParams & { offset?: number } = {}
): Promise<DispatchListResponseNew> => {
  const {
    p_customer_id,
    p_filters = {},
    p_sort_by = 'dispatch_date',
    p_sort_order = 'desc',
    p_limit = 20,
    p_include_items = true,
    offset = 0
  } = params;

  // Session-scoped cache key for this request (DRY-7); null without a session.
  // A cache read or write that crosses a change of session does nothing.
  const cacheGeneration = getSessionGeneration();
  const cacheKey = await generateDispatchCacheKey(params);

  // Only a connectivity failure may be answered from this session's cache. A
  // session change, a missing or unverified session and every authorization
  // failure return the error instead. PostgREST reports a failed fetch as an
  // error object rather than an exception, so both branches below use this.
  const serveCachedList = async (error: unknown): Promise<DispatchListResponseNew | null> => {
    if (!cacheKey || !isOfflineFailure(error)) return null;
    const cachedEntry = await dispatchCache.getEntry<DispatchListResponseNew['data']>(cacheKey, cacheGeneration);
    if (!cachedEntry) return null;
    console.log('[DispatchService] Network error, returning cached dispatch data as fallback');
    return {
      success: true,
      fromCache: true,
      cachedAt: cachedEntry.storedAt,
      message: t('errors.dispatch.listFromCache'),
      data: cachedEntry.data,
    };
  };

  try {
    // Convert offset-based pagination to page-based using standardized utility
    const p_page = offsetToPage(offset, p_limit);

    // Transform filter keys from camelCase (frontend) to snake_case (backend)
    const transformedFilters: Record<string, unknown> = {};
    const keyMap: Record<string, string> = {
      dispNoFrom: 'disp_no_from',
      dispNoTo: 'disp_no_to',
      qtyMin: 'qty_min',
      qtyMax: 'qty_max',
      dispQtyMin: 'disp_qty_min',
      dispQtyMax: 'disp_qty_max',
    };
    for (const [key, value] of Object.entries(p_filters)) {
      if (value !== undefined && value !== null && value !== '') {
        transformedFilters[keyMap[key] || key] = value;
      }
    }

    // Get authenticated client with JWT tokens
    const authenticatedClient = await getAuthenticatedClient();

    // Generate deduplication key for this request (PO9 fix)
    const dedupKey = generateRequestKey('getDispatchListWithItems', {
      p_customer_id, p_filters: transformedFilters, p_sort_by, p_sort_order, p_page, p_limit, p_include_items
    });

    console.time('⏱️ [Dispatch Service] RPC call duration');
    const { data, error } = await deduplicatedRequest(dedupKey, async () => {
      return authenticatedClient.rpc('get_dispatch_list_with_items', {
        p_customer_id: p_customer_id || null,
        p_filters: transformedFilters,
        p_sort_by,
        p_sort_order,
        p_page,
        p_limit,
        p_include_items
      });
    });
    console.timeEnd('⏱️ [Dispatch Service] RPC call duration');

    if (__DEV__ && data) {
      // Counts only: the response carries customer, GRN and item data.
      const dispatches = (data.dispatches || data.data?.dispatches || []) as Array<{ items?: unknown[] }>;
      const totalItems = dispatches.reduce((sum: number, d) => sum + (d.items?.length || 0), 0);
      console.log('[DispatchService] get_dispatch_list_with_items returned', {
        dispatches: dispatches.length,
        totalItems,
      });
    }

    if (error) {
      console.error('[getDispatchListWithItems] RPC error', { code: error.code });
      // Global auth error handling - auto logout on auth failures
      handleGlobalAuthError(error);
      const cached = await serveCachedList(error);
      if (cached) return cached;
      return {
        success: false,
        message: serverText(error.message, t('errors.dispatch.fetchListFailed')),
        ...(error.code ? { errorCode: error.code } : {}),
        data: {
          dispatches: [],
          pagination: { total_count: 0, limit: p_limit, offset: offset, has_more: false },
          aggregations: { total_dispatches: 0, total_dispatched_qty: 0, unique_customers: 0, unique_grns: 0 },
          filters: { date_from: null, date_to: null, applied_filters: {}, sort_by: 'disp_date', sort_order: p_sort_order },
          user_access: { user_id: '', role: 'customer', is_admin: false, is_supervisor: false, accessible_customers: 0 }
        }
      };
    }

    if (!data || !data.success) {
      console.error('[getDispatchListWithItems] Invalid response', { success: data?.success === true });
      return {
        success: false,
        message: serverText(data?.message, t('errors.general.noDataFromServer')),
        data: {
          dispatches: [],
          pagination: { total_count: 0, limit: p_limit, offset: offset, has_more: false },
          aggregations: { total_dispatches: 0, total_dispatched_qty: 0, unique_customers: 0, unique_grns: 0 },
          filters: { date_from: null, date_to: null, applied_filters: {}, sort_by: 'disp_date', sort_order: p_sort_order },
          user_access: { user_id: '', role: 'customer', is_admin: false, is_supervisor: false, accessible_customers: 0 }
        }
      };
    }

    // Map response to match existing structure
    // Note: RPC returns page-based pagination, we need to convert back to offset-based
    const responseData = data.data;
    const dispatchesReturned = responseData.dispatches?.length || 0;
    const totalItems =
      responseData.pagination?.total_count ||
      responseData.pagination?.total ||
      responseData.total_count ||
      responseData.totalCount ||
      0;
    const currentPage =
      responseData.pagination?.current_page ||
      responseData.pagination?.currentPage ||
      responseData.current_page ||
      responseData.currentPage ||
      p_page;
    const totalPages =
      responseData.pagination?.total_pages ||
      responseData.pagination?.totalPages ||
      responseData.total_pages ||
      responseData.totalPages ||
      0;

    // Calculate hasMore: prefer page-based comparison if totalPages is available,
    // otherwise fall back to checking if we got a full page of results
    const hasMore = totalPages > 0
      ? currentPage < totalPages
      : dispatchesReturned >= p_limit; // Assume more if we got a full page

    if (__DEV__) console.log('[DispatchService] Pagination calculation:', {
      totalItems,
      currentPage,
      totalPages,
      hasMore,
      requestedPage: p_page,
      requestedOffset: offset,
      dispatchesReturned,
      p_limit,
    });

    // Map backend field names to frontend interface (snake_case)
    // BackendDispatchData is imported from @/types/dispatch.types
    const mappedDispatches: Dispatch[] = responseData.dispatches.map(mapBackendDispatch);

    const responsePayload = {
      ...responseData,
      dispatches: mappedDispatches,
      pagination: {
        total_count: totalItems,
        limit: p_limit,
        offset: offset,
        has_more: hasMore
      }
    };

    // Cache successful response for offline access (fire and forget, never rejects) - DRY-7.
    // Bounded: older and surplus entries of the dispatch prefix are removed by this write.
    if (cacheKey) {
      void dispatchCache.set(cacheKey, responsePayload, cacheGeneration);
    }

    return {
      success: true,
      message: serverText(data.message, t('errors.dispatch.listRetrieved')),
      data: responsePayload
    };

  } catch (error) {
    console.error('[getDispatchListWithItems] Exception:', error);

    const cached = await serveCachedList(error);
    if (cached) return cached;

    return {
      ...createErrorResponse(error, t('errors.general.unexpected'), 'DispatchService.getDispatchListWithItems'),
      data: {
        dispatches: [],
        pagination: { total_count: 0, limit: params.p_limit || PAGINATION.DEFAULT_LIMIT, offset: params.offset || 0, has_more: false },
        aggregations: { total_dispatches: 0, total_dispatched_qty: 0, unique_customers: 0, unique_grns: 0 },
        filters: { date_from: null, date_to: null, applied_filters: {}, sort_by: 'disp_date', sort_order: params.p_sort_order || 'desc' },
        user_access: { user_id: '', role: 'customer', is_admin: false, is_supervisor: false, accessible_customers: 0 }
      }
    };
  }
};

/** The list of a customer account with nothing in it: the frame of every answer, and what a failure carries. */
const noCustomerDispatches = (limit: number, offset: number): DispatchListResponseNew['data'] => ({
  dispatches: [],
  pagination: { total_count: 0, limit, offset, has_more: false },
  aggregations: {
    total_dispatches: 0,
    total_dispatched_qty: 0,
    unique_customers: 0,
    unique_grns: 0,
  },
  filters: {
    date_from: null,
    date_to: null,
    applied_filters: {},
    sort_by: 'disp_date',
    sort_order: 'desc',
  },
  user_access: {
    user_id: '',
    role: 'customer',
    is_admin: false,
    is_supervisor: false,
    accessible_customers: 1,
  },
});

/** The answer of get_customer_dispatch_list and of get_own_dispatch_list: the same rows and the same pagination. */
interface CustomerDispatchAnswer {
  success?: boolean;
  message?: string;
  data?: { dispatches?: BackendDispatchData[] | null; pagination?: Partial<RpcPagination> | null } | null;
}

const customerDispatchFailure = (error: unknown, limit: number, offset: number, context: string): DispatchListResponseNew => ({
  ...createErrorResponse(error, t('errors.dispatch.fetchCustomerFailed'), context),
  data: noCustomerDispatches(limit, offset),
});

/** One page of a customer account's dispatches from the server's answer. */
function customerDispatchPage(
  { data, error }: { data: CustomerDispatchAnswer | null; error: unknown },
  limit: number,
  offset: number,
  context: string
): DispatchListResponseNew {
  if (error) return customerDispatchFailure(error, limit, offset, context);

  const emptyData = noCustomerDispatches(limit, offset);
  if (!data?.success || !data.data) {
    return {
      success: false,
      message: serverText(data?.message, t('errors.dispatch.fetchCustomerFailed')),
      data: emptyData,
    };
  }

  const dispatches: Dispatch[] = (data.data.dispatches || []).map(mapBackendDispatch);
  const pagination = data.data.pagination || {};
  const totalCount = Number(pagination.total_count) || dispatches.length;

  return {
    success: true,
    message: serverText(data.message, t('errors.dispatch.customerRetrieved')),
    data: {
      ...emptyData,
      dispatches,
      pagination: {
        total_count: totalCount,
        limit: Number(pagination.limit) || limit,
        offset: Number(pagination.offset) || offset,
        has_more:
          typeof pagination.has_more === 'boolean'
            ? pagination.has_more
            : hasMoreItems(offset, limit, totalCount),
      },
      aggregations: {
        ...emptyData.aggregations,
        total_dispatches: totalCount,
        total_dispatched_qty: dispatches.reduce(
          (total, dispatch) => total + (dispatch.total_qty || 0),
          0
        ),
        unique_customers: new Set(dispatches.map(dispatch => dispatch.customer_id)).size,
        unique_grns: new Set(
          dispatches.flatMap(dispatch => dispatch.items?.map(item => item.gr_no) || [])
        ).size,
      },
    },
  };
}

export const getCustomerDispatchList = async (
  params: GetCustomerDispatchListParams
): Promise<DispatchListResponseNew> => {
  const limit = Math.min(Math.max(params.p_limit || 10, 1), 100);
  const offset = Math.max(params.p_offset || 0, 0);
  const context = 'DispatchService.getCustomerDispatchList';

  if (!params.p_customer_id) {
    return {
      success: false,
      message: t('errors.customer.idRequired'),
      data: noCustomerDispatches(limit, offset),
    };
  }

  try {
    const answer = await (await getAuthenticatedClient()).rpc('get_customer_dispatch_list', {
      p_customer_id: params.p_customer_id,
      p_limit: limit,
      p_offset: offset,
      p_include_items: params.p_include_items ?? true,
    });
    return customerDispatchPage(answer, limit, offset, context);
  } catch (error) {
    return customerDispatchFailure(error, limit, offset, context);
  }
};

/** Rows per request when collecting a customer account's dispatches. */
const CUSTOMER_DISPATCH_PAGE = 100;
/**
 * Upper bound on dispatches collected per customer. It only stops a runaway
 * collection; when it is reached the list says so (history_limit_reached)
 * instead of reporting "no match" for what it did not read.
 */
export const CUSTOMER_DISPATCH_MAX = 10000;

export interface AssignedCustomerDispatchParams {
  p_sort_by?: 'disp_no' | 'dispatch_date';
  p_sort_order?: 'asc' | 'desc';
  p_limit?: number;
  offset?: number;
  /** Same keys the staff list sends (see selectCustomerDispatches). */
  p_filters?: Record<string, unknown>;
  /** Read the server again instead of the history kept for paging (pull to refresh). */
  p_fresh?: boolean;
}

/** True when a filter value filters nothing: unset, blank or an empty list. */
const isBlankFilter = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && value.length === 0);

type CollectedDispatches = { dispatches: Dispatch[]; limitReached: boolean } | DispatchListResponseNew;

/** Requests in flight at once while collecting one customer's dispatches. */
export const CUSTOMER_DISPATCH_PARALLEL = 5;

/**
 * Every dispatch of one customer, newest first. The server gives at most 100
 * rows per request, so a long history is many requests: the first one says
 * how many rows there are, and the rest are sent a few at a time instead of
 * one after another (6,000 dispatches: 12 rounds, not 60).
 */
async function collectCustomerDispatches(customerId: string): Promise<CollectedDispatches> {
  const pageAt = (offset: number) =>
    getCustomerDispatchList({
      p_customer_id: customerId,
      p_limit: CUSTOMER_DISPATCH_PAGE,
      p_offset: offset,
      p_include_items: true,
    });
  const first = await pageAt(0);
  if (!first.success) return first;
  const pages: Dispatch[][] = [first.data.dispatches];
  const total = first.data.pagination.total_count;
  if (first.data.pagination.has_more && first.data.dispatches.length > 0) {
    const offsets: number[] = [];
    for (let offset = CUSTOMER_DISPATCH_PAGE; offset < Math.min(total, CUSTOMER_DISPATCH_MAX); offset += CUSTOMER_DISPATCH_PAGE)
      offsets.push(offset);
    for (let start = 0; start < offsets.length; start += CUSTOMER_DISPATCH_PARALLEL) {
      const round = await Promise.all(offsets.slice(start, start + CUSTOMER_DISPATCH_PARALLEL).map(pageAt));
      const failed = round.find(page => !page.success);
      if (failed) return failed;
      pages.push(...round.map(page => page.data.dispatches));
    }
  }
  // A dispatch created while the pages were read moves the rows after it by
  // one, so a row can come twice: it is kept once.
  const seen = new Set<string>();
  const collected = pages.flat().filter(dispatch => {
    if (seen.has(dispatch.id)) return false;
    seen.add(dispatch.id);
    return true;
  });
  return { dispatches: collected, limitReached: total > CUSTOMER_DISPATCH_MAX };
}

/**
 * The filters, search and order of the staff dispatch list (get_dispatch_list_with_items),
 * applied to dispatches already collected for a customer account. Same filter
 * keys, same meaning: a line filter matches when one line of the dispatch does.
 */
export function selectCustomerDispatches(
  all: Dispatch[],
  filters: Record<string, unknown>,
  sortBy: 'disp_no' | 'dispatch_date' = 'dispatch_date',
  sortOrder: 'asc' | 'desc' = 'desc'
): Dispatch[] {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
  const moment = (value: unknown) => {
    const time = text(value) ? Date.parse(text(value)) : NaN;
    return Number.isNaN(time) ? null : time;
  };
  const itemIds = Array.isArray(filters.item_ids) ? (filters.item_ids as string[]) : [];
  const from = text(filters.disp_no_from);
  const to = text(filters.disp_no_to);
  const dateFrom = moment(filters.date_from);
  const dateTo = moment(filters.date_to);
  const qtyMin = number(filters.disp_qty_min);
  const qtyMax = number(filters.disp_qty_max);
  const packageTerms = searchTerms(text(filters.package_mark));
  const terms = searchTerms(text(filters.search));
  // The backend's order for document numbers, so customer accounts and warehouse roles agree.
  const compareNo = compareDocumentNumbers;

  const matching = all.filter(dispatch => {
    const lines = dispatch.items ?? [];
    if (itemIds.length > 0 && !lines.some(item => itemIds.includes(item.item_id))) return false;
    if (from && compareNo(dispatch.disp_no, from) < 0) return false;
    if (to && compareNo(dispatch.disp_no, to) > 0) return false;
    if (dateFrom !== null || dateTo !== null) {
      const time = Date.parse(String(dispatch.disp_date));
      if (Number.isNaN(time)) return false;
      if (dateFrom !== null && time < dateFrom) return false;
      if (dateTo !== null && time > dateTo) return false;
    }
    if (qtyMin !== null || qtyMax !== null) {
      const fits = (qty: number) => (qtyMin === null || qty >= qtyMin) && (qtyMax === null || qty <= qtyMax);
      if (!lines.some(item => fits(item.disp_qty ?? 0))) return false;
    }
    if (packageTerms.length > 0 && !lines.some(item => matchesSearch(packageTerms, [item.package_mark]))) return false;
    // Each word may match the dispatch itself or any one of its lines.
    return terms.every(term =>
      matchesSearch([term], [dispatch.disp_no, dispatch.customer_name, dispatch.registration]) ||
      lines.some(item => matchesSearch([term], [item.item_name, item.package_mark, item.rack, item.gr_no]))
    );
  });
  const direction = sortOrder === 'asc' ? 1 : -1;
  return matching.sort((a, b) => {
    const primary =
      sortBy === 'disp_no'
        ? compareNo(a.disp_no, b.disp_no)
        : String(a.disp_date).localeCompare(String(b.disp_date));
    return (primary || compareNo(a.disp_no, b.disp_no)) * direction;
  });
}

/**
 * The staff list's filters on the quantity RECEIVED. get_own_dispatch_list does not know them: they would tell a
 * customer account what another customer received.
 */
const RECEIVED_QUANTITY_FILTERS = ['qty_min', 'qty_max'];

/**
 * One page of the dispatches of the account's own customers `customerIds`, searched, filtered and sorted by the server
 * (get_own_dispatch_list, backend migration 320, WH-766). Null when the server cannot answer the question: it is older,
 * or a filter is on the quantity received.
 */
async function getOwnDispatchList(
  customerIds: string[],
  filters: Record<string, unknown>,
  sortBy: 'disp_no' | 'dispatch_date',
  sortOrder: 'asc' | 'desc',
  limit: number,
  offset: number
): Promise<DispatchListResponseNew | null> {
  if (rpcSupport('ownDispatchList') === false) return null;
  if (RECEIVED_QUANTITY_FILTERS.some(key => !isBlankFilter(filters[key]))) return null;
  const context = 'DispatchService.getOwnDispatchList';
  const generation = getSessionGeneration();
  try {
    const answer = await (await getAuthenticatedClient()).rpc('get_own_dispatch_list', {
      p_filters: { ...filters, customer_ids: customerIds },
      p_sort_by: sortBy,
      p_sort_order: sortOrder,
      p_limit: limit,
      p_offset: offset,
      p_include_items: true,
    });
    if (isMissingFunction(answer.error)) {
      // An answer that came after a change of facility says nothing about the new one.
      if (generation === getSessionGeneration()) noteRpcSupport('ownDispatchList', false);
      return null;
    }
    return customerDispatchPage(answer, limit, offset, context);
  } catch (error) {
    return customerDispatchFailure(error, limit, offset, context);
  }
}

/**
 * Dispatch list for a customer account. The all-customers list RPC is for
 * warehouse roles only: the server gives the account its own page
 * (get_own_dispatch_list). On a server older than migration 320 this collects
 * get_customer_dispatch_list for each assigned customer and sorts, filters and
 * pages the result here.
 */
export const getAssignedCustomerDispatchList = async (
  assignedCustomerIds: string[],
  params: AssignedCustomerDispatchParams = {}
): Promise<DispatchListResponseNew> => {
  const limit = Math.min(Math.max(params.p_limit || PAGINATION.DEFAULT_LIMIT, 1), 100);
  const offset = Math.max(params.offset || 0, 0);
  const sortBy = params.p_sort_by || 'dispatch_date';
  const sortOrder = params.p_sort_order || 'desc';
  const filters = params.p_filters || {};
  const empty = (message: string, success: boolean): DispatchListResponseNew => {
    const data = noCustomerDispatches(limit, offset);
    return {
      success,
      message,
      data: {
        ...data,
        filters: { ...data.filters, sort_order: sortOrder },
        user_access: { ...data.user_access, accessible_customers: 0 },
      },
    };
  };

  const assigned = [...new Set(assignedCustomerIds.filter(Boolean))];
  const requested = Array.isArray(filters.customer_ids) ? (filters.customer_ids as string[]) : [];
  if (requested.some(id => !assigned.includes(id))) return empty(t('errors.customer.accessDenied'), false);
  const targetIds = requested.length > 0 ? requested : assigned;
  if (targetIds.length === 0) {
    return empty(t('errors.customer.noAssignment'), false);
  }

  // One customer, newest first, nothing filtered: the customer RPC pages and
  // counts this on the server, so only the page asked for is downloaded.
  const unfiltered = Object.entries(filters).every(([key, value]) => key === 'customer_ids' || isBlankFilter(value));
  if (targetIds.length === 1 && unfiltered && sortBy === 'dispatch_date' && sortOrder === 'desc') {
    const page = await getCustomerDispatchList({
      p_customer_id: targetIds[0],
      p_limit: limit,
      p_offset: offset,
      p_include_items: true,
    });
    if (page.success) {
      // The server orders one day's dispatches by creation; within the page
      // they are shown by number, as everywhere else in the list.
      page.data.dispatches = selectCustomerDispatches(page.data.dispatches, {}, sortBy, sortOrder);
      page.data.user_access.accessible_customers = assigned.length;
    }
    return page;
  }

  // Anything else is searched, filtered, sorted and paged by the server.
  const own = await getOwnDispatchList(targetIds, filters, sortBy, sortOrder, limit, offset);
  if (own) {
    own.data.filters.sort_order = sortOrder;
    own.data.user_access.accessible_customers = assigned.length;
    return own;
  }

  // On an older server, and with a filter on the quantity received, the customer's whole
  // history is needed here: the RPC for one customer has no search, filter or sort. It is
  // collected once and kept for a short time (customerHistoryCache), not downloaded again
  // for every page.
  const perCustomer = await Promise.all(
    targetIds.map(customerId =>
      customerHistory<CollectedDispatches>(
        `dispatches:${customerId}`,
        () => collectCustomerDispatches(customerId),
        { fresh: params.p_fresh, keep: result => 'dispatches' in result }
      )
    )
  );
  const failed = perCustomer.find((result): result is DispatchListResponseNew => !('dispatches' in result));
  if (failed) return failed;
  const histories = perCustomer as { dispatches: Dispatch[]; limitReached: boolean }[];

  const matching = selectCustomerDispatches(histories.flatMap(history => history.dispatches), filters, sortBy, sortOrder);

  const dispatches = matching.slice(offset, offset + limit);
  const result = empty(t('errors.dispatch.customerRetrieved'), true);
  result.data.dispatches = dispatches;
  result.data.pagination = {
    total_count: matching.length,
    limit,
    offset,
    has_more: offset + dispatches.length < matching.length,
    ...(histories.some(history => history.limitReached) ? { history_limit_reached: true } : {}),
  };
  result.data.aggregations = {
    total_dispatches: matching.length,
    total_dispatched_qty: matching.reduce((total, dispatch) => total + (dispatch.total_qty || 0), 0),
    unique_customers: new Set(matching.map(dispatch => dispatch.customer_id)).size,
    unique_grns: new Set(matching.flatMap(dispatch => dispatch.items?.map(item => item.gr_no) || [])).size,
  };
  result.data.user_access.accessible_customers = assigned.length;
  return result;
};

/**
 * Is the dispatch gone? Asked after a delete got no answer. True when the server says there is no such dispatch,
 * false when it is still there, null when that could not be found out (no answer again, or a refusal that says
 * nothing about it).
 */
const dispatchIsGone = async (dispatchId: string): Promise<boolean | null> => {
  try {
    const authenticatedClient = await getAuthenticatedClient();
    const { data, error } = await authenticatedClient.rpc('get_dispatch_details', { p_dispatch_id: dispatchId });
    if (error) return null;
    const body = data?.data || data;
    if (body?.dispatch) return false;
    // "Dispatch not found or access denied": the person who just deleted it may delete it, so it is not the second.
    return /not found/i.test(rpcRefusal(data)?.text ?? '') ? true : null;
  } catch {
    return null;
  }
};

/** Waits `ms`, or until `signal` is aborted. */
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
  });

/**
 * What became of a delete that got no answer (owner rule D22): wait until the phone is online and the server has had
 * time, then read the dispatch. 'gone' = the delete went through, 'there' = it did not, 'aborted' = the person left.
 * A read that cannot tell is asked again, a little later each time (up to 30 s apart).
 */
async function whatBecameOfDelete(dispatchId: string, sentAt: number, signal?: AbortSignal): Promise<'gone' | 'there' | 'aborted'> {
  let wait = 2000;
  for (;;) {
    try {
      await waitForServer(sentAt, signal);
    } catch {
      // Aborted while waiting; the check below says so.
    }
    if (signal?.aborted) return 'aborted';
    const gone = await dispatchIsGone(dispatchId);
    if (signal?.aborted) return 'aborted';
    if (gone !== null) return gone ? 'gone' : 'there';
    await pause(wait, signal);
    wait = Math.min(wait * 2, 30000);
  }
}

/** The server's answer to a delete of a dispatch it does not have ("Dispatch not found"). */
const isDispatchNotFound = (answer: Record<string, any> | null | undefined): boolean =>
  answer?.success === false && /dispatch not found/i.test(String(answer.error ?? answer.message ?? ''));

/** A count the server sent, as a whole number (0 when it sent none). */
const countOf = (value: unknown): number => (typeof value === 'number' && value > 0 ? Math.floor(value) : 0);

export interface DeleteDispatchResult {
  success: boolean;
  message: string;
  error?: string;
  invoiceItemsCount?: number;
  blockingReason?: string;
  instructions?: string;
  cacheInvalidated?: boolean;
  orderRestored?: boolean;
  restoredOrderId?: string;
  /** Order lines given back to the customer's order. */
  orderLinesGivenBack?: number;
  /** Lines saved before the order's quantities were recorded: nothing could be given back for them. */
  orderLinesNotRestored?: number;
  /** Lines that could not be given back because the customer has no open order and one could not be made. */
  orderLinesWithoutOpenOrder?: number;
  /**
   * The delete got no answer and the dispatch was found gone afterwards: what became of the customer's order is not
   * known, so the screen says to check it.
   */
  orderCountsUnknown?: boolean;
  /** The person left while the app was still asking the server what became of the delete; nothing more was done. */
  aborted?: boolean;
}

export interface DeleteDispatchOptions {
  /** The delete got no answer: the screen locks until the server says whether the dispatch is gone. */
  onLostAnswer?: () => void;
  /** Aborted when the person leaves; the check stops and the delete is not sent again. */
  signal?: AbortSignal;
}

/**
 * Delete a dispatch by ID with comprehensive cleanup
 * Restores stock, recreates order items, restores cart quantities, and resets order status.
 *
 * When the request gets no answer (it may have reached the server) the screen is told to lock, and once the phone is
 * online and the server has had time the dispatch is read again: if the server no longer has it the delete went
 * through, and the answer says so (with `orderCountsUnknown`); if it is still there the delete is sent once more, and
 * its answer is handled as any answer (a lost answer again repeats this).
 */
export const deleteDispatch = async (
  dispatchId: string,
  userId: string,
  options: DeleteDispatchOptions = {}
): Promise<DeleteDispatchResult> => {
  try {
    console.log('[DispatchService] Deleting dispatch', dispatchId);

    /** The dispatch is not there: the delete went through (this one, or an earlier one whose answer was lost). */
    const deletedAlready = async (): Promise<DeleteDispatchResult> => {
      void invalidateReportQueries();
      try {
        await invalidateDispatchCache();
      } catch (cacheError) {
        console.error('[DispatchService] Cache invalidation failed (mutation succeeded):', cacheError);
      }
      return { success: true, message: t('errors.dispatch.deletedWithRestore'), orderCountsUnknown: true };
    };

    let result: RPCResult<Record<string, any>>;
    // True after a delete whose answer was lost: from then on this is a RESEND, which has to be settled (owner rule D22).
    let resent = false;
    for (;;) {
      const sentAt = Date.now();
      result = await executeRPC<Record<string, any>>(
        getAuthenticatedClient,
        'delete_dispatch_with_order_cleanup',
        { p_dispatch_id: dispatchId, p_user_id: userId },
        {
          context: 'DispatchService.deleteDispatch',
          // A failure after the request went out reads "It may have been deleted", not "saved"
          write: true,
          delete: true,
          errorMessage: t('errors.dispatch.deleteFailed'),
          unwrapNested: false,
          // A refusal comes as the answer of a successful call; it is read below
          validateSuccess: false,
        }
      );
      // The answer of a resend is "Dispatch not found": the dispatch is gone, which is what was asked for (the delete
      // whose answer was lost went through, or someone else deleted it). The order's counts are not known.
      if (resent && result.success && isDispatchNotFound(result.data)) {
        console.log('[DispatchService] The resend was answered "not found": the dispatch is gone');
        return await deletedAlready();
      }
      // No answer (`lostAnswer`, from executeRPC; a statement timeout, 57014, is not one: nothing was deleted). On a
      // resend any failure that is not the server's answer (57014 while it waits behind the first delete, a failure
      // before sending, a changed session) leaves the attempt unsettled too: back to the check, never an error that
      // unlocks the screen.
      const unsettled = !result.success && (result.lostAnswer === true || (resent && isUnsettledFailure(result, result.errorCode)));
      if (!unsettled) break;

      console.warn('[DispatchService] delete_dispatch_with_order_cleanup got no answer; asking the server', { code: result.errorCode });
      options.onLostAnswer?.();
      const outcome = await whatBecameOfDelete(dispatchId, sentAt, options.signal);
      if (outcome === 'aborted') return { success: false, aborted: true, message: '' };
      if (outcome === 'gone') {
        console.log('[DispatchService] The dispatch is gone: the delete went through');
        return await deletedAlready();
      }
      console.log('[DispatchService] The dispatch is still there; sending the delete again');
      resent = true;
    }

    if (!result.success) {
      console.error('[DispatchService] delete_dispatch_with_order_cleanup failed', { code: result.errorCode });
      return { success: false, message: result.message, error: result.error };
    }

    // The RPC returns a single object, not an array
    const answer = result.data ?? {};

    if (answer.success === false) {
      const importedText = importedReadOnlyText(answer);
      if (importedText) return { success: false, message: importedText, error: answer.error };
      console.error('[DispatchService] Dispatch deletion refused', { blocked: Boolean(answer.blocking_reason) });
      return {
        success: false,
        message: serverText(answer.message, t('errors.dispatch.deleteFailed'), { write: true }),
        error: answer.error,
        invoiceItemsCount: answer.invoice_items_count,
        blockingReason: answer.blocking_reason,
        instructions: answer.instructions,
      };
    }

    console.log('[DispatchService] Dispatch deleted successfully');
    // The write changed what reports count: a report on screen asks again (SR-10).
    void invalidateReportQueries();
    console.log('[DispatchService] Order restored:', answer.order_restored || answer.orderRestored || false);

    // P13: Invalidate cache after successful deletion
    // E10 Fix: Handle cache invalidation errors gracefully
    let cacheInvalidated = true;
    try {
      await invalidateDispatchCache();
    } catch (cacheError) {
      console.error('[DispatchService] Cache invalidation failed (mutation succeeded):', cacheError);
      cacheInvalidated = false;
    }

    return {
      success: true,
      message: serverText(answer.message, t('errors.dispatch.deletedWithRestore')),
      cacheInvalidated, // E10: Inform UI if cache invalidation failed
      orderRestored: answer.order_restored || answer.orderRestored || false,
      restoredOrderId: answer.restored_order_id || answer.restoredOrderId,
      orderLinesGivenBack: countOf(answer.order_restoration?.total_items_restored),
      orderLinesNotRestored: countOf(answer.cart_lines_not_restored),
      orderLinesWithoutOpenOrder: countOf(answer.cart_lines_without_open_cart),
    };
  } catch (error) {
    console.error('[DispatchService] Exception deleting dispatch:', error);
    return createErrorResponse(error, t('errors.general.unexpected'), 'DispatchService.deleteDispatch');
  }
};

/**
 * Get recent dispatched orders (dispatches created from orders)
 * Uses get_recent_dispatched_orders RPC
 * Only accessible by admin, supervisor, staff roles
 */
export const getRecentDispatchedOrders = async (
  limit: number = 10,
  offset: number = 0
): Promise<RecentDispatchedOrdersResponse> => {
  try {
    if (__DEV__) {
      console.log('[DispatchService] Fetching recent dispatched orders:', { limit, offset });
    }

    const authenticatedClient = await getAuthenticatedClient();
    const { data, error } = await authenticatedClient.rpc('get_recent_dispatched_orders', {
      p_limit: limit,
      p_offset: offset,
    });

    if (error) {
      console.error('[DispatchService] get_recent_dispatched_orders RPC error:', error);
      // Global auth error handling - auto logout on auth failures
      handleGlobalAuthError(error);
      return {
        success: false,
        error: serverText(error.message, t('errors.dispatch.fetchRecentOrdersFailed')),
      };
    }

    if (!data) {
      return {
        success: false,
        error: t('errors.general.noDataFromServer'),
      };
    }

    // Handle access denied case
    if (!data.success) {
      return {
        success: false,
        error: serverText(data.error, t('errors.general.accessDenied')),
      };
    }

    if (__DEV__) {
      console.log('[DispatchService] Recent dispatched orders fetched:', {
        count: data.data?.dispatches?.length || 0,
        total: data.data?.total_count || 0,
      });
    }

    return {
      success: true,
      data: data.data,
    };
  } catch (error) {
    console.error('[DispatchService] Exception in getRecentDispatchedOrders:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : t('errors.general.unexpected'),
    };
  }
};
