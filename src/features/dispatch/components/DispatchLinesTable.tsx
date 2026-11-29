/**
 * The lines of a dispatch on step 2 as a table (WH-444, design dispatch-entry.md section 9 points 10 to 13): `DataTable`
 * `variant="card"`, two columns, Item | Qty, newest line first.
 *
 * A closed row has two lines. Line 1: "A0298/227 · Apple · 14 kg each" (GRN number / quantity received, the item, the weight) and the
 * quantity being dispatched with its unit at the right. Line 2: the mark and the rack, each with its icon, and, at the
 * right, what is left ("226 left"; in an edit "90 in stock" or "Checking stock"). A tap opens the row: the order's ask
 * when it differs, then "Edit" (the quantity panel) and "Remove".
 *
 * `useDispatchLinesTable` gives the table and its total row apart: the total is pinned above the bottom bar by the
 * screen while the rows scroll.
 */
import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { createAppColumnHelper, useAppTable, type AppRow } from '@/components/table/appTable';
import { DataTable } from '@/components/table/DataTable';
import { RowChevron, TABLE_OUTLINE, makeTableStyles, nb, numberColumnWidth, useTableLayout } from '@/components/common/DetailTable';
import { LotFacts } from '@/features/dispatch/components/LotFacts';
import { useDispatchLotStock } from '@/features/dispatch/hooks/useDispatchLotStock';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { formatIdentifier, t as tr } from '@/i18n';
import { fontWeight, iconSize, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import type { DispatchItemData, OrderLotAsk } from '@/types/dispatch.types';
import { formatNumber, formatWeightEach, formatWeightPlain } from '@/utils/formatters';
import { formatPackages, sharedPackaging } from '@/utils/packagingWord';

/** Qty column width at font scale 1. */
const QTY_WIDTH = 64;

const lineColumnHelper = createAppColumnHelper<DispatchItemData>();

const makeStyles = (t: ThemeTokens) => ({
  // The weight on line 1, after the item: quiet, no icon
  itemWeight: {
    ...typography.footnote,
    color: t.text.secondary,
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
  itemLine: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'baseline' as const,
  },
  grnLink: {
    ...typography.headline,
    color: t.brand.tint,
    fontVariant: ['tabular-nums' as const],
  },
  // The link and its separator never part, so a wrapped line starts with the item, not with "·"
  grnGroup: {
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
  },
  // The card sits on the same edges as the "Add item" button and the bottom bar
  cardFlush: {
    marginHorizontal: 0,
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
    gap: space.sm,
    marginTop: space.xs,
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
  // The total row's own rule is the wrapper's (border.divider); no second one
  totalRowPlain: {
    borderTopWidth: 0,
  },
  // A hairline between lines in border.divider, inset to the cell padding at both ends; no gap or other rule
  lineRow: {
    marginHorizontal: space.md,
    paddingHorizontal: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  // The pinned total: on the card, a divider above it, its figures padded like the card's lines
  pinnedTotal: {
    backgroundColor: t.surface.card,
    borderTopWidth: 1,
    borderTopColor: t.border.divider,
    // The same edges as the table card: the scroll content's padding and the card's outline; the row then pads like the table's lines
    paddingHorizontal: space.lg + TABLE_OUTLINE,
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
}

export function useDispatchLinesTable({ items, isCreateMode, orderLots, onEdit, onRemove, disabled = false }: DispatchLinesTableOptions) {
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
        const ask = orderLots[item.grnItems_id] as OrderLotAsk | undefined;
        return ask && ask.requested !== item.disp_quantity
          ? tr('dispatch.items.orderAsks', { bags: formatPackages(ask.requested, item.grnItems_packaging) })
          : null;
      },
    [orderLots]
  );

  const lines = useMemo(() => [...items].reverse(), [items]);

  const totals = useMemo(() => {
    const totalQuantity = items.reduce((sum, item) => sum + item.disp_quantity, 0);
    return { totalQuantity, uniqueGRNs: new Set(items.map((item) => item.grns_gr_no)).size };
  }, [items]);

  const grnCount = tr('dispatch.details.table.grnCount', { count: totals.uniqueGRNs });
  const lineCount = tr('dispatch.details.table.lineCount', { count: items.length });

  const totalText = formatPackages(totals.totalQuantity, sharedPackaging(items.map((item) => item.grnItems_packaging)));
  const qtyWidth = numberColumnWidth(
    screen,
    QTY_WIDTH,
    [],
    [...items.map((item) => formatPackages(item.disp_quantity, item.grnItems_packaging)), totalText]
  );

  const columns = lineColumnHelper.columns([
    lineColumnHelper.display({
      id: 'item',
      header: tr('common.item'),
      meta: { width: 'grow' },
      cell: ({ row: line }) => {
        const item = line.original;
        // Line 1: the GRN number / quantity received as a link, then the item and the weight. Line 2: the mark and the rack.
        const grnNumber = formatIdentifier(item.grns_gr_no);
        const weight = formatWeightPlain(item.grnItems_weight);
        return (
          <View style={styles.itemCell}>
            <View style={styles.itemLine}>
              <View style={styles.grnGroup}>
              <Pressable
                onPress={() => router.push(`/grn-details/${item.grns_id}` as Href)}
                hitSlop={{ top: space.md, bottom: space.md, left: space.sm, right: space.sm }}
                accessibilityRole="button"
                accessibilityLabel={tr('dispatch.grnSheet.viewGrnNumbered', { number: grnNumber })}
                testID={`dispatch-items-grn-link-${item.unique_id}`}
              >
                <Text style={styles.grnLink}>{`${grnNumber}/${formatNumber(item.grnItems_quantity)}`}</Text>
              </Pressable>
              <Text style={styles.itemName}>{' · '}</Text>
              </View>
              <Text style={styles.itemName}>
                {item.grnItems_item_name}
                {weight ? <Text style={styles.itemWeight}>{nb(` · ${weight}`)}</Text> : null}
              </Text>
            </View>
            <LotFacts mark={item.grnItems_package_mark} rack={item.grnItems_rack} textStyle={styles.itemFacts} />
            {stockFailed ? <StockReadError onRetry={stock.retry} /> : null}
          </View>
        );
      },
    }),
    lineColumnHelper.display({
      id: 'qty',
      header: tr('lists.card.colQty'),
      // One width for the header, every row and the total, so the quantities end at one right edge
      meta: { width: qtyWidth, numeric: true },
      cell: ({ row: line }) => (
        <Text style={table.numberStrong} numberOfLines={1}>
          {formatPackages(line.original.disp_quantity, line.original.grnItems_packaging)}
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
    return [
      tr('dispatch.grnSheet.grnNumbered', { number: formatIdentifier(item.grns_gr_no) }),
      tr('dispatch.details.received', { bags: formatPackages(item.grnItems_quantity, item.grnItems_packaging) }),
      item.grnItems_item_name,
      mark ? `${tr('common.packageMark')} ${mark}` : null,
      rack ? tr('grn.item.rackWithValue', { rack }) : null,
      formatWeightEach(item.grnItems_weight),
      formatPackages(item.disp_quantity, item.grnItems_packaging),
    ]
      .filter(Boolean)
      .join(', ');
  };

  const dataTable = (
    <DataTable
      table={tanstack}
      variant="card"
      style={styles.cardFlush}
      rowStyle={styles.lineRow}
      headerOneLine={false}
      testID="dispatch-items-table"
      renderDetail={(line: AppRow<DispatchItemData>) => detail(line.original)}
      rowTestID={(line) => `dispatch-items-line-${line.original.unique_id}`}
      detailTestID={(line) => `dispatch-items-details-${line.original.unique_id}`}
      rowLabel={(line) => rowLabel(line.original)}
    />
  );

  // The total row, for the screen to pin above the bottom bar; its quantity ends at the Qty column's edge
  const total = (
    <View style={styles.pinnedTotal}>
      <View
        style={[table.footerRow, styles.totalRowPlain]}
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
    </View>
  );

  return { dataTable, total, stock: { failed: stockFailed, retry: stock.retry } };
}
