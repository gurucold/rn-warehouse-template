import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Text, Pressable } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Stack } from 'expo-router';
import { DetailSkeleton } from '@/components/skeletons/DetailSkeleton';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { useAppSelector } from '@/store/hooks';
import { router } from 'expo-router';
import OrderManagement from '@/components/OrderManagement';
import { listRefreshAccessibility } from '@/components/lists/listRefreshAccessibility';
import ChangeLogBottomSheet from '@/components/ChangeLogBottomSheet';
import { ChangeLogService } from '@/services/change-log-service';
import type { ChangeLogEntry, ChangeLogAnalytics, CustomerSummary } from '@/types/order.types';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { headerBackOptions } from '@/components/ui/headerBackOptions';
import { headerRightOptions } from '@/components/ui/headerRightOptions';
import { iconSize, radius, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import { getOrderScreenCustomer } from '@/services/order-service';
import { needsConnectionLabel, useNeedsConnectionV3 } from '@/features/phone-copy/useNeedsConnection';
import { ServerOnlyScreen } from '@/features/phone-copy/components/ServerOnlyScreen';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { t as tr, formatIdentifier } from '@/i18n';
import { isWarehouseUser } from '@/config/roles';
import { getRolePermissions } from '@/config/permissions';

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function CustomerOrderScreenOnline() {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);

  const params = useLocalSearchParams<{
    customerId: string;
    openAddGrnId?: string;
    openAddGrnNo?: string;
  }>();
  const customerId = params.customerId;
  const addGrnId = firstParam(params.openAddGrnId);
  const addGrnNo = firstParam(params.openAddGrnNo);
  // A yes or no, not the auth objects: a token renewal or a profile read gives
  // new objects for the same person, and nothing here should run again for that.
  const signedIn = useAppSelector(
    (state) => Boolean(state.auth.userProfile) || Boolean(state.auth.user && state.auth.session)
  );
  const userRole = useAppSelector((state) => state.auth.userProfile?.role);
  const staffView = isWarehouseUser(userRole);
  const canCreate = getRolePermissions(userRole).canCreate;
  // Reading the phone copy with no connection: History and adding items need the server (Design 2.10b, Product PQ1).
  const needsConnection = useNeedsConnectionV3();
  const [customerName, setCustomerName] = useState<string>('');
  // The business whose name has been read. `loading` follows from it, so on a change of
  // `customerId` the very next render is the spinner: the editor of the old business is
  // unmounted at once, with its order and its picker, and no action can reach that order.
  const [loadedFor, setLoadedFor] = useState<string | undefined>(undefined);
  const loading = loadedFor !== customerId;
  const latestCustomerId = useRef(customerId);
  latestCustomerId.current = customerId;
  // `refusedFor`: the server refused to open the order (the only thing that disables "+"). The
  // record (`deactivatedFor`: `active === false`, deleted or not) only chooses the wording and the banner:
  // on an older facility (no migration 82) a deactivated business has `deleted_at` set too.
  const [refusedFor, setRefusedFor] = useState<string | undefined>(undefined);
  // The record could not be read for this business: a refusal then gets the plain sentence.
  const [unreadFor, setUnreadFor] = useState<string | undefined>(undefined);
  const businessRecordUnread = unreadFor !== undefined && unreadFor === customerId;
  const businessDeleted = refusedFor !== undefined && refusedFor === customerId;
  // The business the customer record says is deactivated in Customers: it still has its orders.
  const [deactivatedFor, setDeactivatedFor] = useState<string | undefined>(undefined);
  const businessDeactivated = deactivatedFor !== undefined && deactivatedFor === customerId;
  const [showItemCatalog, setShowItemCatalog] = useState(false);
  const [dismissedAutoAddKey, setDismissedAutoAddKey] = useState<string | null>(null);
  const autoAddKey = customerId && addGrnId && addGrnNo ? `${customerId}:${addGrnId}:${addGrnNo}` : null;
  // The number of the open order, once it is read (an order that does not exist yet has none).
  const [orderNo, setOrderNo] = useState<string | undefined>(undefined);
  // The editor's pull to refresh, while it can be pulled.
  const [orderPull, setOrderPull] = useState<{ refresh: () => void } | null>(null);

  // Changelog state
  const [changelogVisible, setChangelogVisible] = useState(false);
  const [changelogEntries, setChangelogEntries] = useState<ChangeLogEntry[]>([]);
  const [changelogLoading, setChangelogLoading] = useState(false);
  const [changelogAnalytics, setChangelogAnalytics] = useState<ChangeLogAnalytics | undefined>(undefined);
  const [changelogHasMore, setChangelogHasMore] = useState(false);
  const [changelogOffset, setChangelogOffset] = useState(0);
  const [changelogError, setChangelogError] = useState<string | undefined>(undefined);

  const handleOpenItemCatalog = useCallback(() => {
    if (autoAddKey) setDismissedAutoAddKey(autoAddKey);
    setShowItemCatalog(true);
  }, [autoAddKey]);

  const handleCloseItemCatalog = useCallback(() => {
    if (autoAddKey) setDismissedAutoAddKey(autoAddKey);
    setShowItemCatalog(false);
  }, [autoAddKey]);

  // Fetch changelog entries
  const fetchChangelog = useCallback(async (offset = 0) => {
    if (!customerId) return;

    setChangelogLoading(true);
    setChangelogError(undefined);

    try {
      const result = await ChangeLogService.getCustomerChangeLog(customerId, 20, offset);
      // History read for a business the screen has left is dropped.
      if (latestCustomerId.current !== customerId) return;

      if (result.success && result.data) {
        setChangelogEntries(prev =>
          offset === 0 ? result.data.changes : [...prev, ...result.data.changes]
        );
        setChangelogAnalytics(result.data.analytics);
        setChangelogHasMore(result.data.pagination.has_more);
        setChangelogOffset(offset);
      } else {
        setChangelogError(tr('orders.screen.historyError'));
      }
    } catch (error) {
      console.error('[CustomerOrderScreen] Error fetching changelog:', error);
      if (latestCustomerId.current !== customerId) return;
      setChangelogError(tr('orders.screen.historyError'));
    } finally {
      setChangelogLoading(false);
    }
  }, [customerId]);

  // Handle opening changelog
  const handleOpenChangelog = useCallback(() => {
    fetchChangelog(0);
    setChangelogVisible(true);
  }, [fetchChangelog]);

  // Handle loading more changelog entries
  const handleLoadMoreChangelog = useCallback(() => {
    if (!changelogLoading && changelogHasMore) {
      fetchChangelog(changelogOffset + 20);
    }
  }, [fetchChangelog, changelogLoading, changelogHasMore, changelogOffset]);

  // `loading` starts true and ends with the first name. Reading the name again
  // never brings the spinner back: it would unmount the order and its picker.
  const fetchCustomerName = useCallback(async () => {
    const requestedFor = customerId;
    let name = tr('common.customer');
    let deactivated = false;
    let unread = false;
    try {
      // From the phone copy when it can answer (WH-328), else the server's customer record.
      const customer = await getOrderScreenCustomer(requestedFor);
      name = customer.name || name;
      deactivated = customer.active === false;
    } catch (error) {
      console.error('[CustomerOrderScreen] Exception:', error);
      unread = true;
    }
    // The answer for a business the screen has left is dropped.
    if (latestCustomerId.current !== requestedFor) return;
    setCustomerName(name);
    setDeactivatedFor(deactivated ? requestedFor : undefined);
    setUnreadFor(unread ? requestedFor : undefined);
    // Every read of the record replaces an earlier refusal; the editor asks the server again anyway.
    setRefusedFor(undefined);
    setLoadedFor(requestedFor);
  }, [customerId]);

  // Another business in the same screen: nothing of the previous one stays. The editor is
  // already gone (`loading`); the picker's flag and the history sheet are closed here, so
  // the new order does not open with the old business's picker.
  const shownFor = useRef(customerId);
  useEffect(() => {
    if (shownFor.current === customerId) return;
    shownFor.current = customerId;
    setShowItemCatalog(false);
    setChangelogVisible(false);
    setChangelogEntries([]);
    setChangelogAnalytics(undefined);
    setChangelogHasMore(false);
    setChangelogOffset(0);
    setChangelogError(undefined);
    setCustomerName('');
    setOrderNo(undefined);
  }, [customerId]);

  useEffect(() => {
    if (!signedIn) {
      router.replace('/login');
      return;
    }

    if (!customerId) {
      router.back();
      return;
    }

    fetchCustomerName();
  }, [signedIn, customerId, fetchCustomerName]);

  const autoOpenCatalog = Boolean(
    autoAddKey &&
    dismissedAutoAddKey !== autoAddKey &&
    !loading &&
    !businessDeleted &&
    !needsConnection &&
    addGrnId &&
    addGrnNo
  );
  const effectiveShowItemCatalog = showItemCatalog || autoOpenCatalog;
  const effectiveCatalogGrnFilter =
    autoOpenCatalog && addGrnId && addGrnNo ? { id: addGrnId, number: addGrnNo } : null;

  if (!signedIn) {
    return null; // Will redirect in useEffect
  }

  if (!customerId) {
    return null; // Will redirect in useEffect
  }

  // The stack header, as the document pages have it: title, then the order number; History and + at the end.
  const header = (
    <Stack.Screen
      options={{
        headerShown: true,
        headerStyle: { backgroundColor: t.surface.header },
        headerTintColor: t.brand.tint,
        headerShadowVisible: false,
        headerTitleAlign: 'center',
        title: loading ? '' : tr('orders.screen.title', { name: customerName }),
        headerTitle: () =>
          loading ? null : (
            <View style={styles.headerTitleContainer}>
              <Text
                style={styles.headerTitle}
                numberOfLines={2}
                accessibilityRole="header"
                maxFontSizeMultiplier={1.5}
                // Where the order can be pulled, the title's actions menu runs the same refresh (WH-519).
                {...(orderPull ? listRefreshAccessibility(orderPull.refresh) : null)}
              >
                {tr('orders.screen.title', { name: customerName })}
              </Text>
              {orderNo ? (
                <Text style={styles.headerSubtitle} maxFontSizeMultiplier={1.5} testID="order-screen-number">
                  {tr('orders.screen.orderNumber', { number: formatIdentifier(orderNo) })}
                </Text>
              ) : null}
            </View>
          ),
        ...headerBackOptions,
        ...headerRightOptions(() =>
          loading ? null : (
            <View style={styles.headerActions}>
              <Pressable
                testID="order-screen-history"
                style={({ pressed }) => [styles.iconButton, pressed && styles.iconButtonPressed]}
                onPress={handleOpenChangelog}
                disabled={needsConnection}
                accessibilityState={{ disabled: needsConnection }}
                accessibilityLabel={needsConnection ? needsConnectionLabel(tr('orders.screen.viewHistory')) : tr('orders.screen.viewHistory')}
                accessibilityRole="button"
              >
                <Icon name="history" size={iconSize.lg} color={needsConnection ? t.text.disabled : t.brand.tint} />
              </Pressable>
              <Pressable
                testID="order-screen-add"
                style={({ pressed }) => [styles.iconButton, pressed && styles.iconButtonPressed]}
                onPress={handleOpenItemCatalog}
                disabled={businessDeleted || needsConnection}
                accessibilityState={{ disabled: businessDeleted || needsConnection }}
                accessibilityLabel={needsConnection ? needsConnectionLabel(tr('orders.screen.addItemsToOrder')) : tr('orders.screen.addItemsToOrder')}
                accessibilityRole="button"
              >
                <Icon name="plus" size={iconSize.lg} color={businessDeleted || needsConnection ? t.text.disabled : t.brand.tint} />
              </Pressable>
            </View>
          )),
      }}
    />
  );

  if (loading) {
    return (
      <View style={styles.screen}>
        {header}
        <DetailSkeleton tabCount={1} cardCount={3} />
      </View>
    );
  }

  return (
    <>
      <EdgeToEdgeStatusBar barStyle={t.statusBarStyle} />
      {header}
      <View style={styles.screen}>
        {/* Main Content Area */}
        <View style={styles.container}>
          <OrderManagement
            customerId={customerId}
            customerName={customerName}
            itemCatalogOpen={effectiveShowItemCatalog}
            catalogGrnFilter={effectiveCatalogGrnFilter}
            onOpenItemCatalog={handleOpenItemCatalog}
            onCloseItemCatalog={handleCloseItemCatalog}
            staffView={staffView}
            canCreateDispatch={canCreate && staffView}
            businessDeactivated={businessDeactivated}
            businessRecordUnread={businessRecordUnread}
            onBusinessDeleted={() => setRefusedFor(customerId)}
            onOrderNumber={setOrderNo}
            onPullChange={setOrderPull}
          />
        </View>

        {/* Changelog Bottom Sheet */}
        <ChangeLogBottomSheet
          isVisible={changelogVisible}
          onClose={() => setChangelogVisible(false)}
          customer={{
            id: customerId,
            name: customerName,
            total_active_items: 0,
            total_active_quantity: 0,
            last_activity_at: new Date().toISOString(),
          }}
          entries={changelogEntries}
          loading={changelogLoading}
          analytics={changelogAnalytics}
          orderNumber={orderNo}
          onLoadMore={handleLoadMoreChangelog}
          hasMore={changelogHasMore}
          error={changelogError}
        />
      </View>
    </>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  screen: {
    flex: 1,
    backgroundColor: t.background.base,
  },
  container: {
    flex: 1,
    backgroundColor: t.background.base,
  },
  headerTitleContainer: {
    alignItems: 'center' as const,
  },
  headerTitle: {
    ...typography.headline,
    color: t.text.primary,
    textAlign: 'center' as const,
  },
  headerSubtitle: {
    ...typography.footnote,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },
  headerActions: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
  },
  iconButton: {
    width: touchTarget,
    height: touchTarget,
    borderRadius: radius.pill,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  iconButtonPressed: {
    backgroundColor: t.brand.subtle,
  },
});

/** Offline the page is only its header and the needs-a-connection state: nothing is read or kept (WH-381). */
export default function CustomerOrderScreen() {
  return (
    <ServerOnlyScreen title={tr('lists.order.title')} testID="order-details-needs-connection">
      <CustomerOrderScreenOnline />
    </ServerOnlyScreen>
  );
}
