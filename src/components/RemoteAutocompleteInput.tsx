/**
 * SAP Fiori form cell with an autocomplete dropdown (docs/STYLE_GUIDE.md §13.2)
 *
 * Features:
 * - Label above field (sentence case) with required asterisk
 * - Helper text / error message (mutually exclusive)
 * - Clear button while typing
 * - Suggestions in a list under the field
 * - Loading state with activity indicator
 * - 44pt minimum touch target
 */

import React, { forwardRef, useImperativeHandle, useState, useEffect, useCallback, useRef, type ForwardedRef, type ReactElement, type Ref } from 'react';
import {
  View,
  TextInput,
  FlatList,
  Text,
  Pressable,
  ActivityIndicator,
  StyleSheet,
  Platform,
  Keyboard,
  type ViewStyle,
  type StyleProp,
} from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import { normalizeDigits, t as tr } from '@/i18n';
import type { TextInputRef } from '@/types/nativeRefs';
import { createLogger, loggableError } from '@/utils/logger';

const log = createLogger('autocomplete');

const DROPDOWN_MAX_HEIGHT = 200;
const CLEAR_HIT_SLOP = (touchTarget - iconSize.md) / 2;

// ============================================================================
// TYPES
// ============================================================================

/** What a search found: the best hits, and the number of all; larger than `items` when the rest was not sent. */
export interface FoundSuggestions<T> {
  items: T[];
  total: number;
}

const NOTHING_FOUND: FoundSuggestions<never> = { items: [], total: 0 };

/** What the keyboard strip needs to draw the suggestions and to act on a tap. */
export interface AutocompleteStripState<T> {
  /** The field has the cursor and something is typed: the strip has a row to show. */
  active: boolean;
  loading: boolean;
  items: T[];
  /** How many the search found in all: when that is more than `items` holds, the strip says so (WH-765). */
  total?: number;
  /** The text as typed. */
  query: string;
  /** Chooses a suggestion (the keyboard stays up). */
  select: (item: T) => void;
  /** The footer action ("Add item"), when the field has one. */
  addNew?: () => void;
  /** The search could not be answered (not the same as finding nothing): `items` is empty and `retry` asks again. */
  failed?: boolean;
  /** Runs the same search again, at once. */
  retry?: () => void;
}

interface RemoteAutocompleteInputProps<T> {
  /** The display value (text in input) */
  value: string;
  /** Input label (displayed in Capital Case) */
  label?: string;
  /** Placeholder text */
  placeholder?: string;
  /** Helper text below input */
  helperText?: string;
  /** Error message (overrides helperText per Fiori spec) */
  error?: string;
  /** Show required asterisk */
  required?: boolean;
  /** Fetch suggestions based on query. A search that may leave some out says how many there are (used with `strip`). */
  fetchData: (query: string) => Promise<T[] | FoundSuggestions<T>>;
  /** Called when user selects an item */
  onSelect: (item: T) => void;
  /** Render function for dropdown items */
  renderItem: (item: T) => React.ReactNode;
  getItemAccessibilityLabel?: (item: T) => string;
  /** Key extractor for dropdown items */
  keyExtractor: (item: T) => string;
  /** z-index for dropdown positioning */
  zIndex?: number;
  /** Custom container style */
  containerStyle?: StyleProp<ViewStyle>;
  /** Custom input style */
  inputStyle?: StyleProp<ViewStyle>;
  /**
   * Where the suggestions go: `overlay` (a list under the field), `inline` (the same, in normal layout), or `strip`
   * (nothing is drawn here; the suggestions go to `onStripChange` for the keyboard strip, STYLE_GUIDE §5.2).
   */
  suggestionPlacement?: 'overlay' | 'inline' | 'strip';
  /** With `strip`: the choices as they now stand, whenever they change. `active` is false when the strip has nothing to show. */
  onStripChange?: (state: AutocompleteStripState<T>) => void;
  /** Custom dropdown list style */
  listStyle?: StyleProp<ViewStyle>;
  /** Debounce delay in milliseconds */
  debounceMs?: number;
  /** Minimum characters before searching */
  minChars?: number;
  /** Read-only mode */
  readOnly?: boolean;
  /** Disabled state */
  editable?: boolean;
  /** Left icon element (e.g., search icon) */
  leftIcon?: React.ReactNode;
  /** Right icon element (e.g., chevron) */
  rightIcon?: React.ReactNode;
  /** Custom empty state text */
  emptyText?: string;
  /** The person typed in the field (not a pick, not the clear button): the text as it now stands. */
  onTextChange?: (text: string) => void;
  /**
   * A last row of the drop-down, once something is typed, with or without matches ("Add item"). It gets the text as typed.
   * The list closes and the keyboard goes down when it is pressed.
   */
  footerAction?: { label: string; accessibilityLabel?: string; onPress: (typed: string) => void };
}

