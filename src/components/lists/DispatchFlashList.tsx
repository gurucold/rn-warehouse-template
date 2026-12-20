/**
 * DispatchFlashList - FlashList Implementation (2025 Best Practices)
 *
 * IMPORTANT: This component is built from scratch following FlashList best practices.
 * Do NOT copy patterns from DispatchListFiori.tsx.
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
 * @module lists/DispatchFlashList
 */

import { createLogger } from '@/utils/logger';
import React, { useState, useEffect, useCallback, useLayoutEffect, useRef, useMemo } from 'react';
import { View, Text, RefreshControl, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { ActivityIndicator } from 'react-native-paper';
import { router } from 'expo-router';
import { useReducedMotion } from 'react-native-reanimated';
import { useFocusEffect } from 'expo-router';
import { ListSkeleton } from '@/components/skeletons';
import {
  FacilityContactBlock,
  noCustomerContactSubtitle,
  useFacilityContact,
} from '@/features/facility-contact/FacilityContactBlock';

// Types and utilities
import {
  type FlattenedItem,
  flattenSections,
  getItemType,
  DEFAULT_LIST_CONFIG,
  type SectionData,
} from './types';

// Services
import {
  getDispatchListWithItems,
  getAssignedCustomerDispatchList,
  CUSTOMER_DISPATCH_MAX,
  type Dispatch,
  type DispatchListResponseNew,
} from '@/services/dispatch-service';

// Components
import { MemoizedDispatchItem } from '@/components/list-items';
import { ItemLinesSkeleton } from '@/components/table/ItemLines';
import { useTableLayout } from '@/components/common/DetailTable';
import { DispatchItemLines, DispatchItemLinesHeading, dispatchLinesFit } from './DispatchItemLines';
import { HeldDayHeading, useHeldDayTrack } from './HeldDayHeading';
import { openGrnAtDispatch } from '@/navigation/openGrnAtDispatch';
import { ListEmptyState } from '@/components/list/ListEmptyState';
import { ErrorStateView } from '@/components/ErrorBoundary';
import { LastUpdatedLine, LoadMoreErrorFooter, StaleListStrip } from './ListLoadErrors';
import { ListNeedsConnection, useListNeedsConnection } from './ListNeedsConnection';
import { formatCount, formatNumber, formatLoadedAt } from '@/utils/formatters';
import { localizeDigits, t as translate } from '@/i18n';

// State
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { useReloadWhenVerified } from '@/hooks/useReloadWhenVerified';
import { useKeyboardCoverLift } from '@/hooks/useKeyboardCoverLift';
import { usePermissions } from '@/hooks/usePermissions';
import { useCanPrint } from '@/hooks/useCanPrint';
import { PrintRangeDialog } from '@/components/PrintRangeDialog';
import PrintJobsBottomSheet, { type PrintJobsBottomSheetRef } from '@/components/PrintJobsBottomSheet';
import { SheetScreen } from '@/components/common/sheetBehind';
import { printDispatchRange, printFailureMessage } from '@/services/print-service';
import { showToast } from '@/utils/toast';
import { showAlert } from '@/utils/alert';
import { useRoleBasedAccess } from '@/hooks/useRoleBasedAccess';
import { useOpenNewDispatchForm } from '@/features/dispatch/hooks/useOpenNewDispatchForm';

// Filters, search and sort
import { DISPATCH_FILTERS } from '@/features/filters/configs';
import type { DispatchListRequest } from '@/features/filters/configs/dispatch';
import { withCorrectedSearch } from '@/features/filters/configs/shared';
import { SearchSuggestions, SimilarNamesBlock } from '@/features/filters/components/SmartSearchNames';
import { ListRowsHold } from '@/features/filters/components/ListRowsHold';
import { answerWithCorrection, useSearchCover, useSmartSearch, type SmartAnswer } from '@/features/filters/useSmartSearch';
import { readSearch } from '@/features/filters/filterModel';
import { useListFilters } from '@/features/filters/useListFilters';
import { FilteredListHeader, filteredEmptyProps } from '@/features/filters/components/FilteredListHeader';
import {
  FIRST_ITEM_LINES_STEP,
  ITEM_LINES_STEPS,
  type ItemLinesStep,
} from '@/features/filters/listExpandStep';
import { ListTitleRow } from '@/features/filters/components/ListTitleRow';
import { ScrollAwayHeader } from '@/features/filters/components/ScrollAwayHeader';
import { useHeaderScrollAway } from '@/features/filters/useHeaderScrollAway';
import { searchWords } from '@/features/filters/components/HighlightedText';
import { formatSectionDate } from '@/utils/formatters';

// Theme
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, layout, radius, space, typography, trackedText } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';

import { FAB_CLEARANCE } from '@/components/ui/Fab';
import { animateExpand } from '@/utils/layoutMotion';

// Development builds, temporary (WH-673).
import { switchTiming, SwitchTimingPanel } from '@/features/dispatch/devSwitchTiming';

const logger = createLogger('DispatchList');
/** Dispatches in one page. */
const PAGE_SIZE = 20;
// ============================================================================
// TYPES
// ============================================================================

export interface DispatchFlashListProps {
  /** Optional customer ID to filter dispatches */
  customerId?: string;
}

