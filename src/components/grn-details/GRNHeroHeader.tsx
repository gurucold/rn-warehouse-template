/**
 * GRNHeroHeader: the object page header of a GRN (style guide §13.8, §14.2).
 *
 * Sits on the GRN's card colour (documentTint.grn, the same for every stock
 * state) and uses only the card's own colours: one summary line (stock of received), a bar
 * showing how the received quantity splits into stock (accent) and dispatched
 * (track), and under it a small line: the stock share at the start, dispatched at the end (no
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
  // The summary line: the in-stock figure big, its words small, on one baseline; at large text the "(of … received)" part
  // wraps to the next line instead of shrinking.
  summary: { ...typography.subhead },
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

  const received = withUnit ? formatPackages(safeQty, unit) : formatNumber(safeQty);
  const stockText = formatNumber(safeStock);
  const spokenValues = { stock: stockText, received, dispatched: formatNumber(safeDispatched) };

  return (
    // One native view, so its rows read top to bottom (see DocumentCardTop's reading order).
    <View style={[styles.container, compact && styles.containerCompact]} collapsable={false}>
      {numberPending ? (
        <Text style={styles.pending} accessibilityLabel={tr('offline.offlineNew.heroNumberPendingSpoken')} maxFontSizeMultiplier={HEADER_TEXT_CAP}>
          {tr('offline.offlineNew.heroNumberPending')}
        </Text>
      ) : null}

      {imported ? <ImportedTag style={numberPending ? styles.belowRow : undefined} testID="grn-imported-tag" /> : null}

      {/* One stop: the summary line, the bar and the line under it, read as the spoken label. */}
      <View
        style={(numberPending || imported) && styles.belowRow}
        accessible
        accessibilityLabel={
          safeQty > 0
            ? tr('grn.stock.heroSpoken', { ...spokenValues, share: shareSpoken(split.stock) })
            : tr('grn.stock.heroSpokenNoShare', spokenValues)
        }
      >
        <Text style={styles.summary} maxFontSizeMultiplier={HEADER_TEXT_CAP}>
          <Text style={styles.factValue} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{stockText}</Text>
          <Text style={styles.factLabel} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{` ${tr('grn.stock.heroInStock')} ${tr('grn.stock.heroOfReceived', { received })}`}</Text>
        </Text>

        {/* Stock and dispatch split */}
        {safeQty > 0 && (
          <View style={[styles.progressSection, compact && styles.progressCompact]}>
            {/* The bar repeats the figures above; from the compact scale only the line under it stays. The part in stock
                fills from the start, and what was dispatched is left as track. */}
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
                  {tr('grn.stock.dispatched')}{' '}<Text style={styles.legendValue} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{formatNumber(safeDispatched)}</Text>
                </Text>
              </View>
            </View>
          </View>
        )}
      </View>
    </View>
  );
};
