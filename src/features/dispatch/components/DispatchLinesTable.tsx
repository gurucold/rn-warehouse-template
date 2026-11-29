/**
 * The lines of a dispatch on step 2 as a table (WH-444, design dispatch-entry.md section 9 point 10): `DataTable`
 * `variant="card"`, columns Item | GRN/Received | Qty, newest line first, the item cell with its mark and the tags for
 * the weight, the rack and the stock ("226 left" in a new dispatch, "90 in stock" or "Checking stock" in an edit). The
 * columns are those of the old Review step's table (57a104d7). A tap on a row opens its quantity panel.
 *
 * `useDispatchLinesTable` gives the table and its total row apart: the total is pinned above the bottom bar by the
 * screen while the rows scroll.
 */
import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { createAppColumnHelper, useAppTable, type AppRow } from '@/components/table/appTable';
import { DataTable } from '@/components/table/DataTable';
import { RowChevron } from '@/components/common/DetailTable';
import {
  crowded,
  lastColumnAlone,
  makeTableStyles,
  nb,
  nestedRowWidth,
  numberColumnWidth,
  useTableLayout,
} from '@/components/common/DetailTable';
import { sourceColumnWidth, sourceText } from '@/components/dispatch-details/DispatchItemsTab';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { Pressable } from 'react-native';
import { useDispatchLotStock } from '@/features/dispatch/hooks/useDispatchLotStock';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { formatIdentifier, t as tr } from '@/i18n';
import { fontWeight, iconSize, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import type { DispatchItemData, OrderLotAsk } from '@/types/dispatch.types';
import { formatNumber, formatWeightEach } from '@/utils/formatters';
import { formatPackages, sharedPackaging } from '@/utils/packagingWord';

/** A long mark wraps to this many lines and is then cut; the whole mark is in the line's spoken label. */
const MARK_LINES = 2;

/** Qty column width at font scale 1: room for "12,500". */
const QTY_WIDTH = 48;

/** An empty value of the details (style guide 12.3). */
const EMPTY = '—';

type LineStyles = ReturnType<typeof makeStyles>;
type TableStyles = ReturnType<typeof makeTableStyles>;

const lineColumnHelper = createAppColumnHelper<DispatchItemData>();

const makeStyles = (t: ThemeTokens) => ({
  itemTags: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: space.s6,
    marginTop: space.xs,
  },
  stackedGrn: {
    marginTop: space.xs,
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
    // The card's side padding; the row itself pads like the table's lines (space.md)
    paddingHorizontal: space.lg,
  },
});

interface ItemCellProps {
  item: DispatchItemData;
  /** "WMWM8884/1,677", under the item when the GRN column is gone; null while it is a column. */
  source: string | null;
  /** The dispatched quantity under the item, right-aligned, when it has no column of its own. */
  qtyText: string | null;
  styles: LineStyles;
  table: TableStyles;
}

