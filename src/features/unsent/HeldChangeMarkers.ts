/**
 * The words of a held change on the recorder's own phone (WH-567, Design 7.9 PQ8 and 7.11h): the strip under a GRN's details
 * header (`HeldChangeStrip`) and the footnote of the changed lot's row (`HeldLotNote`, its words from `useHeldLotNote`). What is
 * held, and how long it lasts, is `heldChanges.ts`.
 */
import { t as tr } from '@/i18n';
import { heldValueText, type HeldGrn } from './heldChanges';

export { useHeldLotNote } from './useHeldLotNote';

/**
 * The strip's sentence (7.11h): lines added or removed give `heldChangeGeneral`; otherwise each field with its own value, pair by
 * pair joined by ", ", the GRN's fields first, then the lots' in the order of the rows. `heldChangeStrip`'s "{{field}} to {{value}}"
 * is the first pair, and `heldChangePair` is the same words, so the other pairs follow the first value.
 */
export function heldStripText(held: HeldGrn, lotOrder: readonly string[]): string {
  if (held.lines) return tr('offline.holding.heldChangeGeneral');
  const rank = (lotId: string | null) => (lotId === null ? -1 : lotOrder.includes(lotId) ? lotOrder.indexOf(lotId) : lotOrder.length);
  const [first, ...rest] = [...held.fields].sort((a, b) => rank(a.lotId) - rank(b.lotId));
  if (!first) return tr('offline.holding.heldChangeGeneral');
  const value = [heldValueText(first), ...rest.map(entry => tr('offline.holding.heldChangePair', { field: tr(entry.label), value: heldValueText(entry) }))].join(', ');
  return tr('offline.holding.heldChangeStrip', { field: tr(first.label), value });
}

