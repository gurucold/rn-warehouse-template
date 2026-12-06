/**
 * Invoice history report (C4): the invoices of a period, what was paid and
 * what is pending, and the period month by month.
 *
 * Built on the report layer (docs/STYLE_GUIDE.md §14.10): useReportScope says
 * whose invoices, useReportFilters holds the period, search, sort and the
 * payment choice, useReportQuery the data, and ReportScaffold draws every
 * state. A warehouse role sees every customer and opens one by pushing this
 * route with `?customerId=`, so the phone's back button and the header's agree.
 */

import React, { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import {
  FactLines,
  ReportCustomerCard,
  ReportCustomerPicker,
  ReportDateHeading,
  ReportLastCustomer,
  ReportNoCustomer,
  ReportScaffold,
  type KPIItem,
  type ReportHeaderAction,
} from '@/components/reports';
import { ONE_LINE, makeTableStyles, numberColumnWidth, rowWidth, useTableLayout, type TableLayout } from '@/components/common/DetailTable';
import { invoicePaymentStatus } from '@/components/reports/invoicePaymentStatus';
import { createAppColumnHelper, useAppTable } from '@/components/table/appTable';
import { DataTable } from '@/components/table/DataTable';
import { StatusTag } from '@/components/ui';
import { HighlightedText, matchesAnyWord } from '@/features/filters/components/HighlightedText';
import { isLongestPeriod, type ReportPeriod } from '@/features/filters/configs/reports';
import {
  INVOICE_HISTORY_CUSTOMER,
  INVOICE_HISTORY_CUSTOMERS,
  invoiceCustomersView,
  invoiceRecordsView,
} from '@/features/filters/configs/reports/invoiceHistory';
import { invoiceMonths, invoiceMonthsHavePaise, invoiceMonthTotals, type InvoiceMonth, type InvoiceMonthTotals } from '@/features/filters/configs/reports/invoiceMonths';
import { invoicePayment, isCancelledInvoice } from '@/features/filters/configs/reports/invoicePayment';
import { reportPdfSort } from '@/features/reports/reportPdfSort';
import { reportById } from '@/features/reports/reportRegistry';
import { changeCustomerAction, exportHeaderActions, longestPeriodAction } from '@/features/reports/reportActions';
import { useReportExport } from '@/features/reports/useReportExport';
import { useReportFilters } from '@/features/reports/useReportFilters';
import { useReportQuery } from '@/features/reports/useReportQuery';
import { useReportScope, type ReportScope } from '@/features/reports/useReportScope';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { backendHasFeature } from '@/config/backendFeatures';
import { localizeDigits, t as tr, formatIdentifier } from '@/i18n';
import { getAllInvoiceHistory, getCustomerInvoiceHistory } from '@/services/reporting/invoice-history-service';
import type { ReportCustomerRef } from '@/store/slices/reportPrefsSlice';
import { iconSize, layout, radius, space, typography, type ThemeTokens } from '@/theme/tokens';
import type {
  AllInvoiceHistoryData,
  CustomerInvoiceSummary,
  InvoiceHistoryData,
  InvoiceHistoryRecord,
} from '@/types/report.types';
import { formatCount, formatCurrency, formatIndiaDate, formatIndiaSpokenDate, formatMonth, formatNumber, indiaDay } from '@/utils/formatters';
import { formatInvoiceAmount } from '@/utils/invoiceCalculations';
import { invoiceLabelOf } from '@/utils/invoiceLabel';

const REPORT_ID = 'invoice-history';

/** Totals in summaries: Indian grouping, rupee sign, no decimals (style guide §12.3). */
const formatSummaryAmount = (amount: number | null | undefined): string =>
  formatCurrency(Math.round(Number(amount) || 0), { maximumFractionDigits: 0 });

/** An invoice amount with the language's digits ("₹1,250.00"). */
const formatAmount = (amount: number | null | undefined): string => localizeDigits(formatInvoiceAmount(amount));

const makeStyles = (t: ThemeTokens) => ({
  // A card per row, spaced by its own bottom margin.
  card: {
    marginHorizontal: layout.marginCompact,
    marginBottom: space.sm,
    backgroundColor: t.surface.card,
    borderRadius: radius.card,
    ...t.shadow[2],
  },
  cardClip: { borderRadius: radius.card, overflow: 'hidden' as const },
  cardPressed: { backgroundColor: t.surface.cardPressed },

  // Monthly breakdown, between the status line and the invoices
  monthly: { marginBottom: space.md },
  // The table is a card of its own with the card margins (DataTable): its extra top and bottom space is taken back,
  // so the header button and the invoices keep their distance.
  monthlyTable: { marginTop: -space.md, marginBottom: -space.xxl },
  monthlyHeader: {
    marginHorizontal: layout.marginCompact,
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'center' as const,
    minHeight: layout.rowMinHeight,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    backgroundColor: t.surface.card,
    borderRadius: radius.card,
    ...t.shadow[2],
  },
  monthlyHeaderOpen: { marginBottom: space.sm },
  monthlyTitleRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.sm, flexShrink: 1 },
  monthlyTitle: { ...typography.headline, color: t.text.primary, flexShrink: 1 },

  objectCell: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: layout.objectCellMinHeight,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.md,
  },
  objectIcon: {
    width: layout.avatar.md,
    height: layout.avatar.md,
    borderRadius: radius.button,
    backgroundColor: t.brand.subtle,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  objectContent: { flex: 1, gap: space.xxs },
  title: { ...typography.headline, color: t.text.primary },
  subtitle: { ...typography.subhead, color: t.text.secondary },
  footnote: { ...typography.footnote, color: t.text.secondary },
  figures: { alignItems: 'flex-end' as const, gap: space.xs },
  amount: { ...typography.headline, color: t.text.primary, fontVariant: ['tabular-nums' as const], textAlign: 'right' as const },
  amountLabel: { ...typography.footnote, color: t.text.secondary, fontVariant: ['tabular-nums' as const] },

  // What is paid and what is pending of a part-paid invoice: a line under the cell, in line with its
  // text (as the foot row of a GRN activity card), where two amounts have the card's width. Its text is
  // the figures' footnote (`amountLabel`).
  objectCellOverFacts: { paddingBottom: space.sm },
  paymentFacts: {
    gap: space.xxs,
    paddingBottom: space.md,
    paddingLeft: space.lg + layout.avatar.md + space.md,
    paddingRight: space.lg,
  },
});

