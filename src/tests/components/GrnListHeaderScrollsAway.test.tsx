/**
 * The GRN list's header scrolls away (WH-441, style guide §14.5): the real list and hook, the header a marked
 * stand-in that reports whether the search is in use, the list a stand-in that keeps its props. The hook's own
 * cases are in src/features/filters/__tests__/useHeaderScrollAway.test.tsx.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import GRNListFiori from '@/components/GRNListFiori';
import { getGRNListPage } from '@/services/grn-service';
import { space, touchTarget as D } from '@/theme/tokens';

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
  FilteredListHeader: ({ onSearchInUseChange }: { onSearchInUseChange?: (inUse: boolean) => void }) => {
    const { Text } = require('react-native');
    return (
      <>
        <Text>GRN list header</Text>
        <Text onPress={() => onSearchInUseChange?.(true)}>use the search</Text>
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
  await screen.findByTestId('grn-card-g-1');
};

const list = () => (screen.root ? [screen.root, ...screen.root.queryAll(() => true)] : []).filter(node => (node.type as unknown) === 'FlashList')[0];
const scrollTo = (y: number) =>
  fireEvent(list(), 'scroll', {
    nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 360, height: 5000 }, layoutMeasurement: { width: 360, height: 600 } },
  });
const headerShown = () => screen.queryByText('GRN list header') !== null;
const paddingTop = () => StyleSheet.flatten(list().props.contentContainerStyle).paddingTop as number;
const OVERLAY = 140;
const measureOverlay = async () => {
  // The overlay is the measured box that lets touches through (pointerEvents box-none) around the header and its strips.
  let node: ReturnType<typeof list> | null = screen.getByText('GRN list header');
  while (node && !(node.props.onLayout && node.props.pointerEvents === 'box-none')) node = node.parent as typeof node | null;
  if (!node) throw new Error('no overlay above the header');
  await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: OVERLAY } } });
};

it('hides the header after a scroll down of the touch target, pads the list by it, and returns it after as much up', async () => {
  await open();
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
  await open();
  await fireEvent.press(screen.getByText('use the search'));
  await scrollTo(10 * D);
  expect(headerShown()).toBe(true);
});
