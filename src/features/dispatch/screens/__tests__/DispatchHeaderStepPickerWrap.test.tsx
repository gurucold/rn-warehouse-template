/**
 * The chosen Customer and Supervisor on Dispatch step 1 wrap in their boxes and are never cut to one line (WH-564);
 * the placeholders keep their wording.
 */
import React from 'react';

import { render, screen } from '@testing-library/react-native';
import { DispatchHeaderStep } from '../DispatchHeaderStep';
import { setLanguage } from '@/i18n';

const mockForm: Record<string, unknown> = {};
const reset = (over: Record<string, unknown> = {}) => {
  Object.keys(mockForm).forEach(key => delete mockForm[key]);
  Object.assign(mockForm, {
    header: { ...require('@/types/dispatch.types').createEmptyDispatchHeader(), disp_no: '', disp_date: '2026-10-28' },
    images: [],
    validationErrors: {},
    isGeneratingNumber: false,
    isCreateMode: true,
    invoicedNumber: null,
    numberHint: null,
    numberReason: null,
    updateHeaderField: jest.fn(),
    updateHeaderFields: jest.fn(),
    handleDispNoChange: jest.fn(),
    clearFieldValidationError: jest.fn(),
    navigateToStep: jest.fn(),
    resetFormState: jest.fn(),
    validateCurrentStep: jest.fn(),
  }, over);
};
jest.mock('@/hooks/useDispatchForm', () => ({ useDispatchForm: () => mockForm }));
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
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({ KeyboardAwareScrollView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/CustomerSearchBottomSheet', () => ({ CustomerSearchBottomSheet: () => null }));
jest.mock('@/features/grn/components/SupervisorBottomSheet', () => ({ SupervisorBottomSheet: () => null }));
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/WizardBottomBar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/services/vehicle-suggestion-service', () => ({ getTopVehicleSuggestion: jest.fn() }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }), addEventListener: () => () => undefined },
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const LONG_CUSTOMER = 'Example Cold Chain Distribution and Trading Company Private Limited';
const LONG_SUPERVISOR = 'Example Senior Warehouse Supervisor Of The Night Shift';

beforeEach(() => { setLanguage('en'); reset(); });

it('shows the chosen customer and supervisor with no line limit', async () => {
  reset({
    header: {
      ...require('@/types/dispatch.types').createEmptyDispatchHeader(),
      disp_date: '2026-10-28',
      customer_name: LONG_CUSTOMER,
      supervisor_name: LONG_SUPERVISOR,
    },
  });
  await render(<DispatchHeaderStep mode="create" />);
  expect(screen.getByText(LONG_CUSTOMER).props.numberOfLines).toBeUndefined();
  expect(screen.getByText(LONG_SUPERVISOR).props.numberOfLines).toBeUndefined();
});

it('keeps the placeholder wording of both pickers, also with no line limit', async () => {
  await render(<DispatchHeaderStep mode="create" />);
  expect(screen.getByRole('button', { name: 'Choose customer' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Choose supervisor' })).toBeOnTheScreen();
  expect(screen.getByText('Choose customer').props.numberOfLines).toBeUndefined();
  expect(screen.getByText('Choose supervisor').props.numberOfLines).toBeUndefined();
});
