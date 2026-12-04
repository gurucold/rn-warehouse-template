/**
 * InvoiceOverviewTab Component
 *
 * Overview of an invoice (style guide §14.2): customer, linked GRN, financial
 * summary (§13.11), notes and actions. Uses the shared overview-tab section
 * header, notes and actions components.
 */

import React from 'react';
import { View, Text, ScrollView, Pressable, Linking, StyleSheet } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import {
  NotesSection,
  ActionsSection,
} from '@/components/common/overview-tab';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, layout, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { flatCardEdge } from '@/components/common/documentContent';
import { savedInvoiceAmounts, formatInvoiceAmount, formatInvoiceDeduction } from '@/utils/invoiceCalculations';
import { formatDate, formatSpokenDate, toDate, formatFinancialYear, formatMobile } from '@/utils/formatters';
import { t as tr, formatIdentifier } from '@/i18n';
import { useNeedsConnectionV3 } from '@/features/phone-copy/useNeedsConnection';
import type { InvoiceReasons } from '@/services/invoice-service';

// ============================================================================
// TYPES
// ============================================================================
interface CustomerDetails {
  id: string;
  name: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  gst?: string;
  pan?: string;
  email?: string;
  mobile?: string;
}

interface GRNDetails {
  id: string;
  number: string;
  date: string;
  supervisor_name?: string;
  registration?: string;
}

interface FinancialSummary {
  subtotal: number;
  discount: number;
  labour: number;
  tax_amount: number;
  total: number;
}

interface InvoiceOverviewTabProps {
  customer_details?: CustomerDetails;
  grn_details?: GRNDetails;
  financial_summary: FinancialSummary;
  financial_year?: string;
  /** Why the discount or zero charge was given and who set it (staff and up). */
  reasons?: InvoiceReasons;
  notes?: string;
  invoice_number?: string;
  invoice_id?: string;
  on_view_grn?: (grn_id: string) => void;
  /** Cancel the invoice (administrators and supervisors; the page asks for the reason). */
  on_cancel_invoice?: () => void;
  /** Delete the invoice (administrators and supervisors, live or cancelled; the page asks the one question). */
  on_delete_invoice?: () => void;
  can_edit?: boolean;
  can_cancel?: boolean;
  can_delete?: boolean;
  is_deleting?: boolean;
  is_cancelling?: boolean;
  /** Migration 134: when and why the invoice was cancelled (null or absent when it is not); who, for staff and up. */
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  cancelled_by_name?: string | null;
  on_share_pdf?: () => void;
  is_share_loading?: boolean;
  on_print?: () => void;
  is_print_loading?: boolean;
  /** WH-151: the document type and its GST facts, drawn between the reference and the amounts. */
  gst_card?: React.ReactNode;
}

