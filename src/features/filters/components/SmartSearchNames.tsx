/**
 * The names of a list's smart search (WH-652 on the GRN list, WH-671 on Dispatches; design
 * product/design/smart-search-grn-list.md sections 4.2, 4.3):
 *
 * - `SimilarNamesBlock`: several close names in place of the centred "no match" (4.2).
 * - `useSearchSuggestionsChannel` and `SearchSuggestions`: up to five customers and items under the search field while
 *   typing (4.3). The field reports what is typed (`SearchSuggestionsBinding`, an option of ListSearchField) to the
 *   dropdown alone; the screen draws the dropdown over its own area, so a header that clips or scrolls away never cuts
 *   it off.
 *
 * Names that hold what was typed come from the phone copy at once when it has any (WH-659); close names come from the
 * server alone. Nothing is ever chosen without a tap.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { Button } from '@/components/ui/Button';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as translate } from '@/i18n';
import type { GrnLookupTiming, GrnSearchName } from '@/services/search-service';
import { fontWeight, iconSize, layout, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import type { ViewRef } from '@/types/nativeRefs';
import { createLogger } from '@/utils/logger';
import { nameKindLine, nameSpoken, nameTitle, smartSearchText, type SmartSearchList } from '../smartSearch';
import { HighlightedText, searchWords } from './HighlightedText';

// Durations and counts only: never a name or what is typed.
const log = createLogger('smartSearch');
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
  // Above the scrolling-away header (zIndex 1), which would cover the dropdown's top; on Android the elevation keeps it
  // above elevated siblings too. Sheets stand outside this layer and dialogs are Modals, so both stay above it.
  overlay: {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 2,
    elevation: t.shadow[3].elevation,
  },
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
  /** The list it filters: its screen-reader hint names it. */
  list: SmartSearchList;
  inDropdown?: boolean;
}