/** The Item cell of one line: name, mark, the tags (weight, rack, stock) and, when stacked, the GRN text and Qty. */
const ItemCell = React.memo(function ItemCell({ item, source, qtyText, styles, table }: ItemCellProps) {
  const mark = item.grnItems_package_mark?.trim();
  return (
    <>
      <Text style={table.primaryStrong}>{item.grnItems_item_name}</Text>
      {mark ? (
        <Text style={table.secondary} numberOfLines={MARK_LINES} ellipsizeMode="tail">
          {mark}
        </Text>
      ) : null}
      {source !== null ? <Text style={[table.secondary, styles.stackedGrn]}>{source}</Text> : null}
      {qtyText !== null ? (
        <Text style={table.numberStrong} numberOfLines={1}>
          {qtyText}
        </Text>
      ) : null}
    </>
  );
});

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
  const screen = useTableLayout();
  const tokens = useTokens();

  // Fresh stock of every lot, one read per GRN (edit mode only)
  const stock = useDispatchLotStock(items, !isCreateMode);
  const stockStatus = isCreateMode ? 'ready' : stock.status;
  const stockOf = stock.stockOf;
  /** The stock tag of a line: bags left in a new dispatch, the stock read again in an edit; none after a failed read. */
  const stockTextOf = useMemo(
    () =>
      (item: DispatchItemData): string | null => {
        if (isCreateMode) return tr('dispatch.review.stockLeft', { stock: formatNumber(item.grnItems_stock - item.disp_quantity) });
        if (stockStatus === 'loading') return tr('dispatch.review.stockChecking');
        if (stockStatus === 'error') return null;
        return tr('dispatch.review.stockInStock', { stock: formatNumber(stockOf(item.grnItems_id) ?? item.grnItems_stock) });
      },
    [isCreateMode, stockStatus, stockOf]
  );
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

  const sources = useMemo(() => items.map((item) => ({ grn_no: item.grns_gr_no, original_quantity: item.grnItems_quantity })), [items]);
  const grnHeading = tr('dispatch.details.table.sourceGrnReceived');
  const grnCount = tr('dispatch.details.table.grnCount', { count: totals.uniqueGRNs });
  const lineCount = tr('dispatch.details.table.lineCount', { count: items.length });
  // The Qty column is as wide as its widest number, the total included; both columns are drawn `space.xs` wider.
  const qtyWidth = numberColumnWidth(screen, QTY_WIDTH, items.map((item) => formatNumber(item.disp_quantity)), [formatNumber(totals.totalQuantity)]) + space.xs;
  const grnWidth = sourceColumnWidth(sources, screen, [grnCount], grnHeading);
  // A long GRN/received or a big quantity would squeeze the item names: the GRN text goes under the item, and a
  // Qty that would still crowd it goes there too, right-aligned.
  const row = nestedRowWidth(screen);
  const stacked = screen.stacked || crowded(row, [grnWidth, qtyWidth], 0, screen.scale);
  const qtyUnder = stacked && lastColumnAlone(row, qtyWidth, screen.scale);

  const columns =
      lineColumnHelper.columns([
        lineColumnHelper.display({
          id: 'item',
          header: tr('common.item'),
          meta: { width: 'grow' },
          cell: ({ row: line }) => (
            <ItemCell
              item={line.original}
              source={stacked ? sourceText({ grn_no: line.original.grns_gr_no, original_quantity: line.original.grnItems_quantity }) : null}
              qtyText={qtyUnder ? formatNumber(line.original.disp_quantity) : null}
              styles={styles}
              table={table}
            />
          ),
        }),
        ...(stacked
          ? []
          : [
              lineColumnHelper.display({
                id: 'grn',
                header: grnHeading,
                meta: { width: grnWidth, headerOneLine: true },
                cell: ({ row: line }) => (
                  <Text style={table.primary} numberOfLines={1}>
                    {sourceText({ grn_no: line.original.grns_gr_no, original_quantity: line.original.grnItems_quantity })}
                  </Text>
                ),
              }),
            ]),
        lineColumnHelper.display({
          id: 'qty',
          header: tr('lists.card.colQty'),
          // Under the item the quantity has no column of its own, only its heading over the end of the row.
          meta: { width: qtyUnder ? 'auto' : qtyWidth, numeric: true, headerOnly: qtyUnder },
          cell: ({ row: line }) => <Text style={table.numberStrong} numberOfLines={1}>{formatNumber(line.original.disp_quantity)}</Text>,
        }),
      ]);
  const tanstack = useAppTable({
    columns,
    data: lines,
    getRowCanExpand: () => true,
    getRowId: (item) => item.unique_id,
  });

  // An open row: the lines the old cell's tags held, then "Edit" and "Remove"
  const detail = (item: DispatchItemData) => {
    const weightText = formatWeightEach(item.grnItems_weight);
    const rack = item.grnItems_rack?.trim();
    const stockText = stockTextOf(item);
    const orderAsk = orderAskOf(item);
    const line = (icon: React.ComponentProps<typeof Icon>['name'], text: string, label?: string) => (
      <View style={styles.detailLine}>
        <Icon name={icon} size={iconSize.sm} color={tokens.icon.secondary} style={styles.detailIcon} />
        <Text style={table.secondary} accessibilityLabel={label}>
          {text}
        </Text>
      </View>
    );
    return (
      <>
        {weightText !== null ? line('weight-kilogram', weightText) : null}
        {line('view-grid-outline', rack || EMPTY, tr('grn.item.rackWithValue', { rack: rack || EMPTY }))}
        {stockText !== null ? line('warehouse', stockText) : null}
        {!isCreateMode && stockStatus === 'error' ? <StockReadError onRetry={stock.retry} /> : null}
        {orderAsk !== null ? line('clipboard-text-outline', orderAsk) : null}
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

  // The closed row says the item, its mark, the GRN, what was received and the quantity; the open part follows it
  const rowLabel = (item: DispatchItemData): string =>
    [
      item.grnItems_item_name,
      item.grnItems_package_mark?.trim(),
      tr('dispatch.grnSheet.grnNumbered', { number: formatIdentifier(item.grns_gr_no) }),
      tr('dispatch.details.received', { bags: formatPackages(item.grnItems_quantity, item.grnItems_packaging) }),
      formatPackages(item.disp_quantity, item.grnItems_packaging),
    ]
      .filter(Boolean)
      .join(', ');

  const dataTable = (
    <DataTable
      table={tanstack}
      variant="card"
      rowStyle={styles.lineRow}
      headerOneLine={false}
      testID="dispatch-items-table"
      renderDetail={(line: AppRow<DispatchItemData>) => detail(line.original)}
      rowTestID={(line) => `dispatch-items-line-${line.original.unique_id}`}
      detailTestID={(line) => `dispatch-items-details-${line.original.unique_id}`}
      rowLabel={(line) => rowLabel(line.original)}
    />
  );

  // The total row, as the old step had it, for the screen to pin above the bottom bar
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
          <Text style={table.secondary}>{nb(stacked ? `${lineCount} · ${grnCount}` : lineCount)}</Text>
        </View>
        {!stacked ? (
          <View style={{ width: grnWidth }}>
            <Text style={table.primaryStrong} numberOfLines={1}>
              {grnCount}
            </Text>
          </View>
        ) : null}
        <Text style={[table.numberStrong, { width: qtyWidth }]} numberOfLines={1}>
          {formatNumber(totals.totalQuantity)}
        </Text>
      </View>
    </View>
  );

  return { dataTable, total, stock: { failed: !isCreateMode && stockStatus === 'error', retry: stock.retry } };
}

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

/** The stock of a line could not be read (Edit): it says so, with "Try again" as a text button; used in the open row and in the quantity panel. */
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
