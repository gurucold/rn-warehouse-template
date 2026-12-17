import { getSessionGeneration } from '@/config/sessionLifecycle';
import { mergeRefreshedOrders, refreshLimit } from '@/features/orders/refreshWindow';
import { createLogger } from '@/utils/logger';
import { useOrderLiveUpdates } from '@/hooks/useOrderLiveUpdates';
/**
 * OrderFlashList - FlashList Implementation (2025 Best Practices)
 *
 * IMPORTANT: This component is built from scratch following FlashList best practices.
 * Do NOT copy patterns from OrderListFiori.tsx or OrderListMobile.tsx.
 *
 * Key optimizations:
 * - Stable keyExtractor (not inline)
 * - getItemType for section discrimination
 * - Memoized renderItem callback
 * - extraData for external state dependencies
 * - No inline functions in renderItem
 * - FlashList v2 handles item sizing automatically
 *
 * Styling follows docs/STYLE_GUIDE.md (list report, §13.6 and §14.1).
 *
 * @module lists/OrderFlashList
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { View, Text, RefreshControl } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { ActivityIndicator } from 'react-native-paper';
import { router } from 'expo-router';
import { useFocusEffect } from 'expo-router';
import { ListSkeleton } from '@/components/skeletons';
import { ListEmptyState } from '@/components/list/ListEmptyState';
import {
  FacilityContactBlock,
  noCustomerContactSubtitle,
  useFacilityContact,
} from '@/features/facility-contact/FacilityContactBlock';
import { ErrorStateView } from '@/components/ErrorBoundary';
import { formatCount, formatNumber, formatTime } from '@/utils/formatters';
import { t as translate } from '@/i18n';
import { CustomerSearchBottomSheet, type CustomerSearchBottomSheetRef } from '@/components/CustomerSearchBottomSheet';
import { SheetScreen } from '@/components/common/sheetBehind';
import { OrderBusinessSheet } from '@/components/OrderBusinessSheet';
import RecentDispatchedOrdersSection from '@/components/RecentDispatchedOrdersSection';

// Types and utilities
import {
  flattenSections,
  getItemType,
  DEFAULT_LIST_CONFIG,
} from './types';
import type { FlattenedItem, SectionData } from './types';
import { createOrderAction } from './createOrderAction';

// Services
import { OrderService } from '@/services/order-service';
import { PAGINATION } from '@/config/cacheConfig';
import type { Order, OrderFilters } from '@/types/order.types';

// Search and filters
import { ORDER_FILTERS } from '@/features/filters/configs';
import { useListFilters } from '@/features/filters/useListFilters';
import { FilteredListHeader, filteredEmptyProps } from '@/features/filters/components/FilteredListHeader';
import { ListTitleRow } from '@/features/filters/components/ListTitleRow';
import { ScrollAwayHeader } from '@/features/filters/components/ScrollAwayHeader';
import { useHeaderScrollAway } from '@/features/filters/useHeaderScrollAway';
import { searchWords } from '@/features/filters/components/HighlightedText';

// Components
import { MemoizedOrderItem } from '@/components/list-items';

// State
import { useRoleBasedAccess } from '@/hooks/useRoleBasedAccess';

// Theme
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, radius, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';

import { Fab, FAB_CLEARANCE } from '@/components/ui/Fab';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LastUpdatedLine, LoadMoreErrorFooter, StaleListStrip } from './ListLoadErrors';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { ListNeedsConnection, useListNeedsConnection } from './ListNeedsConnection';
import { useKeyboardCoverLift } from '@/hooks/useKeyboardCoverLift';
import { useReloadWhenVerified } from '@/hooks/useReloadWhenVerified';

const logger = createLogger('OrderList');
// ============================================================================
// TYPES
// ============================================================================

export interface OrderFlashListProps {
  /** Optional customer ID to filter orders */
  customerId?: string;
  /** Custom press handler (overrides default navigation) */
  onItemPress?: (order: Order) => void;
  /** Drawn under the search field, above the list (the GST strip). */
  belowSearch?: React.ReactNode;
  /**
   * The screen does not yet know what goes under the search field (WH-497): the title, search and create button show,
   * the list loads, and the skeleton stands under the search, so nothing drawn moves when the answer arrives.
   */
  held?: boolean;
  /** The first load has answered. */
  onFirstAnswer?: () => void;
}

