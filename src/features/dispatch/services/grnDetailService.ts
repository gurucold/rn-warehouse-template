/**
 * GRN Detail Service
 * Handles fetching GRN details and items for dispatch form
 * Provides autocomplete search for GRN numbers
 */

import { containsPattern, escapeLike } from '@/utils/postgrestFilter';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { t } from '@/i18n';
import type {
  GRNDetailResponse,
  GRNDetailHeader,
  GRNDetailItem,
  GRNAutocompleteItem,
} from '@/types/dispatch.types';
import { serverText } from '@/utils/serverText';
import { rpcRefusal } from '@/utils/rpcRefusal';
import { createLogger } from '@/utils/logger';
import { trackWeightField } from '@/utils/trackWeight';

const log = createLogger('dispatch');

// ============================================================================
// SEARCH GRN NUMBERS (Autocomplete)
// ============================================================================

/**
 * The LIKE pattern for typed GRN text. The prefix buttons give one letter and the keypad only digits, but a number may
 * carry a longer letter prefix ("DV0102"): letters then digits ("D0102", "DV0102") match any letters in between, so
 * "D" + "0102" finds "DV0102". Anything else is a plain "contains".
 */
export const grnSearchPattern = (query: string): string => {
  const typed = query.trim();
  const split = /^([A-Za-z]+)(\d+)$/.exec(typed);
  return split ? `%${escapeLike(split[1])}%${escapeLike(split[2])}%` : containsPattern(query);
};

/** `<prefix>%<digits>%`: starts with the tapped prefix, any characters (digits too) may lie between it and the digits typed after it. */
export const anchoredPattern = (query: string, prefix: string): string => {
  const typed = query.trim();
  const rest = typed.startsWith(prefix) ? typed.slice(prefix.length) : '';
  return rest ? `${escapeLike(prefix)}%${escapeLike(rest)}%` : `${escapeLike(prefix)}%`;
};

/**
 * Search GRN numbers with autocomplete
 * Used for the dispatch customer's own GRNs: "Choose goods" and GRNAutocompleteBottomSheet always pass that
 * customer (other customers' GRNs come from searchOtherCustomersGRNs). With `startsWith` (the prefix button tapped) the number
 * must begin with that prefix, then any letters, then the digits typed after it ("D" + "0102" finds "DV0102", also on
 * older servers whose prefix is one letter); otherwise the text only has to be contained.
 */
export const searchGRNNumbers = async (
  query: string,
  customerId?: string,
  options?: { startsWith?: string }
): Promise<GRNAutocompleteItem[]> => {
  try {
    console.log('[GRNDetailService] Searching GRN numbers with query:', query);

    if (!query || query.trim().length === 0) {
      return [];
    }

    const authenticatedClient = await getAuthenticatedClient();

    // Build query
    let queryBuilder = authenticatedClient
      .from('goodsreceived')
      .select('id, gr_no, date, customer_name')
      .ilike('gr_no', options?.startsWith ? anchoredPattern(query, options.startsWith) : grnSearchPattern(query))
      // Like the default list: only GRNs that still have stock to dispatch.
      .eq('out_of_stock', false)
      .order('gr_no', { ascending: false })
      .limit(50);

    // Only this customer's GRNs
    if (customerId) {
      queryBuilder = queryBuilder.eq('customer_id', customerId);
    }

    const { data, error } = await queryBuilder;

    if (error) {
      console.error('[GRNDetailService] Error searching GRN numbers:', error);
      throw new Error(serverText(error.message, t('dispatch.service.grnSearchFailed')));
    }

    const results: GRNAutocompleteItem[] = (data || []).map((item: any) => ({
      id: item.id,
      gr_no: item.gr_no,
      date: item.date,
      customer_name: item.customer_name,
    }));

    console.log('[GRNDetailService] Found', results.length, 'GRN numbers');
    return results;
  } catch (error) {
    console.error('[GRNDetailService] Exception searching GRN numbers:', error);
    throw error;
  }
};

/** At most this many GRNs of other customers are offered, the newest numbers first (WH-537). */
const OTHER_CUSTOMERS_LIMIT = 20;

