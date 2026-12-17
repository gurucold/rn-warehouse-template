/**
 * Dispatch Form Type Definitions
 * Defines all TypeScript interfaces for dispatch form state, API payloads, and entities
 */

// ============================================================================
// DISPATCH IMAGE
// ============================================================================

import type { OrderEffect } from '@/services/orderEffects';
import { toLocalISODate } from '@/utils/formatters';
import type { ServerRefusal } from '@/utils/serverRefusal';

export interface DispatchImageData {
  id: string;
  file_name: string;
  image_url: string;
  upload_status: 'uploading' | 'completed' | 'failed' | 'pending';
  upload_progress?: number;
  storage_path?: string;
  file_size?: number;
  mime_type?: string;
}

// ============================================================================
// DISPATCH HEADER
// ============================================================================

export interface DispatchHeaderData {
  disp_no: string;              // Dispatch number (e.g., "D2487")
  disp_date: string;            // ISO timestamp
  registration: string;         // Vehicle registration (uppercase)
  customer_id: string;          // UUID
  customer_name: string;
  customer_address?: string;    // First line of customer address for display
  customer_city?: string;       // Customer city
  customer_mobile?: string;     // Customer mobile number
  supervisor_id: string;        // UUID
  supervisor_name: string;
  note: string;                 // Max 250 chars, optional
  source_order_id?: string;     // For future order-to-dispatch conversion
  source_order_no?: string;     // Order reference number
  /**
   * New dispatch from an order: the `updated_at` of the order as it was read with its lines (wave B, D5). It is sent
   * with the create, and the server refuses when the order changed since. Only an order read in full has it.
   */
  source_order_updated_at?: string;
}

// ============================================================================
// DISPATCH ITEM
// ============================================================================

export interface DispatchItemData {
  // Unique identifier for React keys
  unique_id: string;

  // GRN Header reference
  grns_id: string;             // GRN header ID (gr_id)
  grns_gr_no: string;           // GRN number
  grns_date: string;           // ISO timestamp
  grns_customer_name: string;
  /** Customer of the GRN; known only for a GRN looked up in this session. */
  grns_customer_id?: string;

  // GRN Item (lot) reference - the specific lot being dispatched
  grnItems_id: string;         // Lot ID (gr_trl_id) - CRITICAL: This is the lot reference
  grnItems_item_id: string;     // Item master ID
  grnItems_item_name: string;
  grnItems_quantity: number;   // Original GRN quantity
  grnItems_stock: number;      // Available stock for this lot
  grnItems_package_mark: string;
  /** The item's packaging (Bag, Box, Crate ...): what the lot is counted in. Absent for a line read before this was known. */
  grnItems_packaging?: string;
  grnItems_rack: string;
  grnItems_weight: number;
  /** Whether the item tracks weight; false hides the weight (WH-605). Absent: as before. */
  grnItems_track_weight?: boolean;

  // Dispatch quantity
  disp_quantity: number;        // User-entered dispatch quantity
  original_disp_quantity?: number; // Previous dispatch quantity (for edit mode validation)
  /** The number of the live invoice this line was on when the dispatch was read; absent when it is on none. The line is read only. */
  invoice_no?: string;
}

/**
 * What an order asked of one lot when a dispatch form was filled from it (or when its lines were read again after the
 * order changed; wave B, D5): the bags the order line requested, and the quantity the form was given for the line (the
 * request, at most the stock). The form keeps one per lot that was on the order then, so a reload can tell a quantity
 * the person changed from one the form was simply given, and a line the person removed from a lot that was never there.
 */
export interface OrderLotAsk {
  /** The bags the order line requested. */
  requested: number;
  /** The quantity the form was given for that lot: `requested`, at most the stock. */
  defaultQuantity: number;
}

// ============================================================================
// FORM STATE
// ============================================================================

export interface DispatchFormState {
  // IDs
  dispatch_id: string | null;   // Database ID after creation

  // Form data
  header: DispatchHeaderData;
  items: DispatchItemData[];
  images: DispatchImageData[]; // Optional dispatch images

  // UI state
  current_step: number;         // 0-based (0=step1, 1=step2, 2=step3)
  is_saving: boolean;

  // Error state for displaying save/load failures to user
  error: string | null;

  // Validation
  validationErrors: Record<string, string>;

  // Message for a typed dispatch number another dispatch holds. Kept with the form, not
  // in a screen, so step 1 still refuses the number after it was left and reopened.
  takenNumberError?: string | null;

