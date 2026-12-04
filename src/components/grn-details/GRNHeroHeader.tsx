/**
 * GRNHeroHeader: the object page header of a GRN (style guide §13.8, §14.2).
 *
 * The background says the stock state (a status background; surface.card when
 * nothing was received). On it: the three key quantities and a segmented bar
 * showing how the received quantity splits into stock and dispatched. A screen
 * reader hears the summary as one element that starts with the state in words.
 * The number, date and customer are in the title bar, which is the screen's
 * heading; a GRN not sent yet also says here that its number comes when it is
 * sent.
 */

import React from 'react';
import { View, Text, useWindowDimensions } from 'react-native';
import { FioriSegmentedProgress } from '@/components/FioriLinearProgress';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, layout, radius, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatNumber } from '@/utils/formatters';
import { ImportedTag } from '@/components/ui/ImportedTag';
import { getGRNStockStatus, getGRNStockTint } from '@/features/grn/utils/grnStockStatus';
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
}


/** From this system font scale the header tightens its spacing to leave the table room. */
export const COMPACT_FONT_SCALE = 1.5;
/** The header's texts stop growing past this system font scale (the tables keep full size). */
export const HEADER_TEXT_CAP = 1.5;

// ============================================================================
// STYLES
// ============================================================================
const makeStyles = (t: ThemeTokens) => ({
  container: {
    backgroundColor: t.surface.card,
    paddingHorizontal: layout.marginCompact,
    paddingTop: space.md,
    paddingBottom: space.lg,
    // The body of a card whose head, a tab in the same colour, holds the screen's title above it. Its top edge carries
    // the card's edge line; the tab covers it where the two join.
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    borderTopWidth: 1,
    borderTopColor: t.border.separator,
    borderBottomWidth: 1,
    borderBottomColor: t.border.divider,
  },
  pending: { ...typography.footnote, color: t.text.secondary },
  /** Space above a row of the summary that has another row over it. */
  belowRow: { marginTop: space.sm },
  facts: {
    flexDirection: 'row' as const,
    gap: space.sm,
  },
  fact: { flex: 1 },
  factLabel: { ...typography.footnote, color: t.text.secondary },
  factValue: {
    ...typography.title3,
    color: t.text.primary,
    fontVariant: ['tabular-nums' as const],
  },
  progressSection: { marginTop: space.md },
  containerCompact: { paddingTop: space.sm, paddingBottom: space.sm },
  progressCompact: { marginTop: space.xs },
  legendRowCompact: { marginBottom: 0 },
  legendRow: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    columnGap: space.lg,
    rowGap: space.xs,
    marginBottom: space.sm,
  },
  legendItem: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
  },
  legendDot: { width: space.sm, height: space.sm, borderRadius: radius.pill },
  legendText: { ...typography.footnote, color: t.text.secondary },
  legendValue: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    color: t.text.primary,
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
}) => {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const compact = useWindowDimensions().fontScale >= COMPACT_FONT_SCALE;

  // Ensure all numeric values are valid numbers (handle null/undefined)
  const safeQty = Number(total_qty) || 0;
  const safeStock = Number(total_stock) || 0;
  const safeDispatched = Number(total_dispatched) || 0;

  const stockPercentage = safeQty > 0 ? Math.round((safeStock / safeQty) * 100) : 0;
  const dispatchPercentage = safeQty > 0 ? Math.round((safeDispatched / safeQty) * 100) : 0;

  // The state in words, for the screen reader: the same words as the stock tags elsewhere.
  const stockStatus = getGRNStockStatus(safeStock, safeQty);
  // The background has three states of its own; the screen's top bar takes the same one.
  const tintKind = getGRNStockTint(safeQty, safeStock, safeDispatched);
  const tint = tintKind ? { backgroundColor: t.status[tintKind].background } : null;

  // A GRN not sent yet has no number: say when it gets one (design 10.3).
  const numberPending = !gr_no?.trim();

  const stockSegmentColor = t.chart[0];
  const dispatchSegmentColor = t.chart[1];

  const facts = [
    { key: 'qty', label: tr('grn.stock.received'), value: safeQty },
    { key: 'stock', label: tr('grn.stock.inStock'), value: safeStock },
    { key: 'dispatched', label: tr('grn.stock.dispatched'), value: safeDispatched },
  ];

  const spokenSummary = [
    stockStatus?.label,
    numberPending ? tr('offline.offlineNew.heroNumberPendingSpoken') : null,
    imported ? tr('common.importedTag') : null,
    ...facts.map(fact => `${fact.label}: ${formatNumber(fact.value)}`),
    safeQty > 0 ? tr('grn.stock.splitLabel', { stock: stockPercentage, dispatched: dispatchPercentage }) : null,
  ].filter(Boolean).join(', ');

  return (
    <View
      style={[styles.container, tint, compact && styles.containerCompact]}
      accessible
      accessibilityLabel={spokenSummary}
    >
      {numberPending ? (
        <Text style={styles.pending} accessibilityLabel={tr('offline.offlineNew.heroNumberPendingSpoken')} maxFontSizeMultiplier={HEADER_TEXT_CAP}>
          {tr('offline.offlineNew.heroNumberPending')}
        </Text>
      ) : null}

      {imported ? <ImportedTag style={numberPending ? styles.belowRow : undefined} testID="grn-imported-tag" /> : null}

      {/* Key facts */}
      <View style={[styles.facts, (numberPending || imported) && styles.belowRow]}>
        {facts.map(fact => (
          <View key={fact.key} style={styles.fact}>
            <Text style={styles.factLabel} numberOfLines={1} maxFontSizeMultiplier={HEADER_TEXT_CAP}>
              {fact.label}
            </Text>
            <Text style={styles.factValue} maxFontSizeMultiplier={HEADER_TEXT_CAP} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
              {formatNumber(fact.value)}
            </Text>
          </View>
        ))}
      </View>

      {/* Stock and dispatch split */}
      {safeQty > 0 && (
        <View style={[styles.progressSection, compact && styles.progressCompact]}>
          <View style={[styles.legendRow, compact && styles.legendRowCompact]}>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: stockSegmentColor }]} />
              <Text style={styles.legendText} maxFontSizeMultiplier={HEADER_TEXT_CAP}>
                {tr('grn.stock.inStock')}{' '}<Text style={styles.legendValue} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{formatNumber(stockPercentage)}%</Text>
              </Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: dispatchSegmentColor }]} />
              <Text style={styles.legendText} maxFontSizeMultiplier={HEADER_TEXT_CAP}>
                {tr('grn.stock.dispatched')}{' '}<Text style={styles.legendValue} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{formatNumber(dispatchPercentage)}%</Text>
              </Text>
            </View>
          </View>

          {/* The bar repeats the figures above; from the compact scale only the legend text stays. */}
          {!compact && (
            <FioriSegmentedProgress
              segments={[
                { value: safeStock, color: stockSegmentColor },
                { value: safeDispatched, color: dispatchSegmentColor },
              ]}
              total={safeQty}
              size="prominent"
              showLabels={false}
            />
          )}
        </View>
      )}
    </View>
  );
};
