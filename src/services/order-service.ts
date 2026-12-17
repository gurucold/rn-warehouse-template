import {
  getStoredToken,
  getAuthenticatedClient,
} from '@/config/supabaseConfig';
import { getAuthToken, getRefreshToken } from '@/utils/authTokenUtils';
import {
  createErrorResponse,
  executeRPC,
  handleGlobalAuthError,
  type RPCResult,
} from '@/utils/serviceErrorHandler';
import { PAGINATION } from '@/config/cacheConfig';
import { createLogger, loggableError } from '@/utils/logger';
import { invalidateReportQueries } from '@/lib/queryClient';
import {
  Order,
  OrderItem,
  OrderServiceResponse,
  GetOrCreateOrderResponse,
  AddToOrderResponse,
  OrderFilters,
  ItemFilters,
  GRNItem,
  EnhancedSearchFilters,
  EnhancedGRNItem,
  SearchMetadata,
  CustomerDispatchResponse,
} from '@/types/order.types';
// Import canonical types (snake_case) - fully migrated
import type {
  RpcOrderListItem,
  RpcOrderItemDetail,
  RpcEnhancedGrnItem,
  RpcSearchMetadata,
} from '@/types/rpc-canonical.types';
import { t } from '@/i18n';
import { closeDateRange } from '@/utils/formatters';
import { serverText } from '@/utils/serverText';
import { rpcRefusal } from '@/utils/rpcRefusal';
import { refusalOf } from '@/utils/serverRefusal';
import { backendHasFeature } from '@/config/backendFeatures';

const orderLog = createLogger('[OrderService]');

/**
 * The new version of the order line in a server answer (`data.updated_at`, owner decision D1; the answer is the body,
 * since these calls are not unwrapped). Undefined from an old server.
 */
function lineVersionOf(body: unknown): string | undefined {
  const data = (body as { data?: { updated_at?: unknown } } | null | undefined)?.data;
  const version = data?.updated_at;
  return typeof version === 'string' && version.trim() !== '' ? version : undefined;
}

/**
 * Sends a write of an order line with the line's version (`p_expected_updated_at`, owner decision D1). Whether the
 * facility's backend knows that parameter is read from its release (`schemaHead`, src/config/backendFeatures.ts),
 * never learned from a failed call: a backend older than migration 121 is sent the call without it, deliberately and
 * silently; a current one is sent it with, and a PGRST202 from it is a real error that goes to the caller, with
 * nothing remembered. Without a version the call goes out as it always did.
 */
async function withLineVersion<T>(
  expectedUpdatedAt: string | undefined,
  send: (withVersion: boolean) => Promise<RPCResult<T>>
): Promise<RPCResult<T>> {
  return send(Boolean(expectedUpdatedAt) && backendHasFeature('orderLineVersion'));
}

// Order Service - Frontend uses "Order" terminology, backend uses "Cart"
export class OrderService {
  // Test connection to Supabase
  static async testConnection(): Promise<{
    success: boolean;
    error?: string;
    details?: Record<string, unknown>;
  }> {
    try {
      // Test 1: Basic connectivity
      const startTime = Date.now();
      const { data, error } = await (await getAuthenticatedClient())
        .from('goodsreceived')
        .select('count')
        .limit(1);
      const endTime = Date.now();

      if (error) {
        return {
          success: false,
          error: error.message,
          details: {
            code: error.code,
            details: error.details,
            hint: error.hint,
          },
        };
      }

      // Custom OTP sessions are stored outside the GoTrue client.
      const tokenData = await getStoredToken();

      return {
        success: true,
        details: {
          responseTime: endTime - startTime,
          hasSession: tokenData.isValid,
        },
      };
    } catch (error) {
      console.error('[OrderService] Connection test failed:', error);
      return {
        success: false,
        error:
          error instanceof Error ? error.message : t('errors.general.connectionTestFailed'),
        details: { originalError: error },
      };
    }
  }

