/**
 * GRNItemsTab - the GRN's lots as a read-only spreadsheet that scrolls sideways (docs/STYLE_GUIDE.md 13.7, WH-611 rework 2)
 *
 * | Item (pinned) Received | In stock | Rack | Weight each | Packaging |
 * | Mark                   |      |           |             |            |          |
 * | Potatoes      1,200  > |    [600] | A-12 | 50 kg       | Bag       |
 * | PM                     |
 *
 * - One row per GRN line (lot), in the server's order (line ids are time-based: the order of entry). Every fact of the lot
 *   is its own column; none is "–" when missing (a per-unit item has no weight). Under the name: the unsent
 *   and held notes (Low stock is only in the row's spoken label). In stock is the number in the level-coloured pill of the GRN list.
 * - Item stays where it is; the other columns, the heading row and the Total row move together (one shared offset, the
 *   invoice line table's `SidewaysViewport`). The columns never stack, whatever the text size or width.
 * - Nothing opens in place. A row with dispatches shows a chevron in the Item cell and opens that lot's dispatches
 *   (online only); a row with none is not pressable.
 * - Item, Received, Rack and In stock sort from their headings (not sorted, ascending, descending); the
 *   totals stay the sums of every line.
 * - A row is one element for a screen reader, with all its facts in its label.
 * - Virtualized (FlatList); loading and empty states as before.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import type { LayoutChangeEvent } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatNumber, formatWeightEach, formatWeightPlain, shownWeight } from '@/utils/formatters';
import { getGRNStockStatus } from '@/features/grn/utils/grnStockStatus';
import { getStockValueLevel } from '@/utils/stockStatus';
import { t as tr } from '@/i18n';
import { ONE_LINE, TABLE_OUTLINE, makeTableStyles, numberColumnWidth, rowWidth, useTableLayout } from '@/components/common/DetailTable';
import { createAppColumnHelper, useAppTable } from '@/components/table/appTable';
import { useDocumentScroll } from '@/components/common/documentFold';
import { PullableState, useDocumentRefreshControl } from '@/components/common/documentRefresh';
import { makeItemsStyles } from '@/features/invoice/components/items/itemsStyles';
import Animated, { cancelAnimation, Easing, useAnimatedReaction, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming, type SharedValue } from 'react-native-reanimated';
import { makeTableScroll, SidewaysViewport, type TableScroll } from '@/features/invoice/components/items/SidewaysViewport';
import { UnsentLotLines } from '@/features/unsent/UnsentMarkers';
import { HeldLotNote } from '@/features/unsent/HeldLotNote';
import { useHeldLotNote } from '@/features/unsent/useHeldLotNote';
import { useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';

// ============================================================================
// TYPES - Using snake_case to match backend RPC types
// ============================================================================
export interface GRNItem {
  id: string;
  item_name: string;
  qty: number;
  stock: number;
  dispatch_summary?: {
    total_dispatched: number;
    dispatch_count?: number;
  };
  weight?: number | null;
  /** Whether the item tracks weight; false hides the weight (WH-605). Absent: as before. */
  track_weight?: boolean;
  packaging?: string | null;
  rack?: string | null;
  package_mark?: string | null;
  processed_images?: {
    id: string;
    image_url: string;
    file_name?: string;
    file_size?: number;
    mime_type?: string;
    uploaded_at?: string;
  }[];
}

interface GRNItemsTabProps {
  items: GRNItem[];
  loading?: boolean;
  onViewItemDispatches?: (item: GRNItem) => void;
  /** Lots an unsent edit removes: they stay in place, greyed, with "Removed, not sent yet" (WH-303, Design 6.x DQ4). */
  removedLotIds?: readonly string[];
}

/** The gap between columns of this table, and after the pinned divider (Rework 12); not the invoice table's COL_GAP. */
const GRID_GAP = space.md;
/** The pill's side padding and 1 px border on both sides, which the In stock column adds to its number. */
const PILL_SIDES = 2 * (space.sm + 1);
/** The pinned Item column's greatest share of the table's width. */
const PINNED_SHARE = 0.4;
/** The sort arrow next to a heading, with its gap. */
const SORT_ROOM = iconSize.xs + space.xxs;
/** The chevron at the end of the Item cell, with its gap. */
const CHEVRON_ROOM = iconSize.sm + space.xs;
/** The pinned column's right padding and the divider on its right. */
const PINNED_EDGE = space.sm + TABLE_OUTLINE;
const DASH = '\u2013';
/** Every pill is as wide as this number needs (WH-608); a larger number widens only its own pill. */
const PILL_SIZING_NUMBER = 9999;

