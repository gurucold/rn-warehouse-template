/**
 * Dispatch items step, a create or save whose answer was lost (owner rule D22, WH-444). While the server is asked what
 * became of the request the step is locked: no Create, Save, Previous, step pills, Add item, Edit or Remove, and the X
 * is the only way out, with the warning. The confirm that was busy closes (it would hide all this), and the dialog that
 * follows the answer opens without waiting for a closing that already happened.
 */
import React from 'react';
import { Platform } from 'react-native';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { DispatchItemsStep } from '@/features/dispatch/screens/DispatchItemsStep';
import { t } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { reviewLine } from '@/tests/helpers/dispatchReviewFixtures';

const DISPATCH_ID = '11111111-2222-4333-8444-555555555555';

const mockItems = [reviewLine(1)];
let mockCreateMode = true;
let mockReturnToCaller = false;
let mockChecking = false;
const mockSubmitForm = jest.fn();
const mockResetFormState = jest.fn();
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('@/hooks/useDispatchForm', () => ({
  useDispatchForm: () => ({
    header: { disp_no: 'I0042', disp_date: '2026-10-01', customer_id: 'c1', customer_name: 'Fictional Traders', registration: '', note: '' },
    items: mockItems,
    images: [],
    isSaving: false,
    isReloading: false,
    isCheckingAnswer: mockChecking,
    isGeneratingNumber: false,
    invoicedNumber: null,
    numberHint: null,
    numberReason: null,
    isCreateMode: mockCreateMode,
    returnToCaller: mockReturnToCaller,
    dispatchId: mockCreateMode ? null : 'd1',
    submitForm: mockSubmitForm,
    getLoadedUpdatedAt: jest.fn(),
    reloadDispatch: jest.fn(),
    updateHeaderField: jest.fn(),
    handleDispNoChange: jest.fn(),
    navigateToStep: jest.fn(),
    resetFormState: mockResetFormState,
    addImageToForm: jest.fn(),
    updateImageStatus: jest.fn(),
    removeImageFromForm: jest.fn(),
    validationErrors: {},
  }),
}));

