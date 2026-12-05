/**
 * WH-439 + WH-440 comprehensive coverage:
 * - WH-439: Only fulfilled orders -> "No orders yet" for every role; warehouse one list with `has_items: true`,
 *   no "With items" chip, `total_count` badge ("N open"), no "Active orders" header, "Recently dispatched" above cards
 *   and above empty state; unified card tap, Show/Hide items (`OrderItemsPanel` DataTable nested <=5 rows + "+N more items",
 *   "Last updated", Edit, Generate dispatch with/without stock and offline), focus fold, reload on time/count change,
 *   search highlighting; customer plain list with "Active orders", no toggle, no badge.
 * - WH-440: `ordersWaitingStock` gate ON/OFF & customer role; today clock time vs earlier day date+time in English &
 *   Gujarati; stock line 0/1/N with critical colour + alert icon; spoken labels; missing fields omitted cleanly;
 *   memo re-render when `waiting_since` or `short_items` changes; opened card live stock correction in place.
 */
import React from 'react';
import { act, render, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import OrderFlashList from '@/components/lists/OrderFlashList';
import { MemoizedOrderItem } from '@/components/list-items/MemoizedOrderItem';
import { OrderService } from '@/services/order-service';
import { INTRODUCED_BY_MIGRATION, resetFacilityRelease, setFacilityRelease } from '@/config/backendFeatures';
import { clearOperatorServer, saveOperatorServer } from '@/config/operatorServer';
import { setLanguage, t } from '@/i18n';
import { getTokens } from '@/theme/tokens';
import type { Order, OrderItem, OrderServiceResponse } from '@/types/order.types';
import type { OrderWaitingFields } from '@/types/orderWaiting.types';
import { loadFromOrder } from '@/store/slices/dispatchFormSlice';
import { resetScreenFocus, setScreenFocused } from '@/tests/components/focusHarness';

type TestOrder = Order & OrderWaitingFields;

let mockOffline = false;
let mockRole: 'admin' | 'supervisor' | 'staff' | 'customer' = 'supervisor';
const mockDispatch = jest.fn();

jest.mock('@/hooks/useNetworkStatus', () => ({
  useIsOffline: () => mockOffline,
  useNetworkStatus: () => ({ isConnected: !mockOffline }),
}));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnection: () => mockOffline,
  useNeedsConnectionV3: () => mockOffline,
}));
jest.mock('expo-router', () => {
  const push = jest.fn();
  return {
    router: { push },
    useRouter: () => ({ push }),
    useFocusEffect: require('@/tests/components/focusHarness').useFocusEffect,
  };
});
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('react-native-paper', () => Object.fromEntries(
  ['ActivityIndicator', 'Badge', 'IconButton', 'Portal', 'Snackbar', 'Surface'].map(name => [name, name])
));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/hooks/useOrderLiveUpdates', () => ({ useOrderLiveUpdates: jest.fn() }));
jest.mock('@/config/sessionLifecycle', () => ({ getSessionGeneration: () => 1, onSessionChange: () => () => undefined, onCredentialsSettled: jest.fn() }));
jest.mock('@/store/slices/authSlice', () => ({
  forceLogoutOnInvalidToken: jest.fn(),
  logout: { fulfilled: { type: 'auth/logout/fulfilled', match: () => false } },
}));
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn(), getSupabaseClient: jest.fn() }));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/features/filters/configs', () => ({ ...jest.requireActual('@/features/filters/configs/order'), FILTER_CONFIGS: {} }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) => {
    const profile = { id: 'profile-fictional', role: mockRole, name: 'Fictional User', assignedCustomerIds: ['cust-1'] };
    return selector({
      theme: { preference: 'light', brand: 'orange' },
      auth: { userProfile: profile, ...profile },
      listFilters: { lists: {} },
      ...profile,
    });
  },
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/skeletons', () => ({ ListSkeleton: () => null }));
jest.mock('@/components/CustomerSearchBottomSheet', () => ({
  CustomerSearchBottomSheet: require('react').forwardRef(() => null),
}));
jest.mock('@/components/RecentDispatchedOrdersSection', () => {
  const ReactActual = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => ReactActual.createElement(Text, { testID: 'recent-dispatched-section' }, 'Recently dispatched'),
  };
});
jest.mock('@/features/dispatch/utils/openDispatchForms', () => ({ openDispatchFormBlocking: () => null }));
jest.mock('@/features/unsent/limitDialog', () => ({ refuseAtLimit: () => false }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/services/order-service', () => ({
  OrderService: { getOrdersList: jest.fn(), getOrderWithItems: jest.fn() },
}));

