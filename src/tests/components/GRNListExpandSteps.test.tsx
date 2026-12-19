/**
 * WH-649: the GRN list's header button has three steps: cards closed, cards open with their items, and every item's
 * details open too. The real list and the real header. Fictional data only.
 */
import React from 'react';
import { act, render, screen, userEvent, within } from '@testing-library/react-native';
import { grnListElement } from '../helpers/grnListElement';
import { getAllGRNItems } from '@/services/grn-service';
import { resetFlashListWindow, setFlashListWindow } from '@/tests/helpers/windowedFlashListMock';
import { setLanguage } from '@/i18n';

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: jest.fn() }));
// The shared stand-in hands its props to the host element, ref included; drop the ref, the list scrolls through it.
jest.mock('@shopify/flash-list', () => {
  const mock = require('@/tests/helpers/windowedFlashListMock');
  return { ...mock, FlashList: ({ ref: _ref, ...props }: { ref?: unknown }) => mock.FlashList(props) };
});
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => true }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn() }));
jest.mock('@/services/grn-service', () => ({
  getAllGRNItems: jest.fn(),
  getAssignedCustomerGRNItems: jest.fn(),
  getGRNListPage: (params: object) => require('@/services/grn-service').getAllGRNItems(params),
  withReceiptPages: (request: { p_filters?: object }) => ({ ...request, p_filters: { ...request.p_filters, page_by: 'receipt' } }),
  countReceipts: (items: { grn_id?: string; id: string }[]) => new Set(items.map((item) => item.grn_id || item.id)).size,
}));
// No search field and no filter bar: the header under test is its title row.
jest.mock('@/features/filters/configs', () => ({
  GRN_FILTERS: { listKey: 'grn-list', fields: [], fastFilters: [] },
  FILTER_CONFIGS: {},
}));
let mockSearch = '';
jest.mock('@/features/filters/filterModel', () => ({ readSearch: () => ({ text: mockSearch }) }));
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
jest.mock('@/hooks/useNetworkStatus', () => ({
  useIsOffline: () => false,
  useNetworkStatus: () => ({ isConnected: true, type: 'wifi' }),
}));
const mockState = {
  listFilters: { lists: {} },
  theme: { preference: 'light', brand: 'orange' },
  auth: { userProfile: { id: 'profile-fictional', name: 'Asha Fictional', role: 'admin', assignedCustomerIds: [] } },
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

/** A line of receipt `n`; with no `lot` and no details it has nothing to open. */
const line = (n: number, lot: string, over: Record<string, unknown> = {}) => ({
  id: `g${n}`,
  grn_id: `g${n}`,
  grn_item_id: lot,
  gr_no: `RV${15000 - n}`,
  date: '2026-10-01',
  customer_id: 'customer-fictional-1',
  customer_name: 'Fictional Orchard',
  supervisor_name: null,
  registration: null,
  item_name: `Fictional item ${lot}`,
  packaging: 'Bag',
  qty: 10,
  stock: 10,
  weight: 50,
  rack: null as string | null,
  package_mark: null as string | null,
  ...over,
});
/** GRN 1 has two items, one with a rack; GRN 2 has one. */
const TWO = [line(1, 'a', { rack: 'R4' }), line(1, 'b'), line(2, 'c')];

const answer = (items: ReturnType<typeof line>[], more = false) => ({
  success: true,
  message: '',
  data: { items, pagination: { total_count: 9, limit: 20, offset: 0, has_more: more, unit: 'receipt' } },
});

const hidden = { includeHiddenElements: true };
const EXPAND = 'Expand all GRNs';
const DETAILS = 'Show the item details of all GRNs';
const COLLAPSE = 'Collapse all GRNs';
const stepButton = () => screen.getByRole('button', { name: new RegExp(`^(${EXPAND}|${DETAILS}|${COLLAPSE})$`) });
const look = () => {
  const node = stepButton();
  return {
    label: node.props.accessibilityLabel as string,
    icon: node.queryAll((n) => typeof n.props.name === 'string').map((n) => n.props.name as string),
    expanded: node.props.accessibilityState.expanded as boolean,
  };
};
const tapStep = () => userEvent.press(stepButton());
const toStep = async (step: 'items' | 'details') => {
  await tapStep();
  if (step === 'details') await tapStep();
};
const cardToggle = (n: number) => screen.getByTestId(`grn-card-toggle-g${n}`);
const openCards = (...ns: number[]) => ns.map((n) => cardToggle(n).props.accessibilityState.expanded as boolean);
/** Which of these items show their details. */
const detailsOpen = (...lots: string[]) => lots.map((lot) => screen.queryByTestId(`grn-detail-sub-${lot}`, hidden) !== null);
const tapItem = (lot: string) => userEvent.press(screen.getByText(`Fictional item ${lot}`));
const list = () => screen.root!.queryAll((node) => (node.type as unknown) === 'FlashList')[0];
const endReached = () => act(async () => { await list().props.onEndReached(); });
const draw = () => render(grnListElement());

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getAllGRNItems).mockReset();
  jest.mocked(getAllGRNItems).mockResolvedValue(answer(TWO) as never);
  resetFlashListWindow();
});
afterEach(() => {
  setLanguage('en');
  mockFontScale = 1;
  mockSearch = '';
});

