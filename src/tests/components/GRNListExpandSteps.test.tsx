/**
 * WH-649, WH-673 (section 24): the GRN list's header button has three steps: one line per item, the lines with their
 * details, and the cards open with their items. The real list and the real header. Fictional data only.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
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
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 392, height: 780, scale: 3, fontScale: 1 }),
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
const DETAILS = 'Show the item details of all GRNs';
const CARDS = 'Show GRNs as cards';
const LINES = 'Show one line for each item';
const stepButton = () => screen.getByRole('button', { name: new RegExp(`^(${DETAILS}|${CARDS}|${LINES})$`) });
const look = () => {
  const node = stepButton();
  return {
    label: node.props.accessibilityLabel as string,
    icon: node.queryAll((n) => typeof n.props.name === 'string').map((n) => n.props.name as string),
    expanded: node.props.accessibilityState.expanded as boolean,
  };
};
const tapStep = () => userEvent.press(stepButton());
/** Step 3 of the list's own view (WH-673, section 24): every card open with its items. */
const toCards = async () => {
  await tapStep();
  await tapStep();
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
  mockSearch = '';
});

describe('the three steps of the GRN list button (WH-649)', () => {
  // WH-673, section 24.1: the cycle of closed cards is gone; the cards are the third step of the list's own view.
  it('goes lines, lines with details, open cards with their items closed, and lines again, each step naming the next tap', async () => {
    const lines = () => screen.queryAllByTestId(/^grn-item-lines-g\d+$/, hidden).length;
    const lineDetails = () => ['a', 'b', 'c'].map((lot) => screen.queryByTestId(`grn-item-line-sub-${lot}`, hidden) !== null);
    await draw();
    expect(look()).toEqual({ label: DETAILS, icon: ['chevron-double-down'], expanded: false });
    expect(lines()).toBe(2);
    expect(screen.queryByTestId(/^grn-card-toggle-/)).not.toBeOnTheScreen();
    expect(lineDetails()).toEqual([false, false, false]);

    await tapStep();
    expect(look()).toEqual({ label: CARDS, icon: ['view-agenda-outline'], expanded: true });
    expect(lines()).toBe(2);
    expect(lineDetails()).toEqual([true, true, true]);

    await tapStep();
    expect(look()).toEqual({ label: LINES, icon: ['view-list-outline'], expanded: true });
    expect(lines()).toBe(0);
    expect(openCards(1, 2)).toEqual([true, true]);
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, false, false]);

    await tapStep();
    expect(look()).toEqual({ label: DETAILS, icon: ['chevron-double-down'], expanded: false });
    expect(lines()).toBe(2);
    expect(screen.queryByTestId(/^grn-card-toggle-/)).not.toBeOnTheScreen();
    expect(lineDetails()).toEqual([false, false, false]);
  });

  it('a page loaded later follows the step', async () => {
    jest.mocked(getAllGRNItems).mockReset();
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(TWO, true) as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([line(3, 'd')]) as never);
    await draw();
    await toCards();
    await endReached();

    expect(openCards(3)).toEqual([true]);
    expect(detailsOpen('d')).toEqual([false]);
  });

  it('a card closed by hand and opened again has its items closed, and the step does not change', async () => {
    await draw();
    await toCards();
    await userEvent.press(cardToggle(1));
    await userEvent.press(cardToggle(2));
    await userEvent.press(cardToggle(1));

    expect(openCards(1, 2)).toEqual([true, false]);
    expect(detailsOpen('a', 'b')).toEqual([false, false]);
    await tapItem('a');
    expect(detailsOpen('a', 'b')).toEqual([true, false]);
    expect(look().label).toBe(LINES);

    // Round the steps and back to the cards: what was done by hand is cleared.
    await tapStep();
    await toCards();
    expect(openCards(1, 2)).toEqual([true, true]);
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, false, false]);
  });

  it('the next taps clear the cards and items changed by hand', async () => {
    await draw();
    await toCards();
    await tapItem('a');
    await userEvent.press(cardToggle(2));
    expect(openCards(1, 2)).toEqual([true, false]);
    expect(look().label).toBe(LINES);

    await tapStep();
    await toCards();

    expect(openCards(1, 2)).toEqual([true, true]);
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, false, false]);
  });

  it('keeps the items a search matched open in step 3, and a tap closes one', async () => {
    mockSearch = 'r4';
    await draw();
    await toCards();

    expect(detailsOpen('a', 'b', 'c')).toEqual([true, false, false]);
    await tapItem('a');
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, false, false]);
  });

  it('leaves closed an item with nothing to open', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValue(answer([line(1, '', { item_name: 'Fictional loose' }), line(1, 'b')]) as never);
    await draw();
    await toCards();
    await tapItem('b');
    await userEvent.press(screen.getByText('Fictional loose'));

    expect(detailsOpen('b', 'g1-0')).toEqual([true, false]);
    expect(screen.queryByTestId('grn-detail-toggle-g1-0', hidden)).not.toBeOnTheScreen();
  });

  it('keeps an item opened by hand on its own card when cells are reused', async () => {
    await draw();
    await toCards();
    await tapItem('a');

    // GRN 1 leaves the screen and its cell is taken by GRN 2.
    await act(async () => setFlashListWindow(1));
    expect(detailsOpen('c')).toEqual([false]);
    await act(async () => setFlashListWindow());

    expect(detailsOpen('a', 'b', 'c')).toEqual([true, false, false]);
  });

  it('names the three steps in Gujarati', async () => {
    setLanguage('gu');
    await draw();
    const press = (name: string) => userEvent.press(screen.getByRole('button', { name }));

    await press('બધી આવક પાવતીની આઇટમની વિગતો ખોલો');
    await press('આવક પાવતી કાર્ડમાં બતાવો');
    expect(screen.getByRole('button', { name: 'દરેક આઇટમ એક લીટીમાં બતાવો' })).toBeOnTheScreen();
  });
});
