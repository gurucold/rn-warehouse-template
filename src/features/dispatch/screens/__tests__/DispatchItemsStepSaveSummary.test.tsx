/**
 * Dispatch items step save summary & packaging (WH-444, migrated from DispatchReviewStepSections):
 * Create confirm dialog, Edit save with/without order notes (`router.dismissTo`), and lot packaging (D18) in the
 * table rows and total spoken label.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { DispatchItemsStep } from '@/features/dispatch/screens/DispatchItemsStep';
import { showToast } from '@/utils/toast';
import { getGRNDetailById } from '@/features/dispatch/services/grnDetailService';
import { setLanguage } from '@/i18n';
import { reviewHeader, reviewLine } from '@/tests/helpers/dispatchReviewFixtures';

const mockForm = {
  header: { ...reviewHeader },
  items: [reviewLine(1), reviewLine(2)] as ReturnType<typeof reviewLine>[],
  images: [] as { id: string; file_name: string; image_url: string; upload_status: string }[],
  isSaving: false,
  isLoading: false,
  isReloading: false,
  isCheckingAnswer: false,
  isGeneratingNumber: false,
  invoicedNumber: null,
  numberHint: null,
  numberReason: null,
  isCreateMode: true,
  dispatchId: 'd1',
  submitForm: jest.fn(),
  getLoadedUpdatedAt: jest.fn(),
  reloadDispatch: jest.fn(),
  updateHeaderField: jest.fn(),
  handleDispNoChange: jest.fn(),
  navigateToStep: jest.fn(),
  resetFormState: jest.fn(),
  addImageToForm: jest.fn(),
  updateImageUploadProgress: jest.fn(),
  updateImageUploadStatus: jest.fn(),
  removeImageFromForm: jest.fn(),
  validationErrors: {},
};

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('@/hooks/useDispatchForm', () => ({ useDispatchForm: () => mockForm }));
let mockDialogs: Record<string, { visible: boolean; title: string; onConfirm: () => unknown; onDismissed?: () => void }> = {};
jest.mock('@/components/ConfirmDialog', () => ({
  ConfirmDialog: (props: { visible: boolean; title: string; onConfirm: () => unknown; onDismissed?: () => void }) => {
    mockDialogs[props.title] = props;
    return props.visible ? require('react').createElement(require('react-native').Text, { accessibilityRole: 'alert' }, props.title) : null;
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
  useLocalSearchParams: () => ({ id: 'route-dispatch' }),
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
  unpreparedDispatchPhotos: () => 'ready',
  generateTempDispatchId: () => 'temp_dispatch_fixture',
  deleteDispatchImage: jest.fn(),
  prepareDispatchImageForDeferredUpload: jest.fn(),
  uploadDispatchImage: jest.fn(),
}));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailById: jest.fn(), getGRNDetailByNumber: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printDispatchRange: jest.fn() }));
jest.mock('@/services/pdf-service', () => ({ generateDispatchPDF: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));

const show = async (mode: 'create' | 'edit' = 'create') => {
  mockForm.isCreateMode = mode === 'create';
  await render(<DispatchItemsStep mode={mode} />);
};
beforeEach(() => {
  jest.clearAllMocks();
  mockForm.items = [reviewLine(1), reviewLine(2)];
  mockForm.images = [];
  mockDialogs = {};
  jest.mocked(getGRNDetailById).mockResolvedValue({ success: true, data: { grn: {}, items: [{ id: 'l1', stock: 40 }, { id: 'l2', stock: 40 }] } } as unknown as Awaited<ReturnType<typeof getGRNDetailById>>);
});
afterEach(() => {
  setLanguage('en');
});

const press = async (name: string | RegExp) => { await userEvent.setup({ delay: 0 }).press(screen.getByRole('button', { name })); };

describe('save confirmation in create mode', () => {
  it('the bottom bar says "Create dispatch"; the confirm dialog opens from it', async () => {
    await show('create');

    expect(screen.queryByText('Create dispatch I0042?')).not.toBeOnTheScreen();
    await press('Create dispatch');
    expect(screen.getByText('Create dispatch I0042?')).toBeOnTheScreen();
  });
});

describe('save confirmation and navigation in edit mode', () => {
  it('says "Save dispatch"', async () => {
    await show('edit');

    expect(screen.getByRole('button', { name: 'Save dispatch' })).toBeOnTheScreen();
  });

  it('after the save of an edit that carries order notes, the success dialog goes to the dispatch page', async () => {
    mockForm.submitForm.mockResolvedValue({ success: true, orderSynced: true });
    await show('edit');
    await press('Save dispatch');
    await act(async () => { await mockDialogs['Save changes to dispatch I0042?'].onConfirm(); });
    await act(async () => { Object.values(mockDialogs).forEach((dialog) => dialog.onDismissed?.()); });
    expect(screen.getByText('Dispatch I0042 saved')).toBeOnTheScreen();
    await act(async () => { await mockDialogs['Dispatch I0042 saved'].onConfirm(); });
    expect(router.dismissTo).toHaveBeenCalledWith('/dispatch-details/route-dispatch');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('after the save of an edit with no order notes, no dialog: a toast names the dispatch and the page is shown', async () => {
    mockForm.submitForm.mockResolvedValue({ success: true });
    await show('edit');
    await press('Save dispatch');
    await act(async () => { await mockDialogs['Save changes to dispatch I0042?'].onConfirm(); });
    await act(async () => { Object.values(mockDialogs).forEach((dialog) => dialog.onDismissed?.()); });
    expect(screen.queryByText('Dispatch I0042 saved')).not.toBeOnTheScreen();
    expect(showToast).toHaveBeenCalledWith('Dispatch I0042 saved.');
    expect(router.dismissTo).toHaveBeenCalledWith('/dispatch-details/route-dispatch');
  });
});

describe('the lots\' packaging (D18)', () => {
  const withPackaging = (...packagings: string[]) => {
    mockForm.items = packagings.map((packaging, n) => ({ ...reviewLine(n + 1), grnItems_packaging: packaging }));
  };

  it('a Box line and the total read "boxes"', async () => {
    withPackaging('Box', 'Box');
    await show('create');
    expect(screen.getByLabelText('GRN A101, Received 100 boxes, Fictional item 1, Package mark M1, Rack R1, 50 kg each, 5 boxes')).toBeOnTheScreen();
    expect(screen.getByLabelText('Total: 2 item lines from 2 GRNs, 10 boxes dispatched')).toBeOnTheScreen();
  });

  it('lots counted in different things total in "units"; a lot of another packaging stays a bag', async () => {
    withPackaging('Box', 'Crate');
    await show('create');
    expect(screen.getByLabelText('Total: 2 item lines from 2 GRNs, 10 units dispatched')).toBeOnTheScreen();
    expect(screen.getByLabelText(/Fictional item 2,.*5 crates/)).toBeOnTheScreen();

    withPackaging('Jute', 'Unit');
    await screen.unmount();
    await show('create');
    expect(screen.getByLabelText('Total: 2 item lines from 2 GRNs, 10 units dispatched')).toBeOnTheScreen();
  });

  it('counts distinct grns_id values with the same GRN number as separate GRNs on the step summary (WH-542)', async () => {
    mockForm.items = [
      { ...reviewLine(1, { grn: 'A101' }), grns_id: 'g1' },
      { ...reviewLine(2, { grn: 'A101' }), grns_id: 'g2' },
    ];
    await show('create');
    expect(screen.getByLabelText('Total: 2 item lines from 2 GRNs, 10 bags dispatched')).toBeOnTheScreen();
  });
});
