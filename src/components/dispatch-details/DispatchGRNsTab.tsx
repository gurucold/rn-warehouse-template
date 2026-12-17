/**
 * DispatchGRNsTab - the dispatch's source GRNs, each with its lines, as plain rows (WH-623; the look of GRNDispatchesTab, WH-619)
 *
 * GRN 0161 · 15 Oct                              ›
 * Goods of Shah Traders
 *      Basmati Rice                             25
 *      PM · 50 kg each
 *      ---------------------------------------------
 *                                               65
 * -------------------------------------------------
 * 2 GRNs · 3 item lines                         95
 *
 * - Groups are keyed by GRN id (dispatchDetailsModel.groupBySourceGrn); a line without one is its own group and cannot be opened.
 * - Nothing opens or closes: every GRN shows its lines. The GRN heading opens the GRN (chevron) when this account may.
 * - Item lines count dispatch lines, so two lots of one item count two. Every quantity is this dispatch's. A GRN's subtotal
 *   shows only when the dispatch has two or more GRNs. Quantities are plain numbers, with their unit when the dispatch mixes packagings.
 * - Virtualized (FlatList).
 */

import React, { useMemo } from 'react';
import { View, Text, Pressable, FlatList } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { MIXED_PACKAGING, formatPackages } from '@/utils/packagingWord';
import { formatNumber, formatSpokenDate, formatWeightEach, shownWeight, toDate } from '@/utils/formatters';
import { t as tr, formatIdentifier } from '@/i18n';
import { groupBySourceGrn, itemTotals, type DispatchItem, type GrnGroup } from './dispatchDetailsModel';
import { grnDateText } from './DispatchItemsTab';
import { ONE_LINE, DotLine, TABLE_OUTLINE, makeTableStyles, numberColumnWidth, useTableLayout } from '@/components/common/DetailTable';
import { PullableState, useDocumentRefreshControl } from '@/components/common/documentRefresh';

export type { GrnGroup } from './dispatchDetailsModel';

interface DispatchGRNsTabProps {
  items: DispatchItem[];
  onViewGRN?: (grn_id: string) => void;
}

/** Quantity column width at font scale 1: room for "12,500". */
const BAGS_WIDTH = 76;
/** Space right of the quantity column: the heading's chevron and its gap, kept empty so every number lines up. */
const QTY_INSET = iconSize.md + space.sm;

const makeStyles = (t: ThemeTokens) => ({
  block: {
    paddingBottom: space.sm,
  },
  headingRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    columnGap: space.sm,
    minHeight: touchTarget,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  headingPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  headingText: {
    flex: 1,
    minWidth: 0,
  },
  lineRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    columnGap: space.sm,
    paddingLeft: touchTarget,
    paddingRight: space.md + QTY_INSET,
    paddingVertical: space.xs,
  },
  lineText: {
    flex: 1,
    minWidth: 0,
  },
  subtotalDivider: {
    height: 1,
    backgroundColor: t.table.divider,
    marginLeft: touchTarget,
    marginRight: space.md,
    marginTop: space.xs,
  },
  bottomLine: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    columnGap: space.sm,
    paddingLeft: space.md,
    paddingRight: space.md + QTY_INSET,
    paddingVertical: space.sm,
    borderTopWidth: TABLE_OUTLINE,
    borderTopColor: t.table.divider,
  },
  groupDivider: {
    borderTopWidth: TABLE_OUTLINE,
    borderTopColor: t.table.divider,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    padding: space.xxxl,
    backgroundColor: t.background.base,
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
});

const bags = (qty: number, packaging?: string | null) => formatPackages(qty, packaging);

/** A quantity: a plain number, or with its unit when the dispatch mixes packagings. */
const quantityText = (qty: number, packaging: string | null | undefined, mixed: boolean) =>
  mixed ? bags(qty, packaging) : formatNumber(qty);

