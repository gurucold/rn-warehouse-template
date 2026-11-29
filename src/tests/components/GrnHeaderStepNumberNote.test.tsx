/**
 * The number box of a new GRN follows the facility's numbering rule (WS-8, backend migration 127): its placeholder is the
 * rule's pattern, and an empty box says what to do when the rule offered no number.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { GrnHeaderStep } from '@/features/grn/screens/GrnHeaderStep';
import { setLanguage } from '@/i18n';

const mockForm: Record<string, unknown> = {};
const reset = (over: Record<string, unknown> = {}) => {
  Object.keys(mockForm).forEach(key => delete mockForm[key]);
  Object.assign(mockForm, {
    header: { gr_no: '', date: '2026-09-30T00:00:00Z' },
    isGeneratingNumber: false,
    isCreateMode: true,
    validationErrors: {},
    numberHint: null,
    numberReason: null,
    handleGrNoChange: jest.fn(),
    updateHeaderField: jest.fn(),
    updateHeaderFields: jest.fn(),
    navigateToStep: jest.fn(),
    resetFormState: jest.fn(),
  }, over);
};

jest.mock('@/hooks', () => ({ useGRNForm: () => mockForm }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1' } }, grnForm: { items: [] } }),
}));
jest.mock('expo-router', () => ({ router: { replace: jest.fn() }, useLocalSearchParams: () => ({}) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock'));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({ KeyboardAwareScrollView: 'ScrollView' }));
jest.mock('@/components/CustomerSearchBottomSheet', () => ({
  CustomerSearchBottomSheet: require('react').forwardRef(() => null),
}));
jest.mock('@/features/grn/components/SupervisorBottomSheet', () => ({ SupervisorBottomSheet: () => null }));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/hooks/useFirstStepBack', () => ({ useFirstStepBack: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/components/GhostTextInput', () => ({ GhostTextInput: require('react').forwardRef(() => null) }));
jest.mock('@/services/vehicle-suggestion-service', () => ({ getTopVehicleSuggestion: jest.fn() }));


const mount = async () => { await render(<GrnHeaderStep mode="create" />); };
const box = () => screen.getByLabelText('GRN number');
const noteTexts = () => [
  screen.queryByText('No GRN number is offered. Type the GRN number.'),
  screen.queryByText('All numbers of this series are used. Type a number, or ask an administrator to change the numbering.'),
].filter(Boolean);

beforeEach(() => { setLanguage('en'); reset(); });

it('shows the pattern of the rule as the placeholder', async () => {
  reset({ numberHint: 'GRN/26-27/####' });
  await mount();
  expect(box()).toHaveProp('placeholder', 'GRN/26-27/####');
});

it('keeps the box\'s own placeholder where the server gave no pattern (older backend)', async () => {
  await mount();
  expect(box()).toHaveProp('placeholder', 'GRN####');
  expect(noteTexts()).toEqual([]);
});

it('shows no pattern and says to type the number when the rule is typed by hand', async () => {
  reset({ numberReason: 'TYPE_IT' });
  await mount();
  expect(box()).toHaveProp('placeholder', '');
  expect(screen.getByText('No GRN number is offered. Type the GRN number.')).toBeOnTheScreen();
});

it('says to ask an administrator when the series has no number left', async () => {
  reset({ numberReason: 'SERIES_FULL', numberHint: 'A####' });
  await mount();
  expect(box()).toHaveProp('placeholder', 'A####');
  expect(screen.getByText('All numbers of this series are used. Type a number, or ask an administrator to change the numbering.')).toBeOnTheScreen();
});

it('says nothing once a number is in the box, while one is being fetched, or when the number is wrong', async () => {
  reset({ numberReason: 'TYPE_IT', header: { gr_no: '14/B/2027', date: '2026-09-30T00:00:00Z' } });
  await mount();
  await userEvent.setup({ delay: 0 }).press(screen.getByTestId('grn-header-number'));
  expect(noteTexts()).toEqual([]);
  await screen.unmount();
  reset({ numberReason: 'TYPE_IT', isGeneratingNumber: true });
  await mount();
  expect(noteTexts()).toEqual([]);
  await screen.unmount();
  reset({ numberReason: 'TYPE_IT', validationErrors: { gr_no: 'GRN number is required' } });
  await mount();
  expect(noteTexts()).toEqual([]);
  expect(screen.getByText('GRN number is required')).toBeOnTheScreen();
});

it('says it in Gujarati too', async () => {
  setLanguage('gu');
  reset({ numberReason: 'SERIES_FULL' });
  await mount();
  expect(screen.getByText(/એડમિનને નંબરિંગ બદલવા કહો/)).toBeOnTheScreen();
});

it('stops the number box at the twenty characters the column holds', async () => {
  await mount();
  expect(box()).toHaveProp('maxLength', 20);
});