  // Get or create order for a customer (perpetual cart model)
  static async getOrCreateOrder(
    customerId: string
  ): Promise<OrderServiceResponse<GetOrCreateOrderResponse>> {
    try {
      if (!customerId) {
        console.error('[OrderService] ERROR: Missing customer ID');
        return {
          success: false,
          message: t('errors.customer.idRequired'),
          error: t('errors.general.missingParameter'),
        };
      }

      // The sign-in is checked by the client itself (executeRPC): no session is a failure before the request leaves.
      const result = await executeRPC<string>(
        getAuthenticatedClient,
        'get_or_create_cart',
        { p_customer_id: customerId },
        {
          context: 'OrderService.getOrCreateOrder',
          // Not a write for the wording: it answers just the id of the cart, and an empty answer is "no data".
          errorMessage: t('errors.order.getOrCreateFailed'),
          // The RPC answers just the cart id.
          unwrapNested: false,
        }
      );

      if (!result.success) {
        return {
          success: false,
          message: result.message,
          error: result.error,
          serverMessage: result.serverMessage,
          ...(result.lostAnswer ? { lostAnswer: true } : {}),
        };
      }

      // It makes an open order when the customer has none: Operations counts them (Pending orders).
      void invalidateReportQueries();

      return {
        success: true,
        message: t('errors.order.retrieved'),
        data: {
          cart_id: result.data as unknown as string,
          is_new: false, // We can't determine this from the current response
        },
      };
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error('[OrderService] ❌ EXCEPTION CAUGHT');
      console.error('[OrderService] Exception Type:', err.constructor.name);
      console.error('[OrderService] Exception Message:', err.message);
      console.error('[OrderService] Exception Stack:', err.stack);
      console.error('[OrderService] Full Exception:', JSON.stringify(error));
      console.error('[OrderService] ========================================');
      return createErrorResponse(
        error,
        t('errors.general.unexpected'),
        'OrderService.getOrCreateOrder'
      );
    }
  }

  // The order a customer has right now, if any. Never creates one: an order exists from its first line (migration 128).
  // `order_id` is null when there is none. `notAvailable` is true when this server has no such function (an older
  // release): the caller then opens the order the way that release does (getOrCreateOrder).
  static async getCustomerOrder(
    customerId: string
  ): Promise<OrderServiceResponse<{ order_id: string | null; order_no: string | null; item_count: number }> & { notAvailable?: boolean }> {
    if (!customerId) {
      return { success: false, message: t('errors.customer.idRequired'), error: t('errors.general.missingParameter') };
    }
    const result = await executeRPC<{ exists?: boolean; order_id?: string | null; order_no?: string | null; item_count?: number }>(
      getAuthenticatedClient,
      'get_customer_order',
      { p_customer_id: customerId },
      { context: 'OrderService.getCustomerOrder', errorMessage: t('orders.manage.couldNotOpenMessage') }
    );
    if (!result.success) {
      const missing = result.errorCode === 'PGRST202' || /could not find the function/i.test(result.error ?? '');
      return {
        success: false,
        message: result.message,
        error: result.error,
        serverMessage: result.serverMessage,
        ...(result.lostAnswer ? { lostAnswer: true } : {}),
        ...(missing ? { notAvailable: true } : {}),
      };
    }
    const data = result.data;
    const orderId = data?.exists === true && typeof data.order_id === 'string' ? data.order_id : null;
    return {
      success: true,
      message: result.message,
      data: { order_id: orderId, order_no: orderId ? data?.order_no ?? null : null, item_count: orderId ? Number(data?.item_count) || 0 : 0 },
    };
  }

  // Add item to order
  // M3 Fix: Using executeRPC wrapper
  //
  // With no order yet (`orderId` null) the customer's id makes the order with this first line (migration 128); the
  // answer's `data.order_id` is the order, `data.order_created` says whether this line made it.
  static async addItemToOrder(
    orderId: string | null,
    grnItemId: string,
    quantity: number,
    customerId?: string
  ): Promise<OrderServiceResponse<AddToOrderResponse>> {
    if ((!orderId && !customerId) || !grnItemId || quantity <= 0) {
      return {
        success: false,
        message: t('errors.general.invalidParameters'),
        error: t('errors.order.addItemParamsRequired'),
      };
    }

    const result = await executeRPC<AddToOrderResponse>(
      getAuthenticatedClient,
      'add_item_to_order',
      orderId
        ? { p_grn_item_id: grnItemId, p_order_id: orderId, p_quantity: quantity }
        : { p_grn_item_id: grnItemId, p_customer_id: customerId, p_quantity: quantity },
      {
        context: 'OrderService.addItemToOrder',
        write: true,
        errorMessage: t('errors.order.addItemFailed'),
        unwrapNested: false, // Response is direct data
      }
    );
    // A changed order changes the reports (Operations: Pending orders); after a success only.
    if (result.success) void invalidateReportQueries();

    const refusal = refusalOf(result);
    return {
      success: result.success,
      message: result.success ? t('errors.order.itemAdded') : result.message,
      data: result.data,
      error: result.error,
      serverMessage: result.serverMessage,
      ...(result.lostAnswer ? { lostAnswer: true } : {}),
      ...(refusal ? { refusal } : {}),
    };
  }

