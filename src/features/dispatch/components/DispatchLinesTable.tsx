/**
 * The lines of a dispatch on step 2 as a table (WH-444, design dispatch-entry.md section 9 points 10 to 13): `DataTable`
 * `variant="card"`, two columns, Item | Qty, newest line first.
 *
 * A closed row has two lines. Line 1: "A0298/227 · Apple · 14 kg each" (GRN number / quantity received, the item, the weight) and the
 * quantity being dispatched with its unit at the right. Line 2: the mark and the rack, each with its icon, and, at the
 * right, what is left ("226 left"; in an edit "90 in stock" or "Checking stock"). A tap opens the row: the order's ask
 * when it differs, then "Edit" (the quantity panel), "View GRN" and "Remove".
 *
 * `useDispatchLinesTable` renders the table with `bodyScroll` and `total` as its sticky footer inside the card: the
 * card fills the space down to the bottom bar while rows scroll between the sticky header and Total (`hideTotal` hides
 * Total while the keyboard is up).
 */
import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { createAppColumnHelper, useAppTable, type AppRow } from '@/components/table/appTable';
import { DataTable } from '@/components/table/DataTable';
import { RowChevron, makeTableStyles, nb, numberColumnWidth, useTableLayout } from '@/components/common/DetailTable';
import { LotFacts } from '@/features/dispatch/components/LotFacts';
import { useDispatchLotStock } from '@/features/dispatch/hooks/useDispatchLotStock';
import { countUniqueDispatchGrns } from '@/features/dispatch/utils/grnIdentity';
import { otherGoodsOwner } from '@/features/dispatch/utils/lotOwnership';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { formatIdentifier, t as tr } from '@/i18n';
import { fontWeight, iconSize, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import type { DispatchItemData, OrderLotAsk } from '@/types/dispatch.types';
import { formatNumber, formatWeightEach, formatWeightPlain, shownWeight } from '@/utils/formatters';
import { formatPackages, sharedPackaging } from '@/utils/packagingWord';

const lineColumnHelper = createAppColumnHelper<DispatchItemData>();

const makeStyles = (t: ThemeTokens) => ({
  // The weight on line 1, after the item: quiet, no icon
  itemWeight: {
    ...typography.footnote,
    color: t.text.secondary,
    flexShrink: 0,
  },
  itemFacts: {
    ...typography.footnote,
    color: t.text.secondary,
  },
  // One gap between line 1, line 2 and the stock words, the same on every row
  itemCell: {
    gap: space.xs,
  },
  // Line 1: the GRN link, then the item and the weight, wrapping together
  grnNumber: {
    ...typography.headline,
    color: t.text.primary,
    flexShrink: 0,
    fontVariant: ['tabular-nums' as const],
  },
  // Line 1 is one line: the GRN link and the weight keep their size, the item name between them shrinks
  itemLine: {
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
  },
  // The card sits on the same edges as the "Add item" button and the bottom bar
  cardFlush: {
    marginHorizontal: 0,
    marginTop: 0,
    marginBottom: 0,
    // The card fills its parent (`flex: 1, minHeight: 0`): rows scroll inside it while header and footer stay sticky
    flex: 1,
    minHeight: 0,
  },
  itemName: {
    ...typography.headline,
    color: t.text.primary,
    flexShrink: 1,
  },
  detailLine: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
  },
  detailIcon: {
    width: iconSize.md,
    textAlign: 'center' as const,
  },
  detailActions: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    marginTop: space.xs,
  },
  detailActionInner: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
  },
  detailAction: {
    minHeight: touchTarget,
    minWidth: touchTarget,
    paddingHorizontal: space.md,
    borderRadius: radius.button,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  detailActionPressed: {
    backgroundColor: t.brand.subtle,
  },
  detailActionOff: {
    opacity: t.interaction.disabledOpacity,
  },
  detailActionText: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.brand.tint,
  },
  detailRemoveText: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.status.negative.text,
  },
  // A hairline between lines in border.divider, inset to the cell padding at both ends; no gap or other rule
  lineRow: {
    marginHorizontal: space.md,
    paddingHorizontal: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
});


