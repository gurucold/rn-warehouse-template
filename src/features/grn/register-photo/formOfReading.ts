/**
 * The GRN form as a photographed page fills it (WH-706, product spec step 5). Only what is on the page is filled. What the page
 * does not say keeps the typed form's start: the pricing mode, "Lien", and the person as supervisor.
 */
import type { GRNHeaderData, GRNImageData, GRNItemData } from '@/store/slices/grnFormSlice';
import { rackOf, type GRNScan, type ScanHeaderKey, type ScanLine, type ScanLineKey, type ScanNote } from './scanState';
import type { PageItem, PageReading, ReadLine, ReadName, ReadValue } from './types';

export interface FilledForm {
  header: Partial<GRNHeaderData>;
  items: GRNItemData[];
  scan: GRNScan;
}

export interface FillContext {
  items: ReadonlyMap<string, PageItem>;
  /** The person signed in: the supervisor of a page that names none. */
  person: { id: string; name: string } | null;
  photo: GRNImageData | null;
}

/** The id of a line of this form; the server gives its own when the GRN is saved. */
export const newScannedLineId = (): string => `item-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

const noteOf = (value: ReadValue<unknown> & { choices?: ScanNote['choices'] }): ScanNote | null => {
  const { marks, read, choices = [] } = value;
  return marks.length > 0 || read !== null || choices.length > 0 ? { marks, read, choices } : null;
};

function notesOf<Key extends string>(values: Partial<Record<Key, ScanNote | null>>): Partial<Record<Key, ScanNote>> {
  const notes: Partial<Record<Key, ScanNote>> = {};
  for (const key of Object.keys(values) as Key[]) {
    const note = values[key];
    if (note) notes[key] = note;
  }
  return notes;
}

/** An item the reading names, with what a line needs of it. One taken off the list meanwhile is left open, as not in the list. */
function itemOf(read: ReadName, items: ReadonlyMap<string, PageItem>): { item: PageItem | null; note: ScanNote | null } {
  const choices = read.choices.flatMap(({ id, name }) => {
    const item = items.get(id);
    return item ? [{ id, name, item }] : [];
  });
  const item = read.value === null ? null : (items.get(read.value) ?? null);
  if (read.value !== null && item === null) {
    return { item, note: { marks: [{ reason: 'notInList', readings: [] }], read: read.read ?? read.name, choices } };
  }
  return { item, note: noteOf({ ...read, choices }) };
}

function lineOf(read: ReadLine, underHeading: boolean, items: ReadonlyMap<string, PageItem>): { line: GRNItemData; scan: ScanLine } {
  const { item, note } = itemOf(read.item, items);
  const parts = { rack: read.rack.value ?? '', floor: read.floor.value ?? '', chamber: read.chamber.value ?? '' };
  const qty = read.quantity.value ?? 0;
  return {
    line: {
      grn_trl_id: newScannedLineId(),
      item_table_id: item?.id ?? '',
      item_name: item?.name ?? '',
      packaging: item?.packaging ?? '',
      qty,
      stock: qty,
      weight: read.weight.value ?? 0,
      rack: rackOf(parts),
      package_mark: read.mark.value ?? '',
      trl_images: [],
      track_weight: item?.trackWeight ?? true,
    },
    scan: {
      ...parts,
      underHeading,
      notes: notesOf<ScanLineKey>({
        line: read.marks.length > 0 ? { marks: read.marks, read: null, choices: [] } : null,
        item: note,
        qty: noteOf(read.quantity),
        weight: noteOf(read.weight),
        rack: noteOf(read.rack),
        floor: noteOf(read.floor),
        chamber: noteOf(read.chamber),
        mark: noteOf(read.mark),
      }),
    },
  };
}

/** Nothing at all is written in the box. */
const isBlank = (value: ReadValue<unknown>): boolean => value.value === null && value.read === null && value.marks.length === 0;

export function formOfReading(reading: PageReading, { items, person, photo }: FillContext): FilledForm {
  const sender = reading.hasThrough ? reading.sender : reading.customer;
  const supervisor =
    isBlank(reading.supervisor) && person !== null
      ? { id: person.id, name: person.name }
      : { id: reading.supervisor.value ?? '', name: reading.supervisor.name ?? '' };
  const covered = new Set(reading.headingItem?.lines ?? []);
  const lines = reading.lines.map((line, index) => lineOf(line, covered.has(index), items));
  const heading = reading.headingItem ? itemOf(reading.headingItem, items) : null;

  return {
    header: {
      gr_no: reading.grnNumber.value ?? '',
      date: reading.date.value ?? '',
      registration: reading.vehicle.value ?? '',
      customer_id: reading.customer.value ?? '',
      customer_name: reading.customer.name ?? '',
      sender_id: sender.value ?? '',
      sender_name: sender.name ?? '',
      supervisor_id: supervisor.id,
      supervisor_name: supervisor.name,
      note: reading.remarks.value ?? '',
      gr_images: photo ? [photo] : [],
    },
    items: lines.map(({ line }) => line),
    scan: {
      notes: notesOf<ScanHeaderKey>({
        number: noteOf(reading.grnNumber),
        date: noteOf(reading.date),
        customer: noteOf(reading.customer),
        sender: reading.hasThrough ? noteOf(reading.sender) : null,
        registration: noteOf(reading.vehicle),
        supervisor: noteOf(reading.supervisor),
        note: noteOf(reading.remarks),
      }),
      senderFollows: !reading.hasThrough,
      lines: Object.fromEntries(lines.map(({ line, scan }) => [line.grn_trl_id, scan])),
      heading: heading ? { itemName: heading.item?.name ?? null, note: heading.note } : null,
      pageTotal: reading.pageTotal,
    },
  };
}