const formatDisplayDate = (value?: string) => (toDate(value) ? formatDate(value) : '');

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
  cardPressed: { backgroundColor: t.surface.cardPressed },
  objectCellHeader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    padding: space.lg,
    minHeight: layout.objectCellMinHeight,
  },
  avatar: {
    width: layout.avatar.md,
    height: layout.avatar.md,
    borderRadius: radius.pill,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginRight: space.md,
    backgroundColor: t.brand.subtle,
  },
  objectCellContent: { flex: 1 },
  objectCellLabel: { ...typography.footnote, color: t.text.secondary, marginBottom: space.xxs },
  objectCellHeadline: { ...typography.headline, color: t.text.primary },
  objectCellSubheadline: { ...typography.subhead, color: t.text.secondary, marginTop: space.xxs },
  detailsContainer: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.border.divider,
    gap: space.sm,
  },
  detailRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.sm },
  detailText: { ...typography.subhead, color: t.text.primary, flex: 1 },
  taxChipsRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: space.sm },
  taxChip: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    backgroundColor: t.status.neutral.background,
    paddingHorizontal: space.md,
    paddingVertical: space.s6,
    borderRadius: radius.pill,
    gap: space.xs,
  },
  taxChipLabel: { ...typography.caption1, color: t.status.neutral.text, fontWeight: fontWeight.semibold },
  taxChipValue: { ...typography.caption1, color: t.text.primary, fontVariant: ['tabular-nums' as const] },
  contactAction: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    minHeight: touchTarget,
    gap: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.border.divider,
  },
  contactActionText: { ...typography.body, color: t.brand.tint, flex: 1 },
  financialRow: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'center' as const,
    gap: space.md,
    paddingVertical: space.sm,
  },
  financialLabel: { ...typography.body, color: t.text.secondary, flexShrink: 1 },
  financialValue: {
    ...typography.body,
    color: t.text.primary,
    textAlign: 'right' as const,
    fontVariant: ['tabular-nums' as const],
  },
  discountValue: { color: t.status.positive.text },
  reasonRow: { paddingVertical: space.sm, gap: space.xs },
  reasonText: { ...typography.body, color: t.text.primary },
  reasonMeta: { ...typography.footnote, color: t.text.secondary },
  financialRowTotal: {
    paddingTop: space.md,
    marginTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: t.border.separator,
  },
  financialLabelTotal: { ...typography.headline, color: t.text.primary },
  financialValueTotal: {
    ...typography.headline,
    color: t.text.primary,
    textAlign: 'right' as const,
    fontVariant: ['tabular-nums' as const],
  },
});

// ============================================================================
// COMPONENT
// ============================================================================
const FIRST_HEADING = { paddingTop: 0 } as const;