// ============================================================================
// SECTION HEADER COMPONENT (Memoized)
// ============================================================================

interface SectionHeaderProps {
  title: string;
  count: number;
  /** More pages still to load: the count is a lower bound ("20+"), not the section's size (owner, 2026-10-17). */
  more?: boolean;
  /** Offline: when the rows were loaded, shown under the heading (§14.9; owner, 2026-10-17). */
  updatedAt?: number;
}

// Section header: the shared ui/SectionHeader (style guide §13.6; owner, 2026-10-17), with "20+" while more pages
// remain to load, so the count is never read as the section's size.
const OrderSectionHeader = React.memo<SectionHeaderProps>(({ title, count, more = false, updatedAt }) => (
  <>
    <SectionHeader
      title={title}
      count={count}
      countText={more ? translate('lists.section.countMore', { count: formatNumber(count) }) : formatNumber(count)}
      countLabel={more ? translate('lists.section.moreThan', { count: formatNumber(count) }) : formatCount(count, 'order')}
    />
    {updatedAt !== undefined ? <LastUpdatedLine at={updatedAt} withDate testID="orders-last-updated" /> : null}
  </>
));

OrderSectionHeader.displayName = 'OrderSectionHeader';

// ============================================================================
// MAIN COMPONENT
// ============================================================================

