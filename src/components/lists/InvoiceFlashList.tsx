/**
 * InvoiceFlashList - FlashList Implementation (2025 Best Practices)
 *
 * IMPORTANT: This component is built from scratch following FlashList best practices.
 * Do NOT copy patterns from InvoiceList.tsx.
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
 * @module lists/InvoiceFlashList
 */

import { createLogger } from '@/utils/logger';
import React, { useState, useEffect, useCallback, useLayoutEffect, useRef, useMemo } from 'react';
import { View, Text, RefreshControl } from 'react-native';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { ActivityIndicator } from 'react-native-paper';
import { router, useFocusEffect } from 'expo-router';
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
import { getAssignedCustomerInvoices, getInvoicesList, type Invoice, type InvoiceListResponse } from '@/services/invoice-service';
import { backendHasFeature } from '@/config/backendFeatures';

// Components
import { MemoizedInvoiceItem } from '@/components/list-items';

// State
import { useAppSelector, useAppDispatch } from '@/store/hooks';
import { resetForm as resetInvoiceForm } from '@/store/slices/invoiceFormSlice';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { ListNeedsConnection, useListNeedsConnection } from './ListNeedsConnection';
import { useReloadWhenVerified } from '@/hooks/useReloadWhenVerified';
import { useKeyboardCoverLift } from '@/hooks/useKeyboardCoverLift';
import { usePermissions } from '@/hooks/usePermissions';
import { useCanPrint } from '@/hooks/useCanPrint';
import { PrintRangeDialog } from '@/components/PrintRangeDialog';
import PrintJobsBottomSheet, { type PrintJobsBottomSheetRef } from '@/components/PrintJobsBottomSheet';
import { SheetScreen } from '@/components/common/sheetBehind';
import { printInvoiceRange, printFailureMessage } from '@/services/print-service';
import { printSkippedNote } from '@/features/gst/printSkipped';
import { showToast } from '@/utils/toast';
import { showAlert } from '@/utils/alert';
import { useRoleBasedAccess } from '@/hooks/useRoleBasedAccess';
import { beginNewBill, releaseNewBill } from '@/features/invoice/utils/startNewBill';
import { usePaymentsVisible } from '@/features/payments/usePaymentsVisible';

// Filters, search and sort
import { INVOICE_FILTERS } from '@/features/filters/configs';
import type { InvoiceListRequest } from '@/features/filters/configs/invoice';
import { SearchSuggestions, SimilarNamesBlock } from '@/features/filters/components/SmartSearchNames';
import { ListRowsHold } from '@/features/filters/components/ListRowsHold';
import { answerWithCorrection, useSearchCover, useSmartSearch, type SmartAnswer } from '@/features/filters/useSmartSearch';
import { readSearch } from '@/features/filters/filterModel';
import { useListFilters } from '@/features/filters/useListFilters';
import { FilteredListHeader, filteredEmptyProps } from '@/features/filters/components/FilteredListHeader';
import { ListTitleRow } from '@/features/filters/components/ListTitleRow';
import { listScrollBar, ScrollAwayHeader } from '@/features/filters/components/ScrollAwayHeader';
import { useHeaderScrollAway } from '@/features/filters/useHeaderScrollAway';
import { searchWords } from '@/features/filters/components/HighlightedText';
import { formatCount, formatNumber, formatSectionDate, formatTime } from '@/utils/formatters';
import { t as translate } from '@/i18n';
import { ListEmptyState } from '@/components/list/ListEmptyState';
import { ErrorStateView } from '@/components/ErrorBoundary';
import { LastUpdatedLine, LoadMoreErrorFooter, StaleListStrip } from './ListLoadErrors';

// Theme
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, layout, radius, space, typography, trackedText } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';


const logger = createLogger('InvoiceList');
// ============================================================================
// TYPES
// ============================================================================

export interface InvoiceFlashListProps {
  /** Custom press handler (overrides default navigation) */
  onItemPress?: (invoice: Invoice) => void;
}


/** The request as the rows on screen answer it: with the corrected search when they are a one clear match (WH-671). */
function shownSearchOf(shown: SmartAnswer | null, asked: InvoiceListRequest, askedKey: string): InvoiceListRequest {
  return shown?.correction && shown.requestKey === askedKey ? { ...asked, p_search: shown.correction.correctedSearch } : asked;
}

// ============================================================================
// SECTION HEADER COMPONENT (Memoized)
// ============================================================================

