/**
 * The list header that scrolls away on the four list tabs, Orders, GRN, Dispatch and Invoices (WH-441;
 * docs/STYLE_GUIDE.md §14.5; design product/design/list-header-scrolls-away.md). Drawn by `ScrollAwayHeader`.
 *
 * - From the top (`0 <= y <= headerHeight`), the header tracks the scroll 1:1 (`offset = clamp(y, 0, headerHeight)`),
 *   so no blank space ever opens between it and the first row. Short lists move only as far as their scroll range.
 * - Mid-list (`y > headerHeight`), it returns on a scroll up of `touchTarget` or more (and always at the top), and
 *   hides again after a scroll down of more than `touchTarget` from the last turn.
 * - It never hides while the search is in use (focus or text), while new results load (`busy`), when the list fits,
 *   when the rows are not on screen (loading, error, empty) or while a screen reader is on.
 * - Mid-list slides run in `motion.standard`, and at once with Reduce Motion.
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { cancelAnimation, Easing, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useScreenReader } from '@/hooks/useScreenReader';
import { motion, touchTarget } from '@/theme/tokens';

/**
 * - 'top': 1:1 tracking over 0..headerHeight
 * - 'away': fully hidden (offset = headerHeight)
 * - 'returning': sliding back in over the list (offset -> 0)
 * - 'overlay': shown over the list mid-list (offset = 0)
 */
type Mode = 'top' | 'away' | 'returning' | 'overlay';

export interface HeaderScrollAwayOptions {
  /** The list's rows are on screen: not the first load, an error or the empty state, where the header never hides. */
  listShown: boolean;
  /** New results are loading over the rows on screen (a filter, sort or search changed): the header stays. */
  busy: boolean;
}

export interface HeaderScrollAway {
  /** The header lies over the list's top (once rows are shown and header height is measured). */
  over: boolean;
  /** The header is out of view (or sliding away): it takes no touches and leaves the accessibility tree. */
  hidden: boolean;
  /** Added to the top padding of the list's content while `over`, so its rows sit cleanly under the header and strips. */
  inset: number;
  /** Pixels of header clipped off the top: 0 shown, headerHeight hidden. */
  offset: SharedValue<number>;
  /** Full unclipped height of the header part that scrolls away. */
  headerHeight: SharedValue<number>;
  onHeaderLayout: (event: LayoutChangeEvent) => void;
  /** Height of the strips rendered under the header (GST, stale refresh, capped history). */
  onBetweenLayout: (event: LayoutChangeEvent) => void;
  /** For `FilteredListHeader`: the search field has the focus or text. */
  onSearchInUseChange: (inUse: boolean) => void;
  /** For the list. */
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}

