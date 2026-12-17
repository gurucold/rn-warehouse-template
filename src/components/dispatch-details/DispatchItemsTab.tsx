/**
 * DispatchItemsTab - the dispatch's lines as a read-only spreadsheet that scrolls sideways (WH-621 rework 1; the layout of GRNItemsTab, WH-611)
 *
 * | Item (pinned)  GRN/Received | Dispatched | Mark | Weight each |
 * | Basmati Rice      0161/100  |         25 | PM   | 50 kg       |
 * | Total               2 GRNs  |         65 >|
 *
 * - One row per dispatch line, in the server's order: two lots of the same item are two rows. Under the name: "Goods of ..." when the
 *   goods are another customer's. The GRN number opens the GRN only when the line has a GRN id this account may open.
 * - Item and Dispatched sort from their headings (not sorted, ascending, descending); the total stays the sum of every line.
 * - A dispatch that mixes packagings shows every quantity and the total with its unit (formatPackages).
 * - A row is one element for a screen reader with all its facts in its label; opening the GRN is a row action.
 * - Virtualized (FlatList); loading, empty and pull-to-refresh states as before.
 */

import React, { useMemo } from 'react';
import { View, Text, ActivityIndicator, Pressable, FlatList } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { MIXED_PACKAGING, formatPackages } from '@/utils/packagingWord';
import { formatDate, formatNumber, formatWeightEach, formatWeightNumber, shownWeight, toDate } from '@/utils/formatters';
import { t as tr, formatIdentifier } from '@/i18n';
import { itemTotals, type DispatchItem } from './dispatchDetailsModel';
import {
  makeTableStyles,
  numberColumnWidth,
  rowWidth,
  useTableLayout,
  type TableLayout,
  ONE_LINE,
} from '@/components/common/DetailTable';
import {
  DASH,
  GRID_GAP,
  PINNED_EDGE,
  PINNED_SHARE,
  SORT_ROOM,
  SizerHost,
  SortHeading,
  SwipeArrow,
  makeSheetStyles,
  measuredWidth,
  sheetLineHeight,
  sizerKey,
  useSizes,
  type SizerKind,
  type SizerText,
} from '@/components/common/SheetGrid';
import { createAppColumnHelper, useAppTable } from '@/components/table/appTable';
import { PullableState, useDocumentRefreshControl } from '@/components/common/documentRefresh';
import { useDocumentScroll } from '@/components/common/documentFold';
import { makeItemsStyles } from '@/features/invoice/components/items/itemsStyles';
import { makeTableScroll, SidewaysViewport } from '@/features/invoice/components/items/SidewaysViewport';

export type { DispatchItem } from './dispatchDetailsModel';

interface DispatchItemsTabProps {
  items: DispatchItem[];
  loading?: boolean;
  onViewGRN?: (grn_id: string) => void;
}

type ColumnId = 'item' | 'dispatched' | 'grn' | 'mark' | 'weight';
/** The scrolling columns, left to right (Item with GRN/Received is the pinned one). */
const SCROLLING: readonly ColumnId[] = ['dispatched', 'mark', 'weight'];
/** Columns whose values and heading sit on the right (figures); the others sit on the left. */
const RIGHT_ALIGNED: readonly ColumnId[] = ['dispatched', 'weight'];

const HEADING_ICONS: Record<ColumnId, React.ComponentProps<typeof Icon>['name']> = {
  item: 'package-variant-closed',
  grn: 'package-down',
  dispatched: 'truck-fast-outline',
  mark: 'tag-text-outline',
  weight: 'weight-kilogram',
};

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
 * with "…" (owner, 2026-10-16); the GRNs tab shows it in full. When this column and the bags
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

/** The GRN date for display, "—" when the GRN has none (never today). */
export const grnDateText = (date: string | null): string => (toDate(date) ? formatDate(date) : '—');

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