// ============================================================================
// Whose invoices
// ============================================================================

export default function InvoiceHistoryScreen() {
  const scope = useReportScope(REPORT_ID);
  const { level } = scope;
  switch (level.kind) {
    case 'none':
      return <ReportNoCustomer title={tr('reports.titles.invoiceHistory')} />;
    case 'choose':
      return <ReportCustomerPicker title={tr('reports.titles.invoiceHistory')} onPick={scope.chooseCustomer} />;
    case 'customers':
      return <CustomersReport scope={scope} />;
    case 'customer':
      // Keyed by the customer, so nothing of one customer's view is carried into another's.
      return (
        <CustomerReport
          key={level.customerId}
          customerId={level.customerId}
          customerName={level.customerName}
          onChangeCustomer={scope.changeCustomer}
        />
      );
  }
}

/** "No invoices in this period", and a longer period to try unless there is none. */
const emptyState = (period: ReportPeriod) => ({
  icon: 'file-document-outline' as const,
  title: tr('reports.invoiceHistory.emptyTitle'),
  description: isLongestPeriod(period) ? undefined : tr('reports.invoiceHistory.emptyDescription'),
});

// ============================================================================
// Every customer
// ============================================================================

const customerKey = (customer: CustomerInvoiceSummary) => customer.customer_id;

