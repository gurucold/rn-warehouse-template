/**
 * The Dispatch list's header button (WH-673, design section 18, which replaces WH-649's closed cards): one line per
 * item, the lines with every item's details, the cards open with their items, then lines again. The real list, lines,
 * cards and header. Fictional data only.
 */
import React from 'react';
import { act, render, screen, userEvent, within } from '@testing-library/react-native';
import DispatchFlashList from '@/components/lists/DispatchFlashList';
import { getDispatchListWithItems } from '@/services/dispatch-service';
import { resetFlashListWindow, setFlashListWindow } from '@/tests/helpers/windowedFlashListMock';
import { setLanguage } from '@/i18n';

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
// No search field and no filter bar: the header under test is its title row.
jest.mock('@/features/filters/configs', () => ({
  DISPATCH_FILTERS: { listKey: 'dispatch-list', fields: [], fastFilters: [] },
  FILTER_CONFIGS: {},
}));
let mockSearch = '';
jest.mock('@/features/filters/filterModel', () => ({ readSearch: () => ({ text: mockSearch }) }));
const mockFilters = {
  request: { p_sort_field: 'disp_no', p_sort_direction: 'desc' },
  sort: { field: 'disp_no', order: 'desc' },
  search: '',
  values: {},
  hasAny: false,
};
jest.mock('@/features/filters/useListFilters', () => ({ useListFilters: () => mockFilters }));
jest.mock('@/services/dispatch-service', () => ({
  CUSTOMER_DISPATCH_MAX: 500,
  getDispatchListWithItems: jest.fn(),
  getAssignedCustomerDispatchList: jest.fn(),
}));
const mockAccess = { canManageOrders: true, assignedCustomerIds: [] as string[] };
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => mockAccess }));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canCreate: true, canUpdate: true }) }));
jest.mock('@/hooks/useNetworkStatus', () => ({
  useIsOffline: () => false,
  useNetworkStatus: () => ({ isConnected: true, type: 'wifi' }),
}));
const mockState = {
  listFilters: { lists: {} },
  theme: { preference: 'light', brand: 'orange' },
  auth: { userProfile: { id: 'profile-fictional', name: 'Asha Fictional', role: 'staff', assignedCustomers: [] } },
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

/** A line of a dispatch; without `grn_id`, rack or mark it has nothing to open. */
const line = (id: string, over: Record<string, unknown> = {}) => ({
  grn_item_id: id,
  grn_id: `grn-${id}` as string | null,
  item_name: `Fictional item ${id}`,
  disp_qty: 5,
  grn_qty: 10,
  gr_no: 'RV1',
  weight: 50,
  rack: null as string | null,
  package_mark: null as string | null,
  ...over,
});
const dispatchOf = (n: number, items: ReturnType<typeof line>[]) => ({
  id: `d${n}`,
  dispatch_id: `d${n}`,
  disp_no: `DD000${n}`,
  disp_date: '2026-10-01',
  customer_id: 'customer-fictional-1',
  customer_name: 'Fictional Farms',
  total_qty: 5,
  total_items: items.length,
  items,
});
/** Dispatch 1 has two items, one with a rack; dispatch 2 has one. */
const TWO = [dispatchOf(1, [line('a', { rack: 'R4' }), line('b')]), dispatchOf(2, [line('c')])];
const answer = (dispatches: ReturnType<typeof dispatchOf>[], more = false) => ({
  success: true,
  message: '',
  data: { dispatches, pagination: { has_more: more, history_limit_reached: false } },
});

const hidden = { includeHiddenElements: true };
const DETAILS = 'Show the item details of all dispatches';
const CARDS = 'Show dispatches as cards';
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
const toStep = async (step: 'lineDetails' | 'cards') => {
  await tapStep();
  if (step === 'cards') await tapStep();
};
/** Dispatches drawn as lines, and as cards. */
const views = () => ({
  lines: screen.queryAllByTestId(/^dispatch-item-lines-d\d$/, hidden).length,
  cards: screen.queryAllByTestId(/^dispatch-card-d\d$/, hidden).length,
});
const cardToggle = (n: number) => screen.getByTestId(`dispatch-card-toggle-d${n}`);
const openCards = (...ns: number[]) => ns.map((n) => cardToggle(n).props.accessibilityState.expanded as boolean);
const shownDetails = (prefix: string, ids: string[]) =>
  ids.map((id) => screen.queryByTestId(new RegExp(`^${prefix}-sub-.*-item-${id}-`), hidden) !== null);
/** Which of these items of the cards, or of the lines, show their details. */
const detailsOpen = (...ids: string[]) => shownDetails('dispatch-line', ids);
const lineDetailsOpen = (...ids: string[]) => shownDetails('dispatch-item-line', ids);
const tapItem = (id: string) => userEvent.press(screen.getByText(`Fictional item ${id}`));
/** A tap on the item's line: opened, its details say the name once more, in full. */
const tapLine = (id: string) =>
  userEvent.press(within(screen.getByTestId(new RegExp(`^dispatch-item-line-toggle-.*-item-${id}-`))).getByText(`Fictional item ${id}`));
const list = () => screen.root!.queryAll((node) => (node.type as unknown) === 'FlashList')[0];
const endReached = () => act(async () => { await list().props.onEndReached(); });
const draw = () => render(<DispatchFlashList />);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getDispatchListWithItems).mockReset();
  jest.mocked(getDispatchListWithItems).mockResolvedValue(answer(TWO) as never);
  resetFlashListWindow();
});
afterEach(() => {
  setLanguage('en');
  mockFontScale = 1;
  mockSearch = '';
});