interface MockDialogProps {
  visible: boolean;
  title: string;
  message?: string;
  onConfirm: () => unknown;
}
let mockDialogs: Record<string, MockDialogProps> = {};
jest.mock('@/components/ConfirmDialog', () => ({
  ConfirmDialog: (props: MockConfirmProps) => {
    const { Text, View } = require('react-native');
    const { createElement } = require('react');
    mockDialogs[props.title] = props;
    return props.visible
      ? createElement(View, { accessible: true, accessibilityRole: 'alert' }, createElement(Text, null, props.title), createElement(Text, null, props.message))
      : null;
  },
}));
type MockConfirmProps = MockDialogProps;
jest.mock('@/components/DocumentSuccessDialog', () => ({
  DocumentSuccessDialog: (props: { isVisible: boolean }) =>
    props.isVisible ? require('react').createElement(require('react-native').View, { accessible: true, accessibilityLabel: 'Success dialog' }) : null,
}));
jest.mock('@/components/DispatchStepIndicator', () => ({
  DispatchStepIndicator: (props: { onStepPress?: () => void; disabled?: boolean; leaveWarning?: string; cancelMessage?: string }) => {
    const { Pressable, Text, View } = require('react-native');
    const { createElement } = require('react');
    return createElement(
      View,
      null,
      props.onStepPress ? createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Step pills', onPress: props.onStepPress }) : null,
      createElement(Pressable, {
        accessibilityRole: 'button',
        accessibilityLabel: 'Close',
        accessibilityHint: props.cancelMessage,
        accessibilityState: { disabled: props.disabled },
      }),
      props.leaveWarning === undefined ? null : createElement(Text, { testID: 'leave-warning' }, props.leaveWarning)
    );
  },
  dispatchSteps: () => [],
}));
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/features/dispatch/components/ChooseGoodsSheet', () => ({ ChooseGoodsSheet: () => null }));
jest.mock('@/features/dispatch/components/LostAnswerStrip', () => ({
  LostAnswerStrip: (props: { kind: string }) => require('react').createElement(require('react-native').Text, null, `Checking (${props.kind})`),
}));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/services/orderEffects', () => ({
  ...jest.requireActual('@/services/orderEffects'),
  previewCreateDispatch: jest.fn(async () => null),
  previewUpdateDispatch: jest.fn(async () => null),
}));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn(), dismissTo: jest.fn(), canGoBack: jest.fn(() => true) },
  useLocalSearchParams: () => ({}),
  useFocusEffect: jest.fn(),
}));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }), addEventListener: () => () => undefined },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, top: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-keyboard-aware-scroll-view', () => ({ KeyboardAwareScrollView: 'KeyboardAwareScrollView' }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/hooks/useHaptics', () => ({ triggerSuccess: jest.fn(), triggerError: jest.fn(), triggerWarning: jest.fn() }));
jest.mock('@/features/dispatch/services/dispatchImageService', () => ({
  uploadDeferredDispatchImages: jest.fn(),
  unpreparedDispatchPhotos: () => 'ready',
  generateTempDispatchId: () => 'temp_dispatch_fixture',
  deleteDispatchImage: jest.fn(),
  prepareDispatchImageForDeferredUpload: jest.fn(),
  uploadDispatchImage: jest.fn(),
}));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailByNumber: jest.fn().mockResolvedValue({ success: true, data: { items: [] } }) }));
jest.mock('@/services/print-service', () => ({ printDispatchRange: jest.fn() }));
jest.mock('@/services/pdf-service', () => ({ generateDispatchPDF: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));

const confirmTitle = () => (mockCreateMode ? 'Create dispatch I0042?' : 'Save changes to dispatch I0042?');
const confirmProps = () => mockDialogs[confirmTitle()];
const confirmOnScreen = () => screen.queryByText(confirmTitle());
const successDialog = () => screen.queryByLabelText('Success dialog');
const closeButton = () => screen.getByRole('button', { name: 'Close' });
const stepPills = () => screen.queryByRole('button', { name: 'Step pills' });
const submitButton = () => screen.getByRole('button', { name: /^(Creat|Sav)/ });
const pressPastDisabled = async () => {
  let fiber = submitButton().unstable_fiber;
  while (fiber && typeof fiber.memoizedProps?.onPress !== 'function') fiber = fiber.return;
  const onPress = fiber?.memoizedProps.onPress as () => unknown;
  await act(async () => { await onPress(); });
};
const setPlatform = (os: 'ios' | 'android') => jest.replaceProperty(Platform, 'OS', os);

const show = async (mode: 'create' | 'edit' = 'create') => {
  mockCreateMode = mode === 'create';
  await render(<DispatchItemsStep mode={mode} />);
};
const redraw = async (mode: 'create' | 'edit' = 'create') => {
  await screen.rerender(<DispatchItemsStep mode={mode} />);
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mockCreateMode = true;
  mockReturnToCaller = false;
  mockChecking = false;
  mockDialogs = {};
  jest.mocked(router.canGoBack).mockReturnValue(true);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('a step that is not locked', () => {
  it('has the strip off, the step pills and Add item on, and row Edit/Remove enabled', async () => {
    const user = userEvent.setup({ delay: 0 });
    await show();

    expect(screen.queryByText('Checking (save)')).not.toBeOnTheScreen();
    expect(stepPills()).toBeOnTheScreen();
    expect(screen.queryByHintText(t('errors.lostAnswer.leaveWarning'))).not.toBeOnTheScreen();
    expect(closeButton().props.accessibilityState).toEqual({ disabled: false });
    expect(screen.queryByTestId('leave-warning')).not.toBeOnTheScreen();
    expect(screen.getByTestId('dispatch-items-add')).toBeEnabled();

    await user.press(screen.getByTestId('dispatch-items-line-u1'));
    expect(screen.getByTestId('dispatch-items-edit-u1')).toBeEnabled();
    expect(screen.getByTestId('dispatch-items-remove-u1')).toBeEnabled();
  });
});

describe('a step that is locked while the server is asked', () => {
  beforeEach(() => { mockChecking = true; });

  it('says why, with the strip', async () => {
    await show();

    expect(screen.getByText('Checking (save)')).toBeOnTheScreen();
    expect(screen.queryByText('Checking (delete)')).not.toBeOnTheScreen();
  });

  it('has no step pills, and the X warns that it may have been saved', async () => {
    await show();

    expect(stepPills()).not.toBeOnTheScreen();
    expect(closeButton().props.accessibilityState).toEqual({ disabled: true });
    expect(screen.getByTestId('leave-warning')).toHaveTextContent(t('errors.lostAnswer.leaveWarning'));
  });

  it('disables Add item and row Edit/Remove', async () => {
    const user = userEvent.setup({ delay: 0 });
    await show();

    expect(screen.getByTestId('dispatch-items-add')).toBeDisabled();
    await user.press(screen.getByTestId('dispatch-items-line-u1'));
    expect(screen.getByTestId('dispatch-items-edit-u1')).toBeDisabled();
    expect(screen.getByTestId('dispatch-items-remove-u1')).toBeDisabled();
  });

  it('does not open the confirm when Create is tapped', async () => {
    await show();

    expect(submitButton()).toBeDisabled();
    await userEvent.setup({ delay: 0 }).press(submitButton());
    await pressPastDisabled();

    expect(confirmOnScreen()).not.toBeOnTheScreen();
    expect(mockSubmitForm).not.toHaveBeenCalled();
  });

  it('the same for an edit: the strip and no Save', async () => {
    await show('edit');

    expect(screen.getByText('Checking (save)')).toBeOnTheScreen();
    expect(screen.getByTestId('dispatch-items-add')).toBeDisabled();
    expect(submitButton()).toBeDisabled();
    await userEvent.setup({ delay: 0 }).press(submitButton());
    await pressPastDisabled();
    expect(confirmOnScreen()).not.toBeOnTheScreen();
  });
});

describe('the confirm that was busy when the answer was lost', () => {
  const start = async () => {
    await userEvent.setup({ delay: 0 }).press(submitButton());
    expect(await screen.findByText(confirmTitle())).toBeOnTheScreen();
  };

  it.each(['ios', 'android'] as const)('closes at once, and the success dialog opens when the answer comes (%s)', async (os) => {
    setPlatform(os);
    let answer!: (result: unknown) => void;
    mockSubmitForm.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await show();
    await start();
    await act(async () => { confirmProps().onConfirm(); });
    expect(confirmOnScreen()).toBeOnTheScreen();

    mockChecking = true;
    await redraw();
    expect(confirmOnScreen()).not.toBeOnTheScreen();
    expect(successDialog()).not.toBeOnTheScreen();

    mockChecking = false;
    await act(async () => { answer({ success: true, dispatchId: DISPATCH_ID, failedPhotos: [], orderLinesLeft: null }); });
    await redraw();
    expect(successDialog()).toBeOnTheScreen();
  });

  it('shows the failure of the resent request once', async () => {
    setPlatform('android');
    const { showAlert } = require('@/utils/alert');
    let answer!: (result: unknown) => void;
    mockSubmitForm.mockImplementation(
      (_generateInvoice: boolean, onFailure: (title: string, message: string) => void) =>
        new Promise((resolve) => { answer = (result) => { onFailure('Could not save', 'No stock left'); resolve(result); }; })
    );
    await show();
    await start();
    await act(async () => { confirmProps().onConfirm(); });
    mockChecking = true;
    await redraw();

    mockChecking = false;
    await act(async () => { answer({ success: false, error: 'No stock left' }); });

    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(showAlert).toHaveBeenCalledWith('Could not save', 'No stock left');
  });

  it('says nothing when the person left meanwhile (the save returned as aborted)', async () => {
    setPlatform('android');
    const { showAlert } = require('@/utils/alert');
    mockSubmitForm.mockResolvedValue({ success: false, aborted: true });
    await show();
    await start();

    await act(async () => { confirmProps().onConfirm(); });

    expect(showAlert).not.toHaveBeenCalled();
    expect(successDialog()).not.toBeOnTheScreen();
  });
});

describe('useDispatchSave handleCancel on numberMaybeSaved Close (WH-481)', () => {
  const triggerNumberMaybeSavedAndClose = async () => {
    setPlatform('android');
    mockSubmitForm.mockResolvedValue({
      success: false,
      error: 'Dispatch I0042 may already have been saved.',
      numberMaybeSaved: { message: 'Dispatch I0042 may already have been saved.' },
    });
    await show('create');
    await userEvent.setup({ delay: 0 }).press(submitButton());
    expect(await screen.findByText(confirmTitle())).toBeOnTheScreen();
    await act(async () => { await confirmProps().onConfirm(); });

    expect(showAlert).toHaveBeenCalledTimes(1);
    const buttons = jest.mocked(showAlert).mock.calls[0][2]!;
    const closeBtn = buttons.find((b) => b.text === t('common.close'))!;
    await act(async () => { closeBtn.onPress?.(); });
  };

  it('when returnToCaller is true and router.canGoBack() is true, resets form and calls router.back()', async () => {
    mockReturnToCaller = true;
    jest.mocked(router.canGoBack).mockReturnValue(true);

    await triggerNumberMaybeSavedAndClose();

    expect(mockResetFormState).toHaveBeenCalledTimes(1);
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('when returnToCaller is true and router.canGoBack() is false, resets form and replaces to /(tabs)/dispatch', async () => {
    mockReturnToCaller = true;
    jest.mocked(router.canGoBack).mockReturnValue(false);

    await triggerNumberMaybeSavedAndClose();

    expect(mockResetFormState).toHaveBeenCalledTimes(1);
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/(tabs)/dispatch');
  });

  it('when returnToCaller is false, resets form and replaces to /dispatch', async () => {
    mockReturnToCaller = false;

    await triggerNumberMaybeSavedAndClose();

    expect(mockResetFormState).toHaveBeenCalledTimes(1);
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/dispatch');
  });
});