function CustomersReport({ scope }: { scope: ReportScope }) {
  const filters = useReportFilters(INVOICE_HISTORY_CUSTOMERS);
  const { period, view } = filters.request;
  const query = useReportQuery<AllInvoiceHistoryData>({
    serverOnly: true,
    key: [REPORT_ID, 'customers', period.from, period.to],
    fetch: () => getAllInvoiceHistory({ fromDate: period.from, toDate: period.to }),
    fallbackError: tr('reports.invoiceHistory.loadError'),
  });
  const { data } = query;
  const rows = useMemo(() => invoiceCustomersView(data?.by_customer ?? [], view), [data, view]);
  const kpis = useMemo<KPIItem[] | undefined>(
    () =>
      data && [
        { icon: 'file-document-outline', value: data.summary.total_invoices, label: tr('reports.invoiceHistory.invoices'), variant: 'primary' },
        // `total_amount` is the sum of the invoices' totals, right on every server: `net_amount` counts
        // labour and tax twice before backend migration 61.
        { icon: 'currency-inr', value: formatSummaryAmount(data.summary.total_amount), label: tr('common.amount'), variant: 'secondary' },
      ],
    [data]
  );

  const { exportPdf, busy, available } = useReportExport({
    buildRequest: () => ({ report: REPORT_ID, from: period.from, to: period.to, sort: reportPdfSort(REPORT_ID, 'customers', view.sort) }),
    filenameParts: () => ({ title: reportById(REPORT_ID)?.title }),
    // The PDF does not apply the search: the person is told before the export (useReportExport).
    unappliedSearch: () => (view.words.length > 0 ? { query: filters.search, count: rows.length } : null),
  });
  const actions = useMemo(() => exportHeaderActions({ exportPdf, busy, available }), [exportPdf, busy, available]);

  const { openCustomer, lastCustomer } = scope;
  const renderRow = useCallback(
    (customer: CustomerInvoiceSummary) => <CustomerRow customer={customer} words={view.words} onOpen={openCustomer} />,
    [view.words, openCustomer]
  );

  return (
    <ReportScaffold
      needsConnectionId={`${REPORT_ID}-needs-connection`}
      serverOnly
      reportId={REPORT_ID}
      title={tr('reports.titles.invoiceHistory')}
      subtitle={tr('reports.shared.allCustomers')}
      actions={actions}
      filters={{ config: INVOICE_HISTORY_CUSTOMERS, state: filters }}
      query={query}
      kpis={kpis}
      status={{ range: period, shown: rows.length, total: data?.by_customer.length }}
      rows={rows}
      renderRow={renderRow}
      keyExtractor={customerKey}
      extraData={view.words}
      noun="customers"
      empty={{ ...emptyState(period), action: longestPeriodAction(period, filters.setField) }}
      errorTitle={tr('reports.invoiceHistory.errorTitle')}
    >
      {lastCustomer && !filters.search ? (
        <ReportLastCustomer customer={lastCustomer} onPress={openCustomer} accessibilityHint={tr('reports.invoiceHistory.customerHint')} />
      ) : null}
    </ReportScaffold>
  );
}

interface CustomerRowProps {
  customer: CustomerInvoiceSummary;
  words: string[];
  onOpen: (customer: ReportCustomerRef) => void;
}

const CustomerRow = memo(function CustomerRow({ customer, words, onOpen }: CustomerRowProps) {
  const styles = useThemedStyles(makeStyles);
  const latest = customer.latest_invoice_date ? formatIndiaDate(customer.latest_invoice_date) : '';
  const facts = [formatCount(customer.invoice_count, 'invoice')];
  if (latest && latest !== '—') facts.push(tr('reports.invoiceHistory.latestInvoice', { date: latest }));
  const amount = formatSummaryAmount(customer.total_amount);
  const amountLabel = tr('common.amount');
  return (
    <View style={styles.card}>
      <View style={styles.cardClip}>
        <ReportCustomerCard
          customerId={customer.customer_id}
          title={customer.customer_name}
          highlightWords={words}
          subtitle={facts}
          value={amount}
          valueLabel={amountLabel}
          onPress={() => onOpen({ id: customer.customer_id, name: customer.customer_name })}
          accessibilityLabel={[customer.customer_name, ...facts, tr('reports.shared.labelValue', { label: amountLabel, value: amount })].join(', ')}
          accessibilityHint={tr('reports.invoiceHistory.customerHint')}
        />
      </View>
    </View>
  );
});

// ============================================================================
// One customer's invoices
// ============================================================================

/** An invoice card, or the date over the invoices of that day (only while sorted by date). */
type InvoiceRow = { kind: 'date'; date: string } | { kind: 'invoice'; invoice: InvoiceHistoryRecord };

/** The invoice date is an instant: its heading is the day it fell on in India, as the monthly table counts it. */
const dayOf = (invoice: InvoiceHistoryRecord) => indiaDay(invoice.invoice_date);

function withDateHeadings(invoices: InvoiceHistoryRecord[]): InvoiceRow[] {
  const rows: InvoiceRow[] = [];
  invoices.forEach((invoice, index) => {
    if (index === 0 || dayOf(invoices[index - 1]) !== dayOf(invoice)) rows.push({ kind: 'date', date: dayOf(invoice) });
    rows.push({ kind: 'invoice', invoice });
  });
  return rows;
}

const invoiceRowKey = (row: InvoiceRow) => (row.kind === 'date' ? `date-${row.date}` : `invoice-${row.invoice.invoice_id}`);
const invoiceRowType = (row: InvoiceRow) => row.kind;
const openInvoice = (invoiceId: string) => {
  if (invoiceId) router.push(`/invoice-details/${invoiceId}`);
};

interface CustomerReportProps {
  customerId: string;
  customerName: string;
  onChangeCustomer?: () => void;
}

