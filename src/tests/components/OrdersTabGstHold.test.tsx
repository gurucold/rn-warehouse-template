/**
 * WH-497: the Orders tab while the administrator's GST answer is awaited. The title, search and "Create order" show at
 * once; only the area under the search is the first-load skeleton until both the GST answer and the orders are in; then
 * the GST strip (under the search) and the list draw together. The wait for the GST question ends after 3 seconds.
 * A later answer never moves a drawn screen. Offline, the needs-connection page has no strip.
 *
 * Real: the Orders tab, the list, its header, the strip, the GST hook and service, the skeleton, i18n. Stand-ins: the
 * network replies (get_gst_details, the orders service), the navigator, the connection flag, the keyboard events and the
 * list's row, which is a name.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { Keyboard } from 'react-native';
import { router } from 'expo-router';
import OrdersTab from '../../../app/(tabs)/index';
import { OrderService } from '@/services/order-service';
import { GST_STRIP_WAIT_MS, invalidateGstSaved } from '@/features/gst/useGstSaved';
import { setLanguage, t } from '@/i18n';
import type { Order, OrderServiceResponse } from '@/types/order.types';
import { resetScreenFocus, setScreenFocused } from './focusHarness';

const mockConn = {
  offline: false,
  listeners: new Set<() => void>(),
  subscribe(listener: () => void) {
    mockConn.listeners.add(listener);
    return () => { mockConn.listeners.delete(listener); };
  },
  set(offline: boolean) {
    mockConn.offline = offline;
    for (const listener of [...mockConn.listeners]) listener();
  },
};
jest.mock('@/features/phone-copy/useNeedsConnection', () => {
  const { useSyncExternalStore } = require('react');
  const useOffline = () => useSyncExternalStore(mockConn.subscribe, () => mockConn.offline);
  return {
    ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
    useNeedsConnection: useOffline,
    useNeedsConnectionV3: useOffline,
  };
});
jest.mock('@/hooks/useNetworkStatus', () => {
  const { useSyncExternalStore } = require('react');
  const useOffline = () => useSyncExternalStore(mockConn.subscribe, () => mockConn.offline);
  return { useIsOffline: useOffline, useNetworkStatus: () => ({ isConnected: !useOffline() }) };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useRouter: () => ({ push: jest.fn() }),
  useFocusEffect: require('./focusHarness').useFocusEffect,
}));
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('react-native-paper', () => Object.fromEntries(
  ['ActivityIndicator', 'Badge', 'IconButton', 'Portal', 'Snackbar', 'Surface'].map(name => [name, name])
));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/hooks/useOrderLiveUpdates', () => ({ useOrderLiveUpdates: () => {} }));
jest.mock('@/config/sessionLifecycle', () => ({ ...jest.requireActual('@/config/sessionLifecycle'), getSessionGeneration: () => 1, onSessionChange: () => () => undefined }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, listFilters: { lists: {} }, auth: { userProfile: { id: 'profile-1', role: 'admin', name: 'Fictional Administrator' } } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/ServerAlertBanner', () => ({ ServerAlertBanner: () => null }));
jest.mock('@/components/list-items', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    MemoizedOrderItem: ({ order }: { order: { id: string; customer?: { name?: string } } }) =>
      React.createElement(Text, null, order.customer?.name ?? order.id),
  };
});
jest.mock('@/components/CustomerSearchBottomSheet', () => ({ CustomerSearchBottomSheet: () => null }));
jest.mock('@/components/RecentDispatchedOrdersSection', () => ({ __esModule: true, default: () => null }));
jest.mock('@/features/customer/ownBusinesses', () => ({ readOwnBusinesses: async () => [], readAccessStatus: async () => null }));
jest.mock('@/services/order-service', () => ({ OrderService: { getOrdersList: jest.fn() } }));
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
const mockRpc = jest.fn();
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: async () => ({ rpc: mockRpc }),
  getSupabaseClient: jest.fn(),
  getSessionIdentity: jest.fn(async () => null),
}));
jest.mock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => ({ origin: 'https://one.example.test', instanceId: 'instance-0001' }), onOperatorServerChange: () => () => undefined }));

const STRIP = "Add your GST details. New bills can't be made until then.";
const SKELETON = 'Loading list';
const order = { id: 'order-fictional-1', customer_id: 'customer-1', customer: { id: 'customer-1', name: 'Fictional Traders' },
  status: 'OPEN', item_count: 1, quantity_sum: 5, updated_at: '2026-11-25T08:00:00Z' } as unknown as Order;
const ORDERS = { success: true, message: '', data: [order], metadata: { has_more: false, total_count: 1 } } as OrderServiceResponse<Order[]>;
const getOrdersList = jest.mocked(OrderService.getOrdersList);

type Gst = { saved: boolean } & Record<string, unknown>;
const gstCalls: { answer: (value: Gst) => void; fail: () => void }[] = [];
const answerGst = (value: Gst) => gstCalls.forEach(call => call.answer(value));
const failGst = () => gstCalls.forEach(call => call.fail());
/** get_gst_details waits until the test answers it (the screen asks again once it is focused, so every ask is held). */
function gstPending() {
  gstCalls.length = 0;
  mockRpc.mockImplementation(() => new Promise((resolve, reject) => {
    gstCalls.push({ answer: value => resolve({ data: { success: true, ...value }, error: null }), fail: () => reject(new Error("Fictional network failure")) });
  }));
}
const NOT_SAVED: Gst = { saved: false, bills_allowed: false };
const SAVED: Gst = { saved: true, registered: true, gstin: '24AAAAA0000A1Z5', bills_allowed: true };

