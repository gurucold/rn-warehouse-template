/**
 * SR-O02, SR-O04: Settings in its new order, with compact preference rows.
 *
 * Order: profile card, Warehouse tools (by role), Preferences, Account, Help
 * and about. Appearance, Language on this phone and Brand are rows with their
 * current value; each opens a sheet whose choice applies at once and keeps the
 * sheet open; Done closes it. A language change rebuilds the screen, and the
 * language sheet is open again on the rebuilt screen.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render as rtlRender, screen, userEvent } from '@testing-library/react-native';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { router } from 'expo-router';
import SettingsScreen from '../../../app/settings';
import SettingsGroupScreen from '../../../app/settings-group/[group]';
import ProfileScreen from '../../../app/profile';
import themeReducer from '@/store/slices/themeSlice';
import { setLanguage } from '@/i18n';
import { registerBrandPack, type BrandPack } from '@/theme/brandPack';

// The fictional sample pack stands in for an organisation's own brand (WH-141): this build has two brands.
registerBrandPack(require('../../../brand-packs/sample-teal/brand.json') as BrandPack);

type MockState = {
  theme: { preference: 'system' | 'light' | 'dark'; brand: 'orange' | 'sample-teal'; language: 'system' | 'en' | 'gu' };
  auth: { userProfile: { id: string; name: string; role: string; mobile: string } };
};
let mockState: MockState;
const mockDispatch = jest.fn((action: { type: string }) => {
  if (action.type.startsWith('theme/')) mockState = { ...mockState, theme: themeReducer(mockState.theme as never, action as never) as MockState['theme'] };
  return { unwrap: async () => action };
});
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
let mockGroup = 'preferences';
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: () => true },
  useIsFocused: () => true,
  useFocusEffect: require('./focusHarness').useFocusEffect,
  useLocalSearchParams: () => ({ group: mockGroup }),
  Redirect: () => null,
}));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/config/envConfig', () => ({ isCentralLoginConfigured: () => false }));
jest.mock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => null, onOperatorServerChange: () => () => undefined }));
// Document numbers is offered where the backend has migration 127.
jest.mock('@/config/backendFeatures', () => ({ backendHasFeature: () => true }));
// A facility whose public config turns sensors on: the Settings row of every role is shown.
jest.mock('@/hooks/useCapability', () => ({
  useFacilityCapabilities: () => ({ printing: false, sensors: true, realtime: true, customerDocuments: false }),
}));
jest.mock('@/store/operatorSwitch', () => ({ leaveFacility: jest.fn() }));
// The real SectionHeader, with its calls recorded: a title drawn with a local copy of its style is not one of them.
jest.mock('@/components/ui/SectionHeader', () => {
  const actual = jest.requireActual('@/components/ui/SectionHeader');
  const recorded = jest.fn(actual.SectionHeader);
  return { ...actual, SectionHeader: recorded, default: recorded };
});
jest.mock('@/store/centralSignOut', () => ({ deleteFacilityAccount: jest.fn(), signOutEverywhere: jest.fn(), whileLeaving: (work: () => Promise<unknown>) => work() }));
jest.mock('@/store/slices/authSlice', () => ({
  logout: jest.fn(() => ({ type: 'test/logout' })),
  deleteAccount: jest.fn(),
  isDeleteAccountRejection: () => false,
}));

let user: ReturnType<typeof userEvent.setup>;
let currentElement: React.ReactElement = <SettingsScreen />;
async function render(element: React.ReactElement = <SettingsScreen />) {
  currentElement = element;
  await rtlRender(element);
}
/** The store mock does not notify: draw again after an action, as a store update would. */
async function redraw() {
  await screen.rerender(React.cloneElement(currentElement));
}
// A check that something is NOT drawn must also see a node that is mounted but hidden.
const everything = { includeHiddenElements: true } as const;
const byTestId = (id: string) => screen.queryAllByTestId(id, everything);
const press = async (node: ReturnType<typeof screen.getByTestId>) => {
  await user.press(node);
  await redraw();
};
const row = (id: string) => screen.getByTestId(id);
/** One pressable per radio of this sheet. */
const radios = (sheet: string) => screen.queryAllByRole('radio', everything).filter(node => String(node.props.testID ?? '').startsWith(`${sheet}-`));
const checked = (sheet: string) => radios(sheet).filter(node => node.props.accessibilityState?.checked).map(node => node.props.accessibilityLabel);
const signedInAs = (role: string) => {
  mockState = {
    theme: { preference: 'dark', brand: 'sample-teal', language: 'en' },
    auth: { userProfile: { id: 'u1', name: 'Asha Fictional', role, mobile: '919000000001' } },
  };
};