describe('the three steps of the Dispatch list button (WH-673)', () => {
  it('goes lines, lines with their details, cards open with their items, and lines again, each step naming the next tap', async () => {
    await draw();
    expect(look()).toEqual({ label: DETAILS, icon: ['chevron-double-down'], expanded: false });
    expect(views()).toEqual({ lines: 2, cards: 0 });
    expect(lineDetailsOpen('a', 'b', 'c')).toEqual([false, false, false]);

    await tapStep();
    expect(look()).toEqual({ label: CARDS, icon: ['view-agenda-outline'], expanded: true });
    expect(views()).toEqual({ lines: 2, cards: 0 });
    expect(lineDetailsOpen('a', 'b', 'c')).toEqual([true, true, true]);

    await tapStep();
    expect(look()).toEqual({ label: LINES, icon: ['view-list-outline'], expanded: true });
    expect(views()).toEqual({ lines: 0, cards: 2 });
    expect(openCards(1, 2)).toEqual([true, true]);
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, false, false]);

    await tapStep();
    expect(look()).toEqual({ label: DETAILS, icon: ['chevron-double-down'], expanded: false });
    expect(views()).toEqual({ lines: 2, cards: 0 });
    expect(lineDetailsOpen('a', 'b', 'c')).toEqual([false, false, false]);
  });

  it('starts at the lines again when the list is opened new', async () => {
    const first = await draw();
    await toStep('cards');
    expect(views()).toEqual({ lines: 0, cards: 2 });
    await first.unmount();

    await draw();

    expect(views()).toEqual({ lines: 2, cards: 0 });
    expect(look().label).toBe(DETAILS);
  });

  it.each(['lineDetails', 'cards'] as const)('a page loaded later follows the step (%s)', async (step) => {
    jest.mocked(getDispatchListWithItems).mockReset();
    jest.mocked(getDispatchListWithItems).mockResolvedValueOnce(answer(TWO, true) as never);
    jest.mocked(getDispatchListWithItems).mockResolvedValueOnce(answer([dispatchOf(3, [line('d')])]) as never);
    await draw();
    await toStep(step);
    await endReached();

    if (step === 'cards') {
      expect(views()).toEqual({ lines: 0, cards: 3 });
      expect(openCards(3)).toEqual([true]);
      expect(detailsOpen('d')).toEqual([false]);
    } else {
      expect(views()).toEqual({ lines: 3, cards: 0 });
      expect(lineDetailsOpen('d')).toEqual([true]);
    }
  });

  it('in the cards, a card closed and opened by hand has its items closed, and the next tap clears what was done', async () => {
    await draw();
    await toStep('cards');
    await userEvent.press(cardToggle(1));
    expect(openCards(1, 2)).toEqual([false, true]);
    await userEvent.press(cardToggle(1));

    expect(openCards(1, 2)).toEqual([true, true]);
    expect(detailsOpen('a', 'b')).toEqual([false, false]);
    await tapItem('a');
    expect(detailsOpen('a', 'b')).toEqual([true, false]);
    await userEvent.press(cardToggle(2));
    expect(look().label).toBe(LINES);

    await tapStep();
    expect(views()).toEqual({ lines: 2, cards: 0 });
    expect(lineDetailsOpen('a', 'b', 'c')).toEqual([false, false, false]);
    await toStep('cards');
    expect(openCards(1, 2)).toEqual([true, true]);
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, false, false]);
  });

  it('in the lines with details, the next tap clears the items changed by hand', async () => {
    await draw();
    await toStep('lineDetails');
    await tapLine('a');
    expect(lineDetailsOpen('a', 'b', 'c')).toEqual([false, true, true]);
    expect(look().label).toBe(CARDS);

    await tapStep();

    expect(openCards(1, 2)).toEqual([true, true]);
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, false, false]);

    // Round again: the item closed by hand is open again.
    await tapStep();
    await toStep('lineDetails');
    expect(lineDetailsOpen('a', 'b', 'c')).toEqual([true, true, true]);
  });

  it('keeps the items a search matched open in the cards, and a tap closes one', async () => {
    mockSearch = 'r4';
    await draw();
    await toStep('cards');

    expect(detailsOpen('a', 'b', 'c')).toEqual([true, false, false]);
    await tapItem('a');
    expect(detailsOpen('a', 'b', 'c')).toEqual([false, false, false]);
  });

  it('leaves closed an item with nothing to open', async () => {
    jest.mocked(getDispatchListWithItems).mockResolvedValue(answer([dispatchOf(1, [line('a', { grn_id: null }), line('b')])]) as never);
    await draw();
    await toStep('lineDetails');

    expect(lineDetailsOpen('a', 'b')).toEqual([false, true]);
  });

  it('keeps an item closed by hand on its own dispatch when cells are reused', async () => {
    await draw();
    await toStep('lineDetails');
    await tapLine('a');

    // Dispatch 1 leaves the screen and its cell is taken by dispatch 2.
    await act(async () => setFlashListWindow(1));
    expect(lineDetailsOpen('c')).toEqual([true]);
    await act(async () => setFlashListWindow());

    expect(lineDetailsOpen('a', 'b', 'c')).toEqual([false, true, true]);
  });

  it('keeps an item opened by hand on its own card when cells are reused', async () => {
    await draw();
    await toStep('cards');
    await tapItem('a');

    await act(async () => setFlashListWindow(1));
    expect(detailsOpen('c')).toEqual([false]);
    await act(async () => setFlashListWindow());

    expect(detailsOpen('a', 'b', 'c')).toEqual([true, false, false]);
  });

  it('opens every item at large text too', async () => {
    mockFontScale = 2;
    await draw();
    await toStep('lineDetails');

    expect(lineDetailsOpen('a', 'b', 'c')).toEqual([true, true, true]);
  });

  it('names the three steps in Gujarati', async () => {
    setLanguage('gu');
    await draw();
    const press = (name: string) => userEvent.press(screen.getByRole('button', { name }));

    await press('બધી જાવકની આઇટમની વિગતો ખોલો');
    await press('જાવક કાર્ડમાં બતાવો');
    expect(screen.getByRole('button', { name: 'દરેક આઇટમ એક લીટીમાં બતાવો' })).toBeOnTheScreen();
  });
});

describe('a list that passes two steps (Orders, Invoices: unchanged by WH-649)', () => {
  it.each([
    [false, 'Expand all orders', 'unfold-more-horizontal'],
    [true, 'Collapse all orders', 'unfold-less-horizontal'],
  ])('expanded %s is named "%s"', async (expanded, label, icon) => {
    const { FilteredListHeader } = require('@/features/filters/components/FilteredListHeader');
    await render(
      <FilteredListHeader
        title="Orders"
        config={{ listKey: 'order-list', fields: [], fastFilters: [] }}
        filters={mockFilters}
        expand={{ expanded, onToggle: jest.fn(), nounPlural: 'orders' }}
      />
    );
    const button = screen.getByRole('button', { name: label });
    expect(button.queryAll((n) => typeof n.props.name === 'string').map((n) => n.props.name)).toEqual([icon]);
    expect(button.props.accessibilityState.expanded).toBe(expanded);
  });
});