const OrderFlashListOnline: React.FC<OrderFlashListProps> = ({
  customerId,
  onItemPress,
  belowSearch,
  held = false,
  onFirstAnswer,
}) => {
  const fetchInProgressRef = useRef(false);
  const liveRefreshPendingRef = useRef(false);

  // Customer search bottom sheet ref
  const customerSearchRef = useRef<CustomerSearchBottomSheetRef>(null);

  // Theme
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();

  // Who is signed in, and the customers linked to a customer account
  const { role, assignedCustomerIds = [], canManageOrders, isCustomerAccount } = useRoleBasedAccess();
  const noLinkedCustomer = Boolean(isCustomerAccount) && !customerId && assignedCustomerIds.length === 0;
  // Administrator, supervisor and staff: each card opens its items, and "Recently dispatched" and the count badge show
  // (WH-439). A customer account keeps the plain list.
  const warehouse = canManageOrders;
  // Open cards, by order id
  const [expandedOrders, setExpandedOrders] = useState<Set<string>>(new Set());
  // The open orders as the server counts them (all pages), not only the cards loaded so far.
  const [totalCount, setTotalCount] = useState<number | null>(null);
  // "Recently dispatched" is read again on a pull to refresh, and quietly on a return to the screen (a dispatch made
  // from an order while this list was behind another screen must show without a pull).
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [returnTrigger, setReturnTrigger] = useState(0);
  // The business chooser of a customer account that has not exactly one business
  const [businessSheetOpen, setBusinessSheetOpen] = useState(false);

  // List state
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshTimestamp, setRefreshTimestamp] = useState(() => Date.now());
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // E3 Fix: Track mounted state to prevent state updates after unmount
  const isMountedRef = useRef(true);

  // E7 Fix: Track request ID to discard stale pagination responses
  const requestIdRef = useRef(0);

  // Rows received from the server so far; the next page starts here.
  const loadedCountRef = useRef(0);

  // Search; the list always asks for orders with items
  const filters = useListFilters(ORDER_FILTERS);
  const searchText = filters.request.search;
  const words = useMemo(() => searchWords(searchText), [searchText]);
  // The first answer has arrived: later loads keep the rows on screen.
  const [hasLoaded, setHasLoaded] = useState(false);
  useEffect(() => {
    if (hasLoaded) onFirstAnswer?.();
  }, [hasLoaded, onFirstAnswer]);
  // The next page failed: the list's last row offers "Try again".
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  // The rows came from the phone copy: the status bar tells their time.
  const [fromPhoneCopy, setFromPhoneCopy] = useState(false);

  // ============================================================================
  // DATA FETCHING
  // ============================================================================

  const buildFilters = useCallback((): OrderFilters => {
    const params: OrderFilters = { has_items: true };
    if (customerId) params.customer_id = customerId;
    if (searchText) params.search = searchText;
    return params;
  }, [customerId, searchText]);

  // isSilent = true → fetch data without showing RefreshControl spinner.
  // Used by useFocusEffect to avoid contentOffset.y = -60 gap from RefreshControl.
  const fetchOrders = useCallback(async (isRefresh = false, isSilent = false) => {
    if (noLinkedCustomer) {
      setError(null);
      setIsLoading(false);
      setIsRefreshing(false);
      setIsLoadingMore(false);
      setHasLoaded(true);
      return;
    }
    if (fetchInProgressRef.current) {
      // Run again when the request in flight ends, with the filters in effect then:
      // a live update, or a search or filter the user changed meanwhile.
      liveRefreshPendingRef.current = true;
      return;
    }
    fetchInProgressRef.current = true;
    const sessionGeneration = getSessionGeneration();

    // E7 Fix: Increment request ID to track this request
    const currentRequestId = ++requestIdRef.current;

    try {
      if (isRefresh && !isSilent) {
        setIsRefreshing(true);
      } else if (!isRefresh) {
        setIsLoading(true);
      }
      // isSilent: no loading indicator — data refreshes quietly in background
      // A retry does not make retained data current. Clear the warning only
      // after a successful response replaces the displayed orders.

      // Reload every row already shown so live updates keep the window current, up to the 200 rows the server gives a page.
      const loadedBefore = loadedCountRef.current;
      const asked = refreshLimit(loadedBefore);
      const result = await OrderService.getOrdersList({
        ...buildFilters(),
        offset: 0,
        limit: asked,
      });
      if (sessionGeneration !== getSessionGeneration()) return;

      // E3 Fix: Skip state updates if component unmounted during fetch
      if (!isMountedRef.current) {
        return;
      }

      // E7 Fix: Discard stale response if a newer request was made
      if (currentRequestId !== requestIdRef.current) {
        logger.debug('Discarding stale response');
        return;
      }

      if (result.success && result.data) {
        setFromPhoneCopy(Boolean(result.source));
        // The server returns only orders with items; the check stays for an older server that ignores the request.
        const filteredOrders = result.data.filter((order: Order) => (order.item_count ?? order.total_items ?? 0) > 0);
        // Beyond 200 shown rows the refresh reloads the first 200 only: the rows after them are kept, merged by id.
        loadedCountRef.current = loadedBefore > asked ? Math.max(loadedBefore, result.data.length) : result.data.length;
        setOrders((current) => mergeRefreshedOrders(current, filteredOrders, loadedBefore, asked));
        setError(null);
        setRefreshTimestamp(Date.now());
        setLoadMoreFailed(false);
        setHasMore(result.metadata?.has_more ?? false);
        if (typeof result.metadata?.total_count === 'number') setTotalCount(result.metadata.total_count);
      } else {
        setError(result.message || 'Failed to load orders');
      }
    } catch (err: unknown) {
      // E3 Fix: Skip state updates if component unmounted
      if (!isMountedRef.current) {
        return;
      }
      // Development only, and through the redacting logger: the text is the server's and can name a table, a function or the facility's address.
      logger.warn('List did not load', err instanceof Error ? err.message : err);
      const errorMessage = err instanceof Error ? err.message : 'Failed to load orders';
      setError(errorMessage);
    } finally {
      fetchInProgressRef.current = false;
      if (liveRefreshPendingRef.current && isMountedRef.current && sessionGeneration === getSessionGeneration()) {
        liveRefreshPendingRef.current = false;
        void fetchOrdersRef.current(true, true);
      }
      // E3 Fix: Only update state if still mounted
      if (isMountedRef.current) {
        setHasLoaded(true);
        setIsLoading(false);
        setIsRefreshing(false);
        setIsLoadingMore(false);
      }
    }
  }, [buildFilters, noLinkedCustomer]);
  // The newest fetch, for a rerun queued while an older one was in flight.
  const fetchOrdersRef = useRef(fetchOrders);
  useEffect(() => {
    fetchOrdersRef.current = fetchOrders;
  }, [fetchOrders]);

  // Next page, appended. Shares the in-flight guard and request id with refreshes,
  // so a refresh that starts later wins and a stale page is discarded.
  const handleLoadMore = useCallback(async () => {
    if (noLinkedCustomer || !hasMore || isLoading || isLoadingMore || fetchInProgressRef.current) return;
    fetchInProgressRef.current = true;
    const sessionGeneration = getSessionGeneration();
    const currentRequestId = ++requestIdRef.current;
    const offset = loadedCountRef.current;
    setIsLoadingMore(true);
    setLoadMoreFailed(false);
    try {
      const result = await OrderService.getOrdersList({
        ...buildFilters(),
        offset,
        limit: PAGINATION.DEFAULT_LIMIT,
      });
      if (sessionGeneration !== getSessionGeneration()) return;
      if (!isMountedRef.current || currentRequestId !== requestIdRef.current) return;
      // The next page would come from another source than the first: ask for the first page again.
      if (result.copyRestart) {
        loadedCountRef.current = 0;
        liveRefreshPendingRef.current = true;
        return;
      }
      if (result.success && result.data) {
        const page = result.data;
        loadedCountRef.current = offset + page.length;
        setOrders(prev => {
          const seen = new Set(prev.map(order => order.id));
          const fresh = page.filter((order: Order) => {
            if (seen.has(order.id)) return false;
            return (order.item_count ?? order.total_items ?? 0) > 0;
          });
          return fresh.length > 0 ? [...prev, ...fresh] : prev;
        });
        setHasMore(result.metadata?.has_more ?? false);
        if (typeof result.metadata?.total_count === 'number') setTotalCount(result.metadata.total_count);
      } else {
        setLoadMoreFailed(true);
      }
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      // Development only, and through the redacting logger: the text is the server's and can name a table, a function or the facility's address.
      logger.warn('Next page did not load', err instanceof Error ? err.message : err);
      setLoadMoreFailed(true);
    } finally {
      fetchInProgressRef.current = false;
      if (isMountedRef.current) setIsLoadingMore(false);
      if (liveRefreshPendingRef.current && isMountedRef.current && sessionGeneration === getSessionGeneration()) {
        liveRefreshPendingRef.current = false;
        void fetchOrdersRef.current(true, true);
      }
    }
  }, [noLinkedCustomer, hasMore, isLoading, isLoadingMore, buildFilters]);

  // E3 Fix: Cleanup on unmount to prevent state updates after unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // The list owns the refresh on a return to the screen (below), so the live updates
  // hook only re-reads on a 15 s timer while the screen is shown.
  useOrderLiveUpdates(() => fetchOrders(true, true), !noLinkedCustomer, { refreshOnFocus: false });

  // One owner for loading. The list is mounted by its screen, so it starts focused;
  // a blur says otherwise.
  const screenFocusedRef = useRef(true);
  const blurredRef = useRef(false);
  const changedWhileHiddenRef = useRef(false);

  // First load, and a new first page whenever the customer, search or filter changes.
  // While the screen is hidden (e.g. on the Sort and filter page) the change waits
  // for the return, which loads it.
  useEffect(() => {
    loadedCountRef.current = 0;
    if (noLinkedCustomer) return;
    if (!screenFocusedRef.current) {
      changedWhileHiddenRef.current = true;
      return;
    }
    void fetchOrders();
    // fetchOrders changes only with the customer and the search, which are listed
  }, [customerId, searchText, fetchOrders, noLinkedCustomer]);

  // A real return to the screen (after a blur, e.g. back from editing an order)
  // loads once; a revisit refreshes silently: no RefreshControl pushing content down by ~60px.
  // The callback never changes identity: expo-router reruns a focus effect whose
  // callback changes while the screen is focused, which loaded every filter twice.
  useFocusEffect(
    useCallback(() => {
      screenFocusedRef.current = true;
      if (blurredRef.current) {
        blurredRef.current = false;
        setReturnTrigger(prev => prev + 1);
        // A return folds the open cards; only when any is open, to avoid a spurious render.
        setExpandedOrders(prev => (prev.size > 0 ? new Set() : prev));
        // Filters applied while away load a new first page, like an inline change;
        // a revisit with the same request refreshes the loaded rows silently.
        if (!noLinkedCustomer) {
          if (changedWhileHiddenRef.current) {
            changedWhileHiddenRef.current = false;
            void fetchOrdersRef.current();
          } else {
            void fetchOrdersRef.current(true, true);
          }
        }
      }
      return () => {
        screenFocusedRef.current = false;
        blurredRef.current = true;
      };
    }, [noLinkedCustomer])
  );

  // ============================================================================
  // STABLE CALLBACKS (defined outside renderItem)
  // ============================================================================

  const handleRefresh = useCallback(() => {
    if (noLinkedCustomer) return;
    void fetchOrders(true);
    // Also read "Recently dispatched" again
    setRefreshTrigger(prev => prev + 1);
  }, [fetchOrders, noLinkedCustomer]);

  const handleToggleExpand = useCallback((orderId: string) => {
    setExpandedOrders(prev => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  }, []);

  // The items of an opened card are live: when their short count differs from the card's, the card's line follows
  // them, in place and without reloading the list (WH-440).
  const handleShortItems = useCallback((orderId: string, count: number) => {
    setOrders(prev =>
      prev.some(order => order.id === orderId && (order as { short_items?: number | null }).short_items !== count)
        ? prev.map(order => (order.id === orderId ? { ...order, short_items: count } : order))
        : prev
    );
  }, []);

  const handleOrderPress = useCallback((order: Order) => {
    if (onItemPress) {
      onItemPress(order);
    } else {
      // Navigate to customer order screen using customer_id, not order.id
      // The route /orders/[customerId] expects a customer ID to get/create their order
      router.push(`/orders/${order.customer_id}`);
    }
  }, [onItemPress]);

  // Create order: the staff search, the account's one business, or its chooser
  // (createOrderAction). It never depends on the orders already in the list.
  const handleAddOrder = useCallback(() => {
    const action = createOrderAction({ role, explicitCustomerId: customerId, assignedCustomerIds });
    if (action.kind === 'open') router.push(`/orders/${action.customerId}`);
    else if (action.kind === 'choose') setBusinessSheetOpen(true);
    else customerSearchRef.current?.open();
  }, [role, customerId, assignedCustomerIds]);

  // Handle customer selection - navigate to order screen
  const handleCustomerSelect = useCallback((customer: { id: string; name: string }) => {
    customerSearchRef.current?.close();
    router.push(`/orders/${customer.id}`);
  }, []);

  const closeBusinessSheet = useCallback(() => {
    setBusinessSheetOpen(false);
  }, []);

  // A business was chosen: close the sheet, then open that business's order.
  // The order route makes the open order when there is none yet.
  const handleBusinessPick = useCallback((business: { id: string }) => {
    setBusinessSheetOpen(false);
    router.push(`/orders/${business.id}`);
  }, []);

  // ============================================================================
  // FLATTENED DATA (for FlashList)
  // ============================================================================

  // The orders the list shows. The server also sends fulfilled (dispatched) orders, which stay in the database for
  // the audit trail but are not listed; an order exists only while it has a line. The empty state is decided on
  // this list, not on the rows received: a facility with only fulfilled orders shows "No orders yet".
  const activeOrders = useMemo(
    () => orders.filter(order => (order.status ?? '').toUpperCase() !== 'DISPATCHED' && (order.item_count ?? order.total_items ?? 0) > 0),
    [orders]
  );

  const flattenedData = useMemo((): FlattenedItem<Order>[] => {
    if (activeOrders.length === 0) return [];
    // Warehouse roles: the cards alone. A customer account: one section, "Active orders".
    if (warehouse) return activeOrders.map(order => ({ type: 'card', data: order, key: order.id }));
    const sections: SectionData<Order>[] = [{ title: translate('lists.order.activeSection'), data: activeOrders }];
    return flattenSections(sections, (order) => order.id);
  }, [activeOrders, warehouse]);

  // ============================================================================
  // FLASHLIST KEY EXTRACTOR (stable, not inline)
  // ============================================================================

  // Stable key — refreshTimestamp is in extraData, not here, so FlashList re-renders
  // items without treating them as brand-new (which caused full remount → layout gap)
  const keyExtractor = useCallback((item: FlattenedItem<Order>) => item.key, []);

  // ============================================================================
  // FLASHLIST RENDER ITEM (memoized, no inline functions)
  // ============================================================================

  // Offline with no failed refresh: the first heading says when the cards were loaded. A failed refresh says it in
  // its strip instead.
  const isOffline = useIsOffline();
  // While the keyboard is up the list area ends at its top (WH-261), so the no-match state is centred above it.
  const { ref: listAreaRef, lift: keyboardLift, keyboardShown, onLayout: measureKeyboardLift } = useKeyboardCoverLift();
  // Rows of the phone copy have no time line of their own: the status bar's time is the only one (Design 2.10b).
  const offlineUpdatedAt = isOffline && !error && !fromPhoneCopy ? refreshTimestamp : undefined;

  const renderItem = useCallback(({ item, index }: { item: FlattenedItem<Order>; index: number }) => {
    if (item.type === 'header') {
      return (
        <OrderSectionHeader
          title={item.title}
          count={item.count}
          more={hasMore}
          updatedAt={index === 0 ? offlineUpdatedAt : undefined}
        />
      );
    }

    return (
      <MemoizedOrderItem
        order={item.data}
        onPress={handleOrderPress}
        words={words}
        onToggleExpand={warehouse ? handleToggleExpand : undefined}
        onShortItems={warehouse ? handleShortItems : undefined}
        expanded={warehouse && expandedOrders.has(item.data.id)}
      />
    );
  }, [handleOrderPress, words, hasMore, offlineUpdatedAt, warehouse, handleToggleExpand, handleShortItems, expandedOrders]);

  // Warehouse roles: the offline line above the cards, "Recently dispatched" below them, so open work comes first
  // (WH-497). Elements, not components: the offline line and the page footer come and go without remounting the
  // section (a remount reloads it, and offline that load fails).
  const offlineLine = useMemo(
    () => (offlineUpdatedAt !== undefined ? <LastUpdatedLine at={offlineUpdatedAt} top withDate testID="orders-last-updated" /> : null),
    [offlineUpdatedAt]
  );
  const recentDispatched = useMemo(
    () => <RecentDispatchedOrdersSection refreshTrigger={refreshTrigger} quietRefreshTrigger={returnTrigger} limit={10} />,
    [refreshTrigger, returnTrigger]
  );

  // ============================================================================
  // LIST FOOTER
  // ============================================================================

  const onRetryLoadMore = useCallback(() => {
    void handleLoadMore();
  }, [handleLoadMore]);

  const ListFooter = useMemo(() => {
    if (loadMoreFailed && !isLoadingMore) {
      return (
        <LoadMoreErrorFooter
          message={translate('lists.order.loadMoreFailed')}
          retryLabel={translate('lists.order.retryMore')}
          onRetry={onRetryLoadMore}
          testID="orders-load-more-error"
        />
      );
    }
    if (!isLoadingMore) return null;
    return (
      <View style={styles.footerLoader} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={t.brand.tint} />
        <Text style={styles.footerLoaderText}>{translate('lists.order.loadingMore')}</Text>
      </View>
    );
  }, [isLoadingMore, loadMoreFailed, onRetryLoadMore, styles, t]);

  // ============================================================================
  // RENDER
  // ============================================================================

  // The open orders, as the server counts them (all pages): the badge beside the title (§13.5)
  const openCount = totalCount ?? activeOrders.length;
  const countBadge = (
    <View
      style={styles.countBadge}
      accessible
      accessibilityLabel={translate('lists.order.countLabel', { orders: formatCount(openCount, 'order') })}
      accessibilityActions={[{ name: 'refresh', label: translate('lists.refreshAction') }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'refresh') handleRefresh();
      }}
    >
      <Text style={styles.countText} maxFontSizeMultiplier={1.6}>{formatNumber(openCount)}</Text>
    </View>
  );

  // The empty and error states follow the list as shown, not the rows received (WH-439).
  const showsSkeleton = isLoading && (!hasLoaded || activeOrders.length === 0);
  const showsRows = !showsSkeleton && activeOrders.length > 0;
  const showsLoadError = !showsSkeleton && activeOrders.length === 0 && Boolean(error);
  useReloadWhenVerified(showsLoadError, handleRefresh);
  // Over the cards the header scrolls away; while a search or filter loads it stays (WH-441).
  const scrollAway = useHeaderScrollAway({ listShown: !held && showsRows, busy: isLoading });

  // The header and search field are shown in every state, so the search can always be changed or cleared.
  const header = (
    <FilteredListHeader
      title={translate('lists.order.title')}
      config={ORDER_FILTERS}
      filters={filters}
      loading={isLoading}
      onRefresh={handleRefresh}
      actions={warehouse ? countBadge : undefined}
      onSearchInUseChange={scrollAway.onSearchInUseChange}
    />
  );
  // Under the header, in view while it is away: the GST strip, and a failed refresh of the orders on screen.
  const between = held ? null : (
    <>
      {belowSearch}
      {/* A refresh failed: the orders loaded before stay, with Try again (§13.9) */}
      {showsRows && error ? (
        <StaleListStrip
          title={translate('lists.order.staleTitle')}
          text={translate('lists.order.staleText', { time: formatTime(new Date(refreshTimestamp)) })}
          retryLabel={translate('lists.order.retryRefresh')}
          onRetry={handleRefresh}
          retrying={isRefreshing}
          testID="orders-stale-strip"
        />
      ) : null}
    </>
  );

  let content: React.ReactNode;
  if (showsSkeleton) {
    // First load, or a new first page with no rows on screen: skeleton, never an empty or no-match state while the answer is pending.
    // Later loads keep the rows on screen while the new ones arrive.
    content = <ListSkeleton count={5} metricsCount={3} />;
  } else if (showsRows) {
    content = (
      <>
        {/* FlashList - The key to performance */}
        <View style={styles.listWrapper}>
          <FlashList
            data={flattenedData}
            renderItem={renderItem}
            keyExtractor={keyExtractor}
            getItemType={getItemType}
            extraData={{ handleOrderPress, words, hasMore, offlineUpdatedAt, expandedOrders, warehouse }}
            ListHeaderComponent={warehouse ? offlineLine : undefined}
            // While the header lies over the cards they start that much lower inside, so none moves.
            contentContainerStyle={scrollAway.inset > 0 ? [styles.listContent, { paddingTop: scrollAway.inset }] : styles.listContent}
            onScroll={scrollAway.onScroll}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
            refreshControl={
              <RefreshControl
                refreshing={isRefreshing}
                onRefresh={handleRefresh}
                colors={[t.brand.tint]}
                tintColor={t.brand.tint}
                progressBackgroundColor={t.surface.card}
                progressViewOffset={scrollAway.inset}
              />
            }
            ListFooterComponent={warehouse ? <>{ListFooter}{recentDispatched}</> : ListFooter}
            onEndReached={onRetryLoadMore}
            onEndReachedThreshold={DEFAULT_LIST_CONFIG.onEndReachedThreshold}
            showsVerticalScrollIndicator={false}
          />
        </View>
      </>
    );
  } else if (showsLoadError) {
    content = (
      <ErrorStateView
        presentation="inline"
        title={translate('lists.order.loadFailedTitle')}
        message={translate('common.checkConnection')}
        onRetry={handleRefresh}
      />
    );
  } else {
    content = (
      <>
        {/* Recently dispatched orders stay in view when there is no open order */}
        {warehouse ? <>{offlineLine}{recentDispatched}</> : null}
        <ListEmptyState
          {...filteredEmptyProps(filters, 'orders')}
          emptyIcon="clipboard-list-outline"
          emptyTitle={translate('lists.order.emptyTitle')}
          emptySubtitle={translate('lists.order.emptySubtitle')}
        />
      </>
    );
  }

  // Keep the bottom sheets outside the keyboard-lifted list container so opening or dismissing the
  // search keyboard never shrinks and re-expands their BottomSheet container mid-close (WH-444).
  return (
    <SheetScreen
      style={styles.container}
      overlays={
        <>
          {/* Customer Search Bottom Sheet */}
          <CustomerSearchBottomSheet
            ref={customerSearchRef}
            onSelect={handleCustomerSelect}
            title={translate('lists.order.selectCustomer')}
            includeInactive
          />

          {/* A customer account's own businesses, to pick the one to order for */}
          <OrderBusinessSheet visible={businessSheetOpen} onClose={closeBusinessSheet} onPick={handleBusinessPick} />
        </>
      }
    >
      <View ref={listAreaRef} onLayout={measureKeyboardLift} style={[styles.container, { marginBottom: keyboardLift }]}>
        <ScrollAwayHeader scrollAway={scrollAway} header={header} between={between} />
        {held ? <ListSkeleton count={5} metricsCount={3} /> : content}

        {/* Not while the keyboard is up: lifted with the list it would ride over the cards (WH-497) */}
        {keyboardShown || noLinkedCustomer ? null : <Fab label={translate('lists.order.create')} onPress={handleAddOrder} testID="orders-create" />}
      </View>
    </SheetScreen>
  );
};

