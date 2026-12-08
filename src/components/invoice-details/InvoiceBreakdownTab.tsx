/**
 * InvoiceBreakdownTab Component
 *
 * Saved invoice amounts and related documents (style guide §13.11):
 * key-value rows with right-aligned tabular amounts, discounts in
 * status.positive.text with a minus sign, tax listed separately and the total
 * in headline weight. Related GRN and dispatch references are tappable rows.
 */

import React from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, layout, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { flatCardEdge } from '@/components/common/DocumentContent';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { savedInvoiceAmounts, formatInvoiceAmount, formatInvoiceDeduction } from '@/utils/invoiceCalculations';
import { formatDate, formatNumber, formatSpokenDate, toDate } from '@/utils/formatters';
import { t as tr, formatIdentifier } from '@/i18n';
import { ChargingRuleLine } from '@/features/charging/ChargingRuleLine';
import type { ChargingRule } from '@/features/charging/chargingRule';
import type { InvoiceReasons } from '@/services/invoice-service';
import { useDocumentScroll } from '@/components/common/documentFold';
import { useDocumentRefreshControl } from '@/components/common/documentRefresh';

// ============================================================================
// TYPES
// ============================================================================
interface ChargesBreakdown {
  subtotal: number;
  discount: number;
  labour: number;
  tax_amount: number;
  total: number;
}

interface RelatedDocument {
  id: string;
  number: string;
  /** A dispatch's date, shown beside its number. */
  date?: string;
  /** This account may not open the document: it is read as text, not offered as a button (WH-545). */
  closed?: boolean;
  type: 'grn' | 'dispatch';
}

interface InvoiceBreakdownTabProps {
  breakdown: ChargesBreakdown;
  related_documents?: RelatedDocument[];
  on_view_grn?: (grn_id: string) => void;
  on_view_dispatch?: (dispatch_id: string) => void;
  /** Why the discount or zero charge was given and who set it (staff and up). */
  reasons?: InvoiceReasons;
  /** The charging rule the invoice was made with (migration 164), shown in words under the amounts. */
  charging?: ChargingRule;
}

// ============================================================================
// STYLES
// ============================================================================
const makeStyles = (t: ThemeTokens) => ({
  container: { flex: 1, backgroundColor: t.background.base },
  content: { paddingHorizontal: layout.marginCompact, paddingTop: space.md },
  bottomSpacer: { height: space.xxxl },
  card: {
    backgroundColor: t.surface.card,
    borderRadius: radius.card,
    marginBottom: space.md,
    overflow: 'hidden' as const,
    // Flat under the document's tabs: the card above is the only raised thing on the screen.
    ...flatCardEdge(t),
  },
  cardHeader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    padding: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  avatar: {
    width: layout.avatar.md,
    height: layout.avatar.md,
    borderRadius: radius.pill,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginRight: space.md,
    // Icon tiles in a details screen's content are neutral: orange there means only a link or a status.
    backgroundColor: t.status.neutral.background,
  },
  cardTitle: { ...typography.headline, color: t.text.primary, flex: 1 },
  breakdownContainer: { paddingHorizontal: space.lg, paddingVertical: space.sm },
  breakdownRow: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'center' as const,
    gap: space.md,
    paddingVertical: space.md,
    minHeight: layout.rowMinHeight,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  // A row with a reason under it: the line between rows moves below the reason.
  breakdownRowNoted: { borderBottomWidth: 0 },
  reason: { paddingBottom: space.md, gap: space.xxs },
  reasonUnderRow: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border.divider },
  reasonText: { ...typography.footnote, color: t.text.secondary },
  breakdownRowTotal: {
    borderBottomWidth: 0,
    borderTopWidth: 1,
    borderTopColor: t.border.separator,
  },
  breakdownLabel: { ...typography.body, color: t.text.secondary, flex: 1 },
  breakdownValue: {
    ...typography.body,
    color: t.text.primary,
    textAlign: 'right' as const,
    fontVariant: ['tabular-nums' as const],
  },
  discountValue: { color: t.status.positive.text },
  breakdownLabelTotal: { ...typography.headline, color: t.text.primary, flex: 1 },
  breakdownValueTotal: {
    ...typography.headline,
    color: t.text.primary,
    textAlign: 'right' as const,
    fontVariant: ['tabular-nums' as const],
  },
  documentsContainer: { paddingVertical: space.xs },
  docSectionBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border.divider },
  docButton: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    gap: space.md,
    minHeight: touchTarget,
  },
  docButtonPressed: { backgroundColor: t.surface.cardPressed },
  docNumber: {
    ...typography.body,
    fontWeight: fontWeight.medium,
    color: t.text.primary,
    flex: 1,
    fontVariant: ['tabular-nums' as const],
  },
});

