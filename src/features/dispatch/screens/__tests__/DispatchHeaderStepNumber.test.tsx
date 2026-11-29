/** The dispatch number box holds the 20 characters the column does (WS-8, backend migration 127), where it held 8. */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { DispatchHeaderStep } from '../DispatchHeaderStep';
import { DOCUMENT_NUMBER_MAX_LENGTH } from '@/constants/documentNumber';

jest.mock('@/hooks/useDispatchForm', () => ({
  useDispatchForm: () => ({
    header: { ...require('@/types/dispatch.types').createEmptyDispatchHeader(), disp_no: 'D/26-27/0001', disp_date: '2026-10-28' },
    images: [],
    validationErrors: {},
    isGeneratingNumber: false,
    isCreateMode: true,
    invoicedNumber: null,
    updateHeaderField: jest.fn(),
    updateHeaderFields: jest.fn(),
    handleDispNoChange: jest.fn(),
    clearFieldValidationError: jest.fn(),
    navigateToStep: jest.fn(),
    resetFormState: jest.fn(),
    validateCurrentStep: jest.fn(),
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

it('lets a number of 20 characters be typed', async () => {
  await render(<DispatchHeaderStep mode="create" />);
  await userEvent.setup({ delay: 0 }).press(screen.getByTestId('dispatch-header-number-button'));
  const box = screen.getByLabelText('Dispatch number');
  expect(box).toHaveProp('maxLength', DOCUMENT_NUMBER_MAX_LENGTH);
  expect(box).toHaveProp('maxLength', 20);
});
