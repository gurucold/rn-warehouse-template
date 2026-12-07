/**
 * WH-222: on a server with the State picker, the keyboard's Next on City opens "Choose state", and choosing a row (also
 * "No state") puts the cursor in Pincode. A sheet opened by a tap, or closed without a choice, does not move the cursor.
 * The real form, picker, sheet and search run; only the native bottom-sheet module is replaced by a stand-in whose
 * `dismiss` ends the sheet as the native one does (it calls the modal's `onDismiss`).
 */
import React from 'react';
import { TextInput } from 'react-native';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { customerService } from '@/services/customer-service';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'admin' } } }),
}));
jest.mock('react-redux', () => ({ useStore: jest.fn(), useSelector: jest.fn(), useDispatch: () => jest.fn() }));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() },
  Stack: { Screen: () => null },
  useIsFocused: () => true,
  useLocalSearchParams: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({
  KeyboardAwareScrollView: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/hooks/useLeaveGuard', () => ({ useLeaveGuard: () => ({ leaveWithoutAsking: (go: () => void) => go() }) }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/services/customer-service', () => ({
  customerService: {
    getCustomerById: jest.fn(),
    updateCustomer: jest.fn(),
    createCustomer: jest.fn(),
    searchCustomers: jest.fn(),
    inactivateCustomer: jest.fn(),
    restoreCustomer: jest.fn(),
  },
}));
jest.mock('@/config/backendFeatures', () => ({
  ...jest.requireActual('@/config/backendFeatures'),
  backendHasFeature: () => true,
}));
jest.mock('@gorhom/bottom-sheet', () => {
  const R = require('react');
  const { TextInput: RNTextInput } = require('react-native');
  const modal = R.forwardRef((props: { children?: React.ReactNode; onDismiss?: () => void; onChange?: (index: number) => void }, ref: unknown) => {
    R.useImperativeHandle(ref, () => ({ present: jest.fn(), dismiss: () => { props.onChange?.(-1); props.onDismiss?.(); } }));
    return R.createElement(R.Fragment, null, props.children);
  });
  const list = (props: any) =>
    R.createElement(
      'BottomSheetFlatList',
      null,
      ...props.data.map((item: unknown, index: number) =>
        R.createElement(R.Fragment, { key: props.keyExtractor(item) }, props.renderItem({ item, index })),
      ),
    );
  return {
    __esModule: true,
    BottomSheetModal: modal,
    BottomSheetView: 'BottomSheetView',
    BottomSheetBackdrop: 'BottomSheetBackdrop',
    BottomSheetTextInput: RNTextInput,
    BottomSheetFlatList: list,
  };
});
import CustomerFormRoute from '../../../app/customer-form';

const user = userEvent.setup({ delay: 0 });
let focused: string[] = [];
let focusSpy: jest.SpyInstance;

const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
};
const mount = async () => {
  await render(<CustomerFormRoute />);
  await settle();
};
/** Types nothing in City and presses the keyboard's Next there. */
const nextOnCity = async () => {
  await user.type(screen.getByLabelText('City'), '', { submitEditing: true });
  await settle();
};
const sheetOpen = () => screen.queryByPlaceholderText('Search states') !== null;
const pickRow = async (id: string) => {
  await user.press(screen.getByTestId(`customer-state-sheet-${id}`));
  await settle();
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(customerService.searchCustomers).mockResolvedValue([]);
  focused = [];
  focusSpy = jest.spyOn(TextInput.prototype, 'focus').mockImplementation(function (this: { props: { accessibilityLabel?: string } }) {
    focused.push(String(this.props.accessibilityLabel));
  });
});
afterEach(() => focusSpy.mockRestore());

describe('City, Next, and the State picker (WH-222)', () => {
  it('opens "Choose a state" on City\'s Next, and leaves the cursor where it is until a row is chosen', async () => {
    await mount();
    expect(sheetOpen()).toBe(false);
    await nextOnCity();
    expect(sheetOpen()).toBe(true);
    expect(screen.getByRole('header', { name: 'Choose a state' })).toBeOnTheScreen();
    expect(focused).not.toContain('Pincode');
  });

  it('puts the cursor in Pincode when a state is chosen in that sheet', async () => {
    await mount();
    await nextOnCity();
    await pickRow('Gujarat');
    expect(sheetOpen()).toBe(false);
    expect(screen.getByRole('button', { name: 'State, Gujarat' })).toBeOnTheScreen();
    expect(focused).toContain('Pincode');
  });

  it('puts the cursor in Pincode also when "No state" is chosen', async () => {
    await mount();
    await nextOnCity();
    await pickRow('');
    expect(sheetOpen()).toBe(false);
    expect(focused).toContain('Pincode');
  });

  it('does not move the cursor when the sheet opened by Next is closed without a choice', async () => {
    await mount();
    await nextOnCity();
    await user.press(screen.getByRole('button', { name: 'Close' }));
    await settle();
    expect(sheetOpen()).toBe(false);
    expect(focused).not.toContain('Pincode');
  });

  it('does not move the cursor when a state is chosen in a sheet opened by a tap', async () => {
    await mount();
    await user.press(screen.getByTestId('customer-state-picker'));
    await settle();
    expect(sheetOpen()).toBe(true);
    await pickRow('Gujarat');
    expect(focused).not.toContain('Pincode');
  });

  it('treats a tap after a Next-opened sheet that was closed as a tap: a pick then goes nowhere', async () => {
    await mount();
    await nextOnCity();
    await user.press(screen.getByRole('button', { name: 'Close' }));
    await settle();
    await user.press(screen.getByTestId('customer-state-picker'));
    await settle();
    await pickRow('Gujarat');
    expect(focused).not.toContain('Pincode');
  });
});