  // Update order item quantity using correct RPC
  // M3 Fix: Using executeRPC wrapper
  //
  // `expectedUpdatedAt` is the version of the line the change is based on (`updated_at` of the line as the screen read
  // it, owner decision D1). The server refuses the change with the reason STALE_RECORD (`refusal.reason`) when the line
  // was changed by someone else since, and writes nothing. It is sent only when the caller holds one. A server without
  // migration 121 knows no such parameter and answers PGRST202: the call is then sent again without it (no check), see withLineVersion.
  static async updateOrderItemQuantity(
    itemId: string,
    orderId: string,
    newQuantity: number,
    expectedUpdatedAt?: string
  ): Promise<OrderServiceResponse<OrderItem>> {
    if (newQuantity === 0) {
      // If quantity is 0, remove the item
      const removeResult = await this.removeItemFromOrder(itemId, orderId, expectedUpdatedAt);
      if (!removeResult.success) {
        return removeResult as OrderServiceResponse<OrderItem>;
      }
      // Return a success response with placeholder OrderItem data
      return {
        success: true,
        message: t('errors.order.itemRemovedSuccessfully'),
        data: {
          id: itemId,
          order_id: orderId,
          grn_item_id: '',
          requested_quantity: 0,
          created_at: '',
        },
      };
    }

    const result = await withLineVersion(expectedUpdatedAt, withVersion =>
      executeRPC<OrderItem>(
        getAuthenticatedClient,
        'update_order_item_quantity',
        {
          p_new_quantity: newQuantity,
          p_order_item_id: itemId,
          ...(withVersion ? { p_expected_updated_at: expectedUpdatedAt } : {}),
        },
        {
          context: 'OrderService.updateOrderItemQuantity',
          write: true,
          errorMessage: t('errors.order.updateQuantityFailed'),
          unwrapNested: false,
        }
      )
    );
    if (result.success) void invalidateReportQueries();

    const refusal = refusalOf(result);
    const updatedAt = result.success ? lineVersionOf(result.data) : undefined;
    return {
      success: result.success,
      message: result.success ? t('errors.order.quantityUpdated') : result.message,
      data: result.data,
      error: result.error,
      serverMessage: result.serverMessage,
      ...(result.lostAnswer ? { lostAnswer: true } : {}),
      ...(refusal ? { refusal } : {}),
      ...(updatedAt ? { updatedAt } : {}),
    };
  }

  // Remove item from order. The RPC records the removal in the order history.
  // `expectedUpdatedAt`: as for updateOrderItemQuantity (STALE_RECORD, nothing removed; see withLineVersion for an old server).
  static async removeItemFromOrder(
    itemId: string,
    _orderId: string,
    expectedUpdatedAt?: string
  ): Promise<OrderServiceResponse<void>> {
    if (!itemId) {
      return {
        success: false,
        message: t('errors.general.invalidParameters'),
        error: t('errors.order.itemIdRequired'),
      };
    }

    const result = await withLineVersion(expectedUpdatedAt, withVersion =>
      executeRPC<void>(
        getAuthenticatedClient,
        'remove_item_from_order',
        { p_order_item_id: itemId, ...(withVersion ? { p_expected_updated_at: expectedUpdatedAt } : {}) },
        {
          context: 'OrderService.removeItemFromOrder',
          write: true,
          errorMessage: t('errors.order.removeItemFailed'),
          unwrapNested: false,
        }
      )
    );
    if (result.success) void invalidateReportQueries();

    const refusal = refusalOf(result);
    return {
      success: result.success,
      message: result.success ? t('errors.order.itemRemoved') : result.message,
      error: result.error,
      serverMessage: result.serverMessage,
      ...(result.lostAnswer ? { lostAnswer: true } : {}),
      ...(refusal ? { refusal } : {}),
    };
  }