type SizerKind = 'value' | 'strong' | 'head';
interface SizerText { kind: SizerKind; text: string }

type ColumnId = 'item' | 'received' | 'rack' | 'packaging' | 'weight' | 'stock';
/** The scrolling columns, left to right (Item is the pinned one). */
const SCROLLING: readonly ColumnId[] = ['stock', 'rack', 'weight', 'packaging'];
const NUMERIC: readonly ColumnId[] = ['received', 'stock'];
/** Columns whose values and heading sit on the right (figures); the others sit on the left (Rework 11). */
const RIGHT_ALIGNED: readonly ColumnId[] = ['weight'];

/** The heading's arrow: three nudges of 700 ms with 300 ms between, the first 400 ms after the table appears (Rework 17). */
const NUDGE_MS = 700;
const NUDGE_PAUSE_MS = 300;
const NUDGE_START_MS = 400;
const NUDGE_COUNT = 3;
const ARROW_FADE_MS = 150;

const arrowStyles = StyleSheet.create({
  box: { position: 'absolute', top: 0, bottom: 0, right: 0, justifyContent: 'center', paddingRight: space.sm },
});

function startNudging(nudge: SharedValue<number>): void {
  const ease = Easing.inOut(Easing.ease);
  nudge.value = withDelay(
    NUDGE_START_MS,
    withRepeat(
      withSequence(withTiming(space.sm, { duration: NUDGE_MS, easing: ease }), withTiming(0, { duration: NUDGE_MS, easing: ease }), withTiming(0, { duration: NUDGE_PAUSE_MS })),
      NUDGE_COUNT
    )
  );
}

function stopNudging(nudge: SharedValue<number>): void {
  'worklet';
  cancelAnimation(nudge);
  nudge.value = 0;
}

interface SwipeArrowProps { scroll: TableScroll; content: number; /** Where the In stock total ends, in the scrolling columns; the arrow hides while that figure would sit under it. */ stockEnd: number }