beforeEach(() => {
  jest.mocked(SectionHeader).mockClear();
  jest.clearAllMocks();
  mockGroup = 'preferences';
  user = userEvent.setup({ delay: 0 });
  signedInAs('admin');
});
afterEach(() => {
  setLanguage('en');
});

describe('Delete account', () => {
  it('is offered for a profile with a mobile number', async () => {
    await render(<ProfileScreen />);
    expect(row('account-delete')).toBeOnTheScreen();
    await screen.unmount();
    await render(<SettingsScreen />);
    expect(byTestId('account-delete')).toHaveLength(0);
  });

  it('is not offered for a profile without one; Sign out becomes the last row', async () => {
    mockState = { ...mockState, auth: { userProfile: { ...mockState.auth.userProfile, mobile: '' } } };
    await render(<ProfileScreen />);
    expect(byTestId('account-delete')).toHaveLength(0);
    // The last row of a group has no divider line under it.
    const dividers = row('account-sign-out').queryAll(node => typeof node.type === 'string' && StyleSheet.flatten(node.props.style)?.borderBottomWidth !== undefined);
    expect(dividers).toHaveLength(0);
  });
});

describe('Settings order', () => {
  it('is profile card, People and goods, Temperature and humidity, Facility set-up, Preferences, Help and about', async () => {
    await render(<SettingsScreen />);
    const groups = screen.getByTestId('settings-section-groups');
    const rowIds = groups
      .queryAll(node => typeof node.props.testID === 'string' && /^(settings-group-|settings-feature-)/.test(node.props.testID))
      .map(node => node.props.testID);
    expect([...new Set(rowIds)]).toEqual([
      'settings-group-people',
      'settings-feature-sensors',
      'settings-group-setup',
      'settings-group-preferences',
      'settings-group-help',
    ]);
    // Settings itself has no Warehouse tools, Preferences, Account or Help and about sections.
    const headers = screen.queryAllByRole('header', everything).map(node => node.props.accessibilityLabel as string | undefined);
    expect(headers).not.toContain('Warehouse tools');
    expect(headers).not.toContain('Preferences');
    expect(headers).not.toContain('Account');
    expect(headers).not.toContain('Help and about');
    expect(headers).not.toContain('App features');
    expect(headers).not.toContain('About');
  });

  it('offers Help in Help and about, which opens the Help screen', async () => {
    mockGroup = 'help';
    await render(<SettingsGroupScreen />);
    expect(row('settings-help')).toHaveAccessibleName('Help, Who to ask, roles and app details');
    await press(row('settings-help'));
    expect(router.push).toHaveBeenCalledWith('/help');
  });

  it.each([
    ['admin', 12, ['settings-group-people', 'settings-feature-sensors', 'settings-group-setup', 'settings-group-preferences', 'settings-group-help']],
    ['supervisor', 6, ['settings-group-people', 'settings-feature-sensors', 'settings-group-setup', 'settings-group-preferences', 'settings-group-help']],
    ['staff', 1, ['settings-feature-sensors', 'settings-group-preferences', 'settings-group-help']],
    ['customer', 0, ['settings-group-preferences', 'settings-group-help']],
  ])('keeps the tool rows of the role (%s: %d)', async (role, count, menuIds) => {
    signedInAs(role);
    await render(<SettingsScreen />);
    const menuRows = screen
      .getByTestId('settings-section-groups')
      .queryAll(node => typeof node.props.testID === 'string' && /^(settings-group-|settings-feature-)/.test(node.props.testID))
      .map(node => node.props.testID);
    expect([...new Set(menuRows)]).toEqual(menuIds);

    const shown = new Set(screen.queryAllByTestId(/^settings-feature-/, everything).map(node => node.props.testID));
    for (const group of ['people', 'setup', 'help']) {
      await screen.unmount();
      mockGroup = group;
      await render(<SettingsGroupScreen />);
      for (const node of screen.queryAllByTestId(/^settings-feature-/, everything)) {
        shown.add(node.props.testID);
      }
    }
    expect(shown.size).toBe(count);
  });

  it.each(['staff', 'supervisor', 'admin'])('has no Item pricing row for %s (the screen was removed from Settings)', async (role) => {
    signedInAs(role);
    await render(<SettingsScreen />);
    expect(byTestId('settings-feature-itemPricing')).toHaveLength(0);
    for (const group of ['people', 'setup']) {
      await screen.unmount();
      mockGroup = group;
      await render(<SettingsGroupScreen />);
      expect(byTestId('settings-feature-itemPricing')).toHaveLength(0);
    }
  });
});

