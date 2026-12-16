/**
 * GRNItemsTab - the GRN's lots as a table (docs/STYLE_GUIDE.md §13.7, common/DetailTable)
 *
 * | Item               | Received | In stock |
 * | › Potatoes         |      100 |       80 |
 * |   PM · 50 kg each  |          |          |
 *
 * - One row per GRN line (lot), in the server's order (line ids are time-based: the order of
 *   entry). The mark and the weight of one bag sit under the item; a Low stock tag under them
 *   (the In stock column already says "in stock" and "0").
 * - Tapping a row shows the bags dispatched, the rack and the packaging, and "View dispatches".
 * - Three columns, as the style guide asks on phones; at large text Received moves under the
 *   item. Footer: item lines and both totals.
 * - Item, Received and In stock sort from their headings (not sorted, ascending, descending); the totals stay
 *   the sums of every line. Received under the item at large text is no column and does not sort.
 * - Built on the app's table setup (components/table): useAppTable, drawn by DataTable.
 * - Virtualized (FlatList); loading and empty states as before.
 */

import React, { useMemo } from 'react';
import { View, Text, ActivityIndicator, Pressable } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { StatusTag } from '@/components/ui';
import { formatNumber, formatWeight, formatWeightEach, shownWeight } from '@/utils/formatters';
import { formatPackages } from '@/utils/packagingWord';
import { getGRNStockStatus } from '@/features/grn/utils/grnStockStatus';
import { formatIdentifier, t as tr } from '@/i18n';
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
import { NeedsConnectionLine } from '@/features/phone-copy/components/NeedsConnectionLine';
import { needsConnectionLabel, useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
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
  /** Opens the quick change of this lot's rack and mark (WH-302); absent = no button. */
  onQuickChange?: (item: GRNItem) => void;
  /** Lots an unsent edit removes: they stay in place, greyed, with "Removed, not sent yet" (WH-303, Design 6.x DQ4). */
  removedLotIds?: readonly string[];
  /** The GRN's number, for the button's screen-reader label. */
  grnNumber?: string | number | null;
}

/** Number column width at font scale 1: room for "12,500" and the heading "Received". */
const NUMBER_WIDTH = 60;

const makeStyles = (t: ThemeTokens) => ({
  tag: {
    alignSelf: 'flex-start' as const,
    marginTop: space.xs,
  },
  /** A detail under an open row: its icon centred under the chevron, its text under the item name. */
  group: {
    gap: space.md,
  },
  groupHeading: {
    ...typography.caption1,
    fontWeight: fontWeight.semibold,
    color: t.text.secondary,
    textTransform: 'uppercase' as const,
    marginBottom: space.xs,
  },
  headingRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
  },
  changeLink: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: space.xxs,
    minHeight: touchTarget,
    minWidth: touchTarget,
    paddingHorizontal: space.xs,
    borderRadius: radius.button,
  },
  sumRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-end' as const,
  },
  sumCell: {
    flex: 1,
    alignItems: 'flex-end' as const,
  },
  sumOperator: {
    ...typography.subhead,
    color: t.text.secondary,
    paddingHorizontal: space.xs,
  },
  sumLabel: {
    ...typography.caption1,
    color: t.text.secondary,
  },
  sumValue: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums' as const],
    color: t.text.primary,
  },
  stackedRow: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'baseline' as const,
    gap: space.sm,
  },
  stackedTotal: {
    borderTopWidth: 1,
    borderTopColor: t.border.divider,
    paddingTop: space.xs,
  },
  grid: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    rowGap: space.sm,
  },
  gridCell: {
    flexBasis: '50%' as const,
    flexGrow: 1,
    paddingRight: space.sm,
  },
  gridCellOne: {
    flexBasis: '100%' as const,
  },
  gridValue: {
    ...typography.subhead,
    color: t.text.primary,
  },
  action: {
    alignSelf: 'flex-start' as const,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
    minHeight: touchTarget,
    paddingHorizontal: space.sm,
    borderRadius: radius.button,
  },
  actionPressed: {
    backgroundColor: t.brand.subtle,
  },
  // Disabled: its reason is the line under it.
  actionOff: {
    opacity: t.interaction.disabledOpacity,
  },
  // The reason lines up with the button's text.
  needsLine: {
    marginLeft: space.sm,
  },
  actionText: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.brand.tint,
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