/** A line's mark, null when it has none (an empty one too). */
const markOf = (line: Pick<DispatchItem, 'package_mark'>): string | null =>
  line.package_mark === '' ? null : (line.package_mark ?? null);

function grnSpoken(group: Pick<GrnGroup, 'grn_no' | 'grn_date' | 'goods_of'>): string {
  if (!group.grn_no) return tr('dispatch.details.table.grnUnavailable');
  const date = toDate(group.grn_date) ? formatSpokenDate(group.grn_date) : tr('dispatch.details.table.dateUnavailable');
  const source = tr('dispatch.details.grnLabelWithDate', { number: formatIdentifier(group.grn_no), date });
  return group.goods_of ? `${source}, ${tr('dispatch.items.goodsOfSpoken', { owner: group.goods_of })}` : source;
}

interface LineRowProps {
  line: DispatchItem;
  numberWidth: number;
  mixed: boolean;
}

/** One dispatch line under its GRN: name and quantity, then the mark and the weight of one bag. One element for a screen reader. */
const LineRow: React.FC<LineRowProps> = ({ line, numberWidth, mixed }) => {
  const styles = useThemedStyles(makeTableStyles);
  const own = useThemedStyles(makeStyles);
  const weight = formatWeightEach(shownWeight(line.weight, line.track_weight));
  const mark = markOf(line);
  const parts = [mark, weight].filter((part): part is string => Boolean(part));
  return (
    <View
      style={own.lineRow}
      accessible
      accessibilityLabel={tr('dispatch.details.table.lineRowLabel', {
        item: line.item_name,
        details: parts.map((part) => `, ${part}`).join(''),
        bags: bags(line.dispatch_quantity, line.packaging),
      })}
      testID={`dispatch-grn-line-${line.id}`}
    >
      <View style={own.lineText}>
        <Text style={styles.primary}>{line.item_name}</Text>
        {parts.length > 0 ? <DotLine style={styles.secondary} text={parts.join(' · ')} /> : null}
      </View>
      <Text style={[styles.number, { width: numberWidth }]} {...(mixed ? {} : ONE_LINE)}>
        {quantityText(line.dispatch_quantity, line.packaging, mixed)}
      </Text>
    </View>
  );
};

interface GrnBlockProps {
  group: GrnGroup;
  first: boolean;
  numberWidth: number;
  mixed: boolean;
  showSubtotal: boolean;
  onViewGRN?: (grn_id: string) => void;
}

