/**
 * The Orders list's header scrolls away (WH-441, style guide §14.5): the real list, the real header and the real
 * hook, with the list itself a stand-in that keeps its props; scrolled with scroll events. The distance is
 * `touchTarget`. The hook's own cases are in src/features/filters/__tests__/useHeaderScrollAway.test.tsx.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import OrderFlashList from '@/components/lists/OrderFlashList';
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
const user = userEvent.setup({ delay: 0 });

// The stand-in draws as a host element named "FlashList" that keeps the list's props.
const list = () => (screen.root ? [screen.root, ...screen.root.queryAll(() => true)] : []).filter(node => (node.type as unknown) === 'FlashList')[0];
const scrollTo = (y: number, content = 5000, viewport = 600) =>
  fireEvent(list(), 'scroll', {
    nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 360, height: content }, layoutMeasurement: { width: 360, height: viewport } },
  });
const searchBox = () => screen.getByLabelText('Search orders');
const headerShown = () => screen.queryByLabelText('Search orders') !== null;
const paddingTop = () => StyleSheet.flatten(list().props.contentContainerStyle).paddingTop as number;
const OVERLAY = 140;
/** The header and the strip under it are measured as one block; the hook pads the list by it. */
const measureOverlay = async () => {
  // The overlay is the measured box that lets touches through (pointerEvents box-none) around the header and its strips.
  let node: ReturnType<typeof searchBox> | null = searchBox();
  while (node && !(node.props.onLayout && node.props.pointerEvents === 'box-none')) node = node.parent as typeof node | null;
  if (!node) throw new Error('no overlay above the search field');
  await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: OVERLAY } } });
};

beforeEach(() => {
  getOrdersList.mockReset();
  getOrdersList.mockResolvedValue({ success: true, data: orders } as OrderServiceResponse<Order[]>);
});

it('hides the header after a scroll down of the touch target and returns it after as much up, and always at the top', async () => {
  await render(<OrderFlashList />);
  await measureOverlay();
  expect(paddingTop()).not.toBe(OVERLAY);
  await scrollTo(D);
  expect(headerShown()).toBe(true);
  await scrollTo(10 * D);
  expect(headerShown()).toBe(false);
  // Its height is added to the top of the list's content, so no row moves.
  expect(paddingTop()).toBe(OVERLAY);
  await scrollTo(9 * D + 1);
  expect(headerShown()).toBe(false);
  await scrollTo(9 * D);
  expect(headerShown()).toBe(true);
  await scrollTo(20 * D);
  expect(headerShown()).toBe(false);
  await scrollTo(0);
  expect(headerShown()).toBe(true);
});

it('keeps the failed-refresh strip in view while the header is away', async () => {
  await render(<OrderFlashList />);
  getOrdersList.mockResolvedValueOnce({ success: false, message: 'Warehouse connection unavailable' });
  await act(async () => { list().props.refreshControl.props.onRefresh(); });
  await measureOverlay();
  await scrollTo(10 * D);
  expect(headerShown()).toBe(false);
  expect(screen.getByText("Couldn't refresh orders.")).toBeOnTheScreen();
});

it('stays while the search has the focus, and goes on hiding when it lets go', async () => {
  await render(<OrderFlashList />);
  await fireEvent(searchBox(), 'focus');
  await scrollTo(10 * D);
  expect(headerShown()).toBe(true);
  await fireEvent(searchBox(), 'blur');
  await scrollTo(20 * D);
  await scrollTo(30 * D);
  expect(headerShown()).toBe(false);
});

it('stays while the search holds text', async () => {
  await render(<OrderFlashList />);
  await user.type(searchBox(), 'on');
  await fireEvent(searchBox(), 'blur');
  await scrollTo(10 * D);
  expect(headerShown()).toBe(true);
});
