/**
 * The three figures of the customer statement and the dues list (WH-155), never added into one total.
 *
 * Each figure is one line of its own with its label, so a long label or large text wraps and nothing is cut or shown without
 * its label (spec edge case "Long names, large text, 360 dp"); a screen reader reads each label with its amount, the estimate
 * with the word "estimate" that its label carries. The amounts are the server's, shown with 2 decimals.
 */
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import type { DuesFigures as Figures, InvoicesBasis } from '@/services/reporting/statement-service';
import { fontWeight, iconSize, layout, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import { formatCurrency, formatDateTime, formatNumber, formatSpokenDateTime } from '@/utils/formatters';

/** An amount of the server's, in rupees with 2 decimals (Gujarati digits in Gujarati). */
export const rupees = (amount: number | null | undefined): string =>
  formatCurrency(amount ?? 0, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The label of the first figure: what is due, or with Record payments off what was invoiced this financial year. */
export const invoicesLabel = (basis: InvoicesBasis): string =>
  basis === 'due' ? tr('reports.statement.dueOnInvoices') : tr('reports.grnActivity.invoiced');

const makeStyles = (t: ThemeTokens) => ({
  card: {
    marginHorizontal: layout.marginCompact,
    marginTop: space.sm,
    marginBottom: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    backgroundColor: t.surface.card,
    borderRadius: radius.card,
    gap: space.md,
    ...t.shadow[2],
  },
  asOf: { ...typography.footnote, color: t.text.secondary },
  figure: { gap: space.xxs },
  label: { ...typography.subhead, color: t.text.secondary },
  amount: { ...typography.title3, fontWeight: fontWeight.semibold, color: t.text.primary, fontVariant: ['tabular-nums' as const] },
  note: { ...typography.footnote, color: t.text.secondary },
  warnRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
  },
  warnButton: {
    minHeight: touchTarget,
    borderRadius: radius.field,
  },
  warnPressed: { backgroundColor: t.surface.cardPressed },
  warn: { ...typography.footnote, color: t.status.critical.text, flex: 1 },
});

interface DuesFiguresProps {
  figures: Figures;
  basis: InvoicesBasis;
  /** The server's moment of the read. */
  asOf: string;
  lotsWithoutRate: number;
  /** Payments that name no invoice: one line under the figures when above 0, added to nothing. */
  unlinkedPaid?: number | null;
  /** WH-578: true when the answer's due is already lowered by the server: draws the two new lines, never today's one. */
  subtracted?: boolean;
  /** The part of the unmatched money the server took off the due. */
  takenOff?: number | null;
  /** The unmatched money left over once the due is 0. */
  advancePaid?: number | null;
  /** False when the age line above says when the figures were worked out (WH-305, Design 8.6 DQ2): one time on the screen. */
  showAsOf?: boolean;
  /** Customer dues: tapping the no-rate line filters to customers with lots without a rate (WH-502). */
  onLotsWithoutRatePress?: () => void;
}

export function DuesFigures({ figures, basis, asOf, lotsWithoutRate, unlinkedPaid, subtracted = false, takenOff, advancePaid, showAsOf = true, onLotsWithoutRatePress }: DuesFiguresProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const noRateText =
    lotsWithoutRate > 0 ? tr('reports.statement.lotsNoRate', { count: lotsWithoutRate, value: formatNumber(lotsWithoutRate) }) : null;
  const lines: [string, number][] = [
    [invoicesLabel(basis), figures.invoices_amount],
    [tr('reports.statement.notInvoicedLeft'), figures.not_invoiced_left],
    [tr('reports.statement.notInvoicedInStore'), figures.not_invoiced_in_store],
  ];
  return (
    <View style={styles.card}>
      {showAsOf ? (
        <Text
          style={styles.asOf}
          accessibilityLabel={tr('reports.statement.asOf', { dateTime: formatSpokenDateTime(asOf) })}
        >
          {tr('reports.statement.asOf', { dateTime: formatDateTime(asOf) })}
        </Text>
      ) : null}
      {lines.map(([label, amount]) => (
        <View key={label} style={styles.figure} accessible accessibilityLabel={tr('reports.shared.labelValue', { label, value: rupees(amount) })}>
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.amount}>{rupees(amount)}</Text>
        </View>
      ))}
      {subtracted ? (
        <>
          {takenOff !== null && takenOff !== undefined && takenOff > 0 ? (
            <Text style={styles.label} testID="dues-figures-taken-off">
              {tr('reports.statement.unlinkedTakenOff', { amount: rupees(takenOff) })}
            </Text>
          ) : null}
          {advancePaid !== null && advancePaid !== undefined && advancePaid > 0 ? (
            <Text style={styles.label} testID="dues-figures-advance">
              {tr('reports.statement.advancePaid', { amount: rupees(advancePaid) })}
            </Text>
          ) : null}
        </>
      ) : unlinkedPaid !== null && unlinkedPaid !== undefined && unlinkedPaid > 0 ? (
        <Text style={styles.label} testID="dues-figures-unmatched">
          {tr('reports.statement.unlinkedPaid', { amount: rupees(unlinkedPaid) })}
        </Text>
      ) : null}
      <Text style={styles.note}>{tr('reports.statement.estimateNote')}</Text>
      {noRateText ? (
        onLotsWithoutRatePress ? (
          <Pressable
            style={({ pressed }) => [styles.warnRow, styles.warnButton, pressed && styles.warnPressed]}
            onPress={onLotsWithoutRatePress}
            accessibilityRole="button"
            accessibilityLabel={noRateText}
            accessibilityHint={tr('reports.dues.lotsNoRateHint')}
          >
            <Icon name="alert-outline" size={iconSize.sm} color={t.status.critical.text} importantForAccessibility="no" accessibilityElementsHidden />
            <Text style={styles.warn}>{noRateText}</Text>
          </Pressable>
        ) : (
          <View style={styles.warnRow}>
            <Icon name="alert-outline" size={iconSize.sm} color={t.status.critical.text} importantForAccessibility="no" accessibilityElementsHidden />
            <Text style={styles.warn}>{noRateText}</Text>
          </View>
        )
      ) : null}
    </View>
  );
}