// ============================================================================
// SECTION HEADER COMPONENT (Memoized)
// ============================================================================

interface SectionHeaderProps {
  title: string;
  count: number;
  /** Not while customers are chosen in the filter or for a customer account: the date alone, on screen and spoken (WH-673). */
  showCount: boolean;
  /** Offline: when the rows were loaded, shown under the heading (§14.9). */
  updatedAt?: number;
}

/**
 * The header button's step (one line per item, the same with every item's details open, the cards open with their items;
 * WH-673), which a page loaded later follows, and the cards flipped by hand.
 */
interface OpenState {
  step: ItemLinesStep;
  flipped: ReadonlySet<string>;
}
const isOpen = (open: OpenState, dispatchId: string) => (open.step === 'cards') !== open.flipped.has(dispatchId);
/** No day heading is held. */
const NO_DAYS: readonly number[] = [];

/** The request as the rows on screen answer it: with the corrected search when they are a one clear match (WH-671). */
/** The search and the chosen customers and items of a request, as `toRequest` put them in its `p_filters`. */
const searchOf = (asked: DispatchListRequest): string | undefined => (typeof asked.p_filters?.search === 'string' ? asked.p_filters.search : undefined);
const idsOf = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : undefined;

function shownSearchOf(shown: SmartAnswer | null, asked: DispatchListRequest, askedKey: string): DispatchListRequest {
  return shown?.correction && shown.requestKey === askedKey ? withCorrectedSearch(asked, shown.correction.correctedSearch) : asked;
}

// Section header: footnote, capitals, text.secondary (style guide §13.6)
const SectionHeader = React.memo<SectionHeaderProps>(({ title, count, showCount, updatedAt }) => {
  const styles = useThemedStyles(makeStyles);
  return (
    <>
      <View
        style={styles.sectionHeader}
        accessible
        accessibilityRole="header"
        accessibilityLabel={showCount ? translate('lists.section.label', { title, countText: formatCount(count, 'dispatch', 'dispatches') }) : title}
      >
        <Text style={styles.sectionTitle}>{title}</Text>
        {showCount ? (
          <View style={styles.sectionBadge}>
            <Text style={styles.sectionCount} maxFontSizeMultiplier={1.6}>{formatNumber(count)}</Text>
          </View>
        ) : null}
      </View>
      {updatedAt !== undefined ? <LastUpdatedLine at={updatedAt} withDate testID="dispatch-last-updated" /> : null}
    </>
  );
});

SectionHeader.displayName = 'SectionHeader';

// ============================================================================
// MAIN COMPONENT
// ============================================================================

