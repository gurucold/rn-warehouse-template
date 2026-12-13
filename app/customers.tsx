/**
 * Customers screen: list report (style guide §14.1).
 *
 * Object cells with an avatar, contact details and an Inactive status tag,
 * an A–Z rail for quick navigation, pull to refresh, and loading, empty and
 * error states. Colours come from the semantic tokens.
 *
 * The count line reads "120 customers · 4 deactivated" (two head counts), and the
 * "Deactivated" chip shows only the deactivated ones. The search is empty each time
 * the screen is opened (it is this screen's own state); Back from a customer keeps it.
 */

import React, { useCallback, useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import type { SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { AccessibleSwipeable } from '@/components/common/AccessibleSwipeable';
import {
  View,
  Text,
  FlatList,
  RefreshControl,
  Pressable,
  ActivityIndicator,
} from 'react-native';
import { useIsFocused } from 'expo-router';
import { router, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { customerService } from '@/services/customer-service';
import {
  type CustomerListItem,
  type CustomerFilters,
  DEFAULT_CUSTOMER_FILTERS,
} from '@/types/customer.types';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { headerBackOptions } from '@/components/ui/headerBackOptions';
import { headerRightOptions } from '@/components/ui/headerRightOptions';
import { ListSkeleton } from '@/components/skeletons';
import { ListEmptyState } from '@/components/list/ListEmptyState';
import { ErrorStateView } from '@/components/ErrorBoundary';
import { LastUpdatedLine, StaleListStrip } from '@/components/lists/ListLoadErrors';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { useKeyboardCoverLift } from '@/hooks/useKeyboardCoverLift';
import { ChoiceChips } from '@/features/filters/components/ChoiceChips';
import { MasterListHeader } from '@/components/common/MasterListHeader';
import { railKey, railLetters, sortForRail } from '@/features/customer/railKey';
import { AlphabeticalRail } from '@/features/customer/AlphabeticalRail';
import { matchesSearch, searchTerms } from '@/features/filters/searchMatch';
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

import { Avatar, StatusTag } from '@/components/ui';
import { showAlert } from '@/utils/alert';
import { formatCount, formatMobile, formatTime, nationalMobileDigits } from '@/utils/formatters';
import { normalizeDigits, t as tr } from '@/i18n';
import { serverText, transportText } from '@/utils/serverText';
import { showToast } from '@/utils/toast';
import { createLogger, loggableError } from '@/utils/logger';
import { NeedsConnectionLine } from '@/features/phone-copy/components/NeedsConnectionLine';
import { useNeedsConnectionV3 } from '@/features/phone-copy/useNeedsConnection';
import { useQuietReread } from '@/features/phone-copy/useQuietReread';
import type { EntityName } from '@/features/phone-copy/copySchema';

const log = createLogger('Customers');

/** The list loads this many customers at once (so every row can be reached from the A–Z rail). */
const LIST_LIMIT = 10000;
/** The records of the phone copy the list's rows are made of (WH-348). */
const CUSTOMER_KINDS: ReadonlySet<EntityName> = new Set<EntityName>(['customers']);
// =============================================================================
// TYPES
// =============================================================================

interface ListState {
  data: CustomerListItem[];
  loading: boolean;
  refreshing: boolean;
  filters: CustomerFilters;
  /** The first load failed and there are no rows to show instead. */
  error: boolean;
  /** A refresh failed while rows were on the screen: they are older than they look. */
  refreshFailed: boolean;
  /** When the rows on the screen were loaded. */
  loadedAt: Date | null;
  /** The rows came from the phone copy (WH-348): the status bar tells their time, the list shows none of its own. */
  fromPhoneCopy?: boolean;
  /** Active and deactivated customers on the server (head counts); null until they were read. */
  counts: { active: number; inactive: number } | null;
  /** How many customers the server has in all; more than `data.length` when the list was capped. */
  total: number;
}

/** A row's active flag as the last toggle left it, and when. A list answer older than that must not undo it. */
interface Toggled {
  active: boolean;
  at: number;
}

// =============================================================================
// SCREEN COMPONENT
// =============================================================================

/**
 * A load that failed. With rows on the screen they stay, and the list says they
 * are older (refreshFailed); with none, the error takes the place of the list.
 */
function failed(prev: ListState): ListState {
  return prev.data.length > 0
    ? { ...prev, loading: false, refreshFailed: true }
    : { ...prev, loading: false, error: true };
}

export default function CustomersScreen() {
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const isOffline = useIsOffline();
  const needsConnection = useNeedsConnectionV3();
  // While the keyboard is up the list area ends at its top (WH-239), so the no-match state is centred above it.
  const { ref: listAreaRef, lift: keyboardLift, onLayout: measureKeyboardLift } = useKeyboardCoverLift();
  const flatListRef = useRef<FlatList<CustomerListItem>>(null);
  const [activeLetter, setActiveLetter] = useState<string | null>(null);
  const [state, setState] = useState<ListState>({
    data: [],
    loading: true,
    refreshing: false,
    filters: DEFAULT_CUSTOMER_FILTERS,
    error: false,
    refreshFailed: false,
    loadedAt: null,
    counts: null,
    total: 0,
  });
  const [search, setSearch] = useState('');
  // The search box has the focus or is not empty: a person who is typing does not jump by letter (WH-252).
  const [searchInUse, setSearchInUse] = useState(false);
  const [showOnlyDeactivated, setShowOnlyDeactivated] = useState(false);
  // Rows whose Deactivate / Activate is running: a second tap on one of them is ignored.
  const togglingRef = useRef(new Set<string>());
  const [togglingIds, setTogglingIds] = useState<string[]>([]);
  const toggled = useRef(new Map<string, Toggled>());

  // ===========================================================================
  // FETCH LOGIC
  // ===========================================================================

  // Load ALL customers at once for smooth alphabetical rail navigation
  const fetchCustomers = useCallback(
    async (filters: CustomerFilters) => {
      setState((prev) => ({ ...prev, loading: true, error: false }));
      const startedAt = Date.now();

      try {
        // Load all customers (the limit covers any realistic customer count; past it the list says so).
        const [response, counts] = await Promise.all([
          customerService.getCustomerList(filters, LIST_LIMIT, 0),
          customerService.getCustomerCounts(),
        ]);

        if (response.success) {
          // An answer that was asked for before a Deactivate / Activate finished must not flip that row back.
          let inactiveShift = 0;
          const rows = response.data.map((customer) => {
            const change = toggled.current.get(customer.id);
            if (!change || change.at < startedAt || change.active === customer.active) return customer;
            inactiveShift += change.active ? -1 : 1;
            return { ...customer, active: change.active };
          });
          setState((prev) => ({
            ...prev,
            // Sorted by rail group so every row can be reached from the A–Z rail.
            data: sortForRail(rows),
            loading: false,
            error: false,
            refreshFailed: false,
            loadedAt: new Date(),
            fromPhoneCopy: Boolean(response.source),
            counts: counts
              ? { active: counts.active - inactiveShift, inactive: counts.inactive + inactiveShift }
              : null,
            total: response.pagination?.total_count ?? rows.length,
          }));
        } else {
          setState((prev) => failed(prev));
        }
      } catch (error) {
        log.error('Customer list load failed', loggableError(error));
        setState((prev) => failed(prev));
      }
    },
    []
  );

  // The latest state, for a quiet re-read that comes to be done after a render.
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  });
  // The same request again after a sync that changed customers, with nothing on screen saying so (C299 §11.1).
  const readQuietly = async () => {
    const shown = stateRef.current;
    const [response, counts] = await Promise.all([customerService.getCustomerList(shown.filters, LIST_LIMIT, 0), customerService.getCustomerCounts()]);
    if (!response.success || !response.source) return;
    const rows = sortForRail(response.data);
    if (JSON.stringify([rows, counts]) === JSON.stringify([shown.data, shown.counts])) return;
    // A finger came down since the read: read again when it lifts.
    if (!quiet.atRest()) {
      quiet.markDue();
      return;
    }
    const asOf = response.source.asOf;
    setState((prev) => ({ ...prev, data: rows, counts, total: response.pagination?.total_count ?? rows.length, loadedAt: new Date(asOf) }));
  };
  const quiet = useQuietReread({
    kinds: CUSTOMER_KINDS,
    active: () => stateRef.current.fromPhoneCopy === true,
    idle: () => !stateRef.current.loading && !stateRef.current.refreshing,
    read: readQuietly,
  });
  useEffect(() => {
    quiet.setFocused(isFocused);
  }, [isFocused, quiet]);

  // ===========================================================================
  // EFFECTS
  // ===========================================================================

  // Load customers on initial mount and when screen is focused, with the filters of that moment.
  const readOnFocus = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    readOnFocus.current = () => void fetchCustomers(state.filters);
  });
  useEffect(() => {
    if (isFocused) readOnFocus.current();
  }, [isFocused]);

  // ===========================================================================
  // HANDLERS
  // ===========================================================================

  const handleRefresh = useCallback(() => {
    setState((prev) => ({ ...prev, refreshing: true }));
    void fetchCustomers(state.filters).finally(() => {
      setState((prev) => ({ ...prev, refreshing: false }));
    });
  }, [state.filters, fetchCustomers]);

  const handleOpenCustomer = useCallback((customerId: string) => {
    router.push({
      pathname: '/customer/[id]',
      params: { id: customerId },
    });
  }, []);

  const handleInactivateCustomer = useCallback(
    async (customer: CustomerListItem, currentActive: boolean) => {
      const customerId = customer.id;
      // One change per row at a time: a second tap while the first is running does nothing.
      if (togglingRef.current.has(customerId)) return;
      togglingRef.current.add(customerId);
      setTogglingIds([...togglingRef.current]);
      try {
        const result = currentActive
          ? await customerService.inactivateCustomer(customerId)
          : await customerService.restoreCustomer(customerId);

        if (result.success) {
          toggled.current.set(customerId, { active: !currentActive, at: Date.now() });
          // Update local state to reflect the change
          setState((prev) => ({
            ...prev,
            data: prev.data.map((row) =>
              row.id === customerId
                ? { ...row, active: !currentActive }
                : row
            ),
          }));
          // The head counts are read again, never shifted by hand (a refresh in between would count the row twice).
          void customerService.getCustomerCounts().then((counts) => {
            if (counts) setState((prev) => ({ ...prev, counts }));
          });
          showToast(tr(currentActive ? 'customers.list.deactivatedToast' : 'customers.list.activatedToast', { name: customer.name }));
        } else if (!currentActive && result.code === 'DUPLICATE_MOBILE' && result.details?.name) {
          // Another active customer uses the number: the row stays deactivated.
          const other = result.details;
          const otherId = other.customer_id;
          showAlert(
            tr('customers.list.couldNotActivateNamed', { name: customer.name }),
            tr('customers.list.mobileInUse', { other: other.name }),
            [
              { text: tr('common.ok') },
              ...(otherId
                ? [{ text: tr('customers.list.openOther', { other: other.name }), onPress: () => handleOpenCustomer(otherId) }]
                : []),
            ]
          );
        } else {
          // Show error to user
          showAlert(
            currentActive ? tr('customers.list.couldNotDeactivateTitle') : tr('customers.list.couldNotActivateTitle'),
            serverText(result, tr('customers.list.tryAgainInAMoment'), { write: true, code: result.code }),
            [{ text: tr('common.ok') }]
          );
        }
      } catch (error) {
        log.error('Toggle active failed', loggableError(error));
        showAlert(
          tr('customers.list.couldNotUpdateTitle'),
          transportText(error, { write: true }) ?? tr('common.checkConnection'),
          [{ text: tr('common.ok') }]
        );
      } finally {
        togglingRef.current.delete(customerId);
        setTogglingIds([...togglingRef.current]);
      }
    },
    [handleOpenCustomer]
  );

  // Deactivating hides the customer from new orders, so it asks first;
  // activating again is harmless and happens straight away.
  const handleToggleActive = useCallback(
    (customer: CustomerListItem) => {
      if (togglingRef.current.has(customer.id)) return;
      if (!customer.active) {
        void handleInactivateCustomer(customer, false);
        return;
      }
      showAlert(tr('customers.list.deactivateConfirmTitle', { name: customer.name }), tr('customers.list.deactivateConfirmMessage'), [
        { text: tr('common.cancel'), style: 'cancel' },
        {
          text: tr('customers.list.deactivateCustomer'),
          style: 'destructive',
          onPress: () => handleInactivateCustomer(customer, true),
        },
      ]);
    },
    [handleInactivateCustomer]
  );

  // The Deactivated filter. When the list was capped (more customers than rows loaded) the deactivated ones may
  // not all be loaded, so the server is asked for only those; otherwise the loaded rows are filtered.
  const serverFiltered = useRef(false);
  const applyDeactivatedFilter = useCallback(
    (on: boolean) => {
      setShowOnlyDeactivated(on);
      const capped = state.total > state.data.length;
      if (on ? capped : serverFiltered.current) {
        serverFiltered.current = on;
        const filters = { ...DEFAULT_CUSTOMER_FILTERS, active: on ? false : DEFAULT_CUSTOMER_FILTERS.active };
        setState((prev) => ({ ...prev, filters }));
        void fetchCustomers(filters);
      }
    },
    [state.total, state.data.length, fetchCustomers]
  );

  const handleAddCustomer = useCallback(() => {
    router.push('/customer-form');
  }, []);

  // ===========================================================================
  // ALPHABETICAL RAIL LOGIC
  // ===========================================================================

  // The rows shown: every typed word must be in the name, the mobile digits or the city (§14.6).
  // Gujarati digits typed in the search are read as 0-9, the way the stored numbers are written.
  const terms = useMemo(() => searchTerms(normalizeDigits(search)), [search]);
  const pool = useMemo(
    () => (showOnlyDeactivated ? state.data.filter((customer) => !customer.active) : state.data),
    [state.data, showOnlyDeactivated]
  );
  const visible = useMemo(
    () =>
      terms.length === 0
        ? pool
        : pool.filter((customer) =>
            matchesSearch(terms, [customer.name, nationalMobileDigits(customer.mobile), customer.mobile, customer.city])
          ),
    [pool, terms]
  );
  const searching = search.trim().length > 0;

  // "120 customers · 4 deactivated": the head counts, or the rows when the counts could not be read.
  const deactivatedTotal = state.counts ? state.counts.inactive : state.data.filter((customer) => !customer.active).length;
  const customerTotal = state.counts ? state.counts.active + state.counts.inactive : state.data.length;
  let countText: string | undefined;
  if (state.data.length > 0) {
    countText =
      searching || showOnlyDeactivated || deactivatedTotal === 0
        ? formatCount(visible.length, 'customer')
        : `${formatCount(customerTotal, 'customer')} · ${tr('customers.list.deactivatedCount', { count: deactivatedTotal })}`;
  }
  // The pills are offered while there is a deactivated customer to show, and while the filter is on.
  const showFilter = deactivatedTotal > 0 || showOnlyDeactivated;

  // Build a map of rail keys to their first customer index (the same key sorts the list)
  const letterIndexMap = useMemo(() => {
    const map: Record<string, number> = {};
    visible.forEach((customer, index) => {
      const letter = railKey(customer.name);
      if (!(letter in map)) {
        map[letter] = index;
      }
    });
    return map;
  }, [visible]);

  // Set of available letters (that have customers)
  const availableLetters = useMemo(() => new Set(Object.keys(letterIndexMap)), [letterIndexMap]);

  // Track active letter timeout to clear properly
  const activeLetterTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Scroll to a specific letter
  const scrollToLetter = useCallback((letter: string) => {
    const index = letterIndexMap[letter];
    if (index === undefined || !flatListRef.current) return;

    // Clear any pending timeout
    if (activeLetterTimeoutRef.current) {
      clearTimeout(activeLetterTimeoutRef.current);
    }

    setActiveLetter(letter);

    flatListRef.current.scrollToIndex({
      index,
      animated: true,
      viewPosition: 0,
    });

    // Clear active letter after animation
    activeLetterTimeoutRef.current = setTimeout(() => {
      setActiveLetter(null);
      activeLetterTimeoutRef.current = null;
    }, 300);
  }, [letterIndexMap]);

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (activeLetterTimeoutRef.current) {
        clearTimeout(activeLetterTimeoutRef.current);
      }
    };
  }, []);

  // Handle scroll failures (when item is not rendered yet)
  const handleScrollToIndexFailed = useCallback((info: { index: number; highestMeasuredFrameIndex: number; averageItemLength: number }) => {
    // Scroll to the closest rendered item first, then try again
    flatListRef.current?.scrollToIndex({
      index: info.highestMeasuredFrameIndex,
      animated: false,
    });
    setTimeout(() => {
      flatListRef.current?.scrollToIndex({
        index: info.index,
        animated: true,
        viewPosition: 0,
      });
    }, 100);
  }, []);

  // ===========================================================================
  // RENDER
  // ===========================================================================

  const renderItem = useCallback(
    ({ item }: { item: CustomerListItem }) => (
      <FioriCustomerCard
        customer={item}
        busy={togglingIds.includes(item.id)}
        onPress={() => handleOpenCustomer(item.id)}
        onToggleActive={() => handleToggleActive(item)}
      />
    ),
    [handleOpenCustomer, handleToggleActive, togglingIds]
  );

  const keyExtractor = useCallback((item: CustomerListItem) => item.id, []);

  const renderEmpty = useCallback(() => {
    if (state.loading) {
      return <ListSkeleton count={5} metricsCount={3} />;
    }

    // A failed load is not an empty warehouse: never offer "Create one" for it.
    if (state.error) {
      return (
        <ErrorStateView
          presentation="inline"
          title={tr('customers.list.loadErrorTitle')}
          message={tr('common.checkConnection')}
          onRetry={() => void fetchCustomers(state.filters)}
        />
      );
    }

    // No deactivated customer is not an empty warehouse either (the search, if any, is handled below).
    if (showOnlyDeactivated && !searching) {
      return (
        <ListEmptyState
          activeFilterCount={1}
          filteredIcon="account-check-outline"
          filteredTitle={tr('customers.list.noDeactivatedTitle')}
          filteredSubtitle={tr('customers.list.noDeactivatedMessage')}
          clearFiltersLabel={tr('customers.list.showAll')}
          onClearFilters={() => applyDeactivatedFilter(false)}
        />
      );
    }

    // A search that finds nothing is not an empty warehouse either.
    if (state.data.length > 0) {
      return (
        <ListEmptyState
          activeFilterCount={1}
          filteredIcon="magnify"
          filteredTitle={tr('customers.search.noMatchTitle', { search: search.trim() })}
          filteredSubtitle={tr('customers.search.noMatchMessage')}
          clearFiltersLabel={tr(showOnlyDeactivated ? 'filters.empty.clearSearchAndFilters' : 'common.clearSearch')}
          onClearFilters={() => {
            setSearch('');
            if (showOnlyDeactivated) applyDeactivatedFilter(false);
          }}
        />
      );
    }

    return (
      <ListEmptyState
        activeFilterCount={0}
        emptyIcon="account-group-outline"
        emptyTitle={tr('customers.list.emptyTitle')}
        emptySubtitle={tr('customers.list.emptyMessage')}
        showCreateButton={!needsConnection}
        createButtonLabel={tr('customers.list.addCustomer')}
        onCreatePress={handleAddCustomer}
      />
    );
  }, [needsConnection, state.loading, state.error, state.data.length, state.filters, search, searching, showOnlyDeactivated, applyDeactivatedFilter, fetchCustomers, handleAddCustomer]);

  return (
    <>
      {/* Fiori Navigation Bar */}
      <Stack.Screen
        options={{
          headerShown: true,
          headerStyle: {
            backgroundColor: t.surface.header,
          },
          headerShadowVisible: false,
          headerTintColor: t.brand.tint,
          headerTitleAlign: 'center',
          ...headerBackOptions,
          headerTitle: () => (
            <Text style={styles.headerTitle} accessibilityRole="header">
              {tr('common.customers')}
            </Text>
          ),
          ...headerRightOptions(() => needsConnection ? null : (
            <Pressable
              onPress={handleAddCustomer}
              style={styles.addButton}
              hitSlop={space.sm}
              accessibilityRole="button"
              accessibilityLabel={tr('customers.list.addCustomer')}
            >
              <Icon name="plus" size={iconSize.lg} color={t.brand.tint} />
            </Pressable>
          )),
        }}
      />

      <View style={styles.container}>
        <MasterListHeader
          listKey="customers"
          search={search}
          onSearch={setSearch}
          placeholder={tr('customers.search.placeholder')}
          countText={countText}
          onRefresh={handleRefresh}
          onSearchInUseChange={setSearchInUse}
        />
        {state.refreshFailed && state.loadedAt ? (
          <StaleListStrip
            title={tr('customers.list.staleTitle')}
            text={tr('customers.list.staleText', { time: formatTime(state.loadedAt) })}
            retryLabel={tr('customers.list.retryRefresh')}
            onRetry={handleRefresh}
            retrying={state.refreshing}
            testID="customers-stale-strip"
          />
        ) : null}
        {showFilter ? (
          <View style={styles.filterRow}>
            <ChoiceChips
              accessibilityLabel={tr('customers.list.filterLabel')}
              options={[
                { value: 'all', label: tr('customers.list.filterAll') },
                { value: 'deactivated', label: tr('customers.list.filterDeactivated') },
              ]}
              value={showOnlyDeactivated ? 'deactivated' : 'all'}
              onChange={(value) => applyDeactivatedFilter(value === 'deactivated')}
            />
          </View>
        ) : null}
        {/* The "+" is not offered offline: its reason is a lasting fact about the list (Design 2.5, 2.11). */}
        {needsConnection ? (
          <NeedsConnectionLine inset testID="customers-new-needs-connection" text={tr('customers.offline.newNeedsConnection')} />
        ) : null}
        {isOffline && !state.refreshFailed && !state.fromPhoneCopy && state.loadedAt && state.data.length > 0 ? (
          <LastUpdatedLine at={state.loadedAt.getTime()} withDate top testID="customers-last-updated" />
        ) : null}
        <View ref={listAreaRef} onLayout={measureKeyboardLift} style={[styles.listWithRail, { marginBottom: keyboardLift }]} {...quiet.touchHandlers}>
          <FlatList
            ref={flatListRef}
            {...quiet.scrollHandlers}
            data={visible}
            renderItem={renderItem}
            keyExtractor={keyExtractor}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: space.xl + insets.bottom },
              searchInUse && styles.listContentFullWidth,
              visible.length === 0 && styles.listContentEmpty,
            ]}
            refreshControl={
              <RefreshControl
                refreshing={state.refreshing}
                onRefresh={handleRefresh}
                colors={[t.brand.tint]}
                tintColor={t.brand.tint}
                progressBackgroundColor={t.surface.card}
              />
            }
            extraData={togglingIds}
            ListEmptyComponent={renderEmpty}
            ListFooterComponent={
              !state.loading && state.total > state.data.length && state.data.length > 0 ? (
                <Text style={styles.cappedFooter}>
                  {tr('customers.list.cappedFooter', { shown: state.data.length, total: state.total })}
                </Text>
              ) : undefined
            }
            showsVerticalScrollIndicator={false}
            onScrollToIndexFailed={handleScrollToIndexFailed}
            style={styles.flatList}
          />

          {/* Alphabetical Rail: hidden while the search box is in use or a search is in effect */}
          {visible.length > 0 && !searchInUse && !searching && (
            <AlphabeticalRail
              letters={railLetters(availableLetters)}
              availableLetters={availableLetters}
              activeLetter={activeLetter}
              onLetterPress={scrollToLetter}
            />
          )}
        </View>
      </View>
    </>
  );
}

