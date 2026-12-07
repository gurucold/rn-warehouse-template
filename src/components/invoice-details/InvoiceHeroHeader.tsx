/**
 * InvoiceHeroHeader: object page header for an invoice (style guide §13.8).
 *
 * On the invoice's card colour (documentTint.invoice): the Imported tag, then
 * the key facts as label over figure in the GRN card's type and the tint's
 * text colours: the total on its own row (a cancelled invoice's with the
 * Cancelled tag beside it, never struck through), then items and tax side by
 * side (tax goes below only when one of the two does not fit its
 * half). The number, date and customer are on the card's tab above it, the
 * screen's heading.
 */
import React from 'react';
import { View, Text, useWindowDimensions } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useThemedStyles } from '@/hooks/useTheme';
import { fontWeight, radius, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatInvoiceAmount } from '@/utils/invoiceCalculations';
import { formatNumber } from '@/utils/formatters';
import { t } from '@/i18n';
import { StatusTag } from '@/components/ui/StatusTag';
import { ImportedTag } from '@/components/ui/ImportedTag';

// ============================================================================
// TYPES
// ============================================================================
interface InvoiceHeroHeaderProps {
  total_items: number;
  total_amount: number;
  tax_amount: number;
  /** The invoice is cancelled (migration 134): a Cancelled tag beside the total, for staff and customers. */
  cancelled?: boolean;
  /** Imported from the previous system (migration 191): an Imported tag above the facts. */
  imported?: boolean;
}

interface Fact {
  key: string;
  label: string;
  value: string;
  a11y: string;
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
    backgroundColor: t.documentTint.invoice.background,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.md,
    // The body of a card whose head, a tab in the same colour, holds the screen's title above it (DocumentCardTop).
    // No top edge line here: DocumentCardTop draws it outside the tab (it shows the black card on the dark ground).
    // None at the bottom either, where the card meets the tab row.
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
  },
  // Row 1 the total, row 2 items and tax side by side; label over figure, like the GRN card.
  facts: { marginTop: space.sm, gap: space.sm },
  // With no tag above them the facts are the summary's first row.
  factsFirst: { marginTop: 0 },
  // Items and tax each take half the row; one wider than its half sends tax below, at any text size.
  pair: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, rowGap: space.sm },
  pairCompact: { rowGap: space.xs },
  // The space between the two is inside each half, so the halves add up to the row.
  fact: { minWidth: '50%' as const, maxWidth: '100%' as const, flexShrink: 1, paddingEnd: space.sm },
  // The GRN card's type (GRNHeroHeader): labels semibold subhead, figures title3.
  factLabel: { ...typography.subhead, fontWeight: fontWeight.semibold, color: t.documentTint.invoice.textSecondary },
  // An amount is never cut: it wraps under its label rather than shrink or end in "…".
  factValue: {
    ...typography.title3,
    color: t.documentTint.invoice.text,
    fontVariant: ['tabular-nums' as const],
  },
  containerCompact: { paddingTop: space.sm, paddingBottom: space.sm },
  factsCompact: { gap: space.xs },
  // The figure, and beside it what is said about it; the tag goes below when the two do not fit.
  valueRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'center' as const, columnGap: space.sm },
  importedTag: { marginTop: space.sm },
});

/** The summary's "Cancelled" tag; also the folded summary's band (WH-478). */
export function InvoiceCancelledTag() {
  return <StatusTag status="negative" label={t('invoice.cancel.tag')} icon="cancel" testID="invoice-cancelled-tag" />;
}

// ============================================================================
// COMPONENT
// ============================================================================
export const InvoiceHeroHeader: React.FC<InvoiceHeroHeaderProps> = ({
  total_items,
  total_amount,
  tax_amount,
  cancelled = false,
  imported = false,
}) => {
  const styles = useThemedStyles(makeStyles);
  const compact = useWindowDimensions().fontScale >= COMPACT_FONT_SCALE;

  // Ensure all numeric values are valid numbers (handle null/undefined)
  const safeItems = Number(total_items) || 0;
  const safeAmount = Number(total_amount) || 0;
  const safeTax = Number(tax_amount) || 0;
  const total: Fact = {
    key: 'total',
    label: t('common.total'),
    value: formatInvoiceAmount(safeAmount),
    a11y: t('invoice.details.totalA11y', { amount: formatInvoiceAmount(safeAmount) }),
  };
  const pair: Fact[] = [
    {
      key: 'items',
      label: t('common.items'),
      value: formatNumber(safeItems),
      a11y: `${t('common.items')}, ${formatNumber(safeItems)}`,
    },
    {
      key: 'tax',
      label: t('invoice.label.tax'),
      value: formatInvoiceAmount(safeTax),
      a11y: t('invoice.details.taxA11y', { amount: formatInvoiceAmount(safeTax) }),
    },
  ];

  // A cancelled invoice's total has the Cancelled tag beside it, read with the total as one element.
  const renderFact = (fact: Fact, style?: ViewStyle, tagged = false) => (
    <View key={fact.key} style={style} accessible accessibilityLabel={tagged ? `${fact.a11y}, ${t('invoice.cancel.tag')}` : fact.a11y}>
      <Text style={styles.factLabel} numberOfLines={1} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{fact.label}</Text>
      <View style={styles.valueRow}>
        <Text style={styles.factValue} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{fact.value}</Text>
        {tagged ? (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <InvoiceCancelledTag />
          </View>
        ) : null}
      </View>
    </View>
  );

  return (
    // One native view, so its rows read top to bottom (see DocumentCardTop's reading order).
    <View style={[styles.container, compact && styles.containerCompact]} collapsable={false}>
      {imported && (
        <View style={styles.importedTag}>
          <ImportedTag testID="invoice-imported-tag" />
        </View>
      )}

      <View style={[styles.facts, compact && styles.factsCompact, !imported && styles.factsFirst]}>
        {renderFact(total, undefined, cancelled)}
        <View style={[styles.pair, compact && styles.pairCompact]}>
          {pair.map(fact => renderFact(fact, styles.fact))}
        </View>
      </View>
    </View>
  );
};
