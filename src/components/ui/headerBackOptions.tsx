/**
 * Back for a screen on the stack's native header (style guide §13.8): spread into the screen's options.
 * From iOS 26 the system draws a grey pill behind a `headerLeft` view, and only a custom left item can
 * turn that off (WH-574). Android reads `headerLeft`, as do the headers drawn in JavaScript.
 */
import React from 'react';
import { Platform } from 'react-native';
import type { NativeStackNavigationOptions } from 'expo-router';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';

const iosPlainBack: NativeStackNavigationOptions = {
  unstable_headerLeftItems: () => [{ type: 'custom', element: <HeaderBackButton />, hidesSharedBackground: true }],
};

export const headerBackOptions: NativeStackNavigationOptions = {
  headerLeft: () => <HeaderBackButton />,
  ...(Platform.OS === 'ios' ? iosPlainBack : null),
};
