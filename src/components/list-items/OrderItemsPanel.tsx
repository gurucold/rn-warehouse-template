/**
 * OrderItemsPanel - the open part of an order card on the Orders list (WH-439)
 *
 * The order's items with their stock (a `DataTable variant="nested"`, style guide §13.7), the time and person of
 * the last change, and the two actions "Edit" and "Generate dispatch". It is drawn only while its card is open;
 * `MemoizedOrderItem` mounts it under the card's toggle row.
 *
 * @module list-items/OrderItemsPanel
 */

import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { formatCount, formatNumber, formatRelativeTime } from '@/utils/formatters';
import { t as translate } from '@/i18n';
import { useAppDispatch } from '@/store/hooks';
import { loadFromOrder } from '@/store/slices/dispatchFormSlice';
import { openDispatchFormBlocking } from '@/features/dispatch/utils/openDispatchForms';
import { showOpenDispatchFormRefusal } from '@/features/dispatch/utils/refuseOpenForm';
import { convertOrderToDispatchData, canConvertToDispatch, type ConvertedDispatchData } from '@/utils/orderToDispatchConverter';
import { OrderService } from '@/services/order-service';
import type { Order, OrderItem } from '@/types/order.types';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import {
  fontWeight,
  iconSize,
  layout,
  radius,
  space,
  touchTarget,
  typography,
  type ThemeTokens,
} from '@/theme/tokens';

import { showAlert } from '@/utils/alert';
import { createLogger } from '@/utils/logger';
import { refuseAtLimit } from '@/features/unsent/limitDialog';
import { needsConnectionLabel, useNeedsConnectionV3 } from '@/features/phone-copy/useNeedsConnection';
import { createAppColumnHelper, useAppTable } from '@/components/table/appTable';
import { DataTable } from '@/components/table/DataTable';
import {
  CUT_LINE,
  crowded,
  lastColumnAlone,
  makeTableStyles,
  nb,
  nestedRowWidth,
  numberColumnWidth,
  useTableLayout,
} from '@/components/common/DetailTable';

const logger = createLogger('OrderGroupCard');

/** The table shows this many lines; the rest is "+N more items". */
const MAX_LINES = 5;
// ============================================================================
// THE ITEMS TABLE (nested DataTable, style guide 13.7)
// ============================================================================

const lineHelper = createAppColumnHelper<OrderItem>();

const stockOf = (item: OrderItem) => item.grn_item?.current_stock ?? 0;
const qtyOf = (item: OrderItem) => item.requested_quantity || 0;
const hasEnoughStock = (item: OrderItem) => stockOf(item) >= qtyOf(item);