// =============================================================================
// FIORI CUSTOMER CARD COMPONENT (Object Cell Layout)
// =============================================================================

interface FioriCustomerCardProps {
  customer: CustomerListItem;
  /** Its Deactivate / Activate is running. */
  busy: boolean;
  onPress: () => void;
  onToggleActive: () => void;
}

function FioriCustomerCard({ customer, busy, onPress, onToggleActive }: FioriCustomerCardProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const swipeableRef = useRef<SwipeableMethods | null>(null);
  const mobile = customer.mobile ? formatMobile(customer.mobile) : null;
  const actionLabel = customer.active ? tr('customers.list.deactivate') : tr('customers.list.activate');
  const rowLabel = [
    customer.name,
    customer.active ? null : tr('customers.list.statusDeactivated'),
    mobile,
    customer.city,
    customer.email,
  ]
    .filter(Boolean)
    .join(', ');

  const handleAction = () => {
    swipeableRef.current?.close();
    onToggleActive();
  };

  const renderRightActions = () => (
    <View style={styles.swipeActionsContainer}>
      <Pressable
        style={({ pressed }) => [
          styles.swipeAction,
          customer.active ? styles.swipeDeactivate : styles.swipeActivate,
          pressed && (customer.active ? styles.swipeDeactivatePressed : styles.swipeActivatePressed),
        ]}
        onPress={handleAction}
        disabled={busy}
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        accessibilityLabel={tr(customer.active ? 'customers.list.deactivateName' : 'customers.list.activateName', { name: customer.name })}
      >
        <Icon
          name={customer.active ? 'account-off-outline' : 'account-check-outline'}
          size={iconSize.lg}
          color={customer.active ? t.destructive.onFill : t.brand.onFill}
        />
        <Text
          style={[styles.swipeActionText, { color: customer.active ? t.destructive.onFill : t.brand.onFill }]}
          maxFontSizeMultiplier={1.4}
        >
          {actionLabel}
        </Text>
      </Pressable>
    </View>
  );

  return (
    <AccessibleSwipeable
      ref={swipeableRef}
      renderRightActions={renderRightActions}
      overshootRight={false}
      friction={2}
      rightThreshold={40}
      containerStyle={styles.swipeRow}
    >
      <Pressable
        style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={rowLabel}
        accessibilityHint={tr('customers.list.rowHint')}
        accessibilityState={{ busy }}
        accessibilityActions={[{ name: 'toggleActive', label: actionLabel }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'toggleActive') onToggleActive();
        }}
      >
        {/* Fiori Object Cell: Leading Avatar */}
        <Avatar name={customer.name} id={customer.id} style={styles.avatar} />

        {/* Fiori Object Cell: Main Content */}
        <View style={styles.cardContent}>
          {/* Headline - Customer Name */}
          <Text style={[styles.headline, !customer.active && styles.textInactive]} numberOfLines={2}>
            {customer.name}
          </Text>
          {!customer.active && (
            <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <StatusTag status="neutral" label={tr('customers.list.statusDeactivated')} />
            </View>
          )}

          {/* Subheadline - Contact Details */}
          <View style={styles.attributeStack}>
            {mobile && (
              <View style={styles.attributeRow}>
                <Icon name="phone-outline" size={iconSize.sm} color={t.icon.secondary} />
                <Text style={styles.attributeText}>{mobile}</Text>
              </View>
            )}
            {customer.city && (
              <View style={styles.attributeRow}>
                <Icon name="map-marker-outline" size={iconSize.sm} color={t.icon.secondary} />
                <Text style={styles.attributeText}>{customer.city}</Text>
              </View>
            )}
            {customer.email && (
              <View style={styles.attributeRow}>
                <Icon name="email-outline" size={iconSize.sm} color={t.icon.secondary} />
                <Text style={styles.attributeText} numberOfLines={1}>
                  {customer.email}
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* Fiori Object Cell: Chevron, or a spinner while Deactivate / Activate runs on this row */}
        {busy ? (
          <ActivityIndicator size="small" color={t.brand.tint} accessibilityLabel={tr('customers.list.updating', { name: customer.name })} />
        ) : (
          <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
        )}
      </Pressable>
    </AccessibleSwipeable>
  );
}

