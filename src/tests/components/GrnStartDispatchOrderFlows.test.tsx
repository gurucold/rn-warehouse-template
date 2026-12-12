/**
 * WH-481 (test-first, written from product/tech/grn-details-start-dispatch-or-order.md and
 * product/specs/grn-details-start-dispatch-or-order.md; contract assertions fail RED until built).
 *
 * Covers the post-navigation flows for WH-481:
 *  - Criterion 4: `prepareCreateForCustomer` resets stale items/`source_order_id` and stores `initialChooseGoodsGrnId`;
 *    `DispatchItemsStep` in create mode auto-opens `ChooseGoodsSheet` with `initialOpenGrnId` and clears the one-shot flag;
 *    `ChooseGoodsSheet` expands the matching GRN card without ticking/adding any lot.
 *  - Criterion 5: `updateHeader` changing `customer_id` and `resetForm` clear `initialChooseGoodsGrnId` to `null`.
 *  - Criterion 6: `ChooseGoodsSheet` with `initialOpenGrnId` absent from loaded GRNs (no stock) auto-expands no card and
 *    shows remaining GRNs normally.
 *  - Criterion 7: `app/orders/[customerId].tsx` with `openAddGrnId`/`openAddGrnNo` auto-opens `ItemCatalogBrowser` once
 *    with `grnFilter={{ id, number }}` (closing leaves the order page open and `+` later opens full catalog with `grnFilter={null}`);
 *    `ItemCatalogBrowser` with `grnFilter` requests `grn_id: grnFilter.number` + `page_size: 500`, drains pages, filters
 *    strictly by GRN id (rejecting substring collisions like `A0010`), hides cross-GRN recent-items pills while scoped,
 *    and closing without confirming creates no order.
 */
import React from 'react';
import { configureStore, type UnknownAction } from '@reduxjs/toolkit';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import authReducer, { setUserProfile } from '@/store/slices/authSlice';
import * as dispatchFormSliceModule from '@/store/slices/dispatchFormSlice';
import dispatchFormReducer, { resetForm, updateHeader } from '@/store/slices/dispatchFormSlice';
import { DispatchItemsStep } from '@/features/dispatch/screens/DispatchItemsStep';
import { ChooseGoodsSheet } from '@/features/dispatch/components/ChooseGoodsSheet';
import {
  getCustomerGRNsWithStock,
  getGRNDetailById,
  getGRNPrefixesWithStock,
} from '@/features/dispatch/services/grnDetailService';
import CustomerOrderScreen from '../../../app/orders/[customerId]';
import ItemCatalogBrowser from '@/components/ItemCatalogBrowser';
import { OrderService } from '@/services/order-service';
import { t as tr } from '@/i18n';

const CUSTOMER = 'cust-0001';
const OTHER_CUSTOMER = 'cust-0002';

type StoreState = {
  dispatchForm: ReturnType<typeof dispatchFormReducer>;
  auth: ReturnType<typeof authReducer>;
  theme: { preference: 'light'; brand: 'orange' };
};

let mockStore: {
  dispatch: (action: UnknownAction) => UnknownAction;
  getState: () => StoreState;
  subscribe: (listener: () => void) => () => void;
};

let mockSearchParams: Record<string, string | undefined> = { id: 'route-dispatch' };
const mockRpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
let mockRpcHandlers: Record<string, (args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>> = {};

const chooseGoodsPropsCalls: Array<Record<string, unknown>> = [];
const itemCatalogPropsCalls: Array<Record<string, unknown>> = [];
let lastStepIndicatorOnCancel: (() => void) | undefined;

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockSearchParams,
  Stack: {
    Screen: (props: Record<string, unknown>) => {
      const { StackScreenMock } = require('@/tests/helpers/stackScreenMock');
      return <StackScreenMock {...props} />;
    },
  },
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn(), dismissTo: jest.fn(), canGoBack: jest.fn(() => true) },
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useFocusEffect: jest.fn(),
}));

