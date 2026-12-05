/**
 * DocumentStateBar: on iOS, the top bar of a GRN, dispatch or invoice page while it loads, or when the document is not
 * found, failed to load or was deleted (WH-482). The stack draws it in place of the native bar (the `header` option of
 * the three routes in app/_layout.tsx), so the native bar is never turned on or off; the loaded page draws its own top
 * (DocumentCardTop).
 *
 * Back at the start, the title in `headline` in the middle, at most two lines and then "…", with no cap on the font
 * size (style guide §13.8). The row is at least touchTarget tall under the status bar and grows with the title; the
 * stack lays the page out under the bar. An empty room as wide as Back's at the end keeps the title centred.
 */

import React from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemedStyles } from '@/hooks/useTheme';
import { space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';

export interface DocumentStateBarProps {
  /** The page's title, already translated. */
  title: string;
  /** What stands at the start: the page's Back. */
  start?: React.ReactNode;
}

const makeStyles = (t: ThemeTokens) => ({
  bar: { backgroundColor: t.surface.header },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: touchTarget,
    paddingHorizontal: space.sm,
  },
  room: { minWidth: touchTarget },
  title: {
    ...typography.headline,
    flex: 1,
    color: t.text.primary,
    textAlign: 'center' as const,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
  },
});

export function DocumentStateBar({ title, start }: DocumentStateBarProps) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top }]}>
      <View style={styles.row}>
        <View style={styles.room}>{start}</View>
        <Text style={styles.title} accessibilityRole="header" numberOfLines={2} ellipsizeMode="tail">
          {title}
        </Text>
        <View style={styles.room} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden />
      </View>
    </View>
  );
}
