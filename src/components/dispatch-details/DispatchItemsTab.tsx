/**
 * DispatchItemsTab - the dispatch's lines as plain rows (WH-621; the look of GRNDispatchesTab, WH-619)
 *
 * Basmati Rice                                  25
 * GRN 0161/100 · PM · 50 kg each
 * Goods of Shah Traders
 * -------------------------------------------------
 * 2 item lines · 2 GRNs                         65
 *
 * - One row per dispatch line, in the server's order: two lots of the same item are two rows. No heading row, no sort.
 * - Line 2 is the source GRN with the bags received on the lot ("GRN 0161/100"), the lot's package mark and the weight of
 *   one bag. The GRN text opens the GRN only when the line has a GRN id this account may open.
 * - Bottom line: item lines and distinct GRNs on the left, bags dispatched in the number column (no "Total" word).
 * - Virtualized (FlatList); loading, empty and pull-to-refresh states as before.
 */

import React, { useMemo } from 'react';
import { View, Text, ActivityIndicator, Pressable, FlatList } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { MIXED_PACKAGING, formatPackages } from '@/utils/packagingWord';
import { formatDate, formatNumber, formatWeightEach, shownWeight, toDate } from '@/utils/formatters';
import { t as tr, formatIdentifier } from '@/i18n';
import { itemTotals, type DispatchItem } from './dispatchDetailsModel';
import {
  DotLine,
  makeTableStyles,
  numberColumnWidth,
  useTableLayout,
  type TableLayout,
  ONE_LINE,
} from '@/components/common/DetailTable';
import { PullableState, useDocumentRefreshControl } from '@/components/common/documentRefresh';

export type { DispatchItem } from './dispatchDetailsModel';

interface DispatchItemsTabProps {
  items: DispatchItem[];
  loading?: boolean;
  onViewGRN?: (grn_id: string) => void;
}

/** Quantity column width at font scale 1: room for "12,500". */
const BAGS_WIDTH = 76;

const makeStyles = (t: ThemeTokens) => ({
  row: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    columnGap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: t.table.divider,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  grnLine: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
    columnGap: space.xs,
  },
  // The GRN link and the dot after it stay together, so a wrapped line never starts with "·".
  grnWithDot: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    columnGap: space.xs,
    flexShrink: 1,
  },
  bottomLine: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    columnGap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: t.table.divider,
  },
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

interface ItemRowProps {
  item: DispatchItem;
  first: boolean;
  numberWidth: number;
  /** The lines are counted in different things: every quantity carries its unit. */
  mixed: boolean;
  onViewGRN?: (grn_id: string) => void;
}

/** One dispatch line: name and quantity, then the source GRN, mark and weight, then whose goods. One element for a screen reader. */
const ItemRow: React.FC<ItemRowProps> = ({ item, first, numberWidth, mixed, onViewGRN }) => {
  const styles = useThemedStyles(makeTableStyles);
  const own = useThemedStyles(makeStyles);
  const grnId = item.grn_id;
  const canOpenGrn = Boolean(grnId && item.can_open_grn !== false && onViewGRN);
  const weight = formatWeightEach(shownWeight(item.weight, item.track_weight));
  const rest = [item.package_mark, weight].filter((part): part is string => Boolean(part)).join(' · ');
  const grnText = tr('dispatch.details.table.grnNumbered', { number: String(sourceText(item)) });
  const actions = canOpenGrn
    ? [{ name: 'openGrn', label: tr('dispatch.details.table.openGrnAction', { number: formatIdentifier(item.grn_no) }) }]
    : undefined;
  const label = tr('dispatch.details.table.itemRowLabel', {
    item: item.goods_of ? `${item.item_name}, ${tr('dispatch.items.goodsOfSpoken', { owner: item.goods_of })}` : item.item_name,
    details: weight ? `, ${weight}` : '',
    source: sourceSpoken(item),
    bags: bags(item.dispatch_quantity, item.packaging),
  });
  return (
    <View
      style={[own.row, !first && own.rowDivider]}
      accessible
      accessibilityLabel={label}
      accessibilityActions={actions}
      onAccessibilityAction={(e: { nativeEvent: { actionName: string } }) => {
        if (e.nativeEvent.actionName === 'openGrn' && canOpenGrn && grnId) onViewGRN?.(grnId);
      }}
      testID={`dispatch-item-row-${item.id}`}
    >
      <View style={own.rowText}>
        <Text style={styles.primary}>{item.item_name}</Text>
        <View style={own.grnLine}>
          <View style={own.grnWithDot}>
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
              <Text style={canOpenGrn ? styles.link : styles.secondary}>{grnText}</Text>
            </Pressable>
            {rest !== '' ? <Text style={styles.secondary}>·</Text> : null}
          </View>
          {rest !== '' ? <DotLine style={styles.secondary} text={rest} /> : null}
        </View>
        {item.goods_of ? (
          <Text style={styles.secondary} testID={`dispatch-details-goods-of-${item.id}`}>
            {tr('dispatch.items.goodsOf', { owner: item.goods_of })}
          </Text>
        ) : null}
      </View>
      <Text style={[styles.number, { width: numberWidth }]} {...(mixed ? {} : ONE_LINE)}>{quantityText(item.dispatch_quantity, item.packaging, mixed)}</Text>
    </View>
  );
};

export const DispatchItemsTab: React.FC<DispatchItemsTabProps> = ({
  items,
  loading = false,
  onViewGRN,
}) => {
  const styles = useThemedStyles(makeTableStyles);
  const own = useThemedStyles(makeStyles);
  const t = useTokens();
  const screen = useTableLayout();
  const refreshControl = useDocumentRefreshControl();
  const totals = useMemo(() => itemTotals(items), [items]);

  const lineCount = tr('dispatch.details.table.lineCount', { count: totals.lines });
  const grnCount = tr('dispatch.details.table.grnCount', { count: totals.grns });
  const mixed = totals.packaging === MIXED_PACKAGING;
  const numberWidth = numberColumnWidth(
    screen,
    BAGS_WIDTH,
    items.map((item) => quantityText(item.dispatch_quantity, item.packaging, mixed)),
    [quantityText(totals.bags, totals.packaging, mixed)]
  );

  const footer = (
    <>
      <View
        style={own.bottomLine}
        accessible
        accessibilityLabel={tr('dispatch.details.table.itemsTotalLabel', { lines: lineCount, grns: grnCount, bags: bags(totals.bags, totals.packaging) })}
        testID="dispatch-items-total"
      >
        <View style={styles.grow}>
          <DotLine style={styles.secondary} text={`${lineCount} · ${grnCount}`} />
        </View>
        <Text style={[styles.numberStrong, { width: numberWidth }]} {...(mixed ? {} : ONE_LINE)}>{quantityText(totals.bags, totals.packaging, mixed)}</Text>
      </View>
      {loading ? (
        <View style={own.loadingFooter}>
          <ActivityIndicator size="small" color={t.brand.tint} />
          <Text style={own.loadingText}>{tr('dispatch.details.loadingItems')}</Text>
        </View>
      ) : null}
    </>
  );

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

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={items}
      keyExtractor={(item) => item.id}
      renderItem={({ item, index }) => <ItemRow item={item} first={index === 0} numberWidth={numberWidth} mixed={mixed} onViewGRN={onViewGRN} />}
      ListFooterComponent={footer}
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
      testID="dispatch-items-table"
    />
  );
};
