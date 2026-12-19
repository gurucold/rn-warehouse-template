/**
 * The names of the GRN list's smart search (WH-652, design product/design/smart-search-grn-list.md sections 4.2, 4.3):
 *
 * - `SimilarNamesBlock`: several close names in place of the centred "no match" (4.2).
 * - `useSearchSuggestions` and `SearchSuggestionsOverlay`: up to five customers and items under the search field while
 *   typing (4.3). The field reports what is typed (`SearchSuggestionsBinding`, an option of ListSearchField); the
 *   screen draws the dropdown over its own area, so a header that clips or scrolls away never cuts it off.
 *
 * Every name comes from the server; nothing is ever chosen without a tap.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { Button } from '@/components/ui/Button';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as translate } from '@/i18n';
import type { GrnSearchName } from '@/services/search-service';
import { fontWeight, iconSize, layout, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import type { ViewRef } from '@/types/nativeRefs';
import { nameKindLine, nameSpoken, nameTitle } from '../smartSearch';
import { HighlightedText, searchWords } from './HighlightedText';
import { SEARCH_DEBOUNCE_MS } from './ListSearchField';

const NO_WORDS: string[] = [];
/** The dropdown opens from two characters, and never for a text with a digit: the list finds numbers (design 2.1). */
const SUGGEST_MIN_LENGTH = 2;
const HAS_DIGIT = /\p{Nd}/u;
const suggestible = (text: string): boolean => text.trim().length >= SUGGEST_MIN_LENGTH && !HAS_DIGIT.test(text);

const makeStyles = (t: ThemeTokens) => ({
  // 4.2
  block: { paddingHorizontal: layout.marginCompact, paddingBottom: space.xl },
  blockTitle: { ...typography.subhead, color: t.text.secondary, paddingVertical: space.sm },
  // The heading of the filter picker's similar names (WH-647).
  heading: { ...typography.footnote, fontWeight: fontWeight.semibold, color: t.text.secondary, paddingVertical: space.sm },
  clear: { marginTop: space.lg, alignItems: 'center' as const },
  // Rows: the customer rows of Select sender.
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
    minHeight: touchTarget,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  rowInDropdown: { paddingHorizontal: space.lg },
  rowPressed: { backgroundColor: t.surface.cardPressed },
  rowText: { flex: 1 },
  name: { ...typography.body, color: t.text.primary },
  kind: { ...typography.footnote, color: t.text.secondary, marginTop: space.xxs },
  // 4.3: the look of RemoteAutocompleteInput's overlay list.
  overlay: { position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0 },
  backdrop: { position: 'absolute' as const, left: 0, right: 0, bottom: 0 },
  dropdown: {
    position: 'absolute' as const,
    backgroundColor: t.surface.sheet,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.border.separator,
    borderRadius: radius.button,
    overflow: 'hidden' as const,
    ...t.shadow[3],
  },
  dropdownHeading: { paddingHorizontal: space.lg },
  groupLine: { height: StyleSheet.hairlineWidth, backgroundColor: t.border.separator },
});
type Styles = ReturnType<typeof makeStyles>;

interface NameRowProps {
  name: GrnSearchName;
  /** The typed words in bold; none for close names. */
  words: string[];
  onPress: (name: GrnSearchName) => void;
  styles: Styles;
  inDropdown?: boolean;
}

/** One name: icon, the name in full, Customer or Item under it. One button for a screen reader. */
function NameRow({ name, words, onPress, styles, inDropdown = false }: NameRowProps) {
  const t = useTokens();
  return (
    <Pressable
      style={({ pressed }) => [styles.row, inDropdown && styles.rowInDropdown, pressed && styles.rowPressed]}
      onPress={() => onPress(name)}
      accessibilityRole="button"
      accessibilityLabel={nameSpoken(name)}
      accessibilityHint={translate('filters.search.smart.nameHint')}
    >
      <Icon name={name.kind === 'customer' ? 'account-outline' : 'package-variant'} size={iconSize.md} color={t.icon.secondary} />
      <View style={styles.rowText}>
        <HighlightedText style={styles.name} text={nameTitle(name)} words={words} />
        <Text style={styles.kind}>{nameKindLine(name)}</Text>
      </View>
      {inDropdown ? null : <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />}
    </Pressable>
  );
}

