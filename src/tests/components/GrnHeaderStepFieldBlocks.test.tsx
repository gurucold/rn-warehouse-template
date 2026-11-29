/**
 * WH-228: the wizard bar keeps a field's declared block above itself. GRN step 1: GRN number, Vehicle registration
 * and Notes each sit in a view marked FIELD_BLOCK_ID that also holds the messages under the field. If a marker
 * disappears the reveal falls back to the bare input and these tests fail.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { GrnHeaderStep } from '@/features/grn/screens/GrnHeaderStep';
import { setLanguage, t as tr } from '@/i18n';
import { blockOf, inputsIn, wordsIn } from '@/tests/helpers/fieldBlock';

const mockForm: Record<string, unknown> = {};
const reset = (over: Record<string, unknown> = {}) => {
  Object.keys(mockForm).forEach(key => delete mockForm[key]);
  Object.assign(mockForm, {
    header: { gr_no: '', date: '2026-09-30T00:00:00Z', registration: '', note: '', leon: false },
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
jest.mock('@/components/GRNStepIndicator', () => ({ GRNStepIndicator: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
// The vehicle box as a plain text input, so the focused input and its ancestors can be read.
jest.mock('@/components/GhostTextInput', () => ({
  GhostTextInput: require('react').forwardRef((props: { value: string }, ref: React.Ref<unknown>) => {
    const { TextInput: Input } = require('react-native');
    return <Input ref={ref} accessibilityLabel="Vehicle registration box" value={props.value} />;
  }),
}));
jest.mock('@/services/vehicle-suggestion-service', () => ({ getTopVehicleSuggestion: jest.fn() }));

const mount = async () => { await render(<GrnHeaderStep mode="create" />); };
const input = (label: string) => screen.getByLabelText(label);
const showOptional = async () => {
  await userEvent.press(screen.getByRole('button', { name: tr('grn.header.showOptional') }));
};

beforeEach(() => { setLanguage('en'); reset(); });

describe('GRN step 1 field blocks', () => {
  it('has no GRN number or Date fields on step 1 (moved to the header, WH-447)', async () => {
    reset({ numberReason: 'TYPE_IT', validationErrors: { gr_no: 'GRN number is required' } });
    await mount();
    expect(screen.queryByPlaceholderText('GRN####')).not.toBeOnTheScreen();
    expect(screen.queryByText('Type the GRN number.')).not.toBeOnTheScreen();
    expect(screen.queryByText(/^Date/)).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Select date/i })).not.toBeOnTheScreen();
    // Step 1 starts at Basic Information -> Sender / Customer; Vehicle registration is in its own block.
    expect(screen.getByText('Sender *')).toBeOnTheScreen();
    expect(screen.getByText('Customer *')).toBeOnTheScreen();

    await screen.unmount();
    reset({ isCreateMode: false, header: { gr_no: 'GRN0001', date: '2026-09-30T00:00:00Z', registration: '', note: '', leon: false } });
    await mount();
    expect(screen.queryByText(tr('grn.refusal.numberLocked'))).not.toBeOnTheScreen();
  });

  it('Vehicle registration: the input has a marked block of its own, apart from the other fields', async () => {
    await mount();
    const block = blockOf(input('Vehicle registration box'));
    expect(block).not.toBeNull();
    expect(inputsIn(block!)).toBe(1);
  });

  it('Notes: the block holds the field and its count', async () => {
    reset({ header: { gr_no: '', date: '2026-09-30T00:00:00Z', registration: '', note: 'abc', leon: false } });
    await mount();
    await showOptional();
    const block = blockOf(input(tr('common.notes')));
    expect(block).not.toBeNull();
    expect(inputsIn(block!)).toBe(1);
    expect(wordsIn(block!).join(' ')).toMatch(/3\/280/);
  });

  it('the two step-1 blocks are two different views', async () => {
    await mount();
    await showOptional();
    const blocks = [input('Vehicle registration box'), input(tr('common.notes'))].map(blockOf);
    expect(blocks.every((b) => b !== null)).toBe(true);
    expect(new Set(blocks).size).toBe(2);
  });
});