function CustomerReport({ customerId, customerName, onChangeCustomer }: CustomerReportProps) {
  const filters = useReportFilters(INVOICE_HISTORY_CUSTOMER, { scope: customerId });
  // Whether the facility records payments (capability `payments`), as the filter context has it.
  const payments = filters.ctx.payments === true;
  const { period, view } = filters.request;
  const query = useReportQuery<InvoiceHistoryData>({
    serverOnly: true,
    key: [REPORT_ID, 'customer', customerId, period.from, period.to],
    fetch: () => getCustomerInvoiceHistory({ customerId, fromDate: period.from, toDate: period.to }),
    fallbackError: tr('reports.invoiceHistory.loadError'),
  });
  const { data } = query;
  const invoices = useMemo(() => invoiceRecordsView(data?.invoices ?? [], view), [data, view]);
  // Headings by day only make sense while the invoices are in date order (§14.5).
  const byDate = view.sort?.field === 'date';
  const rows = useMemo<InvoiceRow[]>(
    () => (byDate ? withDateHeadings(invoices) : invoices.map(invoice => ({ kind: 'invoice', invoice }))),
    [invoices, byDate]
  );
  // The table is built from every invoice of the period, not the ones the search or the choice leaves.
  const months = useMemo(() => invoiceMonths(data?.invoices ?? []), [data]);
  // The Paid and Pending tiles are the table's Total row: one calculation over the period's invoices (what
  // was received on each and what is still owed of its `total`), never the server's paid_amount /
  // pending_amount, which are overstated before backend migration 61 and count a part-paid invoice as paid
  // in full before migration 62. Not what the search or the choice leaves.
  const totals = useMemo(() => invoiceMonthTotals(months), [months]);
  // WH-143 (Product, 2026-11-07): with migration 172 the customer's Paid is the server's linked figure plus the server's
  // `unlinked_paid_amount` (payments of the old accounting link that name no invoice), matching the activity report; a note
  // line says so when the second is above 0. Both figures are the server's; they are only put side by side here.
  const linkedPaid = data?.summary.paid_amount;
  const unlinkedPaid = payments && backendHasFeature('recordPayments') ? data?.summary.unlinked_paid_amount : undefined;
  const paidShown = unlinkedPaid !== undefined && typeof linkedPaid === 'number' ? linkedPaid + unlinkedPaid : totals.paidAmount;
  const kpis = useMemo<KPIItem[] | undefined>(
    () =>
      data && [
        // The count of the list, one invoice per row (the service merges the rows an older server sends per
        // payment), not the server's `summary.total_invoices`, which that server counts once per payment.
        // Every invoice of the period, not the ones the search or the Payment choice leaves; a cancelled one is not counted.
        { icon: 'file-document-outline', value: data.invoices.filter(invoice => !isCancelledInvoice(invoice)).length, label: tr('reports.invoiceHistory.invoices'), variant: 'primary' },
        // The Paid and Pending tiles only where the facility records payments (capability `payments`).
        ...(payments
          ? ([
              {
                icon: 'check-circle',
                value: formatSummaryAmount(paidShown),
                label: tr('reports.invoiceHistory.paidCount', { count: totals.paidCount }),
                variant: 'success',
              },
              {
                icon: 'alert',
                value: formatSummaryAmount(totals.pendingAmount),
                label: tr('reports.invoiceHistory.pendingCount', { count: totals.pendingCount }),
                variant: 'warning',
              },
            ] as KPIItem[])
          : []),
      ],
    [data, totals, payments, paidShown]
  );
  // The PDF follows the Payment choice (only the paid, or only the pending, invoices of the period, which
  // the server tells apart by the same rule) but not the search, which is the screen's own: the person is
  // told so before the export. "All" sends no status. A server that predates the field refuses it
  // ('filter-unsupported'): the person is asked whether to share all the invoices instead, and nothing is
  // shared without that (the choice is never dropped on its own).
  const { exportPdf, busy, available } = useReportExport({
    buildRequest: () => ({
      report: REPORT_ID,
      customer_id: customerId,
      from: period.from,
      to: period.to,
      sort: reportPdfSort(REPORT_ID, 'customer', view.sort),
      ...(view.payment !== 'all' && { status: view.payment }),
    }),
    filenameParts: () => ({ title: reportById(REPORT_ID)?.title, customerName }),
    // The PDF does not apply the search: the person is told before the export (useReportExport).
    unappliedSearch: () => (view.words.length > 0 ? { query: filters.search, count: invoices.length } : null),
  });
  const actions = useMemo<ReportHeaderAction[]>(
    () => [
      ...changeCustomerAction(onChangeCustomer),
      ...exportHeaderActions({ exportPdf, busy, available }),
    ],
    [onChangeCustomer, exportPdf, busy, available]
  );

  const renderRow = useCallback(
    (row: InvoiceRow) =>
      row.kind === 'date' ? (
        <ReportDateHeading date={row.date} />
      ) : (
        <InvoiceCard invoice={row.invoice} words={view.words} showDate={!byDate} payments={payments} onOpen={openInvoice} />
      ),
    [view.words, byDate, payments]
  );

  return (
    <ReportScaffold
      needsConnectionId={`${REPORT_ID}-needs-connection`}
      serverOnly
      reportId={REPORT_ID}
      title={tr('reports.titles.invoiceHistory')}
      subtitle={customerName || undefined}
      actions={actions}
      filters={{ config: INVOICE_HISTORY_CUSTOMER, state: filters }}
      query={query}
      kpis={kpis}
      // As many tiles as the loaded figures: one customer has three.
      kpiPlaceholders={payments ? 3 : 1}
      status={{ range: period, shown: invoices.length, total: data?.invoices.length }}
      rows={rows}
      renderRow={renderRow}
      keyExtractor={invoiceRowKey}
      getRowType={invoiceRowType}
      extraData={view.words}
      noun="invoices"
      empty={{ ...emptyState(period), action: longestPeriodAction(period, filters.setField) }}
      errorTitle={tr('reports.invoiceHistory.errorTitle')}
    >
      {unlinkedPaid !== undefined && unlinkedPaid > 0 ? (
        <UnlinkedNote text={tr('payments.customerReport.includesUnlinked', { amount: formatAmount(unlinkedPaid) })} />
      ) : null}
      {months.length > 0 ? <MonthlyBreakdown months={months} totals={totals} payments={payments} /> : null}
    </ReportScaffold>
  );
}

