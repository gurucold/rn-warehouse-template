/**
 * Customer dues (WH-155): what each customer owes, for administrators and supervisors (the route guard and the server
 * refuse staff and customer accounts).
 *
 * At the top the facility's three figures; below, one row per customer with any of the three above zero, in the server's
 * order (due on invoices plus goods that have left, then goods in store, then the name). A row opens that customer's
 * Statement. Every figure is the server's, read when the screen opens and on pull-down; nothing is kept from an earlier
 * visit (useLiveReport).
 */
import React, { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { FlashListRef } from '@shopify/flash-list';
import { useReducedMotion } from 'react-native-reanimated';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { ReportScaffold } from '@/components/reports';
import { StatusTag } from '@/components/ui';
import { HighlightedText } from '@/features/filters/components/HighlightedText';
import { customerDuesConfig, customerDuesView } from '@/features/filters/configs/reports/customerDues';
import { trustCustomerName } from '@/features/reports/customerNames';
import { DuesFigures, invoicesLabel, rupees } from '@/features/reports/DuesFigures';
import { useReportFilters } from '@/features/reports/useReportFilters';
import { MoneyAgeLine } from '@/features/phone-copy/money/MoneyAgeLine';
import { fetchDues } from '@/features/phone-copy/money/moneyFetch';
import { useMoneyOn } from '@/features/phone-copy/money/moneyGate';
import { useMoneyReport, type MoneyReport } from '@/features/phone-copy/money/useMoneyReport';
import { useLiveReport, type LiveReport } from '@/features/reports/useLiveReport';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { getCustomerDues, mapKeptDues, type CustomerDues, type CustomerDuesRow, type InvoicesBasis } from '@/services/reporting/statement-service';
import { iconSize, layout, radius, space, typography, type ThemeTokens } from '@/theme/tokens';
import { formatNumber } from '@/utils/formatters';

const makeStyles = (t: ThemeTokens) => ({
  card: {
    marginHorizontal: layout.marginCompact,
    marginBottom: space.sm,
    backgroundColor: t.surface.card,
    borderRadius: radius.card,
    ...t.shadow[2],
  },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.md,
    borderRadius: radius.card,
  },
  pressed: { backgroundColor: t.surface.cardPressed },
  content: { flex: 1, gap: space.xs, alignItems: 'flex-start' as const },
  name: { ...typography.headline, color: t.text.primary },
  figure: { alignSelf: 'stretch' as const },
  figureLabel: { ...typography.footnote, color: t.text.secondary },
  figureValue: { ...typography.subhead, color: t.text.primary, fontVariant: ['tabular-nums' as const] },
  warnRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
    alignSelf: 'stretch' as const,
  },
  warn: { ...typography.footnote, color: t.status.critical.text, flex: 1 },
});

const customerKey = (row: CustomerDuesRow) => row.customer_id;

/** Kept answers (WH-305) when the feature is on for an administrator or supervisor; today's live read otherwise. */
export default function CustomerDuesScreen() {
  return useMoneyOn() ? <KeptCustomerDues /> : <LiveCustomerDues />;
}

function LiveCustomerDues() {
  const query = useLiveReport('customer-dues', getCustomerDues, tr('reports.dues.loadError'));
  return <DuesView query={query} />;
}

const hasDuesStock = (data: CustomerDues): boolean => data.customers.some(row => row.not_invoiced_in_store > 0);

function KeptCustomerDues() {
  const query = useMoneyReport<CustomerDues>({
    kind: 'dues',
    id: '',
    load: fetchDues,
    map: mapKeptDues,
    answerHasStock: hasDuesStock,
    stockOf: null,
    fallbackError: tr('reports.dues.loadError'),
  });
  return <DuesView query={query} kept={query} />;
}

interface DuesViewProps {
  query: LiveReport<CustomerDues> | MoneyReport<CustomerDues>;
  /** Set when the answer is a kept one: the age line, and "not on this phone yet". */
  kept?: MoneyReport<CustomerDues>;
}