const getOrdersList = jest.mocked(OrderService.getOrdersList);
const getOrderWithItems = jest.mocked(OrderService.getOrderWithItems);
const push = jest.mocked(router.push);

const SERVER = {
  origin: 'https://fictional.example.test',
  instanceId: 'fictional-1',
  displayName: 'Fictional Cold Store',
  companyName: 'Fictional Co',
};

async function setWaitingGate(enabled: boolean) {
  await saveOperatorServer(SERVER, false);
  const minMigration = INTRODUCED_BY_MIGRATION.ordersWaitingStock;
  expect(minMigration).toBeGreaterThanOrEqual(249);
  const num = enabled ? minMigration : minMigration - 1;
  setFacilityRelease(SERVER, {
    backendRelease: '0.8.0',
    schemaHead: `${String(num).padStart(14, '0')}_orders_waiting_stock`,
  });
}

const makeOrder = (overrides: Partial<TestOrder> = {}): TestOrder => ({
  id: 'order-1',
  customer_id: 'cust-1',
  customer: { id: 'cust-1', name: 'Fictional Traders', city: 'Northgate', active: true },
  status: 'OPEN',
  item_count: 2,
  quantity_sum: 15,
  updated_at: '2026-10-16T05:00:00.000Z',
  created_at: '2026-10-15T05:00:00.000Z',
  updated_by_display_name: 'Fictional Clerk',
  ...overrides,
} as TestOrder);

const makeLine = (idx: number, requested: number, stock: number): OrderItem => ({
  id: `line-${idx}`,
  order_id: 'order-1',
  grn_item_id: `lot-${idx}`,
  requested_quantity: requested,
  created_at: '2026-10-16T04:00:00.000Z',
  grn_item: {
    id: `lot-${idx}`,
    name: `Example Item ${idx}`,
    packaging: 'Bag',
    package_mark: `MK-${idx}`,
    current_stock: stock,
    original_quantity: 50,
    gr_id: 'grn-1',
    grn_number: 'A0001',
    grn_date: '2026-10-10',
  },
});

const iconsNamed = (name: string) => {
  const found: NonNullable<typeof screen.root>[] = [];
  const walk = (node: NonNullable<typeof screen.root>) => {
    if ((node.type as unknown) === 'Icon' && node.props.name === name) found.push(node);
    for (const child of node.children) if (typeof child !== 'string') walk(child as NonNullable<typeof screen.root>);
  };
  if (screen.root) walk(screen.root);
  return found;
};

const textsInOrder = (): string[] => screen.queryAllByText(/[\s\S]*/).map(node => [node.props.children].flat().join(''));

const user = userEvent.setup({ delay: 0 });
const hidden = { includeHiddenElements: true } as const;

beforeEach(() => {
  resetScreenFocus();
  mockOffline = false;
  mockRole = 'supervisor';
  mockDispatch.mockClear();
  push.mockClear();
  getOrdersList.mockReset();
  getOrderWithItems.mockReset();
});

afterEach(async () => {
  setLanguage('en');
  await clearOperatorServer();
  resetFacilityRelease();
  jest.restoreAllMocks();
});

