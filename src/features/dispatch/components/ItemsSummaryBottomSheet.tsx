/**
 * Dispatch Items Summary Bottom Sheet
 *
 * Shows list of saved dispatch items in Step 2.
 * Allows viewing and deleting saved items.
 *
 * Uses the generic ItemsSummaryBottomSheet component.
 */

import React, { useCallback } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, radius, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import type { DispatchItemData, OrderLotAsk } from '@/types/dispatch.types';
import {
  ItemsSummaryBottomSheet as GenericItemsSummaryBottomSheet,
  type TotalBadge,
} from '@/components/common/ItemsSummaryBottomSheet';
import { countUniqueDispatchGrns } from '@/features/dispatch/utils/grnIdentity';
import { formatPackages, packNounCapital, sharedPackaging } from '@/utils/packagingWord';
import { formatNumber, formatWeightEach, shownWeight } from '@/utils/formatters';
import { t as tr, formatIdentifier } from '@/i18n';

interface DispatchItemsSummaryBottomSheetProps {
  isVisible: boolean;
  onClose: () => void;
  items: DispatchItemData[];
  onDeleteItem: (unique_id: string) => void;
  onEditItem?: (item: DispatchItemData) => void;
  editingItemId?: string;
  /** New dispatch from an order: lot id -> what the order asks of the lot; a line on such a lot says "Order asks for N bags". */
  orderLots?: Record<string, OrderLotAsk>;
}

const makeStyles = (t: ThemeTokens) => ({
  itemCard: {
    paddingHorizontal: space.xl,
    paddingVertical: space.lg,
    backgroundColor: t.surface.sheet,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  itemCardEditing: {
    backgroundColor: t.brand.subtle,
    borderLeftWidth: 4,
    borderLeftColor: t.brand.tint,
  },
  lastItem: {
    borderBottomWidth: 0,
  },
  itemHeader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
  },
  itemNumberBadge: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    backgroundColor: t.status.neutral.background,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  itemNumberBadgeEditing: {
    backgroundColor: t.brand.fill,
  },
  itemNumber: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.status.neutral.text,
    fontVariant: ['tabular-nums' as const],
  },
  itemNumberEditing: {
    color: t.brand.onFill,
  },
  itemInfo: {
    flex: 1,
    gap: space.xs,
  },
  itemNameRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
  },
  itemName: {
    ...typography.headline,
    color: t.text.primary,
    flexShrink: 1,
  },
  editingText: {
    ...typography.caption1,
    fontWeight: fontWeight.semibold,
    color: t.brand.tint,
  },
  itemMeta: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
  },
  metaBadge: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    backgroundColor: t.status.neutral.background,
    borderRadius: radius.field,
  },
  metaText: {
    ...typography.caption1,
    fontWeight: fontWeight.semibold,
    color: t.status.neutral.text,
    fontVariant: ['tabular-nums' as const],
  },
  // Drawn only when the lot has a mark, a rack or a weight. The space above it is
  // its own, so an item without any of them ends at its header with no gap.
  itemDetails: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: space.md,
    marginTop: space.sm,
    marginLeft: 44, // Align with item name
  },
  detailRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
  },
  detailText: {
    ...typography.footnote,
    color: t.text.secondary,
  },
});

/** A line on a live invoice is read only in the edit: the sentence the dispatch's header uses; undefined for any other line. */
export const invoicedLineText = (item: DispatchItemData): string | undefined =>
  item.invoice_no === undefined ? undefined : tr('dispatch.refusal.invoiced', { invoice: formatIdentifier(item.invoice_no || '—') });