type Styles = ReturnType<typeof makeStyles>;

// The tab's first heading: the content's own space.md already stands under the tab row.
const FIRST_HEADING = { paddingTop: 0 } as const;
// A heading inside the related documents card, over its rows.
const CARD_HEADING = { paddingTop: space.sm, paddingBottom: space.xs } as const;

// ============================================================================
// SUB-COMPONENTS
// ============================================================================
const BreakdownRow = ({
  label,
  value,
  isDiscount = false,
  noted = false,
  styles,
}: {
  label: string;
  value: string;
  isDiscount?: boolean;
  /** A reason follows under the row. */
  noted?: boolean;
  styles: Styles;
}) => (
  <View
    style={[styles.breakdownRow, noted && styles.breakdownRowNoted]}
    accessible
    accessibilityLabel={`${label}, ${value}`}
  >
    <Text style={styles.breakdownLabel}>{label}</Text>
    <Text style={[styles.breakdownValue, isDiscount && styles.discountValue]}>{value}</Text>
  </View>
);

// The reason of a discount or a zero charge under the amounts row it explains, and who set it when (staff and up).
const ReasonLine = ({
  label,
  reason,
  by,
  at,
  underRow = false,
  testID,
  styles,
}: {
  label: string;
  reason: string;
  by?: string | null;
  at?: string | null;
  /** Draws the line between rows below the reason (not under the total). */
  underRow?: boolean;
  testID: string;
  styles: Styles;
}) => {
  const named = by !== null && by !== undefined && by !== '';
  const setOn = at ?? undefined;
  const shownDate = toDate(setOn) ? formatDate(setOn) : '';
  const spokenDate = toDate(setOn) ? formatSpokenDate(setOn) : '';
  const text = tr('invoice.breakdown.reasonLine', { label, reason });
  const setBy = named ? tr('invoice.details.setBy', { name: by, date: shownDate }) : '';
  const spoken = named ? `${text}, ${tr('invoice.details.setBy', { name: by, date: spokenDate })}` : text;
  return (
    <View style={[styles.reason, underRow && styles.reasonUnderRow]} accessible accessibilityLabel={spoken} testID={testID}>
      <Text style={styles.reasonText}>{text}</Text>
      {setBy === '' ? null : <Text style={styles.reasonText}>{setBy}</Text>}
    </View>
  );
};

