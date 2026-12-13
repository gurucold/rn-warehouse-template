/**
 * A held edit of a GRN in the Edit GRN form (WH-304 slice A-4 for `grnEdit`; contract product/tech/app-offline-holding-list.md 5.2,
 * 11.4; edit body product/tech/app-offline-edit-grn.md 3.2). Correct is an online, manager action: the GRN is read from the server,
 * the held changes are put on top so the form shows what the recorder meant, and what the server holds now stays the baseline the
 * corrected body is compared with. Its Save is `decide_held_item` with that body.
 */
import { loadGRNData as loadServerGrn } from '@/features/grn/services/grnFormService';
import { stockFollowingQuantity } from '@/features/grn/offline-edit/belowDispatched';
import { diffGrnEdit, isGrnEditBody, type GrnEditBody, type Named } from '@/features/grn/offline-edit/grnEditChanges';
import type { GrnRate } from '@/features/grn/rates/types';
import type { GRNHeaderData, GRNInvoiceRef, GRNItemData, GRNLoadedBaseline } from '@/store/slices/grnFormSlice';
import { getHeldItem, type HeldItemDetail } from './holdingApi';

/** What the server's read of the GRN gives the edit form (rates, invoice and the version token as that read answers them). */
interface ServerGrn {
  header: GRNHeaderData;
  items: GRNItemData[];
  grnRates: GrnRate[];
  grnInvoiced: boolean;
  grnImported: boolean;
  updatedAt?: string | null;
  invoice?: GRNInvoiceRef | null;
  firstDispatchDate?: string | null;
  customerLocked?: boolean;
  cancelledInvoiceCount?: number;
}

export type LoadedHeldGrnEdit =
  | {
      kind: 'loaded';
      item: HeldItemDetail;
      held: GrnEditBody;
      /** What the server holds now, as the edit form reads it. */
      server: ServerGrn;
      /** The server's header and lines with the held changes on top: what the form opens with. */
      header: GRNHeaderData;
      items: GRNItemData[];
      /** The server's values without photos and locks: what the corrected body is compared with. */
      baseline: GRNLoadedBaseline;
    }
  | { kind: 'unavailable' }
  /** The GRN could not be read; the message is the read's own. */
  | { kind: 'failed'; message: string };

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const numberOf = (value: unknown, otherwise: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : otherwise);
const namedOf = (value: unknown): Named | null =>
  typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string'
    ? { id: (value as Named).id, name: textOf((value as { name?: unknown }).name) }
    : null;

/** What the server's read says locks the header of the GRN. */
type HeaderLocks = Pick<ServerGrn, 'invoice' | 'grnInvoiced' | 'firstDispatchDate' | 'customerLocked' | 'cancelledInvoiceCount'>;

/**
 * The server's header with the held header changes written into it. A held change the server's lock now refuses is left out, where the
 * form could not put the server's value back.
 */
function applyHeader(body: GrnEditBody, header: GRNHeaderData, items: GRNItemData[], locks: Partial<HeaderLocks>): GRNHeaderData {
  const next: GRNHeaderData = { ...header };
  const changes = body.header ?? {};
  // WH-571 / WH-572: an invoiced GRN (live invoice or gr.invoiced) keeps its date (GRN_DATE_LOCKED), and the form locks the date then: the server's date shows and is not sent.
  const dateLocked = !!locks.invoice || locks.grnInvoiced === true;
  if (changes.date && !dateLocked) next.date = textOf(changes.date.to) || next.date;
  // WH-571 / WH-572: a GRN with dispatches (even deleted), invoices (even cancelled or deleted) or non-deleted order lines keeps its
  // customer (GRN_CUSTOMER_LOCKED). The form's customer picker also sets the sender and lists no deactivated customer, so the server's
  // customer could not always be put back: it shows and is not sent.
  const customerLocked =
    locks.customerLocked === true ||
    (locks.cancelledInvoiceCount ?? 0) > 0 ||
    !!locks.invoice ||
    locks.grnInvoiced === true ||
    !!locks.firstDispatchDate ||
    items.some(line => line.locks?.dispatched === true || line.locks?.onOrder === true || line.locks?.invoiced === true);
  if (changes.customer_id && !customerLocked) {
    const named = namedOf(changes.customer_id.to);
    next.customer_id = named?.id ?? '';
    next.customer_name = named?.name ?? '';
  }
  // WH-571 / WH-572: choosing the customer also sets the sender, so a sender held with a customer change that is actually dropped
  // (because it differs from the server's customer on a locked GRN) goes with it (the server's shows). When the held customer already
  // equals the server's, the server accepts the sender.
  const senderDropped =
    !!changes.customer_id && customerLocked && namedOf(changes.customer_id.to)?.id !== header.customer_id;
  if (changes.sender && !senderDropped) {
    const named = namedOf(changes.sender.to);
    next.sender_id = named?.id ?? '';
    next.sender_name = named?.name ?? '';
  }
  if (changes.supervisor) {
    const named = namedOf(changes.supervisor.to);
    next.supervisor_id = named?.id ?? '';
    next.supervisor_name = named?.name ?? '';
  }
  if (changes.registration) next.registration = textOf(changes.registration.to);
  if (changes.note) next.note = textOf(changes.note.to);
  if (changes.leon) next.leon = changes.leon.to === true;
  if (changes.pricing_mode) next.pricing_mode = changes.pricing_mode.to === 'ONE_TIME' ? 'ONE_TIME' : 'MONTHLY';
  return next;
}

