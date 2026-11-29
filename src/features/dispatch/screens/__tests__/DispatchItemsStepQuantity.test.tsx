/**
 * The "bags to dispatch" field of the dispatch items step.
 *
 * RF-13: what counts as a whole number is tested with the parser
 * (dispatchQuantityInput.test.ts). This is the field itself: wiring it back
 * to parseInt, which turns "12.5" into 12 without a word, left every test green.
 */
import React from 'react';
import { act, render, screen } from '@testing-library/react-native';
import { DispatchItemsStep } from '../DispatchItemsStep';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('@/hooks/useDispatchForm', () => ({
  useDispatchForm: () => ({
    header: { disp_no: 'DD0001', customer_id: 'c1', customer_name: 'Example Traders' },
    items: [],
    images: [],
    validationErrors: {},
    isCreateMode: true,
    addFormItems: jest.fn(),
    updateFormItem: jest.fn(),
    removeFormItem: jest.fn(),
    navigateToStep: jest.fn(),
    resetFormState: jest.fn(),
  }),
}));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => ({}),
  useFocusEffect: jest.fn(),
}));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }), addEventListener: () => () => undefined },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-keyboard-aware-scroll-view', () => ({ KeyboardAwareScrollView: 'KeyboardAwareScrollView' }));
jest.mock('@/components/ConfirmDialog', () => ({ ConfirmDialog: 'ConfirmDialog' }));
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: 'SwipeableFormStep' }));
jest.mock('@/components/DispatchStepIndicator', () => ({ DispatchStepIndicator: () => null, dispatchSteps: () => [] }));
let mockSelectGoods: ((grn: unknown, lot: unknown) => void) | undefined;
jest.mock('@/features/dispatch/components/ChooseGoodsSheet', () => ({
  ChooseGoodsSheet: (props: { onSelect: typeof mockSelectGoods }) => {
    mockSelectGoods = props.onSelect;
    return null;
  },
}));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailByNumber: jest.fn() }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));

const bags = () => screen.getByLabelText('Bags to dispatch');
const type = async (text: string) => {
  await act(async () => { bags().props.onChangeText(text); });
};

beforeEach(async () => {
  mockSelectGoods = undefined;
  await render(<DispatchItemsStep mode="create" />);
  await act(async () => {
    mockSelectGoods!(
      { id: 'grn-1', gr_no: 'G0001', date: '2026-10-01', customer_id: 'c1', customer_name: 'Example Traders' },
      { id: 'lot-1', item_id: 'i1', item_name: 'Example Potatoes', quantity: 50, stock: 30, package_mark: 'M1', packaging: 'bags', rack: 'R1', weight: 50 },
    );
  });
});

it('keeps "12.5" in the field as typed and says a whole number is needed; it does not become 12', async () => {
  await type('12.5');

  expect(bags()).toHaveDisplayValue('12.5');
  expect(screen.getByText('Quantity must be a whole number')).toBeOnTheScreen();
});

it('takes a whole number, and the message goes when the text is corrected', async () => {
  await type('12.5');
  await type('12');

  expect(bags()).toHaveDisplayValue('12');
  expect(screen.queryByText('Quantity must be a whole number')).not.toBeOnTheScreen();
});

it('names the empty field by the lot\'s packaging (bags when no lot says otherwise)', () => {
  expect(screen.getByPlaceholderText('Bags')).toBe(bags());
});