describe('Preferences rows', () => {
  it('show the current values and are read with them', async () => {
    mockGroup = 'preferences';
    await render(<SettingsGroupScreen />);
    expect(row('settings-pref-appearance')).toHaveAccessibleName('Appearance, Dark');
    expect(row('settings-pref-language')).toHaveAccessibleName('Language on this phone, English');
    expect(row('settings-pref-brand')).toHaveAccessibleName('App colours, Sample teal');
    // No sheet is open, and the old cards are gone.
    expect(screen.queryAllByRole('radio', everything)).toHaveLength(0);
  });

  it('Appearance: a choice applies at once and the sheet stays open; the Close X closes it', async () => {
    mockGroup = 'preferences';
    await render(<SettingsGroupScreen />);
    await press(row('settings-pref-appearance'));
    expect(checked('settings-sheet-appearance')).toEqual(['Dark']);
    expect(radios('settings-sheet-appearance').map(node => node.props.accessibilityLabel)).toEqual(['System', 'Light', 'Dark']);
    await press(radios('settings-sheet-appearance')[1]);
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'theme/setThemePreference', payload: 'light' });
    expect(checked('settings-sheet-appearance')).toEqual(['Light']);
    expect(row('settings-pref-appearance')).toHaveAccessibleName('Appearance, Light');
    await press(screen.getByLabelText('Close'));
    expect(radios('settings-sheet-appearance')).toHaveLength(0);
  });

  it('Brand: the swatches lead the row, and a choice applies at once', async () => {
    mockGroup = 'preferences';
    await render(<SettingsGroupScreen />);
    await press(row('settings-pref-brand'));
    expect(checked('settings-sheet-brand')).toEqual(['Sample teal colours']);
    await press(radios('settings-sheet-brand')[0]);
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'theme/setBrand', payload: 'orange' });
    expect(checked('settings-sheet-brand')).toEqual(['Orange colours']);
    expect(row('settings-pref-brand')).toHaveAccessibleName('App colours, Orange');
  });

  it('Language: a new language opens the sheet again on the rebuilt screen', async () => {
    mockGroup = 'preferences';
    await render(<SettingsGroupScreen />);
    await press(row('settings-pref-language'));
    expect(checked('settings-sheet-language')).toEqual(['English language']);
    // The sheet says the language belongs to the phone (SR-O05).
    expect(
      screen.getByText('The language stays on this phone for everyone who signs in here. Your choice also goes with your account to a phone where no language is chosen.')
    ).toBeOnTheScreen();
    await press(radios('settings-sheet-language').find(node => node.props.accessibilityLabel === 'ગુજરાતી language')!);
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'theme/setLanguagePreference', payload: 'gu' });
    // The navigation tree is keyed by the language: Settings opens Preferences again, and Preferences opens the sheet.
    await screen.unmount();
    await render(<SettingsScreen />);
    expect(router.push).toHaveBeenCalledWith('/settings-group/preferences');
    await screen.unmount();
    await render(<SettingsGroupScreen />);
    expect(checked('settings-sheet-language')).toEqual(['ગુજરાતી ભાષા']);
    // Only once: the next Settings and Preferences open with no sheet.
    await screen.unmount();
    jest.mocked(router.push).mockClear();
    await render(<SettingsScreen />);
    expect(router.push).not.toHaveBeenCalled();
    await screen.unmount();
    await render(<SettingsGroupScreen />);
    expect(radios('settings-sheet-language')).toHaveLength(0);
  });

  it('Language: choosing the language already in effect does not reopen anything later', async () => {
    mockGroup = 'preferences';
    await render(<SettingsGroupScreen />);
    await press(row('settings-pref-language'));
    await press(radios('settings-sheet-language').find(node => node.props.accessibilityLabel === 'English language')!);
    await screen.unmount();
    await render(<SettingsScreen />);
    expect(router.push).not.toHaveBeenCalled();
    await screen.unmount();
    await render(<SettingsGroupScreen />);
    expect(radios('settings-sheet-language')).toHaveLength(0);
  });
});