function DuesView({ query, kept }: DuesViewProps) {
  const { data } = query;
  const router = useRouter();
  const listRef = useRef<FlashListRef<CustomerDuesRow> | null>(null);
  const pendingScrollRef = useRef(false);
  const reduceMotion = useReducedMotion();
  const basis = data?.invoices_basis ?? 'invoiced';
  const hasLotsWithoutRate = (data?.lots_without_rate ?? 0) > 0;
  const config = useMemo(() => customerDuesConfig(basis, hasLotsWithoutRate), [basis, hasLotsWithoutRate]);
  const filters = useReportFilters(config);
  const { view } = filters.request;
  const rows = useMemo(() => customerDuesView(data?.customers ?? [], view), [data?.customers, view]);
  const hasCustomers = Boolean(data && data.customers.length > 0);

  const openStatement = useCallback(
    (row: CustomerDuesRow) => {
      trustCustomerName(row.customer_id, row.name);
      router.push({ pathname: '/reports/statement', params: { customerId: row.customer_id, customerName: row.name } });
    },
    [router]
  );

  const handleLotsWithoutRatePress = useCallback(() => {
    if (view.lotsWithoutRate) {
      if (rows.length > 0) void listRef.current?.scrollToIndex?.({ index: 0, animated: !reduceMotion });
      return;
    }
    pendingScrollRef.current = true;
    filters.setField('lotsWithoutRate', true);
  }, [filters, view.lotsWithoutRate, rows.length, reduceMotion]);

  useEffect(() => {
    if (!pendingScrollRef.current || !view.lotsWithoutRate) return;
    pendingScrollRef.current = false;
    if (rows.length > 0) void listRef.current?.scrollToIndex?.({ index: 0, animated: !reduceMotion });
  }, [view.lotsWithoutRate, rows.length, reduceMotion]);

  const renderRow = useCallback(
    (row: CustomerDuesRow) => <DuesRow row={row} basis={basis} words={view.words} onOpen={openStatement} />,
    [basis, view.words, openStatement]
  );
  const extraData = useMemo(() => ({ basis, words: view.words }), [basis, view.words]);

  return (
    <ReportScaffold
      title={tr('reports.titles.customerDues')}
      subtitle={tr('reports.shared.allCustomers')}
      filters={hasCustomers ? { config, state: filters } : undefined}
      query={query}
      kpiPlaceholders={0}
      status={{ shown: rows.length, total: data?.customers.length }}
      rows={rows}
      renderRow={renderRow}
      keyExtractor={customerKey}
      extraData={extraData}
      listRef={listRef}
      noun="customers"
      empty={{ icon: 'cash-check', title: tr('reports.dues.duesEmpty') }}
      errorTitle={tr('reports.dues.errorTitle')}
      ageLine={kept?.age ? <MoneyAgeLine {...kept.age} refreshFailed={kept.refreshFailed} onRetry={kept.retry} /> : undefined}
      notHere={kept?.notHere ? { testID: 'dues-not-here', title: tr('money.duesNotHereTitle'), text: tr('money.statementNotHereText') } : undefined}
    >
      {data ? (
        <DuesFigures
          figures={data.totals}
          basis={data.invoices_basis}
          asOf={data.as_of}
          lotsWithoutRate={data.lots_without_rate}
          showAsOf={!kept}
          onLotsWithoutRatePress={hasCustomers ? handleLotsWithoutRatePress : undefined}
        />
      ) : null}
    </ReportScaffold>
  );
}

interface DuesRowProps {
  row: CustomerDuesRow;
  basis: InvoicesBasis;
  words: string[];
  onOpen: (row: CustomerDuesRow) => void;
}

const DuesRow = memo(function DuesRow({ row, basis, words, onOpen }: DuesRowProps) {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const figures: { label: string; amount: number; testID?: string }[] = [
    { label: invoicesLabel(basis), amount: row.invoices_amount },
    { label: tr('reports.statement.notInvoicedLeft'), amount: row.not_invoiced_left },
    { label: tr('reports.statement.notInvoicedInStore'), amount: row.not_invoiced_in_store },
    // A fourth figure when above 0 (WH-578): a new answer shows the advance the server sent; an old answer keeps today's
    // unmatched-money figure. Added to nothing; the phone subtracts nothing.
    ...(row.subtracted
      ? row.advance_paid_amount !== null && row.advance_paid_amount > 0
        ? [{ label: tr('reports.statement.advancePaidLabel'), amount: row.advance_paid_amount, testID: `dues-row-advance-${row.customer_id}` }]
        : []
      : row.unlinked_paid_amount !== null && row.unlinked_paid_amount > 0
        ? [{ label: tr('reports.statement.unlinkedPaidLabel'), amount: row.unlinked_paid_amount, testID: `dues-row-unmatched-${row.customer_id}` }]
        : []),
  ];
  const deactivated = row.active ? null : tr('customers.list.statusDeactivated');
  const noRateText =
    row.lots_without_rate > 0 ? tr('reports.statement.lotsNoRate', { count: row.lots_without_rate, value: formatNumber(row.lots_without_rate) }) : null;
  return (
    <View style={styles.card}>
      <Pressable
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        onPress={() => onOpen(row)}
        accessibilityRole="button"
        accessibilityLabel={[
          row.name,
          deactivated,
          ...figures.map(({ label, amount }) => tr('reports.shared.labelValue', { label, value: rupees(amount) })),
          noRateText,
        ]
          .filter(Boolean)
          .join(', ')}
        accessibilityHint={tr('reports.dues.opensStatementHint')}
      >
        <View style={styles.content}>
          <HighlightedText style={styles.name} text={row.name} words={words} />
          {deactivated ? (
            <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <StatusTag status="neutral" label={deactivated} />
            </View>
          ) : null}
          {figures.map(({ label, amount, testID }) => (
            <View key={label} style={styles.figure} testID={testID}>
              <Text style={styles.figureLabel}>{label}</Text>
              <Text style={styles.figureValue}>{rupees(amount)}</Text>
            </View>
          ))}
          {noRateText ? (
            <View style={styles.warnRow}>
              <Icon name="alert-outline" size={iconSize.sm} color={t.status.critical.text} importantForAccessibility="no" accessibilityElementsHidden />
              <Text style={styles.warn}>{noRateText}</Text>
            </View>
          ) : null}
        </View>
        <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
      </Pressable>
    </View>
  );
});
