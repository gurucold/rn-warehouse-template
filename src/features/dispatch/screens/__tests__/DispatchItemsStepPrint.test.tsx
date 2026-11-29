/**
 * Dispatch items step, printing (WH-444): when the printer did not confirm the job (print result `unconfirmed`), the
 * dialog says to check the printer before printing again, as the invoice screens do, and not the plain failure that
 * invites a reprint.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { DispatchItemsStep } from '@/features/dispatch/screens/DispatchItemsStep';
import { printDispatchRange } from '@/services/print-service';
import { showAlert } from '@/utils/alert';
import { showToast } from '@/utils/toast';
import { router } from 'expo-router';
import { reviewLine } from '@/tests/helpers/dispatchReviewFixtures';

const mockItems = [reviewLine(1)];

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
    isLoading: false,
    isReloading: false,
    isCheckingAnswer: false,
    isGeneratingNumber: false,
    invoicedNumber: null,
    numberHint: null,
    numberReason: null,
    isCreateMode: true,
    dispatchId: null,
    submitForm: jest.fn(),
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

jest.mock('@/components/ConfirmDialog', () => ({ ConfirmDialog: 'ConfirmDialog' }));
jest.mock('@/components/DocumentSuccessDialog', () => ({ DocumentSuccessDialog: 'DocumentSuccessDialog' }));
jest.mock('@/components/DispatchStepIndicator', () => ({ DispatchStepIndicator: () => null, dispatchSteps: () => [] }));
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/features/dispatch/components/ChooseGoodsSheet', () => ({ ChooseGoodsSheet: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({
  PrintRangeDialog: (props: { onConfirm: (start: string, end: string) => Promise<void>; onDismiss: () => void }) =>
    require('react').createElement(
      require('react-native').Pressable,
      {
        accessibilityRole: 'button',
        accessibilityLabel: 'Print range',
        onPress: async () => {
          await props.onConfirm('I0042', 'I0042');
          props.onDismiss();
        },
      },
      require('react').createElement(require('react-native').Text, null, 'Print range')
    ),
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
jest.mock('@/hooks/useHaptics', () => ({ triggerSuccess: jest.fn(), triggerError: jest.fn(), triggerWarning: jest.fn() }));
jest.mock('@/features/dispatch/services/dispatchImageService', () => ({
  uploadDeferredDispatchImages: jest.fn(),
  generateTempDispatchId: () => 'temp_dispatch_fixture',
  deleteDispatchImage: jest.fn(),
  prepareDispatchImageForDeferredUpload: jest.fn(),
  uploadDispatchImage: jest.fn(),
}));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailByNumber: jest.fn() }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printDispatchRange: jest.fn() }));
jest.mock('@/services/pdf-service', () => ({ generateDispatchPDF: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const press = async () => {
  await userEvent.setup({ delay: 0 }).press(screen.getByRole('button', { name: 'Print range' }));
};

it.each([
  [{ success: false, error: 'x', unconfirmed: true }, 'Print not confirmed', 'The printer did not confirm the job. Check the printer before printing again.'],
  [{ success: false, error: 'x' }, "Couldn't print", "Couldn't send to the printer. Check the printer and try again."],
])('print answer %j shows the dialog "%s" and leaves the step once', async (answer, title, text) => {
  jest.mocked(printDispatchRange).mockResolvedValue(answer as never);
  await render(<DispatchItemsStep mode="create" />);

  await press();

  expect(showAlert).toHaveBeenCalledTimes(1);
  expect(showAlert).toHaveBeenCalledWith(title, text, expect.any(Array), expect.any(Object));
  expect(showToast).not.toHaveBeenCalled();
  expect(router.replace).toHaveBeenCalledTimes(1);
  expect(router.replace).toHaveBeenCalledWith('/dispatch');
});

it('a printed job shows no alert, and says so in a toast once the step is left', async () => {
  jest.mocked(printDispatchRange).mockResolvedValue({ success: true, print_job: { cups_job_id: 42 } } as never);
  await render(<DispatchItemsStep mode="create" />);
  await press();
  expect(showAlert).not.toHaveBeenCalled();
  expect(showToast).toHaveBeenCalledTimes(1);
  expect(showToast).toHaveBeenCalledWith('Sent to the printer (job 42).');
  expect(jest.mocked(router.replace).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(showToast).mock.invocationCallOrder[0]);
  expect(router.replace).toHaveBeenCalledTimes(1);
});
