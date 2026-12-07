// Invoice form types for creation and editing
import type { ServerRefusal } from '@/utils/serverRefusal';
import type { ChargingRule } from '@/features/charging/chargingRule';

// Invoiceable GRN (available for invoice creation)
export interface InvoiceableGrn {
  id: string;
  gr_no: string;
  date: string;
  customer_id: string;
  customer_name: string;
  sender_name: string;
  supervisor_name: string;
  total_dispatched_qty: number;
  has_uninvoiced_items: boolean;
}

// Invoice header data (form state)
export interface InvoiceHeaderData {
  inv_date: string; // ISO date string
  inv_fin_year: string; // e.g., '2025-26'
  inv_no: number;
  /** The number was typed by the user (client only, never sent). A typed number is never replaced by the server's suggestion. */
  inv_no_typed?: boolean;
  /** The prefix in front of the number (WH-139): the suggestion's for a new invoice, the saved one for an edit. Client only, never sent. '' or absent: none. */
  inv_prefix?: string;
  customer_id: string;
  customer_name: string;
  gr_id: string;
  gr_no: string;
  /** Whether the GRN is priced ONE_TIME. Shown, not chosen: the server decides from the GRN. */
  one_time_charge: boolean;
  discount: number;
  /** Why the discount was given; the server requires it from staff when the discount changes. */
  discount_reason?: string;
  /** Discount stored on the server when an existing invoice was loaded (client only, never sent). */
  saved_discount?: number;
  /** Reason stored with that discount (client only, never sent). Set only while an existing invoice is edited. */
  saved_discount_reason?: string;
  /** The reason field was typed in during this edit (client only, never sent). Typed text is never cleared by the app. */
  discount_reason_edited?: boolean;
  /**
   * Why a line has a storage charge of 0; the server requires it from staff when a line has one.
   * An invoice being edited starts with the stored reason. Only the person changes this text: the app never clears it.
   */
  zero_charge_reason?: string;
  /**
   * The charging rule the figures were made under (WH-137): the facility's rule for a new invoice, as the preview answered it
   * and as the save sends it back (`charging`); the invoice's own stored rule for an edit. Absent on a backend before migration 164.
   */
  charging?: ChargingRule;
  /**
   * WH-511: how many of the GRN's dispatches not billed yet went to another customer; the server leaves their lines out of
   * the form (`other_customer_dispatches` of the preview). Client only, never sent. Absent: none, or a server that does not say.
   */
  other_customer_dispatches?: number;
  labour: number; // Calculated sum
  tax_amount: number; // Calculated sum
  total: number; // Calculated grand total
}

// Invoice item data loaded from GRN/Dispatch
export interface InvoiceItemData {
  // Unique identifier for this item in the form
  temp_id: string; // Used for React keys and tracking edits

  // Dispatch item reference (required for RPC)
  disp_trl_id: string; // Dispatch item ID

  // GRN item reference (required for RPC - goodsreceived_trl.id)
  grn_item_id: string;

  // Item details (from dispatch/GRN)
  item_id: string; // Catalog item ID (from items table)
  item_name: string;
  qty: number; // Dispatch quantity
  grn_original_qty: number; // Original GRN quantity for this item
  package_mark: string;
  rack: string;
  weight: number;
  /** What the lot is counted in (Bag, Box, Crate); missing on a server that does not send it (read as bags). */
  packaging?: string | null;

  // Dispatch details
  dispatch_id: string;
  dispatch_no: string;
  dispatch_date: string;

  // GRN details
  grn_id: string;
  grn_no: string;
  grn_date: string;

  /**
   * The line's GRN is priced ONE_TIME: storage is charged once per unit, with
   * no duration and no labour. Set from the GRN by the server's data; the
   * amounts below follow it.
   */
  one_time?: boolean;

  // Pricing fields (editable)
  duration: number; // Months
  no_of_days: number; // Days
  charge: number; // ₹ per unit per duration
  labour_rate: number; // ₹ per unit
  tax: number; // Percentage (e.g., 18 for 18%)

