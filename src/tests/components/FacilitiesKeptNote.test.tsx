/**
 * WH-543, slice 9 (Design product/design/switch-facility-keeps-records.md sections 2, 4, 5; contract section 10 "Test IDs"): "My facilities"
 * shows one footnote line "Records on this phone" under the town of a facility whose records are kept (test ID `facility-kept-<origin>`),
 * the screen-reader label adds it after the town and before the status, nothing else on the row changes, and the footnote goes with the
 * records. "My facilities" asks for the 30-day sweep and the revocation check each time it is focused.
 *
 * Real: `FacilitiesScreen` (app/facilities.tsx), the kept index (`loadKept`, `isKept`), the list rules, and the hook
 * `useKeptFacilitiesOnFocus` (`@/features/kept-facilities/useKeptFacilitiesOnFocus`, section 15 answer 14). Faked: the list the phone holds,
 * the router, the safe area, `openFacility`, and `sweepKept` / `checkKeptFacilities` (they have their own tests; here that the focus asks
 * for them, the sweep first and the check after it has finished).
 */
import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import FacilitiesScreen from '../../../app/facilities';
import { useKeptFacilitiesOnFocus } from '@/features/kept-facilities/useKeptFacilitiesOnFocus';
import { resetScreenFocus, setScreenFocused } from './focusHarness';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { loadMyFacilities, type MyFacility } from '@/config/centralFacilities';
import { loadKept, updateKept } from '@/features/kept-facilities/keptIndex';
import { checkKeptFacilities } from '@/features/kept-facilities/keptCheck';
import { sweepKept } from '@/features/kept-facilities/keptFacilities';
import { setLanguage } from '@/i18n';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' }, auth: {} }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('expo-router', () => {
  const navigation = { addListener: jest.fn(() => () => undefined) };
  return {
    router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canDismiss: jest.fn(() => false), dismissAll: jest.fn() },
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
  requestCentralCode: jest.fn(), verifyCentralCode: jest.fn(), fetchFacilityCatalogue: jest.fn(),
  fetchCentralProfile: jest.fn(async () => ({ ok: true })), updateCentralName: jest.fn(),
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
  completeFacilityLink: jest.fn(), resendFacilityLinkCode: jest.fn(), cancelFacilityLink: jest.fn(),
}));
jest.mock('@/store/centralSignOut', () => ({
  signOutEverywhere: jest.fn(async () => ({ ok: true })),
  signOutAllDevices: jest.fn(async () => ({ ok: true })),
  deleteAccountEverywhere: jest.fn(async () => ({ ok: true })),
}));
jest.mock('@/features/kept-facilities/keptCheck', () => ({ checkKeptFacilities: jest.fn(async () => {}), KEPT_CHECK_MIN_GAP_MS: 600_000 }));
jest.mock('@/features/kept-facilities/keptFacilities', () => ({ sweepKept: jest.fn(async () => {}) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => {
  const R = require('react');
  const { View } = require('react-native');
  return { __esModule: true, default: ({ name }: { name: string }) => R.createElement(View, { testID: `icon-${name}` }) };
});
jest.mock('@/components/LanguageSwitch', () => ({ LanguageSwitch: () => null }));

const USER = { id: 'asha', phoneNumber: '919000000001', name: 'Asha Fictional', createdAt: '2026-10-12T06:00:12.000Z' };
const facility = (name: string, city = 'Rajkot'): MyFacility => ({
  origin: `https://${name.toLowerCase().replace(/[^a-z]+/g, '-')}.example.test`,
  instanceId: null, name, city, status: 'approved', lastOpenedAt: null, addedAt: '', source: 'catalogue', gone: false,
});
const NORTH = facility('North Cold Store');
const SOUTH = facility('South Cold Store');
const NO_CITY = facility('East Cold Store', '');

const seedKept = async (...kept: MyFacility[]) => {
  await AsyncStorage.setItem('kept_facilities_v1', JSON.stringify({
    owner: USER.id,
    entries: kept.map((item, index) => ({
      fid: `${index}`.repeat(16),
      server: { origin: item.origin, instanceId: `instance-${index}`, displayName: item.name, companyName: item.name },
      state: 'parked', lastOpenedAt: Date.now(), checkedAt: null,
    })),
  }));
  await loadKept();
};
const keptNote = (item: MyFacility) => screen.queryByTestId(`facility-kept-${item.origin}`);

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  await loadKept();
  resetCentralStateForTests();
  setCentralState({ status: 'signedIn', user: USER, autoOpenSpent: true });
  jest.mocked(loadMyFacilities).mockResolvedValue([NORTH, SOUTH, NO_CITY]);
});
afterEach(() => setLanguage('en'));

