/**
 * GRN Autocomplete Bottom Sheet
 * Searchable bottom sheet for selecting GRN numbers
 * Used in dispatch form Step 2
 *
 * Bottom sheet per docs/STYLE_GUIDE.md §13.9 (searchable sheet: search field
 * stays visible, scrim behind, Android back closes):
 * - Tap to select GRN
 * - Swipe left to view GRN details
 *
 * Performance optimizations:
 * - CustomKeyboard: Memoized component with local state (prevents parent re-render on keystroke)
 * - GRNListItem: Memoized component (prevents item re-render when list unchanged)
 * - FlatList: Virtualized list (only renders visible items)
 */

import React, { useCallback, useMemo, useRef, useState, useEffect, memo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  Modal,
  FlatList,
  Pressable,
  useWindowDimensions,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { AccessibleSwipeable } from '@/components/common/AccessibleSwipeable';
import { useWindowInsets } from '@/hooks/useBelowCopyBar';
import { useRouter, Href } from 'expo-router';
import { SheetSearchField } from '@/components/common/SheetSearchField';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import {
  fontWeight,
  iconSize,
  layout,
  radius,
  space,
  touchTarget,
  typography,
  trackedText,
  singleLineText,
} from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { searchGRNNumbers, getGRNPrefixesWithStock, getCustomerGRNsWithStock, type GRNPrefixWithStock } from '../services/grnDetailService';
import type { GRNAutocompleteItem } from '@/types/dispatch.types';
import { formatCount, formatDate, formatNumber, formatSpokenDate } from '@/utils/formatters';
import { t as tr, formatIdentifier } from '@/i18n';


/** Fixed row height, used by getItemLayout. */
const GRN_ROW_HEIGHT = 100;

interface GRNAutocompleteBottomSheetProps {
  isVisible: boolean;
  onClose: () => void;
  onSelect: (grn: GRNAutocompleteItem) => void;
  currentValue?: {
    id: string;
    gr_no: string;
  };
  customerId?: string; // The dispatch's customer: only this customer's GRNs are listed and searched
}

const makeStyles = (t: ThemeTokens) => ({
  // Sheet
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end' as const,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: t.overlay.scrim,
  },
  sheetContainer: {
    backgroundColor: t.surface.sheet,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    flex: 1,
    ...t.shadow[4],
  },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingLeft: layout.marginCompact,
    paddingRight: space.xs,
    paddingBottom: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
    gap: space.sm,
  },
  headerTitle: {
    ...typography.headline,
    flex: 1,
    color: t.text.primary,
  },
  closeButton: {
    width: touchTarget,
    height: touchTarget,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderRadius: radius.pill,
  },
  closeButtonPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  hintContainer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.s6,
    paddingHorizontal: layout.marginCompact,
    paddingVertical: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.border.divider,
  },
  hintText: {
    ...typography.footnote,
    flex: 1,
    color: t.text.secondary,
  },
  resultsCountContainer: {
    paddingHorizontal: layout.marginCompact,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  resultsCount: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    textTransform: 'uppercase' as const,
    letterSpacing: trackedText(0.5),
    color: t.text.secondary,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    paddingVertical: space.max,
    paddingHorizontal: space.huge,
  },
  emptyText: {
    ...typography.title3,
    color: t.text.primary,
    marginTop: space.lg,
    textAlign: 'center' as const,
  },
  emptySubtext: {
    ...typography.subhead,
    color: t.text.secondary,
    marginTop: space.sm,
    textAlign: 'center' as const,
  },
  retryButton: {
    minHeight: touchTarget,
    marginTop: space.lg,
    paddingHorizontal: space.lg,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: t.border.button,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  keypadRetryButton: {
    minHeight: Math.max(touchTarget, 48),
    paddingHorizontal: space.lg,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: t.border.button,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  retryButtonPressed: {
    backgroundColor: t.brand.subtle,
  },
  retryText: {
    ...typography.callout,
    color: t.brand.tint,
  },
  scrollView: {
    flex: 1,
  },
  listContent: {
    flexGrow: 1,
    paddingBottom: space.xl,
  },

  // CustomKeyboard
  searchField: {
    marginHorizontal: layout.marginCompact,
    marginVertical: space.md,
  },
  quickInputContainer: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    paddingHorizontal: layout.marginCompact,
    paddingBottom: space.md,
    gap: space.sm,
    justifyContent: 'center' as const,
  },
  quickInputButton: {
    minWidth: touchTarget,
    height: touchTarget,
    paddingHorizontal: space.xs,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: t.border.button,
    backgroundColor: t.surface.card,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  quickInputButtonPressed: {
    backgroundColor: t.brand.subtle,
  },
  // A prefix is one letter or several ("A", "DV"): the button grows with it, side by side with its count.
  prefixButton: {
    flexDirection: 'row' as const,
    gap: space.xs,
    paddingHorizontal: space.sm,
    backgroundColor: t.brand.subtle,
    borderColor: t.brand.subtle,
  },
  prefixButtonPressed: {
    backgroundColor: t.brand.subtleStrong,
  },
  quickInputText: {
    ...typography.callout,
    fontWeight: fontWeight.semibold,
    color: t.text.primary,
  },
  prefixText: {
    color: t.brand.tint,
  },
  prefixCount: {
    ...typography.caption2,
    color: t.brand.tint,
    fontVariant: ['tabular-nums' as const],
  },
  prefixLoadingContainer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: space.sm,
    paddingVertical: space.sm,
    width: '100%' as const,
  },
  // Message on one line (it may wrap), the Try again button on its own line below, so a long message cannot push it off screen.
  noPrefixContainer: {
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: space.sm,
    paddingVertical: space.sm,
    width: '100%' as const,
  },
  noPrefixMessageRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: space.s6,
    maxWidth: '100%' as const,
    // Empty (no customer, the middle of the sheet says it): the row keeps one line of height so the keypad does not move.
    minHeight: typography.footnote.lineHeight,
  },
  keyboardMessage: {
    ...typography.footnote,
    color: t.text.secondary,
    flexShrink: 1,
    textAlign: 'center' as const,
  },

  // GRNListItem
  grnCard: {
    height: GRN_ROW_HEIGHT,
    justifyContent: 'center' as const,
    paddingHorizontal: layout.marginCompact,
    backgroundColor: t.surface.sheet,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  grnCardLast: {
    borderBottomWidth: 0,
  },
  grnCardPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  grnCardSelected: {
    backgroundColor: t.surface.selected,
    borderLeftWidth: 4,
    borderLeftColor: t.brand.tint,
  },
  grnHeader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    marginBottom: space.sm,
  },
  grnTitleRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
  },
  grnNumber: {
    ...typography.headline,
    color: t.text.primary,
    fontVariant: ['tabular-nums' as const],
  },
  grnMeta: {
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
    flexShrink: 1,
  },
  // The date keeps its width; a long customer name beside it is the one that truncates.
  metaBadgeFixed: {
    flexShrink: 0,
  },
  metaText: {
    ...typography.caption1,
    fontWeight: fontWeight.semibold,
    color: t.status.neutral.text,
    flexShrink: 1,
  },
  viewAction: {
    backgroundColor: t.brand.fill,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    width: 80,
    height: '100%' as const,
    gap: space.xs,
  },
  viewActionPressed: {
    backgroundColor: t.brand.fillPressed,
  },
  viewText: {
    ...typography.caption1,
    fontWeight: fontWeight.semibold,
    color: t.brand.onFill,
  },
});