const OrderItemsTable = React.memo<{ items: OrderItem[]; testID?: string }>(({ items, testID }) => {
  const table = useThemedStyles(makeTableStyles);
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const screen = useTableLayout();
  // The columns are drawn `space.xs` wider than the estimate, and the layout counts that margin, so an estimate a
  // little short never cuts a figure.
  // A column is as wide as its widest value or its heading icon. A low stock is bold, with the warning icon beside it.
  const lowIconRoom = Math.ceil(iconSize.sm * screen.scale) + space.xxs;
  const stockWidth = Math.max(
    iconSize.lg,
    ...items.map(item => {
      const text = [formatNumber(stockOf(item))];
      return hasEnoughStock(item)
        ? numberColumnWidth(screen, 0, text)
        : numberColumnWidth(screen, 0, [], text) + lowIconRoom;
    })
  );
  const qtyWidth = Math.max(iconSize.lg, numberColumnWidth(screen, 0, [], items.map(item => formatNumber(qtyOf(item)))));
  const row = nestedRowWidth(screen);
  // At large text, or when the figures would crowd the item, the stock moves under it; a quantity that would still
  // crowd it goes under as well.
  const stockUnder = screen.stacked || crowded(row, [stockWidth + space.xs, qtyWidth + space.xs], 0, screen.scale);
  const qtyUnder = stockUnder && lastColumnAlone(row, qtyWidth + space.xs, screen.scale);

  const stockCell = useCallback(
    (item: OrderItem) => (
      <View style={styles.stockCell}>
        {!hasEnoughStock(item) ? <Icon name="alert" size={iconSize.sm} color={t.status.critical.text} /> : null}
        <Text style={[table.number, !hasEnoughStock(item) && styles.stockLow]} numberOfLines={1}>
          {formatNumber(stockOf(item))}
        </Text>
      </View>
    ),
    [styles, table, t]
  );

  const columns = useMemo(
    () =>
      lineHelper.columns([
        lineHelper.display({
          id: 'item',
          header: translate('common.item'),
          meta: { width: 'grow', headerIcon: 'package-variant-closed' },
          cell: ({ row: r }) => {
            const item = r.original;
            const mark = item.grn_item?.package_mark ?? null;
            return (
              <>
                <Text style={table.primary} numberOfLines={2}>{item.grn_item?.name ?? translate('lists.orderGroup.unknownItem')}</Text>
                {mark ? <Text style={table.secondary} {...CUT_LINE}>{nb(mark)}</Text> : null}
                {stockUnder ? stockCell(item) : null}
                {qtyUnder ? <Text style={table.numberStrong} numberOfLines={1}>{formatNumber(qtyOf(item))}</Text> : null}
              </>
            );
          },
        }),
        ...(stockUnder
          ? []
          : [
              lineHelper.display({
                id: 'stock',
                header: translate('common.stock'),
                meta: { width: stockWidth + space.xs, numeric: true, headerIcon: 'warehouse' },
                cell: ({ row: r }) => stockCell(r.original),
              }),
            ]),
        lineHelper.display({
          id: 'qty',
          header: translate('lists.card.colQty'),
          // Under the item the quantity has no column of its own, only its heading over the end of the row.
          meta: { width: qtyUnder ? 'auto' : qtyWidth + space.xs, numeric: true, headerOnly: qtyUnder, headerIcon: 'clipboard-list-outline' },
          cell: ({ row: r }) => <Text style={table.numberStrong} numberOfLines={1}>{formatNumber(qtyOf(r.original))}</Text>,
        }),
      ]),
    [stockUnder, qtyUnder, stockWidth, qtyWidth, table, stockCell]
  );
  const grid = useAppTable({ data: items, columns, getRowId: (item, index) => `${item.id}-${index}` });

  return (
    <DataTable
      table={grid}
      variant="nested"
      rowStyle={styles.lineCompact}
      rowLabel={(r) => {
        const item = r.original;
        return translate(hasEnoughStock(item) ? 'lists.orderGroup.itemRow' : 'lists.orderGroup.itemRowLow', {
          item: item.grn_item?.name ?? translate('lists.orderGroup.unknownItem'),
          stock: stockOf(item),
          quantity: qtyOf(item),
        });
      }}
      rowTestID={(r) => `order-line-${r.id}`}
      testID={testID}
    />
  );
});

OrderItemsTable.displayName = 'OrderItemsTable';

// ============================================================================
// TYPES
// ============================================================================