/**
 * Other customers' GRNs with stock whose number matches the typed text (WH-537): the same pattern as the customer's own
 * search, never `customerId`'s and never a deleted GRN. A customer account gets none (row level security). Throws when
 * the read fails.
 */
export const searchOtherCustomersGRNs = async (
  query: string,
  customerId: string,
  options?: { startsWith?: string }
): Promise<GRNDetailHeader[]> => {
  const authenticatedClient = await getAuthenticatedClient();
  const { data, error } = await authenticatedClient
    .from('goodsreceived')
    .select('id, gr_no, date, customer_id, customer_name')
    .ilike('gr_no', options?.startsWith ? anchoredPattern(query, options.startsWith) : grnSearchPattern(query))
    .eq('out_of_stock', false)
    .is('deleted_at', null)
    .neq('customer_id', customerId)
    .order('gr_no', { ascending: false })
    .limit(OTHER_CUSTOMERS_LIMIT);

  if (error) {
    log.warn("Search of other customers' GRNs failed", { code: error.code });
    throw new Error(serverText(error.message, t('dispatch.service.grnSearchFailed')));
  }

  const rows = (data ?? []) as GRNDetailHeader[];
  return rows.map((row) => ({
    id: row.id,
    gr_no: row.gr_no,
    date: row.date,
    customer_id: row.customer_id,
    customer_name: row.customer_name,
  }));
};

// ============================================================================
// GET GRN PREFIXES WITH STOCK
// ============================================================================

/**
 * GRN Prefix with stock count
 */
export interface GRNPrefixWithStock {
  prefix: string;
  grnCount: number;
  /** Sum of the stock of the customer's lots in this series; 0 when an older server does not send it. */
  stockQuantity: number;
}