describe('the three steps of the GRN list button (WH-649)', () => {
  it('goes closed, items, items with their details, and closed again, each step naming the next tap', async () => {
    await draw();
    expect(look()).toEqual({ label: EXPAND, icon: ['unfold-more-horizontal'], expanded: false });
    expect(openCards(1, 2)).toEqual([false, false]);

    await tapStep();
    expect(look()).toEqual({ label: DETAILS, icon: ['chevron-double-down'], expanded: true });
    expect(openCards(1, 2)).toEqual([true, true]);
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, false, false]);

    await tapStep();
    expect(look()).toEqual({ label: COLLAPSE, icon: ['unfold-less-horizontal'], expanded: true });
    expect(openCards(1, 2)).toEqual([true, true]);
    expect(detailsOpen('a', 'b', 'c')).toEqual([true, true, true]);

    await tapStep();
    expect(look()).toEqual({ label: EXPAND, icon: ['unfold-more-horizontal'], expanded: false });
    expect(openCards(1, 2)).toEqual([false, false]);
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, false, false]);
  });

  it('a page loaded later follows the step', async () => {
    jest.mocked(getAllGRNItems).mockReset();
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(TWO, true) as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([line(3, 'd')]) as never);
    await draw();
    await toStep('details');
    await endReached();

    expect(openCards(3)).toEqual([true]);
    expect(detailsOpen('d')).toEqual([true]);
  });

  it('in step 1, a card opened by hand has its items closed, and the step does not change', async () => {
    await draw();
    await userEvent.press(cardToggle(1));

    expect(openCards(1, 2)).toEqual([true, false]);
    expect(detailsOpen('a', 'b')).toEqual([false, false]);
    await tapItem('a');
    expect(detailsOpen('a', 'b')).toEqual([true, false]);
    expect(look().label).toBe(EXPAND);

    // The next tap clears what was done by hand.
    await tapStep();
    expect(openCards(1, 2)).toEqual([true, true]);
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, false, false]);
  });

  it('in step 2, the next tap clears the cards and items changed by hand', async () => {
    await draw();
    await toStep('items');
    await tapItem('a');
    await userEvent.press(cardToggle(2));
    expect(openCards(1, 2)).toEqual([true, false]);
    expect(look().label).toBe(DETAILS);

    await tapStep();

    expect(openCards(1, 2)).toEqual([true, true]);
    expect(detailsOpen('a', 'b', 'c')).toEqual([true, true, true]);
  });

  it('in step 3, an item or a card can be closed by hand; a card opened again has its details open', async () => {
    await draw();
    await toStep('details');
    await tapItem('a');
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, true, true]);
    await userEvent.press(cardToggle(2));
    expect(openCards(1, 2)).toEqual([true, false]);
    await userEvent.press(cardToggle(2));
    expect(detailsOpen('c')).toEqual([true]);
    expect(look().label).toBe(COLLAPSE);

    // Round to step 3 again: the item closed by hand is open again.
    await tapStep();
    await toStep('details');
    expect(detailsOpen('a', 'b', 'c')).toEqual([true, true, true]);
  });

  it('keeps the items a search matched open in step 3, and a tap closes one', async () => {
    mockSearch = 'r4';
    await draw();
    await toStep('details');

    expect(detailsOpen('a', 'b', 'c')).toEqual([true, true, true]);
    await tapItem('a');
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, true, true]);
  });

  it('leaves closed an item with nothing to open', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValue(answer([line(1, '', { item_name: 'Fictional loose' }), line(1, 'b')]) as never);
    await draw();
    await toStep('details');

    expect(detailsOpen('b', 'g1-0')).toEqual([true, false]);
    expect(screen.queryByTestId('grn-detail-toggle-g1-0', hidden)).not.toBeOnTheScreen();
  });

  it('keeps an item closed by hand on its own card when cells are reused', async () => {
    await draw();
    await toStep('details');
    await tapItem('a');

    // GRN 1 leaves the screen and its cell is taken by GRN 2.
    await act(async () => setFlashListWindow(1));
    expect(detailsOpen('c')).toEqual([true]);
    await act(async () => setFlashListWindow());

    expect(detailsOpen('a', 'b', 'c')).toEqual([false, true, true]);
  });

  it('opens every item at large text too', async () => {
    mockFontScale = 2;
    await draw();
    await toStep('details');

    expect(detailsOpen('a', 'b', 'c')).toEqual([true, true, true]);
    expect(within(screen.getByTestId('grn-detail-sub-a', hidden)).getByText('R4', hidden)).toBeOnTheScreen();
  });

  it('names the three steps in Gujarati', async () => {
    setLanguage('gu');
    await draw();
    const press = (name: string) => userEvent.press(screen.getByRole('button', { name }));

    await press('બધી આવક પાવતીની વિગતો ખોલો');
    await press('બધી આવક પાવતીની આઇટમની વિગતો ખોલો');
    expect(screen.getByRole('button', { name: 'બધી આવક પાવતીની વિગતો બંધ કરો' })).toBeOnTheScreen();
  });
});
