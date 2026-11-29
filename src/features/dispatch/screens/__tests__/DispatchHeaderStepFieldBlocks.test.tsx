/**
 * WH-228: Dispatch step 1. Dispatch number (box and error), Vehicle registration (box and error) and Notes (field
 * and count) each sit in a view marked FIELD_BLOCK_ID that holds the group's message.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { DispatchHeaderStep } from '../DispatchHeaderStep';
import { t as tr } from '@/i18n';
import { blockOf, inputsIn, wordsIn } from '@/tests/helpers/fieldBlock';

const mockForm: Record<string, unknown> = {};
const reset = (over: Record<string, unknown> = {}) => {
  Object.keys(mockForm).forEach((key) => delete mockForm[key]);
  Object.assign(mockForm, {
    header: { ...require('@/types/dispatch.types').createEmptyDispatchHeader(), disp_no: 'D/26-27/0001', disp_date: '2026-10-28', note: 'abc' },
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
  }, over);
};
jest.mock('@/hooks/useDispatchForm', () => ({ useDispatchForm: () => mockForm }));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => ({}),
  useFocusEffect: jest.fn(),
  useNavigation: () => ({ addListener: jest.fn(() => () => {}) }),
}));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({ KeyboardAwareScrollView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/CustomerSearchBottomSheet', () => ({ CustomerSearchBottomSheet: () => null }));
jest.mock('@/features/grn/components/SupervisorBottomSheet', () => ({ SupervisorBottomSheet: () => null }));
jest.mock('@/components/DispatchStepIndicator', () => ({ DispatchStepIndicator: () => null, dispatchSteps: () => [] }));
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

const mount = async () => { await render(<DispatchHeaderStep mode="create" />); };
const input = (label: string) => screen.getByLabelText(label);
beforeEach(() => reset());

describe('Dispatch step 1 field blocks', () => {
  it('Dispatch number: a refused number opens the header dialog with the box and its error (not a step-1 field block)', async () => {
    reset({ validationErrors: { disp_no: 'Dispatch number is required' } });
    await mount();
    expect(input('Dispatch number')).toBeOnTheScreen();
    expect(blockOf(input('Dispatch number'))).toBeNull();
    expect(screen.getByText('Dispatch number is required')).toBeOnTheScreen();
  });

  it('Vehicle registration: the block holds the box and its error, and no other field', async () => {
    reset({ validationErrors: { registration: 'Vehicle registration is required' } });
    await mount();
    const block = blockOf(input(tr('dispatch.form.vehicleRegistration')));
    expect(block).not.toBeNull();
    expect(inputsIn(block!)).toBe(1);
    expect(wordsIn(block!)).toContain('Vehicle registration is required');
  });

  it('Notes: the block holds the field and its count', async () => {
    await mount();
    const block = blockOf(input(tr('common.notes')));
    expect(block).not.toBeNull();
    expect(inputsIn(block!)).toBe(1);
    expect(wordsIn(block!).join(' ')).toMatch(/3\/\d+/);
  });
});
