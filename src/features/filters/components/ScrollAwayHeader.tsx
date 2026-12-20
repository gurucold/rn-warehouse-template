/**
 * The header of a list tab whose title row stays while the rows under it fold away (WH-441, WH-660;
 * docs/STYLE_GUIDE.md §14.5; design product/design/list-title-row-stays.md), with what `useHeaderScrollAway` decides:
 *
 *   header    the list's FilteredListHeader: the title row, which never moves, then `ScrollAwayRows`, clipped from
 *             the top as their height shrinks from rowsHeight to 0, so they slide up behind the title row
 *   between   strips under it (the GST strip, a failed refresh): rendered directly below the header at real
 *             layout coordinates so they move smoothly up to the title row and stay tappable
 *
 * Draw it first in the list's area and the list right under it. Before rows show or before measurement, it stands
 * above the list in natural flow. While rows are shown and the header is measured (`over`), it sits at the top of
 * the list's area while the list starts `inset` lower inside.
 */
import React from 'react';
import { Platform, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useThemedStyles } from '@/hooks/useTheme';
import type { ThemeTokens } from '@/theme/tokens';
import type { HeaderScrollAway } from '../useHeaderScrollAway';

export interface ScrollAwayHeaderProps {
  scrollAway: HeaderScrollAway;
  header: React.ReactNode;
  between?: React.ReactNode;
}

const makeStyles = (t: ThemeTokens) => ({
  // Over the list's top, under nothing else; lets touches pass through to rows below.
  over: { position: 'absolute' as const, top: 0, left: 0, right: 0, zIndex: 1 },
  // Natural height when not clipping (e.g. skeleton/empty/before measurement).
  flow: { height: 'auto' as const },
  // Clips the folded top of the rows as their height shrinks from rowsHeight to 0.
  clip: { overflow: 'hidden' as const },
  // Anchors the full-height rows at the bottom of the clip box so visible controls stay at exact native coordinates.
  innerOver: { position: 'absolute' as const, left: 0, right: 0, bottom: 0 },
  // The list's own background behind the parts, so no row shows through while it lies over them.
  part: { backgroundColor: t.background.base },
});

/** The rows of the header that fold away under its title row. */
export function ScrollAwayRows({ scrollAway, children }: { scrollAway: HeaderScrollAway; children: React.ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const { over, hidden, offset, rowsHeight, onRowsLayout } = scrollAway;
  const clipStyle = useAnimatedStyle(() => {
    const h = rowsHeight.get();
    if (!over || h <= 0) return { height: 'auto' as const };
    return { height: Math.max(0, h - offset.get()) };
  }, [over]);

  return (
    <Animated.View
      style={over ? [styles.clip, clipStyle] : styles.flow}
      pointerEvents={hidden ? 'none' : 'box-none'}
    >
      <View
        style={[styles.part, over && styles.innerOver]}
        onLayout={onRowsLayout}
        pointerEvents={hidden ? 'none' : 'auto'}
        accessibilityElementsHidden={hidden}
        importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </View>
    </Animated.View>
  );
}

/**
 * The list's scroll bar props (WH-679, design dispatch-list-one-line.md section 27, point 6): on iOS it shows while
 * scrolling and starts under the header and under what is held below it (`heldHeight`); Android has none.
 */
export function listScrollBar(scrollAway: HeaderScrollAway, heldHeight = 0) {
  if (Platform.OS !== 'ios') return { showsVerticalScrollIndicator: false };
  return {
    showsVerticalScrollIndicator: true,
    // The header's height is the whole inset: iOS adds none of its own.
    automaticallyAdjustsScrollIndicatorInsets: false,
    scrollIndicatorInsets: { top: scrollAway.indicatorTop + heldHeight },
  };
}

export function ScrollAwayHeader({ scrollAway, header, between }: ScrollAwayHeaderProps) {
  const styles = useThemedStyles(makeStyles);
  const { over, onBetweenLayout } = scrollAway;

  return (
    <View style={over ? styles.over : undefined} pointerEvents="box-none">
      {header}
      <View
        style={between ? styles.part : undefined}
        onLayout={onBetweenLayout}
        pointerEvents="box-none"
      >
        {between}
      </View>
    </View>
  );
}

export default ScrollAwayHeader;
