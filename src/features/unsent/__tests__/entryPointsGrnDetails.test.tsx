/**
 * WH-576 slice 4 (contract section 2 "Entry points" 3 and 6; section 5 cases A1c, E12c and E6; risk R5): GRN details at
 * the record limit. "Edit" and "Create dispatch" show the limit dialog and open nothing, with NOTHING unsent, which today
 * never refuses (Product P2: a dispatch is stopped like a GRN). With no copy on the phone (contract
 * "No copy (R5)"): connected, both open as today; with the connection gone, Edit shows the same dialog and "Create
 * dispatch" is not offered.
 *
 * Real: the GRN details page and its Overview tab (harness of src/tests/components/GrnDetailsStartDispatchOrder.test.tsx),
 * `refuseAtLimit`, the gate, the unsent store and its file, the sync snapshot, the dispatch form slice, i18n. Faked at the
 * edge: the facility's answers for the GRN, expo-sqlite, files, NetInfo, the dialog and the router.
 */
import React from 'react';
import { configureStore } from '@reduxjs/toolkit';
import { render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import GRNDetailScreen from '../../../../app/grn-details/[id]';
import dispatchFormReducer from '@/store/slices/dispatchFormSlice';
import { getGRNServerSummaries } from '@/services/grn-server-summaries';
import { setLanguage } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { dialogs, justSynced, limitReached, noCopy, noCopyOffline, resetPhone, seedUnsent, startPhone, stopPhone, updatedDialog, WORDS } from '@/tests/unsent/entryPointScreen';

jest.mock('react-redux', () => ({ useSelector: () => undefined, useDispatch: () => () => undefined }));
jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.sqlite(), { virtual: true });
jest.mock('expo-secure-store', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.secureStore());
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());
jest.mock('@react-native-community/netinfo', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.netinfo());
jest.mock('@/config/lanTransport', () => ({ ...require('@/tests/phoneCopy/phoneEnv').mockFactories.lan(), setLanContext: () => undefined }));
jest.mock('@/config/supabaseConfig', () => {
  const base = require('@/tests/phoneCopy/phoneEnv').mockFactories.supabase();
  const client = async () => ({
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      const unsent = require('@/tests/unsent/unsentPhone') as typeof import('@/tests/unsent/unsentPhone');
      unsent.server.calls.push({ name, args });
      return unsent.server.answers[name]?.(args) ?? unsent.NO_NETWORK;
    },
  });
  return { ...base, getAuthenticatedClient: client, getSupabaseClient: client };
});
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));

