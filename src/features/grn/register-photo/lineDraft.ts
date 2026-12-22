/** One line of a scanned page while it is changed in the item form (WH-706): the figures as typed, the rack in its three parts. */
import type { GRNImageData, GRNItemData } from '@/store/slices/grnFormSlice';
import { newScannedLineId } from './formOfReading';
import { itemFields, rackOf, type RackParts, type ScanLine, type ScanLineKey } from './scanState';
import type { PageItem } from './types';

export interface LineDraft {
  item: PageItem | null;
  qty: string;
  weight: string;
  parts: RackParts;
  mark: string;
}

const NO_PARTS: RackParts = { rack: '', floor: '', chamber: '' };

/** The line a missed item starts from. */
export const emptyScannedLine = (): GRNItemData => ({
  grn_trl_id: newScannedLineId(),
  item_table_id: '',
  item_name: '',
  packaging: '',
  qty: 0,
  stock: 0,
  weight: 0,
  rack: '',
  package_mark: '',
  trl_images: [],
  track_weight: true,
});

export const partsOf = (scan: ScanLine | undefined): RackParts => (scan ? { rack: scan.rack, floor: scan.floor, chamber: scan.chamber } : NO_PARTS);

const figure = (value: number): string => (value > 0 ? String(value) : '');

export const draftOf = (line: GRNItemData, scan: ScanLine | undefined): LineDraft => ({
  item: line.item_table_id
    ? { id: line.item_table_id, name: line.item_name, packaging: line.packaging, trackWeight: line.track_weight !== false }
    : null,
  qty: figure(line.qty),
  weight: figure(line.weight),
  parts: partsOf(scan),
  mark: line.package_mark,
});

/** NaN, which the check calls "not a whole number", for anything but digits. */
const numberOf = (text: string): number => (text.trim() === '' ? 0 : /^\d+$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);

export const isWeighed = (draft: LineDraft): boolean => draft.item?.trackWeight !== false;

export function lineOfDraft(line: GRNItemData, draft: LineDraft, photos: GRNImageData[]): GRNItemData {
  const qty = numberOf(draft.qty);
  return {
    ...line,
    qty,
    stock: qty,
    weight: numberOf(draft.weight),
    rack: rackOf(draft.parts),
    package_mark: draft.mark.trim(),
    trl_images: photos,
    ...(draft.item ? itemFields(draft.item) : { item_table_id: '', item_name: '', packaging: '', track_weight: true }),
  };
}

/** The values that are not what they were when the form opened. */
export function changedKeys(before: LineDraft, now: LineDraft): ReadonlySet<ScanLineKey> {
  const keys = new Set<ScanLineKey>();
  if (before.item?.id !== now.item?.id) keys.add('item');
  if (before.qty !== now.qty) keys.add('qty');
  if (before.weight !== now.weight || isWeighed(before) !== isWeighed(now)) keys.add('weight');
  if (before.mark !== now.mark) keys.add('mark');
  for (const key of ['rack', 'floor', 'chamber'] as const) if (before.parts[key] !== now.parts[key]) keys.add(key);
  return keys;
}