/** A source GRN: its heading (opens the GRN when allowed), its lines and, with several GRNs, its subtotal. */
const GrnBlock: React.FC<GrnBlockProps> = ({ group, first, numberWidth, mixed, showSubtotal, onViewGRN }) => {
  const styles = useThemedStyles(makeTableStyles);
  const own = useThemedStyles(makeStyles);
  const t = useTokens();
  const grnId = group.grn_id;
  const canOpen = Boolean(grnId && group.can_open_grn !== false && onViewGRN);
  const label = tr('dispatch.details.table.grnRowLabel', {
    source: grnSpoken(group),
    lines: tr('dispatch.details.table.lineCount', { count: group.lines.length }),
    bags: bags(group.bags, group.packaging),
  });
  const headingText = (
    <View style={own.headingText}>
      <Text>
        <Text style={styles.primaryStrong}>
          {group.grn_no ? tr('dispatch.details.table.grnNumbered', { number: formatIdentifier(group.grn_no) }) : tr('dispatch.details.table.grnUnavailable')}
        </Text>
        <Text style={styles.secondary}>{` · ${grnDateText(group.grn_date)}`}</Text>
      </Text>
      {group.goods_of ? (
        <Text style={styles.secondary} testID={`dispatch-grn-goods-of-${group.key}`}>
          {tr('dispatch.items.goodsOf', { owner: group.goods_of })}
        </Text>
      ) : null}
    </View>
  );
  return (
    <View style={[own.block, !first && own.groupDivider]} testID={`dispatch-grn-row-${group.key}`}>
      {canOpen ? (
        <Pressable
          onPress={() => {
            if (grnId) onViewGRN?.(grnId);
          }}
          style={({ pressed }) => [own.headingRow, pressed && own.headingPressed]}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={tr('dispatch.details.opensGrn')}
          testID={`dispatch-grn-view-${group.key}`}
        >
          {headingText}
          <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
        </Pressable>
      ) : (
        <View style={own.headingRow} accessible accessibilityLabel={label}>
          {headingText}
        </View>
      )}
      <View testID={`dispatch-grn-lines-${group.key}`}>
        {group.lines.map((line) => (
          <LineRow key={line.id} line={line} numberWidth={numberWidth} mixed={mixed} />
        ))}
      </View>
      {showSubtotal ? (
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden testID={`dispatch-grn-subtotal-${group.key}`}>
          <View style={own.subtotalDivider} />
          <View style={own.lineRow}>
            <View style={own.lineText} />
            <Text style={[styles.numberStrong, { width: numberWidth }]} {...(mixed ? {} : ONE_LINE)}>
              {quantityText(group.bags, group.packaging, mixed)}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
};

export const DispatchGRNsTab: React.FC<DispatchGRNsTabProps> = ({
  items,
  onViewGRN,
}) => {
  const styles = useThemedStyles(makeTableStyles);
  const own = useThemedStyles(makeStyles);
  const t = useTokens();
  const screen = useTableLayout();
  const refreshControl = useDocumentRefreshControl();
  const groups = useMemo(() => groupBySourceGrn(items), [items]);
  const totals = useMemo(() => itemTotals(items), [items]);
  const mixed = totals.packaging === MIXED_PACKAGING;
  const showSubtotal = groups.length >= 2;
  // One width for every number in the tab: the widest line quantity, subtotal or total.
  const numberWidth = numberColumnWidth(
    screen,
    BAGS_WIDTH,
    items.map((line) => quantityText(line.dispatch_quantity, line.packaging, mixed)),
    [
      quantityText(totals.bags, totals.packaging, mixed),
      ...(showSubtotal ? groups.map((group) => quantityText(group.bags, group.packaging, mixed)) : []),
    ]
  );

  if (groups.length === 0) {
    return (
      <PullableState>
        <View style={own.emptyContainer}>
          <Icon name="package-down" size={iconSize.hero} color={t.icon.secondary} style={own.emptyIcon} />
          <Text style={own.emptyTitle}>{tr('grn.sourceGrns.emptyTitle')}</Text>
          <Text style={own.emptySubtitle}>{tr('grn.sourceGrns.emptySubtitle')}</Text>
        </View>
      </PullableState>
    );
  }

  const lineCount = tr('dispatch.details.table.lineCount', { count: totals.lines });
  const grnCount = tr('dispatch.details.table.grnCount', { count: totals.grns });

  const footer = (
    <View
      style={own.bottomLine}
      accessible
      accessibilityLabel={tr('dispatch.details.table.grnsTotalLabel', { grns: grnCount, lines: lineCount, bags: bags(totals.bags, totals.packaging) })}
      testID="dispatch-grns-total"
    >
      <View style={styles.grow}>
        <DotLine style={styles.secondary} text={`${grnCount} · ${lineCount}`} />
      </View>
      <Text style={[styles.numberStrong, { width: numberWidth }]} {...(mixed ? {} : ONE_LINE)}>
        {quantityText(totals.bags, totals.packaging, mixed)}
      </Text>
    </View>
  );

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={groups}
      keyExtractor={(group) => group.key}
      renderItem={({ item: group, index }) => (
        <GrnBlock group={group} first={index === 0} numberWidth={numberWidth} mixed={mixed} showSubtotal={showSubtotal} onViewGRN={onViewGRN} />
      )}
      ListFooterComponent={footer}
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
      testID="dispatch-grns-table"
    />
  );
};
