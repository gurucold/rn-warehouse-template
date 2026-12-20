/**
 * The Dispatch list's title row stays and the rows under it fold away (WH-441, WH-660, style guide §14.5): the real
 * list, hook and ScrollAwayRows, the header a marked stand-in that reports whether the search field has the cursor,
 * the list a stand-in that keeps its props. The hook's own cases are in
 * src/features/filters/__tests__/useHeaderScrollAway.test.tsx.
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
  // As the real header: the title row, then the rows that fold, told whether the search field has the cursor.
  FilteredListHeader: ({ scrollAway }: { scrollAway: import('@/features/filters/useHeaderScrollAway').HeaderScrollAway }) => {
    const { Text, View } = require('react-native');
    const { ScrollAwayRows } = require('@/features/filters/components/ScrollAwayHeader');
    return (
      <>
        <View onLayout={scrollAway.onTitleLayout}>
          <Text>Dispatch list title</Text>
        </View>
        <ScrollAwayRows scrollAway={scrollAway}>
          <Text>Dispatch list header</Text>
          <Text onPress={() => scrollAway.onSearchFocusChange(true)}>focus the search</Text>
          <Text onPress={() => scrollAway.onSearchFocusChange(false)}>leave the search</Text>
        </ScrollAwayRows>
      </>
    );
  },
  filteredEmptyProps: () => ({}),
}));
const mockFilters = { request: { p_sort_field: 'disp_date', p_sort_direction: 'desc' }, values: {}, search: '' };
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
const refreshOffset = () => list().props.refreshControl.props.progressViewOffset as number;
// The title row stays; `HEADER` is the height of the rows under it, which fold (WH-660).
const TITLE = 56;
const HEADER = 100;
const layoutAbove = (text: string) => {
  let node: ReturnType<typeof list> | null = screen.getByText(text, { includeHiddenElements: true });
  while (node && !node.props.onLayout) node = node.parent as typeof node | null;
  if (!node) throw new Error(`no layout wrapper above "${text}"`);
  return node;
};
const headerWrapper = () => layoutAbove('Dispatch list header');
const clipBox = () => headerWrapper().parent!;
const clipHeight = () => (clipBox().props.jestAnimatedStyle as { value?: { height?: unknown } } | undefined)?.value?.height;
const titleShown = () => screen.queryByText('Dispatch list title') !== null;
const measure = (text: string, height: number) =>
  fireEvent(layoutAbove(text), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });
const measureHeader = async () => {
  await measure('Dispatch list title', TITLE);
  await measure('Dispatch list header', HEADER);
};

beforeEach(() => {
  resetScreenFocus();
  jest.mocked(getAssignedCustomerDispatchList).mockReset().mockResolvedValue(answer as never);
});

it('tracks 1:1 from top, clips with pointerEvents none, pads list and RefreshControl, and returns after touchTarget up', async () => {
  await render(<DispatchFlashList />);
  await measureHeader();
  // The list's own top gap stays, and the header's height comes on top of it; RefreshControl gets inset.
  expect(paddingTop()).toBe(space.sm + TITLE + HEADER);
  expect(refreshOffset()).toBe(TITLE + HEADER);

  await scrollTo(30);
  expect(headerShown()).toBe(true);
  expect(clipHeight()).toBe(HEADER - 30);

  await scrollTo(HEADER);
  expect(headerShown()).toBe(false);
  expect(titleShown()).toBe(true);
  expect(clipBox().props.pointerEvents).toBe('none');

  await scrollTo(10 * D);
  expect(headerShown()).toBe(false);
  expect(titleShown()).toBe(true);
  await scrollTo(9 * D + 1);
  expect(headerShown()).toBe(false);
  await scrollTo(9 * D);
  expect(headerShown()).toBe(true);
  expect(clipBox().props.pointerEvents).toBe('box-none');
});

it('stays while the search field has the cursor, and folds again once it is left', async () => {
  await render(<DispatchFlashList />);
  await measureHeader();
  await fireEvent.press(screen.getByText('focus the search'));
  await scrollTo(10 * D);
  expect(headerShown()).toBe(true);
  await fireEvent.press(screen.getByText('leave the search'));
  await scrollTo(12 * D);
  await scrollTo(14 * D);
  expect(headerShown()).toBe(false);
});
