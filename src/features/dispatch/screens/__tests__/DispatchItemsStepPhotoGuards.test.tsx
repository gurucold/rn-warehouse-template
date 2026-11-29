/**
 * Dispatch items step, photos (WH-444): Create is held while a photo is still being prepared or
 * its preparation failed (the raw camera file is never uploaded), and 'Continue without
 * them' gives the failed photos up so their files on the phone go.
 */
import React from 'react';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { DispatchItemsStep } from '@/features/dispatch/screens/DispatchItemsStep';
import { uploadDeferredDispatchImages, giveUpDispatchPhotos } from '@/features/dispatch/services/dispatchImageService';
import { showAlert } from '@/utils/alert';
import { abandonLocalPhotoUpload, releaseLocalPhotos } from '@/utils/localPhotoFiles';
import { reviewLine } from '@/tests/helpers/dispatchReviewFixtures';

const mockSubmitForm = jest.fn();
const mockItems = [reviewLine(1)];
let mockImages: Array<Record<string, unknown>> = [];

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('@/hooks/useDispatchForm', () => ({
  useDispatchForm: () => ({
    header: { disp_no: 'I0042', disp_date: '2026-10-01', customer_id: 'c1', customer_name: 'Fictional Traders', registration: '', note: '' },
    items: mockItems,
    images: mockImages,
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
  ConfirmDialog: (props: {
    visible: boolean;
    title: string;
    confirmText?: string;
    cancelText?: string;
    onConfirm: () => void;
    onCancel: () => void;
    onDismissed?: () => void;
  }) => {
    const React = require('react');
    const { View, Pressable } = require('react-native');
    const wasVisible = React.useRef(false);
    React.useEffect(() => {
      if (wasVisible.current && !props.visible) props.onDismissed?.();
      wasVisible.current = props.visible;
    });
    return props.visible ? (
      <View accessible role="alertdialog" accessibilityLabel={props.title}>
        <Pressable role="button" accessibilityLabel={props.confirmText} onPress={props.onConfirm} />
        <Pressable role="button" accessibilityLabel={props.cancelText} onPress={props.onCancel} />
      </View>
    ) : null;
  },
}));
jest.mock('@/components/DocumentSuccessDialog', () => ({ DocumentSuccessDialog: 'DocumentSuccessDialog' }));
jest.mock('@/components/DispatchStepIndicator', () => ({ DispatchStepIndicator: () => null, dispatchSteps: () => [] }));
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/features/dispatch/components/ChooseGoodsSheet', () => ({ ChooseGoodsSheet: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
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
  unpreparedDispatchPhotos: jest.requireActual('@/features/dispatch/services/dispatchImageService').unpreparedDispatchPhotos,
  uploadDeferredDispatchImages: jest.fn(),
  giveUpDispatchPhotos: jest.fn(),
  generateTempDispatchId: () => 'temp_dispatch_fixture',
  deleteDispatchImage: jest.fn(),
  prepareDispatchImageForDeferredUpload: jest.fn(),
  uploadDispatchImage: jest.fn(),
}));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailByNumber: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printDispatchRange: jest.fn() }));
jest.mock('@/services/pdf-service', () => ({ generateDispatchPDF: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/localPhotoFiles', () => ({ releaseLocalPhotos: jest.fn(async () => 0), abandonLocalPhotoUpload: jest.fn() }));

const photo = (id: string, status: string) => ({ id, file_name: `${id}.webp`, image_url: `file:///cache/${id}.webp`, upload_status: status });
const user = () => userEvent.setup({ delay: 0 });
const confirmDialog = () => screen.getByRole('alertdialog', { name: 'Create dispatch I0042?' });
const pressCreate = async (u: ReturnType<typeof user>) => {
  await u.press(screen.getByRole('button', { name: 'Create dispatch' }));
};

beforeEach(() => { jest.clearAllMocks(); });

it('holds Create while a photo is still being prepared, and opens no confirm dialog', async () => {
  mockImages = [photo('temp_a', 'completed'), photo('temp_b', 'uploading')];
  await render(<DispatchItemsStep mode="create" />);
  await pressCreate(user());
  expect(showAlert).toHaveBeenCalledWith('Photos are still being prepared', 'Wait a moment for the photos to finish, then save again.');
  expect(screen.queryByRole('alertdialog')).not.toBeOnTheScreen();
});

it('holds Create for a photo whose preparation failed (an over-size file is not sent)', async () => {
  mockImages = [photo('temp_a', 'completed'), photo('temp_b', 'failed')];
  await render(<DispatchItemsStep mode="create" />);
  await pressCreate(user());
  expect(showAlert).toHaveBeenCalledWith("A photo couldn't be prepared", 'Remove the photo marked as failed, or add it again, then save.');
  expect(screen.queryByRole('alertdialog')).not.toBeOnTheScreen();
});

it('opens the confirm dialog when every photo is prepared', async () => {
  mockImages = [photo('temp_a', 'completed')];
  await render(<DispatchItemsStep mode="create" />);
  await pressCreate(user());
  expect(showAlert).not.toHaveBeenCalled();
  expect(confirmDialog()).toBeOnTheScreen();
});

it('Continue without photos abandons the failed uploads and releases their files', async () => {
  const failed = [photo('temp_a', 'completed'), photo('temp_b', 'completed')];
  mockImages = failed;
  mockSubmitForm.mockResolvedValue({ success: true, dispatchId: 'd1', failedPhotos: failed });
  const u = user();
  await render(<DispatchItemsStep mode="create" />);
  await pressCreate(u);
  await u.press(within(confirmDialog()).getByRole('button', { name: 'Create dispatch' }));
  const dialog = await screen.findByRole('alertdialog', { name: 'Photos not uploaded' });
  expect(releaseLocalPhotos).not.toHaveBeenCalled();
  await u.press(within(dialog).getByRole('button', { name: 'Continue without them' }));
  expect(abandonLocalPhotoUpload).toHaveBeenCalledWith('file:///cache/temp_a.webp');
  expect(abandonLocalPhotoUpload).toHaveBeenCalledWith('file:///cache/temp_b.webp');
  expect(giveUpDispatchPhotos).toHaveBeenCalledWith('d1', failed);
  expect(releaseLocalPhotos).toHaveBeenCalledWith(['file:///cache/temp_a.webp', 'file:///cache/temp_b.webp']);
  expect(uploadDeferredDispatchImages).not.toHaveBeenCalled();
});
