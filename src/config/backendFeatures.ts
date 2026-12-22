/**
 * What the facility's backend release can do, told by the release itself and not guessed from a failed call.
 *
 * `get-public-config` publishes `backendRelease` (the release tag) and `schemaHead` (the file name of the newest
 * applied migration, such as `00000000000126_sessions_and_source_limits`). This module keeps them per server, in
 * memory, from the same places that keep the facility's capabilities (operatorBootstrap.ts, openFacility.ts), and
 * answers one question: does this backend have a feature the app can also do without?
 *
 * The table below is the whole of it: a feature, and the migration that introduced it. A backend whose newest
 * migration is lower is older, and the app leaves the feature out on purpose and says nothing. A backend that
 * does not say (no `schemaHead`: a release from before the field existed, or a source archive) is treated as OLDER:
 * `schemaHead` exists only from the release that also contains every migration in the table, so a backend without it
 * can only be an earlier one, and it keeps working exactly as it did before the table existed (the app leaves the
 * feature out and the call falls back silently). The cost is that such a backend loses a check it may have; the
 * alternative, treating unknown as current, would stop order-line edits on every facility not yet upgraded.
 */
import { getActiveOperatorServer } from './operatorServer';

interface ServerIdentity {
  origin: string;
  instanceId: string;
}
export interface BackendRelease {
  backendRelease: string | null;
  schemaHead: string | null;
}

/** Features the app can do without, and the number of the migration that introduced each. */
export const INTRODUCED_BY_MIGRATION = {
  /** `p_expected_updated_at` on update_order_item_quantity and remove_item_from_order (owner decision D1). */
  orderLineVersion: 121,
  /** `suggest_document_number`, `get_document_numbering` and `set_document_numbering`, and the `NUMBER_FORMAT` refusal (WS-8). */
  documentNumbering: 127,
  /** `get_rack_presets` and `set_rack_presets`: the facility's Floor and Chamber buttons for a rack. */
  rackPresets: 131,
  /** `get_charging_rule` and `set_charging_rule`, the invoice's stored rule, `charging` and `storage_amount` in the preview and the readers (WH-137). */
  chargingRule: 164,
  /** The setting `invoice_as_goods_leave`, `invoice_state` on GRN lists and details, several invoices per GRN (WH-138). */
  invoiceAsGoodsLeave: 165,
  /** `set_record_payments`, `record_payment`, `update_payment`, `delete_payment`, paid and due figures on invoices (WH-143). */
  recordPayments: 172,
  /** `p_filters.invoiced` (true, false or 'partly_invoiced') on `get_all_grn_items`: the GRN list's Invoicing filter (WH-138). */
  grnInvoiceFilter: 202,
  /** `get_gst_details`, `set_gst_details`, `set_item_gst_treatment`, `preview_invoice_documents`, `delete_invoice_pair`, the document type on invoices and `p_doc_type` on the list (WH-151). */
  gstDocuments: 173,
  /** `can_create_invoice` in get_grn_details' invoice summary, and invoicing goods as they leave on by default (WH-162). */
  grnCreateInvoice: 174,
  /** The optional invoice number prefix: `prefix` in the invoice rule, `invoice_label` and `inv_prefix` in the reads (WH-139). */
  invoicePrefix: 175,
  /** Staff may call `create_item` (a name and a packaging word, no rate): the Add item row of the GRN Items step for a staff account (WH-42). */
  staffAddItem: 145,
  /** `delete_invoice` takes the version token and deletes a live or a cancelled invoice: the Delete invoice button (WH-43). */
  deleteInvoice: 146,
  /** `make_pairing_code`: "Make sign-in code" on a user's page (WH-146, WH-176). */
  makePairingCode: 170,
  /** `get_customer_statement`, `get_customer_dues` and generate-statement-pdf: the customer statement and the dues list (WH-155). */
  customerStatement: 176,
  /** `get_temperature_report`, `get_sensor_report_devices` and generate-temperature-report-pdf (WH-157). */
  temperatureReport: 187,
  /** `submit_connection_notes` and `get_connection_history`: the connection history of the phones (WH-177). */
  connectionHistory: 188,
  /** `imported` on the GRN, dispatch and invoice reads, the IMPORTED_READ_ONLY refusal, and PDFs asked for by `id` (WH-180). */
  importedDocuments: 191,
  /** `get_accountant_pack`, with generate-accountant-pack: the accountant pack of a period (WH-158; 203 added the ledger names). */
  accountantPack: 204,
  /** `can_make_bills`, the GST_DETAILS_REQUIRED refusal of a new bill and `bills_allowed` in get_gst_details (WH-205; 206 is the number the migration takes at assembly). */
  billsNeedGst: 206,
  /** `set_lot_rack_and_mark`: the quick change of a lot's rack and mark (WH-302; migration 226, topic "lot rack and mark change"). */
  lotQuickChange: 226,
  /** `apply_grn_changes`, the replaced entries and the feed entity `grn_replacements` (WH-303, migrations 232-233 on the assembly batch; 233 is the one that has the function and the feed entity). */
  grnFieldChanges: 233,
  /** A new GRN or dispatch saved with no connection and numbered when sent: `p_issue_number`, `p_recorded_at`, the permanent request ID, the refusal codes (WH-161; topics "number issued at save", "recorded time on offline records", "permanent request ID on offline records", "refusal codes for offline sends"; provisional number: the last of the four, written at assembly, BATCH.md). */
  offlineNewRecords: 230,
  /** The holding list for refused items: `hold_items`, `get_held_items`, `get_held_item`, `decide_held_item`, `mark_held_item_seen`, the `held_items` feed entity at format 5 (WH-304; topics "held items store", "hold held items", "holding list reads and decisions", "sync held items"; migrations 234 to 237, the last gives the number). */
  holdingList: 237,
  /** The phone copy for customer accounts: feed format 7, the account's customers without deleted ones (WH-306; topic "customer account copy", number written at assembly). */
  customerCopy: 239,
  /** `mark_grn_photo_missing` and `photos_missing` on the GRN's details and copy row: a saved GRN says a photo taken with it could not be sent (WH-385; topic "grn missing photos", the number is corrected at assembly). */
  grnPhotoMissing: 245,
  /** `p_device_name` on `hold_items` and `device_name` on the held-item reads: the phone's own name (WH-410; topic "held item phone name"; 246 is a placeholder, the number is written at assembly). */
  heldDeviceName: 246,
  /** `device_name` in the sign-in bodies, `set_session_device_name` and `device_name` in `list_user_sessions`: the phone's own name on its session (WH-411; topic "session device name"; 248 is a placeholder, the number is written at assembly). */
  sessionDeviceName: 248,
  /** `waiting_since` and `short_items` on each row of `get_orders_list`, live stock, and warehouse roles sorted longest-waiting first (WH-440; topic "orders list waiting and live stock"; 249 is a placeholder, the number is written at assembly). */
  ordersWaitingStock: 249,
  /** `get_recent_vehicles`: the customer's last five different vehicle registrations from their own dispatches (WH-444; topic "recent vehicles of a customer"; 250 is a placeholder, the number is written at assembly). */
  recentVehicles: 250,
  /** `list_own_sessions`: every person can see and sign out their own signed-in phones (WH-432; topic "own sessions list"; 251 is a placeholder, the number is written at assembly). */
  ownSessions: 251,
  /** `p_after_reload` on `get_sync_changes` after first load or a staged reload: closes GRN-family rows across `get_sync_page` snapshots (WH-418; topic "sync grn atomic closure"; 252 is a placeholder, the number is written at assembly). */
  syncAfterReload: 252,
  /** `items.track_weight`, `p_track_weight` on `create_item`/`update_item`, and `track_weight` in item/rate RPCs (WH-605; topic "migration: item track weight"). */
  itemTrackWeight: 278,
  /** Staff may call `create_customer`: "Add new customer" on the GRN's customer sheets and the Add customer form for a staff account (WH-643; topic "staff add customer"). */
  staffAddCustomer: 280,
  /** `search_similar_customers`: up to five customers with similar names when a customer picker finds no match (WH-647; topic "similar customer names"). */
  similarCustomerNames: 281,
  /** `search_grn_names`: close names when the GRN list's search finds nothing, and the names offered while typing (WH-652; topic "smart_search"). */
  smartSearch: 283,
  /** `p_kind` on `search_grn_names`: customer names only, for the Invoices search (WH-671; topic "search_names_by_kind"). */
  searchNamesByKind: 285,
  /** `p_expected_customer_id` on `record_payment` (WH-775; topic "payment_for_the_customer_shown"). No number yet: 9999 keeps the parameter from every server, the number is written at assembly. */
  paymentCustomer: 9999,
} as const;
export type BackendFeature = keyof typeof INTRODUCED_BY_MIGRATION;

