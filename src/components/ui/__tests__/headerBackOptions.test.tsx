/**
 * headerBackOptions (WH-574): iOS 26 draws a grey pill behind a native-header `headerLeft` view, so on iOS the Back is also
 * given as a custom left item with the shared background hidden. Android keeps only `headerLeft`.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';
import type { NativeStackNavigationOptions } from 'expo-router';
jest.mock('expo-router', () => ({}));

// The real button reads the theme through the store; this stand-in is only a Back button to find (its own behaviour is tested elsewhere).
jest.mock('@/components/ui/HeaderBackButton', () => {
  const { Pressable } = require('react-native');
  return { HeaderBackButton: () => <Pressable accessibilityRole="button" accessibilityLabel="Back" /> };
});

function need<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`${what} is missing from the options`);
  return value;
}

function optionsOn(os: 'ios' | 'android'): NativeStackNavigationOptions {
  let loaded: NativeStackNavigationOptions = {};
  jest.isolateModules(() => {
    // The isolated registry loads its own react-native, which the module under test reads.
    (require('react-native') as { Platform: { OS: string } }).Platform.OS = os;
    loaded = (require('@/components/ui/headerBackOptions') as typeof import('@/components/ui/headerBackOptions')).headerBackOptions;
  });
  return loaded;
}

describe('headerBackOptions', () => {
  it('android: no left items, and headerLeft draws the Back button', async () => {
    const options = optionsOn('android');
    expect('unstable_headerLeftItems' in options).toBe(false);
    await render(<>{need(options.headerLeft, 'headerLeft')({ canGoBack: true })}</>);
    expect(screen.getByRole('button', { name: 'Back' })).toBeOnTheScreen();
  });

  it('ios: one custom left item with the shared background hidden, holding the Back button', async () => {
    const options = optionsOn('ios');
    const items = need(options.unstable_headerLeftItems, 'unstable_headerLeftItems')({ canGoBack: true });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: 'custom', hidesSharedBackground: true });
    const element = (items[0] as { element: React.ReactElement }).element;
    expect(element.type).toBe(HeaderBackButton);
    await render(element);
    expect(screen.getByRole('button', { name: 'Back' })).toBeOnTheScreen();
  });

  it('ios: headerLeft is still there', async () => {
    const options = optionsOn('ios');
    await render(<>{need(options.headerLeft, 'headerLeft')({ canGoBack: true })}</>);
    expect(screen.getByRole('button', { name: 'Back' })).toBeOnTheScreen();
  });
});
