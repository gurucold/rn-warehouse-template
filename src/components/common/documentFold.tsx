/**
 * The summary of a document's details screen (GRN, dispatch, invoice) folds away while a tab is read (WH-478).
 *
 * A page makes one `usePageFold()`, gives its `card` to `DocumentCardTop` and its `scroll` to `DocumentContent`. What
 * scrolls under the tabs spreads `useDocumentScroll()` on its scroll view. Outside a details screen that changes
 * nothing.
 *
 * It folds once a tab is scrolled more than `touchTarget` from its top, and only where the scroll position can be kept:
 * the content must still reach that far in the taller room the folded summary leaves. So a tab that fits, or nearly
 * fits, never folds, and no row jumps. It opens at the top, when the folded content comes to fit, and when the scroll
 * view that was read goes away (another tab, a loading state).
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  LayoutAnimation,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
} from 'react-native';
import { motion, space, touchTarget } from '@/theme/tokens';

/** An offset this close to 0 is the top: layout rounding. */
const TOP_SLACK = 0.5;

/** What the document's card needs of the fold. */
export interface DocumentCardFold {
  folded: boolean;
  /** The height of the open summary, whether it is shown or folded away. */
  onSummaryHeight: (height: number) => void;
}

/** What the scroll view under the tabs tells the fold. One object for the page's life. */
export interface DocumentFoldScroll {
  scrolled: (offset: number, content: number, viewport: number) => void;
  resized: (content: number, viewport: number) => void;
  open: () => void;
}

export interface PageFold {
  card: DocumentCardFold;
  scroll: DocumentFoldScroll;
}

export function usePageFold(): PageFold {
  const [folded, setFolded] = useState(false);
  const foldedNow = useRef(false);
  const summaryHeight = useRef(0);
  const reduceMotion = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const note = (value: boolean) => {
      reduceMotion.current = value;
    };
    // A setting that cannot be read leaves the movement on.
    AccessibilityInfo.isReduceMotionEnabled()
      .then(note)
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', note);
    return () => {
      alive.current = false;
      subscription?.remove();
    };
  }, []);

  const set = useCallback((next: boolean) => {
    // A page that is going away moves nothing: the animation would fall on the screen under it.
    if (!alive.current || foldedNow.current === next) return;
    foldedNow.current = next;
    if (!reduceMotion.current) {
      LayoutAnimation.configureNext({ duration: motion.standard, update: { type: LayoutAnimation.Types.easeInEaseOut } });
    }
    setFolded(next);
  }, []);

  const scroll = useMemo<DocumentFoldScroll>(
    () => ({
      scrolled: (offset, content, viewport) => {
        if (offset <= TOP_SLACK) {
          set(false);
          return;
        }
        if (foldedNow.current || offset <= touchTarget || summaryHeight.current <= 0) return;
        // The room the content gains: the summary, less the band that stays.
        const freed = Math.max(0, summaryHeight.current - space.sm);
        if (content - viewport - freed >= offset) set(true);
      },
      resized: (content, viewport) => {
        // Nothing left to scroll back with (rows closed, a shorter list): the summary comes back.
        if (content > 0 && viewport > 0 && content - viewport <= TOP_SLACK) set(false);
      },
      open: () => set(false),
    }),
    [set]
  );

  const onSummaryHeight = useCallback((height: number) => {
    summaryHeight.current = height;
  }, []);

  return useMemo(() => ({ card: { folded, onSummaryHeight }, scroll }), [folded, onSummaryHeight, scroll]);
}

export const PageFoldContext = createContext<DocumentFoldScroll | null>(null);

type FoldScrollProps = Pick<
  ScrollViewProps,
  'onScroll' | 'onScrollEndDrag' | 'onMomentumScrollEnd' | 'onLayout' | 'onContentSizeChange' | 'scrollEventThrottle'
>;

/**
 * Spread on the scroll view under a details screen's tabs; empty elsewhere. A component that stays on screen while its
 * scroll view is replaced by something else says so with `shown`.
 */
export function useDocumentScroll(shown = true): FoldScrollProps {
  const fold = useContext(PageFoldContext);
  const viewport = useRef(0);
  const content = useRef(0);
  // Only a scroll view these props were put on opens the fold when it goes away.
  const attached = useRef(false);

  useEffect(() => {
    if (!shown) return undefined;
    return () => {
      if (!attached.current) return;
      attached.current = false;
      content.current = 0;
      viewport.current = 0;
      fold?.open();
    };
  }, [fold, shown]);

  return useMemo<FoldScrollProps>(() => {
    if (!fold) return {};
    const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      attached.current = true;
      content.current = contentSize.height;
      viewport.current = layoutMeasurement.height;
      fold.scrolled(contentOffset.y, contentSize.height, layoutMeasurement.height);
    };
    return {
      onScroll,
      // The last position of a drag or a fling, which the throttle may drop: the top must not be missed.
      onScrollEndDrag: onScroll,
      onMomentumScrollEnd: onScroll,
      scrollEventThrottle: 16,
      onLayout: (e: LayoutChangeEvent) => {
        attached.current = true;
        viewport.current = e.nativeEvent.layout.height;
        fold.resized(content.current, viewport.current);
      },
      onContentSizeChange: (_width: number, height: number) => {
        attached.current = true;
        content.current = height;
        fold.resized(content.current, viewport.current);
      },
    };
  }, [fold]);
}
