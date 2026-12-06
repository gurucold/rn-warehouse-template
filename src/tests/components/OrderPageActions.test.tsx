/**
 * WH-498 (test-first, written from product/design/order-page-actions.md sections 2, 3, 4, 5 and 7 and the card's Product notes;
 * the tests of the new behaviour fail until the feature is built).
 *
 * The order page of one business (app/orders/[customerId].tsx): "Create dispatch" for the warehouse roles, first in the page, only
 * online, with the server's answer for the order and a line left to dispatch; Remove at the end of the line card's first row (not
 * after +10); the order number and the saved line whole; the summary bar in two rows; the screen-reader labels.
 *
 * Real: the page, OrderManagement, OrderItemCard, CustomerOrderSummary, OrderService, the dispatch form's Redux slice, i18n.
 * Faked at the edge: the Supabase client's replies (rpc / from), the connection flag, the router, native modules, the dialog, and
 * the "Recent dispatches" section (not under test; a one-line stand-in so the order of the page can be read).
 *
 * Assumed (see the card's Test note): the dispatch form is opened with router.push('/dispatch-form/step1') and the order's customer
 * is carried in the route or in the dispatchForm slice (as WH-481's test accepts); "warehouse roles that can make a dispatch today"
 * are admin, supervisor and staff (usePermissions canCreate, isWarehouseUser); "a server answer" is the order read from the server
 * (the page has no phone-copy path for the order itself).
 */
import React from 'react';
import { configureStore } from '@reduxjs/toolkit';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import CustomerOrderScreen from '../../../app/orders/[customerId]';
import OrderItemCard from '@/components/OrderItemCard';
import authReducer, { setUserProfile } from '@/store/slices/authSlice';
import dispatchFormReducer from '@/store/slices/dispatchFormSlice';
import { needsConnectionLabel } from '@/features/phone-copy/useNeedsConnection';
import { askAlert } from '@/utils/alert';
import { formatDate } from '@/utils/formatters';
import { setLanguage } from '@/i18n';
import type { OrderItem } from '@/types/order.types';

const CUSTOMER = 'cust-0001';
const ORDER_NO = 'ORD-20261129-c217ee12';
const mockRpcCalls: string[] = [];
let mockRpcHandlers: Record<string, (args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>> = {};
let mockOffline = false; // the whole page needs the server (nothing is read)
let mockNeedsConnection = false; // reading the phone copy with no connection (the page's needs-a-connection line)
let mockStore: { dispatch: (a: unknown) => unknown; getState: () => any; subscribe: (l: () => void) => () => void };

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ customerId: 'cust-0001' }),
  Stack: { Screen: (props: object) => { const { StackScreenMock } = require('@/tests/helpers/stackScreenMock'); return <StackScreenMock {...props} />; } },
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  useFocusEffect: jest.fn(),
}));
jest.mock('@/config/supabaseConfig', () => {
  const client = async () => ({
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      mockRpcCalls.push(name);
      const handler = mockRpcHandlers[name];
      return handler ? handler(args) : { data: null, error: { message: `Unhandled RPC ${name}` } };
    },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { name: 'Fictional Traders', active: true, deleted_at: null }, error: null }) }) }) }),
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
  addEventListener: () => () => undefined,
  fetch: async () => ({ type: 'wifi', isConnected: true, isInternetReachable: true }),
}));
jest.mock('@/hooks/useNetworkStatus', () => ({
  useIsOffline: () => false,
  useNetworkStatus: () => ({ isConnected: true, type: 'wifi' }),
}));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnection: () => mockOffline,
  useNeedsConnectionV3: () => mockOffline || mockNeedsConnection,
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