/** "PM · 50 kg each", or null when the lot has neither (a weight of 0 is none). */
export function lotLine(item: Pick<GRNItem, 'package_mark' | 'weight' | 'track_weight'>): string | null {
  // A blank mark is dropped by the filter with the missing ones.
  const parts = [item.package_mark ?? null,formatWeightEach(Number(shownWeight(item.weight, item.track_weight)))].filter((part): part is string => !!part);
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
  onQuickChange,
  removedLotIds = [],
  grnNumber,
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
      stock: items.reduce((sum, item) => sum + (Number(item.stock) || 0), 0),
    }),
    [items]
  );
  // Both number columns as wide as the widest quantity or total, so none splits.
  const width = numberColumnWidth(
    screen,
    NUMBER_WIDTH,
    items.flatMap((item) => [formatNumber(item.qty), formatNumber(item.stock)]),
    [formatNumber(totals.received), formatNumber(totals.stock)]
  );
  const layout = useStackedWhen(screen, crowded(rowWidth(screen), [width, width], undefined, screen.scale));
  const stacked = layout.stacked;

  // Item, Received and In stock sort; Received stacked under the item is no column, so it does not.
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
            return (
              <>
                <Text style={removed ? [styles.primary, { color: t.text.secondary }] : styles.primary}>{item.item_name}</Text>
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
        helper.accessor((item) => Number(item.stock) || 0, {
          id: 'stock',
          header: tr('grn.stock.inStock'),
          enableSorting: true,
          sortFn: 'basic',
          meta: { width, numeric: true },
          cell: (info) => <Text style={styles.number} {...ONE_LINE}>{formatNumber(info.row.original.stock)}</Text>,
        }),
      ]),
    [stacked, width, styles, own, removedLotIds, t, heldNote]
  );

  const grid = useAppTable({ data: items, columns, getRowId: (item) => item.id, getRowCanExpand: () => true });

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
        stock: formatNumber(item.stock),
      }),
      tag?.label,
      removedLotIds.includes(String(item.id)) ? tr('offline.lineRemovedNotSent') : undefined,
      heldNote(String(item.id)) ?? undefined,
    ]
      .filter(Boolean)
      .join(', ');
  };

  const detail = (item: GRNItem) => {
    const dispatched = dispatchedOf(item);
    const level = getGRNStockStatus(item.stock, item.qty);
    const stockColor = level ? t.status[level.status].text : t.text.primary;
    const received = formatPackages(item.qty, item.packaging);
    const dispatchedText = formatPackages(dispatched, item.packaging);
    const inStock = formatPackages(item.stock, item.packaging);
    const sumCells = [
      { key: 'received', label: tr('grn.stock.received'), value: received, color: undefined },
      { key: 'dispatched', label: tr('grn.stock.dispatched'), value: dispatchedText, color: undefined },
      { key: 'stock', label: tr('grn.stock.inStock'), value: inStock, color: stockColor },
    ];
    const weightEach = shownWeight(item.weight, item.track_weight);
    const storage: { key: string; label: string; value: string }[] = [
      { key: 'rack', label: tr('common.rack'), value: item.rack ?? '' },
      { key: 'mark', label: tr('grn.item.mark'), value: item.package_mark ?? '' },
      { key: 'packaging', label: tr('common.packaging'), value: item.packaging ?? '' },
      {
        key: 'weight',
        label: tr('common.weightEach'),
        value: formatWeightEach(Number(weightEach)) ? formatWeight(Number(weightEach), 2) : '',
      },
    ].filter((entry) => entry.value.trim() !== '');
    const dispatchCount = item.dispatch_summary?.dispatch_count;
    const viewText =
      typeof dispatchCount === 'number' && dispatchCount > 0
        ? tr('grn.detailsTable.viewDispatchesCount', { dispatches: tr('grn.detailsTable.dispatchCount', { count: dispatchCount }) })
        : tr('grn.detailsTable.viewDispatches');
    const oneColumn = screen.scale >= 1.5;
    return (
      <View style={own.group}>
        <View
          accessible
          accessibilityLabel={tr('grn.detailsTable.stockGroupLabel', { received, dispatched: dispatchedText, stock: inStock })}
          testID={`grn-item-stock-${item.id}`}
        >
          <Text style={own.groupHeading} accessibilityRole="header">{tr('grn.detailsTable.stockTitle')}</Text>
          {stacked || oneColumn ? (
            <View style={own.group}>
              {sumCells.map((cell) => (
                <View key={cell.key} style={[own.stackedRow, cell.key === 'stock' && own.stackedTotal]}>
                  <Text style={own.sumLabel}>{cell.label}</Text>
                  <Text style={[own.sumValue, cell.color ? { color: cell.color } : null]}>{nb(cell.value)}</Text>
                </View>
              ))}
            </View>
          ) : (
            <View style={own.sumRow}>
              {sumCells.map((cell, index) => (
                <React.Fragment key={cell.key}>
                  {index > 0 ? (
                    <Text style={own.sumOperator} importantForAccessibility="no" accessibilityElementsHidden>
                      {index === 1 ? '\u2212' : '='}
                    </Text>
                  ) : null}
                  <View style={own.sumCell}>
                    <Text style={own.sumLabel}>{cell.label}</Text>
                    <Text style={[own.sumValue, cell.color ? { color: cell.color } : null]}>{nb(cell.value)}</Text>
                  </View>
                </React.Fragment>
              ))}
            </View>
          )}
        </View>
        {storage.length > 0 || onQuickChange ? (
          <View>
            <View style={own.headingRow}>
              <Text style={own.groupHeading} accessibilityRole="header">{tr('grn.detailsTable.storageTitle')}</Text>
              {onQuickChange ? (
                <Pressable
                  onPress={() => onQuickChange(item)}
                  style={({ pressed }) => [own.changeLink, pressed && own.actionPressed]}
                  accessibilityRole="button"
                  accessibilityLabel={tr('offline.quickChange.actionLabel', { item: item.item_name ?? '', grn: formatIdentifier(grnNumber) })}
                  testID={`grn-lot-quick-change-${item.id}`}
                >
                  <Icon name="pencil-outline" size={iconSize.sm} color={t.brand.tint} />
                  <Text style={own.actionText}>{tr('common.change')}</Text>
                </Pressable>
              ) : null}
            </View>
            {storage.length > 0 ? (
              <View
                style={own.grid}
                accessible
                accessibilityLabel={[tr('grn.detailsTable.storageTitle') + ':', storage.map((entry) => `${entry.label} ${entry.value}`).join(', ')].join(' ')}
              >
                {storage.map((entry) => (
                  <View key={entry.key} style={[own.gridCell, oneColumn && own.gridCellOne]}>
                    <Text style={own.sumLabel}>{entry.label}</Text>
                    <Text style={own.gridValue}>{entry.value}</Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
        {dispatched > 0 && onViewItemDispatches ? (
          <View>
            <Pressable
              onPress={() => onViewItemDispatches(item)}
              disabled={needsConnection}
              style={({ pressed }) => [own.action, pressed && !needsConnection && own.actionPressed, needsConnection && own.actionOff]}
              accessibilityRole="button"
              accessibilityLabel={needsConnection ? needsConnectionLabel(viewText) : viewText}
              accessibilityHint={tr('grn.detailsTable.viewDispatchesHint')}
              accessibilityState={{ disabled: needsConnection }}
              testID={`grn-item-dispatches-${item.id}`}
            >
              <Text style={own.actionText}>{viewText}</Text>
              <Icon name="chevron-right" size={iconSize.md} color={t.brand.tint} />
            </Pressable>
            {needsConnection ? (
              <View style={own.needsLine}>
                <NeedsConnectionLine testID={`grn-item-dispatches-needs-connection-${item.id}`} text={tr('components.offlineRead.needsConnection')} />
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  const footer = (
    <>
      <View
        style={styles.footerRow}
        accessible
        accessibilityLabel={tr('grn.detailsTable.itemsTotalLabel', {
          lines: lineCount,
          received: formatNumber(totals.received),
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
      renderDetail={(row) => detail(row.original)}
      rowLabel={(row) => rowLabel(row.original)}
      rowHint={() => tr('grn.detailsTable.showItemDetails')}
      rowTestID={(row) => `grn-item-row-${row.original.id}`}
      detailTestID={(row) => `grn-item-details-${row.original.id}`}
      footer={footer}
      testID="grn-items-table"
    />
  );
};
