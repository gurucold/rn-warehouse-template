/**
 * RPC Canonical Types
 *
 * Canonical TypeScript types matching the RPC_DOCUMENTATION.md exactly.
 * All types use snake_case field names as returned by the backend.
 *
 * Source: docs/RPC_DOCUMENTATION.md
 * Last Updated: 2025-12-30
 */

// ============================================================================
// Standard Response Format
// ============================================================================

/**
 * Standard RPC response wrapper for all endpoints
 */
export interface RpcResponse<T> {
  success: boolean;
  data: T | null;
  message: string | null;
  error?: RpcError;
}

/**
 * RPC error details
 */
export interface RpcError {
  code: string;
  details?: string;
  field?: string;
}

/**
 * Standard error codes
 */
export type RpcErrorCode =
  | 'NOT_AUTHENTICATED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'VALIDATION_FAILED'
  | 'DUPLICATE_ENTRY'
  | 'RATE_LIMIT_EXCEEDED'
  | 'DATABASE_ERROR'
  | 'GRN_NOT_FOUND'
  | 'CUSTOMER_NOT_FOUND'
  | 'DISPATCH_NOT_FOUND'
  | 'INVOICE_NOT_FOUND'
  | 'ORDER_NOT_FOUND'
  | 'DUPLICATE_MOBILE'
  | 'STOCK_INSUFFICIENT'
  | 'OTP_EXPIRED'
  | 'OTP_INVALID'
  | 'OTP_MAX_ATTEMPTS';

// ============================================================================
// Pagination
// ============================================================================

/**
 * Pagination info returned with list responses
 * Single source of truth - replaces all duplicate pagination types
 */
export interface RpcPagination {
  total_count: number;
  limit: number;
  offset: number;
  has_more: boolean;
  /**
   * What `limit`, `offset` and `total_count` count. GRN lists asked for `page_by: 'receipt'` count receipts
   * when the facility has backend migration 98; every other list, and older facilities, count rows ('line').
   */
  unit?: 'line' | 'receipt';
  /** Customer-account lists: the history collected in the app stopped at its upper bound. */
  history_limit_reached?: boolean;
}

/**
 * Paginated list response wrapper
 */
export interface RpcPaginatedResponse<T> extends RpcResponse<T[]> {
  pagination: RpcPagination;
}

// ============================================================================
// Shared Schemas
// ============================================================================

/**
 * Customer details embedded in RPC responses
 * Source: RPC_DOCUMENTATION.md - CustomerDetails schema
 */
export interface RpcCustomerDetails {
  id: string;
  name: string;
  first_name: string | null;
  last_name: string | null;
  mobile: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  gst: string | null;
  active: boolean;
  auto_invoice_generation: boolean | null;
}

/**
 * Supervisor details embedded in RPC responses
 * Source: RPC_DOCUMENTATION.md - SupervisorDetails schema
 */
export interface RpcSupervisorDetails {
  id: string;
  name: string;
  /**
   * Sent to administrators, supervisors and staff only. A customer account gets the
   * name without the number (server migration 45), so there is nothing to call.
   */
  mobile?: string | null;
  /** Sent to administrators, supervisors and staff only (server migration 45). */
  role?: 'admin' | 'supervisor' | 'staff';
  display_name: string | null;
  /** WH-493: the account was deleted; sent to every role on GRN and dispatch details. Absent on an older server. */
  is_deleted?: boolean;
}

/**
 * Sender details (similar structure to supervisor)
 */
export interface RpcSenderDetails {
  id: string;
  name: string;
  mobile: string | null;
}

/**
 * Image info embedded in RPC responses
 * Source: RPC_DOCUMENTATION.md - ImageInfo schema
 */
export interface RpcImageInfo {
  id: string;
  storage_path: string;
  image_url: string;
  original_filename: string | null;
  file_size: number | null;
  mime_type: string | null;
  display_order: number | null;
  uploaded_by: string | null;
  created_at: string;
}

