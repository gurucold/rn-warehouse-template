/**
 * Dispatch items step, dialog sequencing (R1-01, R1-10, WH-444): the busy confirm stays open until the save answers.
 * The next dialog (the success dialog, "Photos not uploaded", "Dispatch saved") and the alert for a refused save open
 * only after the confirm has finished closing: `ConfirmDialog.onDismissed` on iOS (a Modal cannot be presented over
 * another that is still closing), once it is hidden on Android. After a failed print the queued toast waits for the alert.
 */
import React from 'react';
import { Platform } from 'react-native';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { DispatchItemsStep } from '@/features/dispatch/screens/DispatchItemsStep';
import { printDispatchRange } from '@/services/print-service';
import { showAlert } from '@/utils/alert';
import { showToast } from '@/utils/toast';
import { reviewLine } from '@/tests/helpers/dispatchReviewFixtures';

const DISPATCH_ID = '11111111-2222-4333-8444-555555555555';
const failedPhoto = { id: 'temp_seal', file_name: 'seal.webp', image_url: 'file:///cache/seal.webp', upload_status: 'completed' as const };

const mockItems = [reviewLine(1)];
let mockCreateMode = true;
const mockSubmitForm = jest.fn();
let mockNavigateToStep = jest.fn();
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('@/hooks/useDispatchForm', () => ({
  useDispatchForm: () => ({
    header: { disp_no: 'I0042', disp_date: '2026-10-01', customer_id: 'c1', customer_name: 'Fictional Traders', registration: '', note: '' },
    items: mockItems,
    images: [failedPhoto],
    isSaving: false,
    isLoading: false,
    isReloading: false,
    isCheckingAnswer: false,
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
    navigateToStep: (step: number) => mockNavigateToStep(step),
    resetFormState: jest.fn(),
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
  onCancel: () => void;
  onDismissed?: () => void;
}
interface MockPrintProps {
  onConfirm: (start: string, end: string) => Promise<void>;
  onDismiss: () => void;
}
let mockDialogs: Record<string, MockDialogProps> = {};
let mockPrintProps: MockPrintProps | undefined;
jest.mock('@/components/ConfirmDialog', () => ({
  ConfirmDialog: (props: MockDialogProps) => {
    const { Text, View } = require('react-native');
    mockDialogs[props.title] = props;
    return props.visible
      ? require('react').createElement(
          View,
          { accessible: true, accessibilityRole: 'alert' },
          require('react').createElement(Text, null, props.title),
          require('react').createElement(Text, null, props.message)
        )
      : null;
  },
}));
jest.mock('@/components/DocumentSuccessDialog', () => ({
  DocumentSuccessDialog: (props: { isVisible: boolean; onPrint: () => void }) => {
    const { Pressable, Text, View } = require('react-native');
    const { createElement } = require('react');
    return props.isVisible
      ? createElement(
          View,
          { accessible: true, accessibilityLabel: 'Success dialog' },
          createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Print', onPress: props.onPrint }, createElement(Text, null, 'Print'))
        )
      : null;
  },
}));
jest.mock('@/components/DispatchStepIndicator', () => ({ DispatchStepIndicator: () => null, dispatchSteps: () => [] }));
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/features/dispatch/components/ChooseGoodsSheet', () => ({ ChooseGoodsSheet: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({
  PrintRangeDialog: (props: MockPrintProps) => {
    mockPrintProps = props;
    return null;
  },
}));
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
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/hooks/useHaptics', () => ({ triggerSuccess: jest.fn(), triggerError: jest.fn(), triggerWarning: jest.fn() }));
jest.mock('@/features/dispatch/services/dispatchImageService', () => ({
  uploadDeferredDispatchImages: jest.fn(),
  giveUpDispatchPhotos: jest.fn(),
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

const CONFIRM_TITLE = { create: 'Create dispatch I0042?', edit: 'Save changes to dispatch I0042?' };
const PHOTO_TITLE = 'Photos not uploaded';
const SAVED_TITLE = 'Dispatch I0042 saved';
const confirmProps = () => mockDialogs[mockCreateMode ? CONFIRM_TITLE.create : CONFIRM_TITLE.edit];
const dialogsOnScreen = () => screen.queryAllByRole('alert');
const successDialog = () => screen.queryByLabelText('Success dialog');
const dismissed = async () => {
  await act(async () => { Object.values(mockDialogs).forEach((dialog) => dialog.onDismissed?.()); });
};
const saveAndAnswer = async () => {
  const user = userEvent.setup({ delay: 0 });
  await user.press(screen.getByRole('button', { name: mockCreateMode ? 'Create dispatch' : 'Save dispatch' }));
  expect(await screen.findByText(mockCreateMode ? CONFIRM_TITLE.create : CONFIRM_TITLE.edit)).toBeOnTheScreen();
  await act(async () => { await confirmProps().onConfirm(); });
};

const setPlatform = (os: 'ios' | 'android') => jest.replaceProperty(Platform, 'OS', os);

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mockCreateMode = true;
  mockDialogs = {};
  mockPrintProps = undefined;
});
afterEach(() => {
  jest.restoreAllMocks();
});
const show = async (mode: 'create' | 'edit' = 'create') => {
  mockCreateMode = mode === 'create';
  await render(<DispatchItemsStep mode={mode} />);
};

describe('on iOS', () => {
  beforeEach(() => setPlatform('ios'));

  it('opens the success dialog only after the busy confirm has finished closing', async () => {
    mockSubmitForm.mockResolvedValue({ success: true, dispatchId: DISPATCH_ID, failedPhotos: [] });
    await show();
    await saveAndAnswer();
    expect(dialogsOnScreen()).toHaveLength(0);
    expect(successDialog()).not.toBeOnTheScreen();

    await dismissed();
    expect(successDialog()).toBeOnTheScreen();
  });

  it('holds "Photos not uploaded" back the same way, and then the success dialog behind it', async () => {
    mockSubmitForm.mockResolvedValue({ success: true, dispatchId: DISPATCH_ID, failedPhotos: [failedPhoto] });
    await show();
    await saveAndAnswer();
    expect(screen.queryByText(PHOTO_TITLE)).not.toBeOnTheScreen();

    await dismissed();
    expect(screen.getByText(PHOTO_TITLE)).toBeOnTheScreen();
    expect(successDialog()).not.toBeOnTheScreen();

    await act(async () => { mockDialogs[PHOTO_TITLE].onCancel(); });
    expect(successDialog()).not.toBeOnTheScreen();
    await dismissed();
    expect(successDialog()).toBeOnTheScreen();
  });

  it('an edit with no order notes opens no dialog: once the confirm has closed it says "Dispatch … saved." as a toast', async () => {
    mockSubmitForm.mockResolvedValue({ success: true });
    await show('edit');
    await saveAndAnswer();
    expect(showToast).not.toHaveBeenCalled();

    await dismissed();
    expect(screen.queryByText(SAVED_TITLE)).not.toBeOnTheScreen();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(jest.mocked(showToast).mock.calls[0][0]).toMatch(/^Dispatch .+ saved\.$/);
  });

  it('holds "Dispatch saved" (edit, an order synced) back until the confirm has finished closing', async () => {
    mockSubmitForm.mockResolvedValue({ success: true, orderSynced: true });
    await show('edit');
    await saveAndAnswer();
    expect(screen.queryByText(SAVED_TITLE)).not.toBeOnTheScreen();

    await dismissed();
    expect(screen.getByText(SAVED_TITLE)).toBeOnTheScreen();
  });

  it('holds the alert of a refused save back until the confirm has finished closing, then shows it once', async () => {
    mockSubmitForm.mockImplementation(async (_generateInvoice: boolean, onFailure: (title: string, message: string) => void) => {
      onFailure('Could not save', 'No number left');
      return { success: false, error: 'No number left' };
    });
    await show();
    await saveAndAnswer();
    expect(dialogsOnScreen()).toHaveLength(0);
    expect(showAlert).not.toHaveBeenCalled();

    await dismissed();
    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(showAlert).toHaveBeenCalledWith('Could not save', 'No number left');
    expect(successDialog()).not.toBeOnTheScreen();

    await dismissed();
    expect(showAlert).toHaveBeenCalledTimes(1);
  });
});

describe('on Android', () => {
  beforeEach(() => setPlatform('android'));

  it('opens the success dialog as soon as the confirm is hidden (there is no dismissal event)', async () => {
    mockSubmitForm.mockResolvedValue({ success: true, dispatchId: DISPATCH_ID, failedPhotos: [] });
    await show();
    await saveAndAnswer();
    expect(dialogsOnScreen()).toHaveLength(0);
    expect(successDialog()).toBeOnTheScreen();
  });

  it('shows the alert of a refused save once the confirm is hidden', async () => {
    mockSubmitForm.mockImplementation(async (_generateInvoice: boolean, onFailure: (title: string, message: string) => void) => {
      onFailure('Could not save', 'No number left');
      return { success: false, error: 'No number left' };
    });
    await show();
    await saveAndAnswer();
    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(showAlert).toHaveBeenCalledWith('Could not save', 'No number left');
  });
});

describe('after a failed print', () => {
  it('"Order fulfilled" is said when the person closes the print error, not under it', async () => {
    setPlatform('ios');
    mockSubmitForm.mockResolvedValue({ success: true, dispatchId: DISPATCH_ID, failedPhotos: [], orderLinesLeft: 0 });
    jest.mocked(printDispatchRange).mockResolvedValue({ success: false } as never);
    await show();
    await saveAndAnswer();
    await dismissed();

    const user = userEvent.setup({ delay: 0 });
    await user.press(screen.getByRole('button', { name: 'Print' }));
    await act(async () => {
      await mockPrintProps!.onConfirm('I0042', 'I0042');
      mockPrintProps!.onDismiss();
    });

    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(showToast).not.toHaveBeenCalled();

    const buttons = jest.mocked(showAlert).mock.calls[0][2]!;
    await act(async () => { buttons[0].onPress?.(); });
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith('Order fulfilled and removed from the queue.');
  });
});

describe('when another dispatch holds the number', () => {
  it('the alert takes the person to step 1, where the number dialog opens', async () => {
    setPlatform('android');
    const navigateToStep = jest.fn();
    mockNavigateToStep = navigateToStep;
    mockSubmitForm.mockResolvedValue({
      success: false,
      error: 'Dispatch number I0042 is already used. The next free number is I0043.',
      numberTaken: { message: 'Dispatch number I0042 is already used. The next free number is I0043.' },
    });
    await show();
    await saveAndAnswer();

    expect(showAlert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = jest.mocked(showAlert).mock.calls[0];
    expect(title).toBe('Error');
    expect(message).toBe('Dispatch number I0042 is already used. The next free number is I0043.');
    expect(navigateToStep).not.toHaveBeenCalled();
    await act(async () => { buttons![0].onPress?.(); });
    expect(navigateToStep).toHaveBeenCalledTimes(1);
    expect(navigateToStep).toHaveBeenCalledWith(1);
    mockNavigateToStep = jest.fn();
  });
});