// ============================================================================
// MEMOIZED SUB-COMPONENTS (Performance optimization)
// ============================================================================

/**
 * CustomKeyboard - Manages its own state for instant keystroke response
 * Parent component only receives debounced search queries
 */
interface CustomKeyboardProps {
  prefixes: GRNPrefixWithStock[];
  isPrefixesLoading: boolean;
  /** False until the dispatch has a customer: the keypad then says to choose one instead of "no stock". */
  hasCustomer: boolean;
  /** The sheet already lists GRNs: with no customer the middle of the sheet shows no message, so the keypad row does. */
  hasListedGrns: boolean;
  /** The prefix read failed for a real customer: say so, with Try again, instead of "no stock". */
  prefixesFailed: boolean;
  /** Reads only the prefixes again, so the working list does not flash to its spinner. */
  onRetry: () => void;
  /** `anchorPrefix`: the text starts with a tapped prefix button, so the number must start with it. */
  onSearch: (query: string, anchorPrefix: string) => void;
  onClear: () => void;
}

const CustomKeyboard = memo<CustomKeyboardProps>(({
  prefixes,
  isPrefixesLoading,
  hasCustomer,
  hasListedGrns,
  prefixesFailed,
  onRetry,
  onSearch,
  onClear,
}) => {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  // Local state for instant display - no parent re-render on keystroke
  const [localQuery, setLocalQuery] = useState('');
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The prefix button last tapped; while the text still starts with it the search is anchored to the start.
  const tappedPrefixRef = useRef('');
  /** The tapped prefix while the text still starts with it, else '' (a plain "contains" search). */
  const anchorFor = (text: string) => (tappedPrefixRef.current.length > 0 && text.startsWith(tappedPrefixRef.current) ? tappedPrefixRef.current : '');

  // Handle key press with local state update (instant) + debounced parent callback
  const handleKeyPress = useCallback((char: string) => {
    const newQuery = localQuery + char;
    setLocalQuery(newQuery);

    // Debounce the parent callback
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }
    searchTimeoutRef.current = setTimeout(() => {
      onSearch(newQuery, anchorFor(newQuery));
    }, 150);
  }, [localQuery, onSearch]);

  // Handle prefix tap (replaces entire query)
  const handlePrefixTap = useCallback((prefix: string) => {
    tappedPrefixRef.current = prefix;
    setLocalQuery(prefix);
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }
    searchTimeoutRef.current = setTimeout(() => {
      onSearch(prefix, prefix);
    }, 150);
  }, [onSearch]);

  // Handle backspace
  const handleBackspace = useCallback(() => {
    const newQuery = localQuery.slice(0, -1);
    if (!anchorFor(newQuery)) tappedPrefixRef.current = '';
    setLocalQuery(newQuery);
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }
    searchTimeoutRef.current = setTimeout(() => {
      onSearch(newQuery, anchorFor(newQuery));
    }, 150);
  }, [localQuery, onSearch]);

  // Handle clear
  const handleClear = useCallback(() => {
    tappedPrefixRef.current = '';
    setLocalQuery('');
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }
    onClear();
  }, [onClear]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current);
      }
    };
  }, []);

  // Reset local query when component remounts (modal reopens)
  useEffect(() => {
    setLocalQuery('');
  }, []);


  return (
    <>
      {/* Search field: shows what the prefix keys and number keys typed */}
      <SheetSearchField
        style={styles.searchField}
        value={localQuery}
        placeholder={tr('dispatch.grnSheet.searchPlaceholder')}
        displayLabel={localQuery.length > 0 ? tr('dispatch.grnSheet.searchLabel', { query: localQuery }) : tr('dispatch.grnSheet.searchEmptyLabel')}
        onClear={handleClear}
      />

      {/* Quick Input Keyboard */}
      <View style={styles.quickInputContainer}>
        {isPrefixesLoading ? (
          <View style={styles.prefixLoadingContainer}>
            <ActivityIndicator size="small" color={t.brand.tint} />
            <Text style={styles.keyboardMessage}>{tr('dispatch.grnSheet.loadingPrefixes')}</Text>
          </View>
        ) : prefixes.length > 0 ? (
          <>
            {prefixes.map((prefixItem) => (
              <Pressable
                key={prefixItem.prefix}
                accessibilityRole="button"
                accessibilityLabel={tr('dispatch.grnSheet.usePrefix', { prefix: prefixItem.prefix, count: prefixItem.grnCount })}
                style={({ pressed }) => [
                  styles.quickInputButton,
                  styles.prefixButton,
                  pressed && styles.prefixButtonPressed,
                ]}
                onPress={() => handlePrefixTap(prefixItem.prefix)}
              >
                <Text style={[styles.quickInputText, styles.prefixText]} numberOfLines={1}>{prefixItem.prefix}</Text>
                <Text style={styles.prefixCount} maxFontSizeMultiplier={1.6}>{formatNumber(prefixItem.grnCount)}</Text>
              </Pressable>
            ))}
            {['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map((char) => (
              <Pressable
                key={char}
                accessibilityRole="button"
                accessibilityLabel={tr('dispatch.grnSheet.enterDigit', { digit: char })}
                style={({ pressed }) => [styles.quickInputButton, pressed && styles.quickInputButtonPressed]}
                onPress={() => handleKeyPress(char)}
              >
                <Text style={styles.quickInputText}>{char}</Text>
              </Pressable>
            ))}
          </>
        ) : (
          <View style={styles.noPrefixContainer}>
            <View style={styles.noPrefixMessageRow} testID="grn-keypad-message-row">
              {hasCustomer || hasListedGrns ? (
                <>
                  <Icon name="information" size={iconSize.sm} color={t.icon.secondary} />
                  <Text style={styles.keyboardMessage}>
                    {!hasCustomer
                      ? tr('dispatch.grnSheet.noCustomerMessage')
                      : prefixesFailed
                        ? tr('dispatch.grnSheet.loadFailed')
                        : tr('dispatch.grnSheet.noStockLeft')}
                  </Text>
                </>
              ) : null}
            </View>
            {hasCustomer && prefixesFailed && (
              <Pressable
                onPress={onRetry}
                style={({ pressed }) => [styles.keypadRetryButton, pressed && styles.retryButtonPressed]}
                accessibilityRole="button"
                accessibilityLabel={tr('common.retry')}
                testID="grn-keypad-retry"
              >
                <Text style={styles.retryText}>{tr('common.retry')}</Text>
              </Pressable>
            )}
          </View>
        )}
        <Pressable
          style={({ pressed }) => [styles.quickInputButton, pressed && styles.quickInputButtonPressed]}
          onPress={handleBackspace}
          accessibilityRole="button"
          accessibilityLabel={tr('dispatch.grnSheet.deleteLast')}
        >
          <Icon name="backspace-outline" size={iconSize.md} color={t.icon.primary} />
        </Pressable>
      </View>
    </>
  );
});

