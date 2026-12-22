/**
 * The list header whose title row stays while the rows under it fold away, on the four list tabs, Orders, GRN,
 * Dispatch and Invoices (WH-441, WH-660; docs/STYLE_GUIDE.md §14.5; design product/design/list-title-row-stays.md
 * over list-header-scrolls-away.md). Drawn by `ScrollAwayHeader` and `ScrollAwayRows`.
 *
 * - From the top (`0 <= y <= rowsHeight`), the rows track the scroll 1:1 (`offset = clamp(y, 0, rowsHeight)`),
 *   so no blank space ever opens between the header and the first row. Short lists move only as far as their scroll range.
 * - Mid-list (`y > rowsHeight`), they return on a scroll up of `touchTarget` or more (and always at the top), and
 *   fold again after a scroll down of more than `touchTarget` from the last turn. `unfold` brings them back at once.
 * - They never fold while the search field has the focus, while new results load (`busy`), when the list fits,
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
 * - 'top': 1:1 tracking over 0..rowsHeight
 * - 'away': fully folded (offset = rowsHeight)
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
  /** The header lies over the list's top (once rows are shown and the header is measured). */
  over: boolean;
  /** The rows under the title row are folded (or folding): they take no touches and leave the accessibility tree. */
  hidden: boolean;
  /** Added to the top padding of the list's content while `over`, so its rows sit cleanly under the header and strips. */
  inset: number;
  /**
   * How far down the list the header's lower edge is while `over`, folded rows left out, for the iOS scroll bar.
   * It changes with the header's state only, never with each scroll: part way through a fold it is the full header.
   */
  indicatorTop: number;
  /** Pixels of the rows clipped off the top: 0 shown, rowsHeight folded. */
  offset: SharedValue<number>;
  /** Full unclipped height of the rows that fold. */
  rowsHeight: SharedValue<number>;
  /** The title row, which never folds. */
  onTitleLayout: (event: LayoutChangeEvent) => void;
  /** The rows under the title row. */
  onRowsLayout: (event: LayoutChangeEvent) => void;
  /** Height of the strips rendered under the header (GST, stale refresh, capped history). */
  onBetweenLayout: (event: LayoutChangeEvent) => void;
  /** For `FilteredListHeader`: the search field has the focus. Text alone does not keep the rows. */
  onSearchFocusChange: (focused: boolean) => void;
  /** Brings folded rows back where the list is, without moving it. */
  unfold: () => void;
  /** For the list. */
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}

export function useHeaderScrollAway({ listShown, busy }: HeaderScrollAwayOptions): HeaderScrollAway {
  const reduceMotion = useReducedMotion();
  const screenReader = useScreenReader();
  const [searchFocused, setSearchFocused] = useState(false);
  const [mode, setMode] = useState<Mode>('top');
  const [partlyHidden, setPartlyHidden] = useState(false);
  const [titleHeightPx, setTitleHeightPx] = useState(0);
  const [rowsHeightPx, setRowsHeightPx] = useState(0);
  const [betweenHeightPx, setBetweenHeightPx] = useState(0);
  const offset = useSharedValue(0);
  const rowsHeight = useSharedValue(0);

  const canHide = listShown && !busy && !searchFocused && !screenReader;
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
  // True when entering 'away' from 1:1 top scroll (already at offset = rowsHeight), false when sliding away mid-list.
  const awayInstant = useRef(false);
  const latest = useRef({ canHide, listShown, mode, partlyHidden, reduceMotion, rowsHeightPx });

  const settleReturn = useCallback(() => {
    if (latest.current.mode !== 'returning') return;
    const nextMode: Mode = lastY.current === 0 ? 'top' : 'overlay';
    latest.current.mode = nextMode;
    setMode(nextMode);
  }, []);

  useLayoutEffect(() => {
    latest.current = { canHide, listShown, mode, partlyHidden, reduceMotion, rowsHeightPx };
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
        offset.set(rowsHeightPx);
      } else {
        offset.set(withTiming(rowsHeightPx, { duration: motion.standard, easing: Easing.in(Easing.ease) }));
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
    } else if (mode === 'top') {
      // The rows shrank (pills hidden) while stopped partway: keep the offset within the new height.
      offset.set(Math.min(offset.get(), rowsHeightPx));
    }
    return () => cancelAnimation(offset);
  }, [listShown, canHide, mode, rowsHeightPx, reduceMotion, offset, settleReturn]);

  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      // The bounce past either end is not a scroll. A list that fits has no range, so it never hides.
      const range = Math.max(0, contentSize.height - layoutMeasurement.height);
      const y = Math.min(Math.max(contentOffset.y, 0), range);
      lastY.current = y;
      const now = latest.current;
      const h = now.rowsHeightPx;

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

  const unfold = useCallback(() => {
    const now = latest.current;
    if (now.mode !== 'away') return;
    // The way down that folds them again is counted from here.
    turn.current = lastY.current;
    const nextMode: Mode = now.reduceMotion ? 'overlay' : 'returning';
    now.mode = nextMode;
    setMode(nextMode);
  }, []);

  const onTitleLayout = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    setTitleHeightPx(current => (current === height ? current : height));
  }, []);
  const onRowsLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const height = event.nativeEvent.layout.height;
      rowsHeight.set(height);
      setRowsHeightPx(current => (current === height ? current : height));
    },
    [rowsHeight]
  );
  const onBetweenLayout = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    setBetweenHeightPx(current => (current === height ? current : height));
  }, []);

  const over = listShown && titleHeightPx > 0 && rowsHeightPx > 0;
  return {
    over,
    hidden: over && mode === 'away',
    inset: over ? titleHeightPx + rowsHeightPx + betweenHeightPx : 0,
    indicatorTop: over ? titleHeightPx + betweenHeightPx + (mode === 'away' ? 0 : rowsHeightPx) : 0,
    offset,
    rowsHeight,
    onTitleLayout,
    onRowsLayout,
    onBetweenLayout,
    onSearchFocusChange: setSearchFocused,
    unfold,
    onScroll,
  };
}
