/**
 * WH-624 (reworks 1 to 3): the lines of an open GRN list card. The name alone on the main row with a chevron when
 * there is something to show; a tap shows the packing (its word for one piece), the rack and the mark as icon and
 * value pairs; the received figure links to GRN details, Dispatches, at that item. Fictional data only.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { grnListElement } from '../helpers/grnListElement';
import { iconSize } from '@/theme/tokens';
import { getAllGRNItems } from '@/services/grn-service';
import { setLanguage } from '@/i18n';

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: jest.fn() }));
jest.mock('@shopify/flash-list', () => {
  const mockReact = require('react');
  return {
    FlashList: ({ data, renderItem }: { data: { key: string }[]; renderItem: (info: { item: unknown }) => unknown }) =>
      mockReact.createElement(
        mockReact.Fragment,
        null,
        data.map((item) => mockReact.createElement(mockReact.Fragment, { key: item.key }, renderItem({ item })))
      ),
  };
});
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => true }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn() }));
jest.mock('@/services/grn-service', () => ({
  getAllGRNItems: jest.fn(),
  getAssignedCustomerGRNItems: jest.fn(),
  getGRNListPage: (params: object, ids: string[] | null) => {
    const service = require('@/services/grn-service');
    return ids ? service.getAssignedCustomerGRNItems(ids, params) : service.getAllGRNItems(params);
  },
  withReceiptPages: (request: { p_filters?: object }) => ({ ...request, p_filters: { ...request.p_filters, page_by: 'receipt' } }),
  countReceipts: (items: { grn_id?: string; id: string }[]) => new Set(items.map((item) => item.grn_id || item.id)).size,
}));
// What the phone holds that it has not sent (the overlay's edge): a GRN made here when `mockUnsentNew` is set.
let mockUnsentNew = false;
jest.mock('@/features/phone-copy/unsentOverlay', () => ({
  ...jest.requireActual('@/features/phone-copy/unsentOverlay'),
  getUnsentOverlay: () => ({
    ...jest.requireActual('@/features/phone-copy/unsentOverlay').getUnsentOverlay(),
    newDocuments: (kind: string) => (mockUnsentNew && kind === 'grn' ? [{ kind: 'grn', localId: 'grn-fictional-1' }] : []),
  }),
}));
let mockSearch = '';
jest.mock('@/features/filters/configs', () => ({ GRN_FILTERS: { listKey: 'grn-list' } }));
jest.mock('@/features/filters/filterModel', () => ({ readSearch: () => ({ text: mockSearch }) }));
jest.mock('@/features/filters/components/FilteredListHeader', () => ({
  FilteredListHeader: () => null,
  filteredEmptyProps: () => ({ activeFilterCount: 0 }),
}));
const mockFilters = {
  request: { p_sort_by: 'gr_no', p_sort_order: 'desc' },
  sort: { field: 'gr_no', order: 'desc' },
  search: '',
  values: {},
  hasAny: false,
  setSearch: jest.fn(),
  apply: jest.fn(),
  clear: jest.fn(),
};
jest.mock('@/features/filters/useListFilters', () => ({ useListFilters: () => mockFilters }));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canCreate: true, canUpdate: true }) }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
const mockState = {
  theme: { preference: 'light', brand: 'orange' },
  auth: { userProfile: { id: 'profile-fictional', role: 'admin', assignedCustomerIds: [] } },
};
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 392, height: 780, scale: 3, fontScale: mockFontScale }),
}));

const GRN = 'grn-fictional-1';
const row = (grn_item_id: string, item_name: string, over: Record<string, unknown> = {}) => ({
  id: GRN,
  grn_id: GRN,
  grn_item_id,
  gr_no: 'RV15001',
  date: '2026-10-01',
  customer_id: 'customer-fictional-1',
  customer_name: 'Fictional Orchard',
  supervisor_name: null,
  registration: null,
  item_name,
  packaging: 'Bag',
  qty: 375,
  stock: 375,
  weight: 30,
  rack: null as string | null,
  package_mark: null as string | null,
  ...over,
});
const PLAIN = row('line-1', 'Ambali');
const FULL = row('line-2', 'Gur Rava', { packaging: 'Boxes', rack: '28BCD/F2/C7', package_mark: 'S.C. Nagar box', qty: 1725, stock: 75 });

type Host = ReturnType<typeof screen.getByTestId>;
const hidden = { includeHiddenElements: true };
const host = (testID: string) => screen.getByTestId(testID, hidden);
const textOf = (node: Host) =>
  [node.props.children].flat(Infinity).filter((child) => typeof child === 'string' || typeof child === 'number').join('');
const textsIn = (node: Host) => within(node).queryAllByText(/^/, hidden).map(textOf);
const iconsIn = (node: Host) => node.queryAll((n) => typeof n.props.name === 'string').map((n) => n.props.name as string);
const line = (id: string) => host(`grn-line-${id}`);
const details = (id: string) => screen.queryByTestId(`grn-detail-sub-${id}`, hidden);
/** The places kept for a chevron on a line: as wide as the icon, with or without one in it. */
const chevronPlaces = (id: string) => line(id).queryAll((n) => StyleSheet.flatten(n.props.style)?.width === iconSize.sm);