/** Dispatch item card renderer */
const DispatchItemCard: React.FC<{
  item: DispatchItemData;
  index: number;
  isLast: boolean;
  isEditing: boolean;
  /** "Order asks for 40 bags"; undefined when the line's lot is not on the order the form was made from. */
  orderAsks?: string;
}> = ({ item, index, isLast, isEditing, orderAsks }) => {
  const onInvoice = invoicedLineText(item);
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const bags = formatPackages(item.disp_quantity, item.grnItems_packaging);
  // The weight of one bag of the lot ("50 kg each"); null when the lot has none.
  const weightEach = formatWeightEach(shownWeight(item.grnItems_weight, item.grnItems_track_weight));
  const hasDetails = !!item.grnItems_package_mark || !!item.grnItems_rack || weightEach !== null || !!orderAsks || !!onInvoice;

  return (
    <View
      style={[styles.itemCard, isLast && styles.lastItem, isEditing && styles.itemCardEditing]}
      accessible
      accessibilityLabel={[
        tr(isEditing ? 'dispatch.summarySheet.rowLabelEditing' : 'dispatch.summarySheet.rowLabel', {
          index: index + 1,
          item: item.grnItems_item_name,
          grn: formatIdentifier(item.grns_gr_no),
          bags,
        }),
        orderAsks,
        onInvoice,
      ].filter(Boolean).join(', ')}
    >
      <View style={styles.itemHeader}>
        <View style={[styles.itemNumberBadge, isEditing && styles.itemNumberBadgeEditing]}>
          <Text style={[styles.itemNumber, isEditing && styles.itemNumberEditing]}>
            {formatNumber(index + 1)}
          </Text>
        </View>
        <View style={styles.itemInfo}>
          <View style={styles.itemNameRow}>
            <Text style={styles.itemName} numberOfLines={2}>
              {item.grnItems_item_name}
            </Text>
            {isEditing && <Text style={styles.editingText}>{tr('dispatch.summarySheet.editing')}</Text>}
          </View>
          <View style={styles.itemMeta}>
            <View style={styles.metaBadge}>
              <Icon name="package-down" size={iconSize.sm} color={t.status.neutral.text} />
              <Text style={styles.metaText} maxFontSizeMultiplier={1.6}>
                {item.grns_gr_no}/{formatNumber(item.grnItems_quantity)}
              </Text>
            </View>
            <View style={styles.metaBadge}>
              <Icon name="cube-outline" size={iconSize.sm} color={t.status.neutral.text} />
              <Text style={styles.metaText} maxFontSizeMultiplier={1.6}>
                {bags}
              </Text>
            </View>
          </View>
        </View>
      </View>

      {/* Additional details: mark, rack, weight. A lot with none of them has no row for them. */}
      {hasDetails && (
        <View style={styles.itemDetails}>
          {item.grnItems_package_mark && (
            <View style={styles.detailRow}>
              <Icon name="label-outline" size={iconSize.sm} color={t.icon.secondary} />
              <Text style={styles.detailText} numberOfLines={1}>
                {item.grnItems_package_mark}
              </Text>
            </View>
          )}
          {item.grnItems_rack && (
            <View style={styles.detailRow}>
              <Icon name="view-grid-outline" size={iconSize.sm} color={t.icon.secondary} />
              <Text style={styles.detailText}>{item.grnItems_rack}</Text>
            </View>
          )}
          {weightEach !== null && (
            <View style={styles.detailRow}>
              <Icon name="scale" size={iconSize.sm} color={t.icon.secondary} />
              <Text style={styles.detailText}>{weightEach}</Text>
            </View>
          )}
          {orderAsks ? (
            <View style={styles.detailRow}>
              <Icon name="clipboard-text-outline" size={iconSize.sm} color={t.icon.secondary} />
              <Text style={styles.detailText}>{orderAsks}</Text>
            </View>
          ) : null}
          {onInvoice ? (
            <View style={styles.detailRow}>
              <Icon name="lock-outline" size={iconSize.sm} color={t.icon.secondary} />
              <Text style={styles.detailText}>{onInvoice}</Text>
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
};

export const ItemsSummaryBottomSheet: React.FC<DispatchItemsSummaryBottomSheetProps> = ({
  isVisible,
  onClose,
  items,
  onDeleteItem,
  onEditItem,
  editingItemId,
  orderLots,
}) => {
  const t = useTokens();

  // Get unique key for item
  const getItemKey = useCallback((item: DispatchItemData) => item.unique_id, []);

  // Get item name for delete dialog
  const getItemName = useCallback(
    (item: DispatchItemData) => item.grnItems_item_name,
    []
  );

  // The totals under the list: bags and GRNs. No weight: a lot stores the weight
  // of one bag, and total weights are not shown (style guide 12.3).
  const getTotals = useCallback((itemsList: DispatchItemData[]): TotalBadge[] => {
    const totalQuantity = itemsList.reduce((sum, item) => sum + item.disp_quantity, 0);
    const uniqueGRNs = countUniqueDispatchGrns(itemsList);

    return [
      {
        icon: 'cube-outline',
        iconColor: t.icon.secondary,
        label: packNounCapital(sharedPackaging(itemsList.map((item) => item.grnItems_packaging))),
        value: formatNumber(totalQuantity),
      },
      {
        icon: 'package-down',
        iconColor: t.icon.secondary,
        label: tr('dispatch.summarySheet.grns'),
        value: formatNumber(uniqueGRNs),
      },
    ];
  }, [t]);

  // Render item
  const renderItem = useCallback(
    (item: DispatchItemData, index: number, isEditing: boolean) => (
      <DispatchItemCard
        item={item}
        index={index}
        isLast={index === items.length - 1}
        isEditing={isEditing}
        orderAsks={orderLots?.[item.grnItems_id] ? tr('dispatch.items.orderAsks', { bags: formatPackages(orderLots[item.grnItems_id].requested, item.grnItems_packaging) }) : undefined}
      />
    ),
    [items.length, orderLots]
  );

  return (
    <GenericItemsSummaryBottomSheet
      isVisible={isVisible}
      onClose={onClose}
      items={items}
      getItemKey={getItemKey}
      getItemName={getItemName}
      renderItem={renderItem}
      getTotals={getTotals}
      onDeleteItem={onDeleteItem}
      getProtectedMessage={invoicedLineText}
      onEditItem={onEditItem}
      editingItemKey={editingItemId}
      entity="item"
      emptyTitle={tr('dispatch.summarySheet.emptyTitle')}
      emptySubtitle={tr('dispatch.summarySheet.emptySubtitle')}
    />
  );
};
