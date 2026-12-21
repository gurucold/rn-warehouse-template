/**
 * Search field at the top of a list (docs/STYLE_GUIDE.md §13.8, §14.6).
 *
 * Searches as the user types: after 300 ms and at least two characters. A list that passes `searchOnEnter` waits
 * until the search is entered.
 * Shows a spinner while the list loads, a clear button (which also closes the
 * keyboard), and the last searches of this session when the field is focused and empty.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as translate } from '@/i18n';
import { fontWeight, iconSize, layout, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';

import { SEARCH_MIN_LENGTH, recentSearches, rememberSearch } from '../recentSearches';
import { hasTooManyWords } from '../searchMatch';
import { listRefreshAccessibility } from '@/components/lists/listRefreshAccessibility';
import type { TextInputRef } from '@/types/nativeRefs';
import type { SearchSuggestionsBinding } from './SmartSearchNames';

export const SEARCH_DEBOUNCE_MS = 300;
/** The server reads at most this much of a search (search_terms, backend migrations 35 and 36). */
export const SEARCH_MAX_LENGTH = 120;
export { SEARCH_MIN_LENGTH, forgetRecentSearches, recentSearches, rememberSearch } from '../recentSearches';

/** A button beside the search field. */
export interface CreateAction {
  /** Accessible name, e.g. "Create GRN". */
  label: string;
  onPress: () => void;
  testID?: string;
}

export interface ListSearchFieldProps {
  listKey: string;
  /** The search in effect. */
  value: string;
  onSearch: (text: string) => void;
  placeholder: string;
  /** What a screen reader calls the field, when the placeholder is not enough. Without one, the placeholder. */
  accessibilityLabel?: string;
  /** The list is loading results for the current search. */
  loading?: boolean;
  /** The list's refresh: offered to screen readers as a "Refresh" action on the field itself (WH-220). */
  onRefresh?: () => void;
  /** For tests: the id of the text input. */
  testID?: string;
  /** The list's create button, right of the field in its row (WH-674). Leave out for who may not create. */
  createAction?: CreateAction;
  /** A camera button between the field and the create button (WH-706): only the GRN list passes it. */
  photoAction?: CreateAction;
  /** Fewest characters that are searched for. A list that answers from the first letter passes 1. */
  minLength?: number;
  /**
   * Told whether the field is in use: it has the focus, or something is typed in it. A field that is given this also
   * lets go of the focus when the keyboard is closed (the Android Back key closes it and leaves the focus), so
   * "in use" ends there too (WH-252). Pass a stable function.
   */
  onInUseChange?: (inUse: boolean) => void;
  /**
   * Told whether the field has the focus, text or not: the rows of a header that folds stay only then (WH-660). A field
   * that is given this also lets go of the focus with the keyboard, as with `onInUseChange`. Pass a stable function.
   */
  onFocusChange?: (focused: boolean) => void;
  /**
   * For a screen that shows the last searches itself: the field draws no row of its own, and tells the screen whether
   * it is empty, with or without the focus (WH-500). It lets go of the focus with the keyboard, as with
   * `onInUseChange`. Pass a stable function.
   */
  onBlankChange?: (blank: boolean) => void;
  /**
   * Names to choose while typing (WH-652): the field tells the dropdown what is typed, its focus, and when the Search
   * key or the clear button closes it; the screen draws the dropdown (`SearchSuggestionsOverlay`). Off unless a list
   * asks for it; only the GRN list does.
   */
  suggestions?: SearchSuggestionsBinding;
  /**
   * Nothing is searched while typing (WH-652, design smart-search-grn-list.md 2.2): the field searches on the Search
   * key, a recent search, when it lets go of the focus with text in it (the keyboard put away), and at once when it is
   * emptied. Only the GRN list asks for it; its field also lets go of the focus with the keyboard (`onFocusChange`).
   */
  searchOnEnter?: boolean;
}