// The page's harness (GrnDetailsStartDispatchOrder.test.tsx).
const mockGetGRNDetails = jest.fn();
const CUSTOMER = 'cust-0001';
let mockStore: { dispatch: (a: unknown) => unknown; getState: () => any; subscribe: (l: () => void) => () => void };

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'grn-1' }),
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  Stack: { Screen: () => null },
  useFocusEffect: jest.fn(),
}));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true })),
}));
jest.mock('@/config/nativeHandoff', () => ({ withNativeHandoff: (fn: () => unknown) => fn() }));
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-paper', () => ({ Portal: ({ children }: any) => children, Snackbar: () => null }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => (action: unknown) => mockStore.dispatch(action),
  useAppStore: () => mockStore,
  useAppSelector: (selector: (s: unknown) => unknown) => selector(mockStore.getState()),
}));
jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ canCreate: true, canUpdate: true, canDelete: true, isCustomer: false }),
}));
jest.mock('@/hooks/useRoleBasedAccess', () => ({
  useRoleBasedAccess: () => ({ role: 'staff', canManageOrders: true, isCustomerAccount: false, assignedCustomerIds: [] }),
}));
jest.mock('@/hooks/useBackHandler', () => ({ useBackHandler: jest.fn() }));
// `useNeedsConnection` is the real hook here (the page's harness stubs it): it reads the phone's own connection flag.
jest.mock('@/components/skeletons', () => ({ DetailSkeleton: () => null }));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/features/grn/components/LostAnswerNotice', () => ({ LostAnswerNotice: () => null }));
jest.mock('@/services/pdf-service', () => ({ generateGRNPDF: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/services/invoice-service', () => ({ getGrnInvoiceRows: jest.fn(async () => ({ success: true, invoices: [] })) }));
jest.mock('@/components/common/invoiceTable', () => ({ invoiceTableFrom: jest.fn(() => []) }));
jest.mock('@/services/orderEffects', () => ({
  parseOrderEffects: jest.fn(() => []),
  previewDeleteGrn: jest.fn(),
  withOrderEffects: (text: string) => text,
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn(), askAlert: jest.fn() }));
jest.mock('@/services/grn-detail-service', () => ({
  getGRNDetails: (...args: unknown[]) => mockGetGRNDetails(...args),
  getGRNItemDispatches: jest.fn(async () => ({ success: true, data: { dispatches: [] } })),
  deleteGRN: jest.fn(),
  settleLostDelete: jest.fn(),
  photoPathsOf: jest.fn(() => []),
  removeGRNPhotoFiles: jest.fn(),
}));
jest.mock('@/services/grn-server-summaries', () => ({
  ...jest.requireActual('@/services/grn-server-summaries'),
  getGRNServerSummaries: jest.fn(),
}));
jest.mock('@/features/grn/services/imageUploadService', () => ({ uploadGRNImage: jest.fn(), deleteGRNImage: jest.fn() }));
// Real: GRNOverviewTab (where "Create dispatch" is drawn). Stand-ins: the hero, the tab bar and the other tabs.
jest.mock('@/components/grn-details', () => ({
  ...jest.requireActual('@/components/grn-details'),
  GRNHeroHeader: () => null,
  GRNTabNavigator: (props: { onTabChange: (tab: string) => void }) => {
    const { Pressable, Text } = require('react-native');
    return ['overview', 'images'].map((tab) => (
      <Pressable key={tab} accessibilityRole="button" accessibilityLabel={`${tab} tab`} onPress={() => props.onTabChange(tab)}>
        <Text>{tab}</Text>
      </Pressable>
    ));
  },
  GRNItemsTab: () => null,
  GRNDispatchesTab: () => null,
  GRNInvoicesTab: () => null,
  GRNImagesTab: () => null,
}));

const DETAILS = {
  success: true,
  data: {
    grn: {
      id: 'grn-1', gr_no: 'A0301', date: '2026-12-01', processed_header_images: [],
      items: [{ id: 'lot-1', item_id: 'item-1', item_name: 'Fictional Peas', quantity: 400, stock: 400, original_quantity: 400, packaging: 'boxes', processed_images: [] }],
      statistics: { total_stock: 400, total_quantity: 400 },
      customer_details: { id: CUSTOMER, name: 'Asha Fictional Traders' },
      invoices_summary: { total_invoices: 0, total_amount: 0, invoice_numbers: [] },
      dispatches_summary: { total_dispatches: 0, dispatch_numbers: [] },
    },
  },
};
const user = () => userEvent.setup({ delay: 0 });

/** GRN A0301's details with the Overview tab drawn. */
const openDetails = async () => {
  mockGetGRNDetails.mockResolvedValue(DETAILS);
  await render(<GRNDetailScreen />);
  await user().press(await screen.findByRole('button', { name: 'overview tab' }));
  await screen.findByTestId('grn-details-edit');
};
const pressEdit = async () => user().press(screen.getByTestId('grn-details-edit'));
const pressCreateDispatch = async () => user().press(await screen.findByRole('button', { name: 'Create dispatch for Asha Fictional Traders' }));
const formOpened = () => jest.mocked(router.push).mock.calls.map(([to]) => to);

beforeAll(startPhone);
beforeEach(async () => {
  jest.clearAllMocks();
  mockStore = configureStore({
    reducer: {
      dispatchForm: dispatchFormReducer,
      auth: () => ({ user: { id: 'u' }, session: {}, userProfile: { id: 'profile-1', role: 'staff' } }),
      theme: () => ({ preference: 'light', brand: 'orange' }),
    },
    middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }),
  }) as unknown as typeof mockStore;
  jest.mocked(getGRNServerSummaries).mockResolvedValue({
    invoices_summary: { total_invoices: 0, total_amount: 0, invoice_numbers: [] },
    dispatches_summary: { total_dispatches: 0, dispatch_numbers: [] },
  } as never);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await resetPhone();
});
afterEach(async () => {
  jest.restoreAllMocks();
  await setLanguage('en');
});
afterAll(stopPhone);

describe('A1c: Edit on GRN details (entry point 3)', () => {
  it('A1c: at the limit with nothing unsent, the dialog shows and the edit form does not open', async () => {
    limitReached();
    await openDetails();
    await pressEdit();
    expect(dialogs()).toEqual([updatedDialog()]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('A1c: at the limit with 1 item unsent, the dialog names it and offers "Unsent items"', async () => {
    limitReached();
    await seedUnsent(1);
    await openDetails();
    await pressEdit();
    expect(dialogs()).toEqual([{ title: WORDS.en.title, message: WORDS.en.messageOne, buttons: [WORDS.en.unsentItems, WORDS.en.close] }]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('A1c in Gujarati: 3 items unsent, the dialog in Gujarati with Gujarati digits', async () => {
    await setLanguage('gu');
    limitReached();
    await seedUnsent(3);
    await openDetails();
    await pressEdit();
    expect(dialogs()).toEqual([{ title: WORDS.gu.title, message: WORDS.gu.messageThree, buttons: [WORDS.gu.unsentItems, WORDS.gu.close] }]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('A1c control: just synced, Edit opens the edit form of this GRN', async () => {
    justSynced();
    await openDetails();
    await pressEdit();
    expect(showAlert).not.toHaveBeenCalled();
    expect(formOpened()).toEqual(['/grn-edit/grn-1/step1']);
  });

  it('R5: no copy on the phone and the connection gone: the limit dialog shows and the edit form does not open', async () => {
    noCopy();
    await openDetails();
    await noCopyOffline();
    await pressEdit();
    expect(dialogs()).toEqual([updatedDialog()]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('R5 control: no copy on a connected phone: Edit opens the edit form', async () => {
    noCopy();
    await openDetails();
    await pressEdit();
    expect(showAlert).not.toHaveBeenCalled();
    expect(formOpened()).toEqual(['/grn-edit/grn-1/step1']);
  });
});

describe('E12c: "Create dispatch" on GRN details (entry point 6)', () => {
  it('E12c: at the limit with nothing unsent it is refused like a GRN: the dialog, no form, and the dispatch form is not filled', async () => {
    limitReached();
    await openDetails();
    const before = mockStore.getState().dispatchForm;
    await pressCreateDispatch();
    expect(dialogs()).toEqual([updatedDialog()]);
    expect(router.push).not.toHaveBeenCalled();
    expect(mockStore.getState().dispatchForm).toEqual(before);
  });

  it('E12c: at the limit with 1 item unsent, the dialog names it and offers "Unsent items"', async () => {
    limitReached();
    await seedUnsent(1);
    await openDetails();
    await pressCreateDispatch();
    expect(dialogs()).toEqual([{ title: WORDS.en.title, message: WORDS.en.messageOne, buttons: [WORDS.en.unsentItems, WORDS.en.close] }]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('E12c control: just synced, the dispatch form opens for the GRN\'s customer', async () => {
    justSynced();
    await openDetails();
    await pressCreateDispatch();
    expect(showAlert).not.toHaveBeenCalled();
    expect(formOpened()).toEqual(['/dispatch-form/step1']);
    expect(JSON.stringify(mockStore.getState().dispatchForm)).toContain(CUSTOMER);
  });

  // With no connection "Create dispatch" is not offered at all (WH-481 criterion 3), so no dialog can show here; what the
  // contract's "No copy (R5)" needs of this entry point is that no dispatch can be started.
  it('R5: no copy on the phone and the connection gone: "Create dispatch" is not offered', async () => {
    noCopy();
    await openDetails();
    expect(await screen.findByRole('button', { name: 'Create dispatch for Asha Fictional Traders' })).toBeOnTheScreen();
    await noCopyOffline();
    expect(screen.queryByRole('button', { name: /^Create dispatch/ })).not.toBeOnTheScreen();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('R5 control: no copy on a connected phone: the dispatch form opens', async () => {
    noCopy();
    await openDetails();
    await pressCreateDispatch();
    expect(showAlert).not.toHaveBeenCalled();
    expect(formOpened()).toEqual(['/dispatch-form/step1']);
  });
});