CustomKeyboard.displayName = 'CustomKeyboard';

/**
 * GRNListItem - Memoized list item for virtualized FlatList
 */
interface GRNListItemProps {
  item: GRNAutocompleteItem;
  isSelected: boolean;
  isLast: boolean;
  onSelect: (grn: GRNAutocompleteItem) => void;
  onViewDetails: (grn: GRNAutocompleteItem) => void;
}

const GRNListItem = memo<GRNListItemProps>(({
  item,
  isSelected,
  isLast,
  onSelect,
  onViewDetails,
}) => {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();

  const grnDate = useMemo(() => formatDate(item.date), [item.date]);

  const numberText = formatIdentifier(item.gr_no);
  const handlePress = useCallback(() => onSelect(item), [item, onSelect]);
  const handleViewDetails = useCallback(() => onViewDetails(item), [item, onViewDetails]);

  const renderRightActions = useCallback(() => (
    <Pressable
      style={({ pressed }) => [styles.viewAction, pressed && styles.viewActionPressed]}
      onPress={handleViewDetails}
      accessibilityRole="button"
      accessibilityLabel={tr('dispatch.grnSheet.viewGrnNumbered', { number: formatIdentifier(item.gr_no) })}
    >
      <Icon name="eye-outline" size={iconSize.lg} color={t.brand.onFill} />
      <Text style={styles.viewText}>{tr('common.view')}</Text>
    </Pressable>
  ), [styles, t, handleViewDetails, item.gr_no]);

  return (
    <AccessibleSwipeable
      renderRightActions={renderRightActions}
      overshootRight={false}
      friction={2}
      rightThreshold={40}
    >
      <Pressable
        onPress={handlePress}
        style={({ pressed }) => [
          styles.grnCard,
          isLast && styles.grnCardLast,
          pressed && styles.grnCardPressed,
          isSelected && styles.grnCardSelected,
        ]}
        accessibilityRole="button"
        accessibilityLabel={`${tr('dispatch.grnSheet.rowLabel', { number: String(numberText), date: formatSpokenDate(item.date), customer: item.customer_name })}`}
        accessibilityState={{ selected: isSelected }}
        accessibilityActions={[{ name: 'viewGRN', label: tr('dispatch.grnSheet.viewGrn') }]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'viewGRN') handleViewDetails();
        }}
      >
        <View style={styles.grnHeader}>
          <View style={styles.grnTitleRow}>
            <Icon name="package-down" size={iconSize.md} color={t.brand.tint} />
            <Text style={styles.grnNumber}>{tr('dispatch.grnSheet.grnNumbered', { number: String(numberText) })}</Text>
          </View>
          {isSelected && (
            <Icon name="check-circle" size={iconSize.lg} color={t.brand.tint} />
          )}
        </View>

        <View style={styles.grnMeta}>
          <View style={[styles.metaBadge, styles.metaBadgeFixed]}>
            <Icon name="calendar-outline" size={iconSize.sm} color={t.status.neutral.text} />
            <Text style={styles.metaText} maxFontSizeMultiplier={1.6} {...singleLineText()}>{grnDate}</Text>
          </View>
          <View style={styles.metaBadge}>
            <Icon name="account-outline" size={iconSize.sm} color={t.status.neutral.text} />
            <Text style={styles.metaText} numberOfLines={1} maxFontSizeMultiplier={1.6}>
              {item.customer_name}
            </Text>
          </View>
        </View>
      </Pressable>
    </AccessibleSwipeable>
  );
}, (prevProps, nextProps) => {
  // Custom comparison for memo - only re-render if these change
  return (
    prevProps.item.id === nextProps.item.id &&
    prevProps.isSelected === nextProps.isSelected &&
    prevProps.isLast === nextProps.isLast
  );
});

