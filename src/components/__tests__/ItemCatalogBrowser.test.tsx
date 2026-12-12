import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import ItemCatalogBrowser from '../ItemCatalogBrowser';
import { OrderService } from '@/services/order-service';
import { BRANDS, getTokens, type Mode } from '@/theme/tokens';

let mockState: { theme: { preference: string; brand: string } } = { theme: { preference: 'light', brand: 'orange' } };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));

jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@gorhom/bottom-sheet', () => {
  const React = require('react');
  return {
    BottomSheetModal: React.forwardRef((props: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({ present: jest.fn(), dismiss: jest.fn() }));
      return React.createElement('BottomSheet', null, props.children);
    }),
    BottomSheetBackdrop: () => null,
    BottomSheetFlatList: (props: any) => React.createElement('CatalogList', { testID: 'catalog-list', onEndReached: props.onEndReached, contentContainerStyle: props.contentContainerStyle },
      props.ListHeaderComponent, props.data.length ? props.data.map((item: any) =>
        React.createElement('CatalogItem', { key: item.id, testID: `catalog-item-${item.id}` }, props.renderItem({ item }))) : props.ListEmptyComponent),
  };
});
jest.mock('@/services/order-service', () => ({ OrderService: {
  getAvailableItems: jest.fn(() => Promise.resolve({ success: true, data: [] })),
  searchCustomerItemsForOrder: jest.fn(() => Promise.resolve({ success: true, data: [] })),
} }));
jest.mock('@/services/stock-service', () => ({ StockService: {
  getCustomerGRNItems: jest.fn(() => Promise.resolve({ success: true, data: [] })),
} }));
jest.mock('@/services/session-recent-items-service', () => ({ SessionRecentItemsService: {
  loadRecentlyAddedItems: jest.fn(() => Promise.resolve([])),
  cleanupExpiredItems: jest.fn(() => Promise.resolve()),
} }));
jest.mock('../StockIndicator', () => 'StockIndicator');
jest.mock('../RecentItemsQuickAdd', () => 'RecentItemsQuickAdd');

const emptyOrderItems: NonNullable<React.ComponentProps<typeof ItemCatalogBrowser>['currentOrderItems']> = [];

const catalogItem = (id: string, name: string) => ({
  id, name, packaging: 'Bag', package_mark: '', current_stock: 5, original_quantity: 10,
  catalog_id: null, catalog: null, rack: '', weight: 10, gr_id: 'fictional-grn', grn_number: 'FXG001',
  grn_date: '2026-09-30', image_url: null, pricing_mode: 'MONTHLY', created_at: '', updated_at: '',
});

type Reply = { success: boolean; data: ReturnType<typeof catalogItem>[] };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(settle => { resolve = settle; });
  return { promise, resolve };
}
// Replies a test holds back; released after each test so a failing test cannot leave work hanging.
const held: Array<ReturnType<typeof deferred<Reply>>> = [];
const hold = () => {
  const reply = deferred<Reply>();
  held.push(reply);
  return reply;
};

const listedItemIds = () =>
  screen.queryAllByTestId(/^catalog-item-/).map(node => String(node.props.testID).replace('catalog-item-', ''));

const user = userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
const searchBox = () => screen.getByLabelText('Search stock items');
const renderBrowser = (onAddItems = jest.fn()) =>
  render(<ItemCatalogBrowser isVisible currentOrderItems={emptyOrderItems} customerId="customer-a" onClose={jest.fn()} onAddItems={onAddItems} />);

beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); mockState = { theme: { preference: 'light', brand: 'orange' } }; });
afterEach(() => {
  for (const reply of held.splice(0)) reply.resolve({ success: true, data: [] });
  jest.useRealTimers();
});

it('exposes catalog search and runs one remote search for the final text after rapid edits', async () => {
  const add = jest.fn();
  await renderBrowser(add);
  expect(searchBox()).toBeOnTheScreen();
  await user.type(searchBox(), 'FXC701');
  await advance(249);
  expect(OrderService.searchCustomerItemsForOrder).not.toHaveBeenCalled();
  await advance(1);
  expect(OrderService.searchCustomerItemsForOrder).toHaveBeenCalledTimes(1);
  expect(OrderService.searchCustomerItemsForOrder).toHaveBeenLastCalledWith(expect.objectContaining({
    customer_id: 'customer-a', search_query: 'FXC701', search_type: 'auto', stock_filter_min: 1,
  }));
  expect(searchBox()).toHaveDisplayValue('FXC701');
  expect(add).not.toHaveBeenCalled();
});

