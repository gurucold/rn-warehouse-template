/**
 * WH-447: GRN number and date in the header (one-row header on steps 1-3 with package-down icon,
 * number & date buttons, step dots; locked number/date alerts & spoken "locked"; offline "Given when sent";
 * auto-opening number dialog in Create; format & used-number validation in dialog; date-error Next alert
 * opening the date picker after OK).
 */
import React from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { configureStore } from '@reduxjs/toolkit';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { GRNStepIndicator } from '@/components/GRNStepIndicator';
import { GrnHeaderStep } from '@/features/grn/screens/GrnHeaderStep';
import { useGrnNumberDate } from '@/features/grn/hooks/useGrnNumberDate';
import { grnSteps } from '@/features/grn/utils/grnStepLabels';
import { checkGrnExists } from '@/features/grn/services/grnFormService';
import { setFormNumberMode, typedNumberUsed } from '@/features/unsent/formNumberMode';
import grnFormReducer, { loadGRNData, resetForm, updateHeader } from '@/store/slices/grnFormSlice';
import themeReducer from '@/store/slices/themeSlice';
import { setLanguage } from '@/i18n';

const mockUseGRNFormOverride: { current: Record<string, unknown> | null } = { current: null };
jest.mock('react-redux', () => ({ useStore: () => mockStore }));
jest.mock('@/hooks', () => ({
  useGRNForm: (opts: unknown) =>
    mockUseGRNFormOverride.current ?? jest.requireActual<typeof import('@/hooks/useGRNForm')>('@/hooks/useGRNForm').useGRNForm(opts as never),
}));

const makeStore = () =>
  configureStore({
    reducer: {
      grnForm: grnFormReducer,
      theme: themeReducer,
      auth: () => ({ userProfile: { id: '11111111-1111-4111-8111-111111111111', name: 'Demo', role: 'admin' } }),
    },
    middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }),
  });
let mockStore = makeStore();

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockStore.dispatch,
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockStore.getState()),
}));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => ({}),
  useFocusEffect: jest.fn(),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => {
  const { Text } = require('react-native');
  return (props: { name: string }) => <Text testID={`icon-${props.name}`}>{props.name}</Text>;
});
jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock'));
let lastDatePickerProps: { visible?: boolean } | null = null;
jest.mock('react-native-paper-dates', () => ({
  DatePickerModal: (props: { visible?: boolean }) => {
    lastDatePickerProps = props;
    const { View } = require('react-native');
    return props.visible ? <View testID="date-picker-modal" /> : null;
  },
}));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({ KeyboardAwareScrollView: 'ScrollView' }));
jest.mock('@/components/CustomerSearchBottomSheet', () => ({ CustomerSearchBottomSheet: require('react').forwardRef(() => null) }));
jest.mock('@/features/grn/components/SupervisorBottomSheet', () => ({ SupervisorBottomSheet: () => null }));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/hooks/useFirstStepBack', () => ({ useFirstStepBack: jest.fn() }));
jest.mock('@/components/GhostTextInput', () => ({ GhostTextInput: require('react').forwardRef(() => null) }));
jest.mock('@/services/vehicle-suggestion-service', () => ({ getTopVehicleSuggestion: jest.fn() }));
jest.mock('@/features/grn/services/grnFormService', () => ({
  checkGrnExists: jest.fn(async () => ({ exists: false })),
  generateNextGrnNumber: jest.fn(async () => ({ success: true, number: 'A0301' })),
}));
jest.mock('@/features/unsent/formNumberMode', () => {
  const actual = jest.requireActual('@/features/unsent/formNumberMode');
  return {
    ...actual,
    typedNumberUsed: jest.fn(async () => false),
  };
});

const METRICS = { frame: { x: 0, y: 0, width: 392, height: 780 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const Safe = ({ children }: { children: React.ReactNode }) => (
  <SafeAreaProvider initialMetrics={METRICS}>{children}</SafeAreaProvider>
);

const baseForm = (over: Record<string, unknown> = {}) => {
  const emptyHeader = grnFormReducer(undefined, resetForm()).header;
  return {
    header: { ...emptyHeader, gr_no: 'A0301', date: '2026-11-29T00:00:00Z', registration: '', note: '', leon: false },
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
    ...over,
  };
};

function HeaderStepProbe({ step, form, id }: { step: 1 | 2 | 3; form: ReturnType<typeof baseForm>; id?: string }) {
  const control = useGrnNumberDate({ form, id });
  return (
    <GRNStepIndicator
      steps={grnSteps()}
      currentStep={step}
      completedSteps={step === 1 ? [] : step === 2 ? [1] : [1, 2]}
      onCancel={jest.fn()}
      idLine={control.idLine}
      isEditMode={!form.isCreateMode}
    />
  );
}

const user = () => userEvent.setup({ delay: 0 });
let alertSpy: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  setLanguage('en');
  setFormNumberMode('grn', 'online');
  mockUseGRNFormOverride.current = null;
  mockStore = makeStore();
  lastDatePickerProps = null;
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  setLanguage('en');
  setFormNumberMode('grn', 'online');
});

