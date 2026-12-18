/**
 * DispatchGRNsTab - the dispatch's source GRNs, one row each, as a read-only spreadsheet (WH-623 rework 1; the Items tab's DispatchSheet)
 *
 * | GRN (pinned) | Customer (when any) | Dispatched | Items | Date     |
 * | 0161         | Shah Traders        |         65 |     2 | 15/10/26 |
 * | Total        |                     |         95 |     3 |          |
 *
 * - Rows are keyed by GRN id (dispatchDetailsModel.groupBySourceGrn), in the server's order; a line without one is its own row
 *   and cannot be opened. The items themselves are on the Items tab.
 * - Items counts dispatch lines, so two lots of one item count two. Quantities are plain numbers, mixed packagings too; the
 *   spoken labels keep the unit.
 * - The Customer column is there only when a GRN holds another customer's goods; its name wraps and is never cut.
 * - GRN, Dispatched and Date sort from their headings. The number opens the GRN when this account may.
 */

import React, { useMemo } from 'react';
import { View, Text } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatPackages } from '@/utils/packagingWord';
import { formatNumber, formatSpokenDate, toDate } from '@/utils/formatters';
import { t as tr, formatIdentifier } from '@/i18n';
import { groupBySourceGrn, itemTotals, type DispatchItem, type GrnGroup } from './dispatchDetailsModel';
import { grnDateText } from './DispatchItemsTab';
import { DispatchSheet, SheetGrnLink, SheetText, type SheetColumn } from './DispatchSheet';
import { makeTableStyles, useTableLayout, ONE_LINE } from '@/components/common/DetailTable';
import { DASH, makeSheetStyles } from '@/components/common/SheetGrid';
import { createAppColumnHelper, useAppTable } from '@/components/table/appTable';
import { PullableState } from '@/components/common/documentRefresh';

export type { GrnGroup } from './dispatchDetailsModel';

interface DispatchGRNsTabProps {
  items: DispatchItem[];
  onViewGRN?: (grn_id: string) => void;
}

/** The Customer column's greatest share of the table. */
const CUSTOMER_SHARE = 0.3;

const makeStyles = (t: ThemeTokens) => ({
  emptyContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    padding: space.xxxl,
    backgroundColor: t.background.base,
  },
  emptyIcon: {
    marginBottom: space.md,
  },
  emptyTitle: {
    ...typography.title3,
    color: t.text.primary,
    marginBottom: space.sm,
    textAlign: 'center' as const,
  },
  emptySubtitle: {
    ...typography.subhead,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },
});

const bags = (qty: number, packaging?: string | null) => formatPackages(qty, packaging);

function grnSpoken(group: Pick<GrnGroup, 'grn_no' | 'grn_date' | 'goods_of'>): string {
  if (!group.grn_no) return tr('dispatch.details.table.grnUnavailable');
  const date = toDate(group.grn_date) ? formatSpokenDate(group.grn_date) : tr('dispatch.details.table.dateUnavailable');
  const source = tr('dispatch.details.grnLabelWithDate', { number: formatIdentifier(group.grn_no), date });
  return group.goods_of ? `${source}, ${tr('dispatch.items.goodsOfSpoken', { owner: group.goods_of })}` : source;
}

const helper = createAppColumnHelper<GrnGroup>();