// ============================================================================
// STYLES - tokens only (docs/STYLE_GUIDE.md)
// ============================================================================

const makeStyles = (t: ThemeTokens) => ({
  container: {
    flex: 1,
    backgroundColor: t.background.base,
  },
  // Critical message strip (§13.9)
  listWrapper: {
    flex: 1,
  },
  listContent: {
    // Room for the floating create button
    paddingBottom: FAB_CLEARANCE,
  },
  footerLoader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    padding: space.lg,
    gap: space.sm,
  },
  footerLoaderText: {
    ...typography.footnote,
    color: t.text.secondary,
  },
  // Plain count badge: brand.fill with brand.onFill (§13.5)
  countBadge: {
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    borderRadius: radius.pill,
    minWidth: 24,
    alignItems: 'center' as const,
    backgroundColor: t.brand.fill,
  },
  countText: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums' as const],
    color: t.brand.onFill,
  },
});

/** Offline the list is only its title row and the needs-a-connection state: nothing is fetched or kept (WH-381). */
const OrderFlashList: React.FC<OrderFlashListProps> = props => {
  const needsConnection = useListNeedsConnection();
  const { isCustomerAccount, assignedCustomerIds = [] } = useRoleBasedAccess();
  const noLinkedCustomer = Boolean(isCustomerAccount) && !props.customerId && assignedCustomerIds.length === 0;
  const { contact, facilityName } = useFacilityContact(!needsConnection && noLinkedCustomer);
  const styles = useThemedStyles(makeStyles);
  const { onFirstAnswer } = props;
  useEffect(() => {
    if (!needsConnection && noLinkedCustomer) onFirstAnswer?.();
  }, [needsConnection, noLinkedCustomer, onFirstAnswer]);
  if (needsConnection) {
    return <ListNeedsConnection title={translate('lists.order.title')} testID="orders-needs-connection" />;
  }
  if (noLinkedCustomer) {
    return (
      <View style={styles.container}>
        <ListTitleRow title={translate('lists.order.title')} />
        <ListEmptyState
          activeFilterCount={0}
          emptyIcon="account-off-outline"
          emptyTitle={translate('reports.shared.noCustomerLinked')}
          emptySubtitle={noCustomerContactSubtitle(contact, facilityName)}
          showCreateButton={false}
          testID="list-no-customer"
        >
          <FacilityContactBlock variant="noCustomer" />
        </ListEmptyState>
      </View>
    );
  }
  return <OrderFlashListOnline {...props} />;
};

export default OrderFlashList;
