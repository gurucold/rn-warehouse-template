/**
 * Customer dues (WH-155): what each customer owes, for administrators and supervisors (the route guard and the server
 * refuse staff and customer accounts).
 *
 * At the top the facility's three figures; below, one row per customer with any of the three above zero, in the server's
 * order (due on invoices plus goods that have left, then goods in store, then the name). A row opens that customer's
 * Statement. Every figure is the server's, read when the screen opens and on pull-down; nothing is kept from an earlier
 * visit (useLiveReport).
 */
import React, { memo, useCallback } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { ReportScaffold } from '@/components/reports';
import { StatusTag } from '@/components/ui';
import { trustCustomerName } from '@/features/reports/customerNames';
import { DuesFigures, invoicesLabel, rupees } from '@/features/reports/DuesFigures';
import { MoneyAgeLine } from '@/features/phone-copy/money/MoneyAgeLine';
import { fetchDues } from '@/features/phone-copy/money/moneyFetch';
import { useMoneyOn } from '@/features/phone-copy/money/moneyGate';
import { useMoneyReport, type MoneyReport } from '@/features/phone-copy/money/useMoneyReport';
import { useLiveReport, type LiveReport } from '@/features/reports/useLiveReport';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { getCustomerDues, mapKeptDues, type CustomerDues, type CustomerDuesRow, type InvoicesBasis } from '@/services/reporting/statement-service';
import { iconSize, layout, radius, space, typography, type ThemeTokens } from '@/theme/tokens';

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
  const openStatement = useCallback(
    (row: CustomerDuesRow) => {
      trustCustomerName(row.customer_id, row.name);
      router.push({ pathname: '/reports/statement', params: { customerId: row.customer_id, customerName: row.name } });
    },
    [router]
  );
  const basis = data?.invoices_basis ?? 'invoiced';
  const renderRow = useCallback((row: CustomerDuesRow) => <DuesRow row={row} basis={basis} onOpen={openStatement} />, [basis, openStatement]);

  return (
    <ReportScaffold
      title={tr('reports.titles.customerDues')}
      subtitle={tr('reports.shared.allCustomers')}
      query={query}
      kpiPlaceholders={0}
      rows={data?.customers ?? []}
      renderRow={renderRow}
      keyExtractor={customerKey}
      extraData={basis}
      empty={{ icon: 'cash-check', title: tr('reports.dues.duesEmpty') }}
      errorTitle={tr('reports.dues.errorTitle')}
      ageLine={kept?.age ? <MoneyAgeLine {...kept.age} refreshFailed={kept.refreshFailed} onRetry={kept.retry} /> : undefined}
      notHere={kept?.notHere ? { testID: 'dues-not-here', title: tr('money.duesNotHereTitle'), text: tr('money.statementNotHereText') } : undefined}
    >
      {data ? (
        <DuesFigures figures={data.totals} basis={data.invoices_basis} asOf={data.as_of} lotsWithoutRate={data.lots_without_rate} showAsOf={!kept} />
      ) : null}
    </ReportScaffold>
  );
}

interface DuesRowProps {
  row: CustomerDuesRow;
  basis: InvoicesBasis;
  onOpen: (row: CustomerDuesRow) => void;
}

const DuesRow = memo(function DuesRow({ row, basis, onOpen }: DuesRowProps) {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const figures: [string, number][] = [
    [invoicesLabel(basis), row.invoices_amount],
    [tr('reports.statement.notInvoicedLeft'), row.not_invoiced_left],
    [tr('reports.statement.notInvoicedInStore'), row.not_invoiced_in_store],
    // A fourth figure when above 0: payments that name no invoice, added to nothing and no part of the order.
    ...(row.unlinked_paid_amount !== null && row.unlinked_paid_amount > 0
      ? [[tr('reports.statement.unlinkedPaidLabel'), row.unlinked_paid_amount] as [string, number]]
      : []),
  ];
  const deactivated = row.active ? null : tr('customers.list.statusDeactivated');
  return (
    <View style={styles.card}>
      <Pressable
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        onPress={() => onOpen(row)}
        accessibilityRole="button"
        accessibilityLabel={[
          row.name,
          deactivated,
          ...figures.map(([label, amount]) => tr('reports.shared.labelValue', { label, value: rupees(amount) })),
        ]
          .filter(Boolean)
          .join(', ')}
        accessibilityHint={tr('reports.dues.opensStatementHint')}
      >
        <View style={styles.content}>
          <Text style={styles.name}>{row.name}</Text>
          {deactivated ? (
            <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <StatusTag status="neutral" label={deactivated} />
            </View>
          ) : null}
          {figures.map(([label, amount]) => (
            <View key={label} style={styles.figure}>
              <Text style={styles.figureLabel}>{label}</Text>
              <Text style={styles.figureValue}>{rupees(amount)}</Text>
            </View>
          ))}
        </View>
        <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
      </Pressable>
    </View>
  );
});