describe('§2 the footnote', () => {
  it('§2 a kept facility shows "Records on this phone"; a facility that is not kept shows none', async () => {
    await seedKept(NORTH);
    await render(<FacilitiesScreen />);
    expect(keptNote(NORTH)).toHaveTextContent('Records on this phone');
    expect(keptNote(SOUTH)).not.toBeOnTheScreen();
    expect(keptNote(NO_CITY)).not.toBeOnTheScreen();
  });

  it('§2 two kept facilities each show it', async () => {
    await seedKept(NORTH, SOUTH);
    await render(<FacilitiesScreen />);
    expect(keptNote(NORTH)).toBeOnTheScreen();
    expect(keptNote(SOUTH)).toBeOnTheScreen();
  });

  it('§2 nothing else on the row changes: name, town and status tag are as before', async () => {
    await seedKept(NORTH);
    await render(<FacilitiesScreen />);
    expect(screen.getByText('North Cold Store')).toBeOnTheScreen();
    expect(screen.getAllByText('Rajkot').length).toBeGreaterThan(0);
    expect(screen.getByTestId(`facility-status-${NORTH.origin}`, { includeHiddenElements: true })).toHaveTextContent('Approved');
  });

  it('§2 the page footnote stays', async () => {
    await seedKept(NORTH);
    await render(<FacilitiesScreen />);
    expect(screen.getByText('A status is checked again when you open the facility.')).toBeOnTheScreen();
  });

  it('§2 in Gujarati the line is "માહિતી આ ફોનમાં છે"', async () => {
    setLanguage('gu');
    await seedKept(NORTH);
    await render(<FacilitiesScreen />);
    expect(keptNote(NORTH)).toHaveTextContent('માહિતી આ ફોનમાં છે');
  });

  it('§5 the footnote is gone the next time the list shows, once the records are gone (30 days, a refused check)', async () => {
    await seedKept(NORTH);
    const { unmount } = await render(<FacilitiesScreen />);
    expect(keptNote(NORTH)).toBeOnTheScreen();
    await unmount();
    await AsyncStorage.setItem('kept_facilities_v1', JSON.stringify({ owner: USER.id, entries: [] }));
    await loadKept();
    await render(<FacilitiesScreen />);
    expect(keptNote(NORTH)).not.toBeOnTheScreen();
    // The tag is not changed by the removal (Product Q1): the row still says what it said.
    expect(screen.getByTestId(`facility-status-${NORTH.origin}`, { includeHiddenElements: true })).toHaveTextContent('Approved');
  });

  it('§5 the footnote goes while the screen is open when the index says the records are gone', async () => {
    await seedKept(NORTH);
    await render(<FacilitiesScreen />);
    expect(keptNote(NORTH)).toBeOnTheScreen();
    await act(async () => {
      await AsyncStorage.setItem('kept_facilities_v1', JSON.stringify({ owner: USER.id, entries: [] }));
      await loadKept();
    });
    expect(keptNote(NORTH)).not.toBeOnTheScreen();
  });

  it('WH-585 updates cleanly via useSyncExternalStore when updateKept removes or adds a parked facility after mount', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await seedKept(NORTH);
      await render(<FacilitiesScreen />);
      expect(keptNote(NORTH)).toHaveTextContent('Records on this phone');
      expect(keptNote(SOUTH)).not.toBeOnTheScreen();

      await act(async () => {
        await updateKept((current) => ({
          ...current,
          entries: current.entries.map((entry) => ({ ...entry, checkedAt: 1_700_000_123_000 })),
        }));
      });
      expect(keptNote(NORTH)).toHaveTextContent('Records on this phone');

      await act(async () => {
        await updateKept(() => ({
          owner: USER.id,
          entries: [
            {
              fid: '1'.repeat(16),
              server: { origin: SOUTH.origin, instanceId: 'instance-1', displayName: SOUTH.name, companyName: SOUTH.name },
              state: 'parked',
              lastOpenedAt: 1_700_000_000_000,
              checkedAt: null,
            },
          ],
        }));
      });
      expect(keptNote(NORTH)).not.toBeOnTheScreen();
      expect(keptNote(SOUTH)).toHaveTextContent('Records on this phone');
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe('§4 the screen-reader label', () => {
  it('§4 "{{name}}, {{city}}, records on this phone, {{status}}" for a kept facility, hint unchanged', async () => {
    await seedKept(NORTH);
    await render(<FacilitiesScreen />);
    const row = screen.getByTestId(`facility-${NORTH.origin}`);
    expect(row).toHaveAccessibleName('North Cold Store, Rajkot, records on this phone, Approved');
    expect(row.props.accessibilityHint).toBe('Opens this facility');
  });

  it('§4 without a city: "{{name}}, records on this phone, {{status}}"', async () => {
    await seedKept(NO_CITY);
    await render(<FacilitiesScreen />);
    expect(screen.getByTestId(`facility-${NO_CITY.origin}`)).toHaveAccessibleName('East Cold Store, records on this phone, Approved');
  });

  it('§4 a facility that is not kept keeps the label it has today', async () => {
    await seedKept(NORTH);
    await render(<FacilitiesScreen />);
    expect(screen.getByTestId(`facility-${SOUTH.origin}`)).toHaveAccessibleName('South Cold Store, Rajkot, Approved');
  });

  it('§4 in Gujarati the phrase is "માહિતી આ ફોનમાં છે", after the town and before the status', async () => {
    setLanguage('gu');
    await seedKept(NORTH);
    await render(<FacilitiesScreen />);
    const label = screen.getByTestId(`facility-${NORTH.origin}`).props.accessibilityLabel as string;
    expect(label.startsWith('North Cold Store, Rajkot, માહિતી આ ફોનમાં છે, ')).toBe(true);
  });
});

describe('§6, §7 focus asks for the sweep and the check', () => {
  it('§6 §7 focusing My facilities runs the 30-day sweep and the revocation check', async () => {
    await render(<FacilitiesScreen />);
    expect(sweepKept).toHaveBeenCalled();
    expect(checkKeptFacilities).toHaveBeenCalled();
  });

});

describe('§15.14 useKeptFacilitiesOnFocus: the sweep first, then the check', () => {
  /** The hook alone, drawn as the screen draws it. */
  function Probe() {
    useKeptFacilitiesOnFocus();
    return null;
  }
  const order: string[] = [];
  beforeEach(() => {
    order.length = 0;
    resetScreenFocus();
    jest.mocked(sweepKept).mockImplementation(async () => { order.push('sweep'); });
    jest.mocked(checkKeptFacilities).mockImplementation(async () => { order.push('check'); });
  });
  afterEach(() => resetScreenFocus());

  it('§15.14 on focus the sweep runs first and the check after it, once each, with the phone\'s own clock', async () => {
    await render(<Probe />);
    await waitFor(() => expect(order).toEqual(['sweep', 'check']));
    expect(sweepKept).toHaveBeenCalledWith();
    expect(checkKeptFacilities).toHaveBeenCalledWith();
  });

  it('§15.14 the check is not started until the sweep has finished: no call is made for a facility the sweep erases', async () => {
    let finishSweep!: () => void;
    jest.mocked(sweepKept).mockImplementation(() => new Promise<void>(resolve => { finishSweep = () => { order.push('sweep done'); resolve(); }; }));
    await render(<Probe />);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(sweepKept).toHaveBeenCalledTimes(1);
    expect(checkKeptFacilities).not.toHaveBeenCalled();
    await act(async () => { finishSweep(); });
    await waitFor(() => expect(order).toEqual(['sweep done', 'check']));
  });

  it('§15.14 each focus runs both again: leaving the screen and coming back', async () => {
    await render(<Probe />);
    await waitFor(() => expect(order).toEqual(['sweep', 'check']));
    await act(async () => { setScreenFocused(false); });
    expect(order).toEqual(['sweep', 'check']);
    await act(async () => { setScreenFocused(true); });
    await waitFor(() => expect(order).toEqual(['sweep', 'check', 'sweep', 'check']));
  });

  it('§15.14 "My facilities" itself runs them in that order, once per focus', async () => {
    await render(<FacilitiesScreen />);
    await waitFor(() => expect(order).toEqual(['sweep', 'check']));
    expect(sweepKept).toHaveBeenCalledTimes(1);
    expect(checkKeptFacilities).toHaveBeenCalledTimes(1);
  });
});
// Section 15 confirms the row's onPress does not change: a tap on a kept facility calls openFacility(origin, name) as today, and
// the kept open is inside openFacility (src/config/__tests__/openFacilityKept.test.ts).
