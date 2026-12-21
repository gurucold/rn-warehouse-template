/**
 * The Orders list's title row stays and the rows under it fold away (WH-441, WH-660, style guide §14.5): the real list,
 * the real header and the real hook, with the list itself a stand-in that keeps its props; scrolled with scroll events. The distance is
 * `touchTarget`. The hook's own cases are in src/features/filters/__tests__/useHeaderScrollAway.test.tsx.
 */
import React from 'react';
import { Keyboard, StyleSheet, TextInput } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import OrderFlashList from '@/components/lists/OrderFlashList';
import { SEARCH_DEBOUNCE_MS } from '@/features/filters/components/ListSearchField';
import { OrderService } from '@/services/order-service';
import type { Order, OrderServiceResponse } from '@/types/order.types';
import { touchTarget as D } from '@/theme/tokens';

jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true }) }));
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('react-native-paper', () => Object.fromEntries(
  ['ActivityIndicator', 'Badge', 'IconButton', 'Portal', 'Snackbar', 'Surface'].map(name => [name, name])
));
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: jest.fn() }));
jest.mock('@/hooks/useOrderLiveUpdates', () => ({ useOrderLiveUpdates: jest.fn() }));
jest.mock('@/config/sessionLifecycle', () => ({ getSessionGeneration: () => 1, onSessionChange: jest.fn(), onCredentialsSettled: jest.fn() }));
jest.mock('@/store/slices/authSlice', () => ({
  forceLogoutOnInvalidToken: jest.fn(),
  logout: { fulfilled: { type: 'auth/logout/fulfilled', match: () => false } },
}));
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn(), getSupabaseClient: jest.fn() }));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/features/filters/configs', () => ({ ...jest.requireActual('@/features/filters/configs/order'), FILTER_CONFIGS: {} }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => {
    const profile = { role: 'admin', name: 'Fictional Administrator' };
    return selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: profile, ...profile }, listFilters: { lists: {} }, ...profile });
  },
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/skeletons', () => ({ ListSkeleton: () => null }));
jest.mock('@/components/list-items', () => ({ MemoizedOrderItem: () => null }));
jest.mock('@/components/RecentDispatchedOrdersSection', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/CustomerSearchBottomSheet', () => ({
  CustomerSearchBottomSheet: require('react').forwardRef(() => null),
}));
jest.mock('@/services/order-service', () => ({ OrderService: { getOrdersList: jest.fn() } }));

const getOrdersList = jest.mocked(OrderService.getOrdersList);
const orders = [{ id: 'fictional-order', customer_id: 'fictional-customer', status: 'OPEN', item_count: 1 }] as Order[];

// The stand-in draws as a host element named "FlashList" that keeps the list's props.
const list = () => (screen.root ? [screen.root, ...screen.root.queryAll(() => true)] : []).filter(node => (node.type as unknown) === 'FlashList')[0];
const scrollTo = (y: number, content = 5000, viewport = 600) =>
  fireEvent(list(), 'scroll', {
    nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 360, height: content }, layoutMeasurement: { width: 360, height: viewport } },
  });
const searchBox = () => screen.getByLabelText('Search orders', { includeHiddenElements: true });
const headerShown = () => screen.queryByLabelText('Search orders') !== null;
const paddingTop = () => StyleSheet.flatten(list().props.contentContainerStyle).paddingTop as number;
const refreshOffset = () => list().props.refreshControl.props.progressViewOffset as number;

// The title row stays; `HEADER` is the height of the rows under it, which fold (WH-660).
const TITLE = 56;
const HEADER = 100;
const BETWEEN = 40;
const title = () => screen.queryByRole('header', { name: 'Orders' });

const headerWrapper = () => {
  let node: ReturnType<typeof searchBox> | null = searchBox();
  while (node && !(node.props.onLayout && node.props.accessibilityElementsHidden !== undefined)) node = node.parent as typeof node | null;
  if (!node) throw new Error('no header wrapper above the search field');
  return node;
};
const clipBox = () => headerWrapper().parent!;
const clipHeight = () => (clipBox().props.jestAnimatedStyle as { value?: { height?: unknown } } | undefined)?.value?.height;

const titleWrapper = () => {
  let node: ReturnType<typeof searchBox> | null = screen.getByRole('header', { name: 'Orders' });
  while (node && !node.props.onLayout) node = node.parent as typeof node | null;
  if (!node) throw new Error('no layout wrapper above the title row');
  return node;
};

const measureHeader = async (height = HEADER) => {
  await fireEvent(titleWrapper(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: TITLE } } });
  await fireEvent(headerWrapper(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });
};

const betweenWrapper = (text: string) => {
  let node: ReturnType<typeof searchBox> | null = screen.getByText(text);
  while (node && !node.props.onLayout) node = node.parent as typeof node | null;
  if (!node) throw new Error('no between wrapper above strip');
  return node;
};

