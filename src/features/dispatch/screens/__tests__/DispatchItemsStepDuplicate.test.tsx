/**
 * Dispatch items step and the duplicate warning (backend migration 124, WH-444): a direct dispatch that looks like one
 * made in the last 30 minutes comes back as `duplicate`. Nothing was saved. Once the confirm is gone the person is asked
 * "Possible duplicate" [Cancel | Save anyway]: Cancel leaves the form as it was; Save anyway sends the same dispatch
 * again with the warning off (`warnDuplicate: false`).
 */
import React from 'react';
import { Platform } from 'react-native';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { DispatchItemsStep } from '@/features/dispatch/screens/DispatchItemsStep';
import { pressAlertButton } from '@/tests/helpers/alertMock';
import { triggerError, triggerWarning } from '@/hooks/useHaptics';
import { reviewLine } from '@/tests/helpers/dispatchReviewFixtures';

const mockItems = [reviewLine(1)];
let mockCreateMode = true;
let mockChecking = false;
const mockSubmitForm = jest.fn();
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
    dispatchId: mockCreateMode ? null : 'd1',
    submitForm: mockSubmitForm,
    getLoadedUpdatedAt: jest.fn(),
    reloadDispatch: jest.fn(),
    updateHeaderField: jest.fn(),
    handleDispNoChange: jest.fn(),
    navigateToStep: jest.fn(),
    resetFormState: jest.fn(),
    addImageToForm: jest.fn(),
    updateImageStatus: jest.fn(),
    removeImageFromForm: jest.fn(),
    validationErrors: {},
  }),
}));

interface MockConfirmProps {
  visible: boolean;
  title: string;
  message?: string;
  onConfirm: () => unknown;
}
let mockConfirmProps: MockConfirmProps | undefined;
jest.mock('@/components/ConfirmDialog', () => ({
  ConfirmDialog: (props: MockConfirmProps) => {
    const { Text, View } = require('react-native');
    const { createElement } = require('react');
    mockConfirmProps = mockConfirmProps ?? props;
    if (mockConfirmProps.title === props.title) mockConfirmProps = props;
    return props.visible
      ? createElement(View, { accessible: true, accessibilityRole: 'alert' }, createElement(Text, null, props.title), createElement(Text, null, props.message))
      : null;
  },
}));
jest.mock('@/components/DocumentSuccessDialog', () => ({
  DocumentSuccessDialog: (props: { isVisible: boolean }) =>
    props.isVisible ? require('react').createElement(require('react-native').View, { accessible: true, accessibilityLabel: 'Success dialog' }) : null,
}));
jest.mock('@/components/DispatchStepIndicator', () => ({
  DispatchStepIndicator: (props: object) => require('react').createElement('DispatchStepIndicator', props),
  dispatchSteps: () => [],
}));
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/features/dispatch/components/ChooseGoodsSheet', () => ({ ChooseGoodsSheet: () => null }));
jest.mock('@/features/dispatch/components/LostAnswerStrip', () => ({ LostAnswerStrip: 'LostAnswerStrip' }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: 'PrintRangeDialog' }));
jest.mock('@/services/orderEffects', () => ({
  ...jest.requireActual('@/services/orderEffects'),
  previewCreateDispatch: jest.fn(async () => null),
  previewUpdateDispatch: jest.fn(async () => null),
}));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() },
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
jest.mock('@/utils/alert', () => require('@/tests/helpers/alertMock').alertModuleMock(jest.fn()));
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

const CONFIRM_TITLE = 'Create dispatch I0042?';
const confirmProps = () => mockConfirmProps!;
const successDialog = () => screen.queryByLabelText('Success dialog');
const submitButton = () => screen.getByRole('button', { name: 'Create dispatch' });
const alerts = () => (require('@/utils/alert').showAlert as jest.Mock).mock.calls as [string, string, { text: string }[]][];
const duplicateQuestions = () => alerts().filter(([title]) => title === 'Possible duplicate');

const duplicate = {
  kind: 'dispatch' as const,
  existingId: '77777777-2222-4333-8444-555555555555',
  existingNumber: 'I0041',
  createdAt: new Date(Date.now() - 4 * 60_000).toISOString(),
  createdBy: 'Ravi Example',
  customerName: 'Fictional Traders',
  items: [{ grNo: 'A0010', itemName: 'Potatoes', packaging: 'Jute bag' }],
  vehicle: 'GJ01AB1234',
  windowMinutes: 30,
};