  // The part of the form's identity that is not in the data:
  /** One random id per form (made when the form first tries to create, kept across retries of it, dropped after a save). It goes into the idempotency key only, never into the request. */
  submissionNonce?: string | null;
  /** True once the person picked a date; until then a new form is dated the day it opens. */
  dateChosenByUser?: boolean;
  /** True once the person typed the dispatch number; a number the form fetched is not "typed". */
  dispNoTyped?: boolean;
  /** Set when this form created a dispatch. A form that did is finished: it is reset when it is left. */
  savedDispatchId?: string | null;
  /** True while the app asks the server what became of a create or save that got no answer: the form is locked. */
  checkingAnswer?: boolean;
  /**
   * Edit only: lot id -> the bags the dispatch held on that lot when it was read. Filled with the dispatch and not
   * changed while it is edited; a lot's stock limit is its stock plus these (the server gives them back on a save).
   */
  heldBags?: Record<string, number>;
  /**
   * Edit only: the `updated_at` of the dispatch when it was read (wave B, D1). It is sent with the save; the server
   * refuses with STALE_RECORD when someone else changed the dispatch since. Absent on a server that does not send it.
   */
  loadedUpdatedAt?: string | null;
  /**
   * Edit only: the number of the invoice a line of this dispatch is on (wave B, D2); null when the dispatch is on no
   * live invoice. The date and the number of such a dispatch are locked.
   */
  invoicedNumber?: string | null;
  /** Edit only: the date and the number of the dispatch as they were read, to put back when the server says they are locked. */
  loadedDateNumber?: { disp_no: string; disp_date: string } | null;
  /** Edit only: what a save would send, as read (see selectDispatchFormChanged); null in a new dispatch. */
  loadedSignature?: string | null;
  /**
   * The message of a refusal of the dispatch date by the server (the date is in the future, or before a GRN, wave B D3).
   * Kept with the form so step 1 shows it when the person is taken there; it goes when the date changes or step 1 is checked.
   */
  dateRefusal?: string | null;
  /**
   * New dispatch from an order: lot id -> what the order asked of the lot when the form was filled, or when its lines
   * were last read again (D5). Null for a form that is not made from an order. Not changed by editing the lines.
   */
  orderLots?: Record<string, OrderLotAsk> | null;
  /**
   * One-shot GRN id to auto-expand in ChooseGoodsSheet when opening step 2 from a GRN's "Create dispatch" button (WH-481).
   * Cleared on customer change, resetForm, or consumption on step 2.
   */
  initialChooseGoodsGrnId?: string | null;
  /**
   * Customer id pre-filled by the calling screen (`prepareCreateForCustomer`, WH-481 / WH-498).
   * Step 1 counts `header.customer_id` as user-entered only when it differs from this value.
   */
  prefilledCustomerId?: string | null;
  /**
   * True when the create-mode wizard was launched from another screen (GRN details or Order page via
   * `prepareCreateForCustomer`, WH-481 / WH-498) so Back from step 1 and Close/Discard unwind back to the caller.
   */
  returnToCaller?: boolean;
}

// ============================================================================
// API PAYLOADS
// ============================================================================

/**
 * Payload for creating a new dispatch
 * Maps to create_dispatch_with_stock_check RPC function
 */
export interface CreateDispatchPayload {
  p_dispatch_data: {
    disp_no: string;
    disp_date: string;          // ISO timestamp
    registration: string;
    customer_id: string;
    customer_name: string;
    supervisor_id: string;
    supervisor_name: string;
    note: string;
    source_order_id?: string | null;
    source_order_no?: string | null;
    /** Only when the order was read in full (wave B, D5). */
    source_order_updated_at?: string;
    /**
     * Create of a dispatch without a source order (migration 124): the server checks for a likely duplicate only when
     * this is true; false is "Save anyway", after the person confirmed the warning. Absent: no check.
     */
    warn_duplicate?: boolean;
  };
  p_dispatch_items: {
    gr_trl_id: string;          // Lot ID (maps to grnItems_id)
    disp_qty: number;           // Dispatch quantity
  }[];
  p_generate_invoice: boolean;  // Auto-generate invoice
  p_retry_count: number;        // Retry count for idempotency (default 0)
  p_idempotency_key: string;    // Unique key to prevent duplicate submissions
}

/**
 * Payload for updating an existing dispatch
 * Maps to update_dispatch_smart RPC function
 */
export interface UpdateDispatchPayload extends CreateDispatchPayload {
  p_dispatch_id: string;
}

/**
 * Response from create/update dispatch operations
 */
