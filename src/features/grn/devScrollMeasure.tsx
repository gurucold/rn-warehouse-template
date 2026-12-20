/**
 * WH-664, temporary, development builds only: what scrolling the GRN cards costs, on screen for a screenshot. No
 * names, ids or search text. Figures add up over every scroll since the last reset (pull to refresh, or a change of
 * filter, search or sort). Counting draws nothing: the panel is drawn only once the scrolling has stopped, so the
 * list is not drawn again by the measuring. Remove with the commit that added it.
 */
import React, { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { Text, View } from 'react-native';
import { useThemedStyles } from '@/hooks/useTheme';
import { space, typography, type ThemeTokens } from '@/theme/tokens';

/** Scrolling is over when the list has not moved for this long. */
const QUIET_MS = 500;
/** A gap between two frames of the JavaScript thread longer than this is a long frame. */
const LONG_FRAME_MS = 33;

const zero = () => ({
  built: 0,
  newCells: 0,
  reused: 0,
  draws: 0,
  renderMs: 0,
  longFrames: 0,
  worstMs: 0,
  distance: 0,
  scrollMs: 0,
});

let total = zero();
let scrolling = false;
/** Unknown after a reset: the list may have been moved, which is not a scroll. */
let lastY: number | null = null;
let lastMoveAt = 0;
let lastFrameAt = 0;
let frame: number | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function describe(): string {
  return [
    'WH-664 scroll since reset',
    `cards built ${total.built} (new cells ${total.newCells}, reused cells ${total.reused})`,
    `card draws ${total.draws}, render ${Math.round(total.renderMs)} ms`,
    `JS frames over ${LONG_FRAME_MS} ms: ${total.longFrames}, worst ${Math.round(total.worstMs)} ms`,
    `scrolled ${Math.round(total.distance)} pt in ${(total.scrollMs / 1000).toFixed(1)} s`,
  ].join('\n');
}

let shown = describe();

function publish() {
  shown = describe();
  listeners.forEach(listener => listener());
}

function tick() {
  const now = performance.now();
  const gap = now - lastFrameAt;
  lastFrameAt = now;
  if (gap > LONG_FRAME_MS) {
    total.longFrames += 1;
    total.worstMs = Math.max(total.worstMs, gap);
  }
  frame = requestAnimationFrame(tick);
}

function stop() {
  clearTimeout(timer);
  if (frame !== undefined) cancelAnimationFrame(frame);
  frame = undefined;
  scrolling = false;
}

export const scrollMeasure = {
  reset() {
    stop();
    total = zero();
    lastY = null;
    publish();
  },
  scrolled({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
    // The bounce past either end is not a scroll.
    const range = Math.max(0, nativeEvent.contentSize.height - nativeEvent.layoutMeasurement.height);
    const y = Math.min(Math.max(nativeEvent.contentOffset.y, 0), range);
    const moved = lastY === null ? 0 : Math.abs(y - lastY);
    lastY = y;
    if (moved === 0) return;
    const now = performance.now();
    if (scrolling) {
      total.scrollMs += now - lastMoveAt;
    } else {
      scrolling = true;
      lastFrameAt = now;
      frame = requestAnimationFrame(tick);
    }
    lastMoveAt = now;
    total.distance += moved;
    clearTimeout(timer);
    timer = setTimeout(() => {
      stop();
      publish();
    }, QUIET_MS);
  },
};

/** React's render time for one card, from its Profiler. */
export function cardRendered(_id: string, _phase: string, actualDuration: number) {
  if (scrolling) total.renderMs += actualDuration;
}

/** In the card component: counts its new list cells, the cells reused for another GRN and the times it is drawn. */
export function useCardCellMeasure(grnId: string) {
  const before = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!__DEV__ || !scrolling) return;
    total.draws += 1;
  });
  useLayoutEffect(() => {
    const previous = before.current;
    before.current = grnId;
    if (!__DEV__ || !scrolling) return;
    if (previous === null) total.newCells += 1;
    else if (previous !== grnId) total.reused += 1;
  }, [grnId]);
}

/** Inside the card's own views: mounts each time the card is built, so also when only its swipeable's key changes. */
export function CardBuiltProbe() {
  useLayoutEffect(() => {
    if (scrolling) total.built += 1;
  }, []);
  return null;
}

const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const read = () => shown;

const makeStyles = (t: ThemeTokens) => ({
  panel: { position: 'absolute' as const, left: space.xs, bottom: space.xs, padding: space.xs, backgroundColor: t.surface.card, opacity: 0.92 },
  text: { ...typography.caption1, color: t.text.primary },
});

/** Over the list's foot; takes no touches, moves nothing and is not read out. */
export function ScrollMeasurePanel() {
  const styles = useThemedStyles(makeStyles);
  const text = useSyncExternalStore(listen, read);
  useEffect(() => stop, []);
  return (
    <View style={styles.panel} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="grn-scroll-measure">
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}