/** The stock sum of a prefix row: 0 when the server sends none (an older server) or not a number. */
const stockQuantityOf = (row: unknown): number => {
  if (typeof row !== 'object' || row === null) return 0;
  const n = Number((row as { stock_quantity?: unknown }).stock_quantity);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Get distinct GRN prefixes that have items with stock > 0
 * Used for dynamic quick-search buttons in GRNAutocompleteBottomSheet
 */
export const getGRNPrefixesWithStock = async (
  customerId?: string | null
): Promise<GRNPrefixWithStock[]> => {
  try {
    console.log('[GRNDetailService] Fetching GRN prefixes with stock, customerId:', customerId);

    const authenticatedClient = await getAuthenticatedClient();

    const { data, error } = await authenticatedClient.rpc('get_grn_prefixes_with_stock', {
      p_customer_id: customerId || null,
    });

    if (error) {
      console.error('[GRNDetailService] Error fetching GRN prefixes:', error);
      throw new Error(serverText(error.message, t('dispatch.service.grnPrefixesFailed')));
    }

    // A denial comes back as the answer ({success:false, message}); it is not "no GRNs".
    const refusal = Array.isArray(data) ? undefined : rpcRefusal(data);
    if (refusal) {
      throw new Error(serverText(refusal.text, t('dispatch.service.grnPrefixesFailed')));
    }

    // Handle nested data structure: { data: [...], success: true }
    const itemsArray = Array.isArray(data) ? data : (data?.data || []);

    const results: GRNPrefixWithStock[] = itemsArray.map((item: any) => ({
      prefix: item.prefix,
      grnCount: item.grn_count,
      stockQuantity: stockQuantityOf(item),
    }));

    console.log('[GRNDetailService] Found prefixes:', results.map(p => p.prefix).join(', '));
    return results;
  } catch (error) {
    console.error('[GRNDetailService] Exception fetching GRN prefixes:', error);
    throw error;
  }
};

// ============================================================================
// GET CUSTOMER GRNs WITH STOCK (Sorted by Dispatch Date)
// ============================================================================

/**
 * GRN with stock for customer (used as default list)
 */
export interface CustomerGRNWithStock {
  grnId: string;
  grNo: string;
  grnDate: string;
  customerName: string;
  totalStock: number;
  itemCount: number;
  lastDispatchDate: string | null;
}

/**
 * Get GRNs with non-zero stock for a customer, sorted by most recent dispatch date
 * Used as default list when GRN search bottom sheet loads
 */
export const getCustomerGRNsWithStock = async (
  customerId: string,
  limit: number = 20,
  offset: number = 0
): Promise<CustomerGRNWithStock[]> => {
  try {
    console.log('[GRNDetailService] Fetching customer GRNs with stock, customerId:', customerId);

    if (!customerId) {
      console.log('[GRNDetailService] No customer ID provided, returning empty list');
      return [];
    }

    const authenticatedClient = await getAuthenticatedClient();

    const { data, error } = await authenticatedClient.rpc('get_customer_grns_with_stock_dispatch_sorted', {
      p_customer_id: customerId,
      p_limit: limit,
      p_offset: offset,
    });

    if (error) {
      console.error('[GRNDetailService] Error fetching customer GRNs:', error);
      throw new Error(serverText(error.message, t('dispatch.service.customerGrnsFailed')));
    }

    // A denial comes back as the answer ({success:false, message}); it is not "no GRNs".
    const refusal = Array.isArray(data) ? undefined : rpcRefusal(data);
    if (refusal) {
      throw new Error(serverText(refusal.text, t('dispatch.service.customerGrnsFailed')));
    }

    // Handle nested data structure: { data: [...], success: true }
    const itemsArray = Array.isArray(data) ? data : (data?.data || []);

    const results: CustomerGRNWithStock[] = itemsArray.map((item: any) => ({
      grnId: item.grn_id,
      grNo: item.gr_no,
      grnDate: item.grn_date,
      customerName: item.customer_name,
      totalStock: item.total_stock,
      itemCount: item.item_count,
      lastDispatchDate: item.last_dispatch_date,
    }));

    console.log('[GRNDetailService] Found', results.length, 'GRNs with stock for customer');
    return results;
  } catch (error) {
    console.error('[GRNDetailService] Exception fetching customer GRNs:', error);
    throw error;
  }
};

// ============================================================================
// GET GRN DETAIL BY GR NUMBER
// ============================================================================

/**
 * Fetch complete GRN detail by GR number
 * Returns header and items with stock information
 * Used in Step 2 after user selects a GRN
 * Uses get_grn_details() RPC function
 * @param grNo - GRN number to fetch
 * @param includeZeroStock - If true, include items with stock=0 (useful for edit mode)
 */
export const getGRNDetailByNumber = async (
  grNo: string,
  includeZeroStock: boolean = false
): Promise<GRNDetailResponse> => {
  try {
    console.log('[GRNDetailService] Fetching GRN detail for:', grNo);

    const authenticatedClient = await getAuthenticatedClient();

    // First, get the GRN ID from GR number using direct query (lightweight)
    const { data: grnLookup, error: grnError } = await authenticatedClient
      .from('goodsreceived')
      .select('id, gr_no, date, customer_name, customer_id')
      .eq('gr_no', grNo)
      .single();

    if (grnError || !grnLookup) {
      console.error('[GRNDetailService] Error fetching GRN:', grnError);
      throw new Error(serverText(grnError?.message, t('dispatch.service.grnNotFound')));
    }

    // Use RPC function to get full details with items
    const { data: rpcData, error: rpcError } = await authenticatedClient.rpc('get_grn_details', {
      p_grn_id: grnLookup.id,
    });

    if (rpcError) {
      console.error('[GRNDetailService] Error calling get_grn_details RPC:', rpcError);
      throw new Error(serverText(rpcError.message, t('dispatch.service.grnDetailsFailed')));
    }

    console.log('[GRNDetailService] RPC Response received, success:', rpcData?.success);

    if (!rpcData) {
      throw new Error(t('dispatch.service.grnNoData'));
    }

    // RPC response structure: { success, message, data: { grn: {...} } }
    if (!rpcData.success || !rpcData.data || !rpcData.data.grn) {
      throw new Error(serverText(rpcData.message, t('dispatch.service.grnDetailsFailed')));
    }

    const grnData = rpcData.data.grn;

    console.log('[GRNDetailService] GRN data structure:', {
      hasGrNo: !!grnData.grNo,
      hasGr_no: !!grnData.gr_no,
      hasCustomerDetails: !!grnData.customerDetails,
      hasCustomer_details: !!grnData.customer_details,
      hasCustomerName: !!grnData.customer_name,
      keys: Object.keys(grnData).slice(0, 10),
    });

    // Extract header information - handle both camelCase and snake_case
    const customerDetails = grnData.customerDetails || grnData.customer_details || {};
    const header: GRNDetailHeader = {
      id: grnData.id,
      gr_no: grnData.grNo || grnData.gr_no,
      date: grnData.date,
      customer_name: customerDetails.name || grnData.customer_name || '',
      customer_id: customerDetails.id || grnData.customer_id || '',
    };

    // Items are nested inside grn.items, not at the top level
    // Transform items - filter based on includeZeroStock parameter
    // Handle both camelCase and snake_case field names
    const items: GRNDetailItem[] = (grnData.items || [])
      .filter((item: any) => includeZeroStock || item.stock > 0)
      .map((item: any) => ({
        id: item.id, // This is gr_trl_id - the lot ID
        item_id: item.itemDetails?.id || item.item_details?.id || item.item_id || '', // Item master ID
        item_name: item.itemName || item.item_name || '',
        quantity: item.qty || item.quantity || 0,
        stock: item.stock || 0,
        package_mark: item.packageMark || item.package_mark || '',
        packaging: item.packaging || item.itemDetails?.packaging || item.item_details?.packaging || '',
        rack: item.rack || '',
        weight: item.weight || 0,
        ...trackWeightField('track_weight', item, 'track_weight'),
        ...trackWeightField('track_weight', item, 'itemDetails', 'track_weight'),
        ...trackWeightField('track_weight', item, 'item_details', 'track_weight'),
      }));

    console.log('[GRNDetailService] Loaded GRN detail:', {
      gr_no: header.gr_no,
      itemCount: items.length,
      itemsWithStock: items.filter((item) => item.stock > 0).length,
    });

    return {
      success: true,
      data: {
        grn: header,
        items,
      },
    };
  } catch (error: any) {
    console.error('[GRNDetailService] Exception fetching GRN detail:', error);
    return {
      success: false,
      error: serverText(error.message, t('dispatch.service.grnDetailFailed')),
    };
  }
};

// ============================================================================
// GET GRN DETAIL BY ID
// ============================================================================

/**
 * Fetch complete GRN detail by GRN ID
 * Used by "Choose goods" and the edit of a dispatch line: two GRNs can hold the same number (imported history, WH-537)
 * Uses get_grn_details() RPC function
 * @param includeZeroStock - If true, include items with stock=0 (useful for edit mode)
 */
export const getGRNDetailById = async (grnId: string, includeZeroStock = false): Promise<GRNDetailResponse> => {
  try {
    console.log('[GRNDetailService] Fetching GRN detail for ID:', grnId);

    const authenticatedClient = await getAuthenticatedClient();

    // Use RPC function to get full details with items
    const { data: rpcData, error: rpcError } = await authenticatedClient.rpc('get_grn_details', {
      p_grn_id: grnId,
    });

    if (rpcError) {
      console.error('[GRNDetailService] Error calling get_grn_details RPC:', rpcError);
      throw new Error(serverText(rpcError.message, t('dispatch.service.grnDetailsFailed')));
    }

    if (!rpcData) {
      throw new Error(t('dispatch.service.grnNoData'));
    }

    // RPC response structure: { success, message, data: { grn: {...} } }
    if (!rpcData.success || !rpcData.data || !rpcData.data.grn) {
      throw new Error(serverText(rpcData.message, t('dispatch.service.grnDetailsFailed')));
    }

    const grnData = rpcData.data.grn;

    // Extract header information - handle both camelCase and snake_case
    const customerDetails = grnData.customerDetails || grnData.customer_details || {};
    const header: GRNDetailHeader = {
      id: grnData.id,
      gr_no: grnData.grNo || grnData.gr_no,
      date: grnData.date,
      customer_name: customerDetails.name || grnData.customer_name || '',
      customer_id: customerDetails.id || grnData.customer_id || '',
    };

    // Items are nested inside grn.items
    // Transform items - filter based on includeZeroStock parameter
    // Handle both camelCase and snake_case field names
    const items: GRNDetailItem[] = (grnData.items || [])
      .filter((item: any) => includeZeroStock || item.stock > 0)
      .map((item: any) => ({
        id: item.id, // This is gr_trl_id - the lot ID
        item_id: item.itemDetails?.id || item.item_details?.id || item.item_id || '', // Item master ID
        item_name: item.itemName || item.item_name || '',
        quantity: item.qty || item.quantity || 0,
        stock: item.stock || 0,
        package_mark: item.packageMark || item.package_mark || '',
        packaging: item.packaging || item.itemDetails?.packaging || item.item_details?.packaging || '',
        rack: item.rack || '',
        weight: item.weight || 0,
        ...trackWeightField('track_weight', item, 'track_weight'),
        ...trackWeightField('track_weight', item, 'itemDetails', 'track_weight'),
        ...trackWeightField('track_weight', item, 'item_details', 'track_weight'),
      }));

    console.log('[GRNDetailService] Loaded GRN detail by ID:', {
      gr_no: header.gr_no,
      itemCount: items.length,
    });

    return {
      success: true,
      data: {
        grn: header,
        items,
      },
    };
  } catch (error: any) {
    console.error('[GRNDetailService] Exception fetching GRN detail:', error);
    return {
      success: false,
      error: serverText(error.message, t('dispatch.service.grnDetailFailed')),
    };
  }
};

// ============================================================================
// GET ITEMS BY GRN (Grouped by Item)
// ============================================================================

/**
 * Get GRN items grouped by item_id
 * Useful for showing unique items and their lots
 * Uses get_grn_details() RPC function
 */
export const getGRNItemsGroupedByItem = async (
  grnId: string
): Promise<{
  success: boolean;
  data?: Array<{
    itemId: string;
    itemName: string;
    lots: GRNDetailItem[];
  }>;
  error?: string;
}> => {
  try {
    console.log('[GRNDetailService] Fetching GRN items grouped by item for GRN ID:', grnId);

    const authenticatedClient = await getAuthenticatedClient();

    // Use RPC function to get full details with items
    const { data: rpcData, error: rpcError } = await authenticatedClient.rpc('get_grn_details', {
      p_grn_id: grnId,
    });

    if (rpcError) {
      console.error('[GRNDetailService] Error calling get_grn_details RPC:', rpcError);
      throw new Error(serverText(rpcError.message, t('dispatch.service.grnDetailsFailed')));
    }

    if (!rpcData) {
      throw new Error(t('dispatch.service.grnNoData'));
    }

    // RPC response structure: { success, message, data: { grn: {...} } }
    if (!rpcData.success || !rpcData.data || !rpcData.data.grn) {
      throw new Error(serverText(rpcData.message, t('dispatch.service.grnDetailsFailed')));
    }

    const grnData = rpcData.data.grn;

    // Filter items with stock > 0
    const itemsWithStock = (grnData.items || []).filter((item: any) => item.stock > 0);

    // Group by item_id
    const groupedMap = new Map<
      string,
      {
        itemId: string;
        itemName: string;
        lots: GRNDetailItem[];
      }
    >();

    itemsWithStock.forEach((item: any) => {
      const itemId = item.itemDetails?.id || item.id; // Item master ID
      const lot: GRNDetailItem = {
        id: item.id,
        item_id: itemId,
        item_name: item.itemName,
        quantity: item.qty,
        stock: item.stock,
        package_mark: item.packageMark || '',
        packaging: item.packaging || item.itemDetails?.packaging || '',
        rack: item.rack || '',
        weight: item.weight || 0,
        ...trackWeightField('track_weight', item, 'track_weight'),
        ...trackWeightField('track_weight', item, 'itemDetails', 'track_weight'),
        ...trackWeightField('track_weight', item, 'item_details', 'track_weight'),
      };

      const existing = groupedMap.get(itemId);
      if (existing) {
        existing.lots.push(lot);
      } else {
        groupedMap.set(itemId, {
          itemId,
          itemName: item.itemName,
          lots: [lot],
        });
      }
    });

    const grouped = Array.from(groupedMap.values());

    console.log('[GRNDetailService] ✅ Grouped items:', {
      uniqueItems: grouped.length,
      totalLots: itemsWithStock.length,
    });

    return {
      success: true,
      data: grouped,
    };
  } catch (error: any) {
    console.error('[GRNDetailService] Exception grouping GRN items:', error);
    return {
      success: false,
      error: serverText(error.message, t('dispatch.service.grnGroupFailed')),
    };
  }
};