  /**
   * The storage the server worked out for this line (`storage_amount`, WH-137) with the charge, duration and days it was
   * worked out from. The app shows it while the line still has all three; once any of them changes (a typed rate, the
   * server's own durations after TOTAL_CHANGED) the figure is stale and storage is worked out again. `by_days` is set when
   * the rule charges by the day, where storage is rate x quantity x the line's days (never below `minimum_days`, the rule's
   * minimum in days, or 1) / 30, not rate x quantity x the rounded months. Absent on a backend before migration 164.
   */
  server_storage?: {
    amount: number;
    charge: number;
    duration: number;
    no_of_days: number;
    by_days: boolean;
    minimum_days: number;
  };

  // Calculated fields (read-only)
  amount: number; // qty × charge × duration
  labour_amount: number; // qty × labourRate
  tax_amount: number; // (amount + labourAmount) × (tax/100)
  item_total: number; // amount + labourAmount + taxAmount
}

// Grouped invoice items for display (grouped by GRN line item / grnItems_id)
export interface GroupedInvoiceItems {
  item_id: string;           // grnItems_id - Unique ID for this GRN line item
  item_name: string;         // grnItems_itemName - Item name (e.g., "Gur")
  package_mark: string;      // grnItems_packageMark - Package marking to differentiate items
  /**
   * grnItems_weight of the group's lines: the weight of one bag, box or crate in kg (not a
   * total), which picks the price band of a line. A group is an item and a mark, not a lot, so
   * its lots can weigh differently: every distinct weight, lightest first. A line without a
   * weight adds none; the list is empty when no line has one.
   */
  weights_each: number[];
  gr_quantity: number;       // grnItems_originalQty - Total quantity in GRN for this item
  total_dispatched: number;  // grnItems_totalDispatched - Total dispatched quantity
  rack: string;             // grnItems_rack - Storage rack location
  dispatches: {
    dispatch_no: string;
    dispatch_id: string;
    dispatch_date: string;
    items: InvoiceItemData[];
  }[];
}

// Edited item values (tracked separately for form control)
export interface EditedItemValues {
  duration?: number;
  no_of_days?: number;
  charge?: number;
  labour_rate?: number;
  tax?: number;
}

/**
 * Rates typed in the group fields of the items step. A field that is not there
 * was not typed for the group: its lines keep the rate each of them has.
 */
export type GroupRates = Partial<{ charge: number; labour_rate: number; tax: number }>;

// Form state for Redux
export interface InvoiceFormState {
  // IDs
  invoice_id: string | null;
  selected_gr_id: string | null;

  /**
   * Edit only: the invoice's `updated_at` as it was read with the invoice (`get_invoice_detail`, backend migration 121),
   * unchanged. It goes back with the update as `expected_updated_at`, so the server refuses a save over a change
   * someone else made meanwhile (owner decision D1). null: none was read (a new invoice, or a server before 121).
   */
  loadedUpdatedAt: string | null;

  // Form data
  header: InvoiceHeaderData;
  items: InvoiceItemData[];
  editedItems: Record<string, EditedItemValues>; // temp_id -> edited values

  // Bulk edit and override tracking
  itemOverrides: Record<string, string[]>; // temp_id -> array of overridden field names
  bulkPricing: Record<string, GroupRates>; // group key (item_id:::package_mark) -> the rates applied to the group

  // UI state
  currentStep: number;
  is_loading: boolean;
  is_saving: boolean;
  is_loading_items: boolean;

  // Error state for displaying save/load failures to user
  error: string | null;

  // Validation
  validationErrors: Record<string, string>;
}

// RPC payload types

export interface CreateInvoicePayload {
  header: {
    customer_id: string;
    customer_name: string;
    gr_id: string;
    gr_no: string;
    inv_no: number;
    inv_fin_year: number; // Convert from string to number
    inv_date: string; // ISO date string
    discount: number;
    discount_reason?: string | null;
    /** Sent to the server only when a line has a charge of 0. */
    zero_charge_reason?: string | null;
    labour: number;
    tax_amount: number;
    total: number;
    one_time_charge: boolean;
    /**
     * Edit only (D1): the `updated_at` the form was loaded with, sent as `expected_updated_at`. Left out of the
     * request when the app holds none. Part of the captured payload, so a resend after a lost answer is identical.
     */
    expected_updated_at?: string | null;
    /**
     * The total the person confirmed in the save question (D18), sent as `expected_total`: the server refuses
     * the save when its own total differs by more than 1. Left out of the request when not given.
     */
    expected_total?: number;
    /** The charging rule the form showed (WH-137), sent as `charging`: the server refuses the save when the facility's rule is another now. */
    charging?: ChargingRule;
  };
  items: {
    disp_trl_id: string;
    grn_item_id: string; // GRN item ID (goodsreceived_trl.id) - required by backend
    qty: number;
    charge: number;
    labour_rate: number;
    tax: number;
    duration: number;
    no_of_days: number;
    /**
     * The figures the rates lookup gave this line when the form read it (D12). Sent so the server can refuse the save when
     * a looked-up rate changed since (RATES_CHANGED). Absent for a line that was not looked up (an invoice being edited).
     */
    looked_up?: { charge: number; labour_rate: number; tax: number };
    /** The fields of this line the person typed (not looked up): the server does not compare those. */
    typed?: ('charge' | 'labour_rate' | 'tax')[];
  }[];
}