export const DispatchGRNsTab: React.FC<DispatchGRNsTabProps> = ({
  items,
  onViewGRN,
}) => {
  const styles = useThemedStyles(makeTableStyles);
  const sheet = useThemedStyles(makeSheetStyles);
  const own = useThemedStyles(makeStyles);
  const t = useTokens();
  const { scale } = useTableLayout();
  const groups = useMemo(() => groupBySourceGrn(items), [items]);
  const totals = useMemo(() => itemTotals(items), [items]);

  // The columns only say how each one sorts; the headings and cells are drawn below, so they follow the language.
  const columns = useMemo(
    () =>
      helper.columns([
        helper.accessor((group) => group.grn_no ?? '', { id: 'grn', header: 'grn', enableSorting: true, sortFn: 'alphanumeric' }),
        helper.accessor((group) => group.goods_of ?? '', { id: 'customer', header: 'customer' }),
        helper.accessor('bags', { id: 'dispatched', header: 'dispatched', enableSorting: true, sortFn: 'basic' }),
        helper.accessor((group) => group.lines.length, { id: 'items', header: 'items' }),
        // By the date itself, not by its text; a GRN without one sorts as the oldest.
        helper.accessor((group) => toDate(group.grn_date)?.getTime() ?? 0, { id: 'date', header: 'date', enableSorting: true, sortFn: 'basic' }),
      ]),
    []
  );
  const grid = useAppTable({ data: groups, columns, getRowId: (group) => group.key, getRowCanExpand: () => false });

  if (groups.length === 0) {
    return (
      <PullableState>
        <View style={own.emptyContainer}>
          <Icon name="package-down" size={iconSize.hero} color={t.icon.secondary} style={own.emptyIcon} />
          <Text style={own.emptyTitle}>{tr('grn.sourceGrns.emptyTitle')}</Text>
          <Text style={own.emptySubtitle}>{tr('grn.sourceGrns.emptySubtitle')}</Text>
        </View>
      </PullableState>
    );
  }

  const lineCount = tr('dispatch.details.table.lineCount', { count: totals.lines });
  const grnCount = tr('dispatch.details.table.grnCount', { count: totals.grns });
  const numberOf = (group: GrnGroup) => (group.grn_no ? formatIdentifier(group.grn_no) : tr('dispatch.details.table.grnUnavailable'));
  const dispatchedOf = (group: GrnGroup) => formatNumber(group.bags);
  const itemsOf = (group: GrnGroup) => formatNumber(group.lines.length);
  const openOf = (group: GrnGroup): (() => void) | undefined => {
    const grnId = group.grn_id;
    if (!grnId || group.can_open_grn === false || !onViewGRN) return undefined;
    return () => onViewGRN(grnId);
  };
  const figure = (text: string) => <Text style={[styles.number, sheet.rightText]} {...ONE_LINE}>{text}</Text>;

  // Whose goods: only when a GRN holds another customer's.
  const customer: SheetColumn<GrnGroup>[] = groups.some((group) => group.goods_of)
    ? [
        {
          id: 'customer',
          icon: 'account-outline',
          name: tr('dispatch.details.table.goodsOfHeading'),
          values: groups.map((group) => group.goods_of ?? DASH),
          valueStyle: styles.primary,
          maxShare: CUSTOMER_SHARE,
          cell: (group, lineH) =>
            group.goods_of ? (
              // Wraps between words; the padding keeps its first line level with the other cells'.
              <Text style={[styles.primary, { paddingVertical: Math.max(0, (lineH - (typography.subhead.lineHeight ?? 20) * scale) / 2) }]}>
                {group.goods_of}
              </Text>
            ) : (
              <SheetText text={null} />
            ),
        },
      ]
    : [];

  const scrolling: SheetColumn<GrnGroup>[] = [
    ...customer,
    {
      id: 'dispatched',
      icon: 'truck-fast-outline',
      name: tr('grn.stock.dispatched'),
      right: true,
      values: groups.map(dispatchedOf),
      valueStyle: styles.number,
      total: formatNumber(totals.bags),
      totalStyle: styles.numberStrong,
      cell: (group) => figure(dispatchedOf(group)),
    },
    {
      id: 'items',
      icon: 'package-variant-closed',
      name: tr('common.items'),
      right: true,
      values: groups.map(itemsOf),
      valueStyle: styles.number,
      total: formatNumber(totals.lines),
      totalStyle: styles.numberStrong,
      cell: (group) => figure(itemsOf(group)),
    },
    {
      id: 'date',
      icon: 'calendar-outline',
      name: tr('common.date'),
      values: groups.map((group) => grnDateText(group.grn_date)),
      valueStyle: styles.primary,
      cell: (group) => <SheetText text={grnDateText(group.grn_date)} />,
    },
  ];

  return (
    <DispatchSheet
      testID="dispatch-grns-table"
      rows={grid.getRowModel().rows}
      extraData={grid.state}
      sortColumn={(id) => grid.getColumn(id)}
      pinned={{
        id: 'grn',
        icon: 'package-down',
        name: tr('common.grn'),
        values: groups.map(numberOf),
        cell: (group) =>
          group.grn_no ? (
            <SheetGrnLink text={numberOf(group)} onPress={openOf(group)} testID={`dispatch-grn-view-${group.key}`} />
          ) : (
            <Text style={styles.secondary}>{numberOf(group)}</Text>
          ),
      }}
      columns={scrolling}
      row={(group) => {
        const run = openOf(group);
        return {
          testID: `dispatch-grn-row-${group.key}`,
          label: tr('dispatch.details.table.grnRowLabel', {
            source: grnSpoken(group),
            lines: tr('dispatch.details.table.lineCount', { count: group.lines.length }),
            bags: bags(group.bags, group.packaging),
          }),
          open: run ? { label: tr('dispatch.details.table.openGrnAction', { number: formatIdentifier(group.grn_no) }), run } : undefined,
        };
      }}
      total={{ testID: 'dispatch-grns-total', label: tr('dispatch.details.table.grnsTotalLabel', { grns: grnCount, lines: lineCount, bags: bags(totals.bags, totals.packaging) }) }}
    />
  );
};