const show = async () => {
  await render(<DispatchItemsStep mode="create" />);
};
const createAndConfirm = async () => {
  await userEvent.setup({ delay: 0 }).press(submitButton());
  expect(await screen.findByText(CONFIRM_TITLE)).toBeOnTheScreen();
  await act(async () => { await confirmProps().onConfirm(); });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockConfirmProps = undefined;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.replaceProperty(Platform, 'OS', 'android');
  mockCreateMode = true;
  mockChecking = false;
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('a direct dispatch that looks like one made a moment ago', () => {
  it('asks "Possible duplicate" with the earlier dispatch, after the confirm has closed, and saves nothing yet', async () => {
    mockSubmitForm.mockResolvedValue({ success: false, duplicate });
    await show();

    await createAndConfirm();

    expect(mockSubmitForm).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(CONFIRM_TITLE)).not.toBeOnTheScreen();
    expect(duplicateQuestions()).toHaveLength(1);
    const [, message, buttons] = duplicateQuestions()[0];
    expect(message).toBe(
      'Dispatch I0041 for Fictional Traders was created 4 minutes ago by Ravi Example with the same lots (A0010 · Potatoes · Jute bag) and vehicle GJ01AB1234. Save this as a new dispatch anyway?'
    );
    expect(buttons.map((button) => button.text)).toEqual(['Cancel', 'Save anyway']);
    expect(successDialog()).not.toBeOnTheScreen();
  });

  it('is a warning to the hand, not an error: a warning buzz, no error buzz', async () => {
    mockSubmitForm.mockResolvedValue({ success: false, duplicate });
    await show();

    await createAndConfirm();

    expect(triggerWarning).toHaveBeenCalledTimes(1);
    expect(triggerError).not.toHaveBeenCalled();
  });

  it('a refusal that is not the warning is still an error buzz', async () => {
    mockSubmitForm.mockResolvedValue({ success: false, error: 'No stock left' });
    await show();

    await createAndConfirm();

    expect(triggerError).toHaveBeenCalledTimes(1);
    expect(triggerWarning).not.toHaveBeenCalled();
  });

  it('the first save asked for the check: no override', async () => {
    mockSubmitForm.mockResolvedValue({ success: false, duplicate });
    await show();

    await createAndConfirm();

    expect(mockSubmitForm.mock.calls[0][2]).toBeUndefined();
  });

  it('Save anyway sends the same dispatch again with the warning off, and its success is shown', async () => {
    mockSubmitForm
      .mockResolvedValueOnce({ success: false, duplicate })
      .mockResolvedValueOnce({ success: true, dispatchId: '88888888-2222-4333-8444-555555555555', orderLinesLeft: null, failedPhotos: [] });
    await show();
    await createAndConfirm();

    await act(async () => { pressAlertButton(require('@/utils/alert').showAlert, 'Save anyway'); });

    expect(mockSubmitForm).toHaveBeenCalledTimes(2);
    expect(mockSubmitForm.mock.calls[1][2]).toEqual({ warnDuplicate: false });
    expect(successDialog()).toBeOnTheScreen();
  });

  it('Save anyway sends nothing, so no answer can arrive, until the question\'s dialog has finished closing (iOS cannot open a Modal over one that is closing)', async () => {
    const alertModule = require('@/utils/alert');
    const original = alertModule.whenAlertsClosed;
    let closed!: () => void;
    alertModule.whenAlertsClosed = () => new Promise<void>((resolve) => { closed = resolve; });
    try {
      mockSubmitForm
        .mockResolvedValueOnce({ success: false, duplicate })
        .mockResolvedValueOnce({ success: true, dispatchId: '88888888-2222-4333-8444-555555555555', orderLinesLeft: null, failedPhotos: [] });
      await show();
      await createAndConfirm();

      await act(async () => { pressAlertButton(alertModule.showAlert, 'Save anyway'); });
      expect(mockSubmitForm).toHaveBeenCalledTimes(1);
      expect(successDialog()).not.toBeOnTheScreen();

      await act(async () => { closed(); });
      expect(mockSubmitForm).toHaveBeenCalledTimes(2);
      expect(successDialog()).toBeOnTheScreen();
    } finally {
      alertModule.whenAlertsClosed = original;
    }
  });

  it('Cancel leaves the form as it was: nothing is sent, and Create can be tried again', async () => {
    mockSubmitForm.mockResolvedValue({ success: false, duplicate });
    await show();
    await createAndConfirm();

    await act(async () => { pressAlertButton(require('@/utils/alert').showAlert, 'Cancel'); });

    expect(mockSubmitForm).toHaveBeenCalledTimes(1);
    expect(successDialog()).not.toBeOnTheScreen();
    expect(screen.queryByText(CONFIRM_TITLE)).not.toBeOnTheScreen();
    expect(submitButton()).toBeEnabled();
    await userEvent.setup({ delay: 0 }).press(submitButton());
    expect(await screen.findByText(CONFIRM_TITLE)).toBeOnTheScreen();
  });

  it('a refusal of the second send (Save anyway) is told like any refusal, and no second warning follows', async () => {
    mockSubmitForm
      .mockResolvedValueOnce({ success: false, duplicate })
      .mockImplementationOnce(async (_invoice: boolean, onFailure: (title: string, message: string) => void) => {
        onFailure('Could not save', 'No stock left');
        return { success: false, error: 'No stock left' };
      });
    await show();
    await createAndConfirm();

    await act(async () => { pressAlertButton(require('@/utils/alert').showAlert, 'Save anyway'); });

    expect(alerts().filter(([title]) => title === 'Could not save')).toHaveLength(1);
    expect(duplicateQuestions()).toHaveLength(1);
  });
});
