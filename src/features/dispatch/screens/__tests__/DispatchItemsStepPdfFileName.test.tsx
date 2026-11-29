/**
 * WH-185 (WH-444): after a dispatch is created, Share PDF names the file with the whole number ("DSP/23-24/0042" gives
 * "Dispatch_DSP_23-24_0042.pdf"). The real step runs its real save and share handlers; only the form's save call,
 * the PDF service and the share call are faked.
 */
import React from 'react';
import { Platform } from 'react-native';
import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { DispatchItemsStep } from '@/features/dispatch/screens/DispatchItemsStep';
import { downloadAndSharePDF } from '@/utils/shareDocument';
import { generateDispatchPDF } from '@/services/pdf-service';
import { nameCases, expectSafeNames } from '@/tests/helpers/pdfFileNames';
import { reviewLine } from '@/tests/helpers/dispatchReviewFixtures';

let mockDispNo = 'DSP/23-24/0042';
const mockSubmitForm = jest.fn();
const mockItems = [reviewLine(1)];
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('@/hooks/useDispatchForm', () => ({
  useDispatchForm: () => ({
    header: { disp_no: mockDispNo, disp_date: '2026-10-01', customer_id: 'c1', customer_name: 'Fictional Traders', registration: '', note: '' },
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

jest.mock('@/components/ConfirmDialog', () => ({
  ConfirmDialog: (props: { visible: boolean; title: string; confirmText?: string; onConfirm: () => void }) => {
    const { View, Pressable } = require('react-native');
    return props.visible ? (
      <View accessible role="alertdialog" accessibilityLabel={props.title}>
        <Pressable role="button" accessibilityLabel={props.confirmText} onPress={props.onConfirm} />
      </View>
    ) : null;
  },
}));
jest.mock('@/components/DocumentSuccessDialog', () => ({
  DocumentSuccessDialog: (props: { isVisible: boolean; onSharePDF: () => void }) => {
    const { View, Pressable } = require('react-native');
    return props.isVisible ? (
      <View accessible role="alertdialog" accessibilityLabel="Dispatch created">
        <Pressable role="button" accessibilityLabel="Share PDF" onPress={props.onSharePDF} />
      </View>
    ) : null;
  },
}));
jest.mock('@/components/DispatchStepIndicator', () => ({ DispatchStepIndicator: () => null, dispatchSteps: () => [] }));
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

const createAndShare = async (dispNo: string) => {
  mockDispNo = dispNo;
  mockSubmitForm.mockResolvedValue({ success: true, dispatchId: '88888888-2222-4333-8444-555555555555', orderLinesLeft: null, failedPhotos: [] });
  const sharedBefore = jest.mocked(downloadAndSharePDF).mock.calls.length;
  const user = userEvent.setup({ delay: 0 });
  await render(<DispatchItemsStep mode="create" />);
  await user.press(screen.getByRole('button', { name: 'Create dispatch' }));
  const confirm = await screen.findByRole('alertdialog', { name: /^Create dispatch/ });
  await user.press(within(confirm).getByRole('button', { name: 'Create dispatch' }));
  await user.press(await screen.findByRole('button', { name: 'Share PDF' }));
  await waitFor(() => expect(jest.mocked(downloadAndSharePDF).mock.calls.length).toBe(sharedBefore + 1));
  await screen.unmount();
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.mocked(generateDispatchPDF).mockResolvedValue({ success: true, pdfUrl: 'https://example.invalid/doc.pdf' } as never);
  jest.mocked(downloadAndSharePDF).mockResolvedValue({ success: true } as never);
});
afterEach(() => jest.restoreAllMocks());

describe('Dispatch items step: the PDF file name', () => {
  it.each(nameCases('Dispatch'))('$label gives the whole number in the name', async ({ number, expected }) => {
    await createAndShare(number);
    expect(generateDispatchPDF).toHaveBeenCalledWith(number);
    expect(downloadAndSharePDF).toHaveBeenCalledTimes(1);
    expect(downloadAndSharePDF).toHaveBeenCalledWith('https://example.invalid/doc.pdf', expected);
  });

  it('two dispatches of different years get different names, and every name is a safe file name', async () => {
    const [first, second] = nameCases('Dispatch');
    await createAndShare(first.number);
    await createAndShare(second.number);
    const names = jest.mocked(downloadAndSharePDF).mock.calls.map((call) => call[1] as string);
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    expectSafeNames(names);
  });
});