/** One name: icon, the name in full, Customer or Item under it. One button for a screen reader. */
function NameRow({ name, words, onPress, styles, list, inDropdown = false }: NameRowProps) {
  const t = useTokens();
  return (
    <Pressable
      style={({ pressed }) => [styles.row, inDropdown && styles.rowInDropdown, pressed && styles.rowPressed]}
      onPress={() => onPress(name)}
      accessibilityRole="button"
      accessibilityLabel={nameSpoken(name)}
      accessibilityHint={smartSearchText(list, 'nameHint')}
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
  list: SmartSearchList;
  /** The whole search, for the title. */
  search: string;
  names: GrnSearchName[];
  onPick: (name: GrnSearchName) => void;
  onClear: () => void;
}

/** Several close names: no rows, "Similar names" and the names to tap, in place of the centred "no match" (4.2). */
export function SimilarNamesBlock({ list, search, names, onPick, onClear }: SimilarNamesBlockProps) {
  const styles = useThemedStyles(makeStyles);
  // Spoken once, politely, when the names appear; focus and keyboard do not move.
  const spoken = smartSearchText(list, 'similarAnnounced', { search, count: names.length });
  useEffect(() => {
    AccessibilityInfo.announceForAccessibilityWithOptions(spoken, { queue: true });
  }, [spoken]);
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.block} testID={`${list}-similar-names`}>
      <Text style={styles.blockTitle}>{smartSearchText(list, 'noMatch', { search })}</Text>
      <Text style={styles.heading} accessibilityRole="header">{translate('customers.search.similar')}</Text>
      {names.map(name => (
        <NameRow key={`${name.kind}:${name.id}`} name={name} words={NO_WORDS} onPress={onPick} styles={styles} list={list} />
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
  /** A name was tapped: `left` is what stays of the typed words. The field shows it and does not search it again. */
  take: (left: string) => void;
  /**
   * Whether the field now holds a text that has not been searched (design 2.3), and whether it is long enough for the
   * list to say how to search it; told at every draw of the field.
   */
  setUnsearched: (unsearched: boolean, hintDue: boolean) => void;
  /** The field listens for `taken`. */
  listen: SearchSuggestionsChannel['listen'];
}

type SuggestionsEvent = { kind: 'typed'; text: string } | { kind: 'focus'; focused: boolean } | { kind: 'close' } | { kind: 'taken'; left: string } | { kind: 'unsearched' };

/**
 * The line from the search field to the dropdown, made once per screen and never changed. What is typed goes straight
 * to the dropdown (`SearchSuggestions`), so a letter redraws the dropdown only, never the screen and its list.
 */
export interface SearchSuggestionsChannel {
  binding: SearchSuggestionsBinding;
  listen: (listener: (event: SuggestionsEvent) => void) => () => void;
  /** The field's last `setUnsearched`, kept for a list that is drawn after it was told. */
  unsearched: () => boolean;
  hintDue: () => boolean;
}

function createChannel(): SearchSuggestionsChannel {
  const listeners = new Set<(event: SuggestionsEvent) => void>();
  const emit = (event: SuggestionsEvent) => {
    for (const listener of [...listeners]) listener(event);
  };
  const listen: SearchSuggestionsChannel['listen'] = listener => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  let unsearched = false;
  let hintDue = false;
  return {
    unsearched: () => unsearched,
    hintDue: () => hintDue,
    binding: {
      fieldRef: React.createRef<ViewRef>(),
      onTyped: text => emit({ kind: 'typed', text }),
      onFocusChange: focused => emit({ kind: 'focus', focused }),
      close: () => emit({ kind: 'close' }),
      take: left => emit({ kind: 'taken', left }),
      setUnsearched: (next, nextHintDue) => {
        if (next === unsearched && nextHintDue === hintDue) return;
        unsearched = next;
        hintDue = nextHintDue;
        emit({ kind: 'unsearched' });
      },
      listen,
    },
    listen,
  };
}

/** The screen's channel: give `binding` to the search field and the channel to `SearchSuggestions`. */
export function useSearchSuggestionsChannel(): SearchSuggestionsChannel {
  const [channel] = useState(createChannel);
  return channel;
}

/** Where the field's bottom edge is in the window, and how wide the field is. */
interface Anchor {
  x: number;
  y: number;
  width: number;
}

/** One lookup's parts up to its answer, in milliseconds since the epoch or as durations (development builds only). */
interface LookupMarks {
  /** Whose names are shown. */
  from: 'phone' | 'server';
  /** The last letter. */
  typedAt: number;
  pauseMs: number;
  clientMs: number | null;
  callMs: number | null;
  /** Where the field is: asked beside the lookup, so it is part of the total only when it is the slower. */
  placeMs: number;
  answeredAt: number;
  /** Lookups answered after a newer one was asked, since the last names shown. */
  dropped: number;
}

/** One lookup, from the last letter to its names on screen. Durations and counts only: never a name or the text. */
export interface SuggestTiming {
  from: 'phone' | 'server';
  pauseMs: number;
  clientMs: number | null;
  callMs: number | null;
  placeMs: number;
  drawMs: number;
  totalMs: number;
  names: number;
  dropped: number;
}

export interface SearchDropdown {
  names: GrnSearchName[];
  /** The text the names answer: its words are bold in names found by letters. */
  text: string;
  anchor: Anchor;
  /** Development builds only; null otherwise. */
  marks: LookupMarks | null;
}

/** The dropdown asks the server this long after the last letter (design 2.1); the list's own search waits longer. */
export const SUGGEST_PAUSE_MS = 150;

export interface SearchSuggestionsProps {
  channel: SearchSuggestionsChannel;
  /**
   * The phone's own names for a text, asked at every letter: [] when it has none, null when it cannot tell. Never
   * throws. Names it has are shown at once and `load` is not asked.
   */
  loadLocal?: (text: string) => Promise<GrnSearchName[] | null>;
  /** The server's names for a text; [] for none. Never throws. Fills in `timing` with the parts it timed. */
  load: (text: string, timing: GrnLookupTiming) => Promise<GrnSearchName[]>;
  /** A name was tapped: `text` is the text the names answered. */
  onPick: (name: GrnSearchName, text: string) => void;
  /** The list it filters, for the names' screen-reader hint; the GRN list when left out. */
  list?: SmartSearchList;
}

/**
 * The dropdown under a list's search field (design 2.1, 4.3), with its own state: what is typed, the focus and the
 * names. Place it last in the screen's area, which ends above the keyboard.
 */
export function SearchSuggestions({ channel, loadLocal, load, onPick, list = 'grn' }: SearchSuggestionsProps) {
  const [typed, setTyped] = useState('');
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState<SearchDropdown | null>(null);
  const latest = useRef(0);
  const dropped = useRef(0);
  const loadRef = useRef(load);
  const loadLocalRef = useRef(loadLocal);
  const pickRef = useRef(onPick);
  useEffect(() => {
    loadRef.current = load;
    loadLocalRef.current = loadLocal;
    pickRef.current = onPick;
  });

  useEffect(
    () =>
      channel.listen(event => {
        switch (event.kind) {
          case 'typed':
            setTyped(event.text);
            // It opens again when the text changes.
            setOpen(true);
            return;
          case 'focus':
            setFocused(event.focused);
            // The keyboard going away takes the focus with it, and the dropdown closes.
            if (!event.focused) setOpen(false);
            return;
          case 'close':
          case 'taken':
            setOpen(false);
            return;
          case 'unsearched':
            return;
        }
      }),
    [channel]
  );

  // Ask the phone for the names of what is typed at once, and the server after the pause when the phone has none to
  // show. An older answer never replaces a newer one. Without the phone's names, those of the text before stay until the
  // server's answer, with no spinner of their own.
  useEffect(() => {
    if (!focused || !open || !suggestible(typed)) {
      latest.current += 1;
      return undefined;
    }
    const asked = ++latest.current;
    const text = typed.trim();
    const typedAt = Date.now();
    // Names are shown where the field is, asked beside the lookup.
    const show = async (from: LookupMarks['from'], lookup: Promise<GrnSearchName[]>, askedAt: number, timing: GrnLookupTiming) => {
      const placedAt = Date.now();
      const field = channel.binding.fieldRef.current;
      const placed = new Promise<{ anchor: Anchor; placeMs: number } | null>(resolve => {
        if (!field) {
          resolve(null);
          return;
        }
        field.measureInWindow((x, y, width, height) => resolve({ anchor: { x, y: y + height, width }, placeMs: Date.now() - placedAt }));
      });
      const [names, place] = await Promise.all([lookup, placed]);
      if (asked !== latest.current) {
        dropped.current += 1;
        return;
      }
      if (names.length === 0) {
        setAnswer(null);
        return;
      }
      if (!place) return;
      const marks: LookupMarks | null = __DEV__
        ? {
            from,
            typedAt,
            pauseMs: askedAt - typedAt,
            clientMs: timing.clientMs ?? null,
            callMs: timing.callMs ?? null,
            placeMs: place.placeMs,
            answeredAt: Date.now(),
            dropped: dropped.current,
          }
        : null;
      dropped.current = 0;
      setAnswer({ text, names, anchor: place.anchor, marks });
    };
    const fromPhone = (async (): Promise<boolean> => {
      const names = (await loadLocalRef.current?.(text)) ?? null;
      if (names === null || asked !== latest.current) return false;
      if (names.length === 0) {
        // The names on screen no longer match: closed while the server is asked.
        setAnswer(null);
        return false;
      }
      await show('phone', Promise.resolve(names), typedAt, {});
      return true;
    })();
    const timer = setTimeout(() => {
      void (async () => {
        if ((await fromPhone) || asked !== latest.current) return;
        const timing: GrnLookupTiming = {};
        await show('server', loadRef.current(text, timing), Date.now(), timing);
      })();
    }, SUGGEST_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed, focused, open, channel]);

  const visible = focused && open && suggestible(typed) && answer !== null;
  const dropdown = visible ? answer : null;
  const close = useCallback(() => setOpen(false), []);
  const pick = useCallback(
    (name: GrnSearchName) => {
      if (!answer) return;
      setOpen(false);
      // The pick first: the field drops the typed text before closing the keyboard could search it.
      pickRef.current(name, answer.text);
      Keyboard.dismiss();
    },
    [answer]
  );
  return <SearchSuggestionsOverlay dropdown={dropdown} onPick={pick} onDismiss={close} list={list} />;
}

interface SearchSuggestionsOverlayProps {
  dropdown: SearchDropdown | null;
  onPick: (name: GrnSearchName) => void;
  /** A tap outside the dropdown: it closes, and the tap does nothing else. */
  onDismiss: () => void;
  list: SmartSearchList;
}

interface Area {
  x: number;
  y: number;
  height: number;
}

/**
 * The dropdown, drawn over the screen's area (filling the area that ends above the keyboard): directly under the field,
 * as wide as it, over the filter bar and the list, which do not move. Never taller than the room above the keyboard;
 * it scrolls inside.
 */
function SearchSuggestionsOverlay({ dropdown, onPick, onDismiss, list }: SearchSuggestionsOverlayProps) {
  const styles = useThemedStyles(makeStyles);
  const areaRef = useRef<ViewRef | null>(null);
  const [area, setArea] = useState<Area | null>(null);
  // A measure that finds the area where it was changes nothing, so it draws nothing again.
  const measure = useCallback(() => {
    areaRef.current?.measureInWindow((x, y, _width, height) =>
      setArea(current => (current?.x === x && current.y === y && current.height === height ? current : { x, y, height }))
    );
  }, []);
  // The field may have moved since the area was measured (the header scrolls); measure again when the dropdown opens.
  const opened = dropdown !== null;
  useEffect(() => {
    if (opened) measure();
  }, [opened, measure]);

  // Spoken once, politely, when it opens or its number of names changes; the cursor stays in the field.
  const count = dropdown?.names.length ?? 0;
  useEffect(() => {
    if (count > 0) {
      AccessibilityInfo.announceForAccessibilityWithOptions(translate('filters.search.smart.namesToChoose', { count }), { queue: true });
    }
  }, [count]);

  // Development builds: each lookup's parts, once, when its names are on screen.
  const reported = useRef<LookupMarks | null>(null);
  const marks = dropdown && area ? dropdown.marks : null;
  useEffect(() => {
    if (!__DEV__ || !marks || !dropdown || reported.current === marks) return;
    reported.current = marks;
    const drawnAt = Date.now();
    const timing: SuggestTiming = {
      from: marks.from,
      pauseMs: marks.pauseMs,
      clientMs: marks.clientMs,
      callMs: marks.callMs,
      placeMs: marks.placeMs,
      drawMs: drawnAt - marks.answeredAt,
      totalMs: drawnAt - marks.typedAt,
      names: dropdown.names.length,
      dropped: marks.dropped,
    };
    log.debug('suggest timing', timing);
  }, [marks, dropdown]);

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
                <NameRow key={`s:${name.kind}:${name.id}`} name={name} words={NO_WORDS} onPress={onPick} styles={styles} list={list} inDropdown />
              ))}
              {groups.similar.length > 0 && groups.byLetters.length > 0 ? <View style={styles.groupLine} /> : null}
              {groups.byLetters.map(name => (
                <NameRow key={`w:${name.kind}:${name.id}`} name={name} words={groups.words} onPress={onPick} styles={styles} list={list} inDropdown />
              ))}
            </ScrollView>
          </View>
        </>
      ) : null}
    </View>
  );
}
