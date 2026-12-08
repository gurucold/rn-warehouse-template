/**
 * The marks of a held change on the recorder's own phone (WH-567, Design 7.9 PQ8 and 7.11h): the strip under a GRN's details
 * header and the footnote of the changed lot's row. Held is the critical state: the strip is a critical `InlineValidation` with
 * `alert-circle-outline`, the footnote the same icon in `status.critical.text`. What is held, and how long it lasts, is
 * `heldChanges.ts`.
 */
import React, { useCallback, useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { InlineValidation } from '@/components/fiori/InlineValidation';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { iconSize, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { currentHeldChanges, heldValueText, type HeldGrn } from './heldChanges';
import { subscribeUnsent } from './unsentStore';

/** The person's held changes, drawn again when the unsent file or the copy's held rows change (the store tells both). */
function useHeldChanges() {
  return useSyncExternalStore(subscribeUnsent, currentHeldChanges, currentHeldChanges);
}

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

/**
 * The words of a lot row's held footnote, or null: one footnote for all the lot's held fields, pair by pair joined by ", " as in
 * the strip (7.11h: "Held: Rack C-2, Mark X"); also the end of the row's spoken label (Design 2.2). `heldChangeRow`'s
 * "{{field}} {{value}}" is the first pair; the others are written the same way after the first value.
 */
export function useHeldLotNote(): (lotId: string) => string | null {
  const held = useHeldChanges();
  // Stable while nothing held changes: the table's columns depend on it.
  return useCallback(
    (lotId: string) => {
      const [first, ...rest] = held.byLot.get(lotId) ?? [];
      if (!first) return null;
      const value = [heldValueText(first), ...rest.map(entry => `${tr(entry.label)} ${heldValueText(entry)}`)].join(', ');
      return tr('offline.holding.heldChangeRow', { field: tr(first.label), value });
    },
    [held]
  );
}

const makeStyles = (t: ThemeTokens) => ({
  strip: { marginHorizontal: space.lg, marginTop: space.sm },
  footnote: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.xs },
  footnoteText: { ...typography.footnote, color: t.text.secondary, flexShrink: 1 },
});

/**
 * The strip on a GRN's details while a change of the person's to it is held; nothing otherwise. It goes where Part 2's strip goes,
 * above it (7.11h); one screen-reader stop that reads its sentence.
 */
export function HeldChangeStrip({ grnId, lotIds }: { grnId: string; lotIds: readonly string[] }) {
  const styles = useThemedStyles(makeStyles);
  const held = useHeldChanges().byGrn.get(grnId);
  if (!held) return null;
  return (
    <View style={styles.strip}>
      <InlineValidation variant="warning" icon="alert-circle-outline" plainLabel message={heldStripText(held, lotIds)} testID={`grn-held-change-strip-${grnId}`} />
    </View>
  );
}

/** A lot row's held footnote in Part 2's footnote slot: one icon, the words wrapping when they must; the row's own label says them. */
export function HeldLotNote({ lotId, note }: { lotId: string; note: string | null }) {
  const styles = useThemedStyles(makeStyles);
  const tokens = useTokens();
  if (note === null) return null;
  return (
    <View style={styles.footnote} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden testID={`grn-lot-held-change-${lotId}`}>
      <Icon name="alert-circle-outline" size={iconSize.sm} color={tokens.status.critical.text} importantForAccessibility="no" />
      <Text style={styles.footnoteText}>{note}</Text>
    </View>
  );
}
