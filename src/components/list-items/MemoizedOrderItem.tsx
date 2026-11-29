/**
 * MemoizedOrderItem - Optimized Order Card Component
 *
 * 2025 Best Practices Implementation:
 * - React.memo with custom areEqual comparison
 * - Stable callbacks via props (no inline functions)
 * - Minimal re-renders through prop comparison
 * - SAP Fiori design compliance
 *
 * @module list-items/MemoizedOrderItem
 */

import React, { useCallback } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { animateExpand } from '@/utils/layoutMotion';
import { OrderItemsPanel } from './OrderItemsPanel';
import { formatCount, formatNumber, formatRelativeTime, formatSpokenDate } from '@/utils/formatters';
import { t as translate, formatIdentifier } from '@/i18n';
import { StatusTag, type StatusKind, Avatar } from '@/components/ui';
import type { Order } from '@/types/order.types';
import { HighlightedText, matchesAnyWord } from '@/features/filters/components/HighlightedText';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import {
  iconSize,
  layout,
  radius,
  space,
  touchTarget,
  typography,
  type ThemeTokens,
} from '@/theme/tokens';

// ============================================================================
// TYPES
// ============================================================================

export interface MemoizedOrderItemProps {
  /** Order data to render */
  order: Order;
  /** Callback when item is pressed */
  onPress: (order: Order) => void;
  /** Lower-cased search words to show in bold (see `searchWords`). */
  words?: string[];
  /**
   * Warehouse roles: gives the card its "Show items" row, which opens the order's items, "Edit" and "Generate dispatch"
   * under it (WH-439). Without it (a customer account) the card is the plain one.
   */
  onToggleExpand?: (orderId: string) => void;
  /** Whether the items are open; read only with `onToggleExpand`. */
  expanded?: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

/** Where a search matched inside the order: city, or the item, package or GRN number of a line. */
function hiddenMatches(order: Order, words: string[] | undefined): string[] {
  if (!words || words.length === 0) return [];
  const found = new Set<string>();
  const lines = (order.items ?? []) as unknown as Record<string, string | null | undefined>[];
  for (const text of [order.customer?.city]) {
    if (text && matchesAnyWord(text, words)) found.add(text);
  }
  for (const line of lines) {
    for (const text of [line.grn_items_item_name, line.grn_items_package_mark, line.grns_gr_no ? translate('lists.card.grnRef', { number: formatIdentifier(line.grns_gr_no) }) : null]) {
      if (text && matchesAnyWord(text, words)) found.add(text);
    }
  }
  return [...found].slice(0, 3);
}

const OrderItemContent: React.FC<MemoizedOrderItemProps> = ({
  order,
  onPress,
  words,
  onToggleExpand,
  expanded = false,
}) => {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const reduceMotion = useReducedMotion();
  const toggle = useCallback(() => {
    animateExpand(reduceMotion);
    onToggleExpand?.(order.id);
  }, [reduceMotion, onToggleExpand, order.id]);
  // Calculate totals - handle both legacy and new field names
  const itemCount = order.item_count ?? order.total_items ?? order.items?.length ?? 0;
  const totalQty = order.quantity_sum ?? order.total_quantity ?? 0;
  const hasItems = itemCount > 0;

  const customerName = order.customer?.name ?? translate('common.unknown');
  const matched = hiddenMatches(order, words);

  // Check if order is dispatched
  const isDispatched = (order.status ?? '').toUpperCase() === 'DISPATCHED';

  // Status per style guide §3.5: dispatched orders are positive, open ones neutral.
  const statusConfig: { kind: StatusKind; label: string } = isDispatched
    ? { kind: 'positive', label: translate('lists.order.statusDispatched') }
    : hasItems
      ? { kind: 'neutral', label: translate('lists.order.statusOpen') }
      : { kind: 'neutral', label: translate('lists.order.statusEmpty') };

  // The units total is the card's main value, on the right (style guide §13.6; owner, 2026-10-17); the subtitle keeps
  // the item count. TalkBack still hears both together: "3 items · 45 units".
  const summary = hasItems
    ? translate('lists.order.summary', { items: formatCount(itemCount, 'item'), units: formatCount(totalQty, 'unit') })
    : translate('lists.order.noItemsYet');
  const subtitle = hasItems ? formatCount(itemCount, 'item') : translate('lists.order.noItemsYet');
  // The unit noun as counts word it ("units", Gujarati too), without the number in front.
  const unitsText = formatCount(totalQty, 'unit');
  const unitWord = unitsText.slice(unitsText.indexOf(' ') + 1);

  // Build footnote: "Mumbai · 2h ago" or just "2h ago"
  const timeText = order.updated_at ? formatRelativeTime(order.updated_at) : translate('lists.order.recently');
  const spokenTimeText = order.updated_at ? formatRelativeTime(order.updated_at, formatSpokenDate) : timeText;
  const footnote = order.customer?.city
    ? `${order.customer.city} · ${timeText}`
    : timeText;

  // Accessibility
  // Backend migration 82 adds customer.active to each row; an older backend has no field, so no tag.
  const deactivated = order.customer?.active === false;

  // An open order with items has no tag: the section says it is active (owner, 2026-10-17).
  const showTag = !hasItems || isDispatched;

  // TalkBack reads what the card shows, in card order (owner, 2026-10-17): the status only when its tag shows,
  // the time, and why a search matched (worded as on the Dispatch card).
  const accessibilityDescription = [
    translate('lists.order.orderFor', { customer: customerName }),
    summary,
    showTag ? statusConfig.label : null,
    order.customer?.city ? translate('lists.order.location', { city: order.customer.city }) : null,
    spokenTimeText,
    deactivated ? translate('lists.order.accessibilityDeactivated') : null,
    matched.length > 0 ? translate('lists.card.matched', { matches: matched.join(', ') }) : null,
  ].filter(Boolean).join(', ');

  return (
    <View style={styles.card}>
    <Pressable
      onPress={() => onPress(order)}
      style={({ pressed }) => [pressed && styles.cardPressed]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityDescription}
      accessibilityHint={translate('lists.order.openHint')}
    >
      {/* SAP Fiori Object Cell Layout */}
      <View style={styles.objectCellRow}>
        {/* Detail Image: Customer Avatar (44pt) */}
        <Avatar name={customerName} id={order.customer_id || null} style={styles.avatar} />

        {/* Main Content: Title + Subtitle + Footnote */}
        <View style={styles.mainContent}>
          {/* Title - headline, two lines max */}
          <HighlightedText style={styles.title} numberOfLines={2} text={customerName} words={words} />

          {/* Subtitle - subhead */}
          <Text style={styles.subtitle}>
            {subtitle}
          </Text>

          {/* Footnote */}
          <Text style={styles.footnote} numberOfLines={1}>
            {footnote}
          </Text>

          {/* A deactivated customer is said in the text column (it is about the customer, not the order) */}
          {deactivated ? (
            <View style={styles.tagRow} testID="order-card-tags">
              <StatusTag status="neutral" label={translate('lists.order.statusDeactivated')} />
            </View>
          ) : null}

          {/* Why this order matched, when the match is not in the customer's name */}
          {matched.length > 0 ? (
            <HighlightedText style={styles.footnote} numberOfLines={2} text={matched.join(' · ')} words={words} />
          ) : null}
        </View>

        {/* Right side: the units total, the status tag under it, then the chevron (style guide §13.6) */}
        <View style={styles.valueArea} testID="order-card-value">
          {hasItems ? (
            <>
              <Text style={styles.value} numberOfLines={1}>{formatNumber(totalQty)}</Text>
              <Text style={styles.valueLabel} numberOfLines={1}>{unitWord}</Text>
            </>
          ) : null}
          {/* Empty and Dispatched show their tag; an open order with items has none (showTag) */}
          {showTag ? <StatusTag status={statusConfig.kind} label={statusConfig.label} style={styles.valueTag} /> : null}
        </View>
        <View style={styles.attributeArea}>
          <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
        </View>
      </View>

      {/* Description: Note (if exists) */}
      {order.note && (
        <View style={styles.noteContainer}>
          <Icon name="note-text-outline" size={iconSize.sm} color={t.icon.secondary} />
          <Text style={styles.noteText} numberOfLines={1}>
            {order.note}
          </Text>
        </View>
      )}
    </Pressable>

    {/* Warehouse roles: the items of the order open under the card (WH-439), drawn like the GRN card's toggle */}
    {onToggleExpand && hasItems ? (
      <Pressable
        onPress={toggle}
        style={({ pressed }) => [styles.expandButton, pressed && styles.cardPressed]}
        accessibilityRole="button"
        accessibilityLabel={
          expanded
            ? translate('lists.order.hideItemsOf', { customer: customerName })
            : translate('lists.order.showItemsOf', { customer: customerName, items: formatCount(itemCount, 'item') })
        }
        accessibilityState={{ expanded }}
        testID={`order-card-toggle-${order.id}`}
      >
        <Text style={styles.expandButtonText}>
          {expanded ? translate('lists.order.hideItems') : translate('lists.order.showItems')}
        </Text>
        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={iconSize.md} color={t.brand.tint} />
      </Pressable>
    ) : null}
    {onToggleExpand && hasItems && expanded ? (
      <OrderItemsPanel
        key={`${order.id}|${order.updated_at ?? ''}|${itemCount}|${totalQty}`}
        order={order}
      />
    ) : null}
    </View>
  );
};

// Custom comparison function for React.memo
// areEqual already covers all fields that affect rendering — no refreshKey needed.
const areEqual = (
  prevProps: MemoizedOrderItemProps,
  nextProps: MemoizedOrderItemProps
): boolean => {
  const prevOrder = prevProps.order;
  const nextOrder = nextProps.order;

  return (
    prevOrder.id === nextOrder.id &&
    prevOrder.customer_id === nextOrder.customer_id &&
    prevOrder.customer?.name === nextOrder.customer?.name &&
    prevOrder.customer?.city === nextOrder.customer?.city &&
    prevOrder.customer?.active === nextOrder.customer?.active &&
    (prevOrder.item_count ?? prevOrder.total_items) === (nextOrder.item_count ?? nextOrder.total_items) &&
    (prevOrder.quantity_sum ?? prevOrder.total_quantity) === (nextOrder.quantity_sum ?? nextOrder.total_quantity) &&
    prevOrder.status === nextOrder.status &&
    prevOrder.updated_at === nextOrder.updated_at &&
    prevOrder.updated_by_display_name === nextOrder.updated_by_display_name &&
    prevOrder.note === nextOrder.note &&
    prevProps.onPress === nextProps.onPress &&
    prevProps.onToggleExpand === nextProps.onToggleExpand &&
    prevProps.expanded === nextProps.expanded &&
    prevProps.words === nextProps.words
  );
};

/**
 * Memoized Order Item Component
 *
 * Uses React.memo with custom comparison to prevent unnecessary re-renders.
 * Only re-renders when order data or callbacks actually change.
 */
export const MemoizedOrderItem = React.memo(OrderItemContent, areEqual);

MemoizedOrderItem.displayName = 'MemoizedOrderItem';

// ============================================================================
// STYLES - SAP Fiori Object Cell (01-object-cell.md)
// ============================================================================

const makeStyles = (t: ThemeTokens) => ({
  // Object Cell Container - the same frame as the GRN and Dispatch cards (owner, 2026-10-17): the outline keeps each
  // card distinct in dark mode, where the shadow does not show.
  card: {
    marginHorizontal: layout.marginCompact,
    marginVertical: space.sm,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: t.border.separator,
    ...t.shadow[2],
    overflow: 'hidden' as const,
    backgroundColor: t.surface.card,
  },
  cardPressed: {
    backgroundColor: t.surface.cardPressed,
  },

  // Object Cell Row - Fiori spec: horizontal layout
  objectCellRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    minHeight: layout.objectCellMinHeight,
  },

  // Detail Image: Avatar - 44pt circular
  avatar: {
    marginRight: space.md,
  },

  // Main Content - Fiori spec: Title + Subtitle + Footnote
  mainContent: {
    flex: 1,
    marginRight: space.sm,
  },

  title: {
    ...typography.headline,
    color: t.text.primary,
    marginBottom: space.xxs,
  },

  subtitle: {
    ...typography.subhead,
    color: t.text.secondary,
    marginBottom: space.xxs,
    fontVariant: ['tabular-nums' as const],
  },

  footnote: {
    ...typography.footnote,
    color: t.text.secondary,
  },

  tagRow: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    marginTop: space.xxs,
  },

  // The main value on the right: the units total, its label, the status tag under it
  valueArea: {
    alignItems: 'flex-end' as const,
    marginRight: space.xs,
    maxWidth: '40%' as const,
  },
  value: {
    ...typography.headline,
    color: t.text.primary,
    fontVariant: ['tabular-nums' as const],
  },
  valueLabel: {
    ...typography.footnote,
    color: t.text.secondary,
  },
  valueTag: {
    alignSelf: 'flex-end' as const,
    marginTop: space.xxs,
  },

  // Attribute Area (Right) - navigation
  attributeArea: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
  },

  // The card's own foot: the same row as the GRN card's "Show details" (§14.1)
  expandButton: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderTopWidth: 1,
    borderTopColor: t.border.separator,
    gap: space.sm,
    minHeight: touchTarget,
    backgroundColor: t.background.base,
  },
  expandButtonText: {
    ...typography.callout,
    color: t.brand.tint,
    flexShrink: 1,
  },

  // Description/Note - bottom section inside the card
  noteContainer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.border.divider,
    backgroundColor: t.background.base,
    gap: space.sm,
  },
  noteText: {
    ...typography.footnote,
    color: t.text.secondary,
    flex: 1,
  },
});

export default MemoizedOrderItem;
