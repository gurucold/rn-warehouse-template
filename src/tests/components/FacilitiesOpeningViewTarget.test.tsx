/**
 * WH-599: the full-screen "Opening <facility>" view shows only once an automatic open has a known target (the list is
 * in and holds one approved facility, or the facility "Sign in again" reopens is approved and listed). While the
 * association's catalogue check is still running, several facilities, none, or a stale reopen mark keep My facilities
 * (the list, Add facility and Sign out) on screen.
 *
 * Real: `FacilitiesScreen` (app/facilities.tsx), the central state, the list's own rules. Faked: the list the phone
 * holds, the association's catalogue read (a promise that never answers), `openFacility`, the router and the safe area.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import FacilitiesScreen from '../../../app/facilities';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { loadMyFacilities, type MyFacility } from '@/config/centralFacilities';
import { fetchFacilityCatalogue } from '@/config/centralSession';
import { openFacility } from '@/config/openFacility';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' }, auth: {} }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock'));
jest.mock('expo-router', () => {
  const navigation = { addListener: jest.fn(() => () => undefined) };
  return {
    router: {
      back: jest.fn(), push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(),
      canDismiss: jest.fn(() => false), dismissAll: jest.fn(),
    },
    useNavigation: () => navigation,
    useIsFocused: () => true,
    useFocusEffect: require('./focusHarness').useFocusEffect,
  };
});
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/hooks/useLeaveGuard', () => ({ useLeaveGuard: () => ({ leaveWithoutAsking: (go: () => void) => go() }) }));
jest.mock('@/config/envConfig', () => ({
  getCentralLoginConfig: () => ({ origin: 'https://identity.example.test', issuer: 'https://identity.example.test' }),
  isCentralLoginConfigured: () => true,
  TERMS_VERSION: '2025-12',
}));
jest.mock('@/config/centralSession', () => ({
  requestCentralCode: jest.fn(),
  verifyCentralCode: jest.fn(),
  fetchFacilityCatalogue: jest.fn(),
  fetchCentralProfile: jest.fn(async () => ({ ok: true })),
  updateCentralName: jest.fn(),
}));
jest.mock('@/config/centralFacilities', () => ({
  ...jest.requireActual('@/config/centralFacilities'),
  loadMyFacilities: jest.fn(),
  addMyFacility: jest.fn(async () => {}),
  onMyFacilitiesChange: jest.fn(() => () => undefined),
}));
jest.mock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => null }));
jest.mock('@/config/openFacility', () => ({
  openFacility: jest.fn(async () => ({ kind: 'login' })),
  beginFacilitySmsSignIn: jest.fn(async () => ({ kind: 'sms_offer' })),
  consumeOpenOutcome: jest.fn(() => true),
  completeFacilityLink: jest.fn(),
  resendFacilityLinkCode: jest.fn(),
  cancelFacilityLink: jest.fn(),
}));
jest.mock('@/store/centralSignOut', () => ({
  signOutEverywhere: jest.fn(async () => ({ ok: true })),
  signOutAllDevices: jest.fn(async () => ({ ok: true })),
  deleteAccountEverywhere: jest.fn(async () => ({ ok: true })),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => {
  const R = require('react');
  const { View } = require('react-native');
  return { __esModule: true, default: ({ name }: { name: string }) => R.createElement(View, { testID: `icon-${name}` }) };
});
jest.mock('@/components/LanguageSwitch', () => ({ LanguageSwitch: () => null }));

const USER = { id: 'asha', phoneNumber: '919000000001', name: 'Asha Fictional', createdAt: '2026-10-12T06:00:12.000Z' };
const facility = (name: string): MyFacility => ({
  origin: `https://${name.toLowerCase().replace(/[^a-z]+/g, '-')}.example.test`,
  instanceId: null,
  name,
  city: 'Rajkot',
  status: 'approved',
  lastOpenedAt: null,
  addedAt: '',
  source: 'catalogue',
  gone: false,
});
const NORTH = facility('North Cold Store');
const SOUTH = facility('South Cold Store');

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  resetCentralStateForTests();
  setCentralState({ status: 'signedIn', user: USER, autoOpenSpent: false });
  jest.mocked(openFacility).mockResolvedValue({ kind: 'login' });
  // The catalogue check never answers: the start-up open is still waiting for it.
  jest.mocked(fetchFacilityCatalogue).mockReturnValue(new Promise(() => undefined));
});

describe('the opening view with a slow catalogue check (WH-599)', () => {
  it('several approved facilities: the list and Sign out show, not the opening view', async () => {
    jest.mocked(loadMyFacilities).mockResolvedValue([NORTH, SOUTH]);

    await render(<FacilitiesScreen />);

    expect(await screen.findByText('North Cold Store')).toBeOnTheScreen();
    expect(screen.getByText('South Cold Store')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeOnTheScreen();
    expect(screen.queryByTestId('facilities-auto-opening')).not.toBeOnTheScreen();
    expect(openFacility).not.toHaveBeenCalled();
  });

  it('no facilities: "No facilities yet" and Sign out show, not the opening view', async () => {
    jest.mocked(loadMyFacilities).mockResolvedValue([]);

    await render(<FacilitiesScreen />);

    expect(await screen.findByText('No facilities yet')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeOnTheScreen();
    expect(screen.queryByTestId('facilities-auto-opening')).not.toBeOnTheScreen();
  });

  it('one approved facility: the opening view shows as soon as the list is in, before the catalogue answers', async () => {
    jest.mocked(loadMyFacilities).mockResolvedValue([SOUTH]);

    await render(<FacilitiesScreen />);

    expect(await screen.findByTestId('facilities-auto-opening')).toBeOnTheScreen();
    expect(screen.getByText('Opening South Cold Store…')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeOnTheScreen();
    // The open itself still waits for the catalogue check.
    expect(openFacility).not.toHaveBeenCalled();
  });

  it('a reopen mark that matches no approved facility: the list shows, with no fallback to the sole facility', async () => {
    setCentralState({ reopenOrigin: 'https://elsewhere.example.test' });
    jest.mocked(loadMyFacilities).mockResolvedValue([SOUTH]);

    await render(<FacilitiesScreen />);

    expect(await screen.findByText('South Cold Store')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeOnTheScreen();
    expect(screen.queryByTestId('facilities-auto-opening')).not.toBeOnTheScreen();
    expect(openFacility).not.toHaveBeenCalled();
  });
});