/**
 * The server's lines with the held changes: lot fields written in, removed lines dropped, added lines appended. A held change the
 * server's lock now refuses is left out.
 */
function applyLines(body: GrnEditBody, lines: GRNItemData[]): GRNItemData[] {
  const removed = new Set((body.linesRemoved ?? []).map(line => line.lotId));
  const kept = lines
    // WH-570: a lot dispatched or moved before, or on an order, can't be removed (LINE_DISPATCHED_BEFORE, LINE_ON_ORDER): it stays.
    .filter(line => !removed.has(line.grn_trl_id) || line.locks?.hasHistory === true || line.locks?.onOrder === true)
    .map((line): GRNItemData => {
      const changes = body.lots?.[line.grn_trl_id];
      if (!changes) return line;
      const next: GRNItemData = { ...line };
      // WH-566: a lot now on an invoice keeps its item, packing, quantity and weight (the server refuses a change to any of them,
      // LOT_INVOICED): the form shows and sends the server's values there, so the other held changes can still be accepted.
      const invoiced = line.locks?.invoiced === true;
      // WH-570: a dispatched lot keeps its item and packing too (LOT_DISPATCHED); its quantity and weight stay open.
      const itemLocked = invoiced || line.locks?.dispatched === true;
      if (changes.item && !itemLocked) {
        const named = namedOf(changes.item.to);
        if (named) {
          next.item_table_id = named.id;
          next.item_name = named.name;
        }
      }
      if (changes.packaging && !itemLocked) next.packaging = textOf(changes.packaging.to);
      // WH-566: the held quantity is what is being corrected, so a dispatched lot does not lock it here (the form keeps the floor).
      if (changes.qty && !invoiced) {
        next.qty = numberOf(changes.qty.to, line.qty);
        // The stock follows the held quantity (what has left stays gone), so a quantity below the server's stock passes the form's
        // stock check. Without lock data what has left is the server's quantity less its stock.
        next.stock = line.locks
          ? stockFollowingQuantity(line.grn_trl_id, next.qty, line.locks)
          : Math.max(0, next.qty - Math.max(0, line.qty - line.stock));
        if (line.locks) next.locks = { ...line.locks, heldQty: true };
      }
      if (changes.weight && !invoiced) next.weight = numberOf(changes.weight.to, line.weight);
      if (changes.rack) next.rack = textOf(changes.rack.to);
      if (changes.package_mark) next.package_mark = textOf(changes.package_mark.to);
      return next;
    });
  const added = (body.linesAdded ?? []).map(
    (line): GRNItemData => ({
      grn_trl_id: line.clientLineId,
      item_table_id: line.item_id,
      item_name: line.item_name,
      packaging: line.packaging ?? '',
      qty: line.qty,
      stock: line.qty,
      weight: line.weight,
      rack: line.rack ?? '',
      package_mark: line.package_mark ?? '',
      trl_images: [],
    })
  );
  return [...kept, ...added];
}

/** The server's header and lines with a held edit's changes on top. Pure. */
export function applyGrnEdit(
  body: GrnEditBody,
  server: { header: GRNHeaderData; items: GRNItemData[] } & Partial<HeaderLocks>
): { header: GRNHeaderData; items: GRNItemData[] } {
  return { header: applyHeader(body, server.header, server.items, server), items: applyLines(body, server.items) };
}

/** The server's values the corrected body is compared with: no photos, no locks. */
function baselineOf(server: { header: GRNHeaderData; items: GRNItemData[] }): GRNLoadedBaseline {
  const header = Object.fromEntries(Object.entries(server.header).filter(([field]) => field !== 'gr_images')) as GRNLoadedBaseline['header'];
  return {
    header,
    items: server.items.map(line => ({
      grn_trl_id: line.grn_trl_id,
      item_table_id: line.item_table_id,
      item_name: line.item_name,
      packaging: line.packaging,
      qty: line.qty,
      stock: line.stock,
      weight: line.weight,
      rack: line.rack,
      package_mark: line.package_mark,
    })),
  };
}

/** The held edit read from an item already read, and the GRN it changes read from the server. Another kind or a decided item is `unavailable`. */
export async function loadHeldGrnEditOf(item: HeldItemDetail): Promise<LoadedHeldGrnEdit> {
  if (item.kind !== 'grnEdit' || item.state !== 'held' || !isGrnEditBody(item.body)) return { kind: 'unavailable' };
  const answer = await loadServerGrn(item.body.grnId);
  const server = answer.success ? answer.data : undefined;
  if (!answer.success || !server) return { kind: 'failed', message: answer.success ? '' : (answer.error ?? '') };
  return { kind: 'loaded', item, held: item.body, server, ...applyGrnEdit(item.body, server), baseline: baselineOf(server) };
}

export async function loadHeldGrnEdit(heldId: string): Promise<LoadedHeldGrnEdit> {
  return loadHeldGrnEditOf(await getHeldItem(heldId));
}

/**
 * The body "Accept with changes" sends for a held edit: the form's values against what the server holds, with the recorder's time
 * (the edit was made then) and the version token of the GRN as the form read it. Null when the form equals the server's values:
 * there is nothing left to accept.
 */
export function correctedGrnEditBody(
  held: GrnEditBody,
  baseline: GRNLoadedBaseline,
  form: { header: GRNHeaderData; items: GRNItemData[] },
  loadedAt: string | null
): GrnEditBody | null {
  return diffGrnEdit({ header: baseline.header, items: baseline.items }, form, { grnId: held.grnId, loadedAt: loadedAt ?? held.loadedAt, recordedAt: held.recordedAt });
}
