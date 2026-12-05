/**
 * The list header that scrolls away on the four list tabs, Orders, GRN, Dispatch and Invoices (WH-441;
 * docs/STYLE_GUIDE.md §14.5; design product/design/list-header-scrolls-away.md). Drawn by `ScrollAwayHeader`.
 *
 * - It hides when the list is scrolled down more than `touchTarget` and comes back on a scroll up of `touchTarget`
 *   anywhere in the list, and always at the top.
 * - It never hides while the search is in use (focus or text), while new results load (`busy`), when the list fits,
 *   when the rows are not on screen (loading, error, empty) or while a screen reader is on.
 * - The list's scroll offset never changes. At rest the header stands above the list, as ever. While it hides, is away
 *   or comes back, it lies over the list's top, and the list starts that much lower inside (`inset`), so no row moves.
 * - It slides in `motion.standard`, and at once with Reduce Motion.
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { cancelAnimation, Easing, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useScreenReader } from '@/hooks/useScreenReader';
import { motion, touchTarget } from '@/theme/tokens';

/** Shown in place; away (sliding away, or gone); coming back over the list. */
type Phase = 'shown' | 'away' | 'returning';

export interface HeaderScrollAwayOptions {
  /** The list's rows are on screen: not the first load, an error or the empty state, where the header never hides. */
  listShown: boolean;
  /** New results are loading over the rows on screen (a filter, sort or search changed): the header stays. */
  busy: boolean;
}

export interface HeaderScrollAway {
  /** The header lies over the list's top: while it hides, is away or comes back. */
  over: boolean;
  /** The header is out of view: it is out of the accessibility tree too. */
  hidden: boolean;
  /** Added to the top padding of the list's content while `over`, so its rows stay where they were. */
  inset: number;
  /** 0 shown, 1 away. */
  progress: SharedValue<number>;
  /** The height of the part that slides away (the header without the strips under it). */
  headerHeight: SharedValue<number>;
  onHeaderLayout: (event: LayoutChangeEvent) => void;
  /** The height of the header with the strips under it. */
  onOverlayLayout: (event: LayoutChangeEvent) => void;
  /** For `FilteredListHeader`: the search field has the focus or text. */
  onSearchInUseChange: (inUse: boolean) => void;
  /** For the list. */
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}

export function useHeaderScrollAway({ listShown, busy }: HeaderScrollAwayOptions): HeaderScrollAway {
  const reduceMotion = useReducedMotion();
  const screenReader = useScreenReader();
  const [searchInUse, setSearchInUse] = useState(false);
  const [phase, setPhase] = useState<Phase>('shown');
  const [overlayHeight, setOverlayHeight] = useState(0);
  const progress = useSharedValue(0);
  const headerHeight = useSharedValue(0);

  const canHide = listShown && !busy && !searchInUse && !screenReader;
  // State that follows what the list shows, set while rendering (no effect, no extra frame):
  // with no rows on screen the header is in its place at once; something that keeps it brings it back.
  if (!listShown && phase !== 'shown') setPhase('shown');
  else if (!canHide && phase === 'away') setPhase(reduceMotion ? 'shown' : 'returning');

  // The slide follows the phase. It starts once the header lies over the list, after the render that put it there.
  const settle = useCallback(() => setPhase(current => (current === 'returning' ? 'shown' : current)), []);
  useLayoutEffect(() => {
    if (phase === 'away') {
      progress.set(reduceMotion ? 1 : withTiming(1, { duration: motion.standard, easing: Easing.in(Easing.ease) }));
    } else if (phase === 'returning') {
      progress.set(
        withTiming(0, { duration: motion.standard, easing: Easing.out(Easing.ease) }, finished => {
          if (finished) scheduleOnRN(settle);
        })
      );
    } else {
      progress.set(0);
    }
    return () => cancelAnimation(progress);
  }, [phase, reduceMotion, progress, settle]);

  // The scroll handler reads the latest render's values; it never changes identity.
  const latest = useRef({ canHide, phase, reduceMotion });
  useLayoutEffect(() => {
    latest.current = { canHide, phase, reduceMotion };
  });
  // Where the scroll last turned: the deepest point while away, the highest while shown.
  const turn = useRef(0);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    // The bounce past either end is not a scroll. A list that fits has no range, so it never hides.
    const range = Math.max(0, contentSize.height - layoutMeasurement.height);
    const y = Math.min(Math.max(contentOffset.y, 0), range);
    const now = latest.current;
    if (now.phase === 'away') {
      if (y > turn.current) {
        turn.current = y;
      } else if (turn.current - y >= touchTarget || y === 0) {
        turn.current = y;
        setPhase(now.reduceMotion ? 'shown' : 'returning');
      }
    } else if (!now.canHide || y < turn.current) {
      turn.current = y;
    } else if (y > touchTarget && y - turn.current > touchTarget) {
      turn.current = y;
      setPhase('away');
    }
  }, []);

  const onHeaderLayout = useCallback(
    (event: LayoutChangeEvent) => headerHeight.set(event.nativeEvent.layout.height),
    [headerHeight]
  );
  const onOverlayLayout = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    setOverlayHeight(current => (current === height ? current : height));
  }, []);

  const over = listShown && phase !== 'shown';
  return {
    over,
    hidden: over && phase === 'away',
    inset: over ? overlayHeight : 0,
    progress,
    headerHeight,
    onHeaderLayout,
    onOverlayLayout,
    onSearchInUseChange: setSearchInUse,
    onScroll,
  };
}