const line = (over: Record<string, unknown> = {}) => ({
  id: 'oline-1', order_id: 'order-1', grn_items_id: 'lot-1', grn_items_item_name: 'Apple', grn_items_packaging: 'Box',
  grn_items_package_mark: 'PM-1', current_stock: 400, grn_items_qty: 400, grn_items_rack: 'A-1', grn_items_weight: 20,
  grns_id: 'grn-1', grns_gr_no: 'A0301', grns_date: '2026-11-29', requested_quantity: 5, fulfilled_quantity: 0,
  item_status: 'PENDING', created_at: '2026-11-29T08:00:00Z', updated_at: '2026-11-29T08:00:00Z', ...over,
});
const orderReply = (lines: unknown[]) => async () => ({
  data: {
    success: true,
    data: {
      order_data: {
        id: 'order-1', order_no: ORDER_NO, customer_id: CUSTOMER, customer_name: 'Fictional Traders', status: 'OPEN',
        updated_at: '2026-11-29T08:00:00Z', updated_by_display_name: 'Test Admin',
      },
      items: lines,
    },
  },
  error: null,
});
const serve = (lines: unknown[] = [line()]) => {
  mockRpcHandlers = {
    get_customer_order: async () => ({ data: { exists: true, order_id: 'order-1', order_no: ORDER_NO, item_count: lines.length }, error: null }),
    get_order_with_items: orderReply(lines),
    remove_item_from_order: async () => {
      serve([]);
      return { data: { success: true }, error: null };
    },
  };
};

const user = () => userEvent.setup({ delay: 0 });
const CREATE = 'Create dispatch for Fictional Traders';
const REMOVE = 'Remove Apple from order';
const asRole = (role: string) => {
  mockStore.dispatch(setUserProfile({ id: 'profile-1', role, name: 'Fictional User', assignedCustomerIds: role === 'customer' ? [CUSTOMER] : [], assignedCustomers: [], assignedCustomersStatus: 'loaded' } as never));
};
/** The page, once its order is read (the Apple line is drawn). */
const open = async (role = 'admin') => {
  asRole(role);
  await render(<CustomerOrderScreen />);
  await screen.findByText('Apple');
};
const noCreate = () => {
  expect(screen.queryByRole('button', { name: CREATE })).not.toBeOnTheScreen();
  expect(screen.queryByText('Create dispatch')).not.toBeOnTheScreen();
};
/** Every drawn node in order, by its label or text, to read the order of the page. */
const drawnOrder = (): string[] => {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const n = node as { props?: Record<string, unknown>; children?: unknown[] | null };
    if (typeof n.props?.accessibilityLabel === 'string') out.push(n.props.accessibilityLabel);
    (n.children ?? []).forEach((child) => (typeof child === 'string' ? out.push(child) : walk(child)));
  };
  [screen.toJSON()].flat().forEach(walk);
  return out;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockRpcCalls.length = 0;
  mockOffline = false;
  mockNeedsConnection = false;
  mockStore = configureStore({
    reducer: { auth: authReducer, dispatchForm: dispatchFormReducer, theme: () => ({ preference: 'light', brand: 'orange' }) },
    middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }),
  }) as unknown as typeof mockStore;
  serve();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  await setLanguage('en');
  jest.restoreAllMocks();
});

describe('"Create dispatch": who is offered it', () => {
  it.each(['admin', 'supervisor', 'staff'])('%s is offered "Create dispatch for <customer>" with the button text "Create dispatch"', async (role) => {
    await open(role);
    expect(screen.getByRole('button', { name: CREATE })).toBeOnTheScreen();
    expect(screen.getByText('Create dispatch')).toBeOnTheScreen();
  });

  it('a customer account is never offered it', async () => {
    await open('customer');
    noCreate();
  });

  it('is the first thing in the page, before "Recent dispatches" and the line cards', async () => {
    await open();
    const drawn = drawnOrder();
    const create = drawn.indexOf(CREATE);
    expect(create).toBeGreaterThanOrEqual(0);
    expect(create).toBeLessThan(drawn.indexOf('Recent dispatches'));
    expect(create).toBeLessThan(drawn.indexOf(REMOVE));
  });
});