/** One document of a save (migration 173, WH-151): a save makes one, or two (a tax invoice and a bill of supply). All the server's. */
export interface SavedInvoiceDocument {
  invoice_id: string;
  inv_no: number;
  /** The full number ("SRT/12", migration 175, WH-139); absent on an older server: the digits. */
  invoice_label?: string;
  inv_fin_year?: number | string;
  doc_type: string;
  total: number | null;
}

export interface SavedInvoiceData {
  invoice_id: string;
  invoice_no: number;
  /** The full number the server answered with ("SRT/12"); absent: the digits. */
  invoice_label?: string;
  fin_year: string;
  customer_name: string;
  /** The total the server stored. null when it could not be read back after the save. */
  total: number | null;
  /** The total the form showed before saving, to say so when the stored one differs. */
  estimated_total?: number;
  /** WH-151: the document type the server made (absent on an older backend). */
  doc_type?: string;
  /** WH-151: every document the save made, in number order; two for a tax invoice with a bill of supply. */
  documents?: SavedInvoiceDocument[];
}

// Response types

export interface NextInvoiceNumberResponse {
  success: boolean;
  data: {
    next_invoice_number: number;
    /** The prefix of that financial year's invoices (migration 175); '' or absent: none. */
    prefix?: string;
    financial_year: string;
  };
  message?: string;
}

export interface InvoiceableGrnsResponse {
  success: boolean;
  data: InvoiceableGrn[];
  message?: string;
}

export interface InvoiceFormDataResponse {
  success: boolean;
  data: {
    header: Partial<InvoiceHeaderData> | InvoiceHeaderData;
    items: InvoiceItemData[];
    /** Edit only: the invoice's `updated_at` as the server sent it (D1); absent from a server before migration 121. */
    updated_at?: string;
  };
  message?: string;
  /** Set when the server refused the GRN itself: not fully dispatched, or already invoiced. */
  code?: 'not_invoiceable' | 'cancelled';
}

export interface CreateInvoiceResponse {
  success: boolean;
  data: {
    invoice_id: string;
    invoice_no: number;
    /** The full number the server answered with ("SRT/12", migration 175); absent on an older server. */
    invoice_label?: string;
    /** The total the server computed and stored; null when it could not be read back. */
    total?: number | null;
    /** WH-151: the document type the server made. */
    doc_type?: string;
    /** WH-151: every document of the save (two for a mixed save to a customer with a GSTIN). */
    documents?: SavedInvoiceDocument[];
  };
  message?: string;
  /**
   * The save was refused because the invoice number is taken (the number that was refused). `second`: the save makes two
   * documents and it is the SECOND number (the one after the number sent) that is used (WH-151).
   */
  numberTaken?: { number: number; second?: boolean };
  /**
   * The request may have reached the server, but no answer came back (owner rule D22). `sentAt` is when it was sent
   * (ms since 1970): the caller waits for the connection and for the server, then asks what became of the request.
   */
  lostAnswer?: { sentAt: number };
  /**
   * The save was sent again after a lost answer and refused for the number twice, with a check that found nothing in
   * between: the first send may have saved the invoice (`numberTaken` holds the number). No next number is offered.
   */
  numberMaybeSaved?: boolean;
  /**
   * The server refused the save for a reason the screen acts on by name (wave B): STALE_RECORD (D1), GRN_HAS_STOCK (D9)
   * or TOTAL_CHANGED (D18). `message` is then only a fallback: the screen words it in the app's language from the fields.
   */
  refusal?: ServerRefusal;
}
