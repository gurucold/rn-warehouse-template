/**
 * WH-702 (Design rules 1 to 6): coming back to the GRN items step from Review puts the cursor straight in Item, with the row at
 * its start. Where Item does not get the cursor on a fresh step (a locked line) no field gets it, and a return that is not
 * from Review (a dialog, the photo screen) keeps today's behaviour.
 *
 * The step, `HorizontalItemForm`, the saved-items sheet and the footer are real. Stand-ins: navigation (with a focus effect the
 * test can run again, as the navigator does when the step comes back into view), the store wiring, the item search field
 * (only its cursor is observed) and native modules.
 */
import React from 'react';
import { Keyboard, ScrollView } from 'react-native';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { configureStore, type UnknownAction } from '@reduxjs/toolkit';
import { router } from 'expo-router';
import { GrnItemsStep } from '@/features/grn/screens/GrnItemsStep';
import grnFormReducer, { addItem, type GRNItemData } from '@/store/slices/grnFormSlice';

const GRN_ID = '11111111-2222-4333-8444-555555555555';
const makeStore = (invoice: { id: string; invNo: string } | null = null) =>
  configureStore({
    reducer: { grnForm: grnFormReducer },
    preloadedState: { grnForm: { ...grnFormReducer(undefined, { type: 'init' }), invoice } as never },
    middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }),
  });
let mockStore = makeStore();
const mockDispatch = (action: UnknownAction) => mockStore.dispatch(action);
let mockMode: 'create' | 'edit' = 'create';

jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ isStaffRole: false }) }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, grnForm: mockStore.getState().grnForm }),
}));
jest.mock('@/hooks', () => ({
  useGRNForm: () => {
    const items = require('react').useSyncExternalStore(mockStore.subscribe, () => mockStore.getState().grnForm.items);
    return {
      header: { gr_no: 'A0010' },
      items,
      validationErrors: {},
      grnId: mockMode === 'edit' ? '11111111-2222-4333-8444-555555555555' : null,
      tempGrnId: null,
      isCreateMode: mockMode === 'create',
      resetFormState: jest.fn(),
    };
  },
}));
const mockFocusEffects = new Set<() => void>();
jest.mock('expo-router', () => {
  const mockRouter = { replace: jest.fn(), back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
  return {
    router: mockRouter,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => ({ id: '11111111-2222-4333-8444-555555555555' }),
    useFocusEffect: (callback: () => void) =>
      require('react').useEffect(() => {
        mockFocusEffects.add(callback);
        callback();
        return () => {
          mockFocusEffects.delete(callback);
        };
      }, [callback]),
  };
});
const mockItemFocus = jest.fn();
jest.mock('@/components/RemoteAutocompleteInput', () => {
  const mockReact = require('react');
  return {
    RemoteAutocompleteInput: mockReact.forwardRef((_props: unknown, ref: unknown) => {
      mockReact.useImperativeHandle(ref, () => ({ focus: mockItemFocus, blur: () => undefined, isFocused: () => false }));
      return null;
    }),
  };
});
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-image-picker', () => ({ requestCameraPermissionsAsync: jest.fn(), launchCameraAsync: jest.fn(), launchImageLibraryAsync: jest.fn() }));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
  __esModule: true,
  default: (props: { children?: React.ReactNode }) => require('react').createElement('Swipeable', null, props.children),
}));
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: (props: { children?: React.ReactNode }) => require('react').createElement('GHRoot', null, props.children),
}));
jest.mock('@/config/nativeHandoff', () => ({ withNativeHandoff: (run: () => unknown) => run() }));
jest.mock('@/features/grn/services/imageUploadService', () => ({
  deleteGRNImage: jest.fn(),
  generateTempGRNId: () => 'temp_grn_generated',
  uploadGRNItemImage: jest.fn(),
  validateImageFile: () => ({ valid: true }),
}));
jest.mock('@/utils/localPhotoFiles', () => ({ releaseLocalPhotos: jest.fn(async () => 0) }));
jest.mock('@/services/item-search-service', () => ({ searchItems: jest.fn(async () => []) }));