async function open(rows: ReturnType<typeof row>[]) {
  jest.mocked(getAllGRNItems).mockResolvedValue({
    success: true,
    message: '',
    data: { items: rows, pagination: { total_count: 1, limit: 20, offset: 0, has_more: false, unit: 'receipt' } },
  } as never);
  await render(grnListElement());
  await userEvent.press(screen.getByTestId(`grn-card-toggle-${GRN}`));
}
const tapName = (name: string) => userEvent.press(screen.getByText(name));

beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  setLanguage('en');
  mockFontScale = 1;
  mockSearch = '';
  mockUnsentNew = false;
});

describe('the lines of an open card', () => {
  it('shows a closed line as its name and figures alone, the chevrons only where there are details, their places lined up', async () => {
    await open([PLAIN, FULL]);

    // 75 of 1,725 is low, so the status word stays under the name.
    expect(textsIn(line('line-2'))).toEqual(['Gur Rava', 'Low stock', '1,725', '30', '75']);
    expect(within(line('line-2')).queryByText(/28BCD|Nagar|^Box$/, hidden)).not.toBeOnTheScreen();
    expect(details('line-2')).not.toBeOnTheScreen();
    expect(within(line('line-2')).getByText('Gur Rava').props.numberOfLines).toBe(1);
    expect(iconsIn(line('line-2'))).toEqual(['chevron-down', 'alert']);
    expect(iconsIn(line('line-1'))).toEqual([]);
    expect(screen.queryByTestId('grn-detail-toggle-line-1', hidden)).not.toBeOnTheScreen();
    expect(chevronPlaces('line-1')).toHaveLength(1);
    expect(chevronPlaces('line-2')).toHaveLength(1);
  });

  it('shows the packing for one piece and the rack side by side, and the mark on a line of its own, on a tap, and hides them on the next', async () => {
    await open([PLAIN, FULL]);

    await tapName('Gur Rava');

    const pair = (part: string) => host(`grn-detail-${part}-line-2`);
    // "Boxes" is written "Box", and shows even though the mark says box too.
    expect([textsIn(pair('packing')), iconsIn(pair('packing'))]).toEqual([['Box'], ['package-variant']]);
    expect([textsIn(pair('rack')), iconsIn(pair('rack'))]).toEqual([['28BCD/F2/C7'], ['view-grid-outline']]);
    expect([textsIn(pair('mark')), iconsIn(pair('mark'))]).toEqual([['S.C. Nagar box'], ['tag-text-outline']]);
    expect(StyleSheet.flatten(pair('mark').parent?.props.style)).toMatchObject({ width: '100%' });
    expect(StyleSheet.flatten(pair('rack').parent?.props.style)?.width).toBeUndefined();
    expect(iconsIn(line('line-2'))).toContain('chevron-up');
    expect(details('line-1')).not.toBeOnTheScreen();

    await tapName('Gur Rava');
    expect(details('line-2')).not.toBeOnTheScreen();
  });

  it('gives no chevron or packing word for a blank packing or a bag, and no gap for what is missing', async () => {
    await open([row('line-1', 'Ambali', { packaging: '' }), row('line-3', 'Jeera', { rack: 'R4' })]);

    expect(screen.queryByTestId('grn-detail-toggle-line-1', hidden)).not.toBeOnTheScreen();
    await tapName('Jeera');
    expect(textsIn(details('line-3')!)).toEqual(['R4']);
  });

  it('keeps a line open while its card is closed and opened again', async () => {
    await open([FULL]);
    await tapName('Gur Rava');

    await userEvent.press(screen.getByTestId(`grn-card-toggle-${GRN}`));
    await userEvent.press(screen.getByTestId(`grn-card-toggle-${GRN}`));

    expect(details('line-2')).toBeOnTheScreen();
  });

  it('keeps the status tag of a low line under its name, closed and open', async () => {
    await open([row('line-4', 'Haldi', { stock: 2, rack: 'R9' })]);
    expect(within(line('line-4')).getByText('Low stock', hidden)).toBeOnTheScreen();

    await tapName('Haldi');
    expect(within(line('line-4')).getByText('Low stock', hidden)).toBeOnTheScreen();
  });

  it('opens the line a searched rack is on, and only that one', async () => {
    mockSearch = '28bcd';
    await open([FULL, row('line-3', 'Jeera', { rack: 'R4' })]);

    expect(details('line-2')).toBeOnTheScreen();
    expect(details('line-3')).not.toBeOnTheScreen();
  });

  it('says the rack after the mark, and offers View dispatches before Show more, then Show less', async () => {
    await open([FULL]);
    expect(line('line-2').props.accessibilityLabel).toMatch(/^Gur Rava, S\.C\. Nagar box, Rack 28BCD\/F2\/C7, /);
    const actions = () => (line('line-2').props.accessibilityActions as { label: string }[]).map((a) => a.label);
    expect(actions()).toEqual(['View dispatches', 'Show more']);

    await tapName('Gur Rava');
    expect(actions()).toEqual(['View dispatches', 'Show less']);
  });
});

