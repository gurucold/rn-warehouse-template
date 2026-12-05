/**
 * GRNHeroHeader: the object page header of a GRN (style guide §13.8, §14.2).
 *
 * Sits on the GRN's card colour (documentTint.grn, the same for every stock
 * state) and uses only the card's own colours: the three key quantities, a bar
 * showing how the received quantity splits into stock (accent) and dispatched
 * (track), and under it a label at each end (the percentages say the state; no
 * stock tag). The number, date and customer are in the title bar, which is the
 * screen's heading; a GRN not sent yet also says here that its number comes when
 * it is sent.
 */

import React from 'react';
import { View, Text, useWindowDimensions } from 'react-native';
import { useThemedStyles } from '@/hooks/useTheme';
import { fontWeight, layout, radius, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatNumber } from '@/utils/formatters';
import { MIXED_PACKAGING, formatPackages } from '@/utils/packagingWord';
import { stockSplit, type Share } from './stockSplit';
import { ImportedTag } from '@/components/ui/ImportedTag';
import { t as tr } from '@/i18n';

// ============================================================================
// TYPES
// ============================================================================
interface GRNHeroHeaderProps {
  /** Empty for a GRN not sent yet; the number itself is shown by the title bar. */
  gr_no: string | null | undefined;
  total_qty: number;
  total_stock: number;
  total_dispatched: number;
  /** Imported from the previous system (migration 191): an Imported tag under the status tag. */
  imported?: boolean;
  /** What every lot is counted in (sharedPackaging): the figures carry it. None for a GRN of mixed packaging. */
  packaging?: string;
}

/** A share as the legend writes it, and as a screen reader says it. */
const shareText = (share: Share): string => (share === 'underOne' ? tr('grn.stock.shareUnderOne') : `${formatNumber(share)}%`);
const shareSpoken = (share: Share): string => (share === 'underOne' ? tr('grn.stock.shareUnderOneSpoken') : `${formatNumber(share)}%`);

/** From this system font scale the header tightens its spacing to leave the table room. */
export const COMPACT_FONT_SCALE = 1.5;
/** The header's texts stop growing past this system font scale (the tables keep full size). */
export const HEADER_TEXT_CAP = 1.5;

// ============================================================================
// STYLES
// ============================================================================
const makeStyles = (t: ThemeTokens) => ({
  container: {
    backgroundColor: t.documentTint.grn.background,
    paddingHorizontal: layout.marginCompact,
    paddingTop: space.md,
    paddingBottom: space.lg,
    // The body of a card whose head, a tab in the same colour, holds the screen's title above it. No top edge line here
    // (DocumentCardTop draws it outside the tab) and none at the bottom, where the card meets the tab row.
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
  },
  pending: { ...typography.footnote, color: t.documentTint.grn.textSecondary },
  /** Space above a row of the summary that has another row over it. */
  belowRow: { marginTop: space.sm },
  facts: {
    flexDirection: 'row' as const,
    gap: space.sm,
  },
  fact: { flex: 1 },
  // Figures that carry a unit are as wide as their words: one that does not fit beside the others goes to a line of
  // its own instead of losing its unit.
  factsWithUnit: { flexWrap: 'wrap' as const, rowGap: space.xs },
  factWithUnit: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' as const },
  // The card's small white words are its weakest in sunlight (white on the GRN orange), so labels and legend words are
  // semibold subhead.
  factLabel: { ...typography.subhead, fontWeight: fontWeight.semibold, color: t.documentTint.grn.textSecondary },
  factValue: {
    ...typography.title2,
    color: t.documentTint.grn.text,
    fontVariant: ['tabular-nums' as const],
  },
  // The bar and its two labels, drawn straight on the card in the card's own colours.
  progressSection: { marginTop: space.sm },
  containerCompact: { paddingTop: space.sm, paddingBottom: space.sm },
  progressCompact: { marginTop: space.xs },
  bar: {
    flexDirection: 'row' as const,
    height: space.sm,
    borderRadius: radius.pill,
    overflow: 'hidden' as const,
    backgroundColor: t.documentTint.grn.track,
    marginBottom: space.xs,
  },
  barStock: { backgroundColor: t.documentTint.grn.accent },
  // One line with a label under each end of the bar. Labels too long to share it wrap onto two lines, whole words, the
  // second still at the end.
  legendRow: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    justifyContent: 'space-between' as const,
    columnGap: space.sm,
    rowGap: space.xs,
  },
  legendItem: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    flexShrink: 1,
    gap: space.xs,
  },
  legendItemEnd: { marginStart: 'auto' as const },
  legendDot: { width: space.sm, height: space.sm, borderRadius: radius.pill },
  stockDot: { backgroundColor: t.documentTint.grn.accent },
  // Nothing in stock: the dot is as dim as the bar's empty track, so the bright mark does not point at a zero.
  stockDotEmpty: { backgroundColor: t.documentTint.grn.track },
  dispatchDot: { backgroundColor: t.documentTint.grn.track, borderWidth: 1, borderColor: t.documentTint.grn.text },
  legendText: { ...typography.subhead, fontWeight: fontWeight.semibold, color: t.documentTint.grn.text, flexShrink: 1 },
  legendValue: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.documentTint.grn.text,
    fontVariant: ['tabular-nums' as const],
  },
});

