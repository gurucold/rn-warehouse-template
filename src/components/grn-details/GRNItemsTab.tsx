/**
 * GRNItemsTab - the GRN's lots as a read-only table (docs/STYLE_GUIDE.md §13.7, common/DetailTable)
 *
 * | Item                          | Received | Dispatched | In stock |
 * | Potatoes                      |    1,200 |        600 |    [600] ›
 * | PM · A-12 · Bag · 50 kg each  |          |            |          |
 *
 * - One row per GRN line (lot), in the server's order (line ids are time-based: the order of
 *   entry). The lot's facts (mark, rack, packaging, weight of one bag) are one grey line under the
 *   item; a Low stock tag under them. In stock is the number in the level-coloured pill of the GRN list.
 * - Nothing opens in place. A row with dispatches ends in a chevron and opens that lot's dispatches
 *   (online only); a row with none is not pressable.
 * - Four columns; at large text Received moves under the item. Footer: item lines and the three totals.
 * - Item and the number columns sort from their headings (not sorted, ascending, descending); the totals
 *   stay the sums of every line. Received under the item at large text is no column and does not sort.
 * - Built on the app's table setup (components/table): useAppTable, drawn by DataTable.
 * - Virtualized (FlatList); loading and empty states as before.
 */

import React, { useMemo } from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, radius, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { StatusTag } from '@/components/ui';
import { formatNumber, formatWeightEach, shownWeight } from '@/utils/formatters';
import { getGRNStockStatus } from '@/features/grn/utils/grnStockStatus';
import { getStockValueLevel } from '@/utils/stockStatus';
import { t as tr } from '@/i18n';
import {
  DotLine,
  ONE_LINE,
  RowChevron,
  crowded,
  makeTableStyles,
  nb,
  numberColumnWidth,
  rowWidth,
  useStackedWhen,
  useTableLayout,
} from '@/components/common/DetailTable';
import { createAppColumnHelper, useAppTable } from '@/components/table/appTable';
import { DataTable } from '@/components/table/DataTable';
import { UnsentLotLines } from '@/features/unsent/UnsentMarkers';
import { HeldLotNote } from '@/features/unsent/HeldLotNote';
import { useHeldLotNote } from '@/features/unsent/useHeldLotNote';
import { useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { PullableState } from '@/components/common/documentRefresh';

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

/** Number column width at font scale 1: room for "12,500" and the heading "Received". */
const NUMBER_WIDTH = 60;

/** The pill's side padding and 1 px border on both sides, which the In stock column adds to its number. */
const PILL_SIDES = 2 * (space.sm + 1);

const makeStyles = (t: ThemeTokens) => ({
  tag: {
    alignSelf: 'flex-start' as const,
    marginTop: space.xs,
  },
  // The number in a pill in the level's colours, as in the GRN list (WH-608); fill, border and number colour are set per row.
  stockPill: {
    alignSelf: 'flex-end' as const,
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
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

/** "PM · A-12 · Bag · 50 kg each": the lot's facts that exist, or null when it has none (a weight of 0 is none). */
export function lotLine(item: Pick<GRNItem, 'package_mark' | 'rack' | 'packaging' | 'weight' | 'track_weight'>): string | null {
  // A blank part is dropped by the filter with the missing ones.
  const parts = [
    present(item.package_mark),
    present(item.rack),
    present(item.packaging),
    formatWeightEach(Number(shownWeight(item.weight, item.track_weight))),
  ].filter((part): part is string => !!part);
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
  const own = useThemedStyles(makeStyles);
  const t = useTokens();
  const screen = useTableLayout();
  // The dispatches of a lot need the server (WH-381): the button stays, disabled, with its reason under it.
  const needsConnection = useNeedsConnection();
  // WH-567 (Design 7.9 PQ8): a change of the person's to a lot that a supervisor holds, under the row and at the end of its label.
  const heldNote = useHeldLotNote();
  const totals = useMemo(
    () => ({
      received: items.reduce((sum, item) => sum + (Number(item.qty) || 0), 0),
      dispatched: items.reduce((sum, item) => sum + dispatchedOf(item), 0),
      stock: items.reduce((sum, item) => sum + (Number(item.stock) || 0), 0),
    }),
    [items]
  );
  // The number columns as wide as the widest quantity or total (and the pill's padding), so none splits.
  const width = PILL_SIDES + numberColumnWidth(
    screen,
    NUMBER_WIDTH,
    items.flatMap((item) => [formatNumber(item.qty), formatNumber(dispatchedOf(item)), formatNumber(item.stock)]),
    [formatNumber(totals.received), formatNumber(totals.dispatched), formatNumber(totals.stock)]
  );
  const layout = useStackedWhen(screen, crowded(rowWidth(screen), [width, width, width], undefined, screen.scale));
  const stacked = layout.stacked;

  // Item, Received, Dispatched and In stock sort; Received stacked under the item is no column, so it does not.
  const columns = useMemo(
    () =>
      helper.columns([
        helper.accessor('item_name', {
          id: 'item',
          header: tr('grn.detailsTable.item'),
          enableSorting: true,
          sortFn: 'text',
          meta: { width: 'grow' },
          cell: (info) => {
            const item = info.row.original;
            const status = getGRNStockStatus(item.stock, item.qty);
            // The In stock column already says "in stock" and "0"; only Low stock, which a number alone
            // does not show, gets a tag (a long "Fully dispatched" tag was cut at font scale 1.3).
            const tag = status?.status === 'critical' ? status : null;
            const removed = removedLotIds.includes(String(item.id));
            const facts = lotLine(item);
            return (
              <>
                <Text style={removed ? [styles.primary, { color: t.text.secondary }] : styles.primary}>{item.item_name}</Text>
                {facts ? <DotLine style={styles.secondary} text={facts} /> : null}
                {stacked ? <Text style={styles.secondary}>{nb(tr('grn.stock.receivedCount', { quantity: formatNumber(item.qty) }))}</Text> : null}
                {tag ? (
                  <View style={own.tag} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                    <StatusTag status={tag.status} label={tag.label} icon={tag.icon} />
                  </View>
                ) : null}
                <UnsentLotLines lotId={String(item.id)} removed={removed} />
                <HeldLotNote lotId={String(item.id)} note={heldNote(String(item.id))} />
              </>
            );
          },
        }),
        ...(stacked
          ? []
          : [
              helper.accessor((item) => Number(item.qty) || 0, {
                id: 'received',
                header: tr('grn.stock.received'),
                enableSorting: true,
                sortFn: 'basic',
                meta: { width, numeric: true },
                cell: (info) => <Text style={styles.number} {...ONE_LINE}>{formatNumber(info.row.original.qty)}</Text>,
              }),
            ]),
        helper.accessor((item) => dispatchedOf(item), {
          id: 'dispatched',
          header: tr('grn.stock.dispatched'),
          enableSorting: true,
          sortFn: 'basic',
          meta: { width, numeric: true },
          cell: (info) => <Text style={styles.number} {...ONE_LINE}>{formatNumber(dispatchedOf(info.row.original))}</Text>,
        }),
        helper.accessor((item) => Number(item.stock) || 0, {
          id: 'stock',
          header: tr('grn.stock.inStock'),
          enableSorting: true,
          sortFn: 'basic',
          meta: { width, numeric: true },
          cell: (info) => {
            const item = info.row.original;
            const level = t.status[getStockValueLevel(item.stock, item.qty)];
            // The row's label says the number, so the pill adds no stop for a screen reader.
            return (
              <View
                style={[own.stockPill, { backgroundColor: level.background, borderColor: level.border }]}
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              >
                <Text style={[styles.number, { color: level.text }]} {...ONE_LINE}>{formatNumber(item.stock)}</Text>
              </View>
            );
          },
        }),
      ]),
    [stacked, width, styles, own, removedLotIds, t, heldNote]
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

  const rowLabel = (item: GRNItem) => {
    const details = lotLine(item);
    const status = getGRNStockStatus(item.stock, item.qty);
    const tag = status?.status === 'critical' ? status : null;
    return [
      tr('grn.detailsTable.itemRowLabel', {
        item: item.item_name,
        details: details ? `, ${details}` : '',
        received: formatNumber(item.qty),
        dispatched: formatNumber(dispatchedOf(item)),
        stock: formatNumber(item.stock),
      }),
      tag?.label,
      removedLotIds.includes(String(item.id)) ? tr('offline.lineRemovedNotSent') : undefined,
      heldNote(String(item.id)) ?? undefined,
    ]
      .filter(Boolean)
      .join(', ');
  };

  const footer = (
    <>
      <View
        style={styles.footerRow}
        accessible
        accessibilityLabel={tr('grn.detailsTable.itemsTotalLabel', {
          lines: lineCount,
          received: formatNumber(totals.received),
          dispatched: formatNumber(totals.dispatched),
          stock: formatNumber(totals.stock),
        })}
        testID="grn-items-total"
      >
        <RowChevron expandable={false} expanded={false} />
        <View style={styles.grow}>
          <Text style={styles.primaryStrong}>{tr('grn.detailsTable.total')}</Text>
          <DotLine
            style={styles.secondary}
            text={stacked ? `${lineCount} · ${tr('grn.stock.receivedCount', { quantity: formatNumber(totals.received) })}` : lineCount}
          />
        </View>
        {!stacked ? <Text style={[styles.numberStrong, { width }]} {...ONE_LINE}>{formatNumber(totals.received)}</Text> : null}
        <Text style={[styles.numberStrong, { width }]} {...ONE_LINE}>{formatNumber(totals.dispatched)}</Text>
        <Text style={[styles.numberStrong, { width }]} {...ONE_LINE}>{formatNumber(totals.stock)}</Text>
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
    <DataTable
      table={grid}
      list="flat"
      onRowPress={(row) => onViewItemDispatches?.(row.original)}
      rowPressable={(row) => !!onViewItemDispatches && dispatchedOf(row.original) > 0 && !needsConnection}
      rowLabel={(row) => rowLabel(row.original)}
      rowHint={() => (needsConnection ? tr('components.offlineRead.needsConnection') : tr('grn.detailsTable.viewDispatchesHint'))}
      rowTestID={(row) => `grn-item-row-${row.original.id}`}
      footer={footer}
      testID="grn-items-table"
    />
  );
};
