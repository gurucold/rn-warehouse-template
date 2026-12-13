/**
 * G-43: Settings, Profile, Help and the support block draw their section titles with the
 * shared SectionHeader, not with a local copy of its style.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen, userEvent } from '@testing-library/react-native';
import SettingsScreen from '../../../app/settings';
import SettingsGroupScreen from '../../../app/settings-group/[group]';
import ProfileScreen from '../../../app/profile';
import HelpScreen from '../../../app/help';
import { setLanguage } from '@/i18n';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { touchTarget } from '@/theme/tokens';

let mockState: Record<string, unknown>;
let mockGroup = 'setup';
// The real SectionHeader, with its calls recorded: a title drawn with a local copy of its style is not one of them.
jest.mock('@/components/ui/SectionHeader', () => {
  const actual = jest.requireActual('@/components/ui/SectionHeader');
  const recorded = jest.fn(actual.SectionHeader);
  return { ...actual, SectionHeader: recorded, default: recorded };
});
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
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
jest.mock('@/config/backendFeatures', () => ({ backendHasFeature: () => true }));
jest.mock('@/hooks/useCapability', () => ({
  useFacilityCapabilities: () => ({ printing: false, sensors: true, realtime: true, customerDocuments: false }),
}));
jest.mock('@/store/operatorSwitch', () => ({ leaveFacility: jest.fn() }));
jest.mock('@/store/centralSignOut', () => ({ deleteFacilityAccount: jest.fn(), signOutEverywhere: jest.fn(), whileLeaving: (work: () => Promise<unknown>) => work() }));
jest.mock('@/store/slices/authSlice', () => ({
  logout: jest.fn(),
  deleteAccount: jest.fn(),
  isDeleteAccountRejection: () => false,
}));
jest.mock('@/services/admin-user-service', () => ({ adminUserService: { getUsersList: jest.fn() } }));

beforeEach(() => {
  setLanguage('en');
  mockState = {
    theme: { preference: 'light', brand: 'orange', language: 'en' },
    auth: {
      user: { id: 'auth-1' },
      userProfile: { id: 'profile-1', name: 'Dev Administrator', role: 'admin', mobile: '9000000001' },
    },
  };
});
// SectionHeader draws its title as an element with the header role, named by its title.
async function titlesOf(ui: React.ReactElement): Promise<string[]> {
  jest.mocked(SectionHeader).mockClear();
  await render(ui);
  // The titles the shared component was asked to draw (a re-render repeats them).
  const drawn = [...new Set(jest.mocked(SectionHeader).mock.calls.map(([props]) => props.title))];
  // The screen's own title is a header too, with no label: only the section headers carry one. Each drawn title is one.
  const named = screen.getAllByRole('header').map(node => node.props.accessibilityLabel as string | undefined);
  drawn.forEach(title => expect(named).toContain(title));
  return drawn;
}

it('Settings', async () => {
  expect(await titlesOf(<SettingsScreen />)).toEqual(['Development']);
});

it('Settings groups (Facility set-up, Help and about)', async () => {
  mockGroup = 'setup';
  expect(await titlesOf(<SettingsGroupScreen />)).toEqual(['Rates and invoices', 'Numbers and forms']);
  mockGroup = 'help';
  expect(await titlesOf(<SettingsGroupScreen />)).toEqual(['Legal']);
});

it('Profile', async () => {
  expect(await titlesOf(<ProfileScreen />)).toEqual(['Account information', 'Profile', 'Account']);
});

it('Help, with the support block', async () => {
  expect(await titlesOf(<HelpScreen />)).toEqual([
    'Your facility',
    'Getting help',
    'Roles',
    'When something changes',
    'Details for support',
  ]);
});

describe('SectionHeader text action button (WH-531)', () => {
  const MARGIN_KEYS = [
    'margin',
    'marginTop',
    'marginBottom',
    'marginLeft',
    'marginRight',
    'marginStart',
    'marginEnd',
    'marginVertical',
    'marginHorizontal',
  ] as const;

  it('meets touch-target size, triggers onPress, and uses no negative margins', async () => {
    const onPress = jest.fn();
    const user = userEvent.setup({ delay: 0 });
    await render(
      <SectionHeader
        title="Assigned customers"
        action={{ label: 'Edit', onPress }}
        testID="section-with-text-action"
      />
    );

    const button = screen.getByRole('button', { name: 'Edit' });
    const flatStyle = StyleSheet.flatten(button.props.style) as Record<string, unknown>;
    expect(flatStyle.minHeight).toBeGreaterThanOrEqual(touchTarget);
    for (const key of MARGIN_KEYS) {
      const value = flatStyle[key];
      if (value !== undefined) {
        expect(value).toBeGreaterThanOrEqual(0);
      }
    }

    const headerStyle = StyleSheet.flatten(screen.getByRole('header').props.style) as Record<string, unknown>;
    expect(headerStyle.paddingTop).toBeGreaterThan(0);
    expect(headerStyle.paddingBottom).toBeGreaterThan(0);

    await user.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('respects disabled state on text action button', async () => {
    const onPress = jest.fn();
    const user = userEvent.setup({ delay: 0 });
    await render(
      <SectionHeader
        title="Assigned customers"
        action={{ label: 'Edit', onPress, disabled: true }}
      />
    );

    const button = screen.getByRole('button', { name: 'Edit' });
    expect(button).toBeDisabled();
    await user.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });
});
