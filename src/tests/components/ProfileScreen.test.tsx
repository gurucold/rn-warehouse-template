/**
 * G-41, G-13: Profile shows the name and the role once, has one way into the name edit,
 * and its Account information lists only the mobile number. At large text the label
 * sits above the value.
 */
import React from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { act, render, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import ProfileScreen from '../../../app/profile';
import { adminUserService } from '@/services/admin-user-service';
import { setLanguage, t as tr } from '@/i18n';
import { expectTwoLineTitle } from '@/tests/helpers/headerTitleRule';
import { getTokens } from '@/theme/tokens';

let mockState: Record<string, unknown>;
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() }, useIsFocused: () => true, useFocusEffect: require('./focusHarness').useFocusEffect }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/config/envConfig', () => ({ isCentralLoginConfigured: () => false }));
jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => null,
  onOperatorServerChange: () => () => undefined,
}));
jest.mock('@/store/operatorSwitch', () => ({ leaveFacility: jest.fn() }));
jest.mock('@/store/centralSignOut', () => ({ deleteFacilityAccount: jest.fn(), signOutEverywhere: jest.fn(), whileLeaving: (work: () => Promise<unknown>) => work() }));
jest.mock('@/store/slices/authSlice', () => ({
  logout: jest.fn(),
  deleteAccount: jest.fn(),
  isDeleteAccountRejection: () => false,
}));
jest.mock('@/services/admin-user-service', () => ({ adminUserService: { getUsersList: jest.fn() } }));

const user = userEvent.setup({ delay: 0 });
// A negative check also sees hidden-but-mounted nodes.
const hidden = { includeHiddenElements: true } as const;
async function draw(fontScale = 1) {
  Dimensions.set({ window: { width: 360, height: 800, scale: 3, fontScale } });
  await render(<ProfileScreen />);
}

beforeEach(() => {
  jest.clearAllMocks();
  setLanguage('en');
  mockState = {
    theme: { preference: 'light', brand: 'orange', language: 'en' },
    auth: {
      user: { id: 'auth-1' },
      userProfile: { id: 'profile-1', name: 'Dev Administrator', role: 'admin', mobile: '9000000001' },
    },
  };
});
afterEach(() => {
  Dimensions.set({ window: { width: 750, height: 1334, scale: 2, fontScale: 2 } });
});

describe('Profile (G-41)', () => {
  it('shows the name once', async () => {
    await draw();
    expect(screen.queryAllByText('Dev Administrator', hidden)).toHaveLength(1);
  });

  it('has one pressable that leads to the name edit', async () => {
    await draw();
    // Every pressable of the screen, hidden ones too (a Pressable and the view it draws are one element here).
    const pressables = screen.queryAllByRole('button', hidden);
    expect(pressables.length).toBeGreaterThan(0);
    let leading = 0;
    for (const pressable of pressables) {
      jest.mocked(router.push).mockClear();
      await user.press(pressable);
      if (jest.mocked(router.push).mock.calls.some(call => String(call[0]).startsWith('/user/edit/'))) leading += 1;
    }
    expect(leading).toBe(1);
  });

  it('lists the mobile number only, as "Mobile number"', async () => {
    await draw();
    expect(screen.getByText('Mobile number')).toBeOnTheScreen();
    for (const absent of ['Phone', 'Name', 'Role']) expect(screen.queryByText(absent, hidden)).not.toBeOnTheScreen();
    expect(screen.getByText('+91 90000 00001')).toBeOnTheScreen();
  });
});

describe('Profile at large text (G-13)', () => {
  it('at 2.0 the label sits above the value', async () => {
    await draw(2);
    expect(screen.queryAllByTestId('profile-row-stacked').length).toBeGreaterThan(0);
  });
  it('at 1.3 the label and value share a line', async () => {
    await draw(1.3);
    expect(screen.queryAllByTestId('profile-row-stacked', hidden)).toHaveLength(0);
  });
});