  // Get order with items using RPC
  static async getOrderWithItems(
    orderId: string
  ): Promise<OrderServiceResponse<Order>> {
    try {
      const authenticatedClient = await getAuthenticatedClient();
      const { data, error } = await authenticatedClient.rpc('get_order_with_items', { p_order_id: orderId });

      if (error) {
        orderLog.debug('The order details were refused or failed', loggableError(error));
        return {
          success: false,
          message: t('errors.order.fetchDetailsFailed'),
          error: error.message,
        };
      }

      if (!data) {
        return {
          success: false,
          message: t('errors.order.notFound'),
          error: t('errors.general.noDataReturned'),
        };
      }

      // Parse the JSON string if needed
      let parsedData;
      try {
        parsedData = typeof data === 'string' ? JSON.parse(data) : data;
      } catch (parseError) {
        console.error(
          '[OrderService] Failed to parse JSON response:',
          parseError
        );
        return {
          success: false,
          message: t('errors.general.invalidResponseFormat'),
          error: t('errors.general.parseFailed'),
        };
      }

      // Handle nested data structure: { data: {...}, success: true, message: null }
      let orderRecord;
      if (
        parsedData?.data &&
        typeof parsedData.data === 'object' &&
        !Array.isArray(parsedData.data)
      ) {
        // New format: { data: { order_data: {...}, items: [...] }, success: true }

        orderRecord = parsedData.data;
      } else if (Array.isArray(parsedData) && parsedData.length > 0) {
        // Legacy format: [{ order_data: {...}, items: [...] }]

        orderRecord = parsedData[0];
      } else {
        return {
          success: false,
          message: t('errors.general.invalidResponseStructure'),
          error: t('errors.order.expectedData'),
        };
      }

      if (!orderRecord.order_data || !orderRecord.items) {
        return {
          success: false,
          message: t('errors.order.incompleteData'),
          error: t('errors.order.missingDataOrItems'),
        };
      }

      // Map the RPC response to our expected format
      const orderData = orderRecord.order_data;
      const items = orderRecord.items;

      // Create customer object from order_data
      const customer = {
        id: orderData.customer_id,
        name: orderData.customer_name,
        mobile: orderData.customer_phone,
        email: orderData.customer_email,
        city: '', // Not provided in this response
        active: true, // Default to active
      };

      // Map items to expected format
      // D1 Fix: Add optional chaining and fallbacks to prevent crashes from null/undefined backend values
      const mappedItems = items.map((item: RpcOrderItemDetail) => ({
        id: item?.id ?? '',
        order_id: item?.order_id ?? '',
        grn_item_id: item?.grn_items_id ?? '',
        requested_quantity: item?.requested_quantity ?? 0,
        fulfilled_quantity: item?.fulfilled_quantity ?? 0,
        item_status: item?.item_status ?? '',
        created_at: item?.created_at ?? '',
        updated_at: item?.updated_at ?? '',
        grn_item: {
          id: item?.grn_items_id ?? '',
          name: item?.grn_items_item_name ?? '',
          packaging: item?.grn_items_packaging ?? '',
          package_mark: item?.grn_items_package_mark ?? '',
          current_stock: item?.current_stock ?? 0,
          original_quantity: item?.grn_items_qty ?? 0,
          rack: item?.grn_items_rack ?? '',
          weight: item?.grn_items_weight ?? 0,
          ...(typeof item?.track_weight === 'boolean' ? { track_weight: item.track_weight } : {}),
          image_url: item?.grn_items_image_url ?? '',
          gr_id: item?.grns_id ?? '',
          grn_number: item?.grns_gr_no ?? '',
          grn_date: item?.grns_date ?? '',
        },
      }));

      // Calculate totals
      const total_items = mappedItems.length;
      const total_quantity = mappedItems.reduce(
        (sum: number, item: (typeof mappedItems)[number]) =>
          sum + (item.requested_quantity || 0),
        0
      );

      const finalOrderData = {
        id: orderData.id,
        order_no: orderData.order_no ?? undefined,
        customer_id: orderData.customer_id,
        customer: customer,
        items: mappedItems,
        total_items: total_items,
        total_quantity: total_quantity,
        status: orderData.status,
        created_at: orderData.created_at,
        updated_at: orderData.updated_at,
        updated_by: orderData.updated_by,
        updated_by_name: orderData.updated_by_name,
        updated_by_display_name: orderData.updated_by_display_name,
        order_date: orderData.order_date,
        dispatch_id: orderData.dispatch_id,
        dispatch_no: orderData.dispatch_no,
        note: orderData.note,
        priority: orderData.priority,
      };

      return {
        success: true,
        message: t('errors.order.retrieved'),
        data: finalOrderData,
      };
    } catch (error) {
      console.error('[OrderService] Exception:', error);
      return createErrorResponse(
        error,
        t('errors.general.unexpected'),
        'OrderService.getOrderWithItems'
      );
    }
  }

