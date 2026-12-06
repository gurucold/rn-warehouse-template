/**
 * The Dispatch list's header scrolls away (WH-441, style guide §14.5): the real list and hook, the header a
 * marked stand-in that reports whether the search is in use, the list a stand-in that keeps its props. The
 * hook's own cases are in src/features/filters/__tests__/useHeaderScrollAway.test.tsx.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import DispatchFlashList from '@/components/lists/DispatchFlashList';
import { getAssignedCustomerDispatchList } from '@/services/dispatch-service';
import { resetScreenFocus } from './focusHarness';
import { space, touchTarget as D } from '@/theme/tokens';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: require('./focusHarness').useFocusEffect,
}));
// The list stand-in is a host element that keeps the list's props and answers the list's scroll calls.
jest.mock('@shopify/flash-list', () => {
  const React = require('react');
  return {
    FlashList: React.forwardRef((props: object, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({ scrollToOffset: () => undefined }));
      return React.createElement('FlashList', props);
    }),
  };
});
jest.mock('react-native-paper', () => ({ ActivityIndicator: 'ActivityIndicator' }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/skeletons', () => ({ ListSkeleton: () => null }));
jest.mock('@/components/list-items', () => ({ MemoizedDispatchItem: () => null }));
jest.mock('@/components/list/ListEmptyState', () => ({ ListEmptyState: () => null }));
jest.mock('@/components/ErrorBoundary', () => ({ ErrorStateView: () => null }));
jest.mock('@/features/filters/configs', () => ({ DISPATCH_FILTERS: { listKey: 'dispatch-list' } }));
jest.mock('@/features/filters/filterModel', () => ({ readSearch: () => ({ text: '' }) }));
jest.mock('@/features/filters/components/FilteredListHeader', () => ({
  FilteredListHeader: ({ onSearchInUseChange }: { onSearchInUseChange?: (inUse: boolean) => void }) => {
    const { Text } = require('react-native');
    return (
      <>
        <Text>Dispatch list header</Text>
        <Text onPress={() => onSearchInUseChange?.(true)}>use the search</Text>
      </>
    );
  },
  filteredEmptyProps: () => ({}),
}));
const mockFilters = { request: { p_sort_field: 'disp_date', p_sort_direction: 'desc' }, values: {} };
jest.mock('@/features/filters/useListFilters', () => ({ useListFilters: () => mockFilters }));
jest.mock('@/services/dispatch-service', () => ({
  CUSTOMER_DISPATCH_MAX: 500,
  getDispatchListWithItems: jest.fn(),
  getAssignedCustomerDispatchList: jest.fn(),
}));
const mockAccess = { canManageOrders: false, assignedCustomerIds: ['customer-fictional-1'] };
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => mockAccess }));
const mockPermissions = { canCreate: true, canUpdate: true };
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => mockPermissions }));
const mockState = {
  theme: { preference: 'light', brand: 'orange' },
  auth: { userProfile: { id: 'profile-fictional', role: 'customer', assignedCustomers: [{ id: 'customer-fictional-1', name: 'Fictional Farms' }] } },
};
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));

const answer = {
  success: true,
  message: '',
  data: { dispatches: [{ dispatch_id: 'dispatch-fictional-1', id: 'dispatch-fictional-1', disp_date: '2026-10-01' }], pagination: { has_more: false } },
};

const list = () => (screen.root ? [screen.root, ...screen.root.queryAll(() => true)] : []).filter(node => (node.type as unknown) === 'FlashList')[0];
const scrollTo = (y: number) =>
  fireEvent(list(), 'scroll', {
    nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 360, height: 5000 }, layoutMeasurement: { width: 360, height: 600 } },
  });
const headerShown = () => screen.queryByText('Dispatch list header') !== null;
const paddingTop = () => StyleSheet.flatten(list().props.contentContainerStyle).paddingTop as number;
const OVERLAY = 140;
const measureOverlay = async () => {
  // The overlay is the measured box that lets touches through (pointerEvents box-none) around the header and its strips.
  let node: ReturnType<typeof list> | null = screen.getByText('Dispatch list header');
  while (node && !(node.props.onLayout && node.props.pointerEvents === 'box-none')) node = node.parent as typeof node | null;
  if (!node) throw new Error('no overlay above the header');
  await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: OVERLAY } } });
};

beforeEach(() => {
  resetScreenFocus();
  jest.mocked(getAssignedCustomerDispatchList).mockReset().mockResolvedValue(answer as never);
});

it('hides the header after a scroll down of the touch target, pads the list by it, and returns it after as much up', async () => {
  await render(<DispatchFlashList />);
  await measureOverlay();
  await scrollTo(D);
  expect(headerShown()).toBe(true);
  await scrollTo(10 * D);
  expect(headerShown()).toBe(false);
  // The list's own top gap stays, and the header's height comes on top of it.
  expect(paddingTop()).toBe(space.sm + OVERLAY);
  await scrollTo(9 * D + 1);
  expect(headerShown()).toBe(false);
  await scrollTo(9 * D);
  expect(headerShown()).toBe(true);
});

it('stays while the search is in use', async () => {
  await render(<DispatchFlashList />);
  await fireEvent.press(screen.getByText('use the search'));
  await scrollTo(10 * D);
  expect(headerShown()).toBe(true);
});