export const InvoiceOverviewTab: React.FC<InvoiceOverviewTabProps> = ({
  customer_details,
  grn_details,
  financial_summary,
  financial_year,
  reasons,
  notes,
  invoice_number,
  invoice_id,
  on_view_grn,
  on_cancel_invoice,
  on_delete_invoice,
  can_edit = false,
  can_cancel = false,
  can_delete = false,
  is_deleting = false,
  is_cancelling = false,
  cancelled_at,
  cancel_reason,
  cancelled_by_name,
  on_share_pdf,
  is_share_loading = false,
  on_print,
  is_print_loading = false,
  gst_card,
}) => {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  // Every action of this section needs the server (WH-348, Design 2.5): disabled offline, one line says so.
  const needsConnection = useNeedsConnectionV3();

  const handlePhonePress = (phone: string) => {
    Linking.openURL(`tel:${phone}`);
  };

  const handleEmailPress = (email: string) => {
    Linking.openURL(`mailto:${email}`);
  };

  const handleGRNPress = () => {
    if (grn_details && on_view_grn) {
      on_view_grn(grn_details.id);
    }
  };

  // Invoice-specific Customer Card with address and tax details
  const renderCustomerCard = () => {
    if (!customer_details) return null;

    return (
      <View style={styles.card}>
        <View style={styles.objectCellHeader} accessible accessibilityLabel={`${tr('common.customer')}, ${customer_details.name}`}>
          <View style={styles.avatar}>
            <Icon name="account-outline" size={iconSize.lg} color={t.brand.tint} />
          </View>
          <View style={styles.objectCellContent}>
            <Text style={styles.objectCellLabel}>{tr('common.customer')}</Text>
            <Text style={styles.objectCellHeadline} numberOfLines={2}>{customer_details.name}</Text>
          </View>
        </View>

        {/* Address & Tax Info */}
        {(customer_details.address || customer_details.city || customer_details.gst || customer_details.pan) && (
          <View style={styles.detailsContainer}>
            {(customer_details.address || customer_details.city) && (
              <View style={styles.detailRow}>
                <Icon name="map-marker-outline" size={iconSize.md} color={t.icon.secondary} />
                <Text style={styles.detailText}>
                  {[
                    customer_details.address,
                    customer_details.city,
                    customer_details.state,
                    customer_details.pincode,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </Text>
              </View>
            )}

            {(customer_details.gst || customer_details.pan) && (
              <View style={styles.taxChipsRow}>
                {customer_details.gst && (
                  <View style={styles.taxChip} accessible accessibilityLabel={`${tr('invoice.label.gst')} ${customer_details.gst}`}>
                    <Text style={styles.taxChipLabel} maxFontSizeMultiplier={1.6}>{tr('invoice.label.gst')}</Text>
                    <Text style={styles.taxChipValue} maxFontSizeMultiplier={1.6}>{customer_details.gst}</Text>
                  </View>
                )}
                {customer_details.pan && (
                  <View style={styles.taxChip} accessible accessibilityLabel={`${tr('invoice.label.pan')} ${customer_details.pan}`}>
                    <Text style={styles.taxChipLabel} maxFontSizeMultiplier={1.6}>{tr('invoice.label.pan')}</Text>
                    <Text style={styles.taxChipValue} maxFontSizeMultiplier={1.6}>{customer_details.pan}</Text>
                  </View>
                )}
              </View>
            )}
          </View>
        )}

        {/* Contact Actions */}
        {customer_details.mobile && (
          <Pressable
            style={({ pressed }) => [styles.contactAction, pressed && styles.cardPressed]}
            onPress={() => handlePhonePress(customer_details.mobile!)}
            accessibilityRole="button"
            accessibilityLabel={tr('invoice.details.callA11y', { name: customer_details.name, mobile: formatMobile(customer_details.mobile) })}
          >
            <Icon name="phone-outline" size={iconSize.md} color={t.brand.tint} />
            <Text style={styles.contactActionText}>{formatMobile(customer_details.mobile)}</Text>
            <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
          </Pressable>
        )}

        {customer_details.email && (
          <Pressable
            style={({ pressed }) => [styles.contactAction, pressed && styles.cardPressed]}
            onPress={() => handleEmailPress(customer_details.email!)}
            accessibilityRole="button"
            accessibilityLabel={tr('invoice.details.emailA11y', { name: customer_details.name, email: customer_details.email })}
          >
            <Icon name="email-outline" size={iconSize.md} color={t.brand.tint} />
            <Text style={styles.contactActionText}>{customer_details.email}</Text>
            <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
          </Pressable>
        )}
      </View>
    );
  };

  // GRN Reference Card with navigation
  const renderGRNReferenceCard = () => {
    if (!grn_details) return null;
    const grnDate = formatDisplayDate(grn_details.date);

    return (
      <Pressable
        style={({ pressed }) => [styles.card, pressed && on_view_grn && styles.cardPressed]}
        onPress={handleGRNPress}
        disabled={!on_view_grn}
        accessibilityRole={on_view_grn ? 'button' : undefined}
        accessibilityLabel={`${tr('invoice.label.grnNumber', { number: formatIdentifier(grn_details.number) })}${grnDate ? `, ${formatSpokenDate(grn_details.date)}` : ''}`}
        accessibilityHint={on_view_grn ? tr('invoice.details.opensGrnHint') : undefined}
      >
        <View style={styles.objectCellHeader}>
          <View style={styles.avatar}>
            <Icon name="package-down" size={iconSize.lg} color={t.brand.tint} />
          </View>
          <View style={styles.objectCellContent}>
            <Text style={styles.objectCellLabel}>{tr('invoice.details.linkedGrn')}</Text>
            <Text style={styles.objectCellHeadline}>{tr('invoice.label.grnNumber', { number: formatIdentifier(grn_details.number) })}</Text>
          </View>
          {on_view_grn && (
            <Icon name="chevron-right" size={iconSize.lg} color={t.icon.secondary} />
          )}
        </View>

        {(grnDate || grn_details.supervisor_name || grn_details.registration) && (
          <View style={styles.detailsContainer}>
            {grnDate ? (
              <View style={styles.detailRow}>
                <Icon name="calendar-outline" size={iconSize.md} color={t.icon.secondary} />
                <Text style={styles.detailText}>{grnDate}</Text>
              </View>
            ) : null}
            {grn_details.supervisor_name && (
              <View style={styles.detailRow}>
                <Icon name="account-tie-outline" size={iconSize.md} color={t.icon.secondary} />
                <Text style={styles.detailText}>{grn_details.supervisor_name}</Text>
              </View>
            )}
            {grn_details.registration && (
              <View style={styles.detailRow}>
                <Icon name="truck-outline" size={iconSize.md} color={t.icon.secondary} />
                <Text style={styles.detailText}>{grn_details.registration}</Text>
              </View>
            )}
          </View>
        )}
      </Pressable>
    );
  };

  const saved = savedInvoiceAmounts(financial_summary);
  const isDiscount = !saved.isSurcharge;
  const adjustmentText = isDiscount
    ? formatInvoiceDeduction(saved.adjustmentAmount)
    : `+${formatInvoiceAmount(saved.adjustmentAmount)}`;

  const renderFinancialRow = (label: string, value: string, valueStyle?: object) => (
    <View style={styles.financialRow} accessible accessibilityLabel={`${label}, ${value}`}>
      <Text style={styles.financialLabel}>{label}</Text>
      <Text style={[styles.financialValue, valueStyle]}>{value}</Text>
    </View>
  );

  // The reason of a discount or a zero charge, and who set it when (staff and up; nothing when there is none).
  const renderReason = (label: string, reason?: string | null, by?: string | null, at?: string | null, testID?: string) => {
    if (!reason) return null;
    const setBy = by ? tr('invoice.details.setBy', { name: by, date: formatDisplayDate(at ?? undefined) }) : '';
    const spokenSetBy = by ? tr('invoice.details.setBy', { name: by, date: toDate(at ?? undefined) ? formatSpokenDate(at) : '' }) : '';
    return (
      <View style={styles.reasonRow} accessible accessibilityLabel={`${label}, ${reason}${spokenSetBy ? `, ${spokenSetBy}` : ''}`} testID={testID}>
        <Text style={styles.financialLabel}>{label}</Text>
        <Text style={styles.reasonText}>{reason}</Text>
        {setBy ? <Text style={styles.reasonMeta}>{setBy}</Text> : null}
      </View>
    );
  };

  // Financial Summary Card
  const renderFinancialSummaryCard = () => (
    <View style={styles.card}>
      <View style={styles.objectCellHeader}>
        <View style={styles.avatar}>
          <Icon name="currency-inr" size={iconSize.lg} color={t.brand.tint} />
        </View>
        <View style={styles.objectCellContent}>
          <Text style={styles.objectCellHeadline}>{tr('invoice.review.amounts')}</Text>
          {financial_year && (
            <Text style={styles.objectCellSubheadline}>{tr('invoice.details.financialYearValue', { year: formatFinancialYear(financial_year) })}</Text>
          )}
        </View>
      </View>

      <View style={styles.detailsContainer}>
        {renderFinancialRow(tr('invoice.label.netBeforeTax'), formatInvoiceAmount(saved.netBeforeTax))}

        {saved.hasAdjustment &&
          renderFinancialRow(
            tr(saved.isSurcharge ? 'invoice.label.surchargeIncluded' : 'invoice.label.discountIncluded'),
            adjustmentText,
            isDiscount ? styles.discountValue : undefined
          )}

        {financial_summary.labour > 0 &&
          renderFinancialRow(tr('invoice.label.labourIncluded'), formatInvoiceAmount(financial_summary.labour))}

        {renderFinancialRow(tr('invoice.label.tax'), formatInvoiceAmount(financial_summary.tax_amount))}

        <View
          style={[styles.financialRow, styles.financialRowTotal]}
          accessible
          accessibilityLabel={`${tr('invoice.label.totalAmount')}, ${formatInvoiceAmount(financial_summary.total)}`}
        >
          <Text style={styles.financialLabelTotal}>{tr('invoice.label.totalAmount')}</Text>
          <Text style={styles.financialValueTotal}>{formatInvoiceAmount(financial_summary.total)}</Text>
        </View>

        {renderReason(tr('invoice.label.discountReason'), reasons?.discountReason, reasons?.discountSetByName, reasons?.discountSetAt, 'invoice-discount-reason')}
        {renderReason(tr('invoice.label.zeroChargeReason'), reasons?.zeroChargeReason, reasons?.zeroChargeSetByName, reasons?.zeroChargeSetAt, 'invoice-zero-charge-reason')}
      </View>
    </View>
  );

  const cancelledOn = cancelled_at
    ? cancelled_by_name
      ? tr('invoice.cancel.onBy', { date: formatDisplayDate(cancelled_at), name: cancelled_by_name })
      : tr('invoice.cancel.on', { date: formatDisplayDate(cancelled_at) })
    : '';
  const cancelledSpoken = cancelled_at
    ? [tr('invoice.cancel.banner'), cancelledOn, cancel_reason ? tr('invoice.cancel.reasonLabel', { reason: cancel_reason }) : ''].filter(Boolean).join('. ')
    : '';

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* SECTION: CANCELLED (migration 134) */}
      {cancelled_at ? (
        <View style={styles.card} accessible accessibilityLabel={cancelledSpoken} testID="invoice-cancelled-card">
          <View style={styles.detailsContainer}>
            <Text style={styles.reasonText}>{tr('invoice.cancel.banner')}</Text>
            <Text style={styles.reasonMeta}>{cancelledOn}</Text>
            {cancel_reason ? <Text style={styles.reasonText}>{tr('invoice.cancel.reasonLabel', { reason: cancel_reason })}</Text> : null}
          </View>
        </View>
      ) : null}

      {/* SECTION: CUSTOMER */}
      {customer_details && (
        <>
          {/* Without the cancelled card this is the tab's first heading: content's space.md already stands under the tab row. */}
          <SectionHeader title={tr('common.customer')} inset={false} style={cancelled_at ? undefined : FIRST_HEADING} />
          {renderCustomerCard()}
        </>
      )}

      {/* SECTION: LINKED GRN */}
      {grn_details && (
        <>
          <SectionHeader title={tr('invoice.details.reference')} inset={false} />
          {renderGRNReferenceCard()}
        </>
      )}

      {/* SECTION: DOCUMENT TYPE AND GST (WH-151) */}
      {gst_card ? (
        <>
          <SectionHeader title={tr('gst.detail.section')} inset={false} />
          {gst_card}
        </>
      ) : null}

      {/* SECTION: FINANCIAL SUMMARY */}
      <SectionHeader title={tr('invoice.details.financialSummary')} inset={false} />
      {renderFinancialSummaryCard()}

      {/* SECTION: NOTES */}
      {notes && <NotesSection note={notes} />}

      {/* SECTION: ACTIONS */}
      <ActionsSection
        entity="invoice"
        entityNumber={invoice_number}
        entityId={invoice_id || 'invoice'}
        onSharePDF={on_share_pdf}
        isShareLoading={is_share_loading}
        onPrint={on_print}
        isPrintLoading={is_print_loading}
        canEdit={can_edit}
        // Cancel invoice (live invoices) and Delete invoice (live and cancelled): the page asks its own question for each
        // (the reason for Cancel, the one confirmation for Delete), so the section asks none.
        secondAction={
          can_cancel && on_cancel_invoice
            ? { label: tr('invoice.cancel.action'), icon: 'cancel', onPress: on_cancel_invoice, busy: is_cancelling, busyLabel: tr('invoice.cancel.busy') }
            : undefined
        }
        canDelete={can_delete}
        onDelete={on_delete_invoice}
        isDeleting={is_deleting}
        deleteLabel={tr('invoice.details.deleteConfirm')}
        deleteBusyLabel={tr('common.deleting')}
        confirmDelete={false}
        testIDPrefix="invoice-details"
        needsConnectionTestId={needsConnection ? 'invoice-details-actions-needs-connection' : undefined}
      />

      {/* Bottom Spacing */}
      <View style={styles.bottomSpacer} />
    </ScrollView>
  );
};
