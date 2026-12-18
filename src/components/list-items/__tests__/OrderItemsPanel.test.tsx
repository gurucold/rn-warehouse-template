/**
 * Migrated from CustomerOrderGroupCard.test.tsx (WH-439):
 * An expanded unified order card (`MemoizedOrderItem` + `OrderItemsPanel`) that cannot load its lines
 * asks once, shows why, and asks again only when the user says so (M9-1: it used to ask without end).
 * Also verifies deactivated customer tag and accessibility label on the unified warehouse card.
 */
import React from 'react';
import { act, render, screen, userEvent, within } from '@testing-library/react-native';
import { MemoizedOrderItem } from '@/components/list-items/MemoizedOrderItem';
import { OrderItemsPanel } from '@/components/list-items/OrderItemsPanel';
import { OrderService } from '@/services/order-service';
import { setLanguage, t } from '@/i18n';
import type { Order } from '@/types/order.types';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: jest.fn() }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true }) }));
jest.mock('@/services/order-service', () => ({ OrderService: { getOrderWithItems: jest.fn() } }));

let mockWindow: { width: number; height: number; scale: number; fontScale: number } | null = null;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindow ?? require('react-native').Dimensions.get('window'),
}));

const getOrderWithItems = OrderService.getOrderWithItems as jest.Mock;

const order = {
  id: 'order-1',
  customer_id: 'customer-1',
  customer: { id: 'customer-1', name: 'Fictional Traders' },
  item_count: 1,
  quantity_sum: 5,
  updated_at: '2026-10-10T08:00:00Z',
} as unknown as Order;

const lines = [{ id: 'line-1', requested_quantity: 5, grn_item: { name: 'Example Potatoes', current_stock: 20 } }];

const texts = (): string[] => screen.queryAllByText(/[\s\S]*/, { includeHiddenElements: true }).map(node => [].concat(node.props.children).join(''));

async function draw(expanded = true) {
  await render(
    <MemoizedOrderItem
      order={order}
      onPress={jest.fn()}
      onToggleExpand={jest.fn()}
      expanded={expanded}
    />
  );
  // Let any follow-up requests a looping card would make run.
  for (let i = 0; i < 5; i += 1) await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
}

let warned: jest.SpyInstance;
let errored: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  warned = jest.spyOn(console, 'warn').mockImplementation(() => {});
  errored = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  setLanguage('en');
  mockWindow = null;
});

it('asks once when the server refuses, and shows the reason with a retry', async () => {
  getOrderWithItems.mockResolvedValue({ success: false, message: 'Order not found' });
  await draw();

  expect(getOrderWithItems).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Order not found')).toBeOnTheScreen();
  expect(texts()).not.toContain(t('lists.orderGroup.noItems'));
  expect(screen.getAllByLabelText(t('lists.orderGroup.retryLabel')).length).toBeGreaterThan(0);
});

// WH-625: the open card's lines are headed by icons, the words as their spoken names.
it.each([
  ['en', ['Item', 'Stock', 'Qty']],
  ['gu', ['આઇટમ', t('common.stock', undefined, 'gu'), t('lists.card.colQty', undefined, 'gu')]],
] as const)('heads Item, Stock and Qty with icons and no words (%s)', async (language, names) => {
  setLanguage(language);
  // A phone at the ordinary text size, where Stock has its own column (the test environment's text is large).
  mockWindow = { width: 392, height: 780, scale: 3, fontScale: 1 };
  getOrderWithItems.mockResolvedValue({ success: true, data: { ...order, order_items: lines, items: lines } });
  await draw();

  const headings = screen.queryAllByTestId(/^order-lines-order-1-heading-/, { includeHiddenElements: true });
  expect(headings.map(h => h.props.accessibilityLabel)).toEqual([...names]);
  expect(headings.map(h => h.queryAll(n => typeof n.props.name === 'string').map(n => n.props.name))).toEqual([
    ['package-variant-closed'],
    ['warehouse'],
    ['clipboard-list-outline'],
  ]);
  expect(screen.getByText('Example Potatoes')).toBeOnTheScreen();
  // Within the table: the card above it writes "નંગ" as its quantity unit.
  const lineTable = within(screen.getByTestId('order-lines-order-1', { includeHiddenElements: true }));
  for (const word of names) expect(lineTable.queryByText(word, { includeHiddenElements: true })).not.toBeOnTheScreen();
});

it('asks once when the request throws', async () => {
  getOrderWithItems.mockRejectedValue(new Error('Network request failed'));
  await draw();

  expect(getOrderWithItems).toHaveBeenCalledTimes(1);
  expect(texts()).toContain(t('lists.orderGroup.loadFailed'));
});