/**
 * The oldest backend this app works with: its newest applied migration (`schemaHead`). 287 (WH-693, topic
 * "grn_number_clash_notice": `p_keeps_draft`, the clash notice, the GRN numbering rule on a staff phone): a new GRN saved on
 * the phone keeps the number shown at Save, with no fallback for an older server. A backend below it gets the "server needs
 * an update" screen. A backend that does not say (no `schemaHead`) is never blocked: the check is only for a backend that
 * says it is older, unlike the feature table above, which counts a silent backend as older (it then has no offline new
 * records at all).
 */
export const MIN_BACKEND_MIGRATION = 287;

/** The migration number of a backend that says it is below the floor; null when it is at or above it, or does not say. */
export function backendBelowFloor(schemaHead: string | null | undefined): number | null {
  const head = migrationNumber(schemaHead);
  return head !== null && head < MIN_BACKEND_MIGRATION ? head : null;
}

const byServer = new Map<string, BackendRelease>();
const keyOf = (server: ServerIdentity): string => `${server.origin}|${server.instanceId}`;

const nameOrNull = (value: unknown): string | null =>
  typeof value === 'string' && /^[A-Za-z0-9_.+-]{1,100}$/.test(value) ? value : null;

/** The number a migration file name starts with (`00000000000126_x` is 126), or null when it has none. */
export function migrationNumber(schemaHead: string | null | undefined): number | null {
  const digits = /^(\d+)_/.exec(schemaHead ?? '')?.[1];
  return digits === undefined ? null : Number(digits);
}

/** Records what a server's public config says about its release. Anything but a plain name is taken as absent. */
export function setFacilityRelease(server: ServerIdentity, config: { backendRelease?: unknown; schemaHead?: unknown }): void {
  byServer.set(keyOf(server), { backendRelease: nameOrNull(config.backendRelease), schemaHead: nameOrNull(config.schemaHead) });
}

/** The active server's release as last told; both null when nothing is known for it. */
export function getFacilityRelease(): BackendRelease {
  const active = getActiveOperatorServer();
  return (active ? byServer.get(keyOf(active)) : undefined) ?? { backendRelease: null, schemaHead: null };
}

/**
 * True only when the active server's release says it has the feature. A server that has not said (nothing recorded,
 * no `schemaHead`) counts as older (see the top of this file).
 */
export function backendHasFeature(feature: BackendFeature): boolean {
  const head = migrationNumber(getFacilityRelease().schemaHead);
  return head !== null && head >= INTRODUCED_BY_MIGRATION[feature];
}

/** Tests only. */
export function resetFacilityRelease(): void {
  byServer.clear();
}
