/**
 * WH-356: the first splash is drawn before the store is rehydrated, when the saved language is not yet known, so a
 * screen reader speaks its label in both languages ("લોડ થઈ રહ્યું છે, Loading"); once the language is read, it is
 * the label in that language only. The real RootLayout runs with the persist gate stood in by a switch the test
 * turns on (`mockRehydrated`); the shared set-up of the layout's other imports is in
 * src/tests/helpers/documentPageBarHarness.tsx.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { setLanguage, t } from '@/i18n';

const harness: typeof import('../helpers/documentPageBarHarness') = require('../helpers/documentPageBarHarness');
const { mockSaved } = harness;

jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock'));
// The start is held at its first step (the facility check never answers), so the splash it draws is the one under test.
jest.mock('@/config/operatorBootstrap', () => ({
  ...jest.requireActual('@/config/operatorBootstrap'),
  verifySelectedOperator: jest.fn(() => new Promise(() => undefined)),
}));

let mockRehydrated = false;
// The harness lets everything through; here the gate holds its children until the store is "rehydrated".
jest.doMock('redux-persist/integration/react', () => ({
  PersistGate: ({ children, loading }: { children: React.ReactNode; loading: React.ReactNode }) => (mockRehydrated ? children : loading),
}));
const RootLayout = require('../../../app/_layout').default as React.ComponentType;

const GU = t('nav.loading', undefined, 'gu');
const EN = t('nav.loading', undefined, 'en');

beforeEach(() => {
  mockRehydrated = false;
});
afterEach(() => {
  mockSaved.language = undefined;
  setLanguage('en');
});

describe('the first splash, spoken (WH-356)', () => {
  it('is spoken in Gujarati then English before the saved language is read', async () => {
    await render(<RootLayout />);
    expect(screen.getByLabelText(`${GU}, ${EN}`)).toBeOnTheScreen();
  });

  it('is spoken in Gujarati only once Gujarati is the saved language', async () => {
    mockSaved.language = 'gu';
    mockRehydrated = true;
    await render(<RootLayout />);
    expect(screen.getByLabelText(GU)).toBeOnTheScreen();
    expect(screen.queryByLabelText(`${GU}, ${EN}`)).not.toBeOnTheScreen();
  });

  it('is spoken in English only once English is the saved language', async () => {
    mockSaved.language = 'en';
    mockRehydrated = true;
    await render(<RootLayout />);
    expect(screen.getByLabelText(EN)).toBeOnTheScreen();
    expect(screen.queryByLabelText(`${GU}, ${EN}`)).not.toBeOnTheScreen();
  });
});