// ============================================================================
// COMPONENT
// ============================================================================
export const GRNHeroHeader: React.FC<GRNHeroHeaderProps> = ({
  gr_no,
  total_qty,
  total_stock,
  total_dispatched,
  imported = false,
  packaging,
}) => {
  const styles = useThemedStyles(makeStyles);
  const compact = useWindowDimensions().fontScale >= COMPACT_FONT_SCALE;

  // Ensure all numeric values are valid numbers (handle null/undefined)
  const safeQty = Number(total_qty) || 0;
  const safeStock = Number(total_stock) || 0;
  const safeDispatched = Number(total_dispatched) || 0;

  const split = stockSplit(safeStock, safeDispatched);
  // Counted in one thing: every figure says which ("400 boxes").
  const unit = packaging === MIXED_PACKAGING ? undefined : packaging;
  const withUnit = unit !== undefined;

  // A GRN not sent yet has no number: say when it gets one (design 10.3).
  const numberPending = !gr_no?.trim();

  const facts = [
    { key: 'qty', label: tr('grn.stock.received'), value: safeQty },
    { key: 'stock', label: tr('grn.stock.inStock'), value: safeStock },
    { key: 'dispatched', label: tr('grn.stock.dispatched'), value: safeDispatched },
  ];

  return (
    // One native view, so its rows read top to bottom (see DocumentCardTop's reading order).
    <View style={[styles.container, compact && styles.containerCompact]} collapsable={false}>
      {numberPending ? (
        <Text style={styles.pending} accessibilityLabel={tr('offline.offlineNew.heroNumberPendingSpoken')} maxFontSizeMultiplier={HEADER_TEXT_CAP}>
          {tr('offline.offlineNew.heroNumberPending')}
        </Text>
      ) : null}

      {imported ? <ImportedTag style={numberPending ? styles.belowRow : undefined} testID="grn-imported-tag" /> : null}

      {/* Key facts */}
      <View style={[styles.facts, withUnit && styles.factsWithUnit, (numberPending || imported) && styles.belowRow]}>
        {facts.map(fact => {
          const figure = withUnit ? formatPackages(fact.value, unit) : formatNumber(fact.value);
          return (
            <View
              key={fact.key}
              style={withUnit ? styles.factWithUnit : styles.fact}
              accessible
              accessibilityLabel={withUnit ? `${fact.label}, ${figure}` : `${fact.label}: ${figure}`}
            >
              <Text style={styles.factLabel} numberOfLines={1} maxFontSizeMultiplier={HEADER_TEXT_CAP}>
                {fact.label}
              </Text>
              <Text style={styles.factValue} maxFontSizeMultiplier={HEADER_TEXT_CAP} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                {figure}
              </Text>
            </View>
          );
        })}
      </View>

      {/* Stock and dispatch split */}
      {safeQty > 0 && (
        <View
          style={[styles.progressSection, compact && styles.progressCompact]}
          accessible
          accessibilityLabel={tr('grn.stock.splitLabel', { stock: shareSpoken(split.stock), dispatched: shareSpoken(split.dispatched) })}
        >
          {/* The bar repeats the figures above; from the compact scale only the legend text stays. The part in stock
              fills from the start, and what was dispatched is left as track. A screen reader skips the bar: the legend's
              one stop already says the split. */}
          {!compact && (
            <View style={styles.bar} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              {safeStock > 0 && <View style={[styles.barStock, { flex: safeStock }]} />}
              {safeDispatched > 0 && <View style={{ flex: safeDispatched }} />}
            </View>
          )}

          <View style={styles.legendRow}>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, safeStock > 0 ? styles.stockDot : styles.stockDotEmpty]} />
              <Text style={styles.legendText} maxFontSizeMultiplier={HEADER_TEXT_CAP}>
                {tr('grn.stock.inStock')}{' '}<Text style={styles.legendValue} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{shareText(split.stock)}</Text>
              </Text>
            </View>
            <View style={[styles.legendItem, styles.legendItemEnd]}>
              <View style={[styles.legendDot, styles.dispatchDot]} />
              <Text style={styles.legendText} maxFontSizeMultiplier={HEADER_TEXT_CAP}>
                {tr('grn.stock.dispatched')}{' '}<Text style={styles.legendValue} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{shareText(split.dispatched)}</Text>
              </Text>
            </View>
          </View>
        </View>
      )}
    </View>
  );
};