describe('"Create dispatch": when nothing is drawn (no disabled button either)', () => {
  it('is not drawn while the order is being read, and appears with the lines', async () => {
    let answer: (value: unknown) => void = () => {};
    mockRpcHandlers.get_order_with_items = () => new Promise((resolve) => { answer = resolve as never; });
    asRole('admin');
    await render(<CustomerOrderScreen />);
    expect(await screen.findByText('Order for Fictional Traders')).toBeOnTheScreen();
    noCreate();
    answer(await orderReply([line()])());
    expect(await screen.findByRole('button', { name: CREATE })).toBeOnTheScreen();
  });

  it('is not drawn when the server gives no answer for the order', async () => {
    mockRpcHandlers.get_order_with_items = async () => ({ data: null, error: { message: 'Network request failed' } });
    asRole('admin');
    await render(<CustomerOrderScreen />);
    await screen.findByText('Order for Fictional Traders');
    await screen.findByText('Try again');
    noCreate();
  });

  it('is not drawn while the page only has the phone copy (the needs-a-connection line shows)', async () => {
    mockNeedsConnection = true;
    await open();
    expect(screen.getByTestId('order-actions-needs-connection')).toBeOnTheScreen();
    noCreate();
  });

  it('is not drawn offline, when the page is only its needs-a-connection state', async () => {
    mockOffline = true;
    asRole('admin');
    await render(<CustomerOrderScreen />);
    expect(await screen.findByTestId('order-details-needs-connection')).toBeOnTheScreen();
    noCreate();
  });

  it('is not drawn when every line is dispatched; the empty state\'s "Add items" is the only filled button', async () => {
    serve([line({ item_status: 'FULFILLED', fulfilled_quantity: 5 })]);
    asRole('admin');
    await render(<CustomerOrderScreen />);
    expect(await screen.findByTestId('order-empty-add')).toBeOnTheScreen();
    noCreate();
  });

  it('is not drawn when the business has no order yet', async () => {
    mockRpcHandlers.get_customer_order = async () => ({ data: { exists: false }, error: null });
    asRole('admin');
    await render(<CustomerOrderScreen />);
    expect(await screen.findByTestId('order-empty-add')).toBeOnTheScreen();
    noCreate();
  });
});

describe('"Create dispatch": the tap', () => {
  it('opens dispatch step 1 once, with the order\'s customer chosen and nothing else chosen', async () => {
    await open();
    await user().press(screen.getByRole('button', { name: CREATE }));
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(jest.mocked(router.push).mock.calls[0][0]).toBe('/dispatch-form/step1');
    // The customer is carried in the form's state or in the route; either way the form starts with it chosen.
    const inRoute = JSON.stringify(jest.mocked(router.push).mock.calls).includes(CUSTOMER);
    expect(inRoute || mockStore.getState().dispatchForm.header.customer_id === CUSTOMER).toBe(true);
    // Nothing is pre-chosen in "Choose goods": the order's lines are not copied into the dispatch.
    expect(mockStore.getState().dispatchForm.items).toEqual([]);
  });

  it('opens one form for a double tap', async () => {
    await open();
    const button = screen.getByRole('button', { name: CREATE });
    const tapper = user();
    await tapper.press(button);
    await tapper.press(button);
    expect(router.push).toHaveBeenCalledTimes(1);
  });
});