/**
 * GRN item details embedded in RPC responses
 * Source: RPC_DOCUMENTATION.md - GRNItemDetails schema
 */
export interface RpcGrnItemDetails {
  id: string;
  qty: number;
  stock: number;
  weight: number | null;
  rack: string | null;
  package_mark: string | null;
  item_name: string;
  packaging: string | null;
  pricing_mode: 'monthly' | 'one_time' | null;
  trl_img_url: string | null;
}

/**
 * Item catalog details embedded in RPC responses
 * Source: RPC_DOCUMENTATION.md - ItemDetails schema
 */
export interface RpcItemDetails {
  id: string;
  name: string;
  packaging: string | null;
  description: string | null;
  active: boolean;
  track_weight?: boolean;
}

/**
 * User details embedded in RPC responses
 */
export interface RpcUserDetails {
  id: string;
  name: string;
  email: string | null;
  mobile: string | null;
  role: 'admin' | 'supervisor' | 'staff' | 'customer';
}

// ============================================================================
// GRN Types
// ============================================================================

/**
 * GRN list item from get_grn_list RPC (summary view)
 * Source: RPC_DOCUMENTATION.md - GRNListItem schema
 */
export interface RpcGrnListItem {
  id: string;
  gr_no: string;
  date: string; // ISO 8601 date
  customer_id: string;
  customer_name: string;
  supervisor_name: string | null;
  registration: string | null;
  note: string | null;
  invoiced: boolean;
  out_of_stock: boolean;
  leon: boolean;
  pricing_mode: 'monthly' | 'one_time' | null;
  item_count: number;
  total_qty: number;
  total_stock: number;
  total_weight: number | null;
  has_images: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * GRN item from get_all_grn_items RPC (item-level view)
 * This is the individual item-level data returned by get_all_grn_items
 * Includes both GRN header fields and item-specific fields
 */
export interface RpcGrnItemRow {
  // GRN header identification
  id: string;
  grn_id?: string;
  grn_item_id?: string;
  gr_no: string;
  date: string;

  // Customer info
  customer_id: string;
  customer_name: string;

  // Supervisor/Sender info
  supervisor_id?: string;
  supervisor_name: string | null;

  // Vehicle info
  registration: string | null;

  /** Migration 165: Not invoiced, Partly invoiced or Invoiced (parseInvoiceState); absent on an older server. */
  invoice_state?: string;
  /** Migration 191 (WH-180): imported from the previous system, so read-only. Absent on an older server. */
  imported?: boolean;

  // Item-specific fields
  item_id?: string;
  item_name: string;
  packaging: string | null;
  qty: number;
  stock: number;
  weight: number | null;
  /** Whether the item tracks weight by kg; false hides the weight on every screen (WH-605). Absent on an older server. */
  track_weight?: boolean;
  rack: string | null;
  package_mark: string | null;

  // Status flags
  invoiced?: boolean;
  out_of_stock?: boolean;
  leon?: boolean;
  pricing_mode?: 'monthly' | 'one_time' | null;