/** A decorative chevron at the right of the heading row: nudges right, stops at the first pan, fades out at the right end. */
function SwipeArrow({ scroll, content, stockEnd }: SwipeArrowProps) {
  const t = useTokens();
  const reduceMotion = useReducedMotion();
  const nudge = useSharedValue(0);
  const atEnd = useSharedValue(false);
  const stopped = useSharedValue(false);
  const { offset, viewport } = scroll;
  useEffect(() => {
    if (reduceMotion) return;
    startNudging(nudge);
    return () => cancelAnimation(nudge);
  }, [reduceMotion, nudge]);
  // The first sideways move (a pan) ends the nudging for good; the arrow stays where it rests.
  useAnimatedReaction(
    () => offset.value,
    (now, before) => {
      if (before !== null && now !== before && !stopped.value) {
        stopped.value = true;
        stopNudging(nudge);
      }
    }
  );
  useAnimatedReaction(
    () => viewport.value > 0 && offset.value >= content - viewport.value - 1,
    (end) => {
      atEnd.value = end;
    }
  );
  const style = useAnimatedStyle(() => ({
    opacity: withTiming(atEnd.value || viewport.value <= 0 || stockEnd - offset.value > viewport.value - space.sm - iconSize.md ? 0 : 1, { duration: ARROW_FADE_MS }),
    transform: [{ translateX: nudge.value }],
  }));
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={arrowStyles.box}>
      <Animated.View style={style}>
        <Icon name="chevron-right" size={iconSize.md} color={t.brand.tint} />
      </Animated.View>
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  // The number in a pill in the level's colours, as in the GRN list (WH-608); fill, border and number colour are set per row.
  stockPill: {
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  // The In stock column starts at its left edge (Rework 8); the number sits at the right inside the pill.
  pillBox: { flex: 1, minWidth: 0, alignItems: 'flex-start' as const, justifyContent: 'center' as const },
  // One first line for every cell of a row: a box as tall as the pill, its content centred (Rework 9); minHeight is set from lineH.
  lineBox: { flex: 1, minWidth: 0, justifyContent: 'center' as const },
  lineCell: { justifyContent: 'center' as const },
  pillNumber: { textAlign: 'right' as const },
  // The Total takes the pill's side padding and border so its figure ends where the pills' digits end.
  totalBox: { paddingHorizontal: space.sm + 1, justifyContent: 'center' as const },
  // Sets the pill's width without showing: the same text style as the number, no height (as the GRN list pill, WH-608).
  pillSizer: { height: 0, opacity: 0, overflow: 'hidden' as const, textAlign: 'right' as const },
  // Holds the invisible measuring texts: no height, no opacity, clipped, out of the flow; each text keeps its natural width.
  sizerHost: { position: 'absolute' as const, top: 0, left: 0, height: 0, opacity: 0, overflow: 'hidden' as const },
  sizerBox: { flexDirection: 'row' as const, alignSelf: 'flex-start' as const, flexShrink: 0 },
  sizerText: { flexShrink: 0 },
  // A row of the spreadsheet: the pinned Item cell, then the sideways viewport to the card's edge.
  row: {
    flexDirection: 'row' as const,
    alignItems: 'stretch' as const,
    minHeight: touchTarget,
    paddingLeft: space.md,
    backgroundColor: t.surface.card,
    borderBottomWidth: 1,
    borderBottomColor: t.table.divider,
  },
  rowPressed: { backgroundColor: t.surface.cardPressed },
  totalRow: {
    flexDirection: 'row' as const,
    alignItems: 'stretch' as const,
    minHeight: touchTarget,
    paddingLeft: space.md,
    backgroundColor: t.surface.card,
    borderTopWidth: 1,
    borderTopColor: t.table.separator,
  },
  pinned: { paddingVertical: space.sm },
  cell: { paddingVertical: space.sm, alignItems: 'flex-start' as const },
  stretch: { alignSelf: 'stretch' as const },
  receivedLine: { marginTop: space.xxs },
  itemLine: { flexDirection: 'row' as const, alignItems: 'flex-start' as const },
  itemName: { flex: 1, minWidth: 0 },
  rightText: { textAlign: 'right' as const },
  receivedFigure: { flexShrink: 0, textAlign: 'right' as const },
  receivedBox: { flexShrink: 0, justifyContent: 'center' as const, marginLeft: space.sm },
  chevronBox: { justifyContent: 'center' as const, marginLeft: space.xs },
  headLine: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, gap: space.sm },
  grow: { flex: 1, minWidth: 0 },
  sortable: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.xxs, minHeight: touchTarget, marginVertical: -space.sm },
  headWrap: { flexShrink: 1 },
  // Sideways headings sit on the heading row's lower line, the arrow level with the block's bottom line (Rework 14 ruling), the 44 dp target filling the cell.
  sortableBottom: { alignSelf: 'stretch' as const, alignItems: 'flex-end' as const, minHeight: touchTarget, marginVertical: 0 },
  sortableNumeric: { justifyContent: 'flex-end' as const },
  sortIcon: { color: t.brand.tint },
  // Empty state (style guide §13.6)
  emptyContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    paddingHorizontal: space.xxxl,
    paddingVertical: space.giant,
    gap: space.sm,
    backgroundColor: t.background.base,
  },
  emptyTitle: {
    ...typography.title3,
    color: t.text.primary,
    textAlign: 'center' as const,
    marginTop: space.sm,
  },
  emptySubtitle: {
    ...typography.subhead,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },
  // Loading state
  loadingContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    padding: space.giant,
    gap: space.sm,
    backgroundColor: t.background.base,
  },
  loadingFooter: {
    flexDirection: 'row' as const,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    padding: space.xxl,
    gap: space.sm,
  },
  loadingText: {
    ...typography.subhead,
    color: t.text.secondary,
  },
});

/** Bags dispatched from the lot: the server's summary, else received less stock. */
export const dispatchedOf = (item: GRNItem): number =>
  item.dispatch_summary?.total_dispatched ?? Math.max(0, Number(item.qty || 0) - Number(item.stock || 0));

