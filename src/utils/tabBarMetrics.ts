/**
 * How tall the bottom tab bar is (style guide §13.8): FioriTabBar draws it, and ToastHost
 * keeps a toast above it on a tab screen. The height is fixed; large fonts do not grow it.
 */
import { Platform } from 'react-native';
import { layout, space } from '@/theme/tokens';

/** The padding under the tabs: the bottom inset, or a small one when there is no inset. */
export function tabBarBottomPadding(bottomInset: number): number {
  if (bottomInset > 0) return bottomInset;
  return Platform.OS === 'android' ? space.s6 : space.xs;
}

/** From the bottom of the window to the top of the tab bar. */
export function tabBarTotalHeight(bottomInset: number): number {
  return layout.tabBarHeight + tabBarBottomPadding(bottomInset);
}