beforeEach(() => {
  getOrdersList.mockReset();
  getOrdersList.mockResolvedValue({ success: true, data: orders } as OrderServiceResponse<Order[]>);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('tracks 1:1 from the top, clips with pointerEvents none when away, passes progressViewOffset, and returns mid-list or at top', async () => {
  await render(<OrderFlashList />);
  await measureHeader();
  expect(paddingTop()).toBe(TITLE + HEADER);
  expect(refreshOffset()).toBe(TITLE + HEADER);

  // Inside 0..HEADER: moves 1:1, still open and tappable.
  await scrollTo(30);
  expect(headerShown()).toBe(true);
  expect(clipHeight()).toBe(HEADER - 30);
  expect(clipBox().props.pointerEvents).toBe('box-none');

  // At HEADER: hidden and takes no touches.
  await scrollTo(HEADER);
  expect(headerShown()).toBe(false);
  expect(clipHeight()).toBe(0);
  expect(clipBox().props.pointerEvents).toBe('none');
  expect(headerWrapper().props.pointerEvents).toBe('none');

  await scrollTo(10 * D);
  expect(headerShown()).toBe(false);
  expect(paddingTop()).toBe(TITLE + HEADER);
  // The title row and its button stay.
  expect(title()).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Tools and settings' })).toBeOnTheScreen();

  // Mid-list return after touchTarget up, not less.
  await scrollTo(9 * D + 1);
  expect(headerShown()).toBe(false);
  await scrollTo(9 * D);
  expect(headerShown()).toBe(true);
  expect(clipBox().props.pointerEvents).toBe('box-none');

  await scrollTo(20 * D);
  expect(headerShown()).toBe(false);
  await scrollTo(0);
  expect(headerShown()).toBe(true);
});

it('keeps the failed-refresh strip in view and non-translated while the header is away, adding it to inset and progressViewOffset', async () => {
  await render(<OrderFlashList />);
  getOrdersList.mockResolvedValueOnce({ success: false, message: 'Warehouse connection unavailable' });
  await act(async () => { list().props.refreshControl.props.onRefresh(); });
  await measureHeader();
  const stripBox = betweenWrapper("Couldn't refresh orders.");
  await fireEvent(stripBox, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: BETWEEN } } });

  expect(paddingTop()).toBe(TITLE + HEADER + BETWEEN);
  expect(refreshOffset()).toBe(TITLE + HEADER + BETWEEN);

  await scrollTo(10 * D);
  expect(headerShown()).toBe(false);
  expect(screen.getByText("Couldn't refresh orders.")).toBeOnTheScreen();
  expect(stripBox.parent).not.toBe(clipBox());
  expect(StyleSheet.flatten(stripBox.props.style)?.transform).toBeUndefined();
});

it('stays while the search has the focus, and goes on hiding when it lets go', async () => {
  await render(<OrderFlashList />);
  await measureHeader();
  await fireEvent(searchBox(), 'focus');
  await scrollTo(10 * D);
  expect(headerShown()).toBe(true);
  await fireEvent(searchBox(), 'blur');
  await scrollTo(20 * D);
  await scrollTo(30 * D);
  expect(headerShown()).toBe(false);
});

const settle = () => act(async () => { await jest.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS * 4); });

it('folds with a text in the search once the cursor is gone, and a small pull shows the text again', async () => {
  await render(<OrderFlashList />);
  await measureHeader();
  await fireEvent(searchBox(), 'focus');
  await fireEvent.changeText(searchBox(), 'on');
  await fireEvent(searchBox(), 'blur');

  await scrollTo(10 * D);
  expect(headerShown()).toBe(false);
  await scrollTo(9 * D);
  expect(headerShown()).toBe(true);
  expect(screen.getByLabelText('Search orders')).toHaveDisplayValue('on');
});

it('lets go of the cursor when the keyboard is put away, which would otherwise keep the rows', async () => {
  const hide: (() => void)[] = [];
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: () => void) => {
    if (name === 'keyboardDidHide') hide.push(handler);
    return { remove: jest.fn() };
  }) as never);
  const blur = jest.spyOn(TextInput.prototype, 'blur').mockImplementation(() => undefined);
  jest.spyOn(TextInput.prototype, 'isFocused').mockReturnValue(true);
  await render(<OrderFlashList />);
  blur.mockClear();
  await act(async () => { hide.forEach(handler => handler()); });
  expect(blur).toHaveBeenCalledTimes(1);
});

it('folding and coming back loads nothing', async () => {
  jest.useFakeTimers();
  await render(<OrderFlashList />);
  await measureHeader();
  await settle();
  expect(getOrdersList).toHaveBeenCalledTimes(1);

  await scrollTo(10 * D);
  expect(headerShown()).toBe(false);
  await scrollTo(9 * D);
  expect(headerShown()).toBe(true);
  await scrollTo(20 * D);
  expect(headerShown()).toBe(false);
  await scrollTo(0);
  await settle();
  expect(getOrdersList).toHaveBeenCalledTimes(1);
});