interface SectionHeaderProps {
  title: string;
  count: number;
  /** Offline: when the rows were loaded, shown under the heading (§14.9). */
  updatedAt?: number;
  /** The list's refresh, offered to screen readers on the heading. */
}

// Section header: footnote, capitals, text.secondary (style guide §13.6)
const SectionHeader = React.memo<SectionHeaderProps>(({ title, count, updatedAt }) => {
  const styles = useThemedStyles(makeStyles);
  return (
    <>
      <View
        style={styles.sectionHeader}
        accessible
        accessibilityRole="header"
        accessibilityLabel={translate('lists.section.label', { title, countText: formatCount(count, 'invoice') })}
      >
        <Text style={styles.sectionTitle}>{title}</Text>
        <View style={styles.sectionBadge}>
          <Text style={styles.sectionCount} maxFontSizeMultiplier={1.6}>{formatNumber(count)}</Text>
        </View>
      </View>
      {updatedAt !== undefined ? <LastUpdatedLine at={updatedAt} withDate testID="invoice-last-updated" /> : null}
    </>
  );
});

SectionHeader.displayName = 'SectionHeader';

// ============================================================================
// MAIN COMPONENT
// ============================================================================

const InvoiceFlashListOnline: React.FC<InvoiceFlashListProps> = ({ onItemPress }) => {
  const listRef = useRef<FlashListRef<FlattenedItem<Invoice>>>(null);

  // Theme
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();

  // User state & permissions
  const { userProfile } = useAppSelector(state => state.auth);
  const dispatch = useAppDispatch();
  const { canCreate } = usePermissions();
  // WH-143: the status tag shows only while payments are on (the server sends no status to staff).
  const showPayment = usePaymentsVisible();
  const { canManageOrders: isWarehouseRole, isCustomerAccount, assignedCustomerIds = [] } = useRoleBasedAccess();
  const noLinkedCustomer = Boolean(isCustomerAccount) && assignedCustomerIds.length === 0;
  const assignedCustomerNames = useMemo(
    () => Object.fromEntries((userProfile?.assignedCustomers ?? []).map(customer => [customer.id, customer.name])),
    [userProfile?.assignedCustomers]
  );
  const canCreateInvoice = canCreate;
  const canPrint = useCanPrint();

  // Filters, search and sort
  const filters = useListFilters(INVOICE_FILTERS);
  const { request, sort } = filters;
  const sortedByDate = sort?.field === 'inv_date';
  const isOffline = useIsOffline();
  // The smart search, as on the GRN list (WH-671), with customer names only. A server that cannot give only those
  // searches as before: while typing, with no names.
  const smartOn = backendHasFeature('searchNamesByKind');
  const smartSearch = useSmartSearch(filters, { isOffline, kind: 'customer' });
  const { suggestions, loadLocalNames, loadNames, pickName, revealPill, smart, shownSmart, showSmartAnswer, correctionLine, setAnsweredRequest } = smartSearch;
  const correctedSearch = smart?.correction?.correctedSearch;
  // A corrected search is bold as the server sent it.
  const words = useMemo(
    () => searchWords(correctedSearch ?? readSearch(INVOICE_FILTERS, filters.values).text),
    [filters.values, correctedSearch]
  );

  // List state
  const [invoices, setInvoices] = useState<Invoice[]>([]);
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
  // While the keyboard is up the list area ends at its top (WH-261), so the no-match state is centred above it.
  // The room comes back as the keyboard starts to go, so rows do not move once they are seen (WH-662, WH-671).
  const { ref: listAreaRef, lift: keyboardLift, onLayout: measureKeyboardLift } = useKeyboardCoverLift({ releaseOnWillHide: true });
  /** The request the rows on screen answer, so a failed refresh of it keeps them and a failed new filter does not. */
  const shownRequest = useRef<string | null>(null);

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
      setInvoices([]);
      setHasMore(false);
      shownRequest.current = null;
      showSmartAnswer(null);
      setRefreshError(false);
      setLoadError(true);
      setAnsweredRequest(requestKey);
    }
  }, [showSmartAnswer, setAnsweredRequest]);
  // `fresh`: pull to refresh and a return to the screen read the server again;
  // a customer account's next page, sort and search use the history kept for it.
  const fetchInvoices = useCallback(async (offset = 0, append = false, fresh = false) => {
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
    const requestKey = JSON.stringify(request);
    try {
      if (append) setIsLoadingMore(true);
      else setIsLoading(true);

      // The all-customers list is for warehouse roles; customer accounts read
      // their assigned customers' invoices.
      const load = (asked: InvoiceListRequest): Promise<InvoiceListResponse> => {
        const params = { ...asked, p_limit: 20, p_offset: offset };
        return isWarehouseRole
          ? getInvoicesList(params)
          : getAssignedCustomerInvoices(assignedCustomerIds, { ...params, customerNames: assignedCustomerNames, p_fresh: fresh });
      };
      // The exact search, then close names when it found nothing (WH-671, as on the GRN list). Loading stays on until
      // this is known, so "no match" never flashes first. More rows of a corrected search come from the corrected search.
      const answer = await answerWithCorrection({
        kind: 'customer',
        searched: append ? undefined : request.p_search,
        requestKey,
        exact: () => load(append ? shownSearchOf(shownSmart.current, request, requestKey) : request),
        foundNothing: found => Boolean(found.success && found.data && (found.data.invoices ?? []).length === 0),
        corrected: search => load({ ...request, p_search: search }),
        hasRows: found => Boolean(found.success && found.data && (found.data.invoices ?? []).length > 0),
        chosen: { customers: request.p_customer_ids },
        current: () => isMountedRef.current && requestId === latestRequest.current,
      });
      if (!answer) return;
      const { result, smartAnswer } = answer;

      if (!result.success || !result.data) throw new Error(result.message || 'Failed to load invoices');
      const page = result.data.invoices ?? [];
      if (append) {
        setInvoices(prev => {
          const known = new Set(prev.map(invoice => invoice.invoice_id));
          return [...prev, ...page.filter(invoice => !known.has(invoice.invoice_id))];
        });
      } else {
        setInvoices(page);
        showSmartAnswer(smartAnswer);
        setLoadError(false);
        setRefreshError(false);
        setLoadMoreFailed(false);
        setLoadedAt(Date.now());
        shownRequest.current = requestKey;
        setAnsweredRequest(requestKey);
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
      }
      setHasMore(result.data.pagination.has_more);
      setCurrentOffset(offset + page.length);
    } catch (err: unknown) {
      if (!isMountedRef.current || requestId !== latestRequest.current) return;
      // Development only, and through the redacting logger: the text is the server's and can name a table, a function or the facility's address.
      logger.warn('List did not load', err instanceof Error ? err.message : err);
      showLoadFailure(append, requestKey);
    } finally {
      if (isMountedRef.current && requestId === latestRequest.current) {
        setIsLoading(false);
        setIsRefreshing(false);
        setIsLoadingMore(false);
      }
    }
  }, [request, isWarehouseRole, assignedCustomerIds, assignedCustomerNames, noLinkedCustomer, showLoadFailure, shownSmart, showSmartAnswer, setAnsweredRequest]);

  // One owner for loading the first page. The newest request is kept in a ref so the
  // focus callback below never changes identity: expo-router reruns a focus effect
  // whose callback changes while the screen is focused, which would count a filter
  // change as a return to the screen and load twice.
  const fetchInvoicesRef = useRef(fetchInvoices);
  useLayoutEffect(() => {
    fetchInvoicesRef.current = fetchInvoices;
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
    void fetchInvoices(0, false);
  }, [fetchInvoices, noLinkedCustomer]);

  // Set by the first tap on "Create invoice" until the list is in front again:
  // a second tap opened a second step 1 and reset the form the first one had
  // started (its suggested number was lost).

  // A real return to the screen (after a blur, e.g. back from an invoice) loads once.
  useFocusEffect(
    useCallback(() => {
      screenFocusedRef.current = true;
      releaseNewBill();
      if (blurredRef.current) {
        // Filters applied while away are served like an inline change (fresh=false);
        // a revisit with the same request reads the server again.
        const fresh = !changedWhileHiddenRef.current;
        blurredRef.current = false;
        changedWhileHiddenRef.current = false;
        if (!noLinkedCustomer) void fetchInvoicesRef.current(0, false, fresh);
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
    void fetchInvoices(0, false, true);
  }, [fetchInvoices, noLinkedCustomer]);

  const handleLoadMore = useCallback(() => {
    if (!noLinkedCustomer && !isLoadingMore && hasMore && !isLoading) {
      setLoadMoreFailed(false);
      void fetchInvoices(currentOffset, true);
    }
  }, [noLinkedCustomer, isLoadingMore, hasMore, isLoading, currentOffset, fetchInvoices]);

  // Reaching the end of the list asks for the next page, but not again right after one failed: the footer's
  // Try again is the way (otherwise a dead connection would be retried in a loop).
  const handleEndReached = useCallback(() => {
    if (!loadMoreFailed) handleLoadMore();
  }, [loadMoreFailed, handleLoadMore]);

  const handleInvoicePress = useCallback((invoice: Invoice) => {
    if (onItemPress) {
      onItemPress(invoice);
    } else {
      router.push(`/invoice-details/${invoice.invoice_id}`);
    }
  }, [onItemPress]);

  const handleCreateInvoice = useCallback(async () => {
    // The open-form check (J1) and the GST check (WH-205), before and after the server answers; one busy flag with the tab's button.
    if ((await beginNewBill(userProfile?.role, () => screenFocusedRef.current)) !== 'go') return;
    dispatch(resetInvoiceForm());
    router.push('/invoice-form/step1');
  }, [dispatch, userProfile?.role]);
  const onCreateInvoicePress = useCallback(() => {
    void handleCreateInvoice();
  }, [handleCreateInvoice]);

  // Print: the same dialog as the GRN list. A job sent is a short confirmation; a failure is thrown, so the dialog stays open
  // and shows it; an unconfirmed job closes the dialog with a dialog of its own (never sent again on a guess).
  const [showPrintDialog, setShowPrintDialog] = useState(false);
  const [selectedForPrint, setSelectedForPrint] = useState<{ number: string; finYear?: number }>({ number: '' });
  const printJobsSheetRef = useRef<PrintJobsBottomSheetRef>(null);

  const handlePrint = useCallback((invoice: Invoice) => {
    // '2025-26' -> 2025; a year that is not a number is left out (the backend then uses the current year).
    const fy: unknown = invoice.financial_year;
    const parsed = typeof fy === 'string' ? parseInt(fy.split('-')[0], 10) : fy;
    setSelectedForPrint({
      number: String(invoice.invoice_number ?? ''),
      finYear: typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : undefined,
    });
    setShowPrintDialog(true);
  }, []);

  const handlePrintConfirm = useCallback(async (start: string, end: string) => {
    const result = await printInvoiceRange(start, end, selectedForPrint.finYear);
    if (result.success) {
      showToast(
        result.print_job?.cups_job_id
          ? translate('invoice.print.sentWithJob', { job: String(result.print_job.cups_job_id) })
          : translate('invoice.print.sent')
      );
      // WH-151: invoices the form did not print are named in the dialog, which stays open until it is closed.
      return printSkippedNote(result) ?? undefined;
    }
    if (result.unconfirmed) {
      showAlert(translate('grn.review.printUnconfirmedTitle'), printFailureMessage(result));
      return;
    }
    throw new Error(printFailureMessage(result));
  }, [selectedForPrint.finYear]);

  // ============================================================================
  // FLATTENED DATA (for FlashList)
  // ============================================================================

  const flattenedData = useMemo((): FlattenedItem<Invoice>[] => {
    if (invoices.length === 0) return [];

    // Date headings only when sorted by date: in any other order they would
    // pull same-day invoices together and break that order.
    if (!sortedByDate) {
      return invoices.map(invoice => ({ type: 'card' as const, data: invoice, key: invoice.invoice_id }));
    }

    const groups: Record<string, Invoice[]> = {};
    invoices.forEach(invoice => {
      const formattedDate = formatSectionDate(invoice.invoice_date);
      if (!groups[formattedDate]) {
        groups[formattedDate] = [];
      }
      groups[formattedDate].push(invoice);
    });

    const sections: SectionData<Invoice>[] = Object.entries(groups).map(([title, data]) => ({
      title,
      data,
    }));

    return flattenSections(sections, (invoice) => invoice.invoice_id);
  }, [invoices, sortedByDate]);

  const keyExtractor = useCallback((item: FlattenedItem<Invoice>) => item.key, []);

  // Offline with no failed refresh: the first heading (or, with no headings, the top of the list) says when the
  // cards were loaded (§14.9). A failed refresh says it in its strip instead.
  const offlineUpdatedAt = isOffline && !refreshError ?loadedAt : undefined;

  const renderItem = useCallback(({ item, index }: { item: FlattenedItem<Invoice>; index: number }) => {
    if (item.type === 'header') {
      return <SectionHeader title={item.title} count={item.count} updatedAt={index === 0 ? offlineUpdatedAt : undefined} />;
    }

    return (
      <MemoizedInvoiceItem
        invoice={item.data}
        onPress={handleInvoicePress}
        canPrint={canPrint}
        onPrint={handlePrint}
        words={words}
        showPayment={showPayment}
      />
    );
  }, [handleInvoicePress, canPrint, handlePrint, words, offlineUpdatedAt, showPayment]);

  const ListFooter = useMemo(() => {
    if (loadMoreFailed && !isLoadingMore) {
      return (
        <LoadMoreErrorFooter
          message={translate('lists.invoice.loadMoreFailed')}
          retryLabel={translate('lists.invoice.retryMore')}
          onRetry={handleLoadMore}
          testID="invoice-load-more-error"
        />
      );
    }
    if (!isLoadingMore) return null;
    return (
      <View style={styles.footerLoader} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={t.brand.tint} />
        <Text style={styles.footerLoaderText}>{translate('lists.invoice.loadingMore')}</Text>
      </View>
    );
  }, [isLoadingMore, loadMoreFailed, handleLoadMore, styles, t]);

  // Sorted by anything but date there are no headings: the offline line is then the top of the list.
  // Above the headings, one clear match of a misspelled search (WH-671, GRN design 4.1).
  const listHeader = useMemo(() => {
    const updated = !sortedByDate ? offlineUpdatedAt : undefined;
    if (updated === undefined && !correctionLine) return null;
    return (
      <>
        {updated !== undefined ? <LastUpdatedLine at={updated} top withDate testID="invoice-last-updated" /> : null}
        {correctionLine ? <Text style={styles.searchNote} testID="invoice-smart-search-line">{correctionLine}</Text> : null}
      </>
    );
  }, [sortedByDate, offlineUpdatedAt, correctionLine, styles]);

  // ============================================================================
  // RENDER
  // ============================================================================

  const showsSkeleton = isLoading && invoices.length === 0;
  const showsRows = !showsSkeleton && invoices.length > 0;
  const showsLoadError = !showsSkeleton && invoices.length === 0 && loadError;
  useReloadWhenVerified(showsLoadError, handleRefresh);
  // The rows are covered while they are not the answer to a search, greyed while a filter or sort loads, and held until
  // the list has placed those of newly chosen names (WH-671, GRN design 2.3, 2.5).
  const requestKey = JSON.stringify(request);
  const { outdated, searchPending, settling, showSettledRows } = useSearchCover(smartSearch, {
    requestKey,
    hasSearchText: filters.search.trim() !== '',
    showsRows,
    chosenNames: JSON.stringify(request.p_customer_ids ?? []),
  });
  // Over the cards the header scrolls away; while a search, filter or sort loads it stays (WH-441).
  const scrollAway = useHeaderScrollAway({ listShown: showsRows, busy: isLoading });

  // A refresh failed: the invoices loaded before stay, with Try again (§14.9); in view while the header is away.
  const between = showsRows && refreshError ? (
    <StaleListStrip
      title={translate('lists.invoice.staleTitle')}
      text={translate('lists.invoice.staleText', { time: formatTime(new Date(loadedAt)) })}
      retryLabel={translate('lists.invoice.retryRefresh')}
      onRetry={handleRefresh}
      retrying={isRefreshing}
      testID="invoice-stale-strip"
    />
  ) : null;

  let content: React.ReactNode;
  if (showsSkeleton) {
    // First load, or a new first page with no rows on screen: skeleton, never an empty or no-match state while the answer is pending.
    // Later loads keep the rows on screen while the new ones arrive.
    // One wide block under the header stands for the amounts table (ListSkeleton has no table option).
    content = <ListSkeleton count={5} metricsCount={1} showAvatar={false} />;
  } else if (showsRows) {
    content = (
      <View style={styles.listHold}>
        <FlashList
          ref={listRef}
          data={flattenedData}
          // Re-sorted lists must not stay anchored on the row that was on top before.
          maintainVisibleContentPosition={{ disabled: true }}
          renderItem={renderItem}
          onCommitLayoutEffect={showSettledRows}
          keyExtractor={keyExtractor}
          getItemType={getItemType}
          extraData={{ canPrint, handlePrint, handleInvoicePress, words, offlineUpdatedAt }}
          // While the header lies over the cards they start that much lower inside, so none moves.
          contentContainerStyle={scrollAway.inset > 0 ? [styles.listContent, { paddingTop: space.sm + scrollAway.inset }] : styles.listContent}
          onScroll={scrollAway.onScroll}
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
          {...listScrollBar(scrollAway)}
        />
      </View>
    );
  } else if (showsLoadError) {
    content = (
      <ErrorStateView
        presentation="inline"
        title={translate('lists.invoice.loadFailedTitle')}
        message={translate('common.checkConnection')}
        onRetry={handleRefresh}
      />
    );
  } else if (smart?.similar && smart.similar.length > 0 && smart.requestKey === requestKey && filters.search.trim()) {
    // Several close names: offered to tap in place of the centred "no match" (WH-671, GRN design 4.2).
    const search = filters.search.trim();
    content = <SimilarNamesBlock list="invoice" search={search} names={smart.similar} onPick={name => pickName(name, search)} onClear={filters.clear} />;
  } else {
    content = (
      <ListEmptyState
        {...filteredEmptyProps(filters, 'invoices')}
        emptyIcon="file-document-outline"
        emptyTitle={translate('lists.invoice.emptyTitle')}
        emptySubtitle={canCreateInvoice ? translate('lists.invoice.emptyCreator') : translate('lists.invoice.emptyViewer')}
        showCreateButton={canCreateInvoice}
        createButtonLabel={translate('lists.invoice.create')}
        onCreatePress={onCreateInvoicePress}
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
      {/* The header, search field and filter bar are shown in every state; over the cards they scroll away. */}
      <ScrollAwayHeader
        scrollAway={scrollAway}
        header={
          <FilteredListHeader
            title={translate('lists.invoice.title')}
            config={INVOICE_FILTERS}
            filters={filters}
            loading={isLoading}
            onRefresh={handleRefresh}
            scrollAway={scrollAway}
            searchSuggestions={smartOn ? suggestions.binding : undefined}
            searchOnEnter={smartOn}
            revealPill={revealPill}
            createAction={
              canCreateInvoice
                ? { label: translate('lists.invoice.create'), onPress: onCreateInvoicePress, testID: 'create-invoice-fab' }
                : undefined
            }
          />
        }
        between={between}
      />
      {/* The rows are cleared while they are not the search result, greyed while a new filter or sort loads (WH-671). */}
      <ListRowsHold
        list="invoice"
        channel={suggestions}
        greyed={smartOn && showsRows && !searchPending && (outdated || settling === 'greyed')}
        pendingSearch={smartOn && (searchPending || settling === 'covered') ? requestKey : null}
        placeholder={<ListSkeleton count={5} metricsCount={1} showAvatar={false} />}
        top={scrollAway.inset}
      >
        {content}
      </ListRowsHold>

      {/* Print dialog; its jobs sheet is among the overlays */}
      <PrintRangeDialog
        visible={showPrintDialog}
        onDismiss={() => setShowPrintDialog(false)}
        onConfirm={handlePrintConfirm}
        title={translate('invoice.print.titleRange')}
        defaultNumber={selectedForPrint.number}
        entity="invoice"
        placeholder={translate('invoice.print.exampleShort', { example: '2555' })}
        onViewJobs={() => {
          setShowPrintDialog(false);
          printJobsSheetRef.current?.open();
        }}
      />

      {/* Names to choose under the search field while typing (WH-671), over the filter bar and the list. */}
      {smartOn ? <SearchSuggestions list="invoice" channel={suggestions} loadLocal={loadLocalNames} load={loadNames} onPick={pickName} /> : null}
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
  listHold: { flex: 1 },
  // One clear match of a misspelled search (GRN design 4.1): footnote, text.secondary, left, at the sides of the headings.
  searchNote: {
    ...typography.footnote,
    color: t.text.secondary,
    paddingHorizontal: layout.marginCompact,
    paddingBottom: space.xs,
  },
  listContent: {
    paddingTop: space.sm,
    paddingBottom: space.lg,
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
});

/** Offline the list is only its title row and the needs-a-connection state: nothing is fetched or kept (WH-381). */
const InvoiceFlashList: React.FC<InvoiceFlashListProps> = props => {
  const needsConnection = useListNeedsConnection();
  const { isCustomerAccount, assignedCustomerIds = [] } = useRoleBasedAccess();
  const noLinkedCustomer = Boolean(isCustomerAccount) && assignedCustomerIds.length === 0;
  const { contact, facilityName } = useFacilityContact(!needsConnection && noLinkedCustomer);
  const styles = useThemedStyles(makeStyles);
  if (needsConnection) return <ListNeedsConnection title={translate('lists.invoice.title')} testID="invoices-needs-connection" />;
  if (noLinkedCustomer) {
    return (
      <View style={styles.container}>
        <ListTitleRow title={translate('lists.invoice.title')} />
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
  return <InvoiceFlashListOnline {...props} />;
};

export default InvoiceFlashList;