  // Timestamps
  created_at?: string;
  updated_at?: string;
}

/**
 * GRN statistics object
 */
export interface RpcGrnStatistics {
  total_items: number;
  total_qty: number;
  total_stock: number;
  total_weight: number | null;
  total_dispatched: number;
  has_out_of_stock: boolean;
}

/**
 * GRN invoices summary object
 */
/**
 * GRN invoices summary: the GRN's invoices, each once. `total_amount` adds their stored totals
 * (with tax, less discount); there is no separate figure before or with tax.
 */
export interface RpcGrnInvoicesSummary {
  total_invoices: number;
  total_amount: number;
  /** invoice.inv_no, as numbers. */
  invoice_numbers: number[];
  /** Migration 165: Not invoiced, Partly invoiced or Invoiced; absent on an older server (read with parseInvoiceState). */
  invoice_state?: string;
  /** Migration 174: the server would accept an invoice for a dispatch line of this GRN now (the rule of get_invoiceable_grns). */
  can_create_invoice?: boolean;
  /** Migration 175 (WH-139): one full number per invoice, in the order of `invoice_numbers`; absent on an older server. */
  invoice_labels?: string[];
  /** Number of cancelled invoices on this GRN; absent on an older server. */
  cancelled_count?: number;
}

/**
 * WH-477: a GRN's invoices summary as the phone copy gives it. The copy holds no invoice (WH-381): it knows only the state
 * the phone was last told (null for a customer account) and never offers "Create invoice". How many invoices the GRN has is
 * not known there: `total_invoices` is null, never 0.
 */
export interface CopyGrnInvoicesSummary {
  invoice_state: string | null;
  can_create_invoice: false;
  total_invoices: null;
}

/**
 * GRN dispatches summary object
 */
export interface RpcGrnDispatchesSummary {
  total_dispatches: number;
  dispatch_numbers: string[];
}

/**
 * GRN item with full details from get_grn_details
 */
export interface RpcGrnItemFull extends RpcGrnItemDetails {
  item_images: RpcImageInfo[];
  item_details: RpcItemDetails | null;
}

/** A rate for one GRN only, as get_grn_details returns it. `archived`: the GRN is invoiced, the invoice has its own figures. */
export interface RpcGrnRate {
  id: string;
  item_id: string;
  item_name: string;
  price_type: 'monthly' | 'one_time';
  weight_min: number;
  weight_max: number;
  unit_price: number;
  labour_rate: number;
  tax_percent: number;
  archived: boolean;
}

/** One lot's rate in get_grn_item_rates (backend migration 88). Figures are null when `source` is null. */
export interface RpcGrnItemRate {
  grn_item_id: string;
  item_id: string;
  item_name: string;
  weight: number;
  track_weight?: boolean;
  source: 'invoice' | 'grn' | 'customer' | 'item' | null;
  unit_price: number | null;
  labour_rate: number | null;
  tax_percent: number | null;
  /** Null for the 'invoice' source. */
  weight_min: number | null;
  weight_max: number | null;
  /** The lot's invoice lines differ (source 'invoice' only). */
  varies: boolean;
}

/** get_grn_item_rates data: the rate each lot of a GRN is invoiced at, in the order of the GRN's items. */
export interface RpcGrnItemRates {
  gr_id: string;
  grn_date: string;
  price_type: 'monthly' | 'one_time';
  invoiced: boolean;
  rates: RpcGrnItemRate[];
}

/**
 * Full GRN details from get_grn_details RPC
 * Source: RPC_DOCUMENTATION.md - GRNDetails schema
 */
export interface RpcGrnDetails {
  id: string;
  gr_no: string | null; // null on a GRN saved on this phone and not yet sent (no number yet)
  date: string; // ISO 8601 timestamptz
  registration: string | null;
  note: string | null;
  gr_image_url: string | null;
  invoiced: boolean;
  /** WH-572: server-side customer lock matching update_grn (any dispatch_trl, any invoice incl. cancelled/deleted, or non-deleted orders). Absent on an older server. */
  customer_locked?: boolean;
  /** Migration 191 (WH-180): imported from the previous system, so read-only. Absent on an older server. */
  imported?: boolean;
  /** Migration 245 (WH-385): photos taken with this GRN that could not be sent. Absent on an older server. */
  photos_missing?: number;
  leon: boolean;
  out_of_stock: boolean;
  pricing_mode: 'monthly' | 'one_time' | null;
  created_at: string;
  updated_at: string;
  header_images: RpcImageInfo[];
  customer_details: RpcCustomerDetails | null;
  supervisor_details: RpcSupervisorDetails | null;
  sender_details: RpcSenderDetails | null;
  items: RpcGrnItemFull[];
  statistics: RpcGrnStatistics;
  /** WH-477: from the phone copy, the invoice state only (read the server's with `serverSummariesOf`). */
  invoices_summary: RpcGrnInvoicesSummary | CopyGrnInvoicesSummary;
  /** WH-477: null from the phone copy, which holds no dispatch (WH-381): not known, never none. */
  dispatches_summary: RpcGrnDispatchesSummary | null;
  /** Rates for this GRN only (backend migration 86); absent from an older server. */
  rates?: RpcGrnRate[];
  /** WH-303: entries that replaced someone's newer value and are not checked yet (staff roles only; absent from an older server). */
  replacements?: RpcGrnReplacement[];
}

/** A change that replaced a value someone else set after the sender loaded the GRN (WH-303; `get_grn_replacements` row shape). */
export interface RpcGrnReplacement {
  id: string;
  kind: 'field' | 'line_added';
  /** The column name of a field entry ('rack'); null for a line. */
  field: string | null;
  newer_value: unknown;
  newer_by_name: string | null;
  newer_at: string | null;
  sent_value: unknown;
  sent_by_name: string | null;
  sent_at: string | null;
  /** Phone time of the change, when the server was told it. */
  recorded_at: string | null;
  lot_id?: string | null;
  lot_item_name?: string | null;
  lot_package_mark?: string | null;
  lot_rack?: string | null;
}

/**
 * Item mapping in save_grn response
 */
export interface RpcItemMapping {
  temp_id: string;
  db_id: string;
}

/**
 * save_grn RPC response data
 * Source: RPC_DOCUMENTATION.md - SaveGRNResponse schema
 */
export interface RpcSaveGrnResponseData {
  grn_id: string;
  gr_no: string;
  items_created: number;
  images_saved: number;
  item_ids: string[];
  item_mapping: RpcItemMapping[];
}

/**
 * GRN existence check response
 */
export interface RpcGrnExistsData {
  exists: boolean;
  grn_id?: string;
  customer_name?: string;
  date?: string;
}

/**
 * GRN activity item
 */
export interface RpcGrnActivityItem {
  grn_id: string;
  gr_no: string;
  date: string;
  customer_name: string;
  total_qty: number;
  current_stock: number;
  invoiced: boolean;
  dispatch_count: number;
  image_count: number;
}

/**
 * GRN activity response data
 */
export interface RpcGrnActivityData {
  items: RpcGrnActivityItem[];
  total_grns: number;
  total_qty: number;
  total_stock: number;
}

/**
 * GRN prefix with stock count
 */
export interface RpcGrnPrefixItem {
  prefix: string;
  grn_count: number;
}

// ============================================================================
// Dispatch Types
// ============================================================================

/**
 * Stock update info in dispatch response
 */
export interface RpcStockUpdate {
  gr_trl_id: string;
  old_stock: number;
  new_stock: number;
}

/**
 * Create dispatch response data
 * Source: RPC_DOCUMENTATION.md - CreateDispatchResponse schema
 */
export interface RpcCreateDispatchResponseData {
  dispatch_id: string;
  disp_no: string;
  items_created: number;
  total_qty: number;
  stock_updates: RpcStockUpdate[];
  invoice_generated: boolean;
  invoice_id: string | null;
}

/**
 * One dispatch line in the get_dispatch_details response, as the function builds it
 * (checked against the live definition on 2026-10-16). `id` is the dispatch line; the
 * receipt lot is `grn_item_details` and `weight` is the weight of one bag of it.
 */
export interface RpcDispatchItemDetails {
  id: string;
  disp_qty: number;
  grn_id: string | null;
  grn_item_id: string | null;
  grn_item_details: {
    id: string;
    qty: number;
    stock: number;
    weight: number | null;
    /** Whether the item tracks weight; false hides the weight (WH-605). Absent on an older server. */
    track_weight?: boolean;
    rack?: string | null;
    package_mark: string | null;
    item_name: string;
    packaging: string | null;
    pricing_mode?: string | null;
    trl_img_url?: string | null;
  } | null;
  grn_details: {
    id: string;
    gr_no: string;
    date: string | null;
    registration?: string | null;
    /** The GRN's customer (WH-537); an older server sends no id. */
    customer_id?: string | null;
    customer_name?: string | null;
    supervisor_name?: string | null;
    sender_name?: string | null;
    invoiced?: boolean | null;
    out_of_stock?: boolean | null;
    /** Whether the caller may open this GRN (WH-551); absent on an older server (treat as openable). */
    can_open?: boolean;
  } | null;
  item_details: RpcItemDetails | null;
  /** The invoice that bills this line; `total` is the whole invoice's total. */
  invoice_details: {
    invoice_trl_id: string;
    invoice_id: string;
    duration?: number | null;
    no_of_days?: number | null;
    charge?: number | null;
    tax?: number | null;
    labour_rate?: number | null;
    invoice_no: number;
    /** Migration 175 (WH-139): the full number ("SRT/12"); absent on an older server. */
    invoice_label?: string | null;
    invoice_date: string | null;
    total: number | null;
  } | null;
}

/**
 * Dispatch statistics
 */
export interface RpcDispatchStatistics {
  total_items: number;
  total_dispatched_qty: number;
  unique_grns: number;
  total_invoiced_items?: number;
  total_invoice_amount?: number;
}

/**
 * Dispatch GRN summary
 */
export interface RpcDispatchGrnsSummary {
  total_grns: number;
  grn_numbers: string[];
}

/**
 * Dispatch invoices summary: each invoice that bills a line of the dispatch, counted
 * once. `total_amount` adds those invoices' whole totals (migration 68), so it includes
 * any other dispatches' lines on the same invoices.
 */
export interface RpcDispatchInvoicesSummary {
  total_invoices: number;
  total_amount: number;
  invoice_numbers?: number[];
  /** Migration 175 (WH-139): one full number per invoice, in the order of `invoice_numbers`; absent on an older server. */
  invoice_labels?: string[];
  /** Number of cancelled invoices on this GRN; absent on an older server. */
  cancelled_count?: number;
}

/**
 * Full dispatch details from get_dispatch_details RPC
 * Source: RPC_DOCUMENTATION.md - DispatchDetails schema
 */
export interface RpcDispatchDetails {
  id: string;
  disp_no: string;
  disp_date: string; // ISO 8601 timestamptz
  registration: string | null;
  note: string | null;
  disp_image_url: string | null;
  /** Migration 191 (WH-180): imported from the previous system, so read-only. Absent on an older server. */
  imported?: boolean;
  source_order_id: string | null;
  source_order_no: string | null;
  created_at: string;
  updated_at: string;
  images: RpcImageInfo[];
  customer_details: RpcCustomerDetails | null;
  supervisor_details: RpcSupervisorDetails | null;
  items: RpcDispatchItemDetails[];
  statistics: RpcDispatchStatistics;
  grns_summary: RpcDispatchGrnsSummary;
  invoices_summary: RpcDispatchInvoicesSummary;
}

/**
 * Delete dispatch response data
 */
export interface RpcDeleteDispatchResponseData {
  dispatch_no: string;
  items_restored: number;
  total_qty_restored: number;
  restored_items: {
    gr_trl_id: string;
    restored_qty: number;
    new_stock: number;
  }[];
}

/**
 * Vehicle suggestion item
 */
export interface RpcVehicleSuggestion {
  registration: string;
  usage_count: number;
}

// ============================================================================
// Type Aliases for Common Response Patterns
// ============================================================================

/** GRN list response */
export type RpcGrnListResponse = RpcPaginatedResponse<RpcGrnListItem>;

/** GRN details response */
export type RpcGrnDetailsResponse = RpcResponse<{ grn: RpcGrnDetails }>;

/** Save GRN response */
export type RpcSaveGrnResponse = RpcResponse<RpcSaveGrnResponseData>;

/** GRN exists response */
export type RpcGrnExistsResponse = RpcResponse<RpcGrnExistsData>;

/** GRN activity response */
export type RpcGrnActivityResponse = RpcResponse<RpcGrnActivityData>;

/** GRN prefixes response */
export type RpcGrnPrefixesResponse = RpcResponse<RpcGrnPrefixItem[]>;

/** Dispatch list response */

/** Dispatch details response */
export type RpcDispatchDetailsResponse = RpcResponse<{ dispatch: RpcDispatchDetails }>;

/** Create dispatch response */
export type RpcCreateDispatchResponse = RpcResponse<RpcCreateDispatchResponseData>;

/** Delete dispatch response */
export type RpcDeleteDispatchResponse = RpcResponse<RpcDeleteDispatchResponseData>;

/** Vehicle suggestions response */
export type RpcVehicleSuggestionsResponse = RpcResponse<{ suggestions: RpcVehicleSuggestion[] }>;

// ============================================================================
// Order Types
// ============================================================================

/**
 * Order list item from get_orders_list RPC
 * Source: RPC_DOCUMENTATION.md
 */
export interface RpcOrderListItem {
  id: string;
  customer_id: string;
  customer_name?: string;
  customer_phone?: string;
  customer_email?: string;
  status: string;
  total_items?: number;
  total_quantity?: number;
  item_count?: number;
  quantity_sum?: number;
  created_at: string;
  updated_at: string;
  updated_by?: string;
  updated_by_name?: string;
  updated_by_display_name?: string;
}

/**
 * Order item detail from get_order_details RPC
 */
export interface RpcOrderItemDetail {
  id: string;
  order_id: string;
  grn_items_id: string;
  requested_quantity: number;
  fulfilled_quantity?: number;
  item_status: string;
  created_at: string;
  updated_at: string;
  grn_items_item_name: string;
  grn_items_packaging?: string;
  grn_items_package_mark?: string;
  grn_items_qty?: number;
  grn_items_rack?: string;
  grn_items_weight?: number;
  /** Whether the item tracks weight; false hides the weight (WH-605). Absent on an older server. */
  track_weight?: boolean;
  grn_items_image_url?: string;
  current_stock?: number;
  grns_id: string;
  grns_gr_no: string;
  grns_date: string;
}

/**
 * Enhanced GRN item from search RPC
 */
export interface RpcEnhancedGrnItem {
  id?: string;
  grn_item_id: string;
  item_name: string;
  stock: number;
  qty: number;
  packaging?: string;
  package_mark?: string;
  rack?: string;
  weight?: number;
  /** Whether the item tracks weight; false hides the weight (WH-605). Absent on an older server. */
  track_weight?: boolean;
  image_url?: string;
  grn_id: string;
  gr_no?: string;
  date?: string;
  grn_date?: string;
  customer_id?: string;
  customer_name?: string;
  // Enhanced search fields
  grns_id?: string;
  grns_gr_no?: string;
  grns_date?: string;
  grns_customer_name?: string;
  grns_registration?: string;
  grns_supervisor_name?: string;
  grns_sender_name?: string;
  grns_invoiced?: boolean;
  grns_leon?: boolean;
  grns_out_of_stock?: boolean;
  grns_note?: string;
  grns_image_url?: string;
  /** 'name', 'weight', 'package_mark', 'combined', or another value a newer server sends. */
  search_match_type?: string;
  total_count?: number;
  grn_details?: {
    gr_no: string;
    date: string;
  };
  customer?: {
    id: string;
    name: string;
  };
}

/**
 * Search metadata from RPC
 */
export interface RpcSearchMetadata {
  total_count: number;
  has_more: boolean;
  search_type_detected?: string;
  pagination?: {
    page: number;
    page_size: number;
    total_pages: number;
  };
}
