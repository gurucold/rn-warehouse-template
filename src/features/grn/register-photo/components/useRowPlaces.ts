/**
 * Where the rows of a scrolling screen are (WH-706): brings the row with an error into view, and gives a screen reader's focus
 * back to the row whose value was just changed. `contentRef` is the view that holds every row, inside the scroll view.
 */
import { useCallback, useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';
import { space } from '@/theme/tokens';
import type { ScrollViewRef, ViewRef } from '@/types/nativeRefs';

/** A dialog or sheet closes first; its own end moves the focus once more. */
const FOCUS_SETTLE_MS = 400;

export function useRowPlaces<Key extends string>() {
  const scrollRef = useRef<ScrollViewRef>(null);
  const contentRef = useRef<ViewRef>(null);
  const rows = useRef(new Map<Key, ViewRef>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    []
  );

  const setRow = useCallback((key: Key, node: ViewRef | null) => {
    if (node) rows.current.set(key, node);
    else rows.current.delete(key);
  }, []);

  const focusRow = useCallback((key: Key) => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const node = rows.current.get(key);
      if (node) AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
    }, FOCUS_SETTLE_MS);
  }, []);

  const scrollToRow = useCallback((key: Key) => {
    const content = contentRef.current;
    if (!content) return;
    rows.current.get(key)?.measureLayout(content, (_left, top) => {
      scrollRef.current?.scrollTo({ y: Math.max(0, top - space.lg), animated: true });
    });
  }, []);

  return { scrollRef, contentRef, setRow, focusRow, scrollToRow };
}