const makeNoteStyles = (t: ThemeTokens) => ({
  note: { ...typography.footnote, color: t.text.secondary, marginHorizontal: layout.marginCompact, marginTop: space.sm },
});

/** The line under the Paid tile when the customer has payments from before payments were linked to invoices (WH-143). */
function UnlinkedNote({ text }: { text: string }) {
  const styles = useThemedStyles(makeNoteStyles);
  return <Text style={styles.note} testID="invoice-history-unlinked-note">{text}</Text>;
}

// ============================================================================
// Month by month
// ============================================================================

/** A month of the table: the figures as numbers (they sort) and the key of the month ("YYYY-MM", "" when undated). */
type MonthRow = {
  id: string;
  monthKey: string;
  month: string;
  invoiceCount: number;
  amount: number;
  paid: number;
  pending: number;
};

/**
 * The widths of the figure columns at font scale 1 (dp): the least that holds the header and its sort arrow
 * ("Pending" with the arrow is about 66), and for the count the word "Invoices". A column grows with the text size
 * and to its widest figure (`numberColumnWidth`), so an amount is never cut short or broken (§4).
 */
const COUNT_COLUMN_WIDTH = 56;
const MONEY_COLUMN_WIDTH = 68;

/**
 * How many columns the phone holds (§13.7: the old table scrolled sideways, with the month pinned; this one fits):
 * - `full`: Month | Invoices | Amount | Paid | Pending.
 * - `stacked`: the count moves under the month ("Invoices: 3"); Amount, Paid and Pending stay columns.
 * - `compact`: only Amount stays a column; the count, Paid and Pending are lines under the month.
 * A layout is taken when it leaves the month the room for its text (`MONTH_EM`). The shared `crowded` rule (a quarter of the
 * row, 5 em) is for item names; a month is short ("Sep 2026" is about 4.3 em), and with it a 360 dp phone
 * would lose the Paid and Pending columns.
 */
type MonthlyLayout = 'full' | 'stacked' | 'compact';

/** The room the month column keeps, in em of the table text: "Sep 2026" is about 4.3 em. */
const MONTH_EM = 4.5;

/** Whether columns of these widths, with the gaps before them, leave the month column its room. */
const leavesMonth = (screen: TableLayout, columns: readonly number[]): boolean =>
  rowWidth(screen) - columns.reduce((sum, width) => sum + width + space.sm, 0) >= MONTH_EM * (typography.subhead.fontSize ?? 15) * screen.scale;

const monthHelper = createAppColumnHelper<MonthRow>();