// ============================================================================
// COMPONENT
// ============================================================================
export const InvoiceBreakdownTab: React.FC<InvoiceBreakdownTabProps> = ({
  breakdown,
  related_documents = [],
  on_view_grn,
  on_view_dispatch,
  reasons,
  charging,
}) => {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const refreshControl = useDocumentRefreshControl();
  const foldScroll = useDocumentScroll();

  const handleDocumentPress = (doc: RelatedDocument) => {
    if (doc.type === 'grn' && on_view_grn) {
      on_view_grn(doc.id);
    } else if (doc.type === 'dispatch' && on_view_dispatch) {
      on_view_dispatch(doc.id);
    }
  };

  const saved = savedInvoiceAmounts(breakdown);
  const isDiscount = breakdown.discount > 0;
  const adjustmentValue = isDiscount
    ? formatInvoiceDeduction(saved.adjustmentAmount)
    : `+${formatInvoiceAmount(saved.adjustmentAmount)}`;

  const discountReason = reasons?.discountReason ?? '';
  const zeroChargeReason = reasons?.zeroChargeReason ?? '';
  // Under the discount (or surcharge) row; where that row would be when the amounts have none, so a saved reason always shows.
  const discountReasonLine = discountReason === '' ? null : (
    <ReasonLine
      label={tr('invoice.label.discountReason')}
      reason={discountReason}
      by={reasons?.discountSetByName}
      at={reasons?.discountSetAt}
      underRow
      testID="invoice-discount-reason"
      styles={styles}
    />
  );

  const grnDocs = related_documents.filter(doc => doc.type === 'grn');
  const dispatchDocs = related_documents.filter(doc => doc.type === 'dispatch');

  // A GRN row reads "View GRN N"; a dispatch row shows and reads its number and date.
  const documentTexts = (doc: RelatedDocument) => {
    const number = formatIdentifier(doc.number);
    if (doc.type === 'grn') {
      return { text: tr('invoice.label.grnNumber', { number }), spoken: tr('invoice.label.viewGrnNumber', { number }) };
    }
    const named = tr('invoice.label.dispatchNumber', { number });
    if (!toDate(doc.date)) return { text: named, spoken: named };
    return {
      text: tr('invoice.breakdown.dispatchRow', { number, date: formatDate(doc.date) }),
      spoken: `${named}, ${formatSpokenDate(doc.date)}`,
    };
  };

  const renderDocumentButton = (
    doc: RelatedDocument,
    iconName: IconName,
    hasNavigation: boolean,
  ) => {
    const { text, spoken } = documentTexts(doc);
    if (doc.closed) {
      return (
        <View key={doc.id} style={styles.docButton} accessible accessibilityLabel={spoken}>
          <Icon name={iconName} size={iconSize.md} color={t.icon.secondary} />
          <Text style={styles.docNumber}>{text}</Text>
        </View>
      );
    }
    return (
      <Pressable
        key={doc.id}
        style={({ pressed }) => [styles.docButton, pressed && hasNavigation && styles.docButtonPressed]}
        onPress={() => handleDocumentPress(doc)}
        disabled={!hasNavigation}
        accessibilityRole="button"
        accessibilityLabel={spoken}
        accessibilityState={{ disabled: !hasNavigation }}
      >
        <Icon name={iconName} size={iconSize.md} color={t.icon.secondary} />
        <Text style={styles.docNumber}>{text}</Text>
        {hasNavigation && (
          <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
        )}
      </Pressable>
    );
  };

  return (
    <ScrollView
      {...foldScroll}
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
    >
      {/* SECTION: CHARGES BREAKDOWN */}
      <SectionHeader title={tr('invoice.breakdown.chargesBreakdown')} inset={false} style={FIRST_HEADING} />
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.avatar}>
            <Icon name="chart-pie" size={iconSize.lg} color={t.text.secondary} />
          </View>
          <Text style={styles.cardTitle}>{tr('invoice.breakdown.savedAmounts')}</Text>
        </View>

        <View style={styles.breakdownContainer}>
          <BreakdownRow
            label={tr('invoice.label.netBeforeTax')}
            value={formatInvoiceAmount(saved.netBeforeTax)}
            styles={styles}
          />

          {saved.hasAdjustment && (
            <BreakdownRow
              label={tr(saved.isSurcharge ? 'invoice.label.surchargeIncluded' : 'invoice.label.discountIncluded')}
              value={adjustmentValue}
              isDiscount={isDiscount}
              noted={discountReasonLine !== null}
              styles={styles}
            />
          )}
          {discountReasonLine}

          {breakdown.labour > 0 && (
            <BreakdownRow
              label={tr('invoice.label.labourIncluded')}
              value={formatInvoiceAmount(breakdown.labour)}
              styles={styles}
            />
          )}

          <BreakdownRow
            label={tr('invoice.label.tax')}
            value={formatInvoiceAmount(breakdown.tax_amount)}
            styles={styles}
          />

          <View
            style={[styles.breakdownRow, styles.breakdownRowTotal]}
            accessible
            accessibilityLabel={`${tr('invoice.label.totalAmount')}, ${formatInvoiceAmount(breakdown.total)}`}
          >
            <Text style={styles.breakdownLabelTotal}>{tr('invoice.label.totalAmount')}</Text>
            <Text style={styles.breakdownValueTotal}>{formatInvoiceAmount(breakdown.total)}</Text>
          </View>
          {zeroChargeReason === '' ? null : (
            <ReasonLine
              label={tr('invoice.label.zeroChargeReason')}
              reason={zeroChargeReason}
              by={reasons?.zeroChargeSetByName}
              at={reasons?.zeroChargeSetAt}
              testID="invoice-zero-charge-reason"
              styles={styles}
            />
          )}
          <ChargingRuleLine rule={charging} testID="invoice-breakdown-charging" />
        </View>
      </View>

      {/* SECTION: RELATED DOCUMENTS */}
      {related_documents.length > 0 && (
        <>
          <SectionHeader title={tr('invoice.breakdown.relatedDocuments')} inset={false} />
          <View style={styles.card}>
            <View style={styles.documentsContainer}>
              {grnDocs.length > 0 && (
                <View>
                  <SectionHeader title={tr('invoice.breakdown.grns')} style={CARD_HEADING} />
                  {grnDocs.map(doc => renderDocumentButton(doc, 'package-down', !!on_view_grn))}
                </View>
              )}

              {dispatchDocs.length > 0 && (
                <View style={grnDocs.length > 0 && styles.docSectionBorder}>
                  <SectionHeader
                    title={tr('invoice.breakdown.dispatches')}
                    count={dispatchDocs.length}
                    countLabel={formatNumber(dispatchDocs.length)}
                    style={CARD_HEADING}
                  />
                  {dispatchDocs.map(doc =>
                    renderDocumentButton(doc, 'truck-delivery-outline', !!on_view_dispatch)
                  )}
                </View>
              )}
            </View>
          </View>
        </>
      )}

      <View style={styles.bottomSpacer} />
    </ScrollView>
  );
};
