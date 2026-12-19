/**
 * DispatchItemsTab - the dispatch's lines as a read-only spreadsheet that scrolls sideways (WH-621 rework 1; the layout of GRNItemsTab, WH-611)
 *
 * | Item (pinned) | GRN/Received | Dispatched | Mark | Weight each | Customer (when any) |
 * | Basmati Rice  |    0161/100  |         25 | PM   |          50 | Shah Traders        |
 * | Total         |      2 GRNs  |         65 >|
 *
 * - One row per dispatch line, in the server's order: two lots of the same item are two rows.
 *   The pinned cell is the item name alone (Rework 11). The Customer column is there only when a line holds another customer's
 *   goods (WH-623): the customer on every row, on one line, never cut, a dash only when unknown. The GRN number opens the GRN only when the line has a GRN id this account may open.
 * - Item and Dispatched sort from their headings (not sorted, ascending, descending); the total stays the sum of every line.
 * - The Dispatched cells and the total are plain numbers, mixed packagings too (Rework 8); the spoken labels keep the unit (formatPackages).
 * - A row is one element for a screen reader with all its facts in its label; opening the GRN is a row action.
 * - Virtualized (FlatList); loading, empty and pull-to-refresh states as before.
 */

import React, { useMemo } from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatPackages } from '@/utils/packagingWord';
import { formatNumber, formatWeightEach, formatWeightNumber, shownWeight } from '@/utils/formatters';
import { t as tr, formatIdentifier } from '@/i18n';
import { itemTotals, type DispatchItem } from './dispatchDetailsModel';
import { DispatchSheet, SheetGrnLink, SheetText, type SheetColumn } from './DispatchSheet';
import { makeTableStyles, ONE_LINE, type TableLayout } from '@/components/common/DetailTable';
import { DASH, makeSheetStyles } from '@/components/common/SheetGrid';
import { createAppColumnHelper, useAppTable } from '@/components/table/appTable';
import { PullableState } from '@/components/common/documentRefresh';

export type { DispatchItem } from './dispatchDetailsModel';

interface DispatchItemsTabProps {
  items: DispatchItem[];
  loading?: boolean;
  onViewGRN?: (grn_id: string) => void;
}

const makeStyles = (t: ThemeTokens) => ({
  emptyContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    padding: space.xxxl,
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
  loadingContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    padding: space.xxxl,
    gap: space.md,
    backgroundColor: t.background.base,
  },
  loadingFooter: {
    flexDirection: 'row' as const,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    padding: space.xl,
  },
  loadingText: {
    ...typography.subhead,
    color: t.text.secondary,
  },
});

const bags = (qty: number, packaging?: string | null) => formatPackages(qty, packaging);

/** "0161/100": the GRN number and the bags received on the lot; "—" without a number. */
export function sourceText(item: Pick<DispatchItem, 'grn_no' | 'original_quantity'>): string {
  const number = item.grn_no ?? '—';
  return item.original_quantity !== undefined ? `${number}/${formatNumber(item.original_quantity)}` : number;
}

/** Average glyph widths, in em, of the GRN cell (semibold subhead) and of the heading (footnote). */
const SOURCE_EM = 0.62;
const HEADING_EM = 0.6;

/**
 * The width of the GRN/Received column: wide enough for its longest "GRN/received", footer and
 * heading at this text size, so none wraps (owner, 2026-10-16). A mark longer than that is cut
 * with "…" (owner, 2026-10-16). When this column and the bags
 * column would crowd the item column, the GRN cell moves under the item instead.
 */
export function sourceColumnWidth(
  items: readonly Pick<DispatchItem, 'grn_no' | 'original_quantity'>[],
  table: Pick<TableLayout, 'scale'>,
  extra: readonly string[] = [],
  heading = ''
): number {
  const longest = (texts: string[]) => texts.reduce((max, text) => Math.max(max, text.length), 0);
  const source = longest([...items.map(sourceText), ...extra]) * (typography.subhead.fontSize ?? 15) * SOURCE_EM;
  const title = heading.length * (typography.footnote.fontSize ?? 13) * HEADING_EM;
  return Math.ceil(Math.max(source, title) * table.scale) + space.xs;
}