describe('WH-447: GRN number and date in the header', () => {
  // WH-592: the header's badge is the word "GRN" (no package-down icon) and the header reads the number only; the date
  // moved into Step 1's Basic information.
  it.each([1, 2, 3] as const)('step %d renders the one-row header with the GRN word badge, the number button and step dots, and no date/title/step-line/progressbar', async (step) => {
    const form = baseForm();
    await render(<HeaderStepProbe step={step} form={form} />, { wrapper: Safe });

    expect(screen.getByRole('header', { name: 'GRN' })).toBeOnTheScreen();
    expect(screen.getByText('GRN')).toBeOnTheScreen();
    expect(screen.queryByTestId('icon-package-down')).not.toBeOnTheScreen();
    // WH-508: a changeable number ends in the pencil (the mocked icon adds its name to the text, so read the text apart).
    const number = screen.getByTestId('grn-header-number');
    expect(within(number).getByText('A0301')).toBeOnTheScreen();
    expect(within(number).getByTestId('icon-pencil-outline')).toBeOnTheScreen();
    expect(screen.queryByTestId('grn-header-date')).not.toBeOnTheScreen();
    expect(screen.queryByText('29/11/26')).not.toBeOnTheScreen();
    expect(screen.queryByText(/^Step \d+ of 3/)).not.toBeOnTheScreen();
    expect(screen.queryByRole('progressbar', { name: /Step \d+ of 3/ })).not.toBeOnTheScreen();
  });

  it('step 1 has no GRN number field, shows the Date button under Basic information, and then Sender/Customer', async () => {
    mockUseGRNFormOverride.current = baseForm();
    await render(<GrnHeaderStep mode="create" />, { wrapper: Safe });

    expect(screen.queryByLabelText('GRN number')).not.toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'BASIC INFORMATION' })).toBeOnTheScreen();
    const date = screen.getByTestId('grn-header-date');
    expect(date).toBeEnabled();
    expect(within(date).getByText('29/11/26')).toBeOnTheScreen();
    expect(screen.getByText('Sender *')).toBeOnTheScreen();
    expect(screen.getByText('Customer *')).toBeOnTheScreen();
  });

  it('locked number (Edit) in the header and locked date (invoiced) in Basic information show the lock icon, the number says "locked" / "લૉક છે" and opens an alert with hint + OK, the date says why', async () => {
    const header = grnFormReducer(undefined, resetForm()).header;
    mockStore.dispatch(loadGRNData({
      grnId: 'saved-grn-1',
      header: { ...header, gr_no: 'A0301', date: '2026-11-29T00:00:00Z' },
      items: [],
      invoice: { id: 'inv-1', invNo: 'INV-1' },
    }));
    const form = baseForm({
      isCreateMode: false,
      header: { gr_no: 'A0301', date: '2026-11-29T00:00:00Z', registration: '', note: '', leon: false },
    });
    await render(<HeaderStepProbe step={1} form={form} id="saved-grn-1" />, { wrapper: Safe });

    const numberBtn = screen.getByTestId('grn-header-number');
    expect(numberBtn.props.accessibilityLabel).toContain('locked');
    expect(screen.getAllByTestId('icon-lock-outline')).toHaveLength(1);
    // WH-508: a locked part shows the lock and no pencil.
    expect(screen.queryByTestId('icon-pencil-outline')).not.toBeOnTheScreen();

    await user().press(numberBtn);
    expect(alertSpy).toHaveBeenCalledWith(
      'GRN number',
      "The number can't be changed. To correct it, delete this GRN and enter it again.",
      [{ text: 'OK' }]
    );

    await screen.unmount();
    setLanguage('gu');
    await render(<HeaderStepProbe step={1} form={form} id="saved-grn-1" />, { wrapper: Safe });
    expect(screen.getByTestId('grn-header-number').props.accessibilityLabel).toContain('લૉક છે');
    await screen.unmount();
    setLanguage('en');

    // The date of an invoiced GRN (WH-592: in Basic information, not in the header): disabled, with the lock and the reason.
    mockUseGRNFormOverride.current = form;
    await render(<GrnHeaderStep mode="edit" id="saved-grn-1" />, { wrapper: Safe });
    const dateBtn = screen.getByTestId('grn-header-date');
    expect(dateBtn).toBeDisabled();
    expect(within(dateBtn).getByTestId('icon-lock-outline')).toBeOnTheScreen();
    expect(screen.getByText('This GRN is invoiced. Delete or edit the invoice first.')).toBeOnTheScreen();
  });

  it('offline pending mode shows "Given when sent" as plain text without a button', async () => {
    setFormNumberMode('grn', 'pending');
    mockUseGRNFormOverride.current = baseForm({ header: { gr_no: '', date: '2026-11-29T00:00:00Z', registration: '', note: '', leon: false } });
    await render(<GrnHeaderStep mode="create" />, { wrapper: Safe });

    const numberEl = screen.getByTestId('grn-header-number');
    expect(numberEl).toHaveTextContent('Given when sent');
    expect(numberEl.props.accessibilityRole).toBeUndefined();
    expect(screen.queryByRole('dialog')).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('GRN number')).not.toBeOnTheScreen();
  });

  it('auto-opens the number dialog in Create when no number was offered', async () => {
    mockUseGRNFormOverride.current = baseForm({
      header: { gr_no: '', date: '2026-11-29T00:00:00Z', registration: '', note: '', leon: false },
      numberReason: 'TYPE_IT',
    });
    await render(<GrnHeaderStep mode="create" />, { wrapper: Safe });

    expect(screen.getByLabelText('GRN number')).toBeOnTheScreen();
    await user().press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('GRN number')).not.toBeOnTheScreen();
  });

  it('format validation on dialog Save keeps the dialog open with error and does not save', async () => {
    const form = baseForm();
    mockUseGRNFormOverride.current = form;
    await render(<GrnHeaderStep mode="create" />, { wrapper: Safe });

    await user().press(screen.getByTestId('grn-header-number'));
    await fireEvent.changeText(screen.getByLabelText('GRN number'), 'A'.repeat(21));
    await user().press(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByText('GRN number must be at most 20 characters')).toBeOnTheScreen();
    expect(screen.getByLabelText('GRN number')).toBeOnTheScreen();
    expect(form.handleGrNoChange).not.toHaveBeenCalled();
  });

  it('used number error stays in the dialog (online and offline typed mode)', async () => {
    jest.mocked(checkGrnExists).mockResolvedValueOnce({ exists: true, grnId: 'other-1', grNo: 'A0005', customerName: 'Demo Traders' });
    const form = baseForm();
    mockUseGRNFormOverride.current = form;
    await render(<GrnHeaderStep mode="create" />, { wrapper: Safe });

    await user().press(screen.getByTestId('grn-header-number'));
    await fireEvent.changeText(screen.getByLabelText('GRN number'), 'A0005');
    await user().press(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('GRN A0005 already exists (Demo Traders). Enter a different number.')).toBeOnTheScreen();
    expect(screen.getByLabelText('GRN number')).toBeOnTheScreen();
    expect(form.handleGrNoChange).not.toHaveBeenCalled();

    // Offline typed mode checks phone copy via typedNumberUsed
    await act(() => { setFormNumberMode('grn', 'typed'); });
    jest.mocked(typedNumberUsed).mockResolvedValueOnce(true);
    await fireEvent.changeText(screen.getByLabelText('GRN number'), 'A0006');
    await user().press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('GRN A0006 already exists. Enter a different number.')).toBeOnTheScreen();
    expect(screen.getByLabelText('GRN number')).toBeOnTheScreen();
    expect(form.handleGrNoChange).not.toHaveBeenCalled();
  });

  it('opens the date picker after OK on the Next alert when there is a date error', async () => {
    const header = grnFormReducer(undefined, resetForm()).header;
    mockStore.dispatch(loadGRNData({
      grnId: 'edit-1',
      header: {
        ...header,
        gr_no: 'A0301',
        date: '2099-01-01T00:00:00Z',
        sender_id: '11111111-1111-4111-8111-111111111111',
        sender_name: 'Sender One',
        customer_id: '22222222-2222-4222-8222-222222222222',
        customer_name: 'Customer One',
        supervisor_id: '33333333-3333-4333-8333-333333333333',
        supervisor_name: 'Supervisor One',
      },
      items: [],
    }));
    mockStore.dispatch(updateHeader({ date: '2099-01-01T00:00:00Z' }));

    await render(<GrnHeaderStep mode="create" />, { wrapper: Safe });
    expect(lastDatePickerProps?.visible).toBe(false);

    await user().press(screen.getByRole('button', { name: 'Next' }));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    const buttons = alertSpy.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    await act(async () => {
      buttons.find((b) => b.text === 'OK')?.onPress?.();
    });

    expect(screen.getByTestId('date-picker-modal')).toBeOnTheScreen();
    expect(lastDatePickerProps?.visible).toBe(true);
  });

  it('syncs numberDraft to the latest header.gr_no when auto-opened after a mount-time empty value (WH-447)', async () => {
    const emptyHeader = grnFormReducer(undefined, resetForm()).header;
    mockUseGRNFormOverride.current = baseForm({
      header: { ...emptyHeader, gr_no: '', date: '2026-11-29T00:00:00Z' },
      isGeneratingNumber: true,
      validationErrors: {},
    });
    await render(<GrnHeaderStep mode="create" />, { wrapper: Safe });
    expect(screen.queryByLabelText('GRN number')).not.toBeOnTheScreen();

    const nextForm = baseForm({
      header: { ...emptyHeader, gr_no: 'A0999', date: '2026-11-29T00:00:00Z' },
      isGeneratingNumber: false,
      validationErrors: { gr_no: 'GRN A0999 already exists' },
    });
    mockUseGRNFormOverride.current = nextForm;
    await screen.rerender(<GrnHeaderStep mode="create" />);

    const input = screen.getByLabelText('GRN number');
    expect(input).toHaveDisplayValue('A0999');
    const saveButton = screen.getByRole('button', { name: 'Save' });
    expect(saveButton).toBeEnabled();

    await user().press(saveButton);
    expect(nextForm.handleGrNoChange).toHaveBeenCalledWith('A0999');
  });
});
