/**
 * The GRN list's title row stays and the rows under it fold away (WH-441, WH-660, style guide §14.5): the real list,
 * hook and ScrollAwayRows, the header a marked stand-in that reports whether the search field has the cursor, the
 * list a stand-in that keeps its props. The hook's own cases are in
 * src/features/filters/__tests__/useHeaderScrollAway.test.tsx.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import GRNListFiori from '@/components/GRNListFiori';
import { getGRNListPage } from '@/services/grn-service';
import { space, touchTarget as D } from '@/theme/tokens';
import { showClosedGrnCards } from '@/tests/helpers/grnCards';

const mockState = { listFilters: { lists: {} }, theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', name: 'Asha Fictional', role: 'admin' } } };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() }, useFocusEffect: jest.fn() }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
const mockPermissions = { canCreate: true, canUpdate: true, canDelete: true, isCustomer: false };
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => mockPermissions }));
const mockAccess = { assignedCustomerIds: [] as string[], isCustomerAccount: false };
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => mockAccess }));
jest.mock('@/hooks/useCanPrint', () => ({ useCanPrint: () => true }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true, type: 'wifi' }) }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/features/filters/components/FilteredListHeader', () => ({
  // As the real header: the title row, then the rows that fold, told whether the search field has the cursor.
  FilteredListHeader: ({ scrollAway, expand }: { scrollAway: import('@/features/filters/useHeaderScrollAway').HeaderScrollAway; expand?: import('@/tests/helpers/grnCards').StepExpand }) => {
    const { Text, View } = require('react-native');
    const { HeaderStepButton } = require('@/tests/helpers/grnCards');
    const { ScrollAwayRows } = require('@/features/filters/components/ScrollAwayHeader');
    return (
      <>
        <View onLayout={scrollAway.onTitleLayout}>
          <Text>GRN list title</Text>
          <HeaderStepButton expand={expand} />
        </View>
        <ScrollAwayRows scrollAway={scrollAway}>
          <Text>GRN list header</Text>
          <Text onPress={() => scrollAway.onSearchFocusChange(true)}>focus the search</Text>
          <Text onPress={() => scrollAway.onSearchFocusChange(false)}>leave the search</Text>
        </ScrollAwayRows>
      </>
    );
  },
  filteredEmptyProps: () => ({}),
}));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn(), printFailureMessage: jest.fn() }));
// The list stand-in is a host element that keeps the list's props, draws the rows and answers the list's scroll calls.
jest.mock('@shopify/flash-list', () => {
  const React = require('react');
  return {
    FlashList: React.forwardRef(({ data, renderItem, keyExtractor, ...props }: any, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({ scrollToOffset: () => undefined }));
      return React.createElement('FlashList', props, data.map((item: any) => React.createElement(React.Fragment, { key: keyExtractor(item) }, renderItem({ item }))));
    }),
  };
});
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({ __esModule: true, default: ({ children }: any) => children }));
jest.mock('@/services/grn-service', () => ({
  ...jest.requireActual('@/services/grn-service'),
  getGRNListPage: jest.fn(),
}));

const row = (id: string) => ({
  id, grn_id: id, grn_item_id: `${id}-i`, gr_no: 'A0301', date: '2026-10-01', customer_id: 'c1', customer_name: 'Fictional Traders', supervisor_name: null,
  registration: null, item_id: 'gur', item_name: 'Fictional Gur', packaging: 'Bag', qty: 10, stock: 10, weight: 12,
});
const open = async () => {
  jest.mocked(getGRNListPage).mockResolvedValue({
    success: true,
    data: { items: [row('g-1')], pagination: { total: 1, limit: 20, offset: 0, unit: 'receipt', has_more: false } },
  } as never);
  await render(<GRNListFiori />);
  await showClosedGrnCards();
  await screen.findByTestId('grn-card-g-1');
};

const list = () => (screen.root ? [screen.root, ...screen.root.queryAll(() => true)] : []).filter(node => (node.type as unknown) === 'FlashList')[0];
const scrollTo = (y: number) =>
  fireEvent(list(), 'scroll', {
    nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 360, height: 5000 }, layoutMeasurement: { width: 360, height: 600 } },
  });
const headerShown = () => screen.queryByText('GRN list header') !== null;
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
const headerWrapper = () => layoutAbove('GRN list header');
const clipBox = () => headerWrapper().parent!;
const clipHeight = () => (clipBox().props.jestAnimatedStyle as { value?: { height?: unknown } } | undefined)?.value?.height;
const titleShown = () => screen.queryByText('GRN list title') !== null;
const measure = (text: string, height: number) =>
  fireEvent(layoutAbove(text), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });
const measureHeader = async () => {
  await measure('GRN list title', TITLE);
  await measure('GRN list header', HEADER);
};

it('tracks 1:1 from top, clips with pointerEvents none, pads list and RefreshControl, and returns after touchTarget up', async () => {
  await open();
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
  await open();
  await measureHeader();
  await fireEvent.press(screen.getByText('focus the search'));
  await scrollTo(10 * D);
  expect(headerShown()).toBe(true);
  await fireEvent.press(screen.getByText('leave the search'));
  await scrollTo(12 * D);
  await scrollTo(14 * D);
  expect(headerShown()).toBe(false);
});