/**
 * The period month by month, with a totals row: shut until asked for, as it always was.
 * The Amount is the invoices' `total`, the amount the customer pays (it already includes
 * labour and tax), like the cards and the tiles above it; Paid is what was received of it
 * and Pending what is still owed. The server's `net_total` is not used: before backend
 * migration 61 it counts labour and tax twice. `totals` is the Total row and also what the
 * Paid and Pending tiles show.
 *
 * Amounts are in whole rupees like the tiles above, unless some amount of the table
 * has paise: then every amount cell, rows and totals, has two decimals (as the invoice
 * cards show them). Cells rounded one by one would not add up: Paid ₹101 and Pending
 * ₹101 beside an Amount of ₹201 for 100.50 and 2 times 50.25.
 *
 * Drawn by the shared `DataTable` (§13.7). Not sorted at first (newest month first); a tap on the Month, Amount, Paid
 * or Pending heading sorts by it, ascending then descending then back. The Total row stays the total of every month.
 */
function MonthlyBreakdown({ months, totals, payments }: { months: InvoiceMonth[]; totals: InvoiceMonthTotals; payments: boolean }) {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const cell = useThemedStyles(makeTableStyles);
  const screen = useTableLayout();
  const [open, setOpen] = useState(false);
  const withPaise = useMemo(() => invoiceMonthsHavePaise(months), [months]);
  const money = withPaise ? formatAmount : formatSummaryAmount;
  const rows = useMemo<MonthRow[]>(
    () =>
      months.map(month => ({
        id: month.month || 'undated',
        monthKey: month.month,
        // An invoice with no readable date shows "—" for its month.
        month: formatMonth(month.month ? `${month.month}-01` : null, 'short'),
        invoiceCount: month.invoiceCount,
        amount: month.amount,
        paid: month.paidAmount,
        pending: month.pendingAmount,
      })),
    [months]
  );
  const title = tr('reports.invoiceHistory.monthlyBreakdown');
  const labels = {
    month: tr('reports.customerActivity.trend.month'),
    invoices: tr('reports.invoiceHistory.invoices'),
    amount: tr('common.amount'),
    paid: tr('reports.customerActivity.paid'),
    pending: tr('common.pending'),
  };
  const totalsText = useMemo(
    () => ({
      month: tr('common.total'),
      invoices: formatNumber(totals.invoiceCount),
      amount: money(totals.amount),
      paid: money(totals.paidAmount),
      pending: money(totals.pendingAmount),
    }),
    [totals, money]
  );

  // Every figure column as wide as its widest figure, the Total row's (weight 600) too.
  const widths = useMemo(() => {
    const widest = (base: number, values: (row: MonthRow) => string, total: string) => numberColumnWidth(screen, base, rows.map(values), [total]);
    return {
      invoices: widest(COUNT_COLUMN_WIDTH, row => formatNumber(row.invoiceCount), totalsText.invoices),
      amount: widest(MONEY_COLUMN_WIDTH, row => money(row.amount), totalsText.amount),
      paid: widest(MONEY_COLUMN_WIDTH, row => money(row.paid), totalsText.paid),
      pending: widest(MONEY_COLUMN_WIDTH, row => money(row.pending), totalsText.pending),
    };
  }, [screen, rows, money, totalsText]);
  // Without the payments capability the table has no Paid and Pending columns, lines or totals.
  const paymentWidths = payments ? [widths.paid, widths.pending] : [];
  const layoutName: MonthlyLayout = leavesMonth(screen, [widths.invoices, widths.amount, ...paymentWidths])
    ? 'full'
    : leavesMonth(screen, [widths.amount, ...paymentWidths])
      ? 'stacked'
      : 'compact';

  const columns = useMemo(() => {
    const figure = (value: number) => <Text style={cell.number} {...ONE_LINE}>{money(value)}</Text>;
    const moneyColumn = (id: 'amount' | 'paid' | 'pending', width: number) =>
      monthHelper.accessor(id, {
        header: labels[id],
        meta: { width, numeric: true },
        enableSorting: true,
        sortFn: 'basic',
        cell: info => figure(info.getValue()),
      });
    // The lines under the month where its figures moved into it.
    const under = (row: MonthRow) => {
      const lines = [tr('reports.shared.labelValue', { label: labels.invoices, value: formatNumber(row.invoiceCount) })];
      if (layoutName === 'compact' && payments) {
        lines.push(tr('reports.shared.labelValue', { label: labels.paid, value: money(row.paid) }));
        lines.push(tr('reports.shared.labelValue', { label: labels.pending, value: money(row.pending) }));
      }
      return lines;
    };
    return monthHelper.columns([
      monthHelper.accessor(row => row.monthKey || undefined, {
        id: 'month',
        header: labels.month,
        meta: { width: 'grow' },
        enableSorting: true,
        sortFn: 'alphanumeric',
        // An undated month ("") is last whichever way it is sorted.
        sortUndefined: 'last',
        cell: info =>
          layoutName === 'full' ? (
            <Text style={cell.primary}>{info.row.original.month}</Text>
          ) : (
            <View>
              <Text style={cell.primary}>{info.row.original.month}</Text>
              {under(info.row.original).map(line => (
                <Text key={line} style={cell.secondary}>{line}</Text>
              ))}
            </View>
          ),
      }),
      ...(layoutName === 'full'
        ? [
            monthHelper.accessor('invoiceCount', {
              id: 'invoices',
              header: labels.invoices,
              meta: { width: widths.invoices, numeric: true },
              enableSorting: false,
              cell: info => <Text style={cell.number} {...ONE_LINE}>{formatNumber(info.getValue())}</Text>,
            }),
          ]
        : []),
      moneyColumn('amount', widths.amount),
      ...(layoutName === 'compact' || !payments ? [] : [moneyColumn('paid', widths.paid), moneyColumn('pending', widths.pending)]),
    ]);
    // `labels` is rebuilt each render: its words are the dependencies.
  }, [layoutName, payments, widths, money, cell, labels.month, labels.invoices, labels.amount, labels.paid, labels.pending]);

  // Sorted by nothing at first: the order the months came in. Month, Amount, Paid and Pending turn sorting on for
  // themselves (appTable's default column leaves it off); Invoices does not sort.
  const table = useAppTable({ columns, data: rows, getRowId: row => row.id });

  /** What TalkBack reads for a month: each column's name and figure, in any layout. */
  const rowLabel = (row: MonthRow) =>
    [
      `${labels.month} ${row.month}`,
      `${labels.invoices} ${formatNumber(row.invoiceCount)}`,
      `${labels.amount} ${money(row.amount)}`,
      ...(payments ? [`${labels.paid} ${money(row.paid)}`, `${labels.pending} ${money(row.pending)}`] : []),
    ].join(', ');
  const totalsLabel = [
    `${labels.month} ${totalsText.month}`,
    `${labels.invoices} ${totalsText.invoices}`,
    `${labels.amount} ${totalsText.amount}`,
    ...(payments ? [`${labels.paid} ${totalsText.paid}`, `${labels.pending} ${totalsText.pending}`] : []),
  ].join(', ');

  // The Total row: one element for TalkBack, in the columns of the rows above it.
  const footer = (
    <View style={cell.footerRow} accessible accessibilityLabel={totalsLabel} testID="monthly-breakdown-total">
      <View style={cell.grow}>
        <Text style={cell.primaryStrong}>{totalsText.month}</Text>
        {layoutName === 'full' ? null : <Text style={cell.secondary}>{tr('reports.shared.labelValue', { label: labels.invoices, value: totalsText.invoices })}</Text>}
        {layoutName === 'compact' && payments ? (
          <>
            <Text style={cell.secondary}>{tr('reports.shared.labelValue', { label: labels.paid, value: totalsText.paid })}</Text>
            <Text style={cell.secondary}>{tr('reports.shared.labelValue', { label: labels.pending, value: totalsText.pending })}</Text>
          </>
        ) : null}
      </View>
      {layoutName === 'full' ? <Text style={[cell.numberStrong, { width: widths.invoices }]} {...ONE_LINE}>{totalsText.invoices}</Text> : null}
      <Text style={[cell.numberStrong, { width: widths.amount }]} {...ONE_LINE}>{totalsText.amount}</Text>
      {layoutName === 'compact' || !payments ? null : (
        <>
          <Text style={[cell.numberStrong, { width: widths.paid }]} {...ONE_LINE}>{totalsText.paid}</Text>
          <Text style={[cell.numberStrong, { width: widths.pending }]} {...ONE_LINE}>{totalsText.pending}</Text>
        </>
      )}
    </View>
  );

  return (
    <View style={styles.monthly}>
      <Pressable
        style={({ pressed }) => [styles.monthlyHeader, open && styles.monthlyHeaderOpen, pressed && styles.cardPressed]}
        onPress={() => setOpen(current => !current)}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded: open }}
      >
        <View style={styles.monthlyTitleRow}>
          <Icon name="calendar-month-outline" size={iconSize.md} color={t.brand.tint} />
          <Text style={styles.monthlyTitle}>{title}</Text>
        </View>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={iconSize.md} color={t.icon.secondary} />
      </Pressable>
      {open ? (
        <View style={styles.monthlyTable} accessibilityLabel={title}>
          <DataTable
            table={table}
            variant="card"
            list="map"
            rowLabel={row => rowLabel(row.original)}
            rowTestID={row => `monthly-breakdown-row-${row.id}`}
            footer={footer}
            testID="monthly-breakdown-table"
          />
        </View>
      ) : null}
    </View>
  );
}