it('ignores a stale deferred search response that arrives after a newer search', async () => {
  const first = hold();
  const second = hold();
  jest.mocked(OrderService.searchCustomerItemsForOrder)
    .mockReturnValueOnce(first.promise as never)
    .mockReturnValueOnce(second.promise as never);
  await renderBrowser();
  await user.type(searchBox(), 'FXC7');
  await advance(250);
  await user.type(searchBox(), '01');
  await advance(250);
  expect(OrderService.searchCustomerItemsForOrder).toHaveBeenCalledTimes(2);

  await act(async () => { second.resolve({ success: true, data: [catalogItem('newer', 'FXC701 Potatoes')] }); await second.promise; });
  expect(listedItemIds()).toEqual(['newer']);

  await act(async () => { first.resolve({ success: true, data: [catalogItem('stale', 'FXC7 Onions')] }); await first.promise; });
  expect(listedItemIds()).toEqual(['newer']);
  expect(screen.queryByText(/FXC7 Onions/)).not.toBeOnTheScreen();
});

it('shows an empty search result and clearing search does not submit an order', async () => {
  const add = jest.fn();
  await renderBrowser(add);
  await user.type(searchBox(), 'FXC702');
  await advance(300);
  expect(screen.getByText(/No stock available for/)).toBeOnTheScreen();
  expect(OrderService.searchCustomerItemsForOrder).toHaveBeenCalledWith(expect.objectContaining({ customer_id: 'customer-a', search_query: 'FXC702' }));
  await user.clear(searchBox());
  expect(searchBox()).toHaveDisplayValue('');
  expect(OrderService.searchCustomerItemsForOrder).toHaveBeenCalledTimes(1);
  expect(add).not.toHaveBeenCalled();
});

// The list is a stand-in that has no scrolling: reaching its end is fired on it directly.
const reachEnd = () => fireEvent(screen.getByTestId('catalog-list'), 'endReached');

it('loads the next browse page when the list reaches its end', async () => {
  const page = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => catalogItem(`lot-${from + i}`, `Fictional lot ${from + i}`));
  jest.mocked(OrderService.getAvailableItems)
    .mockResolvedValueOnce({ success: true, message: '', data: page(0, 50), metadata: { has_more: true } } as never)
    .mockResolvedValueOnce({ success: true, message: '', data: page(50, 3), metadata: { has_more: false } } as never);
  await renderBrowser();
  expect(OrderService.getAvailableItems).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, page_size: 50 }));
  await reachEnd();
  expect(OrderService.getAvailableItems).toHaveBeenLastCalledWith(expect.objectContaining({ customer_id: 'customer-a', offset: 50 }));
  await waitFor(() => expect(listedItemIds()).toHaveLength(53));
  await reachEnd();
  expect(OrderService.getAvailableItems).toHaveBeenCalledTimes(2);
  // Nothing here waits on a clock (the pages are mocked promises); the cost is rendering 53 rows,
  // twice, which passes the default 5 s only on an idle machine. Same assertions, own timeout.
}, 30000);

it('loads the next search page from the current result count', async () => {
  const hits = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => catalogItem(`hit-${from + i}`, `Fictional onion ${from + i}`));
  jest.mocked(OrderService.searchCustomerItemsForOrder)
    .mockResolvedValueOnce({ success: true, message: '', data: hits(0, 50), metadata: { has_more: true } } as never)
    .mockResolvedValueOnce({ success: true, message: '', data: hits(50, 2), metadata: { has_more: false } } as never);
  await renderBrowser();
  await user.type(searchBox(), 'onion');
  await advance(250);
  await waitFor(() => expect(listedItemIds()).toHaveLength(50));
  await reachEnd();
  expect(OrderService.searchCustomerItemsForOrder).toHaveBeenLastCalledWith(
    expect.objectContaining({ search_query: 'onion', offset: 50, page_size: 50 }));
  await waitFor(() => expect(listedItemIds()).toHaveLength(52));
});

