/**
 * The header of a list tab that scrolls away (WH-441; docs/STYLE_GUIDE.md §14.5; design
 * product/design/list-header-scrolls-away.md), with what `useHeaderScrollAway` decides:
 *
 *   header    the list's FilteredListHeader: slides up out of view, and back
 *   between   strips under it (the GST strip, a failed refresh): they stay in view, at the top while the header is away
 *
 * Draw it first in the list's area and the list right under it. At rest it stands above the list as ever; while the
 * header hides, is away or comes back it lies over the list's top, and nothing above the list's area is covered.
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
  // Over the list's top, under nothing else; what slides out above it is cut off.
  over: { position: 'absolute' as const, top: 0, left: 0, right: 0, zIndex: 1, overflow: 'hidden' as const },
  // The list's own background behind the parts, so no row shows through while it lies over them.
  part: { backgroundColor: t.background.base },
});

export function ScrollAwayHeader({ scrollAway, header, between }: ScrollAwayHeaderProps) {
  const styles = useThemedStyles(makeStyles);
  const { over, hidden, progress, headerHeight, onHeaderLayout, onOverlayLayout } = scrollAway;
  const slide = useAnimatedStyle(() => ({ transform: [{ translateY: -headerHeight.get() * progress.get() }] }));

  return (
    <View style={over ? styles.over : undefined} onLayout={onOverlayLayout} pointerEvents="box-none">
      <Animated.View style={slide} pointerEvents="box-none">
        <View
          style={styles.part}
          onLayout={onHeaderLayout}
          accessibilityElementsHidden={hidden}
          importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
        >
          {header}
        </View>
        {between ? <View style={styles.part}>{between}</View> : null}
      </Animated.View>
    </View>
  );
}

export default ScrollAwayHeader;
