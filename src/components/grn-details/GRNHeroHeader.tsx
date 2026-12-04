/**
 * GRNHeroHeader: the object page header of a GRN (style guide §13.8, §14.2).
 *
 * Sits on the GRN's card colour (documentTint.grn, the same for every stock
 * state): a stock status tag (icon plus word), the three key quantities, and a
 * segmented bar showing how the received quantity splits into stock and
 * dispatched. The number, date and customer are in the title bar, which is the
 * screen's heading; a GRN not sent yet also says here that its number comes when
 * it is sent.
 */

import React from 'react';
import { View, Text, useWindowDimensions } from 'react-native';
import { FioriSegmentedProgress } from '@/components/FioriLinearProgress';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, layout, radius, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatNumber } from '@/utils/formatters';
import { StatusTag } from '@/components/ui';
import { ImportedTag } from '@/components/ui/ImportedTag';
import { getGRNStockStatus } from '@/features/grn/utils/grnStockStatus';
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
    backgroundColor: t.documentTint.grn.background,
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
  pending: { ...typography.footnote, color: t.documentTint.grn.textSecondary },
  /** Space above a row of the summary that has another row over it. */
  belowRow: { marginTop: space.sm },
  facts: {
    flexDirection: 'row' as const,
    gap: space.sm,
  },
  fact: { flex: 1 },
  factLabel: { ...typography.footnote, color: t.documentTint.grn.textSecondary },
  factValue: {
    ...typography.title3,
    color: t.documentTint.grn.text,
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
  legendText: { ...typography.footnote, color: t.documentTint.grn.textSecondary },
  legendValue: {
    ...typography.footnote,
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

  // Fully dispatched is neutral; otherwise the app-wide low-stock rule.
  const stockStatus = getGRNStockStatus(safeStock, safeQty);

  // A GRN not sent yet has no number: say when it gets one (design 10.3).
  const numberPending = !gr_no?.trim();

  const stockSegmentColor = t.chart[0];
  // The second series colour merges with the card's own, so this part takes the card's text colour.
  const dispatchSegmentColor = t.documentTint.grn.text;

  const facts = [
    { key: 'qty', label: tr('grn.stock.received'), value: safeQty },
    { key: 'stock', label: tr('grn.stock.inStock'), value: safeStock },
    { key: 'dispatched', label: tr('grn.stock.dispatched'), value: safeDispatched },
  ];

  return (
    <View style={[styles.container, compact && styles.containerCompact]}>
      {numberPending ? (
        <Text style={styles.pending} accessibilityLabel={tr('offline.offlineNew.heroNumberPendingSpoken')} maxFontSizeMultiplier={HEADER_TEXT_CAP}>
          {tr('offline.offlineNew.heroNumberPending')}
        </Text>
      ) : null}

      {stockStatus && (
        <StatusTag
          status={stockStatus.status}
          label={stockStatus.label}
          icon={stockStatus.icon}
          style={numberPending ? styles.belowRow : undefined}
        />
      )}

      {imported ? <ImportedTag style={numberPending || stockStatus ? styles.belowRow : undefined} testID="grn-imported-tag" /> : null}

      {/* Key facts */}
      <View style={[styles.facts, (numberPending || stockStatus !== null || imported) && styles.belowRow]}>
        {facts.map(fact => (
          <View
            key={fact.key}
            style={styles.fact}
            accessible
            accessibilityLabel={`${fact.label}: ${formatNumber(fact.value)}`}
          >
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
        <View
          style={[styles.progressSection, compact && styles.progressCompact]}
          accessible
          accessibilityLabel={tr('grn.stock.splitLabel', { stock: stockPercentage, dispatched: dispatchPercentage })}
        >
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