  // Get orders list with filters using RPC
  static async getOrdersList(
    filters?: OrderFilters
  ): Promise<OrderServiceResponse<Order[]>> {
    const totalStartTime = Date.now();
    try {
      // Get authenticated client with JWT tokens
      const authClientStart = Date.now();
      const authenticatedClient = await getAuthenticatedClient();

      // Skip session check - it's slow and not needed since we're using JWT auth
      // The authenticated client already has the JWT token

      // Make the RPC call with enhanced error handling using authenticated client
      const rpcStartTime = Date.now();

      const limit = Math.min(
        filters?.limit ?? PAGINATION.DEFAULT_LIMIT,
        PAGINATION.MAX_LIMIT
      );
      const offset = Math.max(filters?.offset ?? 0, 0);

      const rpcCall = authenticatedClient.rpc('get_orders_list', {
        p_customer_id: filters?.customer_id || null,
        p_customer_name: filters?.customer_name || null,
        p_has_items: filters?.has_items || null,
        p_user_id: null, // Use current session user
        p_limit: limit,
        p_offset: offset,
        p_search: filters?.search?.trim() || null,
      });

      const { data, error } = await rpcCall;
      const rpcDuration = Date.now() - rpcStartTime;

      if (error) {
        // The code only, and below the level that raises a red box on a phone: the screen shows the translated message.
        orderLog.debug('The orders list was refused or failed', loggableError(error));

        // Definitive token/session failures clear local auth immediately.
        handleGlobalAuthError(error);

        // Check if it's a network error
        if (
          error.message?.includes('Network request failed') ||
          error.message?.includes('fetch')
        ) {
          return {
            success: false,
            message:
              t('errors.network.connectionError'),
            error: 'Network request failed - ' + error.message,
          };
        }

        return {
          success: false,
          message: t('errors.order.fetchListFailed'),
          error: error.message,
        };
      }

      if (data && typeof data === 'object' && data.success === false) {
        return {
          success: false,
          message: serverText(data.message, t('errors.order.fetchListFailed')),
          error: serverText(data.error, t('errors.general.rpcReturnedError')),
        };
      }

      // Handle multiple response formats:
      // 1. { data: { orders: [...], pagination } } - nested format from RPC
      // 2. { orders: [...] } - direct object format
      // 3. [...] - direct array format
      let ordersArray: RpcOrderListItem[] = [];

      if (Array.isArray(data)) {
        ordersArray = data;
      } else if (data?.data?.orders) {
        ordersArray = data.data.orders;
      } else if (data?.orders) {
        ordersArray = data.orders;
      }

      const pagination = data?.data?.pagination ?? data?.pagination;
      const totalCount: number = pagination?.total_count ?? offset + ordersArray.length;

      return {
        success: true,
        message: t('errors.order.listRetrieved'),
        data: ordersArray,
        metadata: {
          total_count: totalCount,
          current_count: ordersArray.length,
          has_more: pagination?.has_more ?? offset + ordersArray.length < totalCount,
        },
      };
    } catch (error) {
      const totalDuration = Date.now() - totalStartTime;
      console.error(
        `[OrderService] Exception after ${totalDuration}ms:`,
        error
      );
      return createErrorResponse(
        error,
        t('errors.general.unexpected'),
        'OrderService.getOrdersList'
      );
    }
  }

  // Get customer dispatches using the new RPC
  static async getCustomerDispatches(
    customerId: string,
    options?: {
      dateFrom?: string;
      dateTo?: string;
      filters?: {
        itemName?: string;
        grNo?: string;
        dispNo?: string;
        packageMark?: string;
        dispQtyMin?: number;
        dispQtyMax?: number;
      };
      sortBy?: string;
      sortOrder?: 'asc' | 'desc';
      limit?: number;
      offset?: number;
    }
  ): Promise<OrderServiceResponse<CustomerDispatchResponse>> {
    try {
      if (!customerId) {
        return {
          success: false,
          message: t('errors.customer.idRequired'),
          error: t('errors.customer.missingIdParameter'),
        };
      }

      // Transform filter keys from camelCase (frontend) to snake_case (backend)
      const transformedFilters: Record<string, unknown> = {};
      if (options?.filters) {
        const keyMap: Record<string, string> = {
          itemName: 'item_name',
          grNo: 'gr_no',
          dispNo: 'disp_no',
          packageMark: 'package_mark',
          dispQtyMin: 'disp_qty_min',
          dispQtyMax: 'disp_qty_max',
        };
        for (const [key, value] of Object.entries(options.filters)) {
          if (value !== undefined && value !== null && value !== '') {
            transformedFilters[keyMap[key] || key] = value;
          }
        }
      }

      // The RPC sorts only on these snake_case keys and silently ignores others.
      const sortKeyMap: Record<string, string> = {
        dispDate: 'disp_date',
        dispNo: 'disp_no',
        dispQty: 'disp_qty',
        grnGrNo: 'grn_gr_no',
        grnDate: 'grn_date',
        itemName: 'item_name',
      };
      const sortBy = options?.sortBy
        ? sortKeyMap[options.sortBy] || options.sortBy
        : 'grn_gr_no';

      // The RPC applies the date range only when both ends are given.
      const dates = closeDateRange(options?.dateFrom, options?.dateTo);
      const authenticatedClient = await getAuthenticatedClient();
      const { data, error } = await authenticatedClient.rpc(
        'get_customer_dispatch_items',
        {
          p_customer_id: customerId,
          p_date_from: dates?.from ?? null,
          p_date_to: dates?.to ?? null,
          p_filters: transformedFilters,
          p_sort_by: sortBy,
          p_sort_order: options?.sortOrder || 'asc',
          p_limit: options?.limit || PAGINATION.DEFAULT_LIMIT,
          p_offset: options?.offset || 0,
        }
      );

      if (error) {
        console.error('[OrderService] Customer dispatches RPC Error:', error);
        return {
          success: false,
          message: t('errors.dispatch.fetchCustomerFailed'),
          error: error.message,
        };
      }

      // A denial comes back as the answer: {success:false, data:null, message}. It is not an empty list.
      const refusal = rpcRefusal(data);
      if (refusal) {
        return {
          success: false,
          message: serverText(refusal.text, t('errors.dispatch.fetchCustomerFailed')),
          error: refusal.code ?? 'RPC_REFUSED',
        };
      }

      if (!data || !data.data) {
        return {
          success: true,
          message: t('errors.dispatch.noneForCustomer'),
          data: {
            items: [],
            pagination: { total_count: 0, has_more: false },
            aggregations: {
              total_initial_qty: 0,
              total_dispatch_qty: 0,
              total_count: 0,
            },
          },
        };
      }

      return {
        success: true,
        message: t('errors.dispatch.customerRetrieved'),
        data: data.data,
      };
    } catch (error) {
      console.error('[OrderService] Customer dispatches exception:', error);
      return createErrorResponse(
        error,
        t('errors.general.unexpected'),
        'OrderService.getCustomerDispatches'
      );
    }
  }

