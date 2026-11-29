/**
 * WH-431: Settings regroup into purpose groups, group pages, 1-row collapse, summaries,
 * waiting access-request count on both screens, language-change memory, and goBackOrSettings.
 */
import React from 'react';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import SettingsScreen from '../../../../app/settings';
import SettingsGroupScreen from '../../../../app/settings-group/[group]';
import ProfileScreen from '../../../../app/profile';
import ChargingScreen from '../../../../app/charging';
import { setLanguage } from '@/i18n';
import { countPendingEnrollments } from '@/services/enrollmentReviewService';
import {
  rememberSheetAcrossRebuild,
  takeRememberedGroup,
  takeRememberedSheet,
} from '@/features/settings/preferenceSheetMemory';
import { goBackOrSettings } from '@/navigation/goBackOrSettings';

let mockState: Record<string, unknown>;
let mockGroup = 'people';
let mockCanGoBack = true;
let mockOffline = false;
let mockSensors = true;
let mockCentral = false;
let mockServer: Record<string, string> | null = null;
let mockDisabledFeatures = new Set<string>();
const mockRedirects: string[] = [];

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => {
  const ReactMock = require('react');
  const { Text: RNText } = require('react-native');
  return {
    router: {
      back: jest.fn(),
      push: jest.fn(),
      replace: jest.fn(),
      canGoBack: () => mockCanGoBack,
    },
    Stack: { Screen: () => null },
    Redirect: ({ href }: { href: string }) => {
      mockRedirects.push(href);
      return ReactMock.createElement(RNText, { testID: 'redirect-target' }, href);
    },
    useIsFocused: () => true,
    useFocusEffect: require('../../../tests/components/focusHarness').useFocusEffect,
    useLocalSearchParams: () => ({ group: mockGroup }),
  };
});
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => mockOffline }));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({ useNeedsConnectionV3: () => mockOffline }));
jest.mock('@/hooks/useLeaveGuard', () => ({
  useLeaveGuard: () => ({ leaveWithoutAsking: (go: () => void) => go() }),
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/config/envConfig', () => ({ isCentralLoginConfigured: () => mockCentral }));
jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => mockServer,
  onOperatorServerChange: () => () => undefined,
}));
jest.mock('@/hooks/useCapability', () => ({
  useCapability: (key: string) => (key === 'sensors' ? mockSensors : true),
  useFacilityCapabilities: () => ({ printing: false, sensors: mockSensors, realtime: true, customerDocuments: false }),
}));
jest.mock('@/config/backendFeatures', () => ({
  backendHasFeature: (feature: string) => !mockDisabledFeatures.has(feature),
}));
jest.mock('@/services/enrollmentReviewService', () => ({
  countPendingEnrollments: jest.fn(async () => 0),
}));
jest.mock('@/store/operatorSwitch', () => ({ leaveFacility: jest.fn() }));
jest.mock('@/store/centralSignOut', () => ({
  deleteFacilityAccount: jest.fn(),
  signOutEverywhere: jest.fn(),
  whileLeaving: (work: () => Promise<unknown>) => work(),
}));
jest.mock('@/store/slices/authSlice', () => ({
  logout: jest.fn(),
  deleteAccount: jest.fn(),
  isDeleteAccountRejection: () => false,
}));
jest.mock('@/services/chargingRuleService', () => ({
  ChargingUnconfirmedError: class ChargingUnconfirmedError extends Error {},
  PartialInvoicesOpenError: class PartialInvoicesOpenError extends Error {
    grNos: string[] = [];
  },
  getChargingRule: jest.fn(),
  setChargingRule: jest.fn(),
}));
jest.mock('@/services/paymentsService', () => ({
  RecordPaymentsUnconfirmedError: class RecordPaymentsUnconfirmedError extends Error {},
  setRecordPayments: jest.fn(),
}));

const everything = { includeHiddenElements: true } as const;
let user: ReturnType<typeof userEvent.setup>;

function signIn(role: string, extra: Record<string, unknown> = {}) {
  mockState = {
    theme: { preference: 'light', brand: 'orange', language: 'en' },
    auth: {
      user: { id: 'auth-1' },
      userProfile: { id: 'u1', name: 'Asha Fictional', role, mobile: '919000000001', ...extra },
    },
  };
}

function menuRowIds() {
  return [
    ...new Set(
      screen
        .getByTestId('settings-section-groups')
        .queryAll(node => typeof node.props.testID === 'string' && /^(settings-group-|settings-feature-)/.test(node.props.testID))
        .map(node => String(node.props.testID))
    ),
  ];
}

beforeEach(() => {
  jest.clearAllMocks();
  setLanguage('en');
  user = userEvent.setup({ delay: 0 });
  mockGroup = 'people';
  mockCanGoBack = true;
  mockOffline = false;
  mockSensors = true;
  mockCentral = false;
  mockServer = null;
  mockDisabledFeatures = new Set();
  mockRedirects.length = 0;
  jest.mocked(countPendingEnrollments).mockResolvedValue(0);
  // Drain any remembered sheet left by an earlier test.
  takeRememberedSheet();
  signIn('admin');
});