let listeners: Record<string, (event?: unknown) => void>;

beforeEach(() => {
  jest.useFakeTimers();
  resetScreenFocus();
  mockConn.set(false);
  mockRpc.mockReset();
  getOrdersList.mockReset().mockResolvedValue(ORDERS);
  listeners = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: (event?: unknown) => void) => {
    listeners[name] = handler;
    return { remove: jest.fn() };
  }) as never);
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  setLanguage('en');
});

const hidden = { includeHiddenElements: true } as const;
const skeleton = () => screen.queryAllByLabelText(SKELETON, hidden);
const strip = () => screen.queryAllByText(STRIP, hidden);
const search = () => screen.queryAllByPlaceholderText(t('filters.list.order.search'), hidden);
const create = () => screen.queryAllByLabelText(t('lists.order.create'), hidden);
const row = () => screen.queryAllByText('Fictional Traders', hidden);

describe('while the GST answer is awaited', () => {
  it('shows the title, search and "Create order" at once, and only the area under the search is the skeleton', async () => {
    gstPending();
    await render(<OrdersTab />);
    expect(screen.getByText('Orders')).toBeOnTheScreen();
    expect(search()).toHaveLength(1);
    expect(create()).toHaveLength(1);
    expect(skeleton()).toHaveLength(1);
    expect(row()).toHaveLength(0);
    expect(strip()).toHaveLength(0);
  });

  it('loads the orders at the same time as the GST question, not after it', async () => {
    gstPending();
    await render(<OrdersTab />);
    expect(mockRpc).toHaveBeenCalled();
    expect(getOrdersList).toHaveBeenCalledTimes(1);
  });

  it('keeps the skeleton when the orders are in but the GST answer is not, and draws nothing of the list', async () => {
    gstPending();
    await render(<OrdersTab />);
    await act(async () => { await Promise.resolve(); });
    expect(getOrdersList).toHaveBeenCalled();
    expect(skeleton()).toHaveLength(1);
    expect(row()).toHaveLength(0);
  });

  it('keeps the skeleton when the GST answer is in but the orders are not', async () => {
    let finishOrders!: (value: OrderServiceResponse<Order[]>) => void;
    getOrdersList.mockReset().mockImplementation(() => new Promise(resolve => { finishOrders = resolve; }));
    gstPending();
    await render(<OrdersTab />);
    await act(async () => { answerGst(NOT_SAVED); });
    expect(skeleton()).toHaveLength(1);
    expect(strip()).toHaveLength(0);

    await act(async () => { finishOrders(ORDERS); });
    expect(skeleton()).toHaveLength(0);
    expect(strip()).toHaveLength(1);
    expect(row()).toHaveLength(1);
  });

  it('draws the strip under the search and the list together when both answers are in', async () => {
    gstPending();
    await render(<OrdersTab />);
    await act(async () => { answerGst(NOT_SAVED); });
    expect(skeleton()).toHaveLength(0);
    expect(strip()).toHaveLength(1);
    expect(row()).toHaveLength(1);
    // Under the search field, above the first order: the order of the texts on the screen.
    const texts = screen.getAllByText(/./, hidden).map(node => node.props.children as unknown);
    expect(texts.indexOf(STRIP)).toBeGreaterThan(-1);
    expect(texts.indexOf(STRIP)).toBeLessThan(texts.indexOf('Fictional Traders'));
    // The search field is drawn before the strip.
    const all = screen.root!.queryAll(() => true);
    const place = (match: (node: (typeof all)[number]) => boolean) => all.findIndex(match);
    expect(place(node => node.props.placeholder === t('filters.list.order.search'))).toBeLessThan(place(node => node.props.testID === 'gst-strip'));
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime, delay: 0 }).press(screen.getByRole('button', { name: 'Add' }));
    expect(router.push).toHaveBeenCalledWith('/gst-details');
  });

  it('draws the list without a strip when the details are saved', async () => {
    gstPending();
    await render(<OrdersTab />);
    await act(async () => { answerGst(SAVED); });
    expect(skeleton()).toHaveLength(0);
    expect(strip()).toHaveLength(0);
    expect(row()).toHaveLength(1);
  });

  it('a failed GST read draws the list without a strip', async () => {
    gstPending();
    await render(<OrdersTab />);
    await act(async () => { failGst(); });
    expect(skeleton()).toHaveLength(0);
    expect(strip()).toHaveLength(0);
    expect(row()).toHaveLength(1);
  });
});

