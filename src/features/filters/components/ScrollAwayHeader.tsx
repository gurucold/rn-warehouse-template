/**
 * The header of a list tab that scrolls away (WH-441; docs/STYLE_GUIDE.md §14.5; design
 * product/design/list-header-scrolls-away.md), with what `useHeaderScrollAway` decides:
 *
 *   header    the list's FilteredListHeader: clipped from the top as height shrinks from headerHeight to 0
 *   between   strips under it (the GST strip, a failed refresh): rendered directly below the clip box at real
 *             layout coordinates so they move smoothly from y = headerHeight to y = 0 and stay tappable
 *
 * Draw it first in the list's area and the list right under it. Before rows show or before measurement, it stands
 * above the list in natural flow. While rows are shown and headerHeight > 0 (`over`), it sits at the top of the
 * list's area while the list starts `inset` lower inside.
 */
import React from 'react';
import { View } from 'react-native';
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
  // Clips the hidden top of the header as its height shrinks from headerHeight to 0.
  clip: { overflow: 'hidden' as const },
  // Anchors the full-height header at the bottom of the clip box so visible controls stay at exact native coordinates.
  innerOver: { position: 'absolute' as const, left: 0, right: 0, bottom: 0 },
  // The list's own background behind the parts, so no row shows through while it lies over them.
  part: { backgroundColor: t.background.base },
});

export function ScrollAwayHeader({ scrollAway, header, between }: ScrollAwayHeaderProps) {
  const styles = useThemedStyles(makeStyles);
  const { over, hidden, offset, headerHeight, onHeaderLayout, onBetweenLayout } = scrollAway;
  const clipStyle = useAnimatedStyle(() => {
    const h = headerHeight.get();
    if (!over || h <= 0) return { height: 'auto' as const };
    return { height: Math.max(0, h - offset.get()) };
  }, [over]);

  return (
    <View style={over ? styles.over : undefined} pointerEvents="box-none">
      <Animated.View
        style={over ? [styles.clip, clipStyle] : styles.flow}
        pointerEvents={hidden ? 'none' : 'box-none'}
      >
        <View
          style={[styles.part, over && styles.innerOver]}
          onLayout={onHeaderLayout}
          pointerEvents={hidden ? 'none' : 'auto'}
          accessibilityElementsHidden={hidden}
          importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
        >
          {header}
        </View>
      </Animated.View>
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
