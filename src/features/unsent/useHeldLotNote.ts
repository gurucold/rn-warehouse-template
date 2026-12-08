import { useCallback } from 'react';
import { t as tr } from '@/i18n';
import { heldValueText, type HeldField } from './heldChanges';
import { useHeldChanges } from './useHeldChanges';

/**
 * The words of a lot row's held footnote, or null: one footnote for all the lot's held fields, pair by pair joined by ", " as in
 * the strip (7.11h: "Held: Rack C-2, Mark X"). `heldChangeRow`'s "{{field}} {{value}}" is the first pair; the others are
 * `heldChangeRowPair`, the same words, after the first value.
 */
function heldLotNoteText(fields: readonly HeldField[]): string | null {
  const [first, ...rest] = fields;
  if (!first) return null;
  const value = [heldValueText(first), ...rest.map(entry => tr('offline.holding.heldChangeRowPair', { field: tr(entry.label), value: heldValueText(entry) }))].join(', ');
  return tr('offline.holding.heldChangeRow', { field: tr(first.label), value });
}

/**
 * The words of a lot row's held footnote, by lot, or null (WH-567, Design 7.11h); also the end of the row's spoken label
 * (Design 2.2).
 */
export function useHeldLotNote(): (lotId: string) => string | null {
  const held = useHeldChanges();
  // Stable while nothing held changes: the table's columns depend on it.
  return useCallback((lotId: string) => heldLotNoteText(held.byLot.get(lotId) ?? []), [held]);
}
