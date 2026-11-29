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
import { StatusTag } from '@/components/ui';
import { useDispatchLotStock } from '@/features/dispatch/hooks/useDispatchLotStock';
import { useThemedStyles } from '@/hooks/useTheme';
import { formatIdentifier, t as tr } from '@/i18n';
import { getLanguage } from '@/i18n/language';
import { space, type ThemeTokens } from '@/theme/tokens';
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

/**
 * What a line says about itself, kept per line object and stock text: the screen-reader label naming the item, mark, GRN,
 * quantity, weight, rack, received quantity, stock and, in an order's dispatch, what the order asked.
 */
function lineFactsCache() {
  const cache = new WeakMap<DispatchItemData, Map<string, string>>();
  return {
    label: (item: DispatchItemData, index: number, stockText: string | null, orderAsk: string | null): string => {
      let labels = cache.get(item);
      if (!labels) {
        labels = new Map();
        cache.set(item, labels);
      }
      const key = `${index}|${stockText ?? ''}|${orderAsk ?? ''}`;
      let label = labels.get(key);
      if (label === undefined) {
        label = [
          tr(item.grnItems_package_mark ? 'dispatch.review.itemRowLabelWithMark' : 'dispatch.review.itemRowLabel', {
            index: index + 1,
            item: item.grnItems_item_name,
            mark: item.grnItems_package_mark,
            grn: formatIdentifier(item.grns_gr_no),
            quantity: formatPackages(item.disp_quantity, item.grnItems_packaging),
          }),
          formatWeightEach(item.grnItems_weight),
          tr('grn.item.rackWithValue', { rack: item.grnItems_rack?.trim() || EMPTY }),
          tr('dispatch.details.received', { bags: formatPackages(item.grnItems_quantity, item.grnItems_packaging) }),
          stockText,
          orderAsk,
        ]
          .filter(Boolean)
          .join(', ');
        labels.set(key, label);
      }
      return label;
    },
  };
}

interface ItemCellProps {
  item: DispatchItemData;
  /** "115 left", "120 in stock" or "Checking stock"; null when the stock could not be read. */
  stockText: string | null;
  /** "WMWM8884/1,677", under the item when the GRN column is gone; null while it is a column. */
  source: string | null;
  /** The dispatched quantity under the item, right-aligned, when it has no column of its own. */
  qtyText: string | null;
  /** What the order asked, under the quantity, when it differs. */
  orderAsk: string | null;
  styles: LineStyles;
  table: TableStyles;
}

/** The Item cell of one line: name, mark, the tags (weight, rack, stock) and, when stacked, the GRN text and Qty. */
const ItemCell = React.memo(function ItemCell({ item, stockText, source, qtyText, orderAsk, styles, table }: ItemCellProps) {
  const weightText = formatWeightEach(item.grnItems_weight);
  const mark = item.grnItems_package_mark?.trim();
  const rack = item.grnItems_rack?.trim();
  return (
    <>
      <Text style={table.primaryStrong}>{item.grnItems_item_name}</Text>
      {mark ? (
        <Text style={table.secondary} numberOfLines={MARK_LINES} ellipsizeMode="tail">
          {mark}
        </Text>
      ) : null}
      <View style={styles.itemTags}>
        {weightText !== null && <StatusTag wrap status="neutral" label={weightText} icon="weight-kilogram" />}
        <StatusTag wrap status="neutral" label={rack || EMPTY} accessibilityLabel={tr('grn.item.rackWithValue', { rack: rack || EMPTY })} icon="view-grid-outline" />
        {stockText !== null && <StatusTag wrap status="neutral" label={stockText} icon="warehouse" />}
      </View>
      {source !== null ? <Text style={[table.secondary, styles.stackedGrn]}>{source}</Text> : null}
      {qtyText !== null ? (
        <Text style={table.numberStrong} numberOfLines={1}>
          {qtyText}
        </Text>
      ) : null}
      {orderAsk !== null ? <Text style={table.secondary}>{orderAsk}</Text> : null}
    </>
  );
});

export interface DispatchLinesTableOptions {
  /** The saved lines, oldest first (shown newest first). */
  items: DispatchItemData[];
  isCreateMode: boolean;
  /** A dispatch made from an order: what the order asked of each lot. */
  orderLots: Record<string, OrderLotAsk>;
  /** A tap on a row opens its quantity panel. */
  onRowPress: (item: DispatchItemData) => void;
}

export function useDispatchLinesTable({ items, isCreateMode, orderLots, onRowPress }: DispatchLinesTableOptions) {
  const styles = useThemedStyles(makeStyles);
  const table = useThemedStyles(makeTableStyles);
  const screen = useTableLayout();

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

  const language = getLanguage();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the labels are worded again when the language changes
  const lineFacts = useMemo(() => lineFactsCache(), [language]);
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
              stockText={stockTextOf(line.original)}
              source={stacked ? sourceText({ grn_no: line.original.grns_gr_no, original_quantity: line.original.grnItems_quantity }) : null}
              qtyText={qtyUnder ? formatNumber(line.original.disp_quantity) : null}
              orderAsk={orderAskOf(line.original)}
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
    getRowId: (item) => item.unique_id,
  });

  const dataTable = (
    <DataTable
      table={tanstack}
      variant="card"
      rowStyle={styles.lineRow}
      headerOneLine={false}
      testID="dispatch-items-table"
      onRowPress={(line: AppRow<DispatchItemData>) => onRowPress(line.original)}
      rowTestID={(line) => `dispatch-items-line-${line.original.unique_id}`}
      rowLabel={(line) => lineFacts.label(line.original, line.index, stockTextOf(line.original), orderAskOf(line.original))}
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

  return { dataTable, total };
}
