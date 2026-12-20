/**
 * WH-626 Rework 3: the View button of an open line, and its "Open GRN" action, open GRN details → Dispatches at this
 * dispatch. Through the real Dispatch list, the "Recent dispatches" of a customer and "Recently dispatched" of the order
 * queue with their real cards; only the reads and the router are stand-ins.
 */
import React from 'react';
import { fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import DispatchFlashList from '@/components/lists/DispatchFlashList';
import RecentDispatchesSection from '@/components/RecentDispatchesSection';
import RecentDispatchedOrdersSection from '@/components/RecentDispatchedOrdersSection';
import { getDispatchListWithItems, getRecentDispatchedOrders } from '@/services/dispatch-service';
import { resetFlashListWindow } from '@/tests/helpers/windowedFlashListMock';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: require('./focusHarness').useFocusEffect,
}));
jest.mock('@shopify/flash-list', () => {
  const React = require('react');
  const windowed = require('@/tests/helpers/windowedFlashListMock');
  const FlashList = React.forwardRef((props: object, ref: unknown) => {
    React.useImperativeHandle(ref, () => ({ scrollToOffset: () => {}, scrollToIndex: () => {} }));
    return React.createElement(windowed.FlashList, props);
  });
  return { ...windowed, FlashList };
});
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => true }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/features/filters/configs', () => ({ DISPATCH_FILTERS: { listKey: 'dispatch-list' } }));
jest.mock('@/features/filters/filterModel', () => ({ readSearch: () => ({ text: '' }) }));
jest.mock('@/features/filters/components/FilteredListHeader', () => ({
  // Only the list's toggle, to go from the lines to the cards (design section 18).
  FilteredListHeader: ({ expand }: { expand: { onToggle: () => void } }) => {
    const { Pressable, Text } = require('react-native');
    return (
      <Pressable accessibilityRole="button" accessibilityLabel="Next view" onPress={expand.onToggle}>
        <Text>Next view</Text>
      </Pressable>
    );
  },
  filteredEmptyProps: () => ({ activeFilterCount: 0 }),
}));
const mockFilters = { request: { p_sort_field: 'disp_no', p_sort_direction: 'desc' }, sort: { field: 'disp_no', order: 'desc' }, values: {}, search: '' };
jest.mock('@/features/filters/useListFilters', () => ({ useListFilters: () => mockFilters }));
jest.mock('@/services/dispatch-service', () => ({
  CUSTOMER_DISPATCH_MAX: 500,
  getDispatchListWithItems: jest.fn(),
  getAssignedCustomerDispatchList: jest.fn(),
  getCustomerDispatchList: jest.fn(),
  getRecentDispatchedOrders: jest.fn(),
}));
const mockAccess = { canManageOrders: true, assignedCustomerIds: [] };
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => mockAccess }));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canCreate: true, canUpdate: true }) }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
const mockState = { theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'profile-fictional', role: 'staff' } } };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));

const line = { item_name: 'Fictional tamarind', disp_qty: 5, grn_qty: 10, gr_no: 'RV1', grn_id: 'grn-9', weight: 50, rack: null, package_mark: null };
const dispatchOf = (extra: Record<string, unknown>) => ({
  id: 'disp-7',
  dispatch_id: 'disp-7',
  disp_no: 'DD0007',
  disp_date: '2026-10-01',
  customer_id: 'c1',
  customer_name: 'Fictional Farms',
  order_id: 'o1',
  order_no: 'O001',
  item_count: 1,
  total_items: 1,
  total_qty: 5,
  registration: null,
  created_by_name: 'Ravi Example',
  items: [{ ...line, ...extra }],
});
const answer = (extra: Record<string, unknown>) =>
  ({ success: true, message: '', data: { total_count: 1, has_more: false, dispatches: [dispatchOf(extra)], pagination: { has_more: false } } }) as never;

const WITH_LOT = '/grn-details/grn-9?tab=dispatches&lot=lot-3&dispatch=disp-7';
const WITHOUT_LOT = '/grn-details/grn-9?tab=dispatches&dispatch=disp-7';
const user = userEvent.setup({ delay: 0 });

/** Opens the dispatch card and then its one line. */
const openLine = async () => {
  await user.press(await screen.findByRole('button', { expanded: false, name: /items|line|detail|bags|DD0007|Show/i }));
  await user.press(screen.getByTestId(/^dispatch-line-toggle-/));
};
/** Presses View (hidden from a screen reader, which has the row's action instead: found by test id), then the action. */
const viewBothWays = async () => {
  await user.press(screen.getByTestId(/^dispatch-line-view-/, { includeHiddenElements: true }));
  const rows = screen.root!.queryAll((node) => Boolean(node.props.accessibilityActions?.some((a: { name: string }) => a.name === 'openGrn')));
  expect(rows).toHaveLength(1);
  await fireEvent(rows[0], 'accessibilityAction', { nativeEvent: { actionName: 'openGrn' } });
};

beforeEach(() => {
  jest.clearAllMocks();
  resetFlashListWindow();
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe.each([
  ['with the line\'s id', { grn_item_id: 'lot-3' }, WITH_LOT],
  ['without it (an older server)', {}, WITHOUT_LOT],
])('a line %s', (_case, extra, route) => {
  it('Dispatch list: View and "Open GRN" open the GRN at this dispatch', async () => {
    jest.mocked(getDispatchListWithItems).mockResolvedValue(answer(extra));
    await render(<DispatchFlashList />);
    await screen.findByTestId('dispatch-item-lines-disp-7');
    // Lines, lines with details, then the cards, which come open.
    await user.press(screen.getByRole('button', { name: 'Next view' }));
    await user.press(screen.getByRole('button', { name: 'Next view' }));
    await user.press(screen.getByTestId(/^dispatch-line-toggle-/));

    await viewBothWays();

    expect(jest.mocked(router.push).mock.calls).toEqual([[route], [route]]);
  });

  it('Dispatch list, one line for each item: the same', async () => {
    jest.mocked(getDispatchListWithItems).mockResolvedValue(answer(extra));
    await render(<DispatchFlashList />);
    await user.press(await screen.findByTestId(/^dispatch-item-line-toggle-/));

    await user.press(screen.getByTestId(/^dispatch-item-line-view-/, { includeHiddenElements: true }));
    const rows = screen.root!.queryAll((node) => Boolean(node.props.accessibilityActions?.some((a: { name: string }) => a.name === 'openGrn')));
    expect(rows).toHaveLength(1);
    await fireEvent(rows[0], 'accessibilityAction', { nativeEvent: { actionName: 'openGrn' } });

    expect(jest.mocked(router.push).mock.calls).toEqual([[route], [route]]);
  });

  it('Recent dispatches of a customer: the same', async () => {
    jest.mocked(getDispatchListWithItems).mockResolvedValue(answer(extra));
    await render(<RecentDispatchesSection customerId="c1" />);
    await user.press(await screen.findByRole('button', { name: /^Show recent dispatches/ }));
    await openLine();

    await viewBothWays();

    expect(jest.mocked(router.push).mock.calls).toEqual([[route], [route]]);
  });
});

it('Recently dispatched orders: no line id is sent, so the dispatch alone finds the row', async () => {
  jest.mocked(getRecentDispatchedOrders).mockResolvedValue(answer({}));
  await render(<RecentDispatchedOrdersSection limit={10} />);
  await user.press(screen.getByRole('button', { name: /recent/i }));
  await openLine();

  await viewBothWays();

  expect(jest.mocked(router.push).mock.calls).toEqual([[WITHOUT_LOT], [WITHOUT_LOT]]);
});