export function useHeaderScrollAway({ listShown, busy }: HeaderScrollAwayOptions): HeaderScrollAway {
  const reduceMotion = useReducedMotion();
  const screenReader = useScreenReader();
  const [searchInUse, setSearchInUse] = useState(false);
  const [mode, setMode] = useState<Mode>('top');
  const [partlyHidden, setPartlyHidden] = useState(false);
  const [headerHeightPx, setHeaderHeightPx] = useState(0);
  const [betweenHeightPx, setBetweenHeightPx] = useState(0);
  const offset = useSharedValue(0);
  const headerHeight = useSharedValue(0);

  const canHide = listShown && !busy && !searchInUse && !screenReader;
  // State that follows what the list shows, set while rendering (no effect, no extra frame):
  // with no rows on screen the header returns to top flow; a stay-put condition returns any hidden/partly-hidden header.
  if (!listShown && (mode !== 'top' || partlyHidden)) {
    setMode('top');
    setPartlyHidden(false);
  } else if (!canHide && (mode === 'away' || (mode === 'top' && partlyHidden))) {
    setPartlyHidden(false);
    setMode(reduceMotion ? 'overlay' : 'returning');
  }

  // Where the scroll last turned: the deepest point while away, the highest while shown.
  const turn = useRef(0);
  const lastY = useRef(0);
  // True when entering 'away' from 1:1 top scroll (already at offset = headerHeight), false when sliding away mid-list.
  const awayInstant = useRef(false);
  const latest = useRef({ canHide, listShown, mode, partlyHidden, reduceMotion, headerHeightPx });

  const settleReturn = useCallback(() => {
    if (latest.current.mode !== 'returning') return;
    const nextMode: Mode = lastY.current === 0 ? 'top' : 'overlay';
    latest.current.mode = nextMode;
    setMode(nextMode);
  }, []);

  useLayoutEffect(() => {
    latest.current = { canHide, listShown, mode, partlyHidden, reduceMotion, headerHeightPx };
  });

  useLayoutEffect(() => {
    if (!listShown) {
      cancelAnimation(offset);
      offset.set(0);
      turn.current = 0;
      lastY.current = 0;
      return;
    }
    if (mode === 'away') {
      if (awayInstant.current || reduceMotion) {
        cancelAnimation(offset);
        offset.set(headerHeightPx);
      } else {
        offset.set(withTiming(headerHeightPx, { duration: motion.standard, easing: Easing.in(Easing.ease) }));
      }
    } else if (mode === 'returning') {
      if (reduceMotion) {
        cancelAnimation(offset);
        offset.set(0);
      } else {
        offset.set(
          withTiming(0, { duration: motion.standard, easing: Easing.out(Easing.ease) }, finished => {
            if (finished) scheduleOnRN(settleReturn);
          })
        );
      }
    } else if (mode === 'overlay' || !canHide) {
      cancelAnimation(offset);
      offset.set(0);
    }
    return () => cancelAnimation(offset);
  }, [listShown, canHide, mode, headerHeightPx, reduceMotion, offset, settleReturn]);

  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      // The bounce past either end is not a scroll. A list that fits has no range, so it never hides.
      const range = Math.max(0, contentSize.height - layoutMeasurement.height);
      const y = Math.min(Math.max(contentOffset.y, 0), range);
      lastY.current = y;
      const now = latest.current;
      const h = now.headerHeightPx;

      if (h <= 0 || !now.listShown || !now.canHide) {
        turn.current = y;
        return;
      }

      if (now.mode === 'top') {
        turn.current = y;
        if (y >= h) {
          awayInstant.current = true;
          offset.set(h);
          if (now.partlyHidden) {
            now.partlyHidden = false;
            setPartlyHidden(false);
          }
          now.mode = 'away';
          setMode('away');
        } else {
          offset.set(y);
          const isPartly = y > 0;
          if (isPartly !== now.partlyHidden) {
            now.partlyHidden = isPartly;
            setPartlyHidden(isPartly);
          }
        }
        return;
      }

      if (now.mode === 'away') {
        if (y > turn.current) {
          turn.current = y;
        } else if (turn.current - y >= touchTarget || y === 0) {
          turn.current = y;
          if (now.reduceMotion) {
            offset.set(0);
            const nextMode: Mode = y === 0 ? 'top' : 'overlay';
            now.mode = nextMode;
            setMode(nextMode);
          } else {
            now.mode = 'returning';
            setMode('returning');
          }
        } else if (y < h) {
          // Entered the top 0..headerHeight zone before scrolling up by touchTarget:
          // resume 1:1 tracking so no blank gap opens above the first row.
          turn.current = y;
          offset.set(y);
          now.partlyHidden = true;
          setPartlyHidden(true);
          now.mode = 'top';
          setMode('top');
        }
        return;
      }

      // 'overlay' or 'returning'
      if (y === 0) {
        turn.current = 0;
        if (now.mode === 'overlay') {
          now.mode = 'top';
          setMode('top');
        }
        return;
      }
      if (y < turn.current) {
        turn.current = y;
      } else if (y > h && y - turn.current > touchTarget) {
        turn.current = y;
        awayInstant.current = Boolean(now.reduceMotion);
        now.mode = 'away';
        setMode('away');
      }
    },
    [offset]
  );

  const onHeaderLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const height = event.nativeEvent.layout.height;
      headerHeight.set(height);
      setHeaderHeightPx(current => (current === height ? current : height));
    },
    [headerHeight]
  );
  const onBetweenLayout = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    setBetweenHeightPx(current => (current === height ? current : height));
  }, []);

  const over = listShown && headerHeightPx > 0;
  return {
    over,
    hidden: over && mode === 'away',
    inset: over ? headerHeightPx + betweenHeightPx : 0,
    offset,
    headerHeight,
    onHeaderLayout,
    onBetweenLayout,
    onSearchInUseChange: setSearchInUse,
    onScroll,
  };
}
