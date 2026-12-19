/**
 * CustomerSearchBottomSheet - Reusable customer search bottom sheet
 *
 * SAP Fiori Design System - Bottom Sheet Component
 *
 * Extracted from OrderListMobile.tsx to provide consistent customer selection UX
 * across the app (Orders, GRN Sender/Customer selection, etc.)
 *
 * Features:
 * - Search customers with debounce
 * - Recent customers with clock icon
 * - Clean, simple item rendering
 * - Keyboard aware
 */

import React, { useCallback, useEffect, useMemo, useRef, useState, forwardRef, useImperativeHandle, type ReactNode } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ActivityIndicator,
  BackHandler,
  Keyboard,
} from 'react-native';
import type { TextInputProps } from 'react-native';
import BottomSheet, { BottomSheetBackdrop, BottomSheetTextInput, BottomSheetFlatList } from '@gorhom/bottom-sheet';
import type { BottomSheetBackdropProps } from '@gorhom/bottom-sheet';
import { SHEET_A11Y, SHEET_BACKDROP_A11Y } from './common/sheetA11y';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { Button } from '@/components/ui/Button';
import { SheetSearchField } from '@/components/common/SheetSearchField';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { searchService } from '@/services/search-service';
import { RecentCustomersService, type RecentCustomer } from '@/services/recent-customers-service';
import { customerService } from '@/services/customer-service';
import { StatusTag } from '@/components/ui/StatusTag';
import { useAppSelector } from '@/store/hooks';
import { canOpenScreen } from '@/config/roles';
import { useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { NeedsConnectionLine } from '@/features/phone-copy/components/NeedsConnectionLine';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { normalizeDigits, t as tr } from '@/i18n';
import { createLogger, loggableError } from '@/utils/logger';
import {
  fontWeight,
  iconSize,
  layout,
  radius,
  space,
  touchTarget,
  typography,
  type ThemeTokens,
  trackedText,
} from '@/theme/tokens';

const log = createLogger('customer-search');

type SearchInputProps = Omit<TextInputProps, 'value' | 'onChangeText' | 'placeholder' | 'style'>;

/** Shows the part of `text` that matches `query` in bold (style guide §14.6). */
function HighlightedText({ text, query, style, boldStyle }: {
  text: string;
  query: string;
  style: object;
  boldStyle: object;
}) {
  const index = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (index < 0) {
    return <Text style={style} numberOfLines={2}>{text}</Text>;
  }
  return (
    <Text style={style} numberOfLines={2}>
      {text.slice(0, index)}
      <Text style={boldStyle}>{text.slice(index, index + query.length)}</Text>
      {text.slice(index + query.length)}
    </Text>
  );
}

export interface CustomerSearchResult {
    value: string;
    label: string;
    detail?: string;
    city?: string;
    mobile?: string;
    /** A deactivated customer (only in a sheet that lists them). */
    inactive?: boolean;
}

/** Under "No customers match" (WH-642): a button that adds the customer; without a connection, the line that says so. */
function AddNewCustomer({ onPress }: { onPress: () => void }) {
    const styles = useThemedStyles(makeStyles);
    const needsConnection = useNeedsConnection();
    return (
        <View style={styles.addNew}>
            {needsConnection ? (
                <NeedsConnectionLine testID="customer-search-add-offline" text={tr('customers.offline.newNeedsConnection')} align="center" />
            ) : (
                <Button type="secondary" leftIcon="plus" onPress={onPress} labelWraps testID="customer-search-add">
                    {tr('customers.form.addNew')}
                </Button>
            )}
        </View>
    );
}

export interface CustomerSearchBottomSheetProps {
    onSelect: (customer: { id: string; name: string; address?: string; city?: string; mobile?: string }) => void;
    title?: string;
    /**
     * List deactivated customers too, tagged "Deactivated" (the dispatch and order customer pickers: their stock can
     * still go out). Left off, as in the GRN pickers, they stay hidden.
     */
    includeInactive?: boolean;
    /** Keep the keyboard open when a row is selected because the caller immediately transfers focus to the next input. */
    keepKeyboardOnSelect?: boolean;
    /**
     * Offer "Add new customer" when nothing matches (the GRN's Select sender and Select customer only). The sheet closes first; `search` is
     * the text searched for.
     */
    onAddNew?: (search: string) => void;
    /**
     * Voice typing in the search (the GRN's two sheets only, WH-645 trial): the button at the right of the search field,
     * the placeholder while listening, a spinner while it starts, and a message under the field. Without it the sheet
     * is as before.
     */
    searchVoice?: SearchVoice;
    /** The search field took (true) or let go of (false) the cursor. */
    onSearchFocusChange?: (focused: boolean) => void;
    /** The person changed the search: typed in it or cleared it (not `typeSearch`). */
    onSearchTyped?: () => void;
}

export interface SearchVoice {
    button: ReactNode;
    placeholder?: string;
    starting?: boolean;
    notice?: ReactNode;
}

export interface CustomerSearchBottomSheetRef {
    /** With `search`, the sheet opens with that search already made. */
    open: (search?: string) => void;
    close: () => void;
    /** Choose a customer exactly as a tap on their row does. */
    pick: (customer: CustomerSearchResult) => void;
    /** Puts `text` in the search as if it were typed: the list follows (voice typing, WH-645). */
    typeSearch: (text: string) => void;
}

export const CustomerSearchBottomSheet = forwardRef<CustomerSearchBottomSheetRef, CustomerSearchBottomSheetProps>(
    ({
        onSelect,
        title = tr('customers.search.title'),
        includeInactive = false,
        keepKeyboardOnSelect = false,
        onAddNew,
        searchVoice,
        onSearchFocusChange,
        onSearchTyped,
    }, ref) => {
        const bottomSheetRef = useRef<BottomSheet>(null);
        const searchInputRef = useRef<{ focus: () => void; blur: () => void } | null>(null);
        const insets = useSafeAreaInsets();
        const snapPoints = useMemo(() => ['100%'], []);

        const [searchQuery, setSearchQuery] = useState('');
        const [searchResults, setSearchResults] = useState<CustomerSearchResult[]>([]);
        const [recentCustomers, setRecentCustomers] = useState<RecentCustomer[]>([]);
        // Recent picks that were deactivated since: tagged in every sheet; selectable only where deactivated customers can be picked.
        const [inactiveRecentIds, setInactiveRecentIds] = useState<Set<string>>(() => new Set());
        const [isSearching, setIsSearching] = useState(false);
        const [searchFailed, setSearchFailed] = useState(false);
        const [retryCount, setRetryCount] = useState(0);
        // Only the newest search may set results or a failure.
        const latestSearch = useRef(0);
        const [isOpen, setIsOpen] = useState(false);
        // Set when the sheet is asked to close (or has closed); only a deliberate open() clears it. While it is set, an index of
        // 0 or more (the sheet re-snapping when the keyboard hides) neither marks the sheet open nor gives the search the cursor.
        const closing = useRef(false);
        const keepKeyboardDuringClose = useRef(false);
        // Close: the search lets go of the cursor and the keyboard goes first, then the sheet is force closed. `forceClose` makes the
        // library ignore every re-evaluation that is not the user's while it runs: the keyboard hiding, or the screen resizing with it
        // (a tab screen does), cannot snap the sheet back to a snap point and interrupt the close, so one tap is enough.
        const closeSheet = useCallback(() => {
            closing.current = true;
            keepKeyboardDuringClose.current = false;
            searchInputRef.current?.blur();
            Keyboard.dismiss();
            bottomSheetRef.current?.forceClose();
        }, []);

        const t = useTokens();
        const styles = useThemedStyles(makeStyles);

        // Get user ID for scoping recent customers storage
        const userId = useAppSelector((state) => state.auth.userProfile?.id);

        // Load recent customers (user-scoped)
        const loadRecentCustomers = useCallback(async () => {
            try {
                const recent = (await RecentCustomersService.getRecentCustomers(userId)) || [];
                // A pick is stored by id and name only: ask which are deactivated or deleted now (deleted ones never show).
                // If that cannot be read, the picks show as stored.
                const states = await customerService.getCustomerStates(recent.map(c => c.id));
                setInactiveRecentIds(new Set(recent.filter(c => states?.get(c.id)?.active === false).map(c => c.id)));
                setRecentCustomers(states ? recent.filter(c => !states.get(c.id)?.deleted) : recent);
            } catch (error) {
                log.error('Error loading recent customers', loggableError(error));
                setRecentCustomers([]);
            }
        }, [userId]);

        const resetSearch = useCallback(() => {
            latestSearch.current += 1;
            setSearchQuery('');
            setSearchResults([]);
            setSearchFailed(false);
            setIsSearching(false);
        }, []);

        const handleSearchChange = useCallback((query: string) => {
            setSearchQuery(query);
            if (query.length >= 1) {
                setIsSearching(true);
                setSearchFailed(false);
            } else {
                latestSearch.current += 1;
                setSearchResults([]);
                setSearchFailed(false);
                setIsSearching(false);
            }
        }, []);

        const handleRetry = useCallback(() => {
            setIsSearching(true);
            setSearchFailed(false);
            setRetryCount(count => count + 1);
        }, []);

        // Search customers with debounce
        useEffect(() => {
            if (searchQuery.length < 1) return;
            const timeoutId = setTimeout(() => {
                void (async () => {
                    const search = ++latestSearch.current;
                    try {
                        const results = await searchService.searchCustomersOrThrow(normalizeDigits(searchQuery), { includeInactive });
                        if (search !== latestSearch.current) return;
                        setSearchResults(results || []);
                    } catch (error) {
                        if (search !== latestSearch.current) return;
                        log.error('Search error', loggableError(error));
                        setSearchResults([]);
                        // The failure text below is a polite live region: it is announced once, there.
                        setSearchFailed(true);
                    } finally {
                        if (search === latestSearch.current) setIsSearching(false);
                    }
                })();
            }, 300);
            return () => clearTimeout(timeoutId);
        }, [searchQuery, retryCount, includeInactive]);

        // Handle customer selection (user-scoped)
        const handleSelect = useCallback(async (customer: CustomerSearchResult | { value: string; label: string; detail?: string; city?: string; mobile?: string }) => {
            // Pass detail (address/city) to recent customers for display
            const detail = 'detail' in customer ? customer.detail : undefined;
            const city = 'city' in customer ? customer.city : undefined;
            const mobile = 'mobile' in customer ? customer.mobile : undefined;
            await RecentCustomersService.addRecentCustomer(customer.value, customer.label, detail, userId);
            if (keepKeyboardOnSelect) {
                closing.current = true;
                keepKeyboardDuringClose.current = true;
                resetSearch();
                onSelect({ id: customer.value, name: customer.label, address: detail, city, mobile });
                bottomSheetRef.current?.forceClose();
                return;
            }
            closeSheet();
            resetSearch();
            onSelect({ id: customer.value, name: customer.label, address: detail, city, mobile });
        }, [onSelect, userId, closeSheet, resetSearch, keepKeyboardOnSelect]);

        // Expose open/close/pick to the parent
        useImperativeHandle(ref, () => ({
            open: (search?: string) => {
                resetSearch();
                if (search) {
                    handleSearchChange(search);
                    // Searches again even when the text is the one the sheet last searched for.
                    setRetryCount(count => count + 1);
                }
                void loadRecentCustomers();
                closing.current = false;
                keepKeyboardDuringClose.current = false;
                bottomSheetRef.current?.expand();
            },
            close: () => {
                closeSheet();
            },
            pick: (customer: CustomerSearchResult) => {
                void handleSelect(customer);
            },
            typeSearch: (text: string) => {
                handleSearchChange(text);
            },
        }), [closeSheet, loadRecentCustomers, resetSearch, handleSearchChange, handleSelect]);

        // Close, then hand the search on: the caller opens the Add customer form over its own screen.
        const handleAddNew = useCallback(() => {
            if (closing.current) return;
            const search = searchQuery;
            closeSheet();
            resetSearch();
            // Now, not when the sheet reports it is closed: Back on the next screen must not reach this sheet.
            setIsOpen(false);
            onAddNew?.(search);
        }, [searchQuery, closeSheet, resetSearch, onAddNew]);

        // Room under the empty state for the keyboard, so the add button can be seen and scrolled to above it.
        const [keyboardHeight, setKeyboardHeight] = useState(0);
        // Only for those who may add a customer.
        const role = useAppSelector((state) => state.auth.userProfile?.role);
        const offersAdd = Boolean(onAddNew) && canOpenScreen(role, 'customerAdd');
        useEffect(() => {
            if (!offersAdd) return;
            const shown = Keyboard.addListener('keyboardDidShow', event => setKeyboardHeight(event.endCoordinates.height));
            const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));
            return () => {
                shown.remove();
                hidden.remove();
            };
        }, [offersAdd]);

        // The sheet reports its index. Index -1 means it is closed (by Close, the backdrop, a pull down or a pick): the
        // keyboard goes with it (unless keepKeyboardOnSelect handed focus off). An index of 0 or more after a close was asked
        // for is the sheet re-snapping when the keyboard hides: it is closed again, not marked open, so it cannot come back on screen.
        const handleSheetChange = useCallback((index: number) => {
            if (index < 0) {
                closing.current = true;
                const keepKeyboard = keepKeyboardDuringClose.current;
                keepKeyboardDuringClose.current = false;
                if (!keepKeyboard) {
                    Keyboard.dismiss();
                }
                setIsOpen(false);
            } else if (closing.current) {
                bottomSheetRef.current?.forceClose();
            } else {
                setIsOpen(true);
            }
        }, []);

        // The search field takes the cursor once the sheet is open (its index is 0 or more), never on a timer: a sheet that
        // did not open leaves no keyboard behind.
        useEffect(() => {
            if (isOpen && !closing.current) searchInputRef.current?.focus();
        }, [isOpen]);

        // Android back closes the sheet first (style guide §15)
        useEffect(() => {
            if (!isOpen) return;
            const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
                closeSheet();
                return true;
            });
            return () => subscription.remove();
        }, [isOpen, closeSheet]);

        // Backdrop: the scrim token carries its own opacity
        const renderBackdrop = useCallback(
            (props: BottomSheetBackdropProps) => (
                <BottomSheetBackdrop
                    {...props}
                    {...SHEET_BACKDROP_A11Y}
                    disappearsOnIndex={-1}
                    appearsOnIndex={0}
                    opacity={1}
                    style={[props.style, styles.backdrop]}
                />
            ),
            [styles]
        );

        // Get display data - include detail for address/city display
        const displayData = useMemo(() => {
            if (searchQuery.length >= 1) {
                return searchResults;
            }
            // Include detail from recent customers for address display
            return recentCustomers.map(c => ({ value: c.id, label: c.name, detail: c.detail, inactive: inactiveRecentIds.has(c.id) }));
        }, [searchQuery, searchResults, recentCustomers, inactiveRecentIds]);

        // The search field tells the caller when it has the cursor (voice typing listens only then).
        const searchInputProps = useMemo<SearchInputProps>(() => ({
            autoCapitalize: 'none',
            autoCorrect: false,
            onFocus: () => onSearchFocusChange?.(true),
            onBlur: () => onSearchFocusChange?.(false),
        }), [onSearchFocusChange]);

        const isSearchMode = searchQuery.length >= 1;
        const noMatchCanAdd = offersAdd && isSearchMode && !isSearching && !searchFailed && searchResults.length === 0;
        const emptyTitle = isSearching
            ? tr('customers.search.searching')
            : isSearchMode
                ? tr('customers.search.noMatchTitle', { search: searchQuery })
                : tr('customers.search.noRecentTitle');
        const emptyMessage = isSearching
            ? undefined
            : isSearchMode
                ? tr('customers.search.noMatchMessage')
                : tr('customers.search.noRecentMessage');

        return (
            <BottomSheet
                {...SHEET_A11Y}
                ref={bottomSheetRef}
                index={-1}
                snapPoints={snapPoints}
                enableDynamicSizing={false}
                enablePanDownToClose
                keyboardBehavior="extend"
                keyboardBlurBehavior="none"
                android_keyboardInputMode="adjustResize"
                onChange={handleSheetChange}
                backdropComponent={renderBackdrop}
                backgroundStyle={styles.sheetBackground}
                style={styles.sheetShadow}
                handleIndicatorStyle={styles.handle}
                topInset={insets.top}
            >
                <View style={styles.content}>
                    {/* Sheet header */}
                    <View style={styles.header}>
                        <Text style={styles.title} accessibilityRole="header">{title}</Text>
                        <Pressable
                            onPress={() => closeSheet()}
                            style={({ pressed }) => [
                                styles.closeButton,
                                pressed && styles.closeButtonPressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={tr('common.close')}
                        >
                            <Icon name="close" size={iconSize.lg} color={t.icon.primary} />
                        </Pressable>
                    </View>

                    {/* Search field, kept at the top */}
                    {searchVoice ? (
                        <View style={styles.searchVoiceBlock}>
                            <View style={styles.searchVoiceRow}>
                                <SheetSearchField
                                    ref={searchInputRef}
                                    InputComponent={BottomSheetTextInput as React.ComponentType<TextInputProps>}
                                    style={styles.searchVoiceField}
                                    value={searchQuery}
                                    placeholder={searchVoice.placeholder ?? tr('customers.search.placeholder')}
                                    onChangeText={(text) => {
                                        onSearchTyped?.();
                                        handleSearchChange(text);
                                    }}
                                    loading={isSearching || searchVoice.starting}
                                    loadingLabel={tr('customers.search.searchingLabel')}
                                    onClear={() => {
                                        onSearchTyped?.();
                                        resetSearch();
                                    }}
                                    inputProps={searchInputProps}
                                />
                                {searchVoice.button}
                            </View>
                            {searchVoice.notice}
                        </View>
                    ) : (
                        <SheetSearchField
                            ref={searchInputRef}
                            InputComponent={BottomSheetTextInput as React.ComponentType<TextInputProps>}
                            style={styles.searchField}
                            value={searchQuery}
                            placeholder={tr('customers.search.placeholder')}
                            onChangeText={(text) => {
                                onSearchTyped?.();
                                handleSearchChange(text);
                            }}
                            loading={isSearching}
                            loadingLabel={tr('customers.search.searchingLabel')}
                            onClear={() => {
                                onSearchTyped?.();
                                resetSearch();
                            }}
                            inputProps={searchInputProps}
                        />
                    )}

                    {/* Customer List */}
                    <BottomSheetFlatList
                        data={displayData}
                        keyExtractor={(item: { value: string; label: string; detail?: string; inactive?: boolean }) => item.value}
                        ListHeaderComponent={
                            !isSearchMode && displayData.length > 0 ? (
                                <Text style={styles.sectionHeader} accessibilityRole="header">{tr('customers.search.recentHeader')}</Text>
                            ) : undefined
                        }
                        renderItem={({ item }: { item: { value: string; label: string; detail?: string; inactive?: boolean } }) => (
                            <Pressable
                                style={({ pressed }) => [
                                    styles.customerItem,
                                    pressed && styles.customerItemPressed,
                                    item.inactive && !includeInactive && styles.customerItemDisabled,
                                ]}
                                onPress={() => handleSelect(item)}
                                disabled={item.inactive && !includeInactive}
                                accessibilityRole="button"
                                accessibilityState={{ disabled: Boolean(item.inactive && !includeInactive) }}
                                accessibilityLabel={[item.label, item.detail, item.inactive ? tr('common.deactivated') : undefined].filter(Boolean).join(', ')}
                            >
                                <View style={styles.customerItemContent}>
                                    <Icon
                                        name={isSearchMode ? 'account-outline' : 'history'}
                                        size={iconSize.md}
                                        color={t.icon.secondary}
                                        style={styles.customerItemIcon}
                                    />
                                    <View style={styles.customerItemTextContainer}>
                                        <HighlightedText
                                            text={item.label}
                                            query={isSearchMode ? searchQuery : ''}
                                            style={styles.customerItemText}
                                            boldStyle={styles.customerItemMatch}
                                        />
                                        {item.detail && (
                                            <Text style={styles.customerItemDetail} numberOfLines={1}>
                                                {item.detail}
                                            </Text>
                                        )}
                                        {item.inactive ? (
                                            <View style={styles.customerItemTag} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                                                <StatusTag status="neutral" label={tr('common.deactivated')} />
                                            </View>
                                        ) : null}
                                    </View>
                                    <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
                                </View>
                            </Pressable>
                        )}
                        ListEmptyComponent={
                            <View style={noMatchCanAdd ? styles.emptyContainerAdd : styles.emptyContainer}>
                                {isSearching ? (
                                    <ActivityIndicator color={t.brand.tint} accessibilityLabel={tr('customers.search.searchingLabel')} />
                                ) : searchFailed ? (
                                    <Icon
                                        name="alert-circle-outline"
                                        size={iconSize.hero}
                                        color={t.status.negative.text}
                                        accessibilityElementsHidden
                                        importantForAccessibility="no"
                                    />
                                ) : (
                                    <Icon
                                        name={isSearchMode ? 'magnify' : 'history'}
                                        size={iconSize.hero}
                                        color={t.icon.secondary}
                                    />
                                )}
                                {searchFailed && !isSearching ? (
                                    <>
                                        <Text style={styles.emptyTitle} accessibilityLiveRegion="polite">{tr('customers.search.failed')}</Text>
                                        <Button type="secondary" onPress={handleRetry} testID="customer-search-retry">{tr('common.retry')}</Button>
                                    </>
                                ) : (
                                    <>
                                        <Text style={styles.emptyTitle}>{emptyTitle}</Text>
                                        {emptyMessage ? <Text style={styles.emptyText}>{emptyMessage}</Text> : null}
                                        {noMatchCanAdd ? <AddNewCustomer onPress={handleAddNew} /> : null}
                                    </>
                                )}
                            </View>
                        }
                        contentContainerStyle={[styles.customerList, { paddingBottom: insets.bottom + space.xxl + (noMatchCanAdd ? keyboardHeight : 0) }]}
                        showsVerticalScrollIndicator={false}
                        keyboardShouldPersistTaps="handled"
                    />
                </View>
            </BottomSheet>
        );
    }
);

