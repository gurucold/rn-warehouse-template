/**
 * "Lot details" on the dispatch items step (phone review 2026-10-14, UX-06).
 *
 * The weight a lot stores is the weight of one bag. The card printed it as
 * "Weight 50 kg", which reads like the weight of the lot, and "Weight 0 kg"
 * for a lot without one. It now reads "Weight 50 kg each", and the row is
 * left out when the lot has no weight.
 */
import React from 'react';
import { act, render, screen } from '@testing-library/react-native';
import { getGRNDetailByNumber } from '@/features/dispatch/services/grnDetailService';
import { setLanguage } from '@/i18n';
import { DispatchItemsStep } from '../DispatchItemsStep';

const CUSTOMER = '22222222-3333-4444-8555-666666666666';
const GRN = '11111111-2222-4333-8444-555555555555';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('@/hooks/useDispatchForm', () => {
  const form = {
    header: { disp_no: 'DD0001', customer_id: '22222222-3333-4444-8555-666666666666', customer_name: 'Example Traders' },
    items: [],
    images: [],
    validationErrors: {},
    isCreateMode: true,
    addFormItems: jest.fn(),
    updateFormItem: jest.fn(),
    removeFormItem: jest.fn(),
    navigateToStep: jest.fn(),
    resetFormState: jest.fn(),
  };
  return { useDispatchForm: () => form };
});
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

/** Mounts the step and picks a lot with this weight in ChooseGoodsSheet. */
const chooseLot = async (weight: number | null) => {
  await render(<DispatchItemsStep mode="create" />);
  await act(async () => {
    mockSelectGoods!(
      { id: GRN, gr_no: 'G0311', date: '2026-10-01', customer_id: CUSTOMER, customer_name: 'Example Traders' },
      { id: 'lot-1', item_id: 'potato', item_name: 'Example Potatoes', quantity: 100, stock: 40, package_mark: 'M1', rack: 'R1', weight },
    );
  });
};

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  mockSelectGoods = undefined;
  setLanguage('en');
  jest.restoreAllMocks();
});

it('shows "50 kg" on screen and speaks "50 kg each"', async () => {
  await chooseLot(50);

  for (const text of ['40 in stock', 'All 40', 'M1', 'R1', '50 kg']) {
    expect(screen.getByText(text)).toBeOnTheScreen();
  }
  expect(screen.queryByText('50 kg each')).not.toBeOnTheScreen();
  expect(screen.getByTestId('dispatch-items-lot-details').props.accessibilityLabel).toBe('Package mark M1, Rack R1, 50 kg each');
});

it('reads ૫૦ કિલો and speaks દરેક ૫૦ કિલો in Gujarati', async () => {
  setLanguage('gu');
  await chooseLot(50);

  expect(screen.getByText('૫૦ કિલો')).toBeOnTheScreen();
  expect(screen.getByTestId('dispatch-items-lot-details').props.accessibilityLabel).toContain('દરેક ૫૦ કિલો');
});

it.each([[0], [null]])('leaves the weight out for a lot without a weight (%s)', async (weight) => {
  await chooseLot(weight);

  for (const text of ['40 in stock', 'All 40', 'M1', 'R1']) {
    expect(screen.getByText(text)).toBeOnTheScreen();
  }
  expect(screen.queryByText(/kg|weight/i)).not.toBeOnTheScreen();
  expect(screen.getByTestId('dispatch-items-lot-details').props.accessibilityLabel).toBe('Package mark M1, Rack R1');
});
