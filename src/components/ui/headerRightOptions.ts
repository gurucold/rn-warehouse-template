/**
 * Buttons at the end of the stack's native header (style guide §13.8): spread into the screen's options.
 * From iOS 26 the system draws a grey pill behind a `headerRight` view, and only a custom right item can
 * turn that off (WH-575). `render` draws everything at that end as one view, or null for nothing.
 * Android reads `headerRight`.
 */
import type { ReactElement } from 'react';
import { Platform } from 'react-native';
import type { NativeStackNavigationOptions } from 'expo-router';

export function headerRightOptions(render: () => ReactElement | null): NativeStackNavigationOptions {
  if (Platform.OS !== 'ios') return { headerRight: render };
  return {
    headerRight: render,
    // No item at all when there is nothing to draw: an empty custom item would still take a place in the bar.
    unstable_headerRightItems: () => {
      const element = render();
      return element ? [{ type: 'custom', element, hidesSharedBackground: true }] : [];
    },
  };
}
