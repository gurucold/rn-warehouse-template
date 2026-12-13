/**
 * headerRightOptions (WH-575): iOS 26 draws a grey pill behind a native-header `headerRight` view, so on iOS the buttons are
 * also given as a custom right item with the shared background hidden. Android keeps only `headerRight`.
 */
import React from 'react';
import { Text } from 'react-native';
import type { NativeStackNavigationOptions } from 'expo-router';

jest.mock('expo-router', () => ({}));

function need<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`${what} is missing from the options`);
  return value;
}

function optionsOn(os: 'ios' | 'android', render: () => React.ReactElement | null): NativeStackNavigationOptions {
  let loaded: NativeStackNavigationOptions = {};
  jest.isolateModules(() => {
    // The isolated registry loads its own react-native, which the module under test reads.
    (require('react-native') as { Platform: { OS: string } }).Platform.OS = os;
    loaded = (require('@/components/ui/headerRightOptions') as typeof import('@/components/ui/headerRightOptions')).headerRightOptions(render);
  });
  return loaded;
}

const buttons = <Text>Add</Text>;
const render = () => buttons;

describe('headerRightOptions', () => {
  it('android: no right items, and headerRight is the given render', () => {
    const options = optionsOn('android', render);
    expect('unstable_headerRightItems' in options).toBe(false);
    expect(options.headerRight).toBe(render);
  });

  it('ios: one custom right item with the shared background hidden, holding the element render gave', () => {
    const options = optionsOn('ios', render);
    const items = need(options.unstable_headerRightItems, 'unstable_headerRightItems')({ canGoBack: true });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: 'custom', hidesSharedBackground: true });
    expect((items[0] as { element: React.ReactElement }).element).toBe(buttons);
  });

  it('ios: headerRight is still the given render', () => {
    expect(optionsOn('ios', render).headerRight).toBe(render);
  });

  it('ios: no items at all when render gives null', () => {
    const options = optionsOn('ios', () => null);
    expect(need(options.unstable_headerRightItems, 'unstable_headerRightItems')({ canGoBack: true })).toEqual([]);
  });
});
