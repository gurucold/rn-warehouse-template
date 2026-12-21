/**
 * The day heading held under the header of a list sorted by date (WH-673, the one-line view of the Dispatches and GRN
 * lists; design product/design/dispatch-list-one-line.md sections 21 and 23).
 *
 * The heading of the day whose lines are at the top stays directly under the header that lies over the list (title row,
 * the rows that fold, the strips and the column headings), and moves with it while it folds or comes back. The next
 * day's heading pushes it up and out under the header, and takes its place; the same backwards. At the top of the list
 * nothing is held.
 *
 * Nothing in the list is drawn again while scrolling: the list reports where its headings are after each layout and
 * where it is scrolled to, as shared values; the place and the push are worked out on the UI thread. Only a change of
 * day draws this heading again, and it shows only once its own day is on screen, never an old day over new rows.
 * The held copy is no control and is hidden from a screen reader, so each date is read once, in its place.
 */
import React, { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import Animated, { useAnimatedReaction, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { FlashListRef } from '@shopify/flash-list';
import { useThemedStyles } from '@/hooks/useTheme';
import type { ThemeTokens } from '@/theme/tokens';
import type { HeaderScrollAway } from '@/features/filters/useHeaderScrollAway';

/** Where the list's day headings are, and how far it is scrolled, for `HeldDayHeading`. */
export interface HeldDayTrack {
  /** Top of each day heading in the list's content, in the order of the days; `Infinity` until laid out. */
  tops: SharedValue<number[]>;
  /** The list's scroll offset. */
  scrollY: SharedValue<number>;
  /** After the list commits a layout: reads where its headings are now. */
  measure: () => void;
  /** Height of the heading held now, 0 while none is; it changes when a hold starts or ends, not with each scroll. */
  height: number;
  /** For `HeldDayHeading`. */
  onHeight: (height: number) => void;
  /**
   * A `ref` for the view that holds the list, mounted with each new list instance: a new list is at its top and
   * reports no scroll, so the offset of the one before it is dropped.
   */
  onListMount: () => void;
  /** For the list's `onScroll`. */
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}

/**
 * The shared values the held heading reads. `headingIndices` are the list positions of the day headings, in order;
 * an empty array holds nothing.
 */
export function useHeldDayTrack<T>(listRef: RefObject<FlashListRef<T> | null>, headingIndices: readonly number[]): HeldDayTrack {
  const tops = useSharedValue<number[]>([]);
  const scrollY = useSharedValue(0);
  const last = useRef<number[]>([]);
  const [heldHeight, setHeldHeight] = useState(0);

  const measure = useCallback(() => {
    const list = listRef.current;
    // A list that cannot say where its rows are (a stand-in list) holds nothing.
    if (!list || typeof list.getFirstItemOffset !== 'function' || typeof list.getLayout !== 'function') return;
    const first = list.getFirstItemOffset();
    const next = headingIndices.map(index => {
      const place = list.getLayout(index);
      return place ? first + place.y : Infinity;
    });
    const previous = last.current;
    if (next.length === previous.length && next.every((top, i) => top === previous[i])) return;
    last.current = next;
    tops.set(next);
  }, [listRef, headingIndices, tops]);

  // Other days: read again where the list has placed their headings (it commits its layout before this runs).
  useLayoutEffect(() => {
    last.current = [];
    tops.set([]);
    measure();
  }, [measure, tops]);

  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollY.set(event.nativeEvent.contentOffset.y);
    },
    [scrollY]
  );

  const onListMount = useCallback(() => {
    scrollY.set(0);
  }, [scrollY]);

  return { tops, scrollY, measure, height: heldHeight, onHeight: setHeldHeight, onListMount, onScroll };
}

/** The day whose heading has reached the line under the header (-1: none yet, at the top of the list). */
function heldIndex(tops: number[], scrollY: number, line: number): number {
  'worklet';
  let held = -1;
  for (let i = 0; i < tops.length; i += 1) {
    if (tops[i] - scrollY > line) break;
    held = i;
  }
  return held;
}

const makeStyles = (t: ThemeTokens) => ({
  // Opaque, over the rows, with the separator under it while it is held.
  held: {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: t.background.base,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.separator,
  },
});

export interface HeldDayHeadingProps {
  track: HeldDayTrack;
  scrollAway: HeaderScrollAway;
  /** Draws the heading of a day, by its place in the order of the days. */
  renderHeading: (day: number) => React.ReactNode;
}

/** Drawn in the list's area after the list, under the header that lies over it. */
export function HeldDayHeading({ track, scrollAway, renderHeading }: HeldDayHeadingProps) {
  const styles = useThemedStyles(makeStyles);
  const { tops, scrollY, onHeight } = track;
  const { offset, inset } = scrollAway;
  const height = useSharedValue(0);
  // The day this heading shows once it is on screen (-1: none yet); only that day is ever shown.
  const shown = useSharedValue(-1);
  const [day, setDay] = useState(-1);

  useAnimatedReaction(
    () => heldIndex(tops.get(), scrollY.get(), inset - offset.get()),
    (current, previous) => {
      // The style hides it until the new day has been laid out (`shown`).
      if (current !== previous) scheduleOnRN(setDay, current);
    },
    [inset]
  );

  const style = useAnimatedStyle(() => {
    const line = inset - offset.get();
    const all = tops.get();
    const y = scrollY.get();
    const current = heldIndex(all, y, line);
    if (current < 0 || current !== shown.get()) return { opacity: 0, transform: [{ translateY: line }] };
    const h = height.get();
    const next = current + 1 < all.length ? all[current + 1] - y : Infinity;
    // The next day's heading pushes this one up, under the header, until it is gone.
    const push = Math.max(-h, Math.min(0, next - (line + h)));
    return { opacity: 1, transform: [{ translateY: line + push }] };
  }, [inset]);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      height.set(event.nativeEvent.layout.height);
      shown.set(day);
      onHeight(event.nativeEvent.layout.height);
    },
    [day, height, shown, onHeight]
  );

  // No longer holding, or gone with the rows: the scroll bar starts under the header again.
  const holding = day >= 0;
  useLayoutEffect(() => {
    if (!holding) return undefined;
    return () => onHeight(0);
  }, [holding, onHeight]);

  if (day < 0) return null;
  return (
    <Animated.View
      style={[styles.held, style]}
      // No control: a tap on it does nothing and does not reach the line under it.
      pointerEvents="auto"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="held-day-heading"
    >
      {/* A new view for each day, so it is laid out, and only then shown. */}
      <View key={day} onLayout={onLayout}>
        {renderHeading(day)}
      </View>
    </Animated.View>
  );
}