/** A quantity: a plain number, or with its unit when the dispatch mixes packagings. */
const quantityText = (qty: number, packaging: string | null | undefined, mixed: boolean) =>
  mixed ? bags(qty, packaging) : formatNumber(qty);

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
  const grid_ = useThemedStyles(makeItemsStyles);
  const sheet = useThemedStyles(makeSheetStyles);
  const own = useThemedStyles(makeStyles);
  const t = useTokens();
  const screen = useTableLayout();
  // The first line of every cell is as tall as in the GRN Items tab, so the two tables share a row height.
  const lineH = sheetLineHeight(typography.subhead.lineHeight ?? 20, screen.scale);
  const refreshControl = useDocumentRefreshControl();
  const foldScroll = useDocumentScroll();
  // The one sideways position of the heading, the rows and the Total row.
  const scroll = useMemo(() => makeTableScroll(), []);
  // Real widths of the invisible measuring texts, by column, kind and text, in whole dp.
  const { sizes, onSize } = useSizes();
  const totals = useMemo(() => itemTotals(items), [items]);
  const mixed = totals.packaging === MIXED_PACKAGING;

  const lineCount = tr('dispatch.details.table.lineCount', { count: totals.lines });
  const grnCount = tr('dispatch.details.table.grnCount', { count: totals.grns });
  const totalText = quantityText(totals.bags, totals.packaging, mixed);
  const dispatchedOf = (item: DispatchItem) => quantityText(item.dispatch_quantity, item.packaging, mixed);

  const headings: Record<ColumnId, string> = {
    item: tr('dispatch.details.table.item'),
    dispatched: tr('grn.stock.dispatched'),
    grn: tr('dispatch.details.table.sourceGrnReceived'),
    mark: tr('grn.item.mark'),
    weight: tr('common.weightEach'),
  };
  const or = (text: string | null) => text ?? DASH;
  const markOf = (item: DispatchItem) => present(item.package_mark);
  const shownOf = (item: DispatchItem) => shownWeight(item.weight, item.track_weight);
  // The cell shows the number only (the heading says kg); the spoken row label keeps "kg each".
  const weightOf = (item: DispatchItem) => formatWeightNumber(shownOf(item));
  const weightSpoken = (item: DispatchItem) => formatWeightEach(shownOf(item));

  const distinct = (kind: SizerKind, texts: readonly string[]): SizerText[] => Array.from(new Set(texts)).map((text) => ({ kind, text }));
  // What each sideways column must hold: its distinct values and the bold total - measured, not estimated. A heading is an icon (Rework 3): it needs iconSize.md, and Dispatched also its sort arrow.
  const candidates: Record<ColumnId, SizerText[]> = {
    item: [],
    grn: [],
    dispatched: [...distinct('value', items.map(dispatchedOf)), ...distinct('strong', [totalText])],
    mark: [...distinct('value', items.map((item) => or(markOf(item))))],
    weight: [...distinct('value', items.map((item) => or(weightOf(item))))],
  };
  const headRoom = (id: ColumnId) => iconSize.md + (id === 'dispatched' ? SORT_ROOM : 0);
  const measured = (id: ColumnId): number | null => {
    const got = measuredWidth(id, candidates[id], sizes, 0, id === 'dispatched' ? SORT_ROOM : 0);
    return got === null ? null : Math.max(got, headRoom(id));
  };
  const fit = (id: ColumnId, values: readonly string[], strong: readonly string[] = []) =>
    Math.max(numberColumnWidth(screen, 0, values, strong), headRoom(id));
  const widths: Record<ColumnId, number> = {
    item: 0,
    grn: 0,
    dispatched: measured('dispatched') ?? fit('dispatched', items.map(dispatchedOf), [totalText]),
    mark: measured('mark') ?? fit('mark', items.map((item) => or(markOf(item)))),
    weight: measured('weight') ?? fit('weight', items.map((item) => or(weightOf(item)))),
  };

  // The pinned part: Item and GRN/Received, held between the headings' width and 40 % of the table.
  const est = (text: string, extra: number) => numberColumnWidth(screen, 0, [], [text]) + extra;
  // The widest GRN/Received text (a line's or the Total row's count), which sits right of the name.
  const sourceFigure = Math.max(est(grnCount, 0), ...items.map((item) => est(sourceText(item), 0)));
  const pinnedWidth = (() => {
    const widest = Math.max(
      iconSize.md + SORT_ROOM + space.sm + iconSize.md,
      est(tr('grn.detailsTable.total'), 0) + space.sm + sourceFigure,
      ...items.map((item) => est(item.item_name, space.sm + sourceFigure))
    );
    return Math.min(Math.floor(PINNED_SHARE * rowWidth(screen)), widest + PINNED_EDGE);
  })();
  // When the GRN text would leave the name less than half the pinned cell, it goes under the name (as a long mark does in WH-611).
  const stacked = sourceFigure > (pinnedWidth - PINNED_EDGE - space.sm) / 2;

  // The last column keeps space.md after it, inside the scroll.
  const endPad = (id: ColumnId) => (id === 'weight' ? space.md : 0);
  const columnBox = (id: ColumnId) => widths[id] + GRID_GAP + endPad(id);
  const content = SCROLLING.reduce((sum, id) => sum + columnBox(id), 0);
  // The visible part of the scrolling columns: the card less the row's start padding and the pinned cell.
  const viewport = rowWidth(screen) + space.md - pinnedWidth;
  const sideways = content > viewport;

  // The columns only say how each one sorts; the headings and cells are drawn below, so they follow the language.
  const columns = useMemo(
    () =>
      helper.columns([
        helper.accessor('item_name', { id: 'item', header: 'item', enableSorting: true, sortFn: 'text' }),
        helper.accessor((item) => Number(item.dispatch_quantity) || 0, { id: 'dispatched', header: 'dispatched', enableSorting: true, sortFn: 'basic' }),
        helper.accessor((item) => item.grn_no ?? '', { id: 'grn', header: 'grn' }),
        helper.accessor((item) => item.package_mark ?? '', { id: 'mark', header: 'mark' }),
        helper.accessor((item) => Number(item.weight) || 0, { id: 'weight', header: 'weight' }),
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

  // The heading of a column: a button that sorts where the column sorts (TalkBack says the column and its state).
  const heading = (id: ColumnId) => {
    const column = grid.getColumn(id);
    const right = RIGHT_ALIGNED.includes(id);
    const wraps = SCROLLING.includes(id);
    // The heading is an icon; its word is the spoken name (the icon itself is hidden from screen readers).
    const label = (
      <Icon
        name={HEADING_ICONS[id]}
        size={iconSize.md}
        color={t.icon.secondary}
        importantForAccessibility="no"
        accessibilityElementsHidden
      />
    );
    if (!column?.getCanSort()) {
      return (
        <View accessible accessibilityLabel={headings[id]} testID={`dispatch-items-table-heading-${id}`}>
          {label}
        </View>
      );
    }
    return (
      <SortHeading
        name={headings[id]}
        sorted={column.getIsSorted()}
        onToggle={() => column.toggleSorting()}
        right={right}
        stretch={id === 'item'}
        bottom={wraps}
        testID={`dispatch-items-table-sort-${id}`}
      >
        {label}
      </SortHeading>
    );
  };

  const header = (
    <View style={styles.cardTop} testID="dispatch-items-table-heading">
      <SizerHost
        onSize={onSize}
        entries={SCROLLING.flatMap((id) =>
          candidates[id].map((c) => ({
            key: sizerKey(id, c),
            text: c.text,
            style: id === 'dispatched' ? [c.kind === 'strong' ? styles.numberStrong : styles.number] : c.kind === 'strong' ? [styles.primaryStrong] : [styles.primary],
          }))
        )}
      />
      <SidewaysViewport
        scroll={scroll}
        content={content}
        fill={t.table.headerFill}
        rowStyle={grid_.tableHeader}
        pinned={
          <View style={[grid_.pinnedHead, { width: pinnedWidth }]}>
            <View style={[sheet.headLine, { minHeight: lineH }]}>
              <View style={sheet.grow}>{heading('item')}</View>
              {heading('grn')}
            </View>
          </View>
        }
      >
        {SCROLLING.map((id) => (
          <View key={id} style={[grid_.headCell, { width: columnBox(id), paddingLeft: GRID_GAP, paddingRight: endPad(id), minHeight: lineH, justifyContent: 'flex-end', alignItems: RIGHT_ALIGNED.includes(id) ? 'flex-end' : 'flex-start' }]}>
            {heading(id)}
          </View>
        ))}
      </SidewaysViewport>
    </View>
  );

  const textCell = (id: ColumnId, text: string | null, right = false) => (
    <View key={id} style={[grid_.columnBox, sheet.cell, { width: columnBox(id), paddingLeft: GRID_GAP, paddingRight: endPad(id) }]}>
      <View style={[sheet.lineBox, { minHeight: lineH }]}>
        <Text style={[text ? styles.primary : styles.secondary, grid_.figureText, right && sheet.rightText]} numberOfLines={1}>{text ?? DASH}</Text>
      </View>
    </View>
  );

  const renderRow = (item: DispatchItem) => {
    const grnId = item.grn_id;
    const canOpenGrn = Boolean(grnId && item.can_open_grn !== false && onViewGRN);
    const weight = weightOf(item);
    const spokenWeight = weightSpoken(item);
    const actions = canOpenGrn
      ? [{ name: 'openGrn', label: tr('dispatch.details.table.openGrnAction', { number: formatIdentifier(item.grn_no) }) }]
      : undefined;
    const label = tr('dispatch.details.table.itemRowLabel', {
      item: item.goods_of ? `${item.item_name}, ${tr('dispatch.items.goodsOfSpoken', { owner: item.goods_of })}` : item.item_name,
      details: spokenWeight ? `, ${spokenWeight}` : '',
      source: sourceSpoken(item),
      bags: bags(item.dispatch_quantity, item.packaging),
    });
    const cells = (
      <>
        <View key="dispatched" style={[grid_.columnBox, sheet.cell, { width: columnBox('dispatched'), paddingLeft: GRID_GAP }]}>
          <View style={[sheet.lineBox, { minHeight: lineH }]}>
            <Text style={[styles.number, sheet.rightText]} {...ONE_LINE}>{dispatchedOf(item)}</Text>
          </View>
        </View>
        {textCell('mark', markOf(item))}
        {textCell('weight', weight, true)}
      </>
    );
    const source = (
      <Pressable
        onPress={() => {
          if (canOpenGrn && grnId) onViewGRN?.(grnId);
        }}
        disabled={!canOpenGrn}
        // The row is one element for a screen reader; it offers this as an action instead.
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        style={({ pressed }) => [styles.linkTarget, pressed && canOpenGrn && styles.linkPressed]}
        testID={`dispatch-item-grn-${item.id}`}
      >
        <Text style={canOpenGrn ? styles.link : styles.secondary} {...ONE_LINE}>{sourceText(item)}</Text>
      </Pressable>
    );
    const pinned = (
      <View style={[grid_.pinnedBox, sheet.pinned, { width: pinnedWidth }]}>
        <View style={sheet.itemLine}>
          <View style={[sheet.itemName, sheet.lineCell, { minHeight: lineH }]}>
            <Text style={styles.primaryStrong}>{item.item_name}</Text>
          </View>
          {stacked ? null : <View style={[sheet.receivedBox, { minHeight: lineH }]}>{source}</View>}
        </View>
        {stacked ? <View style={sheet.receivedLine}>{source}</View> : null}
        {item.goods_of ? (
          <Text style={[styles.secondary, sheet.receivedLine]} testID={`dispatch-details-goods-of-${item.id}`}>
            {tr('dispatch.items.goodsOf', { owner: item.goods_of })}
          </Text>
        ) : null}
      </View>
    );
    return (
      <View style={styles.cardSides}>
        <View
          accessible
          accessibilityLabel={label}
          accessibilityActions={actions}
          onAccessibilityAction={(e: { nativeEvent: { actionName: string } }) => {
            if (e.nativeEvent.actionName === 'openGrn' && canOpenGrn && grnId) onViewGRN?.(grnId);
          }}
          testID={`dispatch-item-row-${item.id}`}
        >
          <SidewaysViewport scroll={scroll} content={content} fill={t.surface.card} rowStyle={sheet.row} pinned={pinned}>
            {cells}
          </SidewaysViewport>
        </View>
      </View>
    );
  };

  const footer = (
    <>
      <View
        accessible
        accessibilityLabel={tr('dispatch.details.table.itemsTotalLabel', { lines: lineCount, grns: grnCount, bags: bags(totals.bags, totals.packaging) })}
        testID="dispatch-items-total"
      >
        <SidewaysViewport
          scroll={scroll}
          content={content}
          fill={t.surface.card}
          rowStyle={sheet.totalRow}
          arrows={false}
          endOverlay={sideways ? <SwipeArrow scroll={scroll} content={content} firstEnd={columnBox('dispatched')} /> : undefined}
          pinned={
            <View style={[grid_.pinnedBox, sheet.pinned, { width: pinnedWidth }]}>
              <View style={sheet.itemLine}>
                <View style={[sheet.itemName, sheet.lineCell, { minHeight: lineH }]}>
                  <Text style={styles.primaryStrong}>{tr('grn.detailsTable.total')}</Text>
                </View>
                {stacked ? null : (
                  <View style={[sheet.receivedBox, { minHeight: lineH }]}>
                    <Text style={styles.primaryStrong} {...ONE_LINE}>{grnCount}</Text>
                  </View>
                )}
              </View>
              {stacked ? <Text style={[styles.primaryStrong, sheet.receivedLine]} {...ONE_LINE}>{grnCount}</Text> : null}
            </View>
          }
        >
          {SCROLLING.map((id) =>
            id === 'dispatched' ? (
              <View key={id} style={[grid_.columnBox, sheet.cell, { width: columnBox(id), paddingLeft: GRID_GAP }]}>
                <View style={[sheet.lineBox, { minHeight: lineH }]}>
                  <Text style={[styles.numberStrong, sheet.rightText]} {...ONE_LINE}>{totalText}</Text>
                </View>
              </View>
            ) : (
              <View key={id} style={{ width: columnBox(id) }} />
            )
          )}
        </SidewaysViewport>
      </View>
      {loading ? (
        <View style={own.loadingFooter}>
          <ActivityIndicator size="small" color={t.brand.tint} />
          <Text style={own.loadingText}>{tr('dispatch.details.loadingItems')}</Text>
        </View>
      ) : null}
    </>
  );

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={grid.getRowModel().rows}
      keyExtractor={(row) => row.id}
      // A sort redraws the rows that changed.
      extraData={grid.state}
      renderItem={({ item }) => renderRow(item.original)}
      ListHeaderComponent={header}
      ListFooterComponent={<View style={styles.cardBottom}>{footer}</View>}
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
      testID="dispatch-items-table"
      {...foldScroll}
    />
  );
};
