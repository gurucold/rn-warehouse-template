/**
 * WH-482: on iOS the GRN, dispatch and invoice details routes draw their loading / not-found / error / deleted bar
 * through the stack's `header` option, and the native bar stays hidden (the stack's own option is headerShown: false).
 * The real NavigationStack of app/_layout.tsx runs with expo-router's Stack replaced by a stand-in that records each
 * route's options (src/tests/helpers/documentPageBarHarness.tsx); the router's `back` is a mock. The header is rendered
 * from the options a page gives it while loading or on an error (title, Back as headerLeft, headerShown: true).
 * The Android side is in DocumentPageBarAndroid.test.tsx (the layout reads Platform.OS when it loads).
 */
import React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { render, screen, userEvent } from '@testing-library/react-native';
import { t } from '@/i18n';

Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
const harness: typeof import('../helpers/documentPageBarHarness') = require('../helpers/documentPageBarHarness');
const { mockOptions, mockBack, DOCUMENT_ROUTES } = harness;
const { HeaderBackButton }: typeof import('@/components/ui/HeaderBackButton') = require('@/components/ui/HeaderBackButton');

async function showStack() {
  const NavigationStack = harness.loadNavigationStack();
  await render(<NavigationStack screenBackground="#ffffff" />);
}

/** The header of a route, drawn for a page in its loading or error state. */
async function showHeader(route: string, title = 'Goods receipt') {
  await showStack();
  // What the stack hands the header: the root options merged with the page's own.
  const options = { ...mockOptions[route], title, headerShown: true, headerLeft: () => <HeaderBackButton /> };
  await screen.unmount();
  await render(mockOptions[route].header!({ options, route: { key: 'k', name: route }, back: { title: 'Back' } }));
}

beforeEach(() => mockBack.mockClear());

describe('document details routes on iOS (WH-482)', () => {
  it.each(DOCUMENT_ROUTES)('%s carries a custom header and the native bar stays hidden', async route => {
    await showStack();
    expect(typeof mockOptions[route].header).toBe('function');
    expect(mockOptions[route].headerShown).toBe(false);
  });

  it.each(DOCUMENT_ROUTES)('%s: the header it draws shows Back and the page title, for a page that sets headerShown: true', async route => {
    await showHeader(route);
    expect(screen.getByText('Goods receipt')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: t('common.back') })).toBeOnTheScreen();
  });

  it('Back in the header goes back', async () => {
    await showHeader(DOCUMENT_ROUTES[0]);
    await userEvent.press(screen.getByRole('button', { name: t('common.back') }));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});

// The bar the header draws (common/DocumentStateBar.tsx), reached through the route's own header.
describe('DocumentStateBar on the iOS routes (WH-482)', () => {
  const LONG = 'Goods receipt for a very long customer and warehouse name that cannot fit on one line of a phone screen';

  it('shows the title as a header for a screen reader', async () => {
    await showHeader(DOCUMENT_ROUTES[1], 'Dispatch');
    expect(screen.getByRole('header', { name: 'Dispatch' })).toBeOnTheScreen();
  });

  it('a long title is limited to two lines, and no part of the bar has a fixed height', async () => {
    await showHeader(DOCUMENT_ROUTES[2], LONG);
    const title = screen.getByText(LONG);
    expect(title).toHaveProp('numberOfLines', 2);
    for (let node = title.parent; node; node = node.parent) {
      const style = StyleSheet.flatten(node.props.style) ?? {};
      expect(style.height).toBeUndefined();
    }
    expect(StyleSheet.flatten(title.props.style).height).toBeUndefined();
  });
});