describe('WH-439: unified Orders list', () => {
  it.each(['admin', 'supervisor', 'staff', 'customer'] as const)(
    'shows "No orders yet" (never a blank list) when server returns only fulfilled orders for %s',
    async (role) => {
      mockRole = role;
      getOrdersList.mockResolvedValue({
        success: true,
        message: '',
        data: [
          makeOrder({ id: 'disp-1', status: 'DISPATCHED', item_count: 3 }),
          makeOrder({ id: 'empty-1', status: 'OPEN', item_count: 0, quantity_sum: 0 }),
        ],
        metadata: { has_more: false, total_count: 0 },
      } as OrderServiceResponse<Order[]>);

      await render(<OrderFlashList />);
      expect(await screen.findByText('No orders yet')).toBeOnTheScreen();
      expect(screen.queryByText('Fictional Traders')).not.toBeOnTheScreen();
      if (role === 'customer') {
        expect(screen.queryByTestId('recent-dispatched-section', hidden)).not.toBeOnTheScreen();
      } else {
        const recent = screen.getByTestId('recent-dispatched-section');
        expect(recent).toBeOnTheScreen();
        const all = textsInOrder();
        expect(all.indexOf('Recently dispatched')).toBeLessThan(all.indexOf('No orders yet'));
      }
    }
  );

  it('warehouse role: no switch, no With items chip, always passes has_items: true, count badge uses total_count, no Active orders header, Recently dispatched below the open orders', async () => {
    getOrdersList.mockResolvedValue({
      success: true,
      message: '',
      data: [makeOrder({ id: 'o-1' })],
      metadata: { has_more: true, total_count: 14 },
    } as OrderServiceResponse<Order[]>);

    await render(<OrderFlashList />);
    expect(await screen.findByText('Fictional Traders')).toBeOnTheScreen();

    expect(getOrdersList).toHaveBeenCalledWith(expect.objectContaining({ has_items: true }));
    expect(screen.queryByText('With items', hidden)).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('Queue', hidden)).not.toBeOnTheScreen();
    expect(screen.queryByText('Active orders', hidden)).not.toBeOnTheScreen();

    const badge = screen.getByLabelText('14 orders open');
    expect(badge).toHaveTextContent('14');

    const all = textsInOrder();
    expect(all.indexOf('Fictional Traders')).toBeGreaterThanOrEqual(0);
    expect(all.indexOf('Recently dispatched')).toBeGreaterThan(all.indexOf('Fictional Traders'));
  });

  it('customer account: plain card with Active orders header, NO Show items toggle, NO count badge, NO Recently dispatched', async () => {
    mockRole = 'customer';
    getOrdersList.mockResolvedValue({
      success: true,
      message: '',
      data: [makeOrder({ id: 'o-1' })],
      metadata: { has_more: false, total_count: 1 },
    } as OrderServiceResponse<Order[]>);

    await render(<OrderFlashList />);
    expect(await screen.findByText('ACTIVE ORDERS')).toBeOnTheScreen();
    expect(screen.getByLabelText('Active orders, 1 order')).toBeOnTheScreen();
    expect(screen.getByText('Fictional Traders')).toBeOnTheScreen();
    expect(screen.queryByText('Show items', hidden)).not.toBeOnTheScreen();
    expect(screen.queryByLabelText(/open$/, hidden)).not.toBeOnTheScreen();
    expect(screen.queryByTestId('recent-dispatched-section', hidden)).not.toBeOnTheScreen();
  });

  it('unified card: tap opens order, Show items expands 5 rows + "2 more items", Last updated, Edit, Generate dispatch, Hide items collapses', async () => {
    const order = makeOrder({ id: 'o-1', item_count: 7, quantity_sum: 70 });
    const sevenLines = Array.from({ length: 7 }, (_, i) => makeLine(i + 1, 5, 20));
    getOrdersList.mockResolvedValue({
      success: true,
      message: '',
      data: [order],
      metadata: { has_more: false, total_count: 1 },
    } as OrderServiceResponse<Order[]>);
    getOrderWithItems.mockResolvedValue({
      success: true,
      message: '',
      data: { ...order, items: sevenLines },
    });

    await render(<OrderFlashList />);
    expect(await screen.findByText('Fictional Traders')).toBeOnTheScreen();
    expect(screen.getByLabelText('1 order open')).toHaveTextContent('1');

    // Tapping the card opens the order
    await user.press(screen.getByRole('button', { name: /^Order for Fictional Traders/ }));
    expect(push).toHaveBeenCalledWith('/orders/cust-1');
    push.mockClear();

    // Tapping Show items expands OrderItemsPanel
    const toggle = screen.getByTestId('order-card-toggle-o-1');
    expect(toggle).toHaveTextContent('Show items');
    await user.press(toggle);

    expect(await screen.findByText('Example Item 1')).toBeOnTheScreen();
    expect(screen.getByText('Example Item 5')).toBeOnTheScreen();
    expect(screen.queryByText('Example Item 6', hidden)).not.toBeOnTheScreen();
    expect(screen.getByText('2 more items')).toBeOnTheScreen();
    expect(screen.getByText('Last updated')).toBeOnTheScreen();
    expect(screen.getByText(/Fictional Clerk/)).toBeOnTheScreen();

    // Edit navigates to the order screen
    await user.press(screen.getByRole('button', { name: /Edit order for Fictional Traders/ }));
    expect(push).toHaveBeenCalledWith('/orders/cust-1');
    push.mockClear();

    // Generate dispatch with stock dispatches loadFromOrder and navigates
    const dispatchBtn = screen.getByTestId('queue-card-dispatch-o-1');
    expect(dispatchBtn).toBeEnabled();
    await user.press(dispatchBtn);
    expect(mockDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: loadFromOrder.type,
        payload: expect.objectContaining({ source_order_id: 'o-1' }),
      })
    );
    expect(push).toHaveBeenCalledWith('/dispatch-form/step1');

    // Hide items collapses
    await user.press(screen.getByTestId('order-card-toggle-o-1'));
    expect(screen.getByTestId('order-card-toggle-o-1')).toHaveTextContent('Show items');
    expect(screen.queryByTestId('order-items-o-1', hidden)).not.toBeOnTheScreen();
  });

  it('Generate dispatch is disabled without stock and disabled with offline label when offline', async () => {
    const order = makeOrder({ id: 'o-nostock', item_count: 1, quantity_sum: 5 });
    getOrderWithItems.mockResolvedValue({
      success: true,
      message: '',
      data: { ...order, items: [makeLine(1, 5, 0)] },
    });

    await render(
      <MemoizedOrderItem order={order} onPress={jest.fn()} onToggleExpand={jest.fn()} expanded />
    );
    expect(await screen.findByText('Example Item 1')).toBeOnTheScreen();
    expect(screen.getByTestId('queue-card-dispatch-o-nostock')).toBeDisabled();
    expect(screen.getByText(t('lists.orderGroup.noStockText'))).toBeOnTheScreen();

    // With stock, while offline: disabled and accessibilityLabel says needs a connection
    mockOffline = true;
    getOrderWithItems.mockResolvedValue({
      success: true,
      message: '',
      data: { ...order, items: [makeLine(1, 5, 10)] },
    });
    const stockedOrder = makeOrder({ id: 'o-off', item_count: 1, quantity_sum: 5 });
    await screen.rerender(
      <MemoizedOrderItem order={stockedOrder} onPress={jest.fn()} onToggleExpand={jest.fn()} expanded />
    );
    expect(await screen.findByText('Example Item 1')).toBeOnTheScreen();
    const btn = screen.getByTestId('queue-card-dispatch-o-off');
    expect(btn).toBeDisabled();
    expect(btn).toHaveAccessibleName(/needs a connection/i);
  });

  it('folds open cards when screen loses focus and returns, and reloads open card when order time or counts change', async () => {
    const order = makeOrder({ id: 'o-fold', item_count: 1, quantity_sum: 5, updated_at: '2026-10-16T05:00:00.000Z' });
    getOrdersList.mockResolvedValue({
      success: true,
      message: '',
      data: [order],
      metadata: { has_more: false, total_count: 1 },
    } as OrderServiceResponse<Order[]>);
    getOrderWithItems.mockResolvedValue({
      success: true,
      message: '',
      data: { ...order, items: [makeLine(1, 5, 10)] },
    });

    await render(<OrderFlashList />);
    await user.press(await screen.findByTestId('order-card-toggle-o-fold'));
    expect(await screen.findByText('Example Item 1')).toBeOnTheScreen();
    expect(getOrderWithItems).toHaveBeenCalledTimes(1);

    // Away and back folds the open card
    await act(async () => { setScreenFocused(false); });
    await act(async () => { setScreenFocused(true); });
    expect(screen.queryByTestId('order-items-o-fold', hidden)).not.toBeOnTheScreen();

    // Standalone card: changing updated_at or counts on an expanded card remounts and reloads items
    getOrderWithItems.mockClear();
    const base = makeOrder({ id: 'o-reload', item_count: 1, quantity_sum: 5, updated_at: '2026-10-16T05:00:00.000Z' });
    getOrderWithItems.mockResolvedValue({
      success: true,
      message: '',
      data: { ...base, items: [makeLine(1, 5, 10)] },
    });
    await render(<MemoizedOrderItem order={base} onPress={jest.fn()} onToggleExpand={jest.fn()} expanded />);
    expect(await screen.findByText('Example Item 1')).toBeOnTheScreen();
    expect(getOrderWithItems).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <MemoizedOrderItem
        order={{ ...base, updated_at: '2026-10-16T05:05:00.000Z', quantity_sum: 8 }}
        onPress={jest.fn()}
        onToggleExpand={jest.fn()}
        expanded
      />
    );
    expect(await screen.findByText('Example Item 1')).toBeOnTheScreen();
    expect(getOrderWithItems).toHaveBeenCalledTimes(2);
  });

  it('keeps search highlighting on customer name and hidden matched line items', async () => {
    const order = makeOrder({
      customer: { id: 'cust-1', name: 'Garlic Growers Co', city: 'Northgate', active: true },
      items: [{ grn_items_item_name: 'Red Garlic', grn_items_package_mark: 'RG-1', grns_gr_no: null }] as unknown as OrderItem[],
    });
    await render(<MemoizedOrderItem order={order} onPress={jest.fn()} words={['garlic']} onToggleExpand={jest.fn()} expanded={false} />);
    expect(screen.getByText('Garlic Growers Co')).toBeOnTheScreen();
    expect(screen.getByText('Red Garlic')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Order for Garlic Growers Co/ })).toHaveAccessibleName(/Matched Red Garlic$/);
  });
});

