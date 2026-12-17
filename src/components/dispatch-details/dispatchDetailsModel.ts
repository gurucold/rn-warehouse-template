/**
 * The rows of the dispatch page's Items, GRNs and Invoices tables, built from the
 * get_dispatch_details answer (RpcDispatchItemDetails, checked against the live function).
 *
 * - One item row per dispatch line: two lots of the same item stay two rows.
 * - GRN groups are keyed by the GRN's id. A line without one becomes its own group, so
 *   records that cannot be told apart are never merged; it cannot be opened.
 * - Invoice rows come from the invoice each line carries (id, number, date, whole total).
 *   When those do not account for every invoice in the summary, the rows fall back to the
 *   summary's numbers with no date, amount or link, and only the summary total is shown.
 */

import type {
  RpcDispatchInvoicesSummary,
  RpcDispatchItemDetails,
} from '@/types/rpc-canonical.types';
import { sharedPackaging } from '@/utils/packagingWord';
import { otherGoodsOwner } from '@/features/dispatch/utils/lotOwnership';
import { invoiceTableFrom, type InvoiceTable } from '@/components/common/invoiceTable';

export interface DispatchItem {
  /** The dispatch line's id: stable, and unique within the dispatch. */
  id: string;
  item_name: string;
  dispatch_quantity: number;
  /** Null when the line has no GRN number. */
  grn_no: string | null;
  /** Null when the GRN has no date; never replaced by today. */
  grn_date: string | null;
  /** Null when the GRN cannot be identified; such a line is not linked. */
  grn_id: string | null;
  /** Bags received on the lot. */
  original_quantity?: number;
  /** Weight of one bag of the lot, in kg. */
  weight?: number | null;
  /** Whether the item tracks weight; false hides the weight (WH-605). Absent: as before. */
  track_weight?: boolean;
  package_mark?: string | null;
  /** What the lot is counted in (Bag, Box, Crate ...); null when the server does not say. */
  packaging?: string | null;
  /** The GRN's customer, only when it is not the dispatch's (WH-537). */
  goods_of?: string;
  /** Whether the caller may open this GRN (WH-551); absent on an older server (treat as openable). */
  can_open_grn?: boolean;
}

export interface GrnGroup {
  /** The GRN id, or `line:<line id>` for a line whose GRN has no id. */
  key: string;
  grn_id: string | null;
  grn_no: string | null;
  grn_date: string | null;
  lines: DispatchItem[];
  bags: number;
  /** What every line of the GRN is counted in, undefined (bags) when they differ. */
  packaging?: string;
  /** The GRN's customer, only when it is not the dispatch's (WH-537). */
  goods_of?: string;
  /** Whether the caller may open this GRN (WH-551); absent on an older server (treat as openable). */
  can_open_grn?: boolean;
}

export type { InvoiceRow, InvoiceTable } from '@/components/common/invoiceTable';

const text = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

const count = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const optionalNumber = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
};

/** The table rows of a dispatch's lines, in the order the server sent them (about the order of entry). */
export function mapDispatchItems(
  lines: readonly RpcDispatchItemDetails[] | null | undefined,
  unknownItem: string,
  dispatchCustomerId?: string | null
): DispatchItem[] {
  return (lines ?? []).map((line, index) => {
    const owner = otherGoodsOwner(dispatchCustomerId, line.grn_details?.customer_id, line.grn_details?.customer_name);
    return {
      id: text(line.id) ?? `line-${index}`,
      item_name: text(line.item_details?.name) ?? text(line.grn_item_details?.item_name) ?? unknownItem,
      dispatch_quantity: count(line.disp_qty),
      grn_no: text(line.grn_details?.gr_no),
      grn_date: text(line.grn_details?.date),
      grn_id: text(line.grn_details?.id) ?? text(line.grn_id),
      original_quantity: optionalNumber(line.grn_item_details?.qty),
      weight: line.grn_item_details?.weight ?? null,
      ...(typeof line.grn_item_details?.track_weight === 'boolean' ? { track_weight: line.grn_item_details.track_weight } : {}),
      package_mark: text(line.grn_item_details?.package_mark),
      packaging: text(line.grn_item_details?.packaging) ?? text(line.item_details?.packaging),
      ...(owner ? { goods_of: owner } : {}),
      ...(typeof line.grn_details?.can_open === 'boolean' ? { can_open_grn: line.grn_details.can_open } : {}),
    };
  });
}

/**
 * The source GRNs of a dispatch, each with its lines, in the order the lines came. The server
 * sends lines by id, and line ids are time-based (uuid v1), so that is about the order of entry.
 */
export function groupBySourceGrn(items: readonly DispatchItem[]): GrnGroup[] {
  const groups = new Map<string, GrnGroup>();
  for (const item of items) {
    const key = item.grn_id ?? `line:${item.id}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        grn_id: item.grn_id,
        grn_no: item.grn_no,
        grn_date: item.grn_date,
        lines: [],
        bags: 0,
        ...(item.goods_of ? { goods_of: item.goods_of } : {}),
      };
      groups.set(key, group);
    }
    group.lines.push(item);
    group.bags += item.dispatch_quantity;
  }
  return Array.from(groups.values()).map((group) => {
    const hasFalse = group.lines.some((line) => line.can_open_grn === false);
    const hasTrue = group.lines.some((line) => line.can_open_grn === true);
    return {
      ...group,
      packaging: sharedPackaging(group.lines.map((line) => line.packaging)),
      ...(hasFalse ? { can_open_grn: false } : hasTrue ? { can_open_grn: true } : {}),
    };
  });
}

export interface ItemTotals {
  bags: number;
  lines: number;
  /** Distinct source GRNs, a line without a GRN id counted on its own. */
  grns: number;
  /** What every line is counted in: MIXED_PACKAGING (units) when the lines differ, undefined (bags) with no lines. */
  packaging: string | undefined;
}

export function itemTotals(items: readonly DispatchItem[]): ItemTotals {
  return {
    bags: items.reduce((sum, item) => sum + item.dispatch_quantity, 0),
    lines: items.length,
    grns: new Set(items.map((item) => item.grn_id ?? `line:${item.id}`)).size,
    packaging: sharedPackaging(items.map((item) => item.packaging)),
  };
}

/** The invoice rows of the Invoices tab, from the invoice each line carries (common/invoiceTable). */
export function buildInvoiceTable(
  lines: readonly RpcDispatchItemDetails[] | null | undefined,
  summary: RpcDispatchInvoicesSummary | null | undefined
): InvoiceTable {
  return invoiceTableFrom(
    (lines ?? []).map((line) => ({
      invoice_id: line.invoice_details?.invoice_id,
      invoice_no: line.invoice_details?.invoice_no,
      invoice_label: line.invoice_details?.invoice_label,
      invoice_date: line.invoice_details?.invoice_date,
      total: line.invoice_details?.total,
    })),
    summary
  );
}
