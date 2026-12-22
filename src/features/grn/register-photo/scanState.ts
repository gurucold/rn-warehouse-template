/**
 * What the GRN form also holds for a photographed register page (WH-706): the marks beside the values, the choices of a name
 * that was not clear, the parts of each rack, and the item written once at the top of the page. A typed form has none of it.
 *
 * A mark only points. It goes when its value really changes, whoever changes it, and never by looking at it. The functions here
 * change the state they are given (the form slice's draft).
 */
import type { GRNFormState, GRNHeaderData, GRNItemData } from '@/store/slices/grnFormSlice';
import { buildRackValue } from '../rackPresets';
import type { PageItem, ReadChoice, ScanMark } from './types';

/** Up to three of these are offered as buttons; an item's choice brings what a line needs of it. */
export interface ScanChoice extends ReadChoice {
  item?: PageItem;
}

/** What stands under one value. */
export interface ScanNote {
  marks: ScanMark[];
  read: string | null;
  choices: ScanChoice[];
}

export type ScanHeaderKey = 'number' | 'date' | 'customer' | 'sender' | 'registration' | 'supervisor' | 'note';
/** `line`: the line as a whole. */
export type ScanLineKey = 'line' | 'item' | 'qty' | 'weight' | 'rack' | 'floor' | 'chamber' | 'mark';

/** Rack, floor and chamber as three values: any of them may be blank, and the saved rack cannot always be divided again. */
export interface RackParts {
  rack: string;
  floor: string;
  chamber: string;
}

export interface ScanLine extends RackParts {
  /** The line has the item written once at the top of the page; one whose item was changed on its own has left it. */
  underHeading: boolean;
  notes: Partial<Record<ScanLineKey, ScanNote>>;
}

export interface ScanHeading {
  /** Null while the item is not clear. */
  itemName: string | null;
  note: ScanNote | null;
}

export interface GRNScan {
  notes: Partial<Record<ScanHeaderKey, ScanNote>>;
  /** The page has no "Through": the sender is the customer until the person chooses a sender. */
  senderFollows: boolean;
  /** By the line's `grn_trl_id`. */
  lines: Record<string, ScanLine>;
  heading: ScanHeading | null;
  /** The total written on the page. */
  pageTotal: number | null;
}

/**
 * The form of a page as the typed form would hold the same GRN (WH-717): a GRN that comes back because its number was taken opens
 * there, where the page's marks and its "as it was read" have no place.
 */
export const asTypedForm = (form: GRNFormState): GRNFormState => ({ ...form, scan: null, loadedSignature: null, submissionNonce: null });

export const rackOf = (parts: RackParts): string => buildRackValue(parts.rack, parts.floor, parts.chamber);

/** The fields of a line that come with its item. An item that is not weighed has no weight. */
export const itemFields = (item: PageItem): Pick<GRNItemData, 'item_table_id' | 'item_name' | 'packaging' | 'track_weight'> & { weight?: 0 } => ({
  item_table_id: item.id,
  item_name: item.name,
  packaging: item.packaging,
  track_weight: item.trackWeight,
  ...(item.trackWeight ? {} : { weight: 0 as const }),
});

const HEADER_FIELD: Record<ScanHeaderKey, keyof GRNHeaderData> = {
  number: 'gr_no',
  date: 'date',
  customer: 'customer_id',
  sender: 'sender_id',
  registration: 'registration',
  supervisor: 'supervisor_id',
  note: 'note',
};
const HEADER_KEYS = Object.keys(HEADER_FIELD) as ScanHeaderKey[];

/** A detail was changed: a sender nobody chose follows the customer, and the marks of what changed go. */
export function changeScannedHeader(scan: GRNScan, header: GRNHeaderData, changes: Partial<GRNHeaderData>): GRNHeaderData {
  const next = { ...header, ...changes };
  if ('sender_id' in changes) {
    scan.senderFollows = false;
  } else if (scan.senderFollows && 'customer_id' in changes) {
    next.sender_id = next.customer_id;
    next.sender_name = next.customer_name;
  }
  for (const key of HEADER_KEYS) {
    if (next[HEADER_FIELD[key]] !== header[HEADER_FIELD[key]]) delete scan.notes[key];
  }
  return next;
}

/**
 * The rack's note once the floor or the chamber was changed: "Check rack, floor and chamber" stands on the rack and is about all
 * three, whether they were filled or not. A mark of the rack itself (cut off, read from the notes) stays.
 */
export function withoutRackParts(note: ScanNote | undefined): ScanNote | undefined {
  if (!note?.marks.some(mark => mark.reason === 'rackParts')) return note;
  const marks = note.marks.filter(mark => mark.reason !== 'rackParts');
  return marks.length > 0 ? { ...note, marks } : undefined;
}

/** The marks of a line after its values changed. */
function dropLineNotes(line: ScanLine, before: GRNItemData, after: GRNItemData, parts: RackParts): void {
  const changed = new Set<ScanLineKey>();
  if (before.item_table_id !== after.item_table_id) changed.add('item');
  if (before.qty !== after.qty) changed.add('qty');
  if (before.weight !== after.weight || before.track_weight !== after.track_weight) changed.add('weight');
  if (before.package_mark !== after.package_mark) changed.add('mark');
  for (const key of ['rack', 'floor', 'chamber'] as const) if (line[key] !== parts[key]) changed.add(key);
  if (changed.size === 0) return;
  changed.add('line');
  for (const key of changed) delete line.notes[key];
  if (changed.has('floor') || changed.has('chamber')) {
    const rack = withoutRackParts(line.notes.rack);
    if (rack) line.notes.rack = rack;
    else delete line.notes.rack;
  }
}

/** A line was changed or added. A line whose item was changed on its own leaves the item at the top of the page. */
export function changeScannedLine(scan: GRNScan, before: GRNItemData | undefined, after: GRNItemData, parts: RackParts): void {
  const line = scan.lines[after.grn_trl_id];
  if (before === undefined || line === undefined) {
    scan.lines[after.grn_trl_id] = { ...parts, underHeading: false, notes: {} };
    return;
  }
  dropLineNotes(line, before, after, parts);
  Object.assign(line, parts);
  if (before.item_table_id !== after.item_table_id) line.underHeading = false;
}

/** The item at the top of the page was changed: every line still under it gets it. Returns the form's lines. */
export function changeHeadingItem(scan: GRNScan, items: GRNItemData[], item: PageItem): GRNItemData[] {
  if (scan.heading === null) return items;
  const next = items.map(before => {
    const line = scan.lines[before.grn_trl_id];
    if (!line?.underHeading || before.item_table_id === item.id) return before;
    const after = { ...before, ...itemFields(item) };
    dropLineNotes(line, before, after, line);
    return after;
  });
  if (next.some((line, index) => line !== items[index])) scan.heading = { itemName: item.name, note: null };
  return next;
}