export interface OrderItemsPanelProps {
  /** The order of the card this panel is open under */
  order: Order;
  /**
   * Warehouse list on a server with `ordersWaitingStock` (WH-440): told how many of the lines just loaded are short of
   * the live stock, so the card's "N items short" follows the items it shows. Not called when the lines do not load.
   */
  onShortItems?: (orderId: string, count: number) => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

const OrderItemsPanelContent: React.FC<OrderItemsPanelProps> = ({ order, onShortItems }) => {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const router = useRouter();
  const dispatch = useAppDispatch();
  // Creating a dispatch needs the server (Design 2.10b, DQ3): the list says so once, the button says why in its label.
  const needsConnection = useNeedsConnectionV3();

  // State for fetched items (since getOrdersList doesn't include items)
  const [fetchedItems, setFetchedItems] = useState<OrderItem[] | null>(null);
  const [isLoadingItems, setIsLoadingItems] = useState(false);
  const [fullOrder, setFullOrder] = useState<Order | null>(null);
  // Why the lines could not be loaded. While it is set the panel does not ask
  // again by itself: a request that fails would otherwise be repeated without
  // end for as long as the card stays open.
  const [loadError, setLoadError] = useState<string | null>(null);

  // Use fetched items if available, otherwise fall back to order.items
  const displayItems = fetchedItems ?? order.items ?? [];

  // Check if order can be converted to dispatch (use fullOrder if fetched)
  const canDispatch = useMemo(() => {
    const orderToCheck = fullOrder ?? order;
    return canConvertToDispatch(orderToCheck);
  }, [order, fullOrder]);

  // The card keys this panel by the order's id, time and counts, so a changed order (an edit, a refresh of the list)
  // mounts it afresh and its items load again.

  // The order whose load may still report back. The fetch effect below re-runs when its own loading flag turns
  // on, so its cleanup cannot be the cancellation flag; this one is cleared only on unmount or an order change
  // (CG-30). Declared before the fetch effect so it is set when that effect first runs.
  const liveOrderId = useRef<typeof order.id | null>(null);
  useEffect(() => {
    liveOrderId.current = order.id;
    return () => {
      liveOrderId.current = null;
    };
  }, [order.id]);

  // Fetch full order details when open (if items not already loaded)
  useEffect(() => {
    if (!fetchedItems && !isLoadingItems && !loadError) {
      const requestedId = order.id;
      const isLive = () => liveOrderId.current === requestedId;
      const fetchOrderDetails = async () => {
        setIsLoadingItems(true);
        try {
          const result = await OrderService.getOrderWithItems(requestedId);
          if (!isLive()) return;
          if (result.success && result.data) {
            const loaded = result.data.items ?? [];
            setFetchedItems(loaded);
            setFullOrder(result.data);
            onShortItems?.(requestedId, loaded.filter(line => !hasEnoughStock(line)).length);
          } else {
            // The service's message is already in the app's language.
            setLoadError(result.message || translate('lists.orderGroup.loadFailed'));
          }
        } catch (error) {
          if (!isLive()) return;
          logger.warn('Order lines did not load', error);
          setLoadError(translate('lists.orderGroup.loadFailed'));
        } finally {
          if (isLive()) setIsLoadingItems(false);
        }
      };
      void fetchOrderDetails();
    }
  }, [fetchedItems, isLoadingItems, loadError, order.id, onShortItems]);

  const handleRetryLoad = useCallback(() => setLoadError(null), []);

  // Set by the first tap on Generate Dispatch until this screen is in front again: a second tap before the form's
  // first step has opened would fill the form once more and open step 1 a second time.
  const isOpening = useRef(false);
  useFocusEffect(
    useCallback(() => {
      isOpening.current = false;
    }, [])
  );

  // Another dispatch form that is still open (maybe hidden under other screens) is told about before anything is
  // filled in: filling the form first would swap the open form's data. True when the visit was turned away.
  const refusedByOpenForm = useCallback((): boolean => {
    const blocker = openDispatchFormBlocking();
    if (!blocker) return false;
    showOpenDispatchFormRefusal(blocker);
    return true;
  }, []);

  // Fill the dispatch form from the order and open its first step, once per visit to this screen.
  const openDispatchForm = useCallback(
    (header: ConvertedDispatchData['header'], items: ConvertedDispatchData['items'], orderLots: ConvertedDispatchData['orderLots']) => {
      if (isOpening.current) return;
      if (refusedByOpenForm()) return;
      // The 2-hour record limit (WH-576).
      if (refuseAtLimit()) return;
      isOpening.current = true;
      dispatch(loadFromOrder({
        header,
        items,
        orderLots,
        source_order_id: order.id,
      }));
      router.push('/dispatch-form/step1');
    },
    [dispatch, order.id, refusedByOpenForm, router]
  );

  // Handle Generate Dispatch button press
  const handleGenerateDispatch = useCallback(() => {
    if (isOpening.current) return;
    const orderToDispatch = fullOrder ?? order;

    if (!canDispatch) {
      showAlert(
        translate('lists.orderGroup.cannotDispatchTitle'),
        translate('lists.orderGroup.cannotDispatchMessage'),
        [{ text: translate('common.ok') }]
      );
      return;
    }

    if (refusedByOpenForm()) return;

    // Convert order to dispatch data (use fullOrder which has items)
    const converted = convertOrderToDispatchData(orderToDispatch);
    const { items, orderLots, skippedItems } = converted;
    // Wave B (D5): the order as it was read with its lines. The server refuses the create when the order changed since.
    // Only an order read in full has it (the row of the list does not carry the same `updated_at`).
    const header: ConvertedDispatchData['header'] = fullOrder?.updated_at
      ? { ...converted.header, source_order_updated_at: fullOrder.updated_at }
      : converted.header;

    // Show warning if some items were skipped
    if (skippedItems.length > 0) {
      const skippedNames = skippedItems
        .map(s => translate('lists.orderGroup.skippedLine', { item: s.item.grn_item?.name ?? translate('lists.orderGroup.unknownItem'), reason: s.reason }))
        .join('\n');

      showAlert(
        translate('lists.orderGroup.skippedTitle'),
        translate('lists.orderGroup.skippedMessage', { items: skippedNames, itemCount: formatCount(items.length, 'item') }),
        [
          { text: translate('common.cancel'), style: 'cancel' },
          {
            text: translate('lists.dispatch.create'),
            onPress: () => openDispatchForm(header, items, orderLots),
          },
        ]
      );
    } else {
      // No skipped items, proceed directly
      openDispatchForm(header, items, orderLots);
    }
  }, [order, fullOrder, canDispatch, refusedByOpenForm, openDispatchForm]);

  // Navigate to order details for editing
  const handleEditOrder = useCallback(() => {
    router.push(`/orders/${order.customer_id}`);
  }, [order.customer_id, router]);

  const customerName = order.customer?.name ?? translate('lists.orderGroup.unknownCustomer');

  return (
    <View style={styles.expandedContent} testID={`order-items-${order.id}`}>
      {/* Order Items Section */}
      {isLoadingItems ? (
        <View style={styles.loadingContainer} accessibilityRole="progressbar" accessibilityLabel={translate('lists.orderGroup.loadingItems')}>
          <ActivityIndicator size="small" color={t.brand.tint} />
          <Text style={styles.loadingText}>{translate('lists.orderGroup.loadingItemsText')}</Text>
        </View>
      ) : loadError && displayItems.length === 0 ? (
        <View style={styles.emptyItemsContainer}>
          <Icon name="alert-circle-outline" size={iconSize.xl} color={t.status.negative.text} />
          <Text style={styles.loadErrorText} accessibilityRole="alert">{loadError}</Text>
          <Pressable
            style={({ pressed }) => [styles.retryButton, pressed && styles.editButtonPressed]}
            onPress={handleRetryLoad}
            accessibilityRole="button"
            accessibilityLabel={translate('lists.orderGroup.retryLabel')}
          >
            <Icon name="refresh" size={iconSize.md} color={t.text.primary} />
            <Text style={styles.editButtonText}>{translate('common.retry')}</Text>
          </Pressable>
        </View>
      ) : displayItems.length > 0 ? (
        <View style={styles.tablePanel}>
          <OrderItemsTable items={displayItems.slice(0, MAX_LINES)} testID={`order-lines-${order.id}`} />
          {/* More items indicator */}
          {displayItems.length > MAX_LINES && (
            <View style={styles.moreItemsRow}>
              <Text style={styles.moreItemsText}>
                {translate('lists.orderGroup.moreItems', { count: displayItems.length - MAX_LINES })}
              </Text>
            </View>
          )}
        </View>
      ) : (
        <View style={styles.emptyItemsContainer}>
          <Icon name="package-variant-closed" size={iconSize.xl} color={t.icon.secondary} />
          <Text style={styles.noItemsText}>{translate('lists.orderGroup.noItems')}</Text>
        </View>
      )}

      {/* Footer Info - Fiori Key-Value style */}
      {order.updated_at && (
        <View style={styles.footerInfo}>
          <View style={styles.keyValueRow}>
            <Text style={styles.keyLabel}>{translate('lists.orderGroup.lastUpdated')}</Text>
            <Text style={styles.valueText}>
              {order.updated_by_display_name
                ? translate('lists.orderGroup.updatedBy', { time: formatRelativeTime(order.updated_at), name: order.updated_by_display_name })
                : formatRelativeTime(order.updated_at)}
            </Text>
          </View>
        </View>
      )}

      {/* Action Buttons - Fiori Toolbar */}
      <View style={styles.actionsRow}>
        <Pressable
          style={({ pressed }) => [styles.editButton, pressed && styles.editButtonPressed]}
          onPress={handleEditOrder}
          accessibilityRole="button"
          accessibilityLabel={translate('lists.orderGroup.editLabel', { customer: customerName })}
        >
          <Icon name="pencil-outline" size={iconSize.md} color={t.text.primary} />
          <Text style={styles.editButtonText}>{translate('common.edit')}</Text>
        </Pressable>

        <Pressable
          testID={`queue-card-dispatch-${order.id}`}
          style={({ pressed }) => [
            styles.dispatchButton,
            pressed && styles.dispatchButtonPressed,
            (!canDispatch || needsConnection) && styles.disabled,
          ]}
          onPress={handleGenerateDispatch}
          disabled={!canDispatch || needsConnection}
          accessibilityRole="button"
          accessibilityLabel={needsConnection ? needsConnectionLabel(translate('lists.dispatch.create')) : translate('lists.dispatch.create')}
          accessibilityHint={canDispatch ? undefined : translate('lists.orderGroup.noStockHint')}
          accessibilityState={{ disabled: !canDispatch || needsConnection }}
        >
          <Icon name="truck-delivery-outline" size={iconSize.md} color={t.brand.onFill} />
          <Text style={styles.dispatchButtonText}>{translate('lists.dispatch.create')}</Text>
        </Pressable>
      </View>
      {!canDispatch && !isLoadingItems && (
        <Text style={styles.helperText}>
          {translate('lists.orderGroup.noStockText')}
        </Text>
      )}
    </View>
  );
};

// ============================================================================
// MEMOIZATION
// ============================================================================

const areEqual = (prev: OrderItemsPanelProps, next: OrderItemsPanelProps): boolean => (
  prev.order.id === next.order.id &&
  prev.order.customer_id === next.order.customer_id &&
  prev.order.customer?.name === next.order.customer?.name &&
  prev.order.item_count === next.order.item_count &&
  prev.order.quantity_sum === next.order.quantity_sum &&
  prev.order.updated_at === next.order.updated_at &&
  prev.order.updated_by_display_name === next.order.updated_by_display_name &&
  prev.onShortItems === next.onShortItems
);

export const OrderItemsPanel = React.memo(OrderItemsPanelContent, areEqual);

// ============================================================================
// STYLES - tokens only (style guide §13.6, §13.7)
// ============================================================================

const makeStyles = (t: ThemeTokens) => ({
  expandedContent: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.border.divider,
  },
  loadingContainer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingVertical: space.xxxl,
    gap: space.sm,
  },
  loadingText: {
    ...typography.subhead,
    color: t.text.secondary,
  },