/** "GRN 0161, Received 100 bags, Mark PM" for a screen reader. */
function sourceSpoken(item: Pick<DispatchItem, 'grn_no' | 'original_quantity' | 'package_mark' | 'packaging'>): string {
  return [
    item.grn_no
      ? tr('dispatch.details.table.grnNumbered', { number: formatIdentifier(item.grn_no) })
      : tr('dispatch.details.table.grnUnavailable'),
    item.original_quantity !== undefined ? tr('dispatch.details.received', { bags: bags(item.original_quantity, item.packaging) }) : null,
    item.package_mark ? tr('grn.item.markWithValue', { mark: item.package_mark }) : null,
  ]
    .filter(Boolean)
    .join(', ');
}

const present = (text: string | null | undefined): string | null => {
  const trimmed = (text ?? '').trim();
  return trimmed === '' ? null : trimmed;
};

const helper = createAppColumnHelper<DispatchItem>();

export const DispatchItemsTab: React.FC<DispatchItemsTabProps> = ({
  items,
  loading = false,
  onViewGRN,
}) => {
  const styles = useThemedStyles(makeTableStyles);
  const sheet = useThemedStyles(makeSheetStyles);
  const own = useThemedStyles(makeStyles);
  const t = useTokens();
  const totals = useMemo(() => itemTotals(items), [items]);

  const lineCount = tr('dispatch.details.table.lineCount', { count: totals.lines });
  const grnCount = tr('dispatch.details.table.grnCount', { count: totals.grns });
  const totalText = formatNumber(totals.bags);
  const dispatchedOf = (item: DispatchItem) => formatNumber(item.dispatch_quantity);

  const or = (text: string | null) => text ?? DASH;
  const markOf = (item: DispatchItem) => present(item.package_mark);
  const shownOf = (item: DispatchItem) => shownWeight(item.weight, item.track_weight);
  // The cell shows the number only (the heading says kg); the spoken row label keeps "kg each".
  const weightOf = (item: DispatchItem) => formatWeightNumber(shownOf(item));
  const weightSpoken = (item: DispatchItem) => formatWeightEach(shownOf(item));

  // The columns only say how each one sorts; the headings and cells are drawn below, so they follow the language.
  const columns = useMemo(
    () =>
      helper.columns([
        helper.accessor('item_name', { id: 'item', header: 'item', enableSorting: true, sortFn: 'text' }),
        helper.accessor((item) => Number(item.dispatch_quantity) || 0, { id: 'dispatched', header: 'dispatched', enableSorting: true, sortFn: 'basic' }),
        helper.accessor((item) => item.grn_no ?? '', { id: 'grn', header: 'grn' }),
        helper.accessor((item) => item.package_mark ?? '', { id: 'mark', header: 'mark' }),
        helper.accessor((item) => Number(item.weight) || 0, { id: 'weight', header: 'weight' }),
        helper.accessor((item) => item.grn_customer_name ?? '', { id: 'customer', header: 'customer' }),
      ]),
    []
  );
  const grid = useAppTable({ data: items, columns, getRowId: (item) => item.id, getRowCanExpand: () => false });

  if (loading && items.length === 0) {
    return (
      <View style={own.loadingContainer} accessibilityLabel={tr('dispatch.details.loadingItemsLabel')}>
        <ActivityIndicator size="large" color={t.brand.tint} />
        <Text style={own.loadingText}>{tr('dispatch.details.loadingItems')}</Text>
      </View>
    );
  }

  if (items.length === 0) {
    return (
      <PullableState>
        <View style={[styles.list, own.emptyContainer]}>
          <Icon name="cube-outline" size={iconSize.hero} color={t.icon.secondary} style={own.emptyIcon} />
          <Text style={own.emptyTitle}>{tr('dispatch.details.itemsEmptyTitle')}</Text>
          <Text style={own.emptySubtitle}>{tr('dispatch.details.itemsEmptyMessage')}</Text>
        </View>
      </PullableState>
    );
  }

  const openOf = (item: DispatchItem): (() => void) | undefined => {
    const grnId = item.grn_id;
    if (!grnId || item.can_open_grn === false || !onViewGRN) return undefined;
    return () => onViewGRN(grnId);
  };

  // Whose goods, on every row: the column is there only when a line holds another customer's.
  const showCustomer = items.some((item) => item.goods_of);
  const customer: SheetColumn<DispatchItem>[] = showCustomer
    ? [
        {
          id: 'customer',
          icon: 'account-outline',
          name: tr('dispatch.details.table.goodsOfHeading'),
          values: items.map((item) => or(item.grn_customer_name ?? null)),
          valueStyle: styles.primary,
          cell: (item) => <SheetText text={item.grn_customer_name ?? null} />,
        },
      ]
    : [];

  const scrolling: SheetColumn<DispatchItem>[] = [
    {
      id: 'grn',
      icon: 'package-down',
      name: tr('dispatch.details.table.sourceGrnReceived'),
      values: items.map(sourceText),
      valueStyle: styles.link,
      total: grnCount,
      totalStyle: styles.primaryStrong,
      cell: (item) => <SheetGrnLink text={sourceText(item)} onPress={openOf(item)} testID={`dispatch-item-grn-${item.id}`} />,
    },
    {
      id: 'dispatched',
      icon: 'truck-fast-outline',
      name: tr('grn.stock.dispatched'),
      right: true,
      values: items.map(dispatchedOf),
      valueStyle: styles.number,
      total: totalText,
      totalStyle: styles.numberStrong,
      cell: (item) => <Text style={[styles.number, sheet.rightText]} {...ONE_LINE}>{dispatchedOf(item)}</Text>,
    },
    {
      id: 'mark',
      icon: 'tag-text-outline',
      name: tr('grn.item.mark'),
      values: items.map((item) => or(markOf(item))),
      valueStyle: styles.primary,
      cell: (item) => <SheetText text={markOf(item)} />,
    },
    {
      id: 'weight',
      icon: 'weight-kilogram',
      name: tr('common.weightEach'),
      right: true,
      values: items.map((item) => or(weightOf(item))),
      valueStyle: styles.primary,
      cell: (item) => <SheetText text={weightOf(item)} right />,
    },
    ...customer,
  ];

  return (
    <DispatchSheet
      testID="dispatch-items-table"
      rows={grid.getRowModel().rows}
      extraData={grid.state}
      sortColumn={(id) => grid.getColumn(id)}
      pinned={{
        id: 'item',
        icon: 'package-variant-closed',
        name: tr('dispatch.details.table.item'),
        values: items.map((item) => item.item_name),
        cell: (item) => <Text style={styles.primaryStrong}>{item.item_name}</Text>,
      }}
      columns={scrolling}
      row={(item) => {
        const spokenWeight = weightSpoken(item);
        const run = openOf(item);
        const owner = showCustomer ? item.grn_customer_name : undefined;
        return {
          testID: `dispatch-item-row-${item.id}`,
          label: tr('dispatch.details.table.itemRowLabel', {
            item: owner ? `${item.item_name}, ${tr('dispatch.items.goodsOfSpoken', { owner })}` : item.item_name,
            details: spokenWeight ? `, ${spokenWeight}` : '',
            source: sourceSpoken(item),
            bags: bags(item.dispatch_quantity, item.packaging),
          }),
          open: run ? { label: tr('dispatch.details.table.openGrnAction', { number: formatIdentifier(item.grn_no) }), run } : undefined,
        };
      }}
      total={{ testID: 'dispatch-items-total', label: tr('dispatch.details.table.itemsTotalLabel', { lines: lineCount, grns: grnCount, bags: bags(totals.bags, totals.packaging) }) }}
      after={
        loading ? (
          <View style={own.loadingFooter}>
            <ActivityIndicator size="small" color={t.brand.tint} />
            <Text style={own.loadingText}>{tr('dispatch.details.loadingItems')}</Text>
          </View>
        ) : null
      }
    />
  );
};
