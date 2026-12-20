/**
 * The area of a list's rows while they are not the answer to what the search field and the filters say (WH-652, WH-671,
 * design product/design/smart-search-grn-list.md section 2.3). While a text is typed or its search loads, an empty
 * area covers them; they stay mounted underneath, at their scroll place. A filter or sort changed with no text only
 * greys them.
 *
 * A list may also have the rows covered, with a spinner, when the chosen customers or items change (WH-673, Dispatches;
 * design product/design/dispatch-list-one-line.md section 9).
 *
 * What is typed reaches this view alone, as two yes or no that change on a transition: the screen is not drawn again
 * and no row is.
 */
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Animated, Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { ActivityIndicator } from 'react-native-paper';
import { useReducedMotion } from 'react-native-reanimated';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as translate } from '@/i18n';
import { layout, motion, space, typography, type ThemeTokens } from '@/theme/tokens';
import { smartSearchText, type SmartSearchList } from '../smartSearch';
import type { SearchSuggestionsChannel } from './SmartSearchNames';

/** A search answered sooner than this shows no placeholder rows. */
const PLACEHOLDER_AFTER_MS = 1000;
/** A change of names answered sooner than this shows no spinner. */
const SPINNER_AFTER_MS = 300;

/** Newly chosen names: their answer is awaited, or has come and the list is placing its rows. */
export type NamesCover = 'waiting' | 'placing';

export interface ListRowsHoldProps {
  /** The list whose rows these are: the hint names it. */
  list: SmartSearchList;
  channel: SearchSuggestionsChannel;
  /** The rows answer an earlier filter or sort than the one now asked for, with no search text. */
  greyed: boolean;
  /** The search now loading, or null: the rows are covered until its answer. */
  pendingSearch: string | null;
  /** The rows are covered for newly chosen names, with a spinner and no placeholder rows. */
  namesCover?: NamesCover | null;
  /** The placeholder rows of a search that takes long. */
  placeholder: React.ReactNode;
  /** How far down the cover starts: the header that lies over the list's top. */
  top: number;
  children: React.ReactNode;
}

const makeStyles = (t: ThemeTokens) => ({
  area: { flex: 1 },
  cover: { position: 'absolute' as const, left: 0, right: 0, bottom: 0, overflow: 'hidden' as const, backgroundColor: t.background.base },
  hint: { ...typography.subhead, color: t.text.secondary, paddingHorizontal: layout.marginCompact, paddingTop: space.lg },
  spinner: { alignItems: 'center' as const, paddingTop: space.xxl },
});

export function ListRowsHold({ list, channel, greyed, pendingSearch, namesCover = null, placeholder, top, children }: ListRowsHoldProps) {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const reduceMotion = useReducedMotion();
  const unsearched = useSyncExternalStore(channel.listen, channel.unsearched);
  const hintDue = useSyncExternalStore(channel.listen, channel.hintDue);
  const covered = unsearched || pendingSearch !== null;

  const [lateSearch, setLateSearch] = useState<string | null>(null);
  useEffect(() => {
    if (pendingSearch === null) return undefined;
    const timer = setTimeout(() => setLateSearch(pendingSearch), PLACEHOLDER_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setLateSearch(null);
    };
  }, [pendingSearch]);
  const late = !unsearched && namesCover === null && pendingSearch !== null && lateSearch === pendingSearch;

  // The spinner comes while the answer is awaited, stays through a further change of names and goes with the cover.
  const [spinnerDue, setSpinnerDue] = useState(false);
  if (namesCover === null && spinnerDue) setSpinnerDue(false);
  useEffect(() => {
    if (namesCover !== 'waiting') return undefined;
    const timer = setTimeout(() => setSpinnerDue(true), SPINNER_AFTER_MS);
    return () => clearTimeout(timer);
  }, [namesCover]);

  const target = greyed && !covered ? 1 - t.interaction.disabledOpacity : 1;
  const [opacity] = useState(() => new Animated.Value(target));
  useEffect(() => {
    // New rows show at once, without a fade (WH-662); under the cover they are not seen fading when it goes.
    if (reduceMotion || covered || target === 1) {
      opacity.setValue(target);
      return undefined;
    }
    const fade = Animated.timing(opacity, { toValue: target, duration: motion.fast, useNativeDriver: true });
    fade.start();
    return () => fade.stop();
  }, [target, covered, reduceMotion, opacity]);

  return (
    <View style={styles.area}>
      <Animated.View
        style={[styles.area, { opacity }]}
        // Covered rows cannot be reached with a screen reader.
        accessibilityElementsHidden={covered}
        importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </Animated.View>
      {covered ? (
        // A tap puts the keyboard away, which enters the search.
        <Pressable style={[styles.cover, { top }]} onPress={() => Keyboard.dismiss()} accessible={false} testID="list-rows-cover">
          {hintDue ? <Text style={styles.hint}>{smartSearchText(list, 'pressSearch')}</Text> : null}
          {spinnerDue && namesCover !== null && !unsearched ? (
            <View
              style={styles.spinner}
              accessible
              accessibilityLabel={translate('components.skeleton.loadingList')}
              accessibilityState={{ busy: true }}
              testID="list-rows-spinner"
            >
              <ActivityIndicator size="small" color={t.brand.tint} />
            </View>
          ) : null}
          {late ? <View style={StyleSheet.absoluteFill}>{placeholder}</View> : null}
        </Pressable>
      ) : null}
    </View>
  );
}
