/**
 * InvoiceHeroHeader: object page header for an invoice (style guide §13.8).
 *
 * On the invoice's card colour (documentTint.invoice): the Imported and
 * Cancelled tags, then the key facts (items, total, tax) as key-value pairs
 * with tabular, right-aligned money, in the tint's text colours. The number,
 * date and customer are on the card's tab above it, the screen's heading.
 */
import React from 'react';
import { View, Text, StyleSheet, useWindowDimensions } from 'react-native';
import { useThemedStyles } from '@/hooks/useTheme';
import { fontWeight, radius, space, typography } from '@/theme/tokens';
import { CARD_EDGE } from '@/components/common/DocumentCardTop';
import type { ThemeTokens } from '@/theme/tokens';
import { formatInvoiceAmount } from '@/utils/invoiceCalculations';
import { formatCount, formatNumber } from '@/utils/formatters';
import { t, getLanguage } from '@/i18n';
import { StatusTag } from '@/components/ui/StatusTag';
import { ImportedTag } from '@/components/ui/ImportedTag';

// ============================================================================
// TYPES
// ============================================================================
interface InvoiceHeroHeaderProps {
  total_items: number;
  total_amount: number;
  tax_amount: number;
  /** The invoice is cancelled (migration 134): a Cancelled tag above the facts, for staff and customers. */
  cancelled?: boolean;
  /** Imported from the previous system (migration 191): an Imported tag above the facts. */
  imported?: boolean;
}

/** From this system font scale the header tightens its spacing to leave the table room. */
export const COMPACT_FONT_SCALE = 1.5;
/** The header's texts stop growing past this system font scale (the tables keep full size). */
export const HEADER_TEXT_CAP = 1.5;

const charEm = (char: string): number => (/[\d૦-૯]/.test(char) ? 0.6 : /[,.\s]/.test(char) ? 0.28 : 0.62);
/** Estimated width in dp of a figure in the bold headline: 0.6 em per digit, 0.28 em per separator. */
export const estimateFigureWidth = (text: string, fontScale: number): number => {
  const size = (typography.headline.fontSize ?? 17) * Math.min(Math.max(1, fontScale), HEADER_TEXT_CAP);
  const em = Array.from(text).reduce((sum, c) => sum + charEm(c), 0);
  return Math.ceil(em * size * (getLanguage() === 'gu' ? 1.15 : 1));
};
/** Whether the figures fit side by side, each on one line, in `available` dp. */
export const figuresFitOneRow = (values: readonly string[], fontScale: number, available: number): boolean =>
  values.reduce((sum, v) => sum + estimateFigureWidth(v, fontScale), 0) + (values.length - 1) * space.md <= available;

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
    // Its top edge carries the card's edge line (it shows the black card on the dark ground); the tab covers it where
    // the two join.
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    borderTopWidth: CARD_EDGE,
    borderTopColor: t.border.separator,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  // One key-value row per fact: a long money figure gets the whole row width and stays on
  // one line, instead of sharing a third of the width and breaking mid-number.
  factsRow: {
    marginTop: space.md,
    paddingTop: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.border.divider,
    gap: space.xs,
  },
  fact: {
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
    justifyContent: 'space-between' as const,
    gap: space.md,
  },
  factLabel: { ...typography.footnote, color: t.documentTint.invoice.textSecondary, flexShrink: 0 },
  factValue: {
    ...typography.headline,
    flexShrink: 1,
    textAlign: 'right' as const,
    color: t.documentTint.invoice.text,
    fontVariant: ['tabular-nums' as const],
  },
  factValueTotal: { fontWeight: fontWeight.bold },
  containerCompact: { paddingTop: space.sm, paddingBottom: space.sm },
  factsRowCompact: { marginTop: space.sm, paddingTop: space.sm, gap: space.xxs },
  // With no tag above them the facts are the summary's first row: no gap or divider over them.
  factsRowFirst: { marginTop: 0, borderTopWidth: 0, paddingTop: 0 },
  factsRowOne: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, gap: space.md },
  factOne: { flexDirection: 'column' as const, alignItems: 'flex-start' as const, justifyContent: 'flex-start' as const, gap: 0, flexShrink: 1 },
  cancelledTag: { marginTop: space.sm },
});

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
  const { fontScale, width: windowWidth } = useWindowDimensions();
  const compact = fontScale >= COMPACT_FONT_SCALE;

  // Ensure all numeric values are valid numbers (handle null/undefined)
  const safeItems = Number(total_items) || 0;
  const safeAmount = Number(total_amount) || 0;
  const safeTax = Number(tax_amount) || 0;
  const facts = [
    {
      key: 'items',
      label: t('common.items'),
      value: formatNumber(safeItems),
      a11y: formatCount(safeItems, 'item'),
    },
    {
      key: 'total',
      label: t('common.total'),
      value: formatInvoiceAmount(safeAmount),
      a11y: t('invoice.details.totalA11y', { amount: formatInvoiceAmount(safeAmount) }),
      emphasized: true,
    },
    {
      key: 'tax',
      label: t('invoice.label.tax'),
      value: formatInvoiceAmount(safeTax),
      a11y: t('invoice.details.taxA11y', { amount: formatInvoiceAmount(safeTax) }),
    },
  ];

  // From the compact scale the three figures go in one row when they fit, to leave the table room.
  const oneRow = compact && figuresFitOneRow(facts.map(f => f.value), fontScale, windowWidth - 2 * space.lg);

  return (
    <View style={[styles.container, compact && styles.containerCompact]}>
      {imported && (
        <View style={styles.cancelledTag}>
          <ImportedTag testID="invoice-imported-tag" />
        </View>
      )}

      {cancelled && (
        <View style={styles.cancelledTag}>
          <StatusTag status="negative" label={t('invoice.cancel.tag')} icon="cancel" testID="invoice-cancelled-tag" />
        </View>
      )}

      <View style={[styles.factsRow, compact && styles.factsRowCompact, !imported && !cancelled && styles.factsRowFirst, oneRow && styles.factsRowOne]}>
        {facts.map(fact => (
          <View key={fact.key} style={[styles.fact, oneRow && styles.factOne]} accessible accessibilityLabel={fact.a11y}>
            <Text style={styles.factLabel} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{fact.label}</Text>
            <Text
              style={[styles.factValue, fact.emphasized && styles.factValueTotal]}
              maxFontSizeMultiplier={HEADER_TEXT_CAP}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
            >{fact.value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
};