afterEach(() => {
  setLanguage('en');
  takeRememberedSheet();
});

describe('Settings menu: groups, role visibility, summaries, and 1-row collapse', () => {
  it('admin sees the profile card and 5 group/feature rows in order with exact summaries', async () => {
    mockCentral = true;
    mockServer = { origin: 'https://north.example.test', instanceId: 'i1', displayName: 'North', companyName: 'North Cold Store' };
    await render(<SettingsScreen />);

    expect(screen.getByRole('button', { name: 'Asha Fictional, Admin, North Cold Store' })).toBeOnTheScreen();
    expect(menuRowIds()).toEqual([
      'settings-group-people',
      'settings-feature-sensors',
      'settings-group-setup',
      'settings-group-preferences',
      'settings-group-help',
    ]);
    expect(screen.getByTestId('settings-group-people')).toHaveAccessibleName(
      'People and goods, Customers, Items, Users, Access requests'
    );
    expect(screen.getByTestId('settings-feature-sensors')).toHaveAccessibleName('Temperature and humidity');
    expect(screen.getByTestId('settings-group-setup')).toHaveAccessibleName(
      'Facility set-up, Standard rate, Charging rules, GST details, Accountant export, Document numbers, Rack buttons'
    );
    expect(screen.getByTestId('settings-group-preferences')).toHaveAccessibleName(
      'Preferences, Appearance, Language on this phone'
    );
    expect(screen.getByTestId('settings-group-help')).toHaveAccessibleName(
      'Help and about, Help, Terms of service, Privacy policy, Connection history'
    );

    await user.press(screen.getByTestId('settings-group-people'));
    expect(router.push).toHaveBeenCalledWith('/settings-group/people');
    await user.press(screen.getByTestId('settings-feature-sensors'));
    expect(router.push).toHaveBeenCalledWith('/sensors');
  });

  it('supervisor sees filtered summaries and collapses Facility set-up when Rack buttons is absent', async () => {
    signIn('supervisor');
    await render(<SettingsScreen />);
    expect(menuRowIds()).toEqual([
      'settings-group-people',
      'settings-feature-sensors',
      'settings-group-setup',
      'settings-group-preferences',
      'settings-group-help',
    ]);
    expect(screen.getByTestId('settings-group-people')).toHaveAccessibleName('People and goods, Customers, Items, Users');
    expect(screen.getByTestId('settings-group-setup')).toHaveAccessibleName('Facility set-up, Standard rate, Rack buttons');
    expect(screen.getByTestId('settings-group-help')).toHaveAccessibleName('Help and about, Help, Terms of service, Privacy policy');

    // Older backend without rackPresets: Facility set-up has 1 row (Standard rate) and collapses directly.
    await screen.unmount();
    mockDisabledFeatures = new Set(['rackPresets']);
    await render(<SettingsScreen />);
    expect(menuRowIds()).toEqual([
      'settings-group-people',
      'settings-feature-sensors',
      'settings-feature-standardRate',
      'settings-group-preferences',
      'settings-group-help',
    ]);
    expect(screen.getByTestId('settings-feature-standardRate')).toHaveAccessibleName('Standard rate');
    await user.press(screen.getByTestId('settings-feature-standardRate'));
    expect(router.push).toHaveBeenCalledWith('/standard-rate');
  });

  it('staff and customer omit empty groups and drop Temperature and humidity without sensors capability', async () => {
    signIn('staff');
    await render(<SettingsScreen />);
    expect(menuRowIds()).toEqual(['settings-feature-sensors', 'settings-group-preferences', 'settings-group-help']);
    expect(screen.queryAllByTestId('settings-group-people', everything)).toHaveLength(0);
    expect(screen.queryAllByTestId('settings-group-setup', everything)).toHaveLength(0);

    await screen.unmount();
    mockSensors = false;
    await render(<SettingsScreen />);
    expect(menuRowIds()).toEqual(['settings-group-preferences', 'settings-group-help']);

    await screen.unmount();
    mockSensors = true;
    signIn('customer');
    await render(<SettingsScreen />);
    expect(menuRowIds()).toEqual(['settings-group-preferences', 'settings-group-help']);
  });
});