export interface SimilarNamesBlockProps {
  /** The whole search, for the title. */
  search: string;
  names: GrnSearchName[];
  onPick: (name: GrnSearchName) => void;
  onClear: () => void;
}

/** Several close names: no GRNs, "Similar names" and the names to tap, in place of the centred "no match" (4.2). */
export function SimilarNamesBlock({ search, names, onPick, onClear }: SimilarNamesBlockProps) {
  const styles = useThemedStyles(makeStyles);
  // Spoken once, politely, when the names appear; focus and keyboard do not move.
  const spoken = translate('filters.search.smart.similarAnnounced', { search, count: names.length });
  useEffect(() => {
    AccessibilityInfo.announceForAccessibilityWithOptions(spoken, { queue: true });
  }, [spoken]);
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.block} testID="grn-similar-names">
      <Text style={styles.blockTitle}>{translate('filters.empty.noMatchSearch.grn', { search })}</Text>
      <Text style={styles.heading} accessibilityRole="header">{translate('customers.search.similar')}</Text>
      {names.map(name => (
        <NameRow key={`${name.kind}:${name.id}`} name={name} words={NO_WORDS} onPress={onPick} styles={styles} />
      ))}
      <View style={styles.clear}>
        <Button type="tertiary" onPress={onClear} accessibilityLabel={translate('filters.empty.clearSearchAndFilters')}>
          {translate('filters.empty.clearSearchAndFilters')}
        </Button>
      </View>
    </ScrollView>
  );
}

/** What ListSearchField tells the dropdown (its `suggestions` option). Every function is stable. */
export interface SearchSuggestionsBinding {
  /** The field's box: the dropdown is drawn directly under it, as wide as it. */
  fieldRef: React.RefObject<ViewRef | null>;
  /** The person changed the text (a text set from outside is not told). */
  onTyped: (text: string) => void;
  onFocusChange: (focused: boolean) => void;
  /** The Search key or the clear button: the dropdown closes. */
  close: () => void;
}

/** Where the field's bottom edge is in the window, and how wide the field is. */
interface Anchor {
  x: number;
  y: number;
  width: number;
}

export interface SearchDropdown {
  names: GrnSearchName[];
  /** The text the names answer: its words are bold in names found by letters. */
  text: string;
  anchor: Anchor;
}

export interface UseSearchSuggestionsOptions {
  /** Names for a text; [] for none. Never throws. */
  load: (text: string) => Promise<GrnSearchName[]>;
  /** A name was tapped: `text` is the text the names answered. */
  onPick: (name: GrnSearchName, text: string) => void;
}