describe('Remove', () => {
  it('is at the end of the card\'s first row beside the date, and the stepper row ends with +10', async () => {
    await open();
    const remove = screen.getByRole('button', { name: REMOVE });
    const firstRow = remove.parent!;
    expect(within(firstRow).getByText(formatDate('2026-11-29'))).toBeOnTheScreen();
    expect(within(firstRow).getByText('Apple')).toBeOnTheScreen();
    const stepperRow = screen.getByRole('button', { name: 'Add 10 to Apple' }).parent!;
    expect(within(stepperRow).queryByRole('button', { name: REMOVE })).not.toBeOnTheScreen();
  });

  it('asks "Remove Apple?" first and removes nothing until it is answered', async () => {
    let answer: (value: unknown) => void = () => {};
    jest.mocked(askAlert).mockImplementation(() => new Promise((resolve) => { answer = resolve; }) as never);
    await open();
    await user().press(screen.getByRole('button', { name: REMOVE }));
    expect(askAlert).toHaveBeenCalledTimes(1);
    expect(jest.mocked(askAlert).mock.calls[0][0]).toBe('Remove Apple?');
    expect(mockRpcCalls).not.toContain('remove_item_from_order');
    answer('cancel');
  });

  it('removes the line once the question is answered "Remove"', async () => {
    jest.mocked(askAlert).mockResolvedValue('remove' as never);
    await open();
    await user().press(screen.getByRole('button', { name: REMOVE }));
    await screen.findByTestId('order-empty-add');
    expect(mockRpcCalls).toContain('remove_item_from_order');
  });

  it('is disabled with the needs-a-connection ending in its label when the page only has the phone copy', async () => {
    mockNeedsConnection = true;
    asRole('admin');
    await render(<CustomerOrderScreen />);
    const remove = await screen.findByRole('button', { name: needsConnectionLabel(REMOVE) });
    expect(remove).toBeDisabled();
  });

  it('is disabled while the line is being checked', async () => {
    const item = {
      id: 'oline-1', order_id: 'order-1', grn_item_id: 'lot-1', requested_quantity: 5, created_at: '',
      grn_item: { id: 'lot-1', name: 'Apple', packaging: 'Box', current_stock: 400, original_quantity: 400, gr_id: 'grn-1', grn_date: '2026-11-29' },
    } as OrderItem;
    await render(<OrderItemCard item={item} onQuantityChange={jest.fn()} onRemove={jest.fn()} checking="save" />);
    expect(screen.getByRole('button', { name: REMOVE })).toBeDisabled();
  });
});

describe('the header and the summary bar', () => {
  it('shows "Order <number>" whole, not cut to one line', async () => {
    await open();
    const number = screen.getByTestId('order-screen-number');
    expect(number).toHaveTextContent(`Order ${ORDER_NO}`);
    expect(number.props.numberOfLines).toBeUndefined();
  });

  it('shows the saved line whole on row 1 and the counts on row 2', async () => {
    await open();
    const saved = screen.getByText(/^Saved .+ · Test Admin$/);
    expect(saved.props.numberOfLines).toBeUndefined();
    expect(saved.props.adjustsFontSizeToFit).toBeUndefined();
    const row1 = saved.parent!;
    expect(within(row1).queryByText(/item/)).not.toBeOnTheScreen();
    const bar = row1.parent!;
    expect(within(bar).getByText('1 item')).toBeOnTheScreen();
    expect(within(bar).getByText('5 units')).toBeOnTheScreen();
    const barStyle = Object.assign({}, ...[bar.props.style].flat(5).filter(Boolean));
    expect(barStyle.flexDirection).not.toBe('row');
  });

  it('keeps the whole bar read as one label', async () => {
    await open();
    expect(screen.getByLabelText(/^Saved .+ · Test Admin\. 1 item, 5 units$/)).toBeOnTheScreen();
  });
});

describe('Gujarati', () => {
  it('shows "જાવક બનાવો" with its own screen-reader label, and the saved line whole', async () => {
    await setLanguage('gu');
    asRole('admin');
    await render(<CustomerOrderScreen />);
    expect(await screen.findByRole('button', { name: 'Fictional Traders માટે જાવક બનાવો' })).toBeOnTheScreen();
    expect(screen.getByText('જાવક બનાવો')).toBeOnTheScreen();
    expect(screen.getByTestId('order-screen-number')).toHaveTextContent(`ઑર્ડર ${ORDER_NO}`);
    expect(screen.getByText(/સચવાયું · Test Admin$/)).toBeOnTheScreen();
  });
});