  // Enhanced search for customer items with intelligent search detection
  static async searchCustomerItemsForOrder(
    filters: EnhancedSearchFilters
  ): Promise<
    OrderServiceResponse<EnhancedGRNItem[]> & { metadata?: SearchMetadata }
  > {
    try {
      if (!filters.customer_id) {
        return {
          success: false,
          message: t('errors.customer.idRequired'),
          error: t('errors.customer.missingIdParameter'),
        };
      }

      // Detailed RPC call parameters
      const rpcParams = {
        p_customer_id: filters.customer_id,
        p_search_query: filters.search_query || null,
        p_search_type: filters.search_type || 'auto',
        p_weight_min: filters.weight_min || null,
        p_weight_max: filters.weight_max || null,
        p_page_size: filters.page_size || 50,
        p_offset: filters.offset || 0,
        p_stock_filter_min: filters.stock_filter_min || 0,
        p_catalog_id: filters.catalog_id || null,
      };

      const authenticatedClient = await getAuthenticatedClient();
      const { data, error } = await authenticatedClient.rpc(
        'search_customer_items_for_order',
        rpcParams
      );

      // Log raw response immediately after RPC call

      // Additional detailed logging if data exists
      if (data !== null && data !== undefined) {
        /* No action needed. */
      }

      if (error) {
        console.error('[OrderService] Enhanced search RPC Error:', error);
        return {
          success: false,
          message: t('errors.item.searchFailed'),
          error: error.message,
        };
      }

      // Handle new response structure with items array
      let itemsArray: RpcEnhancedGrnItem[] = [];
      let responseMetadata: Partial<RpcSearchMetadata> = {};

      if (!data) {
        return {
          success: true,
          message: t('errors.item.noneFound'),
          data: [],
          metadata: {
            search_type: 'text',
            match_type: 'combined',
            total_count: 0,
            current_count: 0,
            has_more: false,
          },
        };
      }

      // A denial comes back as { success: false, error } with an empty item list.
      if (
        typeof data === 'object' &&
        !Array.isArray(data) &&
        (data.success === false || typeof data.error === 'string')
      ) {
        return {
          success: false,
          message: serverText(data.message || data.error, t('errors.item.searchFailed')),
          error: serverText(data.error, t('errors.order.searchRefused')),
        };
      }

      // Check if data has the new structure with 'items' property
      if (data && typeof data === 'object' && 'items' in data) {
        itemsArray = data.items || [];
        responseMetadata = {
          total_count: data.total_count || 0,
          has_more: data.has_more || false,
          search_type_detected: data.search_type_detected || 'text',
          pagination: data.pagination,
        };
      } else if (Array.isArray(data)) {
        itemsArray = data;
        // Extract metadata from first record for legacy format (with safe array access)
        const firstRecord = data.length > 0 ? data[0] : null;
        responseMetadata = {
          total_count: firstRecord?.total_count || data.length,
          has_more: false,
        };
      } else {
        return {
          success: true,
          message: t('errors.item.noneFound'),
          data: [],
          metadata: {
            search_type: 'text',
            match_type: 'combined',
            total_count: 0,
            current_count: 0,
            has_more: false,
          },
        };
      }

      if (itemsArray.length === 0) {
        return {
          success: true,
          message: t('errors.item.noneFoundForSearch'),
          data: [],
          metadata: {
            search_type:
              (filters.search_type as 'text' | 'weight' | 'weight_range') ||
              'text',
            match_type: 'combined',
            total_count: 0,
            current_count: 0,
            has_more: false,
          },
        };
      }

      const totalCount = responseMetadata.total_count || itemsArray.length;
      const currentCount = itemsArray.length;

      // Map enhanced search results to EnhancedGRNItem format
      const mappedItems: EnhancedGRNItem[] = itemsArray.map(
        (item: RpcEnhancedGrnItem) => ({
          // Core GRNItem fields - handle both old and new response formats
          id: item.grn_item_id || item.id || '',
          name: item.item_name,
          packaging: item.packaging || '',
          package_mark: item.package_mark || '',
          current_stock: item.stock,
          original_quantity: item.qty,
          catalog_id: undefined,
          catalog: undefined,
          rack: item.rack || '',
          weight: item.weight || 0,
          ...(typeof item.track_weight === 'boolean' ? { track_weight: item.track_weight } : {}),
          gr_id: item.grn_id,
          grn_number: item.gr_no || item.grn_details?.gr_no,
          grn_date: item.grn_date || item.date || item.grn_details?.date,

          // Enhanced search specific fields
          grns_id: item.grns_id,
          grns_gr_no: item.grns_gr_no,
          grns_date: item.grns_date,
          grns_customer_name: item.grns_customer_name,
          grns_registration: item.grns_registration,
          grns_supervisor_name: item.grns_supervisor_name,
          grns_sender_name: item.grns_sender_name,
          grns_invoiced: item.grns_invoiced,
          grns_leon: item.grns_leon,
          grns_out_of_stock: item.grns_out_of_stock,
          grns_note: item.grns_note,
          grns_image_url: item.grns_image_url,
          search_match_type: item.search_match_type as
            'weight' | 'name' | 'package_mark' | 'combined' | undefined,

          // Additional customer context - handle both formats
          customer_id: item.customer_id || item.customer?.id,
          customer_name: item.customer_name || item.customer?.name,

          // Legacy compatibility
          image_url: item.grns_image_url || item.image_url || '',
          pricing_mode: undefined,
          created_at: undefined,
          updated_at: undefined,
        })
      );

      // Determine detected search type from results or response metadata
      const detectedSearchType =
        responseMetadata.search_type_detected === 'weight_range'
          ? 'weight_range'
          : responseMetadata.search_type_detected === 'weight'
            ? 'weight'
            : itemsArray[0]?.search_match_type === 'weight'
              ? 'weight'
              : filters.search_query &&
                  /^\d+(\.\d+)?(-\d+(\.\d+)?)?$/.test(filters.search_query)
                ? 'weight_range'
                : 'text';

      const searchMetadata: SearchMetadata = {
        search_type: detectedSearchType as 'weight' | 'text' | 'weight_range',
        match_type:
          (itemsArray[0]?.search_match_type as
            'weight' | 'name' | 'package_mark' | 'combined') || 'combined',
        total_count: totalCount,
        current_count: currentCount,
        has_more:
          responseMetadata.has_more ||
          (filters.offset || 0) + currentCount < totalCount,
      };

      return {
        success: true,
        message: t('errors.item.listFound'),
        data: mappedItems,
        metadata: searchMetadata,
      };
    } catch (error) {
      console.error('[OrderService] Enhanced search exception:', error);
      return createErrorResponse(
        error,
        t('errors.general.unexpectedDuringSearch'),
        'OrderService.searchCustomerItemsForOrder'
      );
    }
  }