GRNListItem.displayName = 'GRNListItem';

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export const GRNAutocompleteBottomSheet: React.FC<GRNAutocompleteBottomSheetProps> = ({
  isVisible,
  onClose,
  onSelect,
  currentValue,
  customerId,
}) => {
  const insets = useWindowInsets();
  const router = useRouter();
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const { height } = useWindowDimensions();

  // State - NO searchQuery state here! CustomKeyboard manages its own display state
  const [grnList, setGrnList] = useState<GRNAutocompleteItem[]>([]);
  const [defaultGrnList, setDefaultGrnList] = useState<GRNAutocompleteItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingDefaults, setIsLoadingDefaults] = useState(false);
  const [prefixes, setPrefixes] = useState<GRNPrefixWithStock[]>([]);
  const [isPrefixesLoading, setIsPrefixesLoading] = useState(false);
  const [hasSearchQuery, setHasSearchQuery] = useState(false); // Track if there's a search query
  // A read that failed is not an empty answer: the sheet says so and offers another try, never "no GRNs with stock".
  const [defaultsFailed, setDefaultsFailed] = useState(false);
  const [prefixesFailed, setPrefixesFailed] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const lastQueryRef = useRef('');
  const lastAnchorRef = useRef('');
  // Latest request per list: a slow answer for a previous customer must not overwrite the current one.
  const defaultsRequestRef = useRef(0);
  const prefixesRequestRef = useRef(0);
  const searchRequestRef = useRef(0);

  // Fetch prefixes and default GRNs when modal opens
  useEffect(() => {
    if (isVisible) {
      loadPrefixes();
      loadDefaultGRNs();
      // Reset search state when modal opens; a query typed for another customer must not be re-run by Retry
      lastQueryRef.current = '';
      lastAnchorRef.current = '';
      searchRequestRef.current++;
      setIsLoading(false);
      setHasSearchQuery(false);
      setGrnList([]);
    }
  }, [isVisible, customerId]);

  // Load default GRNs for customer
  const loadDefaultGRNs = useCallback(async () => {
    const requestId = ++defaultsRequestRef.current;
    if (!customerId) {
      setDefaultGrnList([]);
      setDefaultsFailed(false);
      setIsLoadingDefaults(false);
      return;
    }

    // A new customer must not show the previous customer's list while this one loads.
    setDefaultGrnList([]);
    setIsLoadingDefaults(true);
    setDefaultsFailed(false);
    try {
      const results = await getCustomerGRNsWithStock(customerId, 20, 0);
      const converted: GRNAutocompleteItem[] = results.map(item => ({
        id: item.grnId,
        gr_no: item.grNo,
        date: item.grnDate,
        customer_name: item.customerName,
      }));
      if (requestId !== defaultsRequestRef.current) return;
      setDefaultGrnList(converted);
    } catch (error) {
      if (requestId !== defaultsRequestRef.current) return;
      if (__DEV__) console.error('[GRNAutocompleteBottomSheet] Error loading default GRNs:', error);
      setDefaultGrnList([]);
      setDefaultsFailed(true);
    } finally {
      if (requestId === defaultsRequestRef.current) setIsLoadingDefaults(false);
    }
  }, [customerId]);

  // Load GRN prefixes with stock
  const loadPrefixes = useCallback(async () => {
    const requestId = ++prefixesRequestRef.current;
    if (!customerId) {
      setPrefixes([]);
      setPrefixesFailed(false);
      setIsPrefixesLoading(false);
      return;
    }
    setIsPrefixesLoading(true);
    setPrefixesFailed(false);
    try {
      const result = await getGRNPrefixesWithStock(customerId);
      if (requestId !== prefixesRequestRef.current) return;
      setPrefixes(result);
    } catch (error) {
      if (requestId !== prefixesRequestRef.current) return;
      if (__DEV__) console.error('[GRNAutocompleteBottomSheet] Error loading prefixes:', error);
      setPrefixes([]);
      setPrefixesFailed(true);
    } finally {
      if (requestId === prefixesRequestRef.current) setIsPrefixesLoading(false);
    }
  }, [customerId]);

  // Handle search from CustomKeyboard - called with debounced query
  const handleSearch = useCallback(async (query: string, anchorPrefix = '') => {
    const requestId = ++searchRequestRef.current;
    lastAnchorRef.current = anchorPrefix;
    setHasSearchQuery(query.length > 0);
    lastQueryRef.current = query;
    setSearchFailed(false);

    if (query.trim().length < 1) {
      setGrnList([]);
      setIsLoading(false);
      return;
    }

    // A dispatch only takes its own customer's stock: without a customer there is nothing to search.
    if (!customerId) {
      setGrnList([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const results = anchorPrefix ? await searchGRNNumbers(query, customerId, { startsWith: anchorPrefix }) : await searchGRNNumbers(query, customerId);
      if (requestId !== searchRequestRef.current) return;
      setGrnList(results);
    } catch (error) {
      if (requestId !== searchRequestRef.current) return;
      if (__DEV__) console.error('[GRNAutocompleteBottomSheet] Search error:', error);
      setGrnList([]);
      setSearchFailed(true);
    } finally {
      if (requestId === searchRequestRef.current) setIsLoading(false);
    }
  }, [customerId]);

  // Handle clear from CustomKeyboard
  const handleClear = useCallback(() => {
    searchRequestRef.current++; // a search still in flight must not show or change anything
    setIsLoading(false);
    lastQueryRef.current = '';
    setSearchFailed(false);
    setHasSearchQuery(false);
    setGrnList([]);
  }, []);

  // Handle GRN selection
  const handleGRNSelect = useCallback((grn: GRNAutocompleteItem) => {
    onSelect(grn);
    onClose();
  }, [onSelect, onClose]);

  // Handle view GRN details
  const handleViewGRNDetails = useCallback((grn: GRNAutocompleteItem) => {
    onClose();
    router.push(`/grn-details/${grn.id}` as Href);
  }, [router, onClose]);

  // Get display list
  const displayList = useMemo(() => {
    return hasSearchQuery ? grnList : defaultGrnList;
  }, [hasSearchQuery, grnList, defaultGrnList]);

  // Handle close
  const handleClose = useCallback(() => {
    setHasSearchQuery(false);
    setGrnList([]);
    onClose();
  }, [onClose]);

  // FlatList renderItem - uses memoized GRNListItem
  const renderItem = useCallback(({ item, index }: { item: GRNAutocompleteItem; index: number }) => (
    <GRNListItem
      item={item}
      isSelected={currentValue?.id === item.id}
      isLast={index === displayList.length - 1}
      onSelect={handleGRNSelect}
      onViewDetails={handleViewGRNDetails}
    />
  ), [currentValue?.id, displayList.length, handleGRNSelect, handleViewGRNDetails]);

  // FlatList keyExtractor
  const keyExtractor = useCallback((item: GRNAutocompleteItem) => item.id, []);

  // Both reads again (the sheet's lists and the prefix buttons), and the search that failed.
  const handleRetry = useCallback(() => {
    loadPrefixes();
    loadDefaultGRNs();
    if (lastQueryRef.current.trim().length > 0) void handleSearch(lastQueryRef.current, lastAnchorRef.current);
  }, [loadPrefixes, loadDefaultGRNs, handleSearch]);

  // Empty component for FlatList
  const ListEmptyComponent = useMemo(() => {
    if (isLoading || isLoadingDefaults) {
      return (
        <View style={styles.emptyContainer}>
          <ActivityIndicator size="large" color={t.brand.tint} />
          <Text style={styles.emptySubtext}>
            {isLoading ? tr('dispatch.grnSheet.searching') : tr('dispatch.grnSheet.loading')}
          </Text>
        </View>
      );
    }

    const readFailed = hasSearchQuery ? searchFailed : defaultsFailed || prefixesFailed;
    if (readFailed) {
      return (
        <View style={styles.emptyContainer}>
          <Icon name="alert-circle-outline" size={iconSize.hero} color={t.status.negative.text} />
          <Text style={styles.emptyText}>{tr('dispatch.grnSheet.loadFailed')}</Text>
          <Pressable
            onPress={handleRetry}
            style={({ pressed }) => [styles.retryButton, pressed && styles.retryButtonPressed]}
            accessibilityRole="button"
            accessibilityLabel={tr('common.retry')}
          >
            <Text style={styles.retryText}>{tr('common.retry')}</Text>
          </Pressable>
        </View>
      );
    }

    if (hasSearchQuery && grnList.length === 0) {
      return (
        <View style={styles.emptyContainer}>
          <Icon name="magnify" size={iconSize.hero} color={t.icon.secondary} />
          <Text style={styles.emptyText}>{tr('dispatch.grnSheet.noMatchTitle')}</Text>
          <Text style={styles.emptySubtext}>{tr('dispatch.grnSheet.noMatchMessage')}</Text>
        </View>
      );
    }

    if (defaultGrnList.length === 0 && !customerId) {
      return (
        <View style={styles.emptyContainer}>
          <Icon name="account-outline" size={iconSize.hero} color={t.icon.secondary} />
          <Text style={styles.emptyText}>{tr('dispatch.grnSheet.noCustomerTitle')}</Text>
          <Text style={styles.emptySubtext}>
            {tr('dispatch.grnSheet.noCustomerMessage')}
          </Text>
        </View>
      );
    }

    return (
      <View style={styles.emptyContainer}>
        <Icon name="package-variant-closed" size={iconSize.hero} color={t.icon.secondary} />
        <Text style={styles.emptyText}>{tr('dispatch.grnSheet.noStockTitle')}</Text>
        <Text style={styles.emptySubtext}>{tr('dispatch.grnSheet.noStockMessage')}</Text>
      </View>
    );
  }, [isLoading, isLoadingDefaults, hasSearchQuery, grnList.length, defaultGrnList.length, customerId, searchFailed, defaultsFailed, prefixesFailed, handleRetry, styles, t]);

  return (
    <Modal
      visible={isVisible}
      transparent={true}
      animationType="slide"
      onRequestClose={handleClose}
      statusBarTranslucent={true}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={styles.modalOverlay}>
          {/* Backdrop */}
          <Pressable
            style={styles.backdrop}
            onPress={handleClose}
            accessible={false}
            importantForAccessibility="no"
          />

          {/* Bottom Sheet Content */}
          <View style={[styles.sheetContainer, { maxHeight: height, paddingBottom: insets.bottom }]} accessibilityViewIsModal>
            {/* Header with safe area padding */}
            <View style={[styles.header, { paddingTop: insets.top + space.sm }]}>
              <Text style={styles.headerTitle} accessibilityRole="header">{tr('dispatch.items.chooseGrn')}</Text>
              <Pressable
                onPress={handleClose}
                style={({ pressed }) => [styles.closeButton, pressed && styles.closeButtonPressed]}
                accessibilityRole="button"
                accessibilityLabel={tr('common.close')}
              >
                <Icon name="close" size={iconSize.lg} color={t.icon.primary} />
              </Pressable>
            </View>

            {/* Results Count */}
            {displayList.length > 0 && (
              <View style={styles.resultsCountContainer}>
                <Text style={styles.resultsCount} accessibilityRole="header">
                  {hasSearchQuery
                    ? tr('dispatch.grnSheet.found', { grns: formatCount(displayList.length, 'GRN') })
                    : tr('dispatch.grnSheet.withStock', { grns: formatCount(displayList.length, 'GRN') })
                  }
                </Text>
              </View>
            )}

            {/* Results List - Virtualized FlatList */}
            <FlatList
              data={displayList}
              renderItem={renderItem}
              keyExtractor={keyExtractor}
              ListEmptyComponent={ListEmptyComponent}
              contentContainerStyle={styles.listContent}
              showsVerticalScrollIndicator={true}
              style={styles.scrollView}
              keyboardShouldPersistTaps="handled"
              // Performance optimizations
              removeClippedSubviews={true}
              maxToRenderPerBatch={10}
              windowSize={5}
              initialNumToRender={8}
              getItemLayout={(_, index) => ({
                length: GRN_ROW_HEIGHT,
                offset: GRN_ROW_HEIGHT * index,
                index,
              })}
            />

            {/* Hints */}
            {displayList.length > 0 && (
              <View style={styles.hintContainer}>
                <Icon name="gesture-swipe-left" size={iconSize.sm} color={t.icon.secondary} />
                <Text style={styles.hintText}>{tr('dispatch.grnSheet.hint')}</Text>
              </View>
            )}

            {/* Search field and keypad - always visible, within thumb reach */}
            <CustomKeyboard
              key={customerId ?? 'no-customer'}
              prefixes={prefixes}
              isPrefixesLoading={isPrefixesLoading}
              hasCustomer={!!customerId}
              hasListedGrns={defaultGrnList.length > 0}
              prefixesFailed={prefixesFailed}
              onRetry={loadPrefixes}
              onSearch={handleSearch}
              onClear={handleClear}
            />
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
};