describe('Settings group page (/settings-group/[group])', () => {
  it('renders Facility set-up with Charging rules, Rates and invoices, and Numbers and forms', async () => {
    mockGroup = 'setup';
    await render(<SettingsGroupScreen />);
    expect(screen.getByText('Facility set-up')).toBeOnTheScreen();
    expect(screen.getByText('RATES AND INVOICES')).toBeOnTheScreen();
    expect(screen.getByText('NUMBERS AND FORMS')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-feature-charging')).toHaveAccessibleName(
      'Charging rules, How storage time is counted and totals are rounded'
    );
    expect(screen.getByTestId('settings-feature-documentNumbering')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-feature-rackPresets')).toBeOnTheScreen();

    // Supervisor sees only Standard rate and Rack buttons.
    await screen.unmount();
    signIn('supervisor');
    await render(<SettingsGroupScreen />);
    expect(screen.getByTestId('settings-feature-standardRate')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-feature-rackPresets')).toBeOnTheScreen();
    expect(screen.queryAllByTestId('settings-feature-charging', everything)).toHaveLength(0);
    expect(screen.queryAllByTestId('settings-feature-documentNumbering', everything)).toHaveLength(0);
  });

  it('renders Help and about with English-only Legal note in Gujarati', async () => {
    mockGroup = 'help';
    await render(<SettingsGroupScreen />);
    expect(screen.getByTestId('settings-help')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-feature-connectionHistory')).toBeOnTheScreen();

    await screen.unmount();
    setLanguage('gu');
    await render(<SettingsGroupScreen />);
    expect(screen.getByText('સેવાની શરતો અને ગોપનીયતા નીતિ ફક્ત અંગ્રેજીમાં ઉપલબ્ધ છે.')).toBeOnTheScreen();
  });

  it.each([
    ['staff', 'people', false],
    ['staff', 'setup', false],
    ['customer', 'people', false],
    ['customer', 'setup', false],
    ['supervisor', 'setup', true],
    ['admin', 'not-a-group', false],
  ])('redirects back to /settings when %s opens %s (rackPresets disabled=%s)', async (role, group, disableRack) => {
    signIn(role);
    mockGroup = group;
    if (disableRack) mockDisabledFeatures = new Set(['rackPresets']);
    await render(<SettingsGroupScreen />);
    expect(mockRedirects).toContain('/settings');
    expect(screen.getByTestId('redirect-target')).toHaveTextContent('/settings');
  });

  it('header Back uses router.back() when possible and falls back to /settings when not', async () => {
    mockGroup = 'help';
    await render(<SettingsGroupScreen />);
    await user.press(screen.getByRole('button', { name: 'Back' }));
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();

    await screen.unmount();
    jest.mocked(router.back).mockClear();
    mockCanGoBack = false;
    await render(<SettingsGroupScreen />);
    await user.press(screen.getByRole('button', { name: 'Back' }));
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/settings');
  });
});

describe('Waiting access-request count on Settings and People and goods', () => {
  it('shows the waiting count on both screens when online and hides it when 0, offline, or non-admin', async () => {
    jest.mocked(countPendingEnrollments).mockResolvedValue(2);
    await render(<SettingsScreen />);
    await waitFor(() => expect(screen.getByTestId('settings-group-people')).toHaveAccessibleName(/2 waiting/));

    await screen.unmount();
    mockGroup = 'people';
    await render(<SettingsGroupScreen />);
    await waitFor(() => expect(screen.getByTestId('settings-feature-enrollmentReview')).toHaveAccessibleName(/2 waiting/));

    // Offline hides the count on both screens.
    await screen.unmount();
    mockOffline = true;
    await render(<SettingsScreen />);
    expect(screen.getByTestId('settings-group-people')).not.toHaveAccessibleName(/waiting/);
    await screen.unmount();
    await render(<SettingsGroupScreen />);
    expect(screen.getByTestId('settings-feature-enrollmentReview')).not.toHaveAccessibleName(/waiting/);

    // Non-admin never queries or sees the count.
    await screen.unmount();
    mockOffline = false;
    jest.mocked(countPendingEnrollments).mockClear();
    signIn('supervisor');
    await render(<SettingsGroupScreen />);
    expect(countPendingEnrollments).not.toHaveBeenCalled();
    expect(screen.queryAllByTestId('settings-feature-enrollmentReview', everything)).toHaveLength(0);
  });
});

describe('Profile and account title, language-change memory, and goBackOrSettings', () => {
  it('Profile screen title is "Profile and account"', async () => {
    await render(<ProfileScreen />);
    expect(screen.getByText('Profile and account')).toBeOnTheScreen();
  });

  it('preferenceSheetMemory reopens Preferences page first and then the remembered sheet once', () => {
    rememberSheetAcrossRebuild('language', 'preferences');
    expect(takeRememberedGroup()).toBe('preferences');
    expect(takeRememberedGroup()).toBeNull();
    expect(takeRememberedSheet()).toBe('language');
    expect(takeRememberedSheet()).toBeNull();
  });

  it('goBackOrSettings uses router.back() when possible and /settings otherwise', async () => {
    mockCanGoBack = true;
    goBackOrSettings();
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();

    jest.mocked(router.back).mockClear();
    mockCanGoBack = false;
    goBackOrSettings();
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/settings');

    // Also on a refused tool screen (ChargingScreen as staff): button reads "Back" and returns via goBackOrSettings.
    signIn('staff');
    await render(<ChargingScreen />);
    await user.press(screen.getByRole('button', { name: 'Back' }));
    expect(router.replace).toHaveBeenCalledWith('/settings');
  });
});
