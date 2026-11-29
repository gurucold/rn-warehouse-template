/**
 * The dispatch items step in all four themes (brand x mode), in a new dispatch and in an edited one whose stock read
 * failed: every surface and text colour comes from a token, never a literal or a brand fill (WH-444).
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { BRANDS, getTokens, type Mode } from '@/theme/tokens';
import { DispatchItemsStep } from '@/features/dispatch/screens/DispatchItemsStep';
import { getGRNDetailByNumber } from '@/features/dispatch/services/grnDetailService';
import { reviewHeader, reviewLine } from '@/tests/helpers/dispatchReviewFixtures';

let mockState = { theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } };
const mockForm = {
  header: { ...reviewHeader },
  items: [reviewLine(1), reviewLine(2)] as ReturnType<typeof reviewLine>[],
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

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 411, height: 891, scale: 2.6, fontScale: 1 }),
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('@/hooks/useDispatchForm', () => ({ useDispatchForm: () => mockForm }));
jest.mock('@/components/ConfirmDialog', () => ({ ConfirmDialog: 'ConfirmDialog' }));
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
  uploadDeferredDispatchImages: jest.fn(),
  unpreparedDispatchPhotos: () => 'ready',
  generateTempDispatchId: () => 'temp_dispatch_fixture',
  deleteDispatchImage: jest.fn(),
  prepareDispatchImageForDeferredUpload: jest.fn(),
  uploadDispatchImage: jest.fn(),
}));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailByNumber: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printDispatchRange: jest.fn() }));
jest.mock('@/services/pdf-service', () => ({ generateDispatchPDF: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));

const MODES: Mode[] = ['light', 'dark'];
const THEMES = BRANDS.flatMap((brand) => MODES.map((mode) => [brand, mode] as const));

type El = ReturnType<typeof screen.getByText>;
const renderIn = async (brand: string, mode: Mode, step: 'create' | 'edit') => {
  mockState = { theme: { preference: mode, brand }, auth: { userProfile: { id: 'u1', role: 'staff' } } };
  mockForm.isCreateMode = step === 'create';
  await render(<DispatchItemsStep mode={step} />);
};
afterEach(() => {
  jest.restoreAllMocks();
});

const byTestId = (id: string) => screen.getByTestId(id);
const textNamed = (text: string) => screen.getAllByText(text, { includeHiddenElements: true })[0];

type Json = { type: string; props: Record<string, unknown>; children: (Json | string)[] | null };
const filledWith = (color: string): unknown[] => {
  const found: unknown[] = [];
  const walk = (node: Json | string | null) => {
    if (!node || typeof node === 'string') return;
    if ((StyleSheet.flatten(node.props.style as never) as { backgroundColor?: string } | undefined)?.backgroundColor === color) found.push(node.props.testID);
    node.children?.forEach(walk);
  };
  [screen.toJSON()].flat().forEach((node) => walk(node as Json | null));
  return found;
};

describe.each(THEMES)('%s %s', (brand, mode) => {
  const t = getTokens(brand, mode);

  it('a new dispatch: the table card is surface.card with table.outline border and Total in text.primary', async () => {
    await renderIn(brand, mode, 'create');

    expect(byTestId('dispatch-items-table')).toHaveStyle({ backgroundColor: t.surface.card, borderColor: t.table.outline });
    expect(textNamed('Total')).toHaveStyle({ color: t.text.primary });
    expect(textNamed(' · 50 kg')).toHaveStyle({ color: t.text.secondary });
  });

  it('an edit whose stock read failed: StockReadError uses status.negative.text and Try again uses brand.tint', async () => {
    jest.mocked(getGRNDetailByNumber).mockResolvedValue({ success: false } as Awaited<ReturnType<typeof getGRNDetailByNumber>>);
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await renderIn(brand, mode, 'edit');

    const message = textNamed("Couldn't check the stock of these lots. Check your connection and try again.");
    expect(message).toHaveStyle({ color: t.status.negative.text });
    expect(textNamed('Try again')).toHaveStyle({ color: t.brand.tint });
  });

  it('never fills a surface with brand.fill except the primary button of the bottom bar', async () => {
    await renderIn(brand, mode, 'create');

    expect(filledWith(t.brand.fill)).toEqual(['dispatch-review-submit']);
  });
});