// =============================================================================
// STYLES
// =============================================================================

const makeStyles = (t: ThemeTokens) => ({
  container: {
    flex: 1,
    backgroundColor: t.background.base,
  },
  listWithRail: {
    flex: 1,
    flexDirection: 'row' as const,
  },
  flatList: {
    flex: 1,
  },
  // MasterListHeader above draws the hairline; the chips bring their own touch targets.
  filterRow: {
    paddingHorizontal: layout.marginCompact,
    backgroundColor: t.surface.header,
  },
  cappedFooter: {
    ...typography.footnote,
    color: t.text.secondary,
    textAlign: 'center' as const,
    padding: space.md,
  },
  listContent: {
    paddingTop: space.md,
    paddingRight: 44, // Make room for the rail
  },
  // While the search box is in use there is no rail: the rows take its width.
  listContentFullWidth: {
    paddingRight: 0,
  },
  // flexGrow, not flex: a scroll view's content with flex: 1 collapses to no height and the empty state never showed.
  listContentEmpty: {
    flexGrow: 1,
  },

  // Alphabetical Rail
  // Header styles
  headerTitle: {
    ...typography.headline,
    color: t.text.primary,
    textAlign: 'center' as const,
  },
  addButton: {
    minWidth: touchTarget,
    minHeight: touchTarget,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },

  // Object cell
  card: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    borderRadius: radius.card,
    padding: space.lg,
    marginBottom: space.sm,
    minHeight: layout.objectCellMinHeight,
    backgroundColor: t.surface.card,
    ...t.shadow[2],
  },
  cardPressed: {
    backgroundColor: t.surface.cardPressed,
  },

  // Avatar
  avatar: {
    marginRight: space.md,
  },

  // Card Content
  cardContent: {
    flex: 1,
    marginRight: space.sm,
    gap: space.xs,
  },
  headline: {
    ...typography.headline,
    color: t.text.primary,
  },
  textInactive: {
    color: t.text.secondary,
  },

  // Attribute Stack
  attributeStack: {
    gap: space.xs,
  },
  attributeRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
  },
  attributeText: {
    ...typography.subhead,
    color: t.text.secondary,
    flex: 1,
  },

  // The row's own margin sits on the swipe container, so the swipe actions are clipped to the card's width and
  // nothing shows at the row's edge until it is swiped (guide §13.6)
  swipeRow: {
    marginHorizontal: layout.marginCompact,
    overflow: 'hidden' as const,
  },

  // Swipe action: labelled, same shape as the item list's swipe actions
  swipeActionsContainer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingLeft: space.sm,
    paddingRight: space.xs,
    marginBottom: space.sm,
  },
  swipeAction: {
    minWidth: 72,
    height: '100%' as const,
    minHeight: layout.objectCellMinHeight,
    paddingHorizontal: space.sm,
    borderRadius: radius.card,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: space.xs,
  },
  swipeDeactivate: {
    backgroundColor: t.destructive.fill,
  },
  swipeDeactivatePressed: {
    backgroundColor: t.destructive.fillPressed,
  },
  swipeActivate: {
    backgroundColor: t.brand.fill,
  },
  swipeActivatePressed: {
    backgroundColor: t.brand.fillPressed,
  },
  swipeActionText: {
    ...typography.caption1,
    fontWeight: fontWeight.semibold,
  },

});