  // The nested table's panel: the padding `nestedRowWidth` allows for (as on the GRN and Dispatch lists).
  tablePanel: {
    paddingHorizontal: space.md,
    paddingTop: space.xs,
    paddingBottom: space.xs,
  },
  // The compact read-only row of the items table (§13.7).
  lineCompact: {
    minHeight: 36,
    paddingVertical: space.sm,
  },
  stockCell: {
    flexDirection: 'row' as const,
    justifyContent: 'flex-end' as const,
    alignItems: 'center' as const,
    gap: space.xxs,
  },
  stockLow: {
    color: t.status.critical.text,
    fontWeight: fontWeight.semibold,
  },
  moreItemsRow: {
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingVertical: space.md,
  },
  moreItemsText: {
    ...typography.footnote,
    color: t.text.secondary,
  },
  emptyItemsContainer: {
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingVertical: space.xxxl,
    gap: space.sm,
  },
  noItemsText: {
    ...typography.subhead,
    color: t.text.secondary,
  },
  loadErrorText: {
    ...typography.subhead,
    color: t.status.negative.text,
    textAlign: 'center' as const,
    paddingHorizontal: layout.marginCompact,
  },
  retryButton: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    minHeight: touchTarget,
    paddingHorizontal: space.xl,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: t.border.button,
    gap: space.s6,
  },

  // Key-value footer
  footerInfo: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  keyValueRow: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'center' as const,
    flexWrap: 'wrap' as const,
    gap: space.sm,
  },
  keyLabel: {
    ...typography.footnote,
    color: t.text.secondary,
  },
  valueText: {
    ...typography.footnote,
    color: t.text.primary,
  },

  // Actions
  actionsRow: {
    flexDirection: 'row' as const,
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  editButton: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    minHeight: touchTarget,
    paddingHorizontal: space.xl,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: t.border.button,
    gap: space.s6,
  },
  editButtonPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  editButtonText: {
    ...typography.callout,
    fontWeight: fontWeight.semibold,
    color: t.text.primary,
  },
  dispatchButton: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    minHeight: touchTarget,
    paddingHorizontal: space.lg,
    borderRadius: radius.button,
    gap: space.s6,
    backgroundColor: t.brand.fill,
  },
  dispatchButtonPressed: {
    backgroundColor: t.brand.fillPressed,
  },
  dispatchButtonText: {
    ...typography.callout,
    fontWeight: fontWeight.semibold,
    color: t.brand.onFill,
  },
  disabled: {
    opacity: t.interaction.disabledOpacity,
  },
  helperText: {
    ...typography.footnote,
    color: t.text.secondary,
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
});

export default OrderItemsPanel;