describe('the 3 second cap', () => {
  it('ends the wait for the GST question only: after it the list is drawn without a strip', async () => {
    gstPending();
    await render(<OrdersTab />);
    await act(async () => { jest.advanceTimersByTime(GST_STRIP_WAIT_MS - 1); });
    expect(skeleton()).toHaveLength(1);
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(skeleton()).toHaveLength(0);
    expect(row()).toHaveLength(1);
    expect(strip()).toHaveLength(0);
  });

  it('does not cut the orders load short: with the orders still out after 3 seconds, the skeleton stays', async () => {
    let finishOrders!: (value: OrderServiceResponse<Order[]>) => void;
    getOrdersList.mockReset().mockImplementation(() => new Promise(resolve => { finishOrders = resolve; }));
    gstPending();
    await render(<OrdersTab />);
    await act(async () => { jest.advanceTimersByTime(GST_STRIP_WAIT_MS + 500); });
    expect(skeleton()).toHaveLength(1);
    expect(row()).toHaveLength(0);
    await act(async () => { finishOrders(ORDERS); });
    expect(skeleton()).toHaveLength(0);
    expect(row()).toHaveLength(1);
  });

  it('a late GST answer does not push a drawn list: it shows when the tab is opened again', async () => {
    gstPending();
    await render(<OrdersTab />);
    await act(async () => { jest.advanceTimersByTime(GST_STRIP_WAIT_MS); });
    expect(row()).toHaveLength(1);
    expect(strip()).toHaveLength(0);

    await act(async () => { answerGst(NOT_SAVED); });
    expect(strip()).toHaveLength(0);
    expect(row()).toHaveLength(1);

    // Away from the tab and back: the strip is there (the answer is asked again, and the first one is kept).
    mockRpc.mockResolvedValue({ data: { success: true, ...NOT_SAVED }, error: null });
    await act(async () => { setScreenFocused(false); });
    expect(strip()).toHaveLength(1);
  });

  it('a GST answer after the screen is drawn applies at once when the GST details were just saved', async () => {
    gstPending();
    await render(<OrdersTab />);
    await act(async () => { answerGst(SAVED); });
    expect(strip()).toHaveLength(0);

    mockRpc.mockResolvedValue({ data: { success: true, ...NOT_SAVED }, error: null });
    await act(async () => { invalidateGstSaved(); });
    expect(strip()).toHaveLength(1);
  });
});

describe('offline', () => {
  it('shows the needs-connection page with no strip, no skeleton and no "Create order", also while the GST answer is out', async () => {
    mockConn.set(true);
    gstPending();
    await render(<OrdersTab />);
    expect(screen.getByTestId('orders-needs-connection')).toBeOnTheScreen();
    expect(strip()).toHaveLength(0);
    expect(skeleton()).toHaveLength(0);
    expect(create()).toHaveLength(0);
    expect(getOrdersList).not.toHaveBeenCalled();
  });

  it('goes back online: the list loads and the strip comes with it', async () => {
    mockConn.set(true);
    mockRpc.mockResolvedValue({ data: { success: true, ...NOT_SAVED }, error: null });
    await render(<OrdersTab />);
    expect(strip()).toHaveLength(0);
    await act(async () => { mockConn.set(false); });
    expect(await screen.findByText('Fictional Traders')).toBeOnTheScreen();
    expect(strip()).toHaveLength(1);
  });
});

// WH-674 (design add-button-beside-search, point 5): beside the search field it covers nothing, so the keyboard no
// longer hides it.
describe('"Create order" and the keyboard', () => {
  it('stays beside the search field while the keyboard is up and after it hides', async () => {
    mockRpc.mockResolvedValue({ data: { success: true, ...SAVED }, error: null });
    await render(<OrdersTab />);
    expect(await screen.findByText('Fictional Traders')).toBeOnTheScreen();
    expect(create()).toHaveLength(1);

    await act(async () => { listeners.keyboardDidShow?.({}); });
    expect(create()).toHaveLength(1);

    await act(async () => { listeners.keyboardDidHide?.(); });
    expect(create()).toHaveLength(1);
  });
});