const row = (overrides: Partial<GRNItemData> = {}): GRNItemData => ({
  grn_trl_id: '55555555-2222-4333-8444-000000000001',
  item_table_id: '66666666-2222-4333-8444-000000000001',
  item_name: 'Fictional potato',
  packaging: 'Bag',
  qty: 11,
  stock: 11,
  weight: 50,
  rack: 'R1',
  package_mark: 'M1',
  trl_images: [],
  ...overrides,
});

// The entry row's scroll view is the jest mock's instance, whose scrollTo is one shared jest.fn (react-native's preset).
const mockScrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;
let user: ReturnType<typeof userEvent.setup>;
const later = () => act(async () => { jest.advanceTimersByTime(1000); });

async function mountStep(mode: 'create' | 'edit', item: GRNItemData = row(), invoice: { id: string; invNo: string } | null = null) {
  mockMode = mode;
  mockStore = makeStore(invoice);
  mockStore.dispatch(addItem(item));
  await render(<GrnItemsStep mode={mode} />);
  await later();
}
/** What the step did since: nothing of the mount counts. */
function forget() {
  mockItemFocus.mockClear();
  mockScrollTo.mockClear();
}
/** The navigator brings the step back into view. */
async function comeBack() {
  await act(async () => {
    for (const effect of [...mockFocusEffects]) effect();
  });
  await later();
}
/** The footer button to step 3: "Review", or "Next" where the GRN takes no new line. */
async function openReview() {
  await user.press(screen.getByRole('button', { name: /^(Review|Next)$/ }));
  await later();
  expect(router.push).toHaveBeenCalled();
}
/** The saved line put back into the form: the strip's link, then a tap on the row. */
async function reopenSavedLine() {
  await user.press(screen.getByRole('button', { name: /View 1 saved item/ }));
  await later();
  await user.press(screen.getAllByHintText('Opens this item for editing')[0]!);
  await later();
  expect(screen.getByText('Editing item')).toBeOnTheScreen();
}

beforeEach(() => {
  jest.useFakeTimers();
  user = userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
  jest.clearAllMocks();
  mockFocusEffects.clear();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  // requestAnimationFrame is the fake timers' own: Review opens a frame after the form was closed, as on a phone.
});
afterEach(async () => {
  await act(async () => { jest.runOnlyPendingTimers(); });
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('WH-702: back from Review', () => {
  it.each(['create', 'edit'] as const)('%s: the cursor goes to Item with the row at its start', async (mode) => {
    await mountStep(mode);
    forget();
    await openReview();
    // The field in use gave up the cursor before Review opened, and Item has not taken it yet.
    expect(Keyboard.dismiss).toHaveBeenCalled();
    expect(mockItemFocus).not.toHaveBeenCalled();

    await comeBack();

    expect(mockItemFocus).toHaveBeenCalledTimes(1);
    expect(mockScrollTo).toHaveBeenCalledWith({ x: 0, animated: true });
  });

  it('a return that is not from Review (a dialog, the photo screen) gives Item no cursor', async () => {
    await mountStep('create');
    forget();

    await comeBack();

    expect(mockItemFocus).not.toHaveBeenCalled();
  });

  it('counts once: a later return that is not from Review gives Item no cursor again', async () => {
    await mountStep('create');
    await openReview();
    await comeBack();
    forget();

    await comeBack();

    expect(mockItemFocus).not.toHaveBeenCalled();
  });

  it('a locked line left open: Review closes it, and the empty form of the way back has the cursor in Item', async () => {
    await mountStep('edit', row({ stock: 5, locks: { dispatched: true, invoiced: false } } as Partial<GRNItemData>));
    await reopenSavedLine();
    forget();
    await openReview();
    expect(mockItemFocus).not.toHaveBeenCalled();

    await comeBack();

    expect(screen.queryByText('Editing item')).not.toBeOnTheScreen();
    expect(mockItemFocus).toHaveBeenCalledTimes(1);
  });

  it('an invoiced GRN, which takes no new line: no field gets the cursor', async () => {
    await mountStep('edit', row(), { id: 'inv-1', invNo: '41' });
    forget();
    await openReview();

    await comeBack();

    expect(screen.getByText(/41/)).toBeOnTheScreen();
    expect(mockItemFocus).not.toHaveBeenCalled();
  });
});
