/**
 * The lines of a saved invoice as the details screen shows them.
 *
 * `get_invoice_data` has every line with its rates, dispatch and GRN item;
 * `get_invoice_items_detailed` has the amounts the server computed for each
 * line (backend migration 41: the same way the invoice total is computed).
 * The two are joined by invoice line id so the screen shows the server's
 * amounts and does not work them out a second time.
 */
import type { InvoiceDetailsResponse, InvoiceItem, InvoiceItemDetailed } from '@/services/invoice-service';
import type { InvoiceLineItem } from '@/components/invoice-details/InvoiceLineItemsTab';
import { t as tr } from '@/i18n';

type InvoiceHeader = NonNullable<InvoiceDetailsResponse['data']>['header'];

const isOneTime = (pricingMode: unknown): boolean => typeof pricingMode === 'string' && pricingMode.toUpperCase() === 'ONE_TIME';

/** The first of the texts that is there and not empty. */
const filled = (...texts: (string | null | undefined)[]): string | undefined =>
  texts.find((text): text is string => typeof text === 'string' && text !== '');

export function buildInvoiceLineItems(
  invoice: InvoiceHeader,
  invoiceItems: InvoiceItem[] | null | undefined,
  detailedItems: InvoiceItemDetailed[]
): InvoiceLineItem[] {
  if (invoiceItems && invoiceItems.length > 0) {
    const serverLines = new Map(detailedItems.map((line) => [line.id, line]));

    return invoiceItems.map((item: InvoiceItem) => {
      const catalog = item.catalog || {};
      const grnItem = item.grn_item || {};
      const dispatch = item.dispatch || {};
      const serverLine = serverLines.get(item.item_id);
      // A cancelled invoice's line emptied before the copy was kept has no figures to show (WH-77).
      const unrecorded = item.details_available === false;

      return {
        id: item.item_id,
        unrecorded,
        item_name:
          item.details_available === false
            ? tr('invoice.details.detailsNotAvailable')
            : catalog.name || grnItem.name || tr('invoice.details.unknownItem'),
        duration: (item.duration || 1).toString(),
        no_of_days: item.no_of_days || 0,
        charge: item.charge || 0,
        tax: item.tax || 0,
        // The server's amounts for the line, when they loaded
        server_tax_amount: serverLine?.taxAmount,
        server_total_amount: serverLine?.totalAmount,
        server_storage_amount: item.storage_amount === null || item.storage_amount === undefined || item.storage_amount === '' || !Number.isFinite(Number(item.storage_amount)) ? undefined : Number(item.storage_amount),
        // How the GRN is priced decides how a line is charged
        one_time: isOneTime(grnItem.pricing_mode),
        // Some deployed get_invoice_data variants omit grn.id, but every
        // invoice line carries the authoritative GRN UUID on its dispatch.
        grn_id: filled(invoice.grn?.id, dispatch.gr_id, grnItem.gr_id) ?? '',
        gr_no: invoice.gr_no || invoice.grn?.number || '',
        // GRN Item ID for grouping
        grn_item_id: grnItem.id || '',
        // Dispatch details - now directly on dispatch object from updated RPC
        dispatch_id: dispatch.disp_id || '',
        // `can_open`: whether this account may open the dispatch (WH-545). Fall back to `get_invoice_items_detailed` if absent.
        dispatch_can_open: item.dispatch?.can_open ?? serverLine?.dispatchCanOpen,
        dispatch_no: filled(dispatch.disp_no), // e.g., "I2660"
        dispatch_date: dispatch.disp_date,
        dispatch_qty: dispatch.quantity || 0,
        // Storage details
        package_mark: grnItem.package_mark || '',
        rack: grnItem.rack || '',
        grn_quantity: grnItem.original_quantity || 0,
        grn_date: invoice.grn?.date || '',
        weight: grnItem.weight || 0,
        ...(typeof (grnItem.track_weight ?? serverLine?.trackWeight) === 'boolean' ? { track_weight: grnItem.track_weight ?? serverLine?.trackWeight } : {}),
        // The lot's own word (blank reads bag, as on the items step and on the server); the catalog's only when there is no lot.
        packaging: item.grn_item ? grnItem.packaging || '' : catalog.packaging || '',
        // Rates for grouping calculations
        labour_rate: item.labour_rate || 0,
        charge_per_unit: item.charge || 0,
      };
    });
  }

  return detailedItems.map((item) => ({
    id: item.id,
    item_name: item.itemName || tr('invoice.details.unknownItem'),
    duration: item.duration,
    no_of_days: item.noOfDays,
    charge: item.charge || 0,
    tax: item.tax || 0,
    server_tax_amount: item.taxAmount,
    server_total_amount: item.totalAmount,
    one_time: isOneTime(invoice.grn?.pricing_mode),
    grn_id: invoice.grn?.id || '',
    gr_no: item.grNo,
    // GRN Item ID for grouping (the dispatch keeps lines apart when it is not known)
    grn_item_id: filled(item.grnItemId, item.dispatchId) ?? item.id,
    // Dispatch details
    dispatch_id: item.dispatchId,
    dispatch_can_open: item.dispatchCanOpen,
    dispatch_no: item.dispatchNo,
    dispatch_date: item.dispatchDate,
    dispatch_qty: item.dispatchQty,
    // Storage details
    package_mark: item.packageMark,
    rack: item.rack,
    grn_quantity: item.grnQuantity,
    grn_date: undefined,
    weight: item.weight,
    ...(item.trackWeight === undefined ? {} : { track_weight: item.trackWeight }),
    packaging: item.packaging,
    // Rates
    labour_rate: item.labourRate ?? 0,
    charge_per_unit: item.charge ?? 0,
  }));
}

/**
 * The dispatches an invoice bills, for the "related documents" list: opened
 * by dispatch id, labelled with the dispatch number, each once. A dispatch
 * whose id is not known is left out, because the number cannot open it. One
 * this account may not open is listed as `closed`.
 */
export function relatedDispatchDocuments(
  lines: Pick<InvoiceLineItem, 'dispatch_id' | 'dispatch_no' | 'dispatch_date' | 'dispatch_can_open'>[]
): { id: string; number: string; date?: string; closed?: boolean; type: 'dispatch' }[] {
  const byId = new Map<string, { number: string; date?: string; closed?: boolean }>();
  lines.forEach((line) => {
    if (line.dispatch_id && line.dispatch_no && !byId.has(line.dispatch_id)) {
      byId.set(line.dispatch_id, {
        number: String(line.dispatch_no),
        date: line.dispatch_date,
        ...(line.dispatch_can_open === false ? { closed: true } : {}),
      });
    }
  });
  return Array.from(byId, ([id, found]) => ({ id, ...found, type: 'dispatch' as const }));
}

/**
 * What makes lines one item (one row of the Line items table): the GRN item.
 * Without its id there is no telling whether two lines belong together (two
 * lots can share a name and a received quantity), so such a line stays alone.
 */
export const invoiceItemKey = ({ id, grn_item_id }: Pick<InvoiceLineItem, 'id' | 'grn_item_id'>): string =>
  grn_item_id !== undefined && grn_item_id !== '' ? grn_item_id : `line:${id}`;

/** The items an invoice bills: the rows of the Line items table, not its dispatch lines. */
export const countInvoiceItems = (lines: Pick<InvoiceLineItem, 'id' | 'grn_item_id'>[]): number =>
  new Set(lines.map(invoiceItemKey)).size;