// ============================================================================
// COMPONENT
// ============================================================================

/** What a parent can ask of the field: the cursor, with the keyboard open. */
export interface RemoteAutocompleteInputHandle {
  focus: () => void;
  /** True while the text field has the cursor. */
  isFocused: () => boolean;
  blur: () => void;
}

function RemoteAutocompleteInputInner<T>({
  value,
  label,
  placeholder: placeholderProp,
  helperText,
  error,
  required = false,
  fetchData,
  onSelect,
  renderItem,
  getItemAccessibilityLabel,
  keyExtractor,
  zIndex = 1000,
  containerStyle,
  inputStyle,
  listStyle,
  suggestionPlacement = 'overlay',
  onStripChange,
  debounceMs = 400,
  minChars = 1,
  readOnly = false,
  editable = true,
  leftIcon,
  rightIcon,
  emptyText: emptyTextProp,
  onTextChange,
  footerAction,
}: RemoteAutocompleteInputProps<T>, ref: ForwardedRef<RemoteAutocompleteInputHandle>) {
  const placeholder = placeholderProp ?? tr('components.autocomplete.placeholder');
  const emptyText = emptyTextProp ?? tr('components.autocomplete.noMatches');
  const [query, setQuery] = useState(value);
  const [found, setFound] = useState<FoundSuggestions<T>>(NOTHING_FOUND);
  const suggestions = found.items;
  const [isLoading, setIsLoading] = useState(false);
  const [showList, setShowList] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  // The last search could not be answered; a new search or a clear replaces it.
  const [searchFailed, setSearchFailed] = useState(false);

  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Each keystroke, selection or clear takes a new id; a fetch whose id is no
  // longer current is discarded so an earlier, slower search cannot reopen
  // suggestions after the operator moved on.
  const searchRequestRef = useRef(0);
  const inputRef = useRef<TextInputRef>(null);
  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
    isFocused: () => inputRef.current?.isFocused() ?? false,
    blur: () => inputRef.current?.blur(),
  }), []);

  const cancelPendingSearch = useCallback(() => {
    searchRequestRef.current += 1;
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
      searchTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => () => { cancelPendingSearch(); }, [cancelPendingSearch]);

  const t = useTokens();
  const styles = useThemedStyles(makeStyles);

  const hasError = Boolean(error);
  const isDisabled = editable === false && !readOnly;
  const isReadOnly = readOnly;
  const hasValue = query.length > 0;

  // Sync internal query state when prop value changes
  const [syncedValue, setSyncedValue] = useState(value);
  if (value !== syncedValue) {
    setSyncedValue(value);
    if (value !== query) setQuery(value);
  }

  // Starts the search for `text` after `delay` ms, superseding any armed or in-flight one.
  const startSearch = useCallback(
    (text: string, delay: number) => {
      cancelPendingSearch();
      const requestId = searchRequestRef.current;
      const isCurrent = () => requestId === searchRequestRef.current;

      // If text is cleared or too short, hide list and return
      if (!text || text.length < minChars) {
        setFound(NOTHING_FOUND);
        setSearchFailed(false);
        setShowList(false);
        setIsLoading(false);
        return;
      }

      setShowList(true);
      setIsLoading(true);
      setSearchFailed(false);

      searchTimeoutRef.current = setTimeout(() => {
        searchTimeoutRef.current = null;
        void (async () => {
          try {
            const results = await fetchData(normalizeDigits(text));
            if (!isCurrent()) return;
            setFound(Array.isArray(results) ? { items: results, total: results.length } : results);
          } catch (err) {
            if (!isCurrent()) return;
            log.warn('Autocomplete search failed', loggableError(err));
            setFound(NOTHING_FOUND);
            setSearchFailed(true);
          } finally {
            if (isCurrent()) setIsLoading(false);
          }
        })();
      }, delay);
    },
    [fetchData, minChars, cancelPendingSearch]
  );

  // Debounced search function
  const handleSearch = useCallback(
    (text: string) => {
      setQuery(text);
      onTextChange?.(text);
      startSearch(text, debounceMs);
    },
    [startSearch, debounceMs, onTextChange]
  );

  const onStrip = suggestionPlacement === 'strip';

  const handleSelectItem = (item: T) => {
    cancelPendingSearch();
    setIsLoading(false);
    onSelect(item);
    setFound(NOTHING_FOUND);
    setShowList(false);
    // The strip is for entering line after line: the keyboard stays up (WH-442).
    if (!onStrip) Keyboard.dismiss();
  };

  const pressFooterAction = () => {
    if (!footerAction) return;
    cancelPendingSearch();
    setIsLoading(false);
    setShowList(false);
    // On the strip the keyboard stays up (WH-442); the sheet that opens returns the cursor to the field.
    if (!onStrip) Keyboard.dismiss();
    footerAction.onPress(query);
  };

  // The strip's actions are read through a ref, so what the strip holds stays the same between renders and a change
  // is reported only when the choices themselves change.
  const retrySearch = () => startSearch(normalizeDigits(query), 0);
  const stripActions = useRef({ select: handleSelectItem, addNew: footerAction ? pressFooterAction : undefined, retry: retrySearch });
  useEffect(() => {
    stripActions.current = { select: handleSelectItem, addNew: footerAction ? pressFooterAction : undefined, retry: retrySearch };
  });
  const hasFooter = Boolean(footerAction);
  const stripActive = onStrip && isFocused && showList && query.length >= minChars;
  const stripSelect = useCallback((item: T) => stripActions.current.select(item), []);
  const stripAddNew = useCallback(() => stripActions.current.addNew?.(), []);
  const stripRetry = useCallback(() => stripActions.current.retry(), []);
  useEffect(() => {
    if (!onStrip) return;
    onStripChange?.({
      active: stripActive,
      loading: isLoading,
      items: found.items,
      total: found.total,
      query,
      select: stripSelect,
      addNew: hasFooter ? stripAddNew : undefined,
      failed: searchFailed,
      retry: stripRetry,
    });
  }, [onStrip, onStripChange, stripActive, isLoading, found, query, hasFooter, stripSelect, stripAddNew, searchFailed, stripRetry]);
  // The field goes away: the strip has nothing to show.
  // The latest callback is kept in a ref, so the cleanup below runs only when the field goes away.
  const onStripChangeRef = useRef(onStripChange);
  useEffect(() => {
    onStripChangeRef.current = onStripChange;
  });
  useEffect(() => () => {
    onStripChangeRef.current?.({ active: false, loading: false, items: [], query: '', select: () => undefined });
  }, []);

  const footerRow = footerAction ? (
    <Pressable
      style={({ pressed }) => [styles.footerRow, pressed && styles.dropdownItemPressed]}
      accessibilityRole="button"
      accessibilityLabel={footerAction.accessibilityLabel ?? footerAction.label}
      onPress={pressFooterAction}
    >
      <Icon name="plus" size={iconSize.md} color={t.brand.tint} />
      <Text style={styles.footerText}>{footerAction.label}</Text>
    </Pressable>
  ) : undefined;

  const clearInput = () => {
    cancelPendingSearch();
    setIsLoading(false);
    setQuery('');
    setFound(NOTHING_FOUND);
    setSearchFailed(false);
    setShowList(false);
    onSelect(null as unknown as T);
    inputRef.current?.focus();
  };

  // Field outline per state (style guide §13.2)
  const fieldStateStyle = hasError
    ? styles.fieldError
    : isFocused
      ? styles.fieldFocused
      : isReadOnly
        ? styles.fieldReadOnly
        : null;

  // Error overrides helper text
  const message = error
    ? { text: error, isError: true }
    : helperText
      ? { text: helperText, isError: false }
      : null;

  // Show clear button when typing and has value
  const shouldShowClear = isFocused && hasValue && !isReadOnly && !isDisabled && !isLoading;

  return (
    <View
      style={[
        styles.container,
        { zIndex },
        isDisabled && styles.containerDisabled,
        containerStyle,
      ]}
    >
      {/* Label */}
      {label && (
        <Text style={[styles.label, hasError && styles.labelError, isDisabled && styles.textDisabled]}>
          {label}
          {required && <Text style={styles.required}> *</Text>}
        </Text>
      )}

      {/* Input Container */}
      <View style={[styles.inputContainer, fieldStateStyle]}>
        {/* Left Icon */}
        {leftIcon && <View style={styles.leftIcon}>{leftIcon}</View>}

        {/* Text Input */}
        <TextInput
          ref={inputRef}
          style={[styles.input, isDisabled && styles.textDisabled, inputStyle]}
          value={query}
          onChangeText={handleSearch}
          placeholder={placeholder}
          placeholderTextColor={t.text.placeholder}
          editable={!isReadOnly && editable}
          selectTextOnFocus={isReadOnly}
          accessibilityLabel={
            label ? (required ? tr('components.input.requiredLabel', { label }) : label) : placeholder
          }
          accessibilityHint={isReadOnly ? tr('components.input.readOnly') : hasError ? error : tr('components.autocomplete.hint')}
          accessibilityState={{ disabled: isDisabled }}
          onFocus={() => {
            setIsFocused(true);
            if (suggestions.length > 0) setShowList(true);
          }}
          onBlur={() => {
            setIsFocused(false);
            // Delay hiding the list to allow touch on dropdown items
            setTimeout(() => {
              if (!isFocused) setShowList(false);
            }, 200);
          }}
        />

        {/* Loading Indicator */}
        {isLoading && (
          <ActivityIndicator
            style={styles.iconRight}
            size="small"
            color={t.brand.tint}
          />
        )}

        {/* Clear Button (Fiori: circular gray background with × icon) */}
        {shouldShowClear && (
          <Pressable
            onPress={clearInput}
            style={styles.clearButton}
            accessibilityLabel={label ? tr('components.input.clearLabel', { label: label.toLowerCase() }) : tr('components.input.clearText')}
            accessibilityRole="button"
            hitSlop={CLEAR_HIT_SLOP}
          >
            <Icon name="close-circle" size={iconSize.md} color={t.icon.secondary} />
          </Pressable>
        )}

        {/* Search Icon (when empty and not loading) */}
        {!isLoading && !shouldShowClear && !hasValue && !rightIcon && (
          <Icon
            name="magnify"
            size={iconSize.md}
            color={t.icon.secondary}
            style={styles.iconRight}
          />
        )}

        {/* Custom Right Icon */}
        {rightIcon && !shouldShowClear && !isLoading && (
          <View style={styles.iconRight}>{rightIcon}</View>
        )}
      </View>

      {/* Helper Text / Error Message (mutually exclusive per Fiori spec) */}
      {message && (
        <View style={styles.messageRow}>
          {message.isError && (
            <Icon
              name="alert-circle"
              size={iconSize.sm}
              color={t.status.negative.text}
              style={styles.messageIcon}
            />
          )}
          <Text
            style={[styles.helperText, message.isError && styles.errorText]}
            accessibilityLiveRegion={message.isError ? 'polite' : 'none'}
          >
            {message.text}
          </Text>
        </View>
      )}

      {/* Floating Suggestions List */}
      {!onStrip && showList && suggestions.length > 0 && (
        <View style={[styles.dropdownContainer, suggestionPlacement === 'inline' && styles.dropdownInline, listStyle]}>
          <FlatList
            data={suggestions}
            keyExtractor={keyExtractor}
            renderItem={({ item, index }) => (
              <Pressable
                style={({ pressed }) => [
                  styles.dropdownItem,
                  pressed && styles.dropdownItemPressed,
                  index === suggestions.length - 1 && styles.dropdownItemLast,
                ]}
                accessibilityRole="button"
                accessibilityLabel={getItemAccessibilityLabel?.(item)}
                onPress={() => handleSelectItem(item)}
              >
                {renderItem(item)}
              </Pressable>
            )}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled={true}
            style={styles.dropdownList}
            showsVerticalScrollIndicator={false}
            ListFooterComponent={footerRow}
          />
        </View>
      )}

      {/* Empty State */}
      {!onStrip && showList && !isLoading && suggestions.length === 0 && query.length >= minChars && (
        <View
          style={[styles.dropdownContainer, suggestionPlacement === 'inline' && styles.dropdownInline, listStyle, styles.emptyState]}
          accessibilityLiveRegion="polite"
        >
          <Icon
            name="magnify"
            size={iconSize.lg}
            color={t.icon.secondary}
            style={styles.emptyIcon}
          />
          <Text style={styles.emptyText}>{emptyText}</Text>
          {footerRow}
        </View>
      )}
    </View>
  );
}