it('asks again when "Try again" is pressed, and shows the lines when that works', async () => {
  getOrderWithItems.mockResolvedValueOnce({ success: false, message: 'Order not found' });
  await draw();
  getOrderWithItems.mockResolvedValue({ success: true, data: { ...order, items: lines } });

  await userEvent.press(screen.getAllByLabelText(t('lists.orderGroup.retryLabel'))[0]);
  for (let i = 0; i < 3; i += 1) await act(async () => new Promise(resolve => setTimeout(resolve, 0)));

  expect(getOrderWithItems).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Example Potatoes')).toBeOnTheScreen();
  expect(texts()).not.toContain('Order not found');
});

it('asks once for an order that loads', async () => {
  getOrderWithItems.mockResolvedValue({ success: true, data: { ...order, items: lines } });
  await draw();
  expect(getOrderWithItems).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Example Potatoes')).toBeOnTheScreen();
});

it('asks for nothing while the card is closed', async () => {
  getOrderWithItems.mockResolvedValue({ success: false, message: 'Order not found' });
  await draw(false);
  expect(getOrderWithItems).not.toHaveBeenCalled();
});

describe('Unified order card of a deactivated business', () => {
  const withActive = (active?: boolean) => ({ ...order, customer: { ...order.customer, ...(active === undefined ? {} : { active }) } }) as unknown as Order;
  /** The card's main button: opens the order and carries its full spoken description. */
  const header = () => screen.getByRole('button', { name: /^Order for / });
  const drawOrder = async (o: Order) => {
    await render(<MemoizedOrderItem order={o} onPress={jest.fn()} onToggleExpand={jest.fn()} expanded={false} />);
  };

  it('shows the Deactivated tag and says so in the header label', async () => {
    await drawOrder(withActive(false));
    expect(texts()).toEqual(expect.arrayContaining(['Deactivated']));
    // An open order with items shows no fixed "Open" tag (owner, 2026-10-17).
    expect(texts()).not.toContain('Open');
    expect(header()).toHaveAccessibleName(/, deactivated$/);
  });

  it.each([[true], [undefined]])('shows no tag when active is %s', async (active) => {
    await drawOrder(withActive(active));
    expect(texts()).not.toContain('Deactivated');
    expect(header()).not.toHaveAccessibleName(/deactivated/);
  });

  it('redraws when only customer.active changes on the same order', async () => {
    const onPress = jest.fn();
    const onToggleExpand = jest.fn();
    await render(<MemoizedOrderItem order={withActive(true)} onPress={onPress} onToggleExpand={onToggleExpand} expanded={false} />);
    expect(texts()).not.toContain('Deactivated');
    await screen.rerender(<MemoizedOrderItem order={withActive(false)} onPress={onPress} onToggleExpand={onToggleExpand} expanded={false} />);
    expect(texts()).toContain('Deactivated');
  });
});

describe('WH-450: a late answer after the panel is gone', () => {
  const panel = (onShortItems: jest.Mock) => <OrderItemsPanel order={order} onShortItems={onShortItems} />;
  const flush = async () => { for (let i = 0; i < 3; i += 1) await act(async () => new Promise(resolve => setTimeout(resolve, 0))); };

  it('a late answer reports no short items and logs nothing', async () => {
    let answer!: (value: unknown) => void;
    getOrderWithItems.mockReturnValue(new Promise(resolve => { answer = resolve; }));
    const onShortItems = jest.fn();
    await render(panel(onShortItems));
    expect(getOrderWithItems).toHaveBeenCalledTimes(1);
    await screen.unmount();
    await act(async () => { answer({ success: true, data: { ...order, items: lines } }); });
    await flush();
    expect(onShortItems).not.toHaveBeenCalled();
    expect(warned).not.toHaveBeenCalled();
    expect(errored).not.toHaveBeenCalled();
  });

  it('a late failure logs nothing and reports nothing', async () => {
    let fail!: (reason: unknown) => void;
    getOrderWithItems.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
    const onShortItems = jest.fn();
    await render(panel(onShortItems));
    await screen.unmount();
    await act(async () => { fail(new Error('Network request failed')); });
    await flush();
    expect(onShortItems).not.toHaveBeenCalled();
    expect(warned).not.toHaveBeenCalled();
    expect(errored).not.toHaveBeenCalled();
  });

  it('while mounted the lines show, the spinner ends and the short count is reported', async () => {
    getOrderWithItems.mockResolvedValue({ success: true, data: { ...order, items: lines } });
    const onShortItems = jest.fn();
    await render(panel(onShortItems));
    await flush();
    expect(screen.getByText('Example Potatoes')).toBeOnTheScreen();
    expect(onShortItems).toHaveBeenCalledWith('order-1', 0);
    expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
  });
});