const makeErrorStyles = (t: ThemeTokens) => ({
  row: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
    columnGap: space.sm,
  },
  text: {
    ...typography.footnote,
    color: t.status.negative.text,
    flexShrink: 1,
  },
  retry: {
    minHeight: touchTarget,
    minWidth: touchTarget,
    paddingHorizontal: space.sm,
    justifyContent: 'center' as const,
  },
  retryText: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.brand.tint,
  },
});

/** The stock of a line could not be read (Edit): it says so, with "Try again" as a text button; used in the row and in the quantity panel. */
export function StockReadError({ onRetry }: { onRetry: () => void }) {
  const styles = useThemedStyles(makeErrorStyles);
  return (
    <View style={styles.row} accessibilityRole="alert" testID="dispatch-stock-read-error">
      <Text style={styles.text}>{tr('dispatch.review.stockErrorMessage')}</Text>
      <Pressable style={styles.retry} onPress={onRetry} accessibilityRole="button" accessibilityLabel={tr('common.retry')} testID="dispatch-stock-retry">
        <Text style={styles.retryText}>{tr('common.retry')}</Text>
      </Pressable>
    </View>
  );
}

export interface DispatchLinesTableOptions {
  /** The saved lines, oldest first (shown newest first). */
  items: DispatchItemData[];
  isCreateMode: boolean;
  /** A dispatch made from an order: what the order asked of each lot. */
  orderLots: Record<string, OrderLotAsk>;
  /** "Edit" in an open row: opens the line's quantity panel. */
  onEdit: (item: DispatchItemData) => void;
  /** "Remove" in an open row: removes the line. */
  onRemove: (item: DispatchItemData) => void;
  /** The form is locked (the server is being asked what became of the save): no Edit or Remove. */
  disabled?: boolean;
  /** Hides the sticky Total footer row (e.g. while the keyboard is up). */
  hideTotal?: boolean;
  /** The dispatch's customer: a line from another customer's GRN says whose goods it holds (WH-537). */
  customerId?: string | null;
}