jest.mock('react-redux', () => ({
  useStore: () => mockStore,
  useDispatch: () => (action: UnknownAction) => mockStore.dispatch(action),
  useSelector: (selector: (s: StoreState) => unknown) => {
    const { useSyncExternalStore } = require('react');
    return useSyncExternalStore(mockStore.subscribe, () => selector(mockStore.getState()));
  },
}));

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => (action: UnknownAction) => mockStore.dispatch(action),
  useAppStore: () => mockStore,
  useAppSelector: (selector: (s: StoreState) => unknown) => {
    const { useSyncExternalStore } = require('react');
    return useSyncExternalStore(mockStore.subscribe, () => selector(mockStore.getState()));
  },
}));

jest.mock('@/features/dispatch/components/ChooseGoodsSheet', () => {
  const actual = jest.requireActual('@/features/dispatch/components/ChooseGoodsSheet') as typeof import('@/features/dispatch/components/ChooseGoodsSheet');
  const Wrapped = (props: Record<string, unknown>) => {
    chooseGoodsPropsCalls.push(props);
    const Comp = actual.ChooseGoodsSheet as unknown as React.ComponentType<Record<string, unknown>>;
    return <Comp {...props} />;
  };
  return { ...actual, ChooseGoodsSheet: Wrapped, default: Wrapped };
});

jest.mock('@/components/ItemCatalogBrowser', () => {
  const actual = jest.requireActual('@/components/ItemCatalogBrowser') as { default: React.ComponentType<Record<string, unknown>> };
  const Wrapped = (props: Record<string, unknown>) => {
    itemCatalogPropsCalls.push(props);
    const Comp = actual.default;
    return <Comp {...props} />;
  };
  return { __esModule: true, default: Wrapped };
});

jest.mock('@gorhom/bottom-sheet', () => {
  const mockReact = require('react');
  return {
    BottomSheetModal: mockReact.forwardRef((props: { children?: React.ReactNode }, ref: React.Ref<unknown>) => {
      mockReact.useImperativeHandle(ref, () => ({ present: jest.fn(), dismiss: jest.fn() }));
      return mockReact.createElement('BottomSheet', null, props.children);
    }),
    BottomSheetBackdrop: () => null,
    BottomSheetFlatList: (props: {
      data: Array<{ id: string }>;
      onEndReached?: () => void;
      contentContainerStyle?: unknown;
      ListHeaderComponent?: React.ReactNode;
      ListEmptyComponent?: React.ReactNode;
      renderItem: (info: { item: { id: string } }) => React.ReactNode;
    }) =>
      mockReact.createElement(
        'CatalogList',
        { testID: 'catalog-list', onEndReached: props.onEndReached, contentContainerStyle: props.contentContainerStyle },
        props.ListHeaderComponent,
        props.data.length
          ? props.data.map(item => mockReact.createElement('CatalogItem', { key: item.id, testID: `catalog-item-${item.id}` }, props.renderItem({ item })))
          : props.ListEmptyComponent,
      ),
  };
});

jest.mock('@/config/supabaseConfig', () => {
  const client = async () => ({
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      mockRpcCalls.push({ name, args });
      const handler = mockRpcHandlers[name];
      return handler ? handler(args) : { data: null, error: { message: `Unhandled RPC ${name}` } };
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({ data: { name: 'Fictional Traders', active: true, deleted_at: null }, error: null }),
        }),
      }),
    }),
  });
  return {
    getAuthenticatedClient: client,
    getSupabaseClient: client,
    getCurrentConfig: () => ({ url: 'https://warehouse.example.test', anonKey: 'fictional-key' }),
    getStoredToken: jest.fn(async () => 'fictional-token'),
    RequestTimeoutError: class RequestTimeoutError extends Error {},
  };
});