  // Get available items for ordering using customer-specific RPC
  static async getAvailableItems(
    filters?: ItemFilters & { customer_id?: string }
  ): Promise<OrderServiceResponse<GRNItem[]>> {
    try {
      if (!filters?.customer_id) {
        console.error(
          '[OrderService] Customer ID is required for fetching items'
        );
        return {
          success: false,
          message: t('errors.customer.idRequired'),
          error: t('errors.customer.missingIdParameter'),
        };
      }

      // Use the customer-specific RPC function with all supported parameters
      const authenticatedClient = await getAuthenticatedClient();
      const { data: response, error } = await authenticatedClient.rpc(
        'get_customer_items_for_order_selection',
        {
          p_customer_id: filters.customer_id,
          p_page_size: filters.page_size ?? 50,
          p_offset: filters.offset ?? 0,
          p_search_term: filters.search || null,
          p_stock_filter_min: filters.in_stock_only ? 1 : 0, // Server-side stock filtering
          p_grn_no_filter: filters.grn_id || null, // GRN filter if provided
        }
      );

      if (response?.success === false) {
        return {
          success: false,
          message: serverText(response.message, t('errors.item.fetchListFailed')),
          error: 'BACKEND_ERROR',
        };
      }
      // The six-argument RPC returns the standard paginated envelope, not a bare array.
      const data = Array.isArray(response) ? response : response?.data;

      if (error) {
        orderLog.debug('The available items were refused or failed', loggableError(error));
        return {
          success: false,
          message: t('errors.item.fetchListFailed'),
          error: error.message,
        };
      }

      if (!data || !Array.isArray(data)) {
        return {
          success: true,
          message: t('errors.item.noneAvailable'),
          data: [],
        };
      }

      if (data.length === 0) {
        return {
          success: true,
          message: t('errors.item.noneAvailableForCustomer'),
          data: [],
        };
      }

      // Extract total count from first record for pagination metadata
      const offset = filters.offset ?? 0;
      const totalCount =
        response?.pagination?.total_count ??
        data[0]?.total_count ??
        offset + data.length;

      // Map the customer-specific items to our expected format
      const mappedItems = data.map((item: RpcEnhancedGrnItem) => ({
        // Core identification
        id: item.grn_item_id,
        name: item.item_name,

        // Stock and quantity
        current_stock: item.stock,
        original_quantity: item.qty,

        // Physical attributes
        packaging: item.packaging || '',
        package_mark: item.package_mark || '',
        rack: item.rack || '',
        weight: item.weight || 0,
        ...(typeof item.track_weight === 'boolean' ? { track_weight: item.track_weight } : {}),
        image_url: item.image_url || item.grns_image_url || '',

        // GRN information
        gr_id: item.grn_id,
        grn_number: item.gr_no, // Note: using gr_no not grn_no
        grn_date: item.grn_date || item.date,

        // Customer context
        customer_id: item.customer_id,
        customer_name: item.customer_name,

        // GRN header information
        grns_id: item.grns_id,
        grns_gr_no: item.grns_gr_no,
        grns_date: item.grns_date,
        grns_customer_name: item.grns_customer_name,
        grns_registration: item.grns_registration,
        grns_supervisor_name: item.grns_supervisor_name,
        grns_sender_name: item.grns_sender_name,
        grns_invoiced: item.grns_invoiced,
        grns_leon: item.grns_leon,
        grns_out_of_stock: item.grns_out_of_stock,
        grns_note: item.grns_note,

        // Legacy compatibility fields
        catalog_id: undefined,
        catalog: undefined,
      }));

      // Note: Server-side filtering is already applied, so no need for additional client-side filtering

      return {
        success: true,
        message: t('errors.item.listRetrieved'),
        data: mappedItems,
        // Include pagination metadata if needed in the future
        metadata: {
          total_count: totalCount,
          current_count: mappedItems.length,
          has_more:
            response?.pagination?.has_more ??
            offset + mappedItems.length < totalCount,
        },
      };
    } catch (error) {
      console.error('[OrderService] Exception:', error);
      return createErrorResponse(
        error,
        t('errors.general.unexpected'),
        'OrderService.getAvailableItems'
      );
    }
  }
}

