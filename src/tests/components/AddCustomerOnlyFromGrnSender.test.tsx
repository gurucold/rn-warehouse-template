/**
 * WH-642, WH-644: "Add new customer" is for the GRN's Select sender and Select customer. The Dispatch and Orders customer searches, on their real
 * screens with the real sheet, keep the no-match message alone, for an administrator too.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { DispatchHeaderStep } from '@/features/dispatch/screens/DispatchHeaderStep';
import OrderFlashList from '@/components/lists/OrderFlashList';
import { setLanguage } from '@/i18n';

const mockState = { theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'admin', name: 'Asha Fictional' } } };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('@/hooks/useDispatchForm', () => ({
  useDispatchForm: () => ({
    header: { ...require('@/types/dispatch.types').createEmptyDispatchHeader(), disp_no: 'D0001', disp_date: '2026-10-28' },
    images: [], validationErrors: {}, isGeneratingNumber: false, isCreateMode: true, invoicedNumber: null, numberHint: null, numberReason: null,
    updateHeaderField: jest.fn(), updateHeaderFields: jest.fn(), handleDispNoChange: jest.fn(), clearFieldValidationError: jest.fn(),
    navigateToStep: jest.fn(), resetFormState: jest.fn(), validateCurrentStep: jest.fn(),
  }),
}));
jest.mock('expo-router', () => {
  const mockRouter = { replace: jest.fn(), back: jest.fn(), push: jest.fn() };
  return {
    router: mockRouter,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => ({}),
    useFocusEffect: jest.fn(),
    useNavigation: () => ({ addListener: jest.fn(() => () => {}) }),
  };
});
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({ KeyboardAwareScrollView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock'));
jest.mock('@/features/grn/components/SupervisorBottomSheet', () => ({ SupervisorBottomSheet: () => null }));
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/WizardBottomBar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/services/vehicle-suggestion-service', () => ({ getTopVehicleSuggestion: jest.fn() }));
jest.mock('@shopify/flash-list', () => ({ FlashList: 'FlashList' }));
jest.mock('react-native-paper', () => Object.fromEntries(
  ['ActivityIndicator', 'Badge', 'IconButton', 'Portal', 'Snackbar', 'Surface'].map(name => [name, name])
));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true }) }));
jest.mock('@/hooks/useOrderLiveUpdates', () => ({ useOrderLiveUpdates: () => {} }));
jest.mock('@/config/sessionLifecycle', () => ({ getSessionGeneration: () => 1, onSessionChange: () => () => undefined }));
jest.mock('@/features/filters/configs', () => ({ ORDER_FILTERS: { listKey: 'order-list' } }));
jest.mock('@/features/filters/components/FilteredListHeader', () => ({ FilteredListHeader: () => null, filteredEmptyProps: () => ({ activeFilterCount: 0 }) }));
jest.mock('@/features/filters/useListFilters', () => ({ useListFilters: () => ({ request: {}, values: {} }) }));
jest.mock('@/components/skeletons', () => ({ ListSkeleton: () => null }));
jest.mock('@/components/list-items', () => ({ MemoizedOrderItem: () => null }));
jest.mock('@/services/order-service', () => ({
  OrderService: { getOrdersList: jest.fn(() => Promise.resolve({ success: true, message: '', data: [], metadata: { has_more: false } })) },
}));
jest.mock('@/services/search-service', () => ({ searchService: { searchCustomersOrThrow: jest.fn(() => Promise.resolve([])) } }));
jest.mock('@/services/recent-customers-service', () => ({
  RecentCustomersService: { getRecentCustomers: jest.fn(() => Promise.resolve([])), addRecentCustomer: jest.fn() },
}));
// The native sheet as a box that is always drawn; only the one searched in shows "No customers match".
jest.mock('@gorhom/bottom-sheet', () => {
  const R = require('react');
  const sheet = R.forwardRef((props: { children?: React.ReactNode }, ref: unknown) => {
    R.useImperativeHandle(ref, () => ({ expand: jest.fn(), close: jest.fn(), forceClose: jest.fn(), snapToIndex: jest.fn() }));
    return R.createElement(R.Fragment, null, props.children);
  });
  return {
    __esModule: true,
    default: sheet,
    BottomSheetModal: sheet,
    BottomSheetView: 'BottomSheetView',
    BottomSheetScrollView: 'BottomSheetScrollView',
    BottomSheetBackdrop: 'BottomSheetBackdrop',
    BottomSheetTextInput: require('react-native').TextInput,
    BottomSheetFlatList: ({ data, ListEmptyComponent }: { data: unknown[]; ListEmptyComponent?: React.ReactElement }) =>
      (data.length ? null : ListEmptyComponent ?? null),
  };
});

const searchForZeta = async () => {
  await userEvent.setup({ delay: 0 }).paste(screen.getByLabelText('Search customers'), 'Zeta');
  expect(await screen.findByText('No customers match "Zeta"')).toBeOnTheScreen();
};
const noButton = () => expect(screen.queryByRole('button', { name: 'Add new customer' })).not.toBeOnTheScreen();

beforeEach(() => { setLanguage('en'); });

it('Dispatch: no button in its customer search', async () => {
  await render(<DispatchHeaderStep mode="create" />);
  await searchForZeta();
  noButton();
});

it('Orders: no button in its customer search', async () => {
  await render(<OrderFlashList />);
  await searchForZeta();
  noButton();
});
