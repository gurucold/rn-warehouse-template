/**
 * A per-unit item (track_weight false) shows no weight on the GRN list (WH-605), even for an older line that
 * stored one (1 kg). track_weight true or a missing flag shows the weight as before. Names are fictional.
 */
import React from 'react';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { grnListElement } from '../helpers/grnListElement';
import { getAllGRNItems } from '@/services/grn-service';
import { showClosedGrnCards } from '@/tests/helpers/grnCards';

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: jest.fn() }));
// Every row is drawn, as the list draws the rows on screen.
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
// Reduced motion: the loading skeleton's pulse would otherwise go on running after the test is over.
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => true }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn() }));
jest.mock('@/services/grn-service', () => ({
  getAllGRNItems: jest.fn(),
  getAssignedCustomerGRNItems: jest.fn(),
  // The screen's one read (WH-29): the same two reads, without the phone cache.
  getGRNListPage: (params: object, ids: string[] | null) => {
    const service = require('@/services/grn-service');
    return ids ? service.getAssignedCustomerGRNItems(ids, params) : service.getAllGRNItems(params);
  },
  withReceiptPages: (request: { p_filters?: object }) => ({ ...request, p_filters: { ...request.p_filters, page_by: 'receipt' } }),
  countReceipts: (items: { grn_id?: string; id: string }[]) => new Set(items.map((item) => item.grn_id || item.id)).size,
}));
jest.mock('@/features/filters/configs', () => ({ GRN_FILTERS: { listKey: 'grn-list' } }));
jest.mock('@/features/filters/filterModel', () => ({ readSearch: () => ({ text: '' }) }));
jest.mock('@/features/filters/components/FilteredListHeader', () => ({
  FilteredListHeader: require('@/tests/helpers/grnCards').HeaderStepButton,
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
// One object for every read: the list loads again whenever the profile it reads is a new one.
const mockState = {
  theme: { preference: 'light', brand: 'orange' },
  auth: { userProfile: { id: 'profile-fictional', role: 'admin', assignedCustomerIds: [] } },
};
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
let mockFontScale = 1;
let mockWidth = 392;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 780, scale: 3, fontScale: mockFontScale }),
}));

const GRN = 'grn-fictional-1';
const row = (name: string, qty: number, weight: number, track_weight?: boolean) => ({
  id: GRN,
  grn_id: GRN,
  grn_item_id: `line-${name}`,
  gr_no: 'RV15001',
  date: '2026-10-01',
  customer_id: 'customer-fictional-1',
  customer_name: 'Fictional Orchard',
  supervisor_name: null,
  registration: null,
  item_name: name,
  packaging: 'Bag',
  qty,
  stock: qty,
  weight,
  rack: null,
  package_mark: null,
  ...(track_weight === undefined ? {} : { track_weight }),
});

async function renderList(rows: ReturnType<typeof row>[]) {
  jest.mocked(getAllGRNItems).mockResolvedValue({
    success: true,
    message: '',
    data: { items: rows, pagination: { total_count: 1, limit: 20, offset: 0, has_more: false, unit: 'receipt' } },
  } as never);
  await render(grnListElement());
  await showClosedGrnCards();
}

type Host = ReturnType<typeof screen.getByTestId>;
const textOf = (node: Host) =>
  [node.props.children].flat(Infinity).filter((child) => typeof child === 'string' || typeof child === 'number').join('');
const allTexts = () => screen.queryAllByText(/^/, { includeHiddenElements: true }).map(textOf);
const host = (testID: string) => screen.getByTestId(testID, { includeHiddenElements: true });
const lineHosts = () => within(host(`grn-lines-${GRN}`)).queryAllByTestId(/^grn-line-(?!dispatches-)/, { includeHiddenElements: true });
const rows = () => lineHosts().map((line) => within(line).queryAllByText(/^/, { includeHiddenElements: true }).map(textOf));
const spoken = () => lineHosts().map((line) => line.props.accessibilityLabel as string);
const expand = async () => {
  await userEvent.setup({ delay: 0 }).press(screen.getByTestId(`grn-card-toggle-${GRN}`));
};

describe('GRN list, a line stored with weight 1 kg', () => {
  it('hides the weight of a per-unit item on the card and in the open table', async () => {
    await renderList([row('Potato', 100, 1, false)]);
    expect(allTexts()).not.toContain('100 kg');

    await expand();

    expect(rows()).toEqual([['Potato', '100', '—', '100']]);
    expect(spoken()).toEqual(['Potato, 100 bags, 100 in stock, In stock']);
    // The column's heading (WH-680) is the only text left that names kilograms: no figure does.
    expect(allTexts().filter((text) => /\bkg\b|kilo/i.test(text))).toEqual(['Kg each']);
  });

  it.each([['track_weight true', true], ['no flag', undefined]])('still shows the weight with %s', async (_name, flag) => {
    await renderList([row('Potato', 100, 1, flag)]);
    expect(allTexts()).toContain('100 kg');

    await expand();

    expect(rows()).toEqual([['Potato', '100', '1', '100']]);
    expect(spoken()).toEqual(['Potato, 100 bags, 1 kg each, 100 in stock, In stock']);
  });

  it('adds up only the lines that track weight, on the same receipt', async () => {
    await renderList([row('Potato', 100, 50, true), row('Crate of eggs', 10, 1, false)]);

    expect(allTexts()).toContain('5,000 kg');
    expect(allTexts()).not.toContain('5,010 kg');
  });
});