export interface DispatchApiResponse {
  success: boolean;
  dispatch_id?: string;
  dispatch_items?: unknown[];
  message?: string;
  error?: string;
  invoice_data?: unknown;
  invoiceGenerated?: boolean;
  invoiceNumber?: string;
  source_order_cleared?: boolean;  // True when dispatch was created from an order and the order was soft-deleted
  source_order_id?: string;        // The order ID that was cleared
  /** Create only (server migration 120): lines of the source order still open after this dispatch; null for a dispatch without an order; absent on an older server. */
  order_lines_left?: number | null;
  /** Migration 128: the order lines the save changed ([] when none). Absent on an older server. */
  order_effects?: OrderEffect[];
  /** The server's reason for a refusal: 'NUMBER_TAKEN' (or the unique-key error of an older server), or one of wave B's (see `refusal`). */
  reason?: string;
  /** Wave B: the refusal the server sent (STALE_RECORD, DISPATCH_INVOICED, DISPATCH_DATE_FUTURE, POSSIBLE_DUPLICATE, ...), for the screen to word. */
  refusal?: ServerRefusal;
  /** Update only (migration 121): what the edit did to the order, in bags. Absent on an older server. */
  order_sync?: { given_back: number; taken: number };
  /** Update only: the dispatch's new `updated_at`, so the next save of the same form carries it. Absent on an older server. */
  updated_at?: string;
  /** The number the refusal is about. */
  number?: string;
  /**
   * The person left while the request was on its way or the app was still asking the server what became of it; nothing
   * more was done. With `success: true` the dispatch was saved before the person left (the screen says so).
   */
  aborted?: boolean;
  /** With `aborted`: the person left while the request was on its way and its answer was lost, so it may have been saved. */
  maybeSaved?: boolean;
  /**
   * The request was sent again after a lost answer and refused for the number twice, with a check that found nothing in
   * between: the first send may have saved the dispatch. `number` is the number; no next number is offered.
   */
  numberMaybeSaved?: boolean;
  /** Create only: photos picked in the form that did not upload after the dispatch was saved. */
  failed_photos?: DispatchImageData[];
}

// ============================================================================
// GRN DETAIL ENTITIES
// ============================================================================

/**
 * GRN header information for item selection
 */
export interface GRNDetailHeader {
  id: string;                  // GRN ID (gr_id)
  gr_no: string;               // GRN number
  date: string;                // ISO timestamp
  customer_name: string;
  customer_id: string;
}

/**
 * GRN item (lot) information for dispatch selection
 */
export interface GRNDetailItem {
  id: string;                  // Lot ID (gr_trl_id)
  item_id: string;             // Item master ID
  item_name: string;
  quantity: number;            // Original GRN quantity
  stock: number;               // Available stock
  package_mark: string;
  /** The item's packaging (Bag, Box, Crate ...). */
  packaging?: string;
  rack: string;
  weight: number;
  /** Whether the item tracks weight; false hides the weight (WH-605). Absent: as before. */
  track_weight?: boolean;
}

/**
 * Complete GRN detail response
 */
export interface GRNDetailResponse {
  success: boolean;
  data?: {
    grn: GRNDetailHeader;
    items: GRNDetailItem[];
  };
  error?: string;
}

// ============================================================================
// AUTOCOMPLETE ENTITIES
// ============================================================================

/**
 * GRN autocomplete search result
 */
export interface GRNAutocompleteItem {
  id: string;                  // GRN ID
  gr_no: string;               // GRN number for display
  date: string;                // Date for display
  customer_name: string;
}

/**
 * Customer autocomplete result (reused from GRN)
 */
export interface CustomerAutocompleteItem {
  id: string;
  name: string;
  address?: string;
}

/**
 * Supervisor/User autocomplete result (reused from GRN)
 */
export interface SupervisorAutocompleteItem {
  id: string;
  name: string;
  role?: string;
}

// ============================================================================
// STOCK VALIDATION
// ============================================================================

/**
 * Available stock check response
 */
export interface StockCheckResponse {
  gr_trl_id: string;
  item_name: string;
  original_qty: number;
  dispatched_qty: number;
  available_stock: number;
}

// ============================================================================
// FORM VALIDATION
// ============================================================================

/**
 * Validation result
 */
export interface ValidationResult {
  isValid: boolean;
  errors: Record<string, string>;
}

// ============================================================================
// UI HELPER TYPES
// ============================================================================

/**
 * Item form data (for Step 2 single item form)
 */
export interface ItemFormData extends Partial<DispatchItemData> {
  unique_id: string;
}

// ============================================================================
// BACKEND RESPONSE TYPES
// ============================================================================

/**
 * Backend dispatch data structure from RPC responses
 * Handles both camelCase and snake_case field variations from backend
 */
