/** The words of a scanned page's marks and lines (WH-706, design 2.4, 2.5 and 4), for the eye and for a screen reader. */
import { t as tr } from '@/i18n';
import type { GRNItemData } from '@/store/slices/grnFormSlice';
import { formatNumber, formatWeightEach } from '@/utils/formatters';
import { displayPackaging } from '@/utils/packagingWord';
import type { RackPresets } from '../rackPresets';
import type { RackParts, ScanLine, ScanLineKey, ScanNote } from './scanState';
import type { LineErrors } from './checkScannedGrn';

/** The order the marks of a line are said in. */
export const LINE_KEYS: readonly ScanLineKey[] = ['line', 'item', 'qty', 'weight', 'rack', 'floor', 'chamber', 'mark'];

export const lineFieldName = (key: Exclude<ScanLineKey, 'line'>): string => {
  switch (key) {
    case 'item':
      return tr('common.item');
    case 'qty':
      return tr('grn.item.quantity');
    case 'weight':
      return tr('common.weightEach');
    case 'rack':
      return tr('common.rack');
    case 'floor':
      return tr('grn.item.floor');
    case 'chamber':
      return tr('common.chamber');
    case 'mark':
      return tr('grn.item.mark');
  }
};

/** One text line per reason, then what was read. `field` names the value where several stand together. */
export function noteTexts(note: ScanNote, field?: string): string[] {
  const texts = note.marks.flatMap(({ reason, readings }) => {
    const said = tr(`grn.pagePhoto.reason.${reason}`);
    return [
      // "Check rack, floor and chamber" names its own fields.
      field === undefined || reason === 'rackParts' ? said : tr('grn.pagePhoto.markFor', { field, reason: said }),
      ...readings.map(({ label, text }) => tr('grn.pagePhoto.readAt', { label, text })),
    ];
  });
  return note.read === null ? texts : [...texts, tr('grn.pagePhoto.read', { text: note.read })];
}

/** Everything one strip under an item block says: an error takes the place of its value's reasons. */
export function lineTexts(notes: ScanLine['notes'], errors: LineErrors): string[] {
  return LINE_KEYS.flatMap(key => {
    const error = errors[key];
    if (error !== undefined) return [error];
    const note = notes[key];
    if (!note) return [];
    return noteTexts(note, key === 'line' ? undefined : lineFieldName(key));
  });
}

/** The parts of an item block's second line. An empty part is said, never left out. */
export function lineParts(item: GRNItemData, parts: RackParts, presets: RackPresets): string[] {
  const missing = (key: Exclude<ScanLineKey, 'line'>) => tr('grn.pagePhoto.missingPart', { field: lineFieldName(key) });
  const texts: string[] = [];
  const packing = displayPackaging(item.packaging);
  if (packing) texts.push(packing);
  if (item.track_weight !== false) texts.push(formatWeightEach(item.weight) ?? missing('weight'));
  texts.push(parts.rack ? tr('grn.item.rackWithValue', { rack: parts.rack }) : missing('rack'));
  if (parts.floor) texts.push(tr('grn.pagePhoto.floorWithValue', { floor: parts.floor }));
  else if (presets.floor.length > 0) texts.push(missing('floor'));
  if (parts.chamber) texts.push(tr('grn.pagePhoto.chamberWithValue', { chamber: parts.chamber }));
  else if (presets.chamber.length > 0) texts.push(missing('chamber'));
  texts.push(item.package_mark ? tr('grn.item.markWithValue', { mark: item.package_mark }) : missing('mark'));
  return texts;
}

export const quantityText = (qty: number): string => (qty > 0 ? formatNumber(qty) : tr('common.notSet'));