describe('the received figure', () => {
  const link = (id: string) => screen.queryByTestId(`grn-line-dispatches-${id}`, hidden);

  it("opens GRN details, Dispatches, at that line's item, also for a line with nothing dispatched", async () => {
    await open([PLAIN, FULL]);
    expect(textsIn(link('line-2')!)).toEqual(['1,725']);

    await userEvent.press(link('line-2')!);
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenLastCalledWith(`/grn-details/${GRN}?tab=dispatches&lot=line-2`);

    // Nothing dispatched from line 1: stock is all it received.
    await userEvent.press(link('line-1')!);
    expect(router.push).toHaveBeenLastCalledWith(`/grn-details/${GRN}?tab=dispatches&lot=line-1`);
  });

  it('is not followed by a tap on the name or on the other figures', async () => {
    await open([FULL]);

    await tapName('Gur Rava');
    await userEvent.press(within(line('line-2')).getByText('75'));
    await userEvent.press(within(line('line-2')).getByText('30'));

    expect(router.push).not.toHaveBeenCalled();
  });

  it('is also what the row action follows', async () => {
    await open([FULL]);

    await line('line-2').props.onAccessibilityAction({ nativeEvent: { actionName: 'viewDispatches' } });

    expect(router.push).toHaveBeenCalledWith(`/grn-details/${GRN}?tab=dispatches&lot=line-2`);
  });

  it('is the quantity under the item at large text', async () => {
    mockFontScale = 2;
    await open([PLAIN]);
    expect(textsIn(link('line-1')!).map((t) => t.replace(/\u00A0/g, ' '))).toEqual(['375 bags']);

    await userEvent.press(link('line-1')!);

    expect(router.push).toHaveBeenCalledWith(`/grn-details/${GRN}?tab=dispatches&lot=line-1`);
  });

  it('is plain text on a GRN not sent yet', async () => {
    mockUnsentNew = true;
    await open([PLAIN]);

    expect(link('line-1')).not.toBeOnTheScreen();
    expect(line('line-1').props.accessibilityActions).toBeUndefined();
    await userEvent.press(within(line('line-1')).getAllByText('375')[0]!);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('is plain text on a line with no lot id', async () => {
    await open([row('', 'Ambali')]);

    expect(screen.queryAllByTestId(/^grn-line-dispatches-/, hidden)).toEqual([]);
    expect(within(line(`${GRN}-0`)).getAllByText('375')).toHaveLength(2);
  });
});