jest.mock('@/config/lanTransport', () => ({
  getLanStatus: () => ({ state: 'off', url: null }),
  onLanStatusChange: () => () => undefined,
  setLanContext: () => undefined,
  viaCurrentPath: (url: string) => url,
  toCanonicalUrl: (url: string) => url,
}));
jest.mock('@/config/sentryConfig', () => ({ setSentryUser: jest.fn(), clearSentryUser: jest.fn(), captureException: jest.fn(), captureMessage: jest.fn() }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }), addEventListener: () => () => undefined },
}));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true, type: 'wifi' }) }));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnection: () => false,
  useNeedsConnectionV3: () => false,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('react-native-paper', () => ({ Surface: ({ children }: { children?: React.ReactNode }) => children, ActivityIndicator: 'ActivityIndicator', Portal: ({ children }: { children?: React.ReactNode }) => children, Snackbar: () => null }));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/hooks/useBelowCopyBar', () => ({
  useBelowCopyBar: () => false,
  useWindowInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({ KeyboardAwareScrollView: 'KeyboardAwareScrollView' }));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('@/components/DispatchStepIndicator', () => ({
  DispatchStepIndicator: (props: { onCancel?: () => void }) => {
    lastStepIndicatorOnCancel = props.onCancel;
    return null;
  },
  dispatchSteps: () => [],
}));
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/ConfirmDialog', () => ({ ConfirmDialog: () => null }));
jest.mock('@/components/DocumentSuccessDialog', () => ({ DocumentSuccessDialog: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/components/ChangeLogBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/StockIndicator', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/RecentItemsQuickAdd', () => ({
  __esModule: true,
  default: () => require('react').createElement('RecentItemsQuickAdd', { testID: 'recent-items-quick-add' }),
}));
jest.mock('@/components/skeletons/DetailSkeleton', () => ({ DetailSkeleton: () => null }));
jest.mock('@/components/RecentDispatchesSection', () => ({ __esModule: true, default: () => null }));
jest.mock('@/hooks/useOrderLiveUpdates', () => ({ useOrderLiveUpdates: () => undefined }));
jest.mock('@/config/sessionLifecycle', () => ({ ...jest.requireActual('@/config/sessionLifecycle'), getSessionGeneration: () => 1, onSessionChange: () => () => undefined }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn(), askAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/hooks/useHaptics', () => ({ triggerSuccess: jest.fn(), triggerError: jest.fn(), triggerWarning: jest.fn() }));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({
  getCustomerGRNsWithStock: jest.fn(),
  getGRNDetailById: jest.fn(),
  getGRNPrefixesWithStock: jest.fn(),
  searchGRNNumbers: jest.fn(),
}));
jest.mock('@/services/stock-service', () => ({
  StockService: { getCustomerGRNItems: jest.fn(() => Promise.resolve({ success: true, data: { items: [] } })) },
}));
jest.mock('@/services/session-recent-items-service', () => ({
  SessionRecentItemsService: {
    loadRecentlyAddedItems: jest.fn(() => Promise.resolve([])),
    cleanupExpiredItems: jest.fn(() => Promise.resolve()),
  },
}));
jest.mock('@/features/dispatch/services/dispatchImageService', () => ({
  uploadDeferredDispatchImages: jest.fn(),
  unpreparedDispatchPhotos: () => 'ready',
  generateTempDispatchId: () => 'temp_dispatch_fixture',
  deleteDispatchImage: jest.fn(),
  prepareDispatchImageForDeferredUpload: jest.fn(),
  uploadDispatchImage: jest.fn(),
}));

interface ContractDispatchFormSlice {
  prepareCreateForCustomer?: (payload: {
    customerId: string;
    customerName: string;
    initialGrnId?: string | null;
  }) => UnknownAction;
  clearInitialChooseGoodsGrn?: () => UnknownAction;
}

interface ContractDispatchFormState {
  header: { customer_id: string; customer_name: string; registration?: string };
  items: unknown[];
  source_order_id?: string | null;
  initialChooseGoodsGrnId?: string | null;
  prefilledCustomerId?: string | null;
  returnToCaller?: boolean;
}

type ContractChooseGoodsProps = React.ComponentProps<typeof ChooseGoodsSheet> & {
  initialOpenGrnId?: string | null;
};
const TypedChooseGoodsSheet = ChooseGoodsSheet as React.ComponentType<ContractChooseGoodsProps>;

type ContractItemCatalogProps = React.ComponentProps<typeof ItemCatalogBrowser> & {
  grnFilter?: { id: string; number: string } | null;
};
const TypedItemCatalogBrowser = ItemCatalogBrowser as React.ComponentType<ContractItemCatalogProps>;

const sliceContract = dispatchFormSliceModule as typeof dispatchFormSliceModule & ContractDispatchFormSlice;
const dispatchState = () => mockStore.getState().dispatchForm as unknown as ContractDispatchFormState;

const GRN_1 = { grnId: 'g1', grNo: 'A0298', grnDate: '2026-11-16', customerName: 'Fictional Traders' };
const GRN_2 = { grnId: 'g2', grNo: 'A0299', grnDate: '2026-11-17', customerName: 'Fictional Traders' };
const LOT_1 = { id: 'l1', item_id: 'i1', item_name: 'Apple', quantity: 227, stock: 226, package_mark: 'G/4', packaging: 'boxes', rack: 'F2/C7', weight: 14 };
const LOT_SINGLE = { id: 'l3', item_id: 'i3', item_name: 'Mango', quantity: 40, stock: 40, package_mark: 'M/2', packaging: 'crates', rack: 'R3', weight: 20 };
const APPLE_ROW = /^Apple, 14 kg each, 227 boxes received, G\/4, Rack F2\/C7, 226 boxes left$/;
const MANGO_ROW = /^Mango, .*40 crates received, M\/2, Rack R3, 40 crates left$/;

const catalogItem = (id: string, name: string, grId: string, grNo: string) => ({
  id,
  name,
  packaging: 'Bag',
  package_mark: '',
  current_stock: 10,
  original_quantity: 20,
  catalog_id: null,
  catalog: undefined,
  rack: 'A-1',
  weight: 25,
  gr_id: grId,
  grn_number: grNo,
  grn_date: '2026-10-01',
  image_url: undefined,
  pricing_mode: 'MONTHLY',
  created_at: '',
  updated_at: '',
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(router.canGoBack).mockReturnValue(true);
  lastStepIndicatorOnCancel = undefined;
  chooseGoodsPropsCalls.length = 0;
  itemCatalogPropsCalls.length = 0;
  mockRpcCalls.length = 0;
  mockRpcHandlers = {
    get_customer_order: async () => ({ data: { success: true, data: null }, error: null }),
    get_customer_dispatches: async () => ({ data: { success: true, data: [] }, error: null }),
  };
  mockSearchParams = { id: 'route-dispatch' };

  const store = configureStore({
    reducer: {
      dispatchForm: dispatchFormReducer,
      auth: authReducer,
      theme: () => ({ preference: 'light' as const, brand: 'orange' as const }),
    },
    middleware: getDefault => getDefault({ serializableCheck: false, immutableCheck: false }),
  });
  store.dispatch(setUserProfile({ id: 'u1', role: 'customer', name: 'Asha Customer' } as never));
  mockStore = store as unknown as typeof mockStore;

  jest.mocked(getCustomerGRNsWithStock).mockResolvedValue([GRN_1, GRN_2] as never);
  jest.mocked(getGRNPrefixesWithStock).mockResolvedValue([{ prefix: 'A', count: 2 }] as never);
  jest.mocked(getGRNDetailById).mockImplementation(async (grnId: string) => {
    if (grnId === 'g1') {
      return {
        success: true,
        data: { grn: { id: 'g1', gr_no: 'A0298', date: '2026-11-16', customer_id: CUSTOMER, customer_name: 'Fictional Traders' }, items: [LOT_1] },
      } as never;
    }
    return {
      success: true,
      data: { grn: { id: 'g2', gr_no: 'A0299', date: '2026-11-17', customer_id: CUSTOMER, customer_name: 'Fictional Traders' }, items: [LOT_SINGLE] },
    } as never;
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('criterion 4: dispatch slice, DispatchItemsStep auto-open, and ChooseGoodsSheet initialOpenGrnId', () => {
  it('prepareCreateForCustomer resets stale items/source_order_id and stores customer + initialChooseGoodsGrnId', () => {
    mockStore.dispatch(
      dispatchFormSliceModule.loadFromOrder({
        header: { customer_id: OTHER_CUSTOMER, customer_name: 'Stale Customer' },
        items: [{ unique_id: 'old-1', grnItems_id: 'lot-old', disp_quantity: 5, item_name: 'Old', packaging: 'Bag', grn_no: 'A001' }] as never,
        source_order_id: 'order-stale',
      }),
    );

    expect(sliceContract.prepareCreateForCustomer).toBeDefined();
    mockStore.dispatch(sliceContract.prepareCreateForCustomer!({ customerId: CUSTOMER, customerName: 'Fictional Traders', initialGrnId: 'g1' }));

    const next = dispatchState();
    expect(next.items).toEqual([]);
    expect(next.source_order_id).toBeUndefined();
    expect(next.header.customer_id).toBe(CUSTOMER);
    expect(next.header.customer_name).toBe('Fictional Traders');
    expect(next.initialChooseGoodsGrnId).toBe('g1');
    expect(next.prefilledCustomerId).toBe(CUSTOMER);
    expect(next.returnToCaller).toBe(true);
  });

  it('DispatchItemsStep in create mode auto-opens ChooseGoodsSheet with initialOpenGrnId and calls clearInitialChooseGoodsGrn()', async () => {
    expect(sliceContract.prepareCreateForCustomer).toBeDefined();
    expect(sliceContract.clearInitialChooseGoodsGrn).toBeDefined();

    mockStore.dispatch(sliceContract.prepareCreateForCustomer!({ customerId: CUSTOMER, customerName: 'Fictional Traders', initialGrnId: 'g1' }));
    await render(<DispatchItemsStep mode="create" />);

    await waitFor(() => {
      expect(chooseGoodsPropsCalls.some(p => p.isVisible === true && p.initialOpenGrnId === 'g1')).toBe(true);
    });
    expect(dispatchState().initialChooseGoodsGrnId).toBeNull();
    expect(dispatchState().prefilledCustomerId).toBe(CUSTOMER);
    expect(dispatchState().returnToCaller).toBe(true);

    // Real useDispatchForm exposes returnToCaller: true so cancelling step 2 unwinds to caller.
    await act(async () => {
      lastStepIndicatorOnCancel?.();
    });
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
    expect(dispatchState().returnToCaller).toBe(false);
    expect(dispatchState().prefilledCustomerId).toBeNull();
  });

  it('ChooseGoodsSheet expands the matching GRN card when initialOpenGrnId is present without ticking or adding any lot', async () => {
    const onSelect = jest.fn();
    await render(
      <TypedChooseGoodsSheet
        isVisible
        onClose={jest.fn()}
        onSelect={onSelect}
        customerId={CUSTOMER}
        addedLotIds={[]}
        keepLotIds={[]}
        initialOpenGrnId="g1"
      />,
    );

    expect(await screen.findByRole('button', { name: APPLE_ROW })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^GRN A0298/ })).toHaveProp('accessibilityState', { expanded: true });
    expect(screen.queryByRole('button', { name: MANGO_ROW })).not.toBeOnTheScreen();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('DispatchItemsStep initializes ChooseGoodsSheet open on initial render in create mode without setState-during-render warnings and stays closed after closing (WH-529)', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    mockStore.dispatch(sliceContract.prepareCreateForCustomer!({ customerId: CUSTOMER, customerName: 'Fictional Traders', initialGrnId: 'g1' }));
    await render(<DispatchItemsStep mode="create" />);

    expect(chooseGoodsPropsCalls[0]).toMatchObject({ isVisible: true, initialOpenGrnId: 'g1' });
    await waitFor(() => expect(dispatchState().initialChooseGoodsGrnId).toBeNull());

    const renderWarnings = [...errorSpy.mock.calls, ...warnSpy.mock.calls]
      .flat()
      .map(String)
      .filter((msg) => /setState|during an existing state transition|Cannot update a component/i.test(msg));
    expect(renderWarnings).toEqual([]);

    const onClose = chooseGoodsPropsCalls[chooseGoodsPropsCalls.length - 1].onClose as () => void;
    await act(async () => {
      onClose();
    });
    expect(chooseGoodsPropsCalls[chooseGoodsPropsCalls.length - 1].isVisible).toBe(false);

    await screen.rerender(<DispatchItemsStep mode="create" />);
    expect(chooseGoodsPropsCalls[chooseGoodsPropsCalls.length - 1].isVisible).toBe(false);
  });

  it('DispatchItemsStep in edit mode does not auto-open ChooseGoodsSheet or clear initialChooseGoodsGrnId (WH-529)', async () => {
    mockStore.dispatch(sliceContract.prepareCreateForCustomer!({ customerId: CUSTOMER, customerName: 'Fictional Traders', initialGrnId: 'g1' }));
    await render(<DispatchItemsStep mode="edit" />);

    expect(chooseGoodsPropsCalls.length).toBeGreaterThan(0);
    expect(chooseGoodsPropsCalls.some((p) => p.isVisible === true)).toBe(false);
    expect(chooseGoodsPropsCalls.every((p) => p.initialOpenGrnId === null)).toBe(true);
    expect(dispatchState().initialChooseGoodsGrnId).toBe('g1');
  });
});

describe('criterion 5: customer change on step 1 or resetForm clears initialChooseGoodsGrnId', () => {
  it('updateHeader changing customer_id clears initialChooseGoodsGrnId to null, and resetForm clears it too', () => {
    expect(sliceContract.prepareCreateForCustomer).toBeDefined();

    mockStore.dispatch(sliceContract.prepareCreateForCustomer!({ customerId: CUSTOMER, customerName: 'Fictional Traders', initialGrnId: 'g1' }));
    expect(dispatchState().initialChooseGoodsGrnId).toBe('g1');

    // Unrelated header update keeps initialChooseGoodsGrnId.
    mockStore.dispatch(updateHeader({ registration: 'GJ01AB1234' }));
    expect(dispatchState().initialChooseGoodsGrnId).toBe('g1');

    // Changing customer_id clears initialChooseGoodsGrnId.
    mockStore.dispatch(updateHeader({ customer_id: OTHER_CUSTOMER, customer_name: 'Other Traders' }));
    expect(dispatchState().initialChooseGoodsGrnId).toBeNull();

    // resetForm clears it as well.
    mockStore.dispatch(sliceContract.prepareCreateForCustomer!({ customerId: CUSTOMER, customerName: 'Fictional Traders', initialGrnId: 'g2' }));
    expect(dispatchState().initialChooseGoodsGrnId).toBe('g2');
    mockStore.dispatch(resetForm());
    expect(dispatchState().initialChooseGoodsGrnId).toBeNull();
  });
});

describe('criterion 6: ChooseGoodsSheet when initialOpenGrnId has no stock left', () => {
  it('auto-expands no card when initialOpenGrnId is absent from loaded GRNs and shows remaining GRNs normally', async () => {
    await render(
      <TypedChooseGoodsSheet
        isVisible
        onClose={jest.fn()}
        onSelect={jest.fn()}
        customerId={CUSTOMER}
        addedLotIds={[]}
        keepLotIds={[]}
        initialOpenGrnId="grn-sold-out"
      />,
    );

    expect(await screen.findByRole('button', { name: /^GRN A0298/ })).toHaveProp('accessibilityState', { expanded: false });
    expect(screen.getByRole('button', { name: /^GRN A0299/ })).toHaveProp('accessibilityState', { expanded: false });
    expect(screen.queryByRole('button', { name: APPLE_ROW })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: MANGO_ROW })).not.toBeOnTheScreen();
  });
});

describe('criterion 7: order page auto-open and ItemCatalogBrowser single-GRN scoping', () => {
  it('app/orders/[customerId] with openAddGrnId/openAddGrnNo auto-opens ItemCatalogBrowser once with grnFilter; closing keeps order page open and + opens full catalog', async () => {
    jest.spyOn(OrderService, 'getAvailableItems').mockResolvedValue({ success: true, message: '', data: [] });
    mockSearchParams = { customerId: CUSTOMER, openAddGrnId: 'grn-a001', openAddGrnNo: 'A001' };

    await render(<CustomerOrderScreen />);
    await screen.findByTestId('order-screen-add');

    await waitFor(() => {
      const opened = itemCatalogPropsCalls.filter(p => p.isVisible === true);
      expect(opened.length).toBeGreaterThanOrEqual(1);
      expect(opened[0].grnFilter).toEqual({ id: 'grn-a001', number: 'A001' });
    });

    // Closing the sheet without confirming leaves the order page open and creates no order.
    const lastProps = itemCatalogPropsCalls[itemCatalogPropsCalls.length - 1] as { onClose: () => void };
    lastProps.onClose();
    expect(screen.getByTestId('order-screen-add')).toBeOnTheScreen();
    expect(router.back).not.toHaveBeenCalled();
    expect(mockRpcCalls.filter(c => c.name === 'get_or_create_order' || c.name === 'add_item_to_order')).toHaveLength(0);

    // Tapping + later opens the full customer catalog (no GRN filter).
    itemCatalogPropsCalls.length = 0;
    await userEvent.setup({ delay: 0 }).press(screen.getByTestId('order-screen-add'));
    await waitFor(() => {
      const reopened = itemCatalogPropsCalls.find(p => p.isVisible === true);
      expect(reopened).toBeDefined();
      expect(reopened?.grnFilter ?? null).toBeNull();
    });
  });

  it('ItemCatalogBrowser with grnFilter sends grn_id + page_size 500, drains pages, rejects substring collisions (A0010), hides recent-items pills, and closing creates no order', async () => {
    const getItemsSpy = jest.spyOn(OrderService, 'getAvailableItems').mockImplementation(async filters => {
      if ((filters?.offset ?? 0) === 0) {
        return {
          success: true,
          message: '',
          data: [catalogItem('lot-a0010', 'Collision Plum', 'grn-a0010', 'A0010')],
          metadata: { total_count: 2, has_more: true },
        };
      }
      return {
        success: true,
        message: '',
        data: [catalogItem('lot-a001', 'Target Apple', 'grn-a001', 'A001')],
        metadata: { total_count: 2, has_more: false },
      };
    });
    const onClose = jest.fn();
    const onAddItems = jest.fn(async () => []);

    await render(
      <TypedItemCatalogBrowser
        isVisible
        onClose={onClose}
        onAddItems={onAddItems}
        customerId={CUSTOMER}
        currentOrderItems={[]}
        grnFilter={{ id: 'grn-a001', number: 'A001' }}
      />,
    );

    expect(await screen.findByTestId('catalog-item-lot-a001')).toBeOnTheScreen();
    expect(screen.queryByTestId('catalog-item-lot-a0010')).not.toBeOnTheScreen();
    expect(getItemsSpy).toHaveBeenCalledWith(
      expect.objectContaining({ customer_id: CUSTOMER, in_stock_only: true, grn_id: 'A001', page_size: 500 }),
    );
    expect(screen.queryByTestId('recent-items-quick-add')).not.toBeOnTheScreen();

    await userEvent.setup({ delay: 0 }).press(screen.getByRole('button', { name: tr('orders.catalog.cancelAdding') }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAddItems).not.toHaveBeenCalled();
  });

  it('ItemCatalogBrowser without grnFilter shows recent-items quick-add pills normally', async () => {
    jest.spyOn(OrderService, 'getAvailableItems').mockResolvedValue({
      success: true,
      message: '',
      data: [catalogItem('lot-a001', 'Target Apple', 'grn-a001', 'A001')],
    });

    await render(
      <TypedItemCatalogBrowser
        isVisible
        onClose={jest.fn()}
        onAddItems={jest.fn(async () => [])}
        customerId={CUSTOMER}
        currentOrderItems={[]}
        grnFilter={null}
      />,
    );

    expect(await screen.findByTestId('recent-items-quick-add')).toBeOnTheScreen();
  });
});