export function useDispatchLinesTable({ items, isCreateMode, orderLots, onEdit, onRemove, disabled = false, hideTotal = false, customerId }: DispatchLinesTableOptions) {
  const styles = useThemedStyles(makeStyles);
  const table = useThemedStyles(makeTableStyles);
  const tokens = useTokens();
  const screen = useTableLayout();

  // Fresh stock of every lot, one read per GRN (edit mode only)
  const stock = useDispatchLotStock(items, !isCreateMode);
  const stockStatus = isCreateMode ? 'ready' : stock.status;
  const stockFailed = !isCreateMode && stockStatus === 'error';
  const orderAskOf = useMemo(
    () =>
      (item: DispatchItemData): string | null => {
        const ask: OrderLotAsk | undefined = orderLots[item.grnItems_id];
        return ask && ask.requested !== item.disp_quantity
          ? tr('dispatch.items.orderAsks', { bags: formatPackages(ask.requested, item.grnItems_packaging) })
          : null;
      },
    [orderLots]
  );

  const lines = useMemo(() => [...items].reverse(), [items]);

  const totals = useMemo(() => {
    const totalQuantity = items.reduce((sum, item) => sum + item.disp_quantity, 0);
    return { totalQuantity, uniqueGRNs: countUniqueDispatchGrns(items) };
  }, [items]);

  const grnCount = tr('dispatch.details.table.grnCount', { count: totals.uniqueGRNs });
  const lineCount = tr('dispatch.details.table.lineCount', { count: items.length });

  // Qty and the total are numbers only; the unit is on the open row and in the spoken label
  const totalText = formatNumber(totals.totalQuantity);
  // As wide as the widest quantity or the total, or the heading icon
  const qtyWidth = Math.max(
    iconSize.lg,
    numberColumnWidth(screen, 0, [], [...items.map((item) => formatNumber(item.disp_quantity)), totalText])
  );

  const columns = lineColumnHelper.columns([
    lineColumnHelper.display({
      id: 'item',
      header: tr('common.item'),
      meta: { width: 'grow', headerIcon: 'package-variant-closed' },
      cell: ({ row: line }) => {
        const item = line.original;
        // Line 1: the GRN number / quantity received as a link, then the item and the weight. Line 2: the mark and the rack.
        const grnNumber = formatIdentifier(item.grns_gr_no);
        const weight = formatWeightPlain(shownWeight(item.grnItems_weight, item.grnItems_track_weight));
        const owner = otherGoodsOwner(customerId, item.grns_customer_id, item.grns_customer_name);
        return (
          <View style={styles.itemCell}>
            <View style={styles.itemLine}>
              <Text style={styles.grnNumber}>{`${grnNumber}/${formatNumber(item.grnItems_quantity)}`}</Text>
              {/* One line: only the item name shrinks, cut by an ellipsis; the GRN link and the weight never do */}
              <Text style={styles.itemName} numberOfLines={1} ellipsizeMode="tail">{` · ${item.grnItems_item_name}`}</Text>
              {weight ? <Text style={styles.itemWeight}>{` · ${weight}`}</Text> : null}
            </View>
            <LotFacts mark={item.grnItems_package_mark} rack={item.grnItems_rack} textStyle={styles.itemFacts} />
            {owner ? (
              <Text style={table.secondary} testID={`dispatch-items-goods-of-${item.unique_id}`}>
                {tr('dispatch.items.goodsOf', { owner })}
              </Text>
            ) : null}
            {stockFailed ? <StockReadError onRetry={stock.retry} /> : null}
          </View>
        );
      },
    }),
    lineColumnHelper.display({
      id: 'qty',
      header: tr('lists.card.colQty'),
      // One width for the header, every row and the total, so the quantities end at one right edge
      meta: { width: qtyWidth, numeric: true, headerIcon: 'truck-fast-outline' },
      cell: ({ row: line }) => (
        <Text style={table.numberStrong} numberOfLines={1}>
          {formatNumber(line.original.disp_quantity)}
        </Text>
      ),
    }),
  ]);
  const tanstack = useAppTable({
    columns,
    data: lines,
    getRowCanExpand: () => true,
    getRowId: (item) => item.unique_id,
  });

  // An open row: the order's ask when it differs, then "Edit" and "Remove"
  const detail = (item: DispatchItemData) => {
    const orderAsk = orderAskOf(item);
    return (
      <>
        {/* The full item name (line 1 may have cut it) and the quantity with its unit */}
        <Text style={table.primary}>{item.grnItems_item_name}</Text>
        <View style={styles.detailLine}>
          <Icon name="counter" size={iconSize.sm} color={tokens.icon.secondary} style={styles.detailIcon} />
          <Text style={table.secondary}>{formatPackages(item.disp_quantity, item.grnItems_packaging)}</Text>
        </View>
        {orderAsk !== null ? (
          <View style={styles.detailLine}>
            <Icon name="clipboard-text-outline" size={iconSize.sm} color={tokens.icon.secondary} style={styles.detailIcon} />
            <Text style={table.secondary}>{orderAsk}</Text>
          </View>
        ) : null}
        <View style={styles.detailActions}>
          <Pressable
            style={({ pressed }) => [styles.detailAction, pressed && styles.detailActionPressed, disabled && styles.detailActionOff]}
            onPress={() => onEdit(item)}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={tr('common.edit')}
            accessibilityState={{ disabled }}
            testID={`dispatch-items-edit-${item.unique_id}`}
          >
            <Text style={styles.detailActionText}>{tr('common.edit')}</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.detailAction, pressed && styles.detailActionPressed]}
            onPress={() => router.push(`/grn-details/${item.grns_id}` as Href)}
            accessibilityRole="button"
            accessibilityLabel={tr('dispatch.grnSheet.viewGrnNumbered', { number: formatIdentifier(item.grns_gr_no) })}
            testID={`dispatch-items-grn-link-${item.unique_id}`}
          >
            <View style={styles.detailActionInner}>
              <Icon name="package-down" size={iconSize.sm} color={tokens.brand.tint} />
              <Text style={styles.detailActionText}>{tr('dispatch.grnSheet.viewGrn')}</Text>
            </View>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.detailAction, pressed && styles.detailActionPressed, disabled && styles.detailActionOff]}
            onPress={() => onRemove(item)}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={tr('common.remove')}
            accessibilityState={{ disabled }}
            testID={`dispatch-items-remove-${item.unique_id}`}
          >
            <Text style={styles.detailRemoveText}>{tr('common.remove')}</Text>
          </Pressable>
        </View>
      </>
    );
  };

  // "GRN A0298, received 227, Apple, mark G/4 self, rack F2/C7, 14 kg each, quantity 1 box, 226 left"
  const rowLabel = (item: DispatchItemData): string => {
    const mark = item.grnItems_package_mark?.trim();
    const rack = item.grnItems_rack?.trim();
    const owner = otherGoodsOwner(customerId, item.grns_customer_id, item.grns_customer_name);
    return [
      tr('dispatch.grnSheet.grnNumbered', { number: formatIdentifier(item.grns_gr_no) }),
      tr('dispatch.details.received', { bags: formatPackages(item.grnItems_quantity, item.grnItems_packaging) }),
      item.grnItems_item_name,
      owner ? tr('dispatch.items.goodsOfSpoken', { owner }) : null,
      mark ? `${tr('common.packageMark')} ${mark}` : null,
      rack ? tr('grn.item.rackWithValue', { rack }) : null,
      formatWeightEach(shownWeight(item.grnItems_weight, item.grnItems_track_weight)),
      formatPackages(item.disp_quantity, item.grnItems_packaging),
    ]
      .filter(Boolean)
      .join(', ');
  };

  // The total is the table's own sticky footer row at the bottom of the card (1 px top border; hidden when hideTotal)
  const total = (
    <View
      style={table.footerRow}
      accessible
      accessibilityLabel={tr('dispatch.details.table.itemsTotalLabel', {
        lines: lineCount,
        grns: grnCount,
        bags: formatPackages(totals.totalQuantity, sharedPackaging(items.map((item) => item.grnItems_packaging))),
      })}
      testID="dispatch-items-total"
    >
      <RowChevron expandable={false} expanded={false} />
      <View style={table.grow}>
        <Text style={table.primaryStrong}>{tr('common.total')}</Text>
        <Text style={table.secondary}>{nb(`${lineCount} · ${grnCount}`)}</Text>
      </View>
      <Text style={[table.numberStrong, { width: qtyWidth }]} numberOfLines={1}>
        {totalText}
      </Text>
    </View>
  );

  const dataTable = (
    <DataTable
      table={tanstack}
      variant="card"
      style={styles.cardFlush}
      bodyScroll
      rowStyle={styles.lineRow}
      testID="dispatch-items-table"
      renderDetail={(line: AppRow<DispatchItemData>) => detail(line.original)}
      rowTestID={(line) => `dispatch-items-line-${line.original.unique_id}`}
      detailTestID={(line) => `dispatch-items-details-${line.original.unique_id}`}
      rowLabel={(line) => rowLabel(line.original)}
      footer={hideTotal ? null : total}
    />
  );

  return { dataTable, stock: { failed: stockFailed, status: stockStatus, retry: stock.retry, stockOf: stock.stockOf } };
}