// The texts drawn inside one lot's row, and the label the row is read out with.
const rowOf = (id: string, name: string) => {
  const row = within(screen.getByTestId(`catalog-item-${id}`));
  const texts = row.queryAllByText(/./)
    .map(node => (Array.isArray(node.props.children) ? node.props.children.join('') : String(node.props.children ?? '')));
  // The object cell row carries the whole row's label, which starts with the lot's name;
  // the status tag, the steppers and the presets have labels of their own.
  const startsWithName = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, `);
  const spoken = [...new Set(row.queryAllByLabelText(startsWithName)
    .map(node => String(node.props.accessibilityLabel)))];
  return { texts, spoken, row };
};

it('shows a lot\'s weight as the weight of one package, and none for a lot without a weight', async () => {
  jest.mocked(OrderService.getAvailableItems).mockResolvedValueOnce({
    success: true, message: '',
    data: [{ ...catalogItem('lot-50', 'Fictional potatoes'), weight: 50 }, { ...catalogItem('lot-0', 'Fictional onions'), weight: 0 }],
  } as never);
  await renderBrowser();
  const weighed = rowOf('lot-50', 'Fictional potatoes · Bag');
  expect(weighed.texts).toContain('50 kg each');
  expect(weighed.texts).not.toContain('50 kg');
  // The row is read out with the same words.
  expect(weighed.spoken).toHaveLength(1);
  expect(weighed.spoken[0].split(', ')).toContain('50 kg each');

  const unweighed = rowOf('lot-0', 'Fictional onions · Bag');
  expect(unweighed.texts.some(text => /\bkg\b/.test(text))).toBe(false);
  expect(unweighed.spoken).toHaveLength(1);
  expect(unweighed.spoken[0]).not.toMatch(/\bkg\b/);
  // The row itself is drawn: only the weight is missing.
  expect(unweighed.texts).toContain('Fictional onions · Bag');
});

it('counts a Box lot in boxes, never bags, in its row and its spoken label', async () => {
  jest.mocked(OrderService.getAvailableItems).mockResolvedValueOnce({
    success: true, message: '',
    data: [{ ...catalogItem('lot-box', 'Fictional tomatoes'), packaging: 'Box', current_stock: 188, original_quantity: 188 }],
  } as never);
  await renderBrowser();
  const box = rowOf('lot-box', 'Fictional tomatoes · Box');
  expect(box.texts).toContain('of 188 boxes');
  expect(box.spoken[0]).toContain('188 of 188 boxes');
  expect(box.spoken[0]).not.toMatch(/bags/);
  expect(box.texts.some(text => /bags/.test(text))).toBe(false);
  expect(screen.getByLabelText('Add 10 boxes of Fictional tomatoes · Box')).toBeOnTheScreen();
  expect(screen.getByLabelText('Add 1 box of Fictional tomatoes · Box')).toBeOnTheScreen();
  expect(screen.queryAllByLabelText(/^(Add|Remove) \d+ bags? of /)).toHaveLength(0);
});

const MODES: Mode[] = ['light', 'dark'];

describe.each(BRANDS.flatMap(brand => MODES.map(mode => [brand, mode] as const)))('in %s %s', (brand, mode) => {
  it('renders item cells with theme tokens and a status word beside the colour', async () => {
    mockState = { theme: { preference: mode, brand } };
    const t = getTokens(brand, mode);
    jest.mocked(OrderService.getAvailableItems).mockResolvedValueOnce({
      success: true, message: '', data: [{ ...catalogItem('lot-a', 'Fictional potatoes'), current_stock: 1 }, { ...catalogItem('lot-b', 'Fictional onions'), current_stock: 0 }],
    } as never);
    await renderBrowser();
    expect(StyleSheet.flatten(screen.getByTestId('catalog-list').props.contentContainerStyle)).toEqual(expect.objectContaining({ backgroundColor: t.background.base }));
    expect(screen.queryByText('Low stock')).toBeNull();
    expect(screen.queryByText('Out of stock')).toBeNull();
    expect(screen.getByText('Low stock', { includeHiddenElements: true })).toHaveStyle({ color: t.status.critical.text });
    expect(screen.getByText('Out of stock', { includeHiddenElements: true })).toHaveStyle({ color: t.status.negative.text });
    expect(screen.getByLabelText(/Fictional potatoes.*Low stock/)).toBeOnTheScreen();
    expect(screen.getByLabelText(/Fictional onions.*Out of stock/)).toBeOnTheScreen();
    expect(screen.queryByText(/OUT|LOW/, { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(searchBox().props.placeholderTextColor).toBe(t.text.placeholder);
    // The cells sit on the card surface: some drawn element carries it.
    const cell = screen.getByTestId('catalog-item-lot-a');
    const onCard = (node: typeof cell): boolean =>
      (node.props.style && StyleSheet.flatten(node.props.style)?.backgroundColor === t.surface.card) ||
      node.children.some(child => typeof child !== 'string' && onCard(child as typeof cell));
    expect(onCard(cell)).toBe(true);
  });
});

it('logs debug and error paths through createLogger rather than direct console calls (WH-526)', async () => {
  const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    jest.mocked(OrderService.getAvailableItems).mockRejectedValueOnce(new Error('network down'));
    jest.mocked(OrderService.searchCustomerItemsForOrder).mockRejectedValueOnce(new Error('search down'));

    await renderBrowser();
    expect(listedItemIds()).toEqual([]);

    await user.type(searchBox(), 'onion');
    await advance(250);
    await waitFor(() => expect(errorSpy.mock.calls.length).toBeGreaterThanOrEqual(2));

    expect(logSpy.mock.calls.length).toBeGreaterThan(0);
    for (const [msg] of logSpy.mock.calls) {
      expect(typeof msg).toBe('string');
      expect(msg).toMatch(/^\[\d{4}-\d{2}-\d{2}T.*\] DEBUG \[ItemCatalogBrowser\] /);
    }
    for (const [msg] of errorSpy.mock.calls) {
      expect(typeof msg).toBe('string');
      expect(msg).toMatch(/^\[\d{4}-\d{2}-\d{2}T.*\] ERROR \[ItemCatalogBrowser\] /);
    }
  } finally {
    logSpy.mockRestore();
    errorSpy.mockRestore();
  }
});