const makeStyles = (t: ThemeTokens) => ({
  wrap: {
    paddingHorizontal: layout.marginCompact,
    paddingBottom: space.sm,
    backgroundColor: t.surface.header,
  },
  // The field and the create button beside it; the button is as tall as the field (WH-674).
  row: { flexDirection: 'row' as const, alignItems: 'stretch' as const, gap: space.sm },
  create: {
    width: touchTarget,
    minHeight: touchTarget,
    borderRadius: radius.button,
    backgroundColor: t.brand.fill,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  createPressed: { backgroundColor: t.brand.fillPressed },
  // The camera button: the create button's size and shape in the field's colours, so "+" stays the only filled one (WH-706).
  photo: {
    width: touchTarget,
    minHeight: touchTarget,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: t.border.separator,
    backgroundColor: t.background.base,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  photoPressed: { backgroundColor: t.brand.subtle },
  field: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: touchTarget,
    paddingLeft: space.md,
    borderRadius: radius.button,
    // A thin line round it: in dark mode the fill alone hardly stands out from the header (WH-679).
    borderWidth: 1,
    borderColor: t.border.separator,
    backgroundColor: t.background.base,
  },
  // The input is the node Android measures, so it is a touchTarget tall itself (WH-495).
  input: {
    ...typography.body,
    flex: 1,
    minHeight: touchTarget,
    color: t.text.primary,
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
  },
  trailing: {
    width: touchTarget,
    minHeight: touchTarget,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  // No top padding: the space above each 32 high pill inside its touch target sets it off the field.
  recentRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
  },
  recentRowCentred: { flexWrap: 'wrap' as const, justifyContent: 'center' as const },
  recentTarget: { minHeight: touchTarget, justifyContent: 'center' as const },
  recentLabel: { ...typography.footnote, color: t.text.secondary },
  hint: { ...typography.footnote, color: t.text.secondary, paddingTop: space.xs },
  recentChip: {
    minHeight: 32,
    justifyContent: 'center' as const,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: t.border.button,
    backgroundColor: t.surface.card,
  },
  recentChipPressed: { backgroundColor: t.surface.cardPressed },
  recentText: { ...typography.footnote, fontWeight: fontWeight.medium, color: t.text.primary },
});

interface RecentSearchChipsProps {
  entries: readonly string[];
  onPick: (text: string) => void;
  /** Centred and wrapping, for an empty state; otherwise one row that scrolls sideways. */
  centred?: boolean;
}

/** "Recent" and one chip for each of the last searches. */
export function RecentSearchChips({ entries, onPick, centred = false }: RecentSearchChipsProps) {
  const styles = useThemedStyles(makeStyles);
  const row = (
    <View style={[styles.recentRow, centred && styles.recentRowCentred]}>
      <Text style={styles.recentLabel}>{translate('filters.search.recent')}</Text>
      {entries.map(entry => (
        <Pressable
          key={entry}
          // The whole touch target is pressable; the pill is drawn inside it (§11.2).
          style={styles.recentTarget}
          onPress={() => onPick(entry)}
          accessibilityRole="button"
          accessibilityLabel={translate('filters.search.searchAgain', { text: entry })}
        >
          {({ pressed }) => (
            <View style={[styles.recentChip, pressed && styles.recentChipPressed]}>
              <Text style={styles.recentText} numberOfLines={1} maxFontSizeMultiplier={1.6}>{entry}</Text>
            </View>
          )}
        </Pressable>
      ))}
    </View>
  );
  if (centred) return row;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      {row}
    </ScrollView>
  );
}