CustomerSearchBottomSheet.displayName = 'CustomerSearchBottomSheet';

// =============================================================================
// STYLES (style guide §13.9 bottom sheets)
// =============================================================================
const makeStyles = (t: ThemeTokens) => ({
  backdrop: {
    backgroundColor: t.overlay.scrim,
  },
  sheetBackground: {
    backgroundColor: t.surface.sheet,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
  },
  sheetShadow: {
    ...t.shadow[4],
  },
  handle: {
    backgroundColor: t.border.separator,
    width: 36,
    height: space.xs,
  },
  content: {
    flex: 1,
    paddingHorizontal: layout.marginCompact,
  },
  header: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'center' as const,
    minHeight: 56,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  title: {
    ...typography.headline,
    color: t.text.primary,
    flex: 1,
  },
  closeButton: {
    width: touchTarget,
    height: touchTarget,
    borderRadius: radius.pill,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginRight: -space.md,
  },
  closeButtonPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  searchField: {
    marginVertical: space.md,
  },
  // With voice typing: the field and the microphone on one row, space.sm apart; a message under them.
  searchVoiceBlock: {
    marginVertical: space.md,
    gap: space.xs,
  },
  searchVoiceRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
  },
  searchVoiceField: {
    flex: 1,
  },
  sectionHeader: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    letterSpacing: trackedText(0.5),
    color: t.text.secondary,
    paddingTop: space.sm,
    paddingBottom: space.sm,
  },
  customerList: {
    flexGrow: 1,
  },
  customerItem: {
    minHeight: layout.rowMinHeight,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
    backgroundColor: t.surface.sheet,
  },
  customerItemPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  customerItemDisabled: {
    opacity: t.interaction.disabledOpacity,
  },
  customerItemContent: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
  },
  customerItemIcon: {
    marginRight: space.md,
  },
  customerItemTextContainer: {
    flex: 1,
  },
  customerItemText: {
    ...typography.body,
    color: t.text.primary,
  },
  customerItemMatch: {
    fontWeight: fontWeight.semibold,
  },
  customerItemTag: {
    alignSelf: 'flex-start' as const,
    marginTop: space.xxs,
  },
  customerItemDetail: {
    ...typography.footnote,
    color: t.text.secondary,
    marginTop: space.xxs,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingVertical: space.max,
    gap: space.sm,
    minHeight: 200,
  },
  // With the add button: centred in what the keyboard leaves, and as tall as its content so large text scrolls.
  emptyContainerAdd: {
    flexGrow: 1,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingVertical: space.lg,
    gap: space.sm,
  },
  // space.lg under the message: the container's gap and this.
  addNew: {
    marginTop: space.lg - space.sm,
  },
  emptyTitle: {
    ...typography.title3,
    color: t.text.primary,
    textAlign: 'center' as const,
    paddingHorizontal: space.xxl,
  },
  emptyText: {
    ...typography.subhead,
    color: t.text.secondary,
    textAlign: 'center' as const,
    paddingHorizontal: space.xxl,
  },
});

export default CustomerSearchBottomSheet;