describe('WH-440: waiting time, live stock, and opened-card correction', () => {
  it('gate ON + warehouse role: today clock time and earlier day date+time, 0/1/3 short items with critical colour + alert icon, and spoken label', async () => {
    await setWaitingGate(true);
    const now = new Date(2026, 9, 16, 15, 0);
    const todayWait = new Date(2026, 9, 16, 10, 42).toISOString();
    const earlierWait = new Date(2026, 9, 9, 16, 5).toISOString();
    jest.useFakeTimers({
      now,
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
    });
    try {
      const tokens = getTokens('orange', 'light');
      const o0 = makeOrder({ id: 'o-0', waiting_since: todayWait, short_items: 0 });
      await render(<MemoizedOrderItem order={o0} onPress={jest.fn()} onToggleExpand={jest.fn()} expanded={false} />);

      expect(screen.getByText('Northgate · Waiting since 10:42 am')).toBeOnTheScreen();
      expect(screen.getByText('All in stock')).toBeOnTheScreen();
      expect(iconsNamed('alert')).toHaveLength(0);
      expect(screen.getByRole('button', { name: /^Order for Fictional Traders/ })).toHaveAccessibleName(
        'Order for Fictional Traders, 2 items · 15 units, Location: Northgate, Waiting since 10:42 am, All in stock'
      );

      // 1 item short (earlier day date+time)
      const o1 = makeOrder({ id: 'o-1', waiting_since: earlierWait, short_items: 1 });
      await screen.rerender(<MemoizedOrderItem order={o1} onPress={jest.fn()} onToggleExpand={jest.fn()} expanded={false} />);
      expect(screen.getByText('Northgate · Waiting since 09/10/26, 4:05 pm')).toBeOnTheScreen();
      const short1 = screen.getByText('1 item short');
      expect(short1).toBeOnTheScreen();
      expect(short1).toHaveStyle({ color: tokens.status.critical.text });
      const alerts1 = iconsNamed('alert');
      expect(alerts1).toHaveLength(1);
      expect(alerts1[0].props.color).toBe(tokens.status.critical.text);
      expect(screen.getByRole('button', { name: /^Order for Fictional Traders/ })).toHaveAccessibleName(
        'Order for Fictional Traders, 2 items · 15 units, Location: Northgate, Waiting since 9 Oct 2026, 4:05 pm, 1 item short of stock'
      );

      // 3 items short
      const o3 = makeOrder({ id: 'o-3', waiting_since: todayWait, short_items: 3 });
      await screen.rerender(<MemoizedOrderItem order={o3} onPress={jest.fn()} onToggleExpand={jest.fn()} expanded={false} />);
      const short3 = screen.getByText('3 items short');
      expect(short3).toBeOnTheScreen();
      expect(short3).toHaveStyle({ color: tokens.status.critical.text });
      expect(iconsNamed('alert')).toHaveLength(1);
      expect(screen.getByRole('button', { name: /^Order for Fictional Traders/ })).toHaveAccessibleName(
        'Order for Fictional Traders, 2 items · 15 units, Location: Northgate, Waiting since 10:42 am, 3 items short of stock'
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('gate ON + warehouse role in Gujarati: waiting time and stock line (0, 1, 3)', async () => {
    await setWaitingGate(true);
    setLanguage('gu');
    const now = new Date(2026, 9, 16, 15, 0);
    const todayWait = new Date(2026, 9, 16, 10, 42).toISOString();
    jest.useFakeTimers({
      now,
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
    });
    try {
      await render(
        <MemoizedOrderItem
          order={makeOrder({ id: 'o-gu-0', waiting_since: todayWait, short_items: 0 })}
          onPress={jest.fn()}
          onToggleExpand={jest.fn()}
          expanded={false}
        />
      );
      expect(screen.getByText(/થી બાકી/)).toBeOnTheScreen();
      expect(screen.getByText('બધું સ્ટોકમાં છે')).toBeOnTheScreen();

      await screen.rerender(
        <MemoizedOrderItem
          order={makeOrder({ id: 'o-gu-1', waiting_since: todayWait, short_items: 1 })}
          onPress={jest.fn()}
          onToggleExpand={jest.fn()}
          expanded={false}
        />
      );
      expect(screen.getByText('૧ આઇટમ ઓછી')).toBeOnTheScreen();

      await screen.rerender(
        <MemoizedOrderItem
          order={makeOrder({ id: 'o-gu-3', waiting_since: todayWait, short_items: 3 })}
          onPress={jest.fn()}
          onToggleExpand={jest.fn()}
          expanded={false}
        />
      );
      expect(screen.getByText('૩ આઇટમ ઓછી')).toBeOnTheScreen();
      expect(iconsNamed('alert')).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('omits only the missing part cleanly when waiting_since or short_items is null/absent', async () => {
    await setWaitingGate(true);
    const todayWait = new Date(2026, 9, 16, 10, 42).toISOString();
    jest.useFakeTimers({
      now: new Date(2026, 9, 16, 15, 0),
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
    });
    try {
      // Missing waiting_since, has short_items
      await render(
        <MemoizedOrderItem
          order={makeOrder({ id: 'o-m1', waiting_since: null, short_items: 2 })}
          onPress={jest.fn()}
          onToggleExpand={jest.fn()}
          expanded={false}
        />
      );
      expect(screen.getByText('Northgate')).toBeOnTheScreen();
      expect(screen.queryByText(/Waiting since/)).not.toBeOnTheScreen();
      expect(screen.getByText('2 items short')).toBeOnTheScreen();

      // Has waiting_since, missing short_items
      await screen.rerender(
        <MemoizedOrderItem
          order={makeOrder({ id: 'o-m2', waiting_since: todayWait, short_items: null })}
          onPress={jest.fn()}
          onToggleExpand={jest.fn()}
          expanded={false}
        />
      );
      expect(screen.getByText('Northgate · Waiting since 10:42 am')).toBeOnTheScreen();
      expect(screen.queryByTestId('order-card-stock', hidden)).not.toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps today\'s card (no waiting time, no stock line) when gate is OFF or for a customer account', async () => {
    const waitingAt = new Date(2026, 9, 9, 16, 5).toISOString();
    const updatedAt = new Date(2026, 9, 16, 10, 30).toISOString();
    const order = makeOrder({ id: 'o-off', waiting_since: waitingAt, short_items: 2, updated_at: updatedAt });

    // Gate OFF (below INTRODUCED_BY_MIGRATION.ordersWaitingStock)
    await setWaitingGate(false);
    await render(<MemoizedOrderItem order={order} onPress={jest.fn()} onToggleExpand={jest.fn()} expanded={false} />);
    expect(screen.getByText('Northgate · 16/10/26')).toBeOnTheScreen();
    expect(screen.queryByText(/Waiting since/, hidden)).not.toBeOnTheScreen();
    expect(screen.queryByTestId('order-card-stock', hidden)).not.toBeOnTheScreen();

    // Gate ON, customer account (no onToggleExpand)
    await setWaitingGate(true);
    await screen.rerender(<MemoizedOrderItem order={order} onPress={jest.fn()} />);
    expect(screen.getByText('Northgate · 16/10/26')).toBeOnTheScreen();
    expect(screen.queryByText(/Waiting since/, hidden)).not.toBeOnTheScreen();
    expect(screen.queryByTestId('order-card-stock', hidden)).not.toBeOnTheScreen();
  });

  it('memo comparator re-renders the card when only waiting_since or short_items changes on refresh', async () => {
    await setWaitingGate(true);
    const now = new Date(2026, 9, 16, 15, 0);
    const wait1 = new Date(2026, 9, 16, 10, 42).toISOString();
    const wait2 = new Date(2026, 9, 16, 11, 15).toISOString();
    jest.useFakeTimers({
      now,
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
    });
    try {
      const onPress = jest.fn();
      const onToggleExpand = jest.fn();
      const base = makeOrder({ id: 'o-memo', waiting_since: wait1, short_items: 0 });
      await render(<MemoizedOrderItem order={base} onPress={onPress} onToggleExpand={onToggleExpand} expanded={false} />);
      expect(screen.getByText('All in stock')).toBeOnTheScreen();
      expect(screen.getByText('Northgate · Waiting since 10:42 am')).toBeOnTheScreen();

      // Only short_items changes (updated_at unchanged)
      await screen.rerender(
        <MemoizedOrderItem order={{ ...base, short_items: 2 }} onPress={onPress} onToggleExpand={onToggleExpand} expanded={false} />
      );
      expect(screen.getByText('2 items short')).toBeOnTheScreen();

      // Only waiting_since changes (updated_at unchanged)
      await screen.rerender(
        <MemoizedOrderItem order={{ ...base, short_items: 2, waiting_since: wait2 }} onPress={onPress} onToggleExpand={onToggleExpand} expanded={false} />
      );
      expect(screen.getByText('Northgate · Waiting since 11:15 am')).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  it('opened card live correction: corrects the card stock line in place when OrderItemsPanel loads live items that disagree', async () => {
    await setWaitingGate(true);
    const order = makeOrder({
      id: 'o-live',
      item_count: 3,
      quantity_sum: 20,
      waiting_since: '2026-10-09T10:35:00.000Z',
      short_items: 0, // stale list count says "All in stock"
    });
    getOrdersList.mockResolvedValue({
      success: true,
      message: '',
      data: [order],
      metadata: { has_more: false, total_count: 1 },
    } as OrderServiceResponse<Order[]>);
    // Live items reveal 2 lines are short of stock!
    getOrderWithItems.mockResolvedValue({
      success: true,
      message: '',
      data: {
        ...order,
        items: [
          makeLine(1, 10, 4), // short
          makeLine(2, 5, 5),  // enough
          makeLine(3, 5, 0),  // short
        ],
      },
    });

    await render(<OrderFlashList />);
    expect(await screen.findByText('All in stock')).toBeOnTheScreen();
    expect(iconsNamed('alert')).toHaveLength(0);

    // Open the card -> live items load -> card stock line corrects in place to "2 items short"
    await user.press(screen.getByTestId('order-card-toggle-o-live'));
    expect(await screen.findByText('Example Item 1')).toBeOnTheScreen();
    expect(await screen.findByText('2 items short')).toBeOnTheScreen();
    expect(screen.queryByText('All in stock', hidden)).not.toBeOnTheScreen();

    // Reverse: stale list says "2 items short", live items have enough stock -> corrects to "All in stock"
    const orderReverse = makeOrder({
      id: 'o-live-rev',
      item_count: 1,
      quantity_sum: 5,
      waiting_since: '2026-10-09T10:35:00.000Z',
      short_items: 2,
    });
    getOrdersList.mockResolvedValue({
      success: true,
      message: '',
      data: [orderReverse],
      metadata: { has_more: false, total_count: 1 },
    } as OrderServiceResponse<Order[]>);
    getOrderWithItems.mockResolvedValue({
      success: true,
      message: '',
      data: { ...orderReverse, items: [makeLine(1, 5, 10)] },
    });
    await render(<OrderFlashList />);
    expect(await screen.findByText('2 items short')).toBeOnTheScreen();
    await user.press(screen.getByTestId('order-card-toggle-o-live-rev'));
    expect(await screen.findByText('All in stock')).toBeOnTheScreen();
    expect(screen.queryByText('2 items short', hidden)).not.toBeOnTheScreen();
  });
});
