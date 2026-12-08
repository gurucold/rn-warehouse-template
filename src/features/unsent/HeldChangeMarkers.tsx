/**
 * The marks of a held change on the recorder's own phone (WH-567, Design 7.9 PQ8): the strip under a GRN's details header and the
 * footnote of the changed lot's row. Part 2's strip and footnote are the look (PQ8: "Part 2's strip on that GRN becomes
 * `heldChangeStrip`"). What is held, and how long it lasts, is `heldChanges.ts`.
 */
import React, { useCallback, useSyncExternalStore } from 'react';
import { t as tr } from '@/i18n';
import { currentHeldChanges, heldValueText, type HeldField } from './heldChanges';
import { InfoStrip, UnsentFootnote } from './UnsentMarkers';
import { subscribeUnsent } from './unsentStore';

/** The person's held changes, drawn again when the unsent file or the copy's held rows change (the store tells both). */
function useHeldChanges() {
  return useSyncExternalStore(subscribeUnsent, currentHeldChanges, currentHeldChanges);
}

// Several fields are joined by ", " (PQ8).
const fieldsOf = (fields: readonly HeldField[]): string => fields.map(entry => tr(entry.label)).join(', ');
const valuesOf = (fields: readonly HeldField[]): string => fields.map(entry => heldValueText(entry, tr('offline.replaced.empty'))).join(', ');

/** The words of a lot row's held footnote, or null: also the end of the row's spoken label (Design 2.7). */
export function useHeldLotNote(): (lotId: string) => string | null {
  const held = useHeldChanges();
  // Stable while nothing held changes: the table's columns depend on it.
  return useCallback(
    (lotId: string) => {
      const fields = held.byLot.get(lotId);
      return fields && fields.length > 0 ? tr('offline.holding.heldChangeRow', { field: fieldsOf(fields), value: valuesOf(fields) }) : null;
    },
    [held]
  );
}

/** The strip on a GRN's details while a change of the person's to it is held. Nothing otherwise. */
export function HeldChangeStrip({ grnId }: { grnId: string }) {
  const held = useHeldChanges();
  const fields = held.byGrn.get(grnId);
  if (!fields || fields.length === 0) return null;
  return <InfoStrip text={tr('offline.holding.heldChangeStrip', { field: fieldsOf(fields), value: valuesOf(fields) })} testID={`grn-held-change-strip-${grnId}`} />;
}

/** A lot row's held footnote, in Part 2's footnote look; the row's own label already says it. */
export function HeldLotNote({ lotId, text }: { lotId: string; text: string | null }) {
  if (text === null) return null;
  return <UnsentFootnote inline saidByRow marker="notSent" text={text} testID={`grn-lot-held-change-${lotId}`} />;
}