// ============================================================================
// An invoice
// ============================================================================

/**
 * The items a search found on an invoice that the card does not show: only for
 * words the card's own text does not already show (§14.6).
 */
function hiddenMatches(invoice: InvoiceHistoryRecord, words: string[], shown: string[]): string[] {
  const unseen = words.filter(word => !shown.some(text => text.toLowerCase().includes(word)));
  if (unseen.length === 0) return [];
  const found = new Set<string>();
  for (const line of invoice.line_items ?? []) {
    if (line.item_name && matchesAnyWord(line.item_name, unseen)) found.add(line.item_name);
  }
  return [...found].slice(0, 3);
}

interface InvoiceCardProps {
  invoice: InvoiceHistoryRecord;
  /** Lower-cased search words, shown in bold. */
  words: string[];
  /** The date is on the card when no heading above it gives it. */
  showDate: boolean;
  /** The facility records payments: the Paid / Pending tag and the part-paid lines are shown (a Cancelled tag always is). */
  payments: boolean;
  onOpen: (invoiceId: string) => void;
}

const InvoiceCard = memo(function InvoiceCard({ invoice, words, showDate, payments, onOpen }: InvoiceCardProps) {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const number = tr('reports.customerActivity.invoiceNumber', { number: formatIdentifier(invoiceLabelOf(invoice.invoice_label, invoice.invoice_number)) });
  const grn = invoice.grn_ref ? tr('reports.customerActivity.grnNumber', { number: formatIdentifier(invoice.grn_ref) }) : '';
  // Paid only when nothing is owed, whatever the server's word is; a part-paid invoice is Pending.
  const payment = invoicePayment(invoice);
  const cancelled = payment.status === 'cancelled';
  const status = payments || cancelled ? invoicePaymentStatus(payment.status) : null;
  const items = formatCount(invoice.item_count, 'item');
  const amount = formatAmount(invoice.total);
  // A part-paid invoice says what was received and what is still owed, in the words of the tiles and the
  // table, of which these two amounts are its share. The amount above stays the invoice's.
  const paymentFacts = payments && payment.partPaid
    ? [
        tr('reports.shared.labelValue', { label: tr('reports.customerActivity.paid'), value: formatAmount(payment.received) }),
        tr('reports.shared.labelValue', { label: tr('common.pending'), value: formatAmount(payment.balance) }),
      ]
    : [];
  const matched = hiddenMatches(invoice, words, [number, grn]);
  const label = [
    tr(status ? 'reports.invoiceHistory.cardLabel' : 'reports.invoiceHistory.cardLabelPlain', {
      number: formatIdentifier(invoiceLabelOf(invoice.invoice_label, invoice.invoice_number)),
      // The date is read with the card: a heading above it is not.
      subtitle: [formatIndiaSpokenDate(invoice.invoice_date), grn].filter(Boolean).join(' · '),
      amount,
      items,
      status: status?.label ?? '',
    }),
    ...paymentFacts,
    ...matched,
  ].join(', ');

  return (
    <Pressable
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
      onPress={() => onOpen(invoice.invoice_id)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={tr('reports.invoiceHistory.openHint')}
    >
      <View style={paymentFacts.length > 0 ? [styles.objectCell, styles.objectCellOverFacts] : styles.objectCell}>
        <View style={styles.objectIcon}>
          <Icon name="file-document-outline" size={iconSize.md} color={t.brand.tint} />
        </View>

        <View style={styles.objectContent}>
          {/* A document number is never cut short (§4). */}
          <HighlightedText style={styles.title} text={number} words={words} />
          {grn ? <HighlightedText style={styles.subtitle} text={grn} words={words} /> : null}
          {showDate ? <Text style={styles.footnote}>{formatIndiaDate(invoice.invoice_date)}</Text> : null}
          {matched.length > 0 ? <HighlightedText style={styles.footnote} numberOfLines={2} text={matched.join(' · ')} words={words} /> : null}
        </View>

        <View style={styles.figures}>
          <Text style={styles.amount}>{amount}</Text>
          <Text style={styles.amountLabel}>{items}</Text>
          {status ? (
            <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <StatusTag status={status.kind} label={status.label} />
            </View>
          ) : null}
        </View>

        <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
      </View>

      {paymentFacts.length > 0 ? (
        <View style={styles.paymentFacts}>
          <FactLines facts={paymentFacts} style={styles.amountLabel} />
        </View>
      ) : null}
    </Pressable>
  );
});
