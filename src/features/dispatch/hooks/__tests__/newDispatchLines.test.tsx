/**
 * WH-445: a new dispatch starts with no lines from an earlier form that was left unfinished. The real store, the real
 * "Create dispatch" opener and the real useDispatchForm are used; the lines table of step 2 is read through the store; only the network services and native modules are faked.
 */
import React from 'react';
import { render, renderHook, screen, userEvent } from '@testing-library/react-native';
import { configureStore } from '@reduxjs/toolkit';
import dispatchFormReducer, { addItems, resetForm } from '@/store/slices/dispatchFormSlice';
import listFilterReducer from '@/store/slices/listFilterSlice';
import { withGestures } from '@/tests/helpers/gestureRoot';
import type { DispatchItemData } from '@/types/dispatch.types';
import { registerDispatchForm } from '@/features/dispatch/utils/openDispatchForms';
import { reviewLine } from '@/tests/helpers/dispatchReviewFixtures';
import { useDispatchForm } from '@/hooks/useDispatchForm';
import DispatchTab from '../../../../../app/(tabs)/dispatch';

function makeStore() {
  return configureStore({
    reducer: {
      dispatchForm: dispatchFormReducer,
      // Read by the Dispatches list, which holds the create button (WH-674).
      listFilters: listFilterReducer,
      auth: () => ({ userProfile: { role: 'admin' } }),
      theme: () => ({ preference: 'light', brand: 'orange' }),
    },
  });
}
let mockStore: ReturnType<typeof makeStore>;

jest.mock('react-redux', () => ({ useStore: () => mockStore }));
jest.mock('@/store/hooks', () => {
  const { useSyncExternalStore } = require('react');
  return {
    useAppDispatch: () => mockStore.dispatch,
    useAppStore: () => mockStore,
    useAppSelector: (selector: (state: unknown) => unknown) =>
      useSyncExternalStore(mockStore.subscribe, () => selector(mockStore.getState())),
  };
});
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a), replace: jest.fn(), back: jest.fn() },
  useFocusEffect: (cb: () => void) => require('react').useEffect(cb, [cb]),
  useLocalSearchParams: () => ({}),
}));
jest.mock('@/features/dispatch/services/dispatchFormService', () => ({
  checkDispatchExists: jest.fn(),
  loadDispatchData: jest.fn(),
  getNextDispatchNumber: jest.fn(async () => 'DD0099'),
  createDispatch: jest.fn(),
  updateDispatch: jest.fn(),
  previewCreateDispatch: jest.fn(async () => null),
  previewUpdateDispatch: jest.fn(async () => null),
}));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canCreate: true }) }));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({ useNeedsConnection: () => false }));
// The real Dispatches list: "Create dispatch" is the button beside its search field (WH-674). Its own reads are never
// answered; the button is there while it loads.
jest.mock('@shopify/flash-list', () => ({ FlashList: 'FlashList' }));
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(async () => ({ rpc: () => new Promise(() => {}) })),
  getSupabaseClient: jest.fn(),
}));
jest.mock('@/hooks/useRoleBasedAccess', () => {
  const access = { canManageOrders: true, isCustomerAccount: false, assignedCustomerIds: [], role: 'admin' };
  return { useRoleBasedAccess: () => access };
});
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true }) }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/list/ListErrorBoundary', () => ({ ListErrorBoundary: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, top: 0 }) }));
jest.mock('@/components/DispatchStepIndicator', () => ({ DispatchStepIndicator: () => null, dispatchSteps: () => [] }));
jest.mock('@/components/DocumentSuccessDialog', () => ({ DocumentSuccessDialog: 'DocumentSuccessDialog' }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/features/grn/components/ImageUploadButton', () => ({ ImageUploadButton: 'ImageUploadButton' }));
jest.mock('@/features/grn/components/ImagePreviewGrid', () => ({ ImagePreviewGrid: 'ImagePreviewGrid' }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/hooks/useHaptics', () => ({ triggerSuccess: jest.fn(), triggerError: jest.fn(), triggerWarning: jest.fn() }));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailByNumber: jest.fn() }));
jest.mock('@/features/dispatch/services/dispatchImageService', () => ({
  uploadDeferredDispatchImages: jest.fn(),
  unpreparedDispatchPhotos: () => 'ready',
  generateTempDispatchId: () => 'temp_dispatch_fixture',
  deleteDispatchImage: jest.fn(),
  prepareDispatchImageForDeferredUpload: jest.fn(),
  uploadDispatchImage: jest.fn(),
}));
jest.mock('@/services/print-service', () => ({ printDispatchRange: jest.fn() }));
jest.mock('@/services/pdf-service', () => ({ generateDispatchPDF: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));

const line = (n: number) => reviewLine(n, { grn: `A20${n}` }) as unknown as DispatchItemData;

/** The person adds one line on the items step (its lines table shows the store's items). */
async function addOneLine() {
  const { result } = await renderHook(() => useDispatchForm({ mode: 'create' }));
  await React.act(async () => {
    result.current.addFormItems([line(9)]);
  });
}

describe('a new dispatch after an earlier form was left', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    mockStore = makeStore();
  });

  it('Create dispatch after an unfinished form with two lines: the form holds only the one line just added', async () => {
    // The earlier form: two lines, header filled, then left without discarding (its screens are gone, the store is kept).
    mockStore.dispatch(addItems([line(1), line(2)]));
    registerDispatchForm({ kind: 'create' })();

    await render(<DispatchTab />, withGestures);
    await userEvent.press(screen.getByRole('button', { name: 'Create dispatch' }));
    expect(mockPush).toHaveBeenCalledWith('/dispatch-form/step1');
    expect(mockStore.getState().dispatchForm.items).toHaveLength(0);

    await addOneLine();
    expect(mockStore.getState().dispatchForm.items).toHaveLength(1);
    expect(mockStore.getState().dispatchForm.items.map(item => item.unique_id)).toEqual(['u9']);
  });

  it('Create dispatch after an earlier form was discarded: the form holds only the one line just added', async () => {
    mockStore.dispatch(addItems([line(1), line(2)]));
    mockStore.dispatch(resetForm()); // Discard

    await render(<DispatchTab />, withGestures);
    await userEvent.press(screen.getByRole('button', { name: 'Create dispatch' }));

    await addOneLine();
    expect(mockStore.getState().dispatchForm.items).toHaveLength(1);
    expect(mockStore.getState().dispatchForm.items.map(item => item.unique_id)).toEqual(['u9']);
  });
});
