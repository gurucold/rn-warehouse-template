/**
 * WH-482: on Android the GRN, dispatch and invoice details routes keep their options: no custom header, and the
 * stack's native bar hidden (headerShown: false; the pages switch it on themselves). The iOS side is in
 * DocumentPageBar.test.tsx. The layout reads Platform.OS when it loads, so this file sets it before loading.
 */
import React from 'react';
import { Platform } from 'react-native';
import { render } from '@testing-library/react-native';

const originalOS = Platform.OS;
Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
const harness: typeof import('../helpers/documentPageBarHarness') = require('../helpers/documentPageBarHarness');
const { mockOptions, DOCUMENT_ROUTES } = harness;

afterAll(() => {
  Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
});

describe('document details routes on Android (WH-482)', () => {
  it.each(DOCUMENT_ROUTES)('%s keeps its options: no custom header and headerShown: false', async route => {
    const NavigationStack = harness.loadNavigationStack();
    await render(<NavigationStack screenBackground="#ffffff" />);
    expect(mockOptions[route].header).toBeUndefined();
    expect(mockOptions[route].headerShown).toBe(false);
  });
});