// ============================================================================
// STYLES (SAP Fiori Form Cell)
// ============================================================================

const makeStyles = (t: ThemeTokens) => ({
  container: {
    position: 'relative' as const,
    marginBottom: space.lg,
  },
  containerDisabled: {
    opacity: t.interaction.disabledOpacity,
  },
  label: {
    ...typography.footnote,
    color: t.text.secondary,
    marginBottom: space.xs,
  },
  labelError: {
    color: t.status.negative.text,
  },
  required: {
    color: t.text.required,
  },
  textDisabled: {
    color: t.text.disabled,
  },
  inputContainer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    borderRadius: radius.field,
    minHeight: touchTarget,
    paddingHorizontal: space.md,
    // The focus, error and read-only styles trade border width against this padding: the height never changes.
    paddingVertical: 1,
    backgroundColor: t.surface.field,
    borderWidth: 1,
    borderColor: t.border.field,
  },
  fieldFocused: {
    borderWidth: 2,
    borderColor: t.border.fieldFocus,
    paddingHorizontal: space.md - 1,
    paddingVertical: 0,
  },
  fieldError: {
    borderWidth: 2,
    borderColor: t.status.negative.border,
    paddingHorizontal: space.md - 1,
    paddingVertical: 0,
  },
  fieldReadOnly: {
    borderWidth: 0,
    backgroundColor: t.surface.fieldReadOnly,
    paddingHorizontal: space.md + 1,
    paddingVertical: 2,
  },
  input: {
    ...typography.body,
    flex: 1,
    color: t.text.primary,
    paddingVertical: space.sm,
    paddingHorizontal: 0,
    ...Platform.select({
      android: {
        textAlignVertical: 'center' as const,
        includeFontPadding: false,
      },
      default: {},
    }),
  },
  leftIcon: {
    marginRight: space.sm,
  },
  iconRight: {
    marginLeft: space.sm,
  },
  clearButton: {
    marginLeft: space.sm,
  },
  messageRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    marginTop: space.xs,
  },
  messageIcon: {
    marginTop: 1,
    marginRight: space.xs,
  },
  helperText: {
    ...typography.footnote,
    flex: 1,
    color: t.text.secondary,
  },
  errorText: {
    color: t.status.negative.text,
  },
  dropdownContainer: {
    position: 'absolute' as const,
    top: '100%' as const,
    left: 0,
    right: 0,
    backgroundColor: t.surface.sheet,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.border.separator,
    borderRadius: radius.button,
    maxHeight: DROPDOWN_MAX_HEIGHT,
    marginTop: space.xs,
    overflow: 'hidden' as const,
    ...t.shadow[3],
    zIndex: 1000,
  },
  dropdownInline: {
    position: 'relative' as const,
    top: 0,
  },
  dropdownList: {
    maxHeight: DROPDOWN_MAX_HEIGHT,
  },
  dropdownItem: {
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
    minHeight: touchTarget,
    justifyContent: 'center' as const,
  },
  dropdownItemPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  dropdownItemLast: {
    borderBottomWidth: 0,
  },
  emptyState: {
    paddingVertical: space.xl,
    paddingHorizontal: space.lg,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  emptyIcon: {
    marginBottom: space.sm,
  },
  footerRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    alignSelf: 'stretch' as const,
    gap: space.sm,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    minHeight: touchTarget,
  },
  footerText: {
    ...typography.body,
    color: t.brand.tint,
  },
  emptyText: {
    ...typography.footnote,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },
});

export const RemoteAutocompleteInput = forwardRef(RemoteAutocompleteInputInner) as <T>(
  props: RemoteAutocompleteInputProps<T> & { ref?: Ref<RemoteAutocompleteInputHandle> },
) => ReactElement | null;

// ============================================================================
// DEFAULT EXPORT
// ============================================================================

export default RemoteAutocompleteInput;
