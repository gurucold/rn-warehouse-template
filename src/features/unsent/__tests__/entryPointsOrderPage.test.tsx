/**
 * WH-576 slice 4 (contract section 2 "Entry points" 7; section 5 cases E12c and E6; risk R5): the order page of one
 * business at the record limit. "Create dispatch" shows the limit dialog and opens nothing, with NOTHING unsent, which
 * today never refuses (Product P2: a dispatch is stopped like a GRN). With no copy on the phone (contract "No copy
 * (R5)"): connected, it opens as today; with the connection gone it is not offered.
 *
 * Real: the page (app/orders/[customerId].tsx), OrderManagement, OrderService, the dispatch form slice (harness of
 * src/tests/components/OrderPageActions.test.tsx), `refuseAtLimit`, the gate, the unsent store and its file, the sync
 * snapshot, i18n. Faked at the edge: the Supabase client's replies, expo-sqlite, files, NetInfo, the dialog and the router.
 */
import React from 'react';
import { configureStore } from '@reduxjs/toolkit';
import { render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import CustomerOrderScreen from '../../../../app/orders/[customerId]';
import authReducer, { setUserProfile } from '@/store/slices/authSlice';
import dispatchFormReducer from '@/store/slices/dispatchFormSlice';
import { setLanguage } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { dialogs, justSynced, limitReached, noCopy, noCopyOffline, resetPhone, seedUnsent, startPhone, stopPhone, updatedDialog, WORDS } from '@/tests/unsent/entryPointScreen';

const CUSTOMER = 'cust-0001';
const ORDER_NO = 'ORD-20261129-c217ee12';
let mockRpcHandlers: Record<string, (args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>> = {};
let mockStore: { dispatch: (a: unknown) => unknown; getState: () => any; subscribe: (l: () => void) => () => void };

jest.mock('react-redux', () => ({ useSelector: () => undefined, useDispatch: () => () => undefined }));
jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.sqlite(), { virtual: true });
jest.mock('expo-secure-store', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.secureStore());
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));

// The page's harness (OrderPageActions.test.tsx), over the phone's edges.
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ customerId: 'cust-0001' }),
  Stack: { Screen: (props: object) => { const { StackScreenMock } = require('@/tests/helpers/stackScreenMock'); return <StackScreenMock {...props} />; } },
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  useFocusEffect: jest.fn(),
}));
jest.mock('@/config/supabaseConfig', () => {
  const base = require('@/tests/phoneCopy/phoneEnv').mockFactories.supabase();
  const client = async () => ({
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      const handler = mockRpcHandlers[name];
      return handler ? handler(args) : { data: null, error: { message: `Unhandled RPC ${name}` } };
    },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { name: 'Fictional Traders', active: true, deleted_at: null }, error: null }) }) }) }),
  });
  return {
    ...base,
    getAuthenticatedClient: client,
    getSupabaseClient: client,
    getCurrentConfig: () => ({ url: 'https://warehouse.example.test', anonKey: 'fictional-key' }),
    getStoredToken: jest.fn(async () => 'fictional-token'),
    RequestTimeoutError: class RequestTimeoutError extends Error {},
  };
});
jest.mock('@/config/lanTransport', () => ({
  ...require('@/tests/phoneCopy/phoneEnv').mockFactories.lan(),
  onLanStatusChange: () => () => undefined,
  setLanContext: () => undefined,
  viaCurrentPath: (url: string) => url,
  toCanonicalUrl: (url: string) => url,
}));
jest.mock('@/config/sentryConfig', () => ({ setSentryUser: jest.fn(), clearSentryUser: jest.fn(), captureException: jest.fn(), captureMessage: jest.fn() }));
jest.mock('@react-native-community/netinfo', () => {
  const netinfo = require('@/tests/phoneCopy/phoneEnv').mockFactories.netinfo();
  return { ...netinfo, ...netinfo.default };
});
jest.mock('@/hooks/useNetworkStatus', () => ({
  useIsOffline: () => false,
  useNetworkStatus: () => ({ isConnected: true, type: 'wifi' }),
}));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnection: () => false,
  useNeedsConnectionV3: () => false,
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => (action: unknown) => mockStore.dispatch(action),
  useAppStore: () => mockStore,
  useAppSelector: (selector: (s: unknown) => unknown) => selector(mockStore.getState()),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('react-native-paper', () => ({ Surface: ({ children }: { children?: React.ReactNode }) => children, ActivityIndicator: 'ActivityIndicator' }));
jest.mock('@/hooks/useOrderLiveUpdates', () => ({ useOrderLiveUpdates: () => undefined }));
jest.mock('@/config/sessionLifecycle', () => ({ ...jest.requireActual('@/config/sessionLifecycle'), getSessionGeneration: () => 1, onSessionChange: () => () => undefined }));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/components/ChangeLogBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ItemCatalogBrowser', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/StockIndicator', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/skeletons/DetailSkeleton', () => ({ DetailSkeleton: () => require('react').createElement(require('react-native').Text, null, 'Loading') }));
jest.mock('@/components/RecentDispatchesSection', () => ({ __esModule: true, default: () => require('react').createElement(require('react-native').Text, null, 'Recent dispatches') }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn(), askAlert: jest.fn() }));