// ============================================================
// Named Function Exports (Issue #7)
// Provides consistent API with other services (grn-service, dispatch-service)
// while maintaining backward compatibility with existing OrderService.method() calls
// ============================================================

/** Test connection to Supabase */
export const testOrderConnection =
  OrderService.testConnection.bind(OrderService);

/** Get or create order for a customer (perpetual cart model) */
export const getOrCreateOrder =
  OrderService.getOrCreateOrder.bind(OrderService);

/** Add item to order */
export const addItemToOrder = OrderService.addItemToOrder.bind(OrderService);

/** Update order item quantity */
export const updateOrderItemQuantity =
  OrderService.updateOrderItemQuantity.bind(OrderService);

/** Remove item from order */
export const removeItemFromOrder =
  OrderService.removeItemFromOrder.bind(OrderService);

/** Get order with items using RPC */
export const getOrderWithItems =
  OrderService.getOrderWithItems.bind(OrderService);

/** Get orders list with filters using RPC */
export const getOrdersList = OrderService.getOrdersList.bind(OrderService);

/** The customer the order screen names: its name, and whether it is deactivated (WH-328). */
export interface OrderScreenCustomer {
  name: string | null;
  active: boolean | null;
  deleted_at: string | null;
}

/**
 * The order screen's customer record (name, active, deleted_at), from the server's `customers` table (orders are never
 * on the phone, WH-381). Throws when the record cannot be read; the screen then shows its plain sentence.
 */
export async function getOrderScreenCustomer(customerId: string): Promise<OrderScreenCustomer> {
  const client = await getAuthenticatedClient();
  const { data, error } = await client.from('customers').select('name, active, deleted_at').eq('id', customerId).single();
  if (error) throw new Error(error.message);
  const row = data as Partial<OrderScreenCustomer> | null;
  return { name: row?.name ?? null, active: row?.active ?? null, deleted_at: row?.deleted_at ?? null };
}


/** Get customer dispatches using the new RPC */
export const getCustomerDispatches =
  OrderService.getCustomerDispatches.bind(OrderService);

/** Enhanced search for customer items with intelligent search detection */
export const searchCustomerItemsForOrder =
  OrderService.searchCustomerItemsForOrder.bind(OrderService);

/** Get available items for ordering using customer-specific RPC */
export const getAvailableItems =
  OrderService.getAvailableItems.bind(OrderService);




// Default export maintained for backward compatibility
export default OrderService;