export interface BackendDispatchData {
  id: string;
  /** Migration 191 (WH-180): imported from the previous system. */
  imported?: boolean;
  dispatchId?: string;
  dispNo?: string;
  disp_no?: string;
  dispDate?: string;
  dispatchDate?: string;
  disp_date?: string;
  dispatch_date?: string;
  date?: string;
  customerId?: string;
  customer_id?: string;
  customerName?: string;
  customer_name?: string;
  supervisorId?: string;
  supervisor_id?: string;
  supervisorName?: string;
  supervisor_name?: string;
  registration?: string;
  truck_no?: string;
  note?: string | null;
  notes?: string | null;
  totalItems?: number;
  total_items?: number;
  totalQty?: number;
  total_qty?: number;
  items?: {
    itemId?: string;
    item_id?: string;
    itemName?: string;
    item_name?: string;
    dispQty?: number | string;
    disp_qty?: number | string;
    weight?: number | string;
    track_weight?: boolean;
    grNo?: string;
    gr_no?: string;
    grnItemId?: string;
    grn_item_id?: string;
    packageMark?: string;
    package_mark?: string;
    grnQty?: number | string;
    grn_qty?: number | string;
    /** The GRN the line was taken from (backend 0.7.x and newer). */
    grn_id?: string | null;
    grnId?: string | null;
    /** What the lot is counted in (Bag, Box, Crate), when the backend sends it (migration 133). */
    packaging?: string | null;
    rack?: string;
    /** The customer of the line's GRN (WH-537); an older backend sends neither. */
    grn_customer_id?: string | null;
    grn_customer_name?: string | null;
    /** Whether the caller may open this GRN (WH-551); absent on an older server (treat as openable). */
    can_open_grn?: boolean;
  }[];
  createdAt?: string;
  created_at?: string;
  updatedAt?: string;
  updated_at?: string;
}

// ============================================================================
// DATABASE ENTITIES (for reference)
// ============================================================================

/**
 * Dispatch table row structure
 */
export interface DispatchEntity {
  id: string;                  // UUID, PK
  disp_no: string;             // varchar(15), UNIQUE
  disp_date: string;           // timestamptz
  registration: string;        // varchar(30)
  customer_id: string;         // UUID, FK
  customer_name: string;       // varchar(100)
  supervisor_id: string;       // UUID, FK
  supervisor_name: string;     // varchar(100)
  note: string;                // varchar(250)
  source_order_id: string | null;
  source_order_no: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Dispatch_trl table row structure
 */
export interface DispatchItemEntity {
  id: string;                  // UUID, PK
  disp_id: string;             // UUID, FK to dispatch
  gr_trl_id: string;           // UUID, FK to goodsreceived_trl (lot reference)
  gr_id: string;               // UUID, auto-populated by RPC
  disp_qty: number;            // integer
  created_at: string;
  updated_at: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

/**
 * An empty dispatch header dated now. A function, not a constant: a constant
 * would keep the moment the app was started as the default date for every
 * later dispatch.
 */
export const createEmptyDispatchHeader = (): DispatchHeaderData => ({
  disp_no: '',
  disp_date: toLocalISODate(new Date()),
  registration: '',
  customer_id: '',
  customer_name: '',
  customer_address: '',
  customer_city: '',
  customer_mobile: '',
  supervisor_id: '',
  supervisor_name: '',
  note: '',
});

export const EMPTY_DISPATCH_ITEM: ItemFormData = {
  unique_id: '',
  grns_id: '',
  grns_gr_no: '',
  grns_date: '',
  grns_customer_name: '',
  grnItems_id: '',
  grnItems_item_id: '',
  grnItems_item_name: '',
  grnItems_quantity: 0,
  grnItems_stock: 0,
  grnItems_package_mark: '',
  grnItems_rack: '',
  grnItems_weight: 0,
  disp_quantity: 0,
  original_disp_quantity: 0,
};

// ============================================================================
// RECENT DISPATCHED ORDERS (from get_recent_dispatched_orders RPC)
// ============================================================================

/**
 * Item detail for a recently dispatched order
 */
export interface RecentDispatchedOrderItem {
  item_name: string;
  disp_qty: number;
  rack: string | null;
  package_mark: string | null;
  gr_no: string;
  weight: number;
  /** Whether the item tracks weight; false hides the weight (WH-605). Absent: as before. */
  track_weight?: boolean;
  /** What the GRN received, and the GRN's id (backend 0.7.x and newer); absent from an older backend. */
  grn_qty?: number;
  grn_id?: string | null;
  /** What the lot is counted in (Bag, Box, Crate), when the backend sends it. */
  packaging?: string | null;
}

/**
 * Single dispatch from the recent dispatched orders RPC
 */
export interface RecentDispatchedOrder {
  dispatch_id: string;
  disp_no: string;
  disp_date: string;
  customer_id: string;
  customer_name: string;
  order_id: string;
  order_no: string;
  item_count: number;
  total_qty: number;
  registration: string | null;
  created_by_name: string;
  items: RecentDispatchedOrderItem[];
}

/**
 * Response from get_recent_dispatched_orders RPC
 */
export interface RecentDispatchedOrdersResponse {
  success: boolean;
  error?: string;
  /** Set when the phone copy answered (WH-328); absent for the server's answer. */
  source?: { kind: 'copy'; asOf: string };
  data?: {
    total_count: number;
    has_more: boolean;
    dispatches: RecentDispatchedOrder[];
  };
}