export function ListSearchField({ listKey, value, onSearch, placeholder, accessibilityLabel = placeholder, loading = false, onRefresh, testID, minLength = SEARCH_MIN_LENGTH, onInUseChange, onFocusChange, onBlankChange, suggestions, searchOnEnter = false, createAction, photoAction }: ListSearchFieldProps) {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  const committed = useRef(value);
  // What the field holds now: read when it lets go of the focus, which can come before the next draw.
  const held = useRef(value);
  const show = useCallback((next: string) => {
    held.current = next;
    setText(next);
  }, []);
  const inputRef = useRef<TextInputRef>(null);

  const inUse = focused || text !== '';
  useEffect(() => {
    onInUseChange?.(inUse);
  }, [inUse, onInUseChange]);

  useEffect(() => {
    onFocusChange?.(focused);
  }, [focused, onFocusChange]);

  const blank = text.trim() === '';
  useEffect(() => {
    onBlankChange?.(blank);
  }, [blank, onBlankChange]);

  const blursWithKeyboard = onInUseChange !== undefined || onFocusChange !== undefined || onBlankChange !== undefined;
  useEffect(() => {
    if (!blursWithKeyboard) return undefined;
    const subscription = Keyboard.addListener('keyboardDidHide', () => {
      if (inputRef.current?.isFocused()) inputRef.current.blur();
    });
    return () => subscription.remove();
  }, [blursWithKeyboard]);

  // The search changed from outside (Clear all, a recent search): show it.
  useEffect(() => {
    if (value !== committed.current) {
      committed.current = value;
      show(value);
    }
  }, [value, show]);

  // A name tapped under the field or in its place: the field keeps only the words the name did not answer. They are
  // applied with the name's filter, so they are not searched again when the keyboard closes.
  useEffect(
    () =>
      suggestions?.listen(event => {
        if (event.kind !== 'taken') return;
        committed.current = event.left;
        show(event.left);
      }),
    [suggestions, show]
  );

  /** What a text is searched as: too short a text is no search. */
  const searchedAs = (next: string) => {
    const trimmed = next.trim();
    return trimmed.length >= minLength ? trimmed : '';
  };
  const commit = (next: string) => {
    const effective = searchedAs(next);
    if (effective === committed.current) return;
    committed.current = effective;
    onSearch(effective);
  };

  // The timer starts when the text changes, and calls the latest `commit` (and so the latest onSearch) when it fires.
  const latestCommit = useRef(commit);
  useLayoutEffect(() => {
    latestCommit.current = commit;
  });
  useEffect(() => {
    if (searchOnEnter) return undefined;
    const timer = setTimeout(() => latestCommit.current(text), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, searchOnEnter]);

  // A list that waits for the search to be entered is told whether its rows answer what the field holds (WH-652, 2.3):
  // not from the first letter that differs. A text too short to search, left in a field without the cursor, is no
  // search. Looked at after every draw: a search changes what was searched without changing the text.
  useLayoutEffect(() => {
    if (!searchOnEnter) return;
    const typed = held.current.trim();
    const unsearched = typed !== committed.current && (focused || searchedAs(typed) !== committed.current);
    suggestions?.setUnsearched(unsearched, unsearched && typed.length >= minLength);
  });

  const recent = focused && blank && !onBlankChange ? recentSearches(listKey) : [];
  // One letter is shown in the field but not searched for; say so, or the field and the list disagree.
  const tooShort = text.trim().length > 0 && text.trim().length < minLength;

  // The server searches for the first eight words only; say so, or the ninth looks searched for.
  const tooManyWords = hasTooManyWords(text);

  return (
    <View style={styles.wrap}>
      {/* The names drop down under the whole row, as wide as the row. */}
      <View style={styles.row} ref={suggestions?.fieldRef} collapsable={false}>
        <View style={styles.field}>
          <Icon name="magnify" size={iconSize.md} color={t.icon.secondary} />
          <TextInput
            ref={inputRef}
            style={styles.input}
            testID={testID}
            value={text}
            onChangeText={next => {
              show(next);
              suggestions?.onTyped(next);
              // Emptied: an earlier search ends at once.
              if (searchOnEnter && next.trim() === '') commit('');
            }}
            placeholder={placeholder}
            placeholderTextColor={t.text.placeholder}
            accessibilityLabel={accessibilityLabel}
            {...(onRefresh ? listRefreshAccessibility(onRefresh) : null)}
            returnKeyType="search"
            // Names and numbers are typed here; a number range is put in capitals when it is read.
            autoCapitalize="none"
            maxLength={SEARCH_MAX_LENGTH}
            autoCorrect={false}
            onFocus={() => {
              setFocused(true);
              suggestions?.onFocusChange(true);
            }}
            onBlur={() => {
              setFocused(false);
              suggestions?.onFocusChange(false);
              // The keyboard was put away: the list searches the text, so the two never disagree.
              if (searchOnEnter && held.current !== committed.current) commit(held.current);
              rememberSearch(listKey, committed.current);
            }}
            onSubmitEditing={() => {
              // The Search key chooses no name: the dropdown closes and the list searches the text.
              suggestions?.close();
              commit(text);
              rememberSearch(listKey, text);
            }}
          />
          {loading && text.trim().length >= minLength ? (
            <View style={styles.trailing} accessibilityLabel={translate('filters.search.searching')} accessibilityLiveRegion="polite">
              <ActivityIndicator size="small" color={t.brand.tint} />
            </View>
          ) : text.length > 0 ? (
            <Pressable
              style={styles.trailing}
              onPress={() => {
                show('');
                suggestions?.close();
                commit('');
                // Cleared means done with the field: put the keyboard away (the list is behind it).
                Keyboard.dismiss();
              }}
              accessibilityRole="button"
              accessibilityLabel={translate('common.clearSearch')}
            >
              <Icon name="close-circle" size={iconSize.md} color={t.icon.secondary} />
            </Pressable>
          ) : null}
        </View>
        {photoAction ? (
          <Pressable
            style={({ pressed }) => [styles.photo, pressed && styles.photoPressed]}
            onPress={photoAction.onPress}
            accessibilityRole="button"
            accessibilityLabel={photoAction.label}
            testID={photoAction.testID}
          >
            <Icon name="camera-outline" size={iconSize.lg} color={t.brand.tint} allowFontScaling={false} />
          </Pressable>
        ) : null}
        {createAction ? (
          <Pressable
            style={({ pressed }) => [styles.create, pressed && styles.createPressed]}
            onPress={createAction.onPress}
            accessibilityRole="button"
            accessibilityLabel={createAction.label}
            testID={createAction.testID}
          >
            <Icon name="plus" size={iconSize.lg} color={t.brand.onFill} allowFontScaling={false} />
          </Pressable>
        ) : null}
      </View>
      {tooShort ? (
        <Text style={styles.hint} accessibilityLiveRegion="polite">{translate('filters.search.minLength')}</Text>
      ) : null}
      {tooManyWords ? (
        <Text style={styles.hint} accessibilityLiveRegion="polite">{translate('filters.search.tooManyWords')}</Text>
      ) : null}
      {recent.length > 0 && (
        <RecentSearchChips
          entries={recent}
          onPick={entry => {
            show(entry);
            commit(entry);
          }}
        />
      )}
    </View>
  );
}

export default ListSearchField;