/** The state of the dropdown under a list's search field (design 2.1, 4.3). */
export function useSearchSuggestions({ load, onPick }: UseSearchSuggestionsOptions) {
  const fieldRef = useRef<ViewRef | null>(null);
  const [typed, setTyped] = useState('');
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState<{ text: string; names: GrnSearchName[]; anchor: Anchor } | null>(null);
  const latest = useRef(0);
  const loadRef = useRef(load);
  const pickRef = useRef(onPick);
  useEffect(() => {
    loadRef.current = load;
    pickRef.current = onPick;
  });

  // After the search's own pause, ask for the names of what is typed. An older answer never replaces a newer one; the
  // names of the text before stay until the new answer, with no spinner of their own.
  useEffect(() => {
    if (!focused || !open || !suggestible(typed)) {
      latest.current += 1;
      return undefined;
    }
    const asked = ++latest.current;
    const text = typed.trim();
    const timer = setTimeout(() => {
      void (async () => {
        const names = await loadRef.current(text);
        if (asked !== latest.current) return;
        if (names.length === 0) {
          setAnswer(null);
          return;
        }
        const field = fieldRef.current;
        if (!field) return;
        field.measureInWindow((x, y, width, height) => {
          if (asked !== latest.current) return;
          setAnswer({ text, names, anchor: { x, y: y + height, width } });
        });
      })();
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed, focused, open]);

  const onTyped = useCallback((text: string) => {
    setTyped(text);
    // It opens again when the text changes.
    setOpen(true);
  }, []);
  const onFocusChange = useCallback((next: boolean) => {
    setFocused(next);
    // The keyboard going away takes the focus with it, and the dropdown closes.
    if (!next) setOpen(false);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const binding = useMemo<SearchSuggestionsBinding>(() => ({ fieldRef, onTyped, onFocusChange, close }), [onTyped, onFocusChange, close]);

  const visible = focused && open && suggestible(typed) && answer !== null;
  const dropdown: SearchDropdown | null = visible ? answer : null;

  const pick = useCallback(
    (name: GrnSearchName) => {
      if (!answer) return;
      setOpen(false);
      Keyboard.dismiss();
      pickRef.current(name, answer.text);
    },
    [answer]
  );
  return { binding, dropdown, pick, dismiss: close };
}

export interface SearchSuggestionsOverlayProps {
  dropdown: SearchDropdown | null;
  onPick: (name: GrnSearchName) => void;
  /** A tap outside the dropdown: it closes, and the tap does nothing else. */
  onDismiss: () => void;
}

/**
 * The dropdown, drawn over the screen's area (place it last, filling the area that ends above the keyboard): directly
 * under the field, as wide as it, over the filter bar and the list, which do not move. Never taller than the room above
 * the keyboard; it scrolls inside.
 */
export function SearchSuggestionsOverlay({ dropdown, onPick, onDismiss }: SearchSuggestionsOverlayProps) {
  const styles = useThemedStyles(makeStyles);
  const areaRef = useRef<ViewRef | null>(null);
  const [area, setArea] = useState<{ x: number; y: number; height: number } | null>(null);
  const measure = () => {
    areaRef.current?.measureInWindow((x, y, _width, height) => setArea({ x, y, height }));
  };
  // The field may have moved since the area was measured (the header scrolls); measure again when the dropdown opens.
  const opened = dropdown !== null;
  useEffect(() => {
    if (opened) areaRef.current?.measureInWindow((x, y, _width, height) => setArea({ x, y, height }));
  }, [opened]);

  // Spoken once, politely, when it opens or its number of names changes; the cursor stays in the field.
  const count = dropdown?.names.length ?? 0;
  useEffect(() => {
    if (count > 0) {
      AccessibilityInfo.announceForAccessibilityWithOptions(translate('filters.search.smart.namesToChoose', { count }), { queue: true });
    }
  }, [count]);

  const groups = useMemo(() => {
    if (!dropdown) return null;
    const similar = dropdown.names.filter(name => name.tier === 'similar');
    const byLetters = dropdown.names.filter(name => name.tier !== 'similar');
    return { similar, byLetters, words: searchWords(dropdown.text) };
  }, [dropdown]);

  return (
    <View ref={areaRef} style={styles.overlay} pointerEvents="box-none" onLayout={measure}>
      {dropdown && groups && area ? (
        <>
          <Pressable
            style={[styles.backdrop, { top: dropdown.anchor.y - area.y }]}
            onPress={onDismiss}
            accessible={false}
            importantForAccessibility="no"
            testID="search-suggestions-outside"
          />
          <View
            style={[
              styles.dropdown,
              {
                top: dropdown.anchor.y - area.y + space.xs,
                left: dropdown.anchor.x - area.x,
                width: dropdown.anchor.width,
                maxHeight: Math.max(touchTarget, area.height - (dropdown.anchor.y - area.y) - space.xs - space.sm),
              },
            ]}
            testID="search-suggestions"
          >
            <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled>
              {groups.similar.length > 0 ? (
                <Text style={[styles.heading, styles.dropdownHeading]} accessibilityRole="header">
                  {translate('customers.search.similar')}
                </Text>
              ) : null}
              {groups.similar.map(name => (
                <NameRow key={`s:${name.kind}:${name.id}`} name={name} words={NO_WORDS} onPress={onPick} styles={styles} inDropdown />
              ))}
              {groups.similar.length > 0 && groups.byLetters.length > 0 ? <View style={styles.groupLine} /> : null}
              {groups.byLetters.map(name => (
                <NameRow key={`w:${name.kind}:${name.id}`} name={name} words={groups.words} onPress={onPick} styles={styles} inDropdown />
              ))}
            </ScrollView>
          </View>
        </>
      ) : null}
    </View>
  );
}