describe('Profile WH-505: isolated delete account section and key-value colours', () => {
  it('places Delete my account in profile-section-delete outside settings-section-account as a secondary negative button with subtitle below', async () => {
    await draw();
    const t = getTokens('orange', 'light');
    const accountSection = screen.getByTestId('settings-section-account');
    const deleteSection = screen.getByTestId('profile-section-delete');

    expect(within(accountSection).getByTestId('account-sign-out')).toBeOnTheScreen();
    expect(within(accountSection).queryByTestId('account-delete')).not.toBeOnTheScreen();

    const deleteButton = within(deleteSection).getByTestId('account-delete');
    expect(deleteButton).toBeOnTheScreen();
    expect(within(deleteSection).getByText(tr('settings.account.deleteAccountSubtitle'))).toBeOnTheScreen();

    // Secondary + negative button styling: transparent fill, negative border, negative label text.
    expect(StyleSheet.flatten(deleteButton.props.style)).toMatchObject({
      backgroundColor: 'transparent',
      borderWidth: 1,
      borderColor: t.status.negative.border,
    });
    const labelText = within(deleteButton).getByText(tr('settings.account.deleteAccount'));
    expect(StyleSheet.flatten(labelText.props.style)).toMatchObject({ color: t.status.negative.text });
  });

  it('preserves checking loading state and tap handling on the isolated delete button', async () => {
    let resolveAdmins!: (value: unknown) => void;
    jest.mocked(adminUserService.getUsersList).mockImplementation(
      () => new Promise(resolve => { resolveAdmins = resolve; }) as never
    );

    await draw();
    await user.press(screen.getByTestId('account-delete'));

    const deleteSection = screen.getByTestId('profile-section-delete');
    expect(within(deleteSection).getByText(tr('common.checking'))).toBeOnTheScreen();
    expect(screen.getByTestId('account-delete').props.accessibilityState).toMatchObject({ busy: true, disabled: true });

    await act(async () => {
      resolveAdmins({
        success: true,
        data: { users: [{ id: 'a1' }, { id: 'a2' }], pagination: { has_more: false } },
      });
    });

    expect(await screen.findByText(tr('settings.deleteAccount.warningTitle'))).toBeOnTheScreen();
  });

  it.each(['light', 'dark'] as const)('uses text.secondary for keyValueLabel and text.primary for keyValueValue in %s theme', async (preference) => {
    mockState = {
      ...mockState,
      theme: { preference, brand: 'orange', language: 'en' },
    };
    const t = getTokens('orange', preference);

    await draw();
    const mobileLabel = screen.getByText('Mobile number');
    const mobileValue = screen.getByText('+91 90000 00001');
    expect(StyleSheet.flatten(mobileLabel.props.style)).toMatchObject({ color: t.text.secondary });
    expect(StyleSheet.flatten(mobileValue.props.style)).toMatchObject({ color: t.text.primary });

    // Large-text stacked layout keeps the same label/value colours.
    await screen.unmount();
    await draw(2);
    expect(screen.getByTestId('profile-row-stacked')).toBeOnTheScreen();
    expect(StyleSheet.flatten(screen.getByText('Mobile number').props.style)).toMatchObject({ color: t.text.secondary });
    expect(StyleSheet.flatten(screen.getByText('+91 90000 00001').props.style)).toMatchObject({ color: t.text.primary });
  });
});

describe('Profile header title (WH-535)', () => {
  it('shows the whole Gujarati title, two lines allowed, in the width between Back and its mirror', async () => {
    setLanguage('gu');
    await draw();
    const title = expectTwoLineTitle('પ્રોફાઇલ અને એકાઉન્ટ');
    expect(title).toHaveTextContent('પ્રોફાઇલ અને એકાઉન્ટ');
  });

  it('keeps the English title on the same rule', async () => {
    await draw();
    expectTwoLineTitle('Profile and account');
  });
});