/** The text without blank space, or null when nothing is left. */
const present = (text: string | null | undefined): string | null => {
  const trimmed = (text ?? '').trim();
  return trimmed === '' ? null : trimmed;
};

/** "PM · 50 kg each", or null when the lot has neither (a weight of 0 is none). */
export function lotLine(item: Pick<GRNItem, 'package_mark' | 'weight' | 'track_weight'>): string | null {
  // A blank mark is dropped by the filter with the missing ones.
  const parts = [item.package_mark ?? null, formatWeightEach(Number(shownWeight(item.weight, item.track_weight)))].filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(' · ') : null;
}

const helper = createAppColumnHelper<GRNItem>();

// ============================================================================
// COMPONENT
// ============================================================================
export const GRNItemsTab: React.FC<GRNItemsTabProps> = ({
  items,
  loading = false,
  onViewItemDispatches,
  removedLotIds = [],
}) => {
  const styles = useThemedStyles(makeTableStyles);
  const grid_ = useThemedStyles(makeItemsStyles);
  const own = useThemedStyles(makeStyles);
  const t = useTokens();
  const screen = useTableLayout();
  // The first line of every cell is as tall as the In stock pill: its number's line height at the current text size,
  // the pill's top and bottom padding and its 1 px border on both sides (WH-611 rework 9).
  const lineH = Math.ceil((typography.subhead.lineHeight ?? 20) * screen.scale) + 2 * space.xxs + 2;
  const refreshControl = useDocumentRefreshControl();
  const foldScroll = useDocumentScroll();
  // The one sideways position of the heading, the rows and the Total row.
  const scroll = useMemo(() => makeTableScroll(), []);
  // The dispatches of a lot need the server (WH-381): the row is not pressable offline, with its reason as its hint.
  const needsConnection = useNeedsConnection();
  // WH-567 (Design 7.9 PQ8): a change of the person's to a lot that a supervisor holds, under the row and at the end of its label.
  const heldNote = useHeldLotNote();
  // Real widths of the invisible measuring texts, by column, kind and text, in whole dp (Rework 15).
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const onSize = useCallback((key: string, width: number) => {
    const whole = Math.ceil(width);
    setSizes((prev) => (prev[key] === whole ? prev : { ...prev, [key]: whole }));
  }, []);
  const totals = useMemo(
    () => ({
      received: items.reduce((sum, item) => sum + (Number(item.qty) || 0), 0),
      stock: items.reduce((sum, item) => sum + (Number(item.stock) || 0), 0),
    }),
    [items]
  );

  const headings: Record<ColumnId, string> = {
    item: tr('grn.detailsTable.item'),
    received: tr('grn.stock.received'),
    rack: tr('common.rack'),
    packaging: tr('common.packaging'),
    weight: tr('common.weightEach'),
    stock: tr('grn.stock.inStock'),
  };
  const markHeading = tr('grn.item.mark');
  const markOf = (item: GRNItem) => present(item.package_mark);
  const rackOf = (item: GRNItem) => present(item.rack);
  const packagingOf = (item: GRNItem) => present(item.packaging);
  const weightOf = (item: GRNItem) => formatWeightPlain(Number(shownWeight(item.weight, item.track_weight)));

  // Each column as wide as its widest value or heading (with its sort arrow), at the current text size, so none splits or cuts.
  // A heading wraps at word breaks (two lines), so it needs only its widest word, in bold, in the shown language (Rework 14).
  const headingWord = (id: ColumnId) =>
    Math.max(0, ...headings[id].split(/\s+/).filter(Boolean).map((word) => numberColumnWidth(screen, 0, [], [word])));
  const or = (text: string | null) => text ?? DASH;
  const words = (id: ColumnId): SizerText[] => headings[id].split(/\s+/).filter(Boolean).map((text) => ({ kind: 'head', text }));
  const distinct = (kind: SizerKind, texts: readonly string[]): SizerText[] => Array.from(new Set(texts)).map((text) => ({ kind, text }));
  // What each sideways column must hold: its distinct values, the bold total, and each heading word (bold) - measured, not estimated.
  const candidates: Record<ColumnId, SizerText[]> = {
    item: [],
    received: [],
    rack: [...distinct('value', items.map((item) => or(rackOf(item)))), ...words('rack')],
    packaging: [...distinct('value', items.map((item) => or(packagingOf(item)))), ...words('packaging')],
    weight: [...distinct('value', items.map((item) => or(weightOf(item)))), ...words('weight')],
    stock: [...distinct('value', [formatNumber(PILL_SIZING_NUMBER), ...items.map((item) => formatNumber(item.stock))]), ...distinct('strong', [formatNumber(totals.stock)]), ...words('stock')],
  };
  const sizerKey = (id: ColumnId, c: SizerText) => `${id}|${c.kind}|${c.text}`;
  // The measured width of a column, or null until every one of its texts has been measured (then the estimate stands).
  const measured = (id: ColumnId, side: number, room: number): number | null => {
    const got = candidates[id].map((c) => sizes[sizerKey(id, c)]);
    if (got.length === 0 || got.some((w) => w === undefined)) return null;
    const widest = (kinds: readonly SizerKind[]) => Math.max(0, ...candidates[id].map((c, i) => (kinds.includes(c.kind) ? got[i] ?? 0 : 0)));
    return Math.max(side + widest(['value', 'strong']), widest(['head']) + room);
  };
  const widths = (() => {
    // The larger of the widest value (or bold total) and the bold heading, plus the arrow only where the column sorts (Rework 12).
    const fit = (id: ColumnId, values: readonly string[], strong: readonly string[] = []) =>
      Math.max(
        numberColumnWidth(screen, 0, values, strong),
        headingWord(id) + (id === 'rack' ? SORT_ROOM : 0)
      );
    const result: Record<ColumnId, number> = {
      item: 0,
      received: 0,
      rack: measured('rack', 0, SORT_ROOM) ?? fit('rack', items.map((item) => or(rackOf(item)))),
      packaging: measured('packaging', 0, 0) ?? fit('packaging', items.map((item) => or(packagingOf(item)))),
      weight: measured('weight', 0, 0) ?? fit('weight', items.map((item) => or(weightOf(item)))),
      // Only as wide as the pill (9,999 or the widest figure or total, plus its sides) or the heading and its arrow (Rework 10).
      stock: measured('stock', PILL_SIDES, SORT_ROOM) ?? Math.max(
        PILL_SIDES + numberColumnWidth(screen, 0, [formatNumber(PILL_SIZING_NUMBER), ...items.map((item) => formatNumber(item.stock))], [formatNumber(totals.stock)]),
        headingWord('stock') + SORT_ROOM
      ),
    };
    return result;
  })();

  // The pinned Item column: its widest name (one line) and the chevron, held between the heading's width and 40 % of the table.
  const pinnedWidth = (() => {
    const est = (text: string, extra: number) => numberColumnWidth(screen, 0, [], [text]) + extra;
    // The widest received figure (a lot's or the total), which sits right of the name.
    const figure = Math.max(est(formatNumber(totals.received), 0), ...items.map((item) => est(formatNumber(item.qty), 0)));
    const widest = Math.max(
      est(headings.item, SORT_ROOM) + space.sm + est(headings.received, SORT_ROOM),
      est(tr('grn.detailsTable.total'), 0) + space.sm + figure,
      ...items.map((item) => est(item.item_name, CHEVRON_ROOM + space.sm + figure))
    );
    return Math.min(Math.floor(PINNED_SHARE * rowWidth(screen)), widest + PINNED_EDGE);
  })();

  // The last column keeps space.md after it, inside the scroll (as the invoice line table does after Amount).
  const endPad = (id: ColumnId) => (id === 'packaging' ? space.md : 0);
  const columnBox = (id: ColumnId) => widths[id] + GRID_GAP + endPad(id);
  const content = SCROLLING.reduce((sum, id) => sum + columnBox(id), 0);
  // The visible part of the scrolling columns: the card less the row's start padding and the pinned cell.
  const viewport = rowWidth(screen) + space.md - pinnedWidth;
  const sideways = content > viewport;

  // The columns only say how each one sorts; the headings and cells are drawn above, so they follow the language.
  const columns = useMemo(
    () =>
      helper.columns([
        helper.accessor('item_name', { id: 'item', header: 'item', enableSorting: true, sortFn: 'text' }),
        helper.accessor((item) => Number(item.qty) || 0, { id: 'received', header: 'received', enableSorting: true, sortFn: 'basic' }),
        helper.accessor((item) => item.rack ?? '', { id: 'rack', header: 'rack', enableSorting: true, sortFn: 'text' }),
        helper.accessor((item) => item.packaging ?? '', { id: 'packaging', header: 'packaging' }),
        helper.accessor((item) => Number(item.weight) || 0, { id: 'weight', header: 'weight' }),
        helper.accessor((item) => Number(item.stock) || 0, { id: 'stock', header: 'stock', enableSorting: true, sortFn: 'basic' }),
      ]),
    []
  );
  const grid = useAppTable({ data: items, columns, getRowId: (item) => item.id, getRowCanExpand: () => false });

  // Initial loading state
  if (loading && items.length === 0) {
    return (
      <View style={own.loadingContainer} accessibilityRole="progressbar" accessibilityLabel={tr('grn.itemsTab.loadingLabel')}>
        <ActivityIndicator size="large" color={t.brand.tint} />
        <Text style={own.loadingText}>{tr('grn.itemsTab.loading')}</Text>
      </View>
    );
  }

  if (items.length === 0) {
    return (
      <PullableState>
        <View style={own.emptyContainer}>
          <Icon name="cube-outline" size={iconSize.hero} color={t.icon.secondary} />
          <Text style={own.emptyTitle} accessibilityRole="header">
            {tr('grn.itemsTab.emptyTitle')}
          </Text>
          <Text style={own.emptySubtitle}>{tr('grn.itemsTab.emptySubtitle')}</Text>
        </View>
      </PullableState>
    );
  }

  const lineCount = tr('grn.detailsTable.lineCount', { count: items.length });
  const opens = (item: GRNItem) => !!onViewItemDispatches && dispatchedOf(item) > 0 && !needsConnection;

  const rowLabel = (item: GRNItem) => {
    const mark = markOf(item);
    const rack = rackOf(item);
    const packaging = packagingOf(item);
    const weight = formatWeightEach(Number(shownWeight(item.weight, item.track_weight)));
    const parts = [
      mark ? tr('grn.item.markWithValue', { mark }) : null,
      rack ? tr('grn.item.rackWithValue', { rack }) : null,
      packaging,
      weight,
    ].filter((part): part is string => !!part);
    const status = getGRNStockStatus(item.stock, item.qty);
    const tag = status?.status === 'critical' ? status : null;
    return [
      tr('grn.detailsTable.itemRowLabel', {
        item: item.item_name,
        details: parts.length > 0 ? `, ${parts.join(', ')}` : '',
        received: formatNumber(item.qty),
        stock: formatNumber(item.stock),
      }),
      tag?.label,
      removedLotIds.includes(String(item.id)) ? tr('offline.lineRemovedNotSent') : undefined,
      heldNote(String(item.id)) ?? undefined,
    ]
      .filter(Boolean)
      .join(', ');
  };

  // The heading of a column: a button that sorts where the column sorts (TalkBack says the column and its state).
  const heading = (id: ColumnId) => {
    const column = grid.getColumn(id);
    const numeric = NUMERIC.includes(id);
    const right = RIGHT_ALIGNED.includes(id);
    const wraps = SCROLLING.includes(id);
    const label = (
      <Text style={[grid_.headerText, right && grid_.headerNumber, wraps && own.headWrap]} numberOfLines={id === 'item' || wraps ? 2 : 1} {...(numeric && !wraps ? ONE_LINE : {})}>
        {headings[id]}
      </Text>
    );
    if (!column?.getCanSort()) return label;
    const sorted = column.getIsSorted();
    const state = sorted === 'asc' ? tr('common.table.sortedAsc') : sorted === 'desc' ? tr('common.table.sortedDesc') : tr('common.table.notSorted');
    return (
      <Pressable
        style={[own.sortable, right && own.sortableNumeric, id === 'item' && own.stretch, SCROLLING.includes(id) && own.sortableBottom]}
        onPress={() => column.toggleSorting()}
        accessibilityRole="button"
        accessibilityLabel={tr('common.table.sortBy', { column: headings[id], state })}
        testID={`grn-items-table-sort-${id}`}
      >
        {label}
        <Icon name={sorted === 'asc' ? 'arrow-up' : sorted === 'desc' ? 'arrow-down' : 'swap-vertical'} size={iconSize.xs} color={sorted ? t.brand.tint : t.icon.secondary} />
      </Pressable>
    );
  };

  const header = (
    <View style={styles.cardTop} testID="grn-items-table-heading">
      <View style={own.sizerHost} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden aria-hidden>
        {SCROLLING.flatMap((id) =>
          candidates[id].map((c) => {
            const key = sizerKey(id, c);
            const style = c.kind === 'head' ? [grid_.headerText] : c.kind === 'strong' ? [styles.numberStrong] : id === 'stock' ? [styles.number] : [styles.primary];
            return (
              <View key={key} style={own.sizerBox} onLayout={(e: LayoutChangeEvent) => onSize(key, e.nativeEvent.layout.width)}>
                <Text style={[...style, own.sizerText]} numberOfLines={1}>{c.text}</Text>
              </View>
            );
          })
        )}
      </View>
      <SidewaysViewport
        scroll={scroll}
        content={content}
        fill={t.table.headerFill}
        rowStyle={grid_.tableHeader}
        pinned={
          <View style={[grid_.pinnedHead, { width: pinnedWidth }]}>
            <View style={[own.headLine, { minHeight: lineH }]}>
              <View style={own.grow}>{heading('item')}</View>
              {heading('received')}
            </View>
            <Text style={[grid_.headerText, { color: t.text.secondary }]} {...ONE_LINE}>{markHeading}</Text>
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
    <View key={id} style={[grid_.columnBox, own.cell, { width: columnBox(id), paddingLeft: GRID_GAP, paddingRight: endPad(id) }]}>
      <View style={[own.lineBox, { minHeight: lineH }]}>
        <Text style={[text ? styles.primary : styles.secondary, grid_.figureText, right && own.rightText]} numberOfLines={1}>{text ?? DASH}</Text>
      </View>
    </View>
  );

  // The Total of In stock: left edge at the column's left, figure right-aligned within the pill's width.
  const totalStockCell = (text: string) => (
    <View key="stock" style={[grid_.columnBox, own.cell, { width: columnBox('stock'), paddingLeft: GRID_GAP }]}>
      <View style={[own.totalBox, { minHeight: lineH }]}>
        <Text style={[styles.numberStrong, own.pillNumber]} {...ONE_LINE}>{text}</Text>
        <Text style={[styles.numberStrong, own.pillSizer]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden aria-hidden>
          {formatNumber(PILL_SIZING_NUMBER)}
        </Text>
      </View>
    </View>
  );

  const renderRow = (item: GRNItem) => {
    const canOpen = opens(item);
    const removed = removedLotIds.includes(String(item.id));
    const level = t.status[getStockValueLevel(item.stock, item.qty)];
    const interactive = !!onViewItemDispatches;
    const cells = (
      <>
        <View key="stock" style={[grid_.columnBox, own.cell, { width: columnBox('stock'), paddingLeft: GRID_GAP }]}>
          <View style={[own.pillBox, { minHeight: lineH }]}>
            <View style={[own.stockPill, { backgroundColor: level.background, borderColor: level.border }]}>
              <Text style={[styles.number, own.pillNumber, { color: level.text }]} {...ONE_LINE}>{formatNumber(item.stock)}</Text>
              <Text style={[styles.number, own.pillSizer]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden aria-hidden>
                {formatNumber(PILL_SIZING_NUMBER)}
              </Text>
            </View>
          </View>
        </View>
        {textCell('rack', rackOf(item))}
        {textCell('weight', weightOf(item), true)}
        {textCell('packaging', packagingOf(item))}
      </>
    );
    const pinned = (
      <View style={[grid_.pinnedBox, own.pinned, { width: pinnedWidth }]}>
        <View style={own.itemLine}>
          <View style={[own.itemName, own.lineCell, { minHeight: lineH }]}>
            <Text style={[styles.primaryStrong, removed && { color: t.text.secondary }]} numberOfLines={2}>
              {item.item_name}
            </Text>
          </View>
          <View style={[own.receivedBox, { minHeight: lineH }]}>
            <Text style={[styles.number, own.receivedFigure]} {...ONE_LINE}>{formatNumber(item.qty)}</Text>
          </View>
          {canOpen ? (
            <View style={[own.chevronBox, { minHeight: lineH }]}>
              <Icon name="chevron-right" size={iconSize.sm} color={t.brand.tint} />
            </View>
          ) : null}
        </View>
        {markOf(item) ? (
          <Text style={[styles.secondary, own.receivedLine]} numberOfLines={1} ellipsizeMode="tail">{markOf(item)}</Text>
        ) : null}
        <UnsentLotLines lotId={String(item.id)} removed={removed} />
        <HeldLotNote lotId={String(item.id)} note={heldNote(String(item.id))} />
      </View>
    );
    const viewportRow = (pressed: boolean) => (
      <SidewaysViewport
        scroll={scroll}
        content={content}
        fill={pressed ? t.surface.cardPressed : t.surface.card}
        rowStyle={[own.row, pressed && own.rowPressed]}
        pinned={pinned}
      >
        {cells}
      </SidewaysViewport>
    );
    return (
      <View style={styles.cardSides}>
        {interactive ? (
          <Pressable
            onPress={canOpen ? () => onViewItemDispatches?.(item) : undefined}
            disabled={!canOpen}
            accessibilityRole={canOpen ? 'button' : undefined}
            accessibilityLabel={rowLabel(item)}
            accessibilityHint={dispatchedOf(item) > 0 ? (needsConnection ? tr('components.offlineRead.needsConnection') : tr('grn.detailsTable.viewDispatchesHint')) : undefined}
            testID={`grn-item-row-${item.id}`}
          >
            {({ pressed }) => viewportRow(pressed && canOpen)}
          </Pressable>
        ) : (
          <View accessible accessibilityLabel={rowLabel(item)} testID={`grn-item-row-${item.id}`}>
            {viewportRow(false)}
          </View>
        )}
      </View>
    );
  };

  const footer = (
    <>
      <View
        accessible
        accessibilityLabel={tr('grn.detailsTable.itemsTotalLabel', {
          lines: lineCount,
          received: formatNumber(totals.received),
          stock: formatNumber(totals.stock),
        })}
        testID="grn-items-total"
      >
        <SidewaysViewport
          scroll={scroll}
          content={content}
          fill={t.surface.card}
          rowStyle={own.totalRow}
          arrows={false}
          endOverlay={sideways ? <SwipeArrow scroll={scroll} content={content} stockEnd={columnBox('stock')} /> : undefined}
          pinned={
            <View style={[grid_.pinnedBox, own.pinned, { width: pinnedWidth }]}>
              <View style={own.itemLine}>
                <View style={[own.itemName, own.lineCell, { minHeight: lineH }]}>
                  <Text style={styles.primaryStrong}>{tr('grn.detailsTable.total')}</Text>
                </View>
                <View style={[own.receivedBox, { minHeight: lineH }]}>
                  <Text style={[styles.numberStrong, own.receivedFigure]} {...ONE_LINE}>{formatNumber(totals.received)}</Text>
                </View>
              </View>
            </View>
          }
        >
          {SCROLLING.map((id) =>
            id === 'stock' ? totalStockCell(formatNumber(totals.stock))
            : <View key={id} style={{ width: columnBox(id) }} />
          )}
        </SidewaysViewport>
      </View>
      {loading ? (
        <View style={own.loadingFooter} accessibilityRole="progressbar" accessibilityLabel={tr('grn.itemsTab.loadingLabel')}>
          <ActivityIndicator size="small" color={t.brand.tint} />
          <Text style={own.loadingText}>{tr('grn.itemsTab.loading')}</Text>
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
      maxToRenderPerBatch={10}
      updateCellsBatchingPeriod={50}
      windowSize={10}
      refreshControl={refreshControl}
      testID="grn-items-table"
      {...foldScroll}
    />
  );
};