const LINE = {
  id: 'oline-1', order_id: 'order-1', grn_items_id: 'lot-1', grn_items_item_name: 'Apple', grn_items_packaging: 'Box',
  grn_items_package_mark: 'PM-1', current_stock: 400, grn_items_qty: 400, grn_items_rack: 'A-1', grn_items_weight: 20,
  grns_id: 'grn-1', grns_gr_no: 'A0301', grns_date: '2026-11-29', requested_quantity: 5, fulfilled_quantity: 0,
  item_status: 'PENDING', created_at: '2026-11-29T08:00:00Z', updated_at: '2026-11-29T08:00:00Z',
};
/** The facility has one open order of Fictional Traders with one line left to dispatch. */
const serve = () => {
  mockRpcHandlers = {
    get_customer_order: async () => ({ data: { exists: true, order_id: 'order-1', order_no: ORDER_NO, item_count: 1 }, error: null }),
    get_order_with_items: async () => ({
      data: {
        success: true,
        data: {
          order_data: {
            id: 'order-1', order_no: ORDER_NO, customer_id: CUSTOMER, customer_name: 'Fictional Traders', status: 'OPEN',
            updated_at: '2026-11-29T08:00:00Z', updated_by_display_name: 'Test Admin',
          },
          items: [LINE],
        },
      },
      error: null,
    }),
  };
};

const user = () => userEvent.setup({ delay: 0 });
const CREATE = { en: 'Create dispatch for Fictional Traders', gu: 'Fictional Traders માટે જાવક બનાવો' };
/** The page as a staff member, once its order is read, then "Create dispatch". */
const openAndCreate = async (language: 'en' | 'gu' = 'en') => {
  mockStore.dispatch(setUserProfile({ id: 'profile-1', role: 'staff', name: 'Asha Fictional', assignedCustomerIds: [], assignedCustomers: [], assignedCustomersStatus: 'loaded' } as never));
  await render(<CustomerOrderScreen />);
  await user().press(await screen.findByRole('button', { name: CREATE[language] }));
};

beforeAll(startPhone);
beforeEach(async () => {
  jest.clearAllMocks();
  mockStore = configureStore({
    reducer: { auth: authReducer, dispatchForm: dispatchFormReducer, theme: () => ({ preference: 'light', brand: 'orange' }) },
    middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }),
  }) as unknown as typeof mockStore;
  serve();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await resetPhone();
});
afterEach(async () => {
  await setLanguage('en');
  jest.restoreAllMocks();
});
afterAll(stopPhone);

describe('E12c: "Create dispatch" on an order (entry point 7)', () => {
  it('E12c: at the limit with nothing unsent it is refused like a GRN: the dialog, no form, no customer chosen', async () => {
    limitReached();
    await openAndCreate();
    expect(dialogs()).toEqual([updatedDialog()]);
    expect(router.push).not.toHaveBeenCalled();
    expect(mockStore.getState().dispatchForm.header.customer_id ?? '').toBe('');
  });

  it('E12c: at the limit with 3 items unsent, the dialog counts them and offers "Unsent items"', async () => {
    limitReached();
    await seedUnsent(3);
    await openAndCreate();
    expect(dialogs()).toEqual([{ title: WORDS.en.title, message: WORDS.en.messageThree, buttons: [WORDS.en.unsentItems, WORDS.en.close] }]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('E12c in Gujarati: 1 item unsent, the dialog in Gujarati with a Gujarati digit', async () => {
    await setLanguage('gu');
    limitReached();
    await seedUnsent(1);
    await openAndCreate('gu');
    expect(dialogs()).toEqual([{ title: WORDS.gu.title, message: WORDS.gu.messageOne, buttons: [WORDS.gu.unsentItems, WORDS.gu.close] }]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('E12c control: just synced, the dispatch form opens with the order\'s customer chosen', async () => {
    justSynced();
    await openAndCreate();
    expect(showAlert).not.toHaveBeenCalled();
    expect(jest.mocked(router.push).mock.calls.map(([to]) => to)).toEqual(['/dispatch-form/step1']);
    expect(mockStore.getState().dispatchForm.header.customer_id).toBe(CUSTOMER);
  });

  // With no connection "Create dispatch" is not drawn at all (WH-498, Design order-page-actions 3), so no dialog can show
  // here; what the contract's "No copy (R5)" needs of this entry point is that no dispatch can be started.
  it('R5: no copy on the phone and the connection gone: "Create dispatch" is not offered', async () => {
    noCopy();
    mockStore.dispatch(setUserProfile({ id: 'profile-1', role: 'staff', name: 'Asha Fictional', assignedCustomerIds: [], assignedCustomers: [], assignedCustomersStatus: 'loaded' } as never));
    await render(<CustomerOrderScreen />);
    expect(await screen.findByRole('button', { name: CREATE.en })).toBeOnTheScreen();
    await noCopyOffline();
    expect(screen.queryByRole('button', { name: /^Create dispatch/ })).not.toBeOnTheScreen();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('R5 control: no copy on a connected phone: the dispatch form opens', async () => {
    noCopy();
    await openAndCreate();
    expect(showAlert).not.toHaveBeenCalled();
    expect(jest.mocked(router.push).mock.calls.map(([to]) => to)).toEqual(['/dispatch-form/step1']);
  });
});