const DispatchFlashListOnline: React.FC<DispatchFlashListProps> = ({ customerId }) => {
  const listRef = useRef<FlashListRef<FlattenedItem<Dispatch>>>(null);

  // Theme
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();

  // User state & permissions
  const { canCreate } = usePermissions();
  const { canManageOrders: isWarehouseRole, isCustomerAccount, assignedCustomerIds = [] } = useRoleBasedAccess();
  const noLinkedCustomer = Boolean(isCustomerAccount) && !customerId && assignedCustomerIds.length === 0;
  const canPrint = useCanPrint();
  const canCreateDispatch = canCreate;

  // Filters, search and sort
  const filters = useListFilters(DISPATCH_FILTERS);
  const { request, sort } = filters;
  const sortedByNumber = sort?.field === 'disp_no';
  const isOffline = useIsOffline();
  // The smart search, as on the GRN list (WH-671): names while typing, a tapped name, one clear match or close names.
  const smartSearch = useSmartSearch(filters, { isOffline });
  const { suggestions, loadLocalNames, loadNames, pickName, revealPill, smart, shownSmart, showSmartAnswer, correctionLine, setAnsweredRequest } = smartSearch;
  const correctedSearch = smart?.correction?.correctedSearch;
  // A corrected search is bold as the server sent it.
  const words = useMemo(
    () => searchWords(correctedSearch ?? readSearch(DISPATCH_FILTERS, filters.values).text),
    [filters.values, correctedSearch]
  );

  // List state
  const [dispatches, setDispatches] = useState<Dispatch[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [currentOffset, setCurrentOffset] = useState(0);
  /** The first page failed with no rows to show. */
  const [loadError, setLoadError] = useState(false);
  /** A refresh failed: the rows loaded before stay, with a strip that says when (§14.9). */
  const [refreshError, setRefreshError] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [loadedAt, setLoadedAt] = useState(() => Date.now());
  // The rows on screen came from the phone's saved copy (the server could not be reached): they always say when they were loaded.
  const [fromSavedCopy, setFromSavedCopy] = useState(false);
  /** A customer account's history is capped: a lasting fact about the list, not an event. */
  const [historyLimited, setHistoryLimited] = useState(false);
  // While the keyboard is up the list area ends at its top (WH-261), so the no-match state is centred above it.
  // The room comes back as the keyboard starts to go, so rows do not move once they are seen (WH-662, WH-671).
  const { ref: listAreaRef, lift: keyboardLift, onLayout: measureKeyboardLift } = useKeyboardCoverLift({ releaseOnWillHide: true });
  const reduceMotion = useReducedMotion();
  /** The request the rows on screen answer, so a failed refresh of it keeps them and a failed new filter does not. */
  const shownRequest = useRef<string | null>(null);

  // How many customers the Customer filter held in the request the rows on screen answer: names and counts change with
  // the filter's answer, not before it (WH-673).
  const [answeredCustomers, setAnsweredCustomers] = useState(0);
  // Customer names above the dispatches whenever more than one customer can be in view (WH-673).
  const customersInView =
    answeredCustomers > 0 ? answeredCustomers : customerId ? 1 : isCustomerAccount ? assignedCustomerIds.length : Number.POSITIVE_INFINITY;
  const showCustomerNames = customersInView > 1;
  // The count beside a date is left out for a customer: chosen in the filter, or a customer account (WH-673).
  const showDayCount = !isCustomerAccount && answeredCustomers === 0;

  // Open cards are kept here, not in the cards: FlashList reuses a cell for another dispatch. The step stays when the
  // customer, another filter or the sort changes.
  const [open, setOpen] = useState<OpenState>(() => ({ step: FIRST_ITEM_LINES_STEP, flipped: new Set() }));
  // The same for the lines whose mark and rack were opened or closed by hand (keys of the lines table: the dispatch and the line).
  const [openLines, setOpenLines] = useState<ReadonlySet<string>>(() => new Set());
  const linesShown = open.step !== 'cards';
  const handleToggleLine = useCallback((lineKey: string) => {
    setOpenLines(previous => {
      const next = new Set(previous);
      if (next.has(lineKey)) next.delete(lineKey);
      else next.add(lineKey);
      return next;
    });
  }, []);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // ============================================================================
  // DATA FETCHING
  // ============================================================================

  // A newer request (the user kept typing, or changed a filter) replaces an
  // older one: late answers to old questions are dropped.
  const latestRequest = useRef(0);
  /**
   * A failed next page is the list's last row with Try again. A failed refresh of the rows on screen keeps them
   * under a strip that says when they were loaded. A failed new search, filter or sort has no rows that answer
   * it, so the list shows the error state (§14.9).
   */
  const showLoadFailure = useCallback((append: boolean, requestKey: string) => {
    if (append) {
      setLoadMoreFailed(true);
    } else if (shownRequest.current === requestKey) {
      setRefreshError(true);
    } else {
      setDispatches([]);
      setHasMore(false);
      shownRequest.current = null;
      showSmartAnswer(null);
      setRefreshError(false);
      setLoadError(true);
      setAnsweredRequest(requestKey);
    }
  }, [showSmartAnswer, setAnsweredRequest]);
  /** How many rows are loaded, for the read on a return to the screen. */
  const loadedCount = useRef(0);
  // `fresh`: pull to refresh and a return to the screen read the server again;
  // a customer account's next page, sort and search use the history kept for it.
  // `keepPlace`: the screen came back into view (WH-673, as the GRN list). If the request is the one the rows on screen
  // answer, they stay until the answer with no loading sign, the list is not scrolled, and it asks for as many rows as
  // are loaded (at least a first page), so the answer replaces them all. A customer account's read gives 100 at most.
  const fetchDispatches = useCallback(async (offset = 0, append = false, fresh = false, keepPlace = false) => {
    if (noLinkedCustomer) {
      setIsLoading(false);
      setIsRefreshing(false);
      setIsLoadingMore(false);
      setLoadError(false);
      setRefreshError(false);
      setLoadMoreFailed(false);
      return;
    }
    const requestId = append ? latestRequest.current : ++latestRequest.current;
    const requestKey = JSON.stringify([request, customerId ?? null]);
    const quiet = keepPlace && shownRequest.current === requestKey;
    try {
      if (append) setIsLoadingMore(true);
      else if (!quiet) setIsLoading(true);
      const limit = quiet ? Math.max(PAGE_SIZE, loadedCount.current) : PAGE_SIZE;

      // The all-customers list is for warehouse roles; customer accounts read
      // their assigned customers' dispatches.
      const load = (asked: DispatchListRequest): Promise<DispatchListResponseNew> => {
        const params = { ...asked, p_limit: limit, offset };
        if (!append) switchTiming.sent(); // WH-673, temporary
        return isWarehouseRole
          ? getDispatchListWithItems({ ...params, p_customer_id: customerId })
          : getAssignedCustomerDispatchList(customerId ? [customerId] : assignedCustomerIds, { ...params, p_fresh: fresh });
      };
      // The exact search, then close names when it found nothing (WH-671, as on the GRN list). Loading stays on until
      // this is known, so "no match" never flashes first. More rows of a corrected search come from the corrected search.
      const answer = await answerWithCorrection({
        searched: append ? undefined : searchOf(request),
        requestKey,
        exact: () => load(append ? shownSearchOf(shownSmart.current, request, requestKey) : request),
        foundNothing: result => result.success && !result.fromCache && result.data.dispatches.length === 0,
        corrected: search => load(withCorrectedSearch(request, search)),
        hasRows: result => result.success && !result.fromCache && result.data.dispatches.length > 0,
        chosen: { customers: idsOf(request.p_filters?.customer_ids), items: idsOf(request.p_filters?.item_ids) },
        current: () => isMountedRef.current && requestId === latestRequest.current,
      });
      if (!answer) return;
      const { result: response, smartAnswer } = answer;
      // Development builds, temporary (WH-673): noted before the rows are set, so the next draw is the answer's.
      if (!append) switchTiming.answer(!response.success ? 'failed' : response.fromCache ? 'saved' : 'server');

      if (!response.success) {
        throw new Error(response.message || 'Failed to load dispatches');
      }

      // The service answers a network failure with the list kept on the phone. A refresh of the rows on screen
      // that got only that did not refresh: it is a failure (strip, loadedAt kept), not a new load (§14.9).
      if (response.fromCache && !append && shownRequest.current === requestKey) {
        throw new Error('Refresh answered from the saved list');
      }

      const { dispatches: newDispatches, pagination } = response.data;
      if (append) {
        setDispatches(prev => {
          const existingIds = new Set(prev.map(d => d.dispatch_id || d.id));
          return [...prev, ...newDispatches.filter((d: Dispatch) => !existingIds.has(d.dispatch_id || d.id))];
        });
      } else {
        setDispatches(newDispatches);
        showSmartAnswer(smartAnswer);
        setAnsweredCustomers(idsOf(request.p_filters?.customer_ids)?.length ?? 0);
        setLoadError(false);
        setRefreshError(false);
        setLoadMoreFailed(false);
        // A list answered from the phone's saved copy was loaded when that copy was stored, not now.
        setLoadedAt(response.fromCache && response.cachedAt ? response.cachedAt : Date.now());
        setFromSavedCopy(Boolean(response.fromCache));
        setHistoryLimited(Boolean(pagination.history_limit_reached));
        shownRequest.current = requestKey;
        setAnsweredRequest(requestKey);
        if (!quiet) listRef.current?.scrollToOffset({ offset: 0, animated: false });
      }
      setHasMore(pagination.has_more);
      setCurrentOffset(offset + newDispatches.length);
    } catch (err: unknown) {
      if (!isMountedRef.current || requestId !== latestRequest.current) return;
      // Development only, and through the redacting logger: the text is the server's and can name a table, a function or the facility's address.
      logger.warn('List did not load', err instanceof Error ? err.message : err);
      if (!append) switchTiming.answer('failed'); // WH-673, temporary
      showLoadFailure(append, requestKey);
    } finally {
      if (isMountedRef.current && requestId === latestRequest.current) {
        setIsLoading(false);
        setIsRefreshing(false);
        setIsLoadingMore(false);
      }
    }
  }, [customerId, request, isWarehouseRole, assignedCustomerIds, noLinkedCustomer, showLoadFailure, shownSmart, showSmartAnswer, setAnsweredRequest]);

  // One owner for loading the first page. The newest request is kept in a ref so the
  // focus callback below never changes identity: expo-router reruns a focus effect
  // whose callback changes while the screen is focused, which would count a filter
  // change as a return to the screen and load twice.
  const fetchDispatchesRef = useRef(fetchDispatches);
  useLayoutEffect(() => {
    fetchDispatchesRef.current = fetchDispatches;
    loadedCount.current = currentOffset;
  });
  // The list is mounted by its screen, so it starts focused; a blur says otherwise.
  const screenFocusedRef = useRef(true);
  const blurredRef = useRef(false);
  const changedWhileHiddenRef = useRef(false);

  // First load, and any change of filter, search or sort: a new first page from the
  // history kept for the account (fresh=false). While the screen is hidden (e.g. on
  // the Sort and filter page) the change waits for the return, which loads it.
  useEffect(() => {
    if (noLinkedCustomer) return;
    if (!screenFocusedRef.current) {
      changedWhileHiddenRef.current = true;
      return;
    }
    setCurrentOffset(0);
    void fetchDispatches(0, false);
  }, [fetchDispatches, noLinkedCustomer]);

  // A real return to the screen (after a blur, e.g. back from an edit) loads once.
  useFocusEffect(
    useCallback(() => {
      screenFocusedRef.current = true;
      if (blurredRef.current) {
        // Filters applied while away are served like an inline change (fresh=false);
        // a revisit with the same request reads the server again.
        const fresh = !changedWhileHiddenRef.current;
        blurredRef.current = false;
        changedWhileHiddenRef.current = false;
        if (!noLinkedCustomer) void fetchDispatchesRef.current(0, false, fresh, true);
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
    setIsRefreshing(true);
    // The offset stays until the answer sets it: a failed refresh keeps the rows, and the offset after them.
    void fetchDispatches(0, false, true);
  }, [fetchDispatches, noLinkedCustomer]);

  const handleLoadMore = useCallback(() => {
    if (!noLinkedCustomer && !isLoadingMore && hasMore && !isLoading) {
      setLoadMoreFailed(false);
      void fetchDispatches(currentOffset, true);
    }
  }, [noLinkedCustomer, isLoadingMore, hasMore, isLoading, currentOffset, fetchDispatches]);

  // Reaching the end of the list asks for the next page, but not again right after one failed: the footer's
  // Try again is the way (otherwise a dead connection would be retried in a loop).
  const handleEndReached = useCallback(() => {
    if (!loadMoreFailed) handleLoadMore();
  }, [loadMoreFailed, handleLoadMore]);

  const handleDispatchPress = useCallback((dispatch: Dispatch) => {
    router.push(`/dispatch-details/${dispatch.dispatch_id}`);
  }, []);

  // Resets the form first (a new dispatch never carries what an earlier form left) and ignores a second tap.
  const handleCreateDispatch = useOpenNewDispatchForm();

  // One card. The animation is for one row at a time and is skipped under Reduce Motion (§9).
  const handleToggle = useCallback((dispatchId: string) => {
    setOpen(previous => {
      const flipped = new Set(previous.flipped);
      if (flipped.has(dispatchId)) flipped.delete(dispatchId);
      else flipped.add(dispatchId);
      return { ...previous, flipped };
    });
  }, []);
  const handleCardToggle = useCallback((dispatchId: string) => {
    animateExpand(reduceMotion);
    handleToggle(dispatchId);
  }, [reduceMotion, handleToggle]);

  // The next step for every card and item, also those loaded later; what was flipped by hand is cleared. Not
  // animated: it changes the whole list (§9).
  const handleToggleAllExpanded = useCallback(() => {
    setOpen(previous => ({ step: ITEM_LINES_STEPS[previous.step].next, flipped: new Set() }));
    setOpenLines(new Set());
  }, []);

  // ============================================================================
  // FLATTENED DATA (for FlashList)
  // ============================================================================

  const flattenedData = useMemo((): FlattenedItem<Dispatch>[] => {
    if (dispatches.length === 0) return [];

    // Sorted by number: a flat list in the order the rows arrived. Date sections
    // would pull same-day dispatches together and break the number order.
    if (sortedByNumber) {
      return dispatches.map(dispatch => ({
        type: 'card' as const,
        data: dispatch,
        key: dispatch.dispatch_id || dispatch.id,
      }));
    }

    // Group by date for section headers
    const groups: Record<string, Dispatch[]> = {};
    dispatches.forEach(dispatch => {
      const dateKey = formatSectionDate(dispatch.disp_date);
      if (!groups[dateKey]) {
        groups[dateKey] = [];
      }
      groups[dateKey].push(dispatch);
    });

    const sections: SectionData<Dispatch>[] = Object.entries(groups).map(([title, data]) => ({
      title,
      data,
    }));

    return flattenSections(sections, (dispatch) => dispatch.dispatch_id || dispatch.id);
  }, [dispatches, sortedByNumber]);

  // The one-line view sorted by date holds the heading of the day at the top under the header (WH-673, section 21);
  // not the cards, and sorted by number there are no headings.
  const dayIndices = useMemo((): readonly number[] => {
    if (!linesShown || sortedByNumber) return NO_DAYS;
    const indices: number[] = [];
    flattenedData.forEach((item, index) => {
      if (item.type === 'header') indices.push(index);
    });
    return indices;
  }, [flattenedData, linesShown, sortedByNumber]);
  const dayTrack = useHeldDayTrack(listRef, dayIndices);

  // Print: the same dialog as the GRN list. A job sent is a short confirmation; a failure is thrown, so the dialog stays open
  // and shows it; an unconfirmed job closes the dialog with a dialog of its own (never sent again on a guess).
  const [showPrintDialog, setShowPrintDialog] = useState(false);
  const [selectedForPrint, setSelectedForPrint] = useState('');
  const printJobsSheetRef = useRef<PrintJobsBottomSheetRef>(null);

  const handlePrint = useCallback((dispatch: Dispatch) => {
    setSelectedForPrint(dispatch.disp_no ?? '');
    setShowPrintDialog(true);
  }, []);

  const handlePrintConfirm = useCallback(async (start: string, end: string) => {
    const result = await printDispatchRange(start, end);
    if (result.success) {
      showToast(
        result.print_job?.cups_job_id
          ? translate('dispatch.details.printSentWithJob', { job: String(result.print_job.cups_job_id) })
          : translate('dispatch.details.printSent')
      );
      return;
    }
    if (result.unconfirmed) {
      showAlert(translate('grn.review.printUnconfirmedTitle'), printFailureMessage(result));
      return;
    }
    throw new Error(printFailureMessage(result));
  }, []);

  const keyExtractor = useCallback((item: FlattenedItem<Dispatch>) => item.key, []);

  // The one-line view's columns, sized over every dispatch in view.
  const tableScreen = useTableLayout();
  const linesFit = useMemo(() => dispatchLinesFit(tableScreen, dispatches), [tableScreen, dispatches]);
  const linesAllOpen = open.step === 'lineDetails';
  // Lines and cards never share a recycled cell.
  const itemTypeOf = useCallback(
    (item: FlattenedItem<Dispatch>) => (item.type === 'card' && linesShown ? 'itemLines' : getItemType(item)),
    [linesShown]
  );

  // Offline with no failed refresh: the first heading (or, with no headings, the top of the list) says when the
  // cards were loaded (§14.9). A failed refresh says it in its strip instead.
  const offlineUpdatedAt = (isOffline || fromSavedCopy) && !refreshError ? loadedAt : undefined;

  const renderItem = useCallback(({ item, index }: { item: FlattenedItem<Dispatch>; index: number }) => {
    if (item.type === 'header') {
      return <SectionHeader title={item.title} count={item.count} showCount={showDayCount} updatedAt={index === 0 ? offlineUpdatedAt : undefined} />;
    }

    if (linesShown) {
      return (
        <DispatchItemLines
          dispatch={item.data}
          fit={linesFit}
          words={words}
          showCustomer={showCustomerNames}
          showDate={sortedByNumber}
          openLines={openLines}
          allLinesOpen={linesAllOpen}
          onToggleLine={handleToggleLine}
          onOpen={handleDispatchPress}
          onViewGRN={openGrnAtDispatch}
        />
      );
    }

    return (
      <MemoizedDispatchItem
        dispatch={item.data}
        onPress={handleDispatchPress}
        canPrint={canPrint}
        onPrint={handlePrint}
        expanded={isOpen(open, item.key)}
        onToggle={handleCardToggle}
        openLines={openLines}
        allLinesOpen={linesAllOpen}
        onToggleLine={handleToggleLine}
        words={words}
        onViewGRN={openGrnAtDispatch}
        showDate={sortedByNumber}
      />
    );
  }, [handleDispatchPress, canPrint, handlePrint, open, handleCardToggle, openLines, handleToggleLine, words, offlineUpdatedAt, sortedByNumber, showDayCount, linesShown, linesFit, linesAllOpen, showCustomerNames]);

  const ListFooter = useMemo(() => {
    if (loadMoreFailed && !isLoadingMore) {
      return (
        <LoadMoreErrorFooter
          message={translate('lists.dispatch.loadMoreFailed')}
          retryLabel={translate('lists.dispatch.retryMore')}
          onRetry={handleLoadMore}
          testID="dispatch-load-more-error"
        />
      );
    }
    if (!isLoadingMore) return null;
    return (
      <View style={styles.footerLoader} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={t.brand.tint} />
        <Text style={styles.footerLoaderText}>{translate('lists.dispatch.loadingMore')}</Text>
      </View>
    );
  }, [isLoadingMore, loadMoreFailed, handleLoadMore, styles, t]);

  // The top of the list: in a flat list (sorted by number, so no headings), the offline line.
  const flat = flattenedData.length > 0 && flattenedData[0].type === 'card';
  // Above the headings, one clear match of a misspelled search (WH-671, GRN design 4.1).
  const listHeader = useMemo(() => {
    const updated = flat ? offlineUpdatedAt : undefined;
    if (updated === undefined && !correctionLine) return null;
    return (
      <>
        {updated !== undefined ? <LastUpdatedLine at={updated} top withDate testID="dispatch-last-updated" /> : null}
        {correctionLine ? <Text style={styles.searchNote} testID="dispatch-smart-search-line">{correctionLine}</Text> : null}
      </>
    );
  }, [flat, offlineUpdatedAt, correctionLine, styles]);

  // The capped-history footnote while it applies, above the list or the empty state, so it also shows with no rows:
  // "no match" would otherwise read as covering the whole history (§14.9).
  const historyNote = historyLimited ? (
    <Text style={styles.historyNote} testID="dispatch-history-limited">
      {translate('lists.dispatch.historyLimited', { count: localizeDigits(String(CUSTOMER_DISPATCH_MAX)) })}
    </Text>
  ) : null;

  // ============================================================================
  // RENDER
  // ============================================================================

  const showsSkeleton = isLoading && dispatches.length === 0;
  const showsRows = !showsSkeleton && dispatches.length > 0;
  const showsLoadError = !showsSkeleton && dispatches.length === 0 && loadError;
  useReloadWhenVerified(showsLoadError, handleRefresh);
  // The rows are covered while they are not the answer to a search, greyed while a filter or sort loads, and held until
  // the list has placed those of newly chosen names (WH-671, GRN design 2.3, 2.5).
  const requestKey = JSON.stringify([request, customerId ?? null]);
  const chosenNames = JSON.stringify([idsOf(request.p_filters?.customer_ids) ?? [], idsOf(request.p_filters?.item_ids) ?? []]);
  const { outdated, searchPending, settling, namesCover, showSettledRows } = useSearchCover(smartSearch, {
    requestKey,
    hasSearchText: filters.search.trim() !== '',
    showsRows,
    chosenNames,
    // Other customers or items clear the list and show a spinner until their answer (WH-673).
    coverNameChanges: true,
  });
  // Development builds, temporary (WH-673): each is noted when its draw is in place; none of it draws anything.
  const timedNames = useRef(chosenNames);
  useLayoutEffect(() => {
    if (timedNames.current === chosenNames) return;
    timedNames.current = chosenNames;
    switchTiming.namesChanged();
  }, [chosenNames]);
  useLayoutEffect(() => {
    if (!outdated && !searchPending && namesCover === null && settling === null) switchTiming.coverOff();
  });
  useLayoutEffect(() => {
    switchTiming.rows(flattenedData.length, dispatches);
  });
  const pickTimedName = useCallback(
    (...picked: Parameters<typeof pickName>) => {
      switchTiming.start('name');
      pickName(...picked);
    },
    [pickName]
  );
  // New results load over the rows on screen (a filter, sort or search changed), or behind the cleared area: the
  // header's thin line says so, as on the GRN list. Not while a change of customer or item has its own spinner (WH-673).
  const reloading = isLoading && !isRefreshing && ((smartSearch.answeredRequest !== null && !loadError) || searchPending);
  // Over the cards the header scrolls away; while a search, filter or sort loads it stays (WH-441), not during a
  // pull to refresh (as on the GRN list).
  const scrollAway = useHeaderScrollAway({ listShown: showsRows, busy: reloading });
  const { onScroll: scrollAwayOnScroll } = scrollAway;
  const { onScroll: dayTrackOnScroll, measure: measureDays } = dayTrack;
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollAwayOnScroll(event);
      dayTrackOnScroll(event);
    },
    [scrollAwayOnScroll, dayTrackOnScroll]
  );
  const handleLayoutCommitted = useCallback(() => {
    showSettledRows();
    measureDays();
  }, [showSettledRows, measureDays]);
  // The held day heading goes with the rows: not while they are covered (WH-673, section 21, point 7).
  const rowsCovered = searchPending || namesCover !== null || settling === 'covered';
  const renderHeldDay = useCallback(
    (day: number) => {
      const item = flattenedData[dayIndices[day] ?? -1];
      return item?.type === 'header' ? <SectionHeader title={item.title} count={item.count} showCount={showDayCount} /> : null;
    },
    [flattenedData, dayIndices, showDayCount]
  );

  // The header, search field and filter bar are shown in every state, so a
  // search or filter can always be changed or cleared.
  const header = (
    <FilteredListHeader
      title={translate('lists.dispatch.title')}
      config={DISPATCH_FILTERS}
      filters={filters}
      loading={isLoading}
      onRefresh={handleRefresh}
      busy={reloading && namesCover === null}
      expand={{
        // The button's icon and label are what the next tap shows (WH-673).
        expanded: ITEM_LINES_STEPS[open.step].expanded,
        look: { icon: ITEM_LINES_STEPS[open.step].icon, label: translate(ITEM_LINES_STEPS[open.step].labels.dispatch) },
        onToggle: handleToggleAllExpanded,
        nounPlural: 'dispatches',
        disabled: dispatches.length === 0,
      }}
      scrollAway={scrollAway}
      searchSuggestions={suggestions.binding}
      searchOnEnter
      revealPill={revealPill}
    />
  );
  // Under the header, in view while it is away: the capped-history note (also over the empty state), a failed
  // refresh of the dispatches on screen and, last, the one-line view's heading row (WH-673).
  const between = (
    <>
      {!showsSkeleton && !showsLoadError ? historyNote : null}
      {/* A refresh failed: the dispatches loaded before stay, with Try again (§14.9) */}
      {showsRows && refreshError ? (
        <StaleListStrip
          title={translate('lists.dispatch.staleTitle')}
          text={translate('lists.dispatch.staleText', { time: formatLoadedAt(loadedAt) })}
          retryLabel={translate('lists.dispatch.retryRefresh')}
          onRetry={handleRefresh}
          retrying={isRefreshing}
          testID="dispatch-stale-strip"
        />
      ) : null}
      {showsRows && linesShown ? <DispatchItemLinesHeading fit={linesFit} /> : null}
    </>
  );

  let content: React.ReactNode;
  if (showsSkeleton) {
    // First load, or a new first page with no rows on screen: skeleton, never an empty or no-match state while the answer is pending.
    // Later loads keep the rows on screen while the new ones arrive.
    content = linesShown ? <ItemLinesSkeleton testID="dispatch-item-lines-skeleton" /> : <ListSkeleton count={5} metricsCount={3} />;
  } else if (showsRows) {
    content = (
      // Development builds, temporary (WH-673): the touch.
      <View style={styles.listHold} onTouchStart={__DEV__ ? () => switchTiming.touched() : undefined}>
        <FlashList
          ref={listRef}
          data={flattenedData}
          // Re-sorted lists must not stay anchored on the row that was on top before.
          maintainVisibleContentPosition={{ disabled: true }}
          renderItem={renderItem}
          // Development builds, temporary (WH-673): the timing calls.
          onCommitLayoutEffect={() => {
            switchTiming.placed();
            handleLayoutCommitted();
          }}
          onContentSizeChange={__DEV__ ? () => switchTiming.placed() : undefined}
          keyExtractor={keyExtractor}
          getItemType={itemTypeOf}
          extraData={{ canPrint, handlePrint, handleDispatchPress, open, openLines, words, offlineUpdatedAt, sortedByNumber, showDayCount, linesFit, showCustomerNames }}
          // While the header lies over the cards they start that much lower inside, so none moves.
          contentContainerStyle={scrollAway.inset > 0 ? [styles.listContent, { paddingTop: space.sm + scrollAway.inset }] : styles.listContent}
          onScroll={handleScroll}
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
          onEndReached={handleEndReached}
          onEndReachedThreshold={DEFAULT_LIST_CONFIG.onEndReachedThreshold}
          ListHeaderComponent={listHeader}
          ListFooterComponent={ListFooter}
          showsVerticalScrollIndicator={false}
        />
        {dayIndices.length > 0 && !rowsCovered ? <HeldDayHeading track={dayTrack} scrollAway={scrollAway} renderHeading={renderHeldDay} /> : null}
      </View>
    );
  } else if (showsLoadError) {
    content = (
      <ErrorStateView
        presentation="inline"
        title={translate('lists.dispatch.loadFailedTitle')}
        message={translate('common.checkConnection')}
        onRetry={handleRefresh}
      />
    );
  } else if (smart?.similar && smart.similar.length > 0 && smart.requestKey === requestKey && filters.search.trim()) {
    // Several close names: offered to tap in place of the centred "no match" (WH-671, GRN design 4.2).
    const search = filters.search.trim();
    content = <SimilarNamesBlock list="dispatch" search={search} names={smart.similar} onPick={name => pickTimedName(name, search)} onClear={filters.clear} />;
  } else {
    content = (
      <ListEmptyState
        {...filteredEmptyProps(filters, 'dispatches')}
        emptyIcon="truck-delivery-outline"
        emptyTitle={translate('lists.dispatch.emptyTitle')}
        emptySubtitle={canCreateDispatch ? translate('lists.dispatch.emptyCreator') : translate('lists.dispatch.emptyViewer')}
        showCreateButton={canCreateDispatch}
        createButtonLabel={translate('lists.dispatch.create')}
        onCreatePress={handleCreateDispatch}
      />
    );
  }

  return (
    <SheetScreen
      ref={listAreaRef}
      onLayout={measureKeyboardLift}
      style={[styles.container, { marginBottom: keyboardLift }]}
      overlays={<PrintJobsBottomSheet ref={printJobsSheetRef} />}
    >
      <ScrollAwayHeader scrollAway={scrollAway} header={header} between={between} />
      {/* The rows are cleared while they are not the search result or the chosen names, greyed while a new date or sort
          loads (WH-671, WH-673). */}
      <ListRowsHold
        list="dispatch"
        channel={suggestions}
        greyed={showsRows && !searchPending && (outdated || settling === 'greyed')}
        pendingSearch={searchPending || namesCover !== null || settling === 'covered' ? requestKey : null}
        namesCover={namesCover}
        placeholder={linesShown ? <ItemLinesSkeleton testID="dispatch-item-lines-skeleton" /> : <ListSkeleton count={5} metricsCount={3} />}
        top={scrollAway.inset}
      >
        {content}
      </ListRowsHold>

      {/* Print dialog; its jobs sheet is among the overlays */}
      <PrintRangeDialog
        visible={showPrintDialog}
        onDismiss={() => setShowPrintDialog(false)}
        onConfirm={handlePrintConfirm}
        title={translate('dispatch.details.printTitle')}
        defaultNumber={selectedForPrint}
        entity="dispatch"
        placeholder={translate('dispatch.review.printPlaceholder', { example: 'I4613' })}
        onViewJobs={() => {
          setShowPrintDialog(false);
          printJobsSheetRef.current?.open();
        }}
      />

      {/* Names to choose under the search field while typing (WH-671), over the filter bar and the list. */}
      <SearchSuggestions list="dispatch" channel={suggestions} loadLocal={loadLocalNames} load={loadNames} onPick={pickTimedName} />

      {/* Development builds, temporary (WH-673): the switch's timings. */}
      {__DEV__ ? <SwitchTimingPanel /> : null}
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
  listContent: {
    paddingTop: space.sm,
    // Room for the floating create button on the tab screen
    paddingBottom: FAB_CLEARANCE,
  },
  // Section header: footnote, capitals, text.secondary, letter spacing 0.5 (§4, §13.6)
  sectionHeader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingHorizontal: layout.marginCompact,
    paddingVertical: space.sm,
    backgroundColor: t.background.base,
  },
  sectionTitle: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    textTransform: 'uppercase' as const,
    letterSpacing: trackedText(0.5),
    color: t.text.secondary,
  },
  // Plain count badge: brand.fill with brand.onFill (§13.5)
  sectionBadge: {
    borderRadius: radius.pill,
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    backgroundColor: t.brand.fill,
  },
  sectionCount: {
    ...typography.caption1,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums' as const],
    color: t.brand.onFill,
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
  // A lasting fact about the list (§14.9): footnote, text.secondary, inside the list's padding
  listHold: { flex: 1 },
  // One clear match of a misspelled search (GRN design 4.1): footnote, text.secondary, left, at the sides of the headings.
  searchNote: {
    ...typography.footnote,
    color: t.text.secondary,
    paddingHorizontal: layout.marginCompact,
    paddingBottom: space.xs,
  },
  historyNote: {
    ...typography.footnote,
    color: t.text.secondary,
    paddingHorizontal: layout.marginCompact,
    paddingTop: space.sm,
    paddingBottom: space.xs,
  },
});

/** Offline the list is only its title row and the needs-a-connection state: nothing is fetched or kept (WH-381). */
const DispatchFlashList: React.FC<DispatchFlashListProps> = props => {
  const needsConnection = useListNeedsConnection();
  const { isCustomerAccount, assignedCustomerIds = [] } = useRoleBasedAccess();
  const noLinkedCustomer = Boolean(isCustomerAccount) && !props.customerId && assignedCustomerIds.length === 0;
  const { contact, facilityName } = useFacilityContact(!needsConnection && noLinkedCustomer);
  const styles = useThemedStyles(makeStyles);
  if (needsConnection) return <ListNeedsConnection title={translate('lists.dispatch.title')} testID="dispatch-needs-connection" />;
  if (noLinkedCustomer) {
    return (
      <View style={styles.container}>
        <ListTitleRow title={translate('lists.dispatch.title')} />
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
  return <DispatchFlashListOnline {...props} />;
};

export default DispatchFlashList;
