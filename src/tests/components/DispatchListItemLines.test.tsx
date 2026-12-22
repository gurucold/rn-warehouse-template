/**
 * WH-673 (product/design/dispatch-list-one-line.md, section 18): the Dispatches list shows one line per item for every
 * role, with or without a Customer filter; its toggle goes on to every item's details and then to the dispatch cards. The real list, header, filter hook, filter store and dispatch service: only the server's
 * reply to each rpc is made up. All names and numbers are fictional.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { configureStore } from '@reduxjs/toolkit';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { router } from 'expo-router';
import DispatchFlashList from '@/components/lists/DispatchFlashList';
import { advanceSessionGeneration } from '@/config/sessionLifecycle';
import { forgetRecentSearches } from '@/features/filters/components/ListSearchField';
import listFilterReducer, { applyListFilters } from '@/store/slices/listFilterSlice';
import { resetFlashListWindow } from '@/tests/helpers/windowedFlashListMock';
import { setLanguage, t } from '@/i18n';
import { fontWeight, getTokens, space, touchTarget, typography } from '@/theme/tokens';
import { formatCardDate, formatSpokenDate } from '@/utils/formatters';
import { packNoun } from '@/utils/packagingWord';
import { sideInsets, sidePadding } from '@/tests/helpers/sideInsets';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() }, useFocusEffect: jest.fn() }));
// The shared stand-in hands its props to the host element, ref included; drop the ref, the list scrolls through it.
// It also reports each commit of its rows as placed, as the real list does (onCommitLayoutEffect); a test turns
// that off to have rows that are never reported.
let mockReportsPlaced = true;
jest.mock('@shopify/flash-list', () => {
  const { useLayoutEffect } = jest.requireActual('react');
  const mock = require('@/tests/helpers/windowedFlashListMock');
  const FlashList = ({ ref: _ref, ...props }: { ref?: unknown; onCommitLayoutEffect?: () => void }) => {
    useLayoutEffect(() => {
      if (mockReportsPlaced) props.onCommitLayoutEffect?.();
    });
    return mock.FlashList(props);
  };
  return { ...mock, FlashList };
});
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => true }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/hooks/useCanPrint', () => ({ useCanPrint: () => true }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true, type: 'wifi' }) }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: jest.fn(async () => ({ isConnected: true, isInternetReachable: true, type: 'wifi' })), addEventListener: jest.fn(() => jest.fn()), configure: jest.fn() },
}));
// What the phone holds that it has not sent (the overlay's edge): a change of this dispatch.
let mockUnsentChanged = '';
jest.mock('@/features/phone-copy/unsentOverlay', () => {
  const real = jest.requireActual('@/features/phone-copy/unsentOverlay');
  return {
    ...real,
    getUnsentOverlay: () => ({
      ...real.getUnsentOverlay(),
      marker: (kind: string, id: string) => (kind === 'dispatch' && id === mockUnsentChanged ? 'notSent' : null),
    }),
  };
});
// The server: every rpc the list, its filters and its search send.
const mockRpc = jest.fn();
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(async () => ({ rpc: mockRpc })),
  getSupabaseClient: jest.fn(),
}));
jest.mock('@/config/backendFeatures', () => ({
  ...jest.requireActual('@/config/backendFeatures'),
  backendHasFeature: (feature: string) => feature === 'smartSearch' || feature === 'searchNamesByKind',
}));
let mockRole = 'staff';
let mockLinked: string[] = [];
jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ canCreate: mockRole !== 'customer', canUpdate: mockRole !== 'customer', isCustomer: mockRole === 'customer' }),
}));
jest.mock('@/hooks/useRoleBasedAccess', () => ({
  useRoleBasedAccess: () => ({ canManageOrders: mockRole !== 'customer', isCustomerAccount: mockRole === 'customer', assignedCustomerIds: mockLinked }),
}));
let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 392, height: 780, scale: 3, fontScale: mockFontScale }),
}));
const makeStore = () =>
  configureStore({
    reducer: {
      listFilters: listFilterReducer,
      auth: (state: unknown = { userProfile: { id: 'profile-fictional', name: 'Asha Fictional', role: mockRole, assignedCustomers: mockLinked.map((id) => ({ id, name: `Fictional ${id}` })) } }) => state,
      theme: (state: unknown = { preference: mockTheme.preference, brand: mockTheme.brand }) => state,
    },
  });
let mockTheme = { preference: 'light', brand: 'orange' };
let mockStore: ReturnType<typeof makeStore>;
jest.mock('@/store/hooks', () => {
  const { useRef, useSyncExternalStore } = jest.requireActual('react');
  return {
    useAppDispatch: () => mockStore.dispatch,
    useAppSelector: (selector: (state: unknown) => unknown) => {
      const last = useRef(null);
      const read = () => {
        const state = mockStore.getState();
        if (!last.current || last.current.state !== state || last.current.selector !== selector) {
          last.current = { state, selector, value: selector(state) };
        }
        return last.current.value;
      };
      return useSyncExternalStore(mockStore.subscribe, read);
    },
  };
});

const ORCHARD = 'customer-fictional-1';
const MILLS = 'customer-fictional-2';

/** A line of a dispatch as the server sends it. */
const item = (lot: string, item_name: string, over: Record<string, unknown> = {}) => ({
  item_id: `item-${lot}`,
  item_name,
  disp_qty: 20,
  grn_qty: 100,
  grn_item_id: lot,
  grn_id: `grn-${lot}` as string | null,
  gr_no: '0161',
  weight: 50 as number | null,
  packaging: 'Bag',
  rack: null as string | null,
  package_mark: null as string | null,
  grn_customer_id: ORCHARD,
  grn_customer_name: 'Fictional Orchard',
  can_open_grn: true,
  ...over,
});
const dispatchOf = (id: string, disp_no: string, items: ReturnType<typeof item>[], over: Record<string, unknown> = {}) => ({
  id,
  disp_no,
  disp_date: '2026-10-01',
  customer_id: ORCHARD,
  customer_name: 'Fictional Orchard',
  registration: 'GJ01AB1234',
  items,
  ...over,
});
type Row = ReturnType<typeof dispatchOf>;

const RICE = item('a', 'Fictional Rice');
const POTATO = item('b', 'Fictional Potatoes', { disp_qty: 100, gr_no: '0158', weight: null });
const WHEAT = item('c', 'Fictional Wheat', { disp_qty: 45, gr_no: '0158', grn_customer_id: MILLS, grn_customer_name: 'Fictional Mills' });
const D1 = dispatchOf('d1', '0412', [RICE, POTATO]);
const D2 = dispatchOf('d2', '0409', [WHEAT], { customer_id: MILLS, customer_name: 'Fictional Mills', disp_date: '2026-09-28' });

const A = 'd1-item-a-0';
const B = 'd1-item-b-1';
const C = 'd2-item-c-0';

let mockRows: Row[] = [];
type ListArgs = { p_customer_id: string | null; p_filters?: { customer_ids?: string[] }; p_page: number };
/** The two list reads, answered as the server shapes them; the name lookup finds nothing. */
async function server(fn: string, args: unknown): Promise<{ data: unknown; error: null }> {
  if (fn === 'get_dispatch_list_with_items') {
    const { p_filters, p_page } = args as ListArgs;
    const rows = mockRows.filter(row => !p_filters?.customer_ids || p_filters.customer_ids.includes(row.customer_id));
    return { data: { success: true, message: '', data: { dispatches: rows, pagination: { total_count: rows.length, current_page: p_page, total_pages: 1 } } }, error: null };
  }
  if (fn === 'get_customer_dispatch_list') {
    const rows = mockRows.filter(row => row.customer_id === (args as ListArgs).p_customer_id);
    return { data: { success: true, message: '', data: { dispatches: rows, pagination: { total_count: rows.length, has_more: false } } }, error: null };
  }
  if (fn === 'get_own_dispatch_list') {
    const {
      p_filters,
      p_sort_by = 'dispatch_date',
      p_sort_order = 'desc',
      p_limit = 20,
      p_offset = 0,
    } = args as {
      p_filters?: { customer_ids?: string[]; item_ids?: string[] };
      p_sort_by?: 'disp_no' | 'dispatch_date';
      p_sort_order?: 'asc' | 'desc';
      p_limit?: number;
      p_offset?: number;
    };
    const filtered = mockRows
      .filter(row => !p_filters?.customer_ids || p_filters.customer_ids.includes(row.customer_id))
      .filter(row => !p_filters?.item_ids?.length || row.items.some(it => p_filters.item_ids!.includes(it.item_id)));
    const direction = p_sort_order === 'asc' ? 1 : -1;
    const rows = [...filtered].sort((left, right) => {
      if (p_sort_by === 'disp_no') return direction * left.disp_no.localeCompare(right.disp_no);
      return direction * (left.disp_date.localeCompare(right.disp_date) || left.disp_no.localeCompare(right.disp_no));
    });
    const page = rows.slice(p_offset, p_offset + p_limit);
    return {
      data: {
        success: true,
        message: '',
        data: {
          dispatches: page,
          pagination: { total_count: rows.length, limit: p_limit, offset: p_offset, has_more: p_offset + page.length < rows.length },
        },
      },
      error: null,
    };
  }
  const { p_mode } = args as { p_mode: string };
  return { data: p_mode === 'suggest' ? { names: [] } : { outcome: 'none' }, error: null };
}

const hidden = { includeHiddenElements: true };
type Host = ReturnType<typeof screen.getByTestId>;
const textOf = (node: Host) =>
  [node.props.children].flat(Infinity).filter((child) => typeof child === 'string' || typeof child === 'number').join('').replace(/\u00a0/g, ' ');
/** The unseen copy of a name that a line lays out to learn whether its one line cuts it (design section 15). */
const isMeasure = (node: Host) => node.props.onTextLayout !== undefined;
/** The texts a person sees. */
const textsIn = (node: Host) => within(node).queryAllByText(/^/, hidden).filter((found) => !isMeasure(found)).map(textOf);
const measures = () => screen.queryAllByText(/^/, hidden).filter(isMeasure);
/** The phone's text layout of every name: two lines for one that is cut on its line, one for the rest. */
const measureNames = async (...cut: string[]) => {
  for (const node of measures()) {
    const lines = cut.includes(textOf(node)) ? [{}, {}] : [{}];
    await fireEvent(node, 'textLayout', { nativeEvent: { lines } });
  }
};
const iconsIn = (node: Host) => node.queryAll((n) => typeof n.props.name === 'string').map((n) => n.props.name as string);
const there = (testID: string | RegExp) => screen.queryAllByTestId(testID, hidden).length;
const lineNode = (rowId: string) => screen.getByTestId(`dispatch-item-line-${rowId}`, hidden);
const actionsOf = (rowId: string) => (lineNode(rowId).props.accessibilityActions as { label: string }[]).map((a) => a.label);
const spoken = (rowId: string) => (lineNode(rowId).props.accessibilityLabel as string).replace(/\u00a0/g, ' ');
const heading = () => screen.getByTestId('dispatch-item-lines-heading').children as Host[];
const headingNames = () => heading().map((child) => child.props.accessibilityLabel as string);

/** Which view is on screen: dispatches drawn as lines, or as cards. */
const view = () => ({ lines: there(/^dispatch-item-lines-d\d$/), cards: there(/^dispatch-card-d\d$/) });
const LINES_OF_TWO = { lines: 2, cards: 0 };
const CARDS_OF_TWO = { lines: 0, cards: 2 };
const DETAILS = 'Show the item details of all dispatches';
const CARDS = 'Show dispatches as cards';
const LINES = 'Show one line for each item';
const stepButton = () => screen.getByRole('button', { name: new RegExp(`^(${DETAILS}|${CARDS}|${LINES})$`) });
const look = () => {
  const node = stepButton();
  return { label: node.props.accessibilityLabel as string, icon: iconsIn(node), expanded: node.props.accessibilityState.expanded as boolean };
};
const tapStep = () => userEvent.press(stepButton());
/** The day headings, and those of them that say a count beside the date. */
const dayHeadings = () => screen.queryAllByRole('header', { name: /^\d\d\/\d\d\/\d\d/ });
const dayCounts = () => screen.queryAllByRole('header', { name: /1 dispatch$/ });
const lineDetails = (...rowIds: string[]) => rowIds.map((rowId) => there(`dispatch-item-line-sub-${rowId}`) === 1);
const openCards = (...ids: string[]) => ids.map((id) => screen.getByTestId(`dispatch-card-toggle-${id}`).props.accessibilityState.expanded as boolean);
const list = () => screen.root!.queryAll((node) => (node.type as unknown) === 'FlashList')[0];
const HEADING = 'dispatch-item-lines-heading';
/** One heading row, under the header and so no part of the list that scrolls (design section 13). */
const expectHeadingPinned = () => {
  expect(screen.getAllByTestId(HEADING)).toHaveLength(1);
  expect(list()!.queryAll((node) => node.props.testID === HEADING)).toHaveLength(0);
};

const settle = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const drawUnmeasured = async () => {
  await render(<GestureHandlerRootView><DispatchFlashList /></GestureHandlerRootView>);
  await settle();
};
/** Drawn as on the phone, which measures every name: here each one fits on its line. */
const draw = async () => {
  await drawUnmeasured();
  await measureNames();
};
const apply = async (values: Record<string, unknown>, sort?: { field: string; order: 'asc' | 'desc' }) => {
  await act(async () => {
    mockStore.dispatch(applyListFilters({ key: 'dispatch-list', values: values as never, sort }));
  });
  await settle();
  await measureNames();
};
const chosen = (...ids: string[]) =>
  ids.length ? { customers: ids.map((id) => ({ id, label: id === ORCHARD ? 'Fictional Orchard' : 'Fictional Mills' })) } : {};
const filterBy = (...ids: string[]) => apply(chosen(...ids));
const signIn = (role: string, linked: string[] = []) => {
  mockRole = role;
  mockLinked = linked;
  mockStore = makeStore();
};

beforeEach(() => {
  jest.clearAllMocks();
  // A new session: nothing collected for a customer account in an earlier test answers this one.
  advanceSessionGeneration();
  forgetRecentSearches();
  resetFlashListWindow();
  mockRows = [D1, D2];
  mockReportsPlaced = true;
  mockRpc.mockReset();
  mockRpc.mockImplementation(server);
  signIn('customer', [ORCHARD]);
});
afterEach(() => {
  setLanguage('en');
  mockFontScale = 1;
  mockUnsentChanged = '';
  mockTheme = { preference: 'light', brand: 'orange' };
});

describe('the lines of a customer account', () => {
  beforeEach(() => {
    mockRows = [D1];
  });

  it('heads the columns Dispatch, Item, GRN/Received, Kg each and the packing word, with no card, vehicle or customer name', async () => {
    await draw();

    expect(headingNames()).toEqual(['Dispatch', 'Item', 'GRN/Received', 'Kg each', 'Bags']);
    expect(heading().map(iconsIn)).toEqual([
      ['truck-fast-outline'], ['package-variant-closed'], ['package-down'], ['weight-kilogram'], ['package-up'],
    ]);
    expect(view()).toEqual({ lines: 1, cards: 0 });
    expect(screen.queryByText('GJ01AB1234', hidden)).not.toBeOnTheScreen();
    expect(screen.queryByText('Fictional Orchard', hidden)).not.toBeOnTheScreen();
    expect(screen.queryByTestId('dispatch-item-lines-customer-d1', hidden)).not.toBeOnTheScreen();
  });

  it('draws one line per item, the dispatch number on the first, a dash for no weight', async () => {
    await draw();

    expect(textsIn(lineNode(A))).toEqual(['0412', 'Fictional Rice', '0161', '-', '100', '50', '20']);
    expect(textsIn(lineNode(B))).toEqual(['Fictional Potatoes', '0158', '-', '100', '—', '100']);
  });

  it('keeps a dispatch with no items, with its number and a dash, and still opens it', async () => {
    mockRows = [dispatchOf('d1', '0412', [])];
    await draw();

    expect(textsIn(lineNode('d1-none'))).toEqual(['0412', '—']);
    await userEvent.press(screen.getByText('0412'));
    expect(router.push).toHaveBeenCalledWith('/dispatch-details/d1');
  });

  it('speaks a line as one stop, the dispatch first, and offers its actions', async () => {
    await draw();

    expect(lineNode(A)).toHaveProp('accessible', true);
    expect(spoken(A)).toBe('Dispatch 0412, Fictional Rice, 50 kg each, GRN 0161, 100 bags received, 20 dispatched');
    expect(actionsOf(A)).toEqual(['Open dispatch 0412', 'Open GRN 0161', 'Show more']);

    await fireEvent(lineNode(A), 'accessibilityAction', { nativeEvent: { actionName: 'openDispatch' } });
    expect(router.push).toHaveBeenLastCalledWith('/dispatch-details/d1');
    await fireEvent(lineNode(A), 'accessibilityAction', { nativeEvent: { actionName: 'openGrn' } });
    expect(jest.mocked(router.push).mock.calls.at(-1)![0]).toEqual(expect.stringContaining('/grn-details/grn-a'));
  });

  it('opens the dispatch from its number, and the item section, with View to the GRN, from the rest of the line', async () => {
    mockRows = [dispatchOf('d1', '0412', [item('a', 'Fictional Rice', { rack: 'R4' })])];
    await draw();

    await userEvent.press(screen.getByText('0412'));
    expect(router.push).toHaveBeenCalledWith('/dispatch-details/d1');
    expect(lineDetails(A)).toEqual([false]);

    await userEvent.press(screen.getByText('Fictional Rice'));
    expect(lineDetails(A)).toEqual([true]);
    expect(textsIn(screen.getByTestId(`dispatch-item-line-sub-${A}`, hidden))).toEqual(['R4', 'View']);
    await userEvent.press(screen.getByTestId(`dispatch-item-line-view-${A}`, hidden));
    expect(jest.mocked(router.push).mock.calls.at(-1)![0]).toEqual(expect.stringContaining('/grn-details/grn-a'));
    expect(router.push).toHaveBeenCalledTimes(2);

    await userEvent.press(screen.getByText('Fictional Rice'));
    expect(lineDetails(A)).toEqual([false]);
  });

  it("gives no GRN button for another customer's lot, and names its owner only where the card does, in speech", async () => {
    // As the server answers a customer account for a lot of another customer's GRN: no received quantity, not openable.
    mockRows = [dispatchOf('d1', '0412', [
      item('a', 'Fictional Rice', { rack: 'R4', grn_qty: undefined, can_open_grn: false, grn_customer_id: MILLS, grn_customer_name: 'Fictional Mills' }),
    ])];
    await draw();
    const goodsOf = t('dispatch.items.goodsOfSpoken', { owner: 'Fictional Mills' });

    expect(textsIn(lineNode(A))).toEqual(['0412', 'Fictional Rice', '0161', '50', '20']);
    expect(screen.queryByText(/Fictional Mills/, hidden)).not.toBeOnTheScreen();
    expect(spoken(A)).toBe(`Dispatch 0412, Fictional Rice, ${goodsOf}, rack R4, 50 kg each, GRN 0161, 20 dispatched`);
    expect(actionsOf(A)).toEqual(['Open dispatch 0412', 'Show more']);

    await userEvent.press(screen.getByText('Fictional Rice'));
    expect(textsIn(screen.getByTestId(`dispatch-item-line-sub-${A}`, hidden))).toEqual(['R4']);
    expect(screen.queryByTestId(`dispatch-item-line-view-${A}`, hidden)).not.toBeOnTheScreen();
  });

  it('has nothing to open on a line with no rack or mark whose GRN may not be opened', async () => {
    mockRows = [dispatchOf('d1', '0412', [item('a', 'Fictional Rice', { can_open_grn: false })])];
    await draw();

    expect(actionsOf(A)).toEqual(['Open dispatch 0412']);
    await userEvent.press(screen.getByText('Fictional Rice'));
    expect(lineDetails(A)).toEqual([false]);
    expect(screen.queryByTestId(`dispatch-item-line-view-${A}`, hidden)).not.toBeOnTheScreen();
  });

  it('shows the name above each dispatch with two linked customers, and none once filtered to one', async () => {
    signIn('customer', [ORCHARD, MILLS]);
    mockRows = [D1, D2];
    await draw();

    expect(view()).toEqual(LINES_OF_TWO);
    expect(screen.getByTestId('dispatch-item-lines-customer-d1', hidden)).toHaveTextContent('Fictional Orchard');
    expect(screen.getByTestId('dispatch-item-lines-customer-d2', hidden)).toHaveTextContent('Fictional Mills');

    await filterBy(ORCHARD);

    expect(view()).toEqual({ lines: 1, cards: 0 });
    expect(there(/^dispatch-item-lines-customer-/)).toBe(0);
  });

  it('shows placeholder lines on the first load', async () => {
    mockRpc.mockImplementation(() => new Promise(() => {}));
    await draw();

    expect(screen.getByTestId('dispatch-item-lines-skeleton')).toHaveProp('accessibilityState', { busy: true });
  });
});

describe('GRN/Received on a line', () => {
  const grnLink = (rowId: string) => screen.queryByTestId(`dispatch-item-line-grn-${rowId}`, hidden);
  const flat = (style: unknown): Record<string, unknown> => Object.assign({}, ...([style].flat(9).filter(Boolean) as object[]));
  /** The colour a text is drawn in: its own, or the one of the text around it. */
  const colourOf = (node: Host) => {
    for (let at: Host | null = node; at; at = at.parent) {
      const { color } = flat(at.props.style);
      if (color) return color;
    }
    return undefined;
  };
  const textOn = (rowId: string, text: string | RegExp) => within(lineNode(rowId)).getByText(text, hidden);
  /** Two items, each with a rack: a tap that missed the GRN would open the item's section. */
  const twoItems = (second: Record<string, unknown> = {}) => [
    dispatchOf('d1', '0412', [{ ...RICE, rack: 'R1' }, { ...POTATO, rack: 'R2', grn_qty: 400, ...second }]),
  ];
  const GRN_B = '/grn-details/grn-b?tab=dispatches&lot=b&dispatch=d1';
  beforeEach(() => {
    signIn('customer', [ORCHARD]);
    mockRows = twoItems();
  });

  it("opens the second item's GRN from its number and from the received bags, and leaves its section closed", async () => {
    await draw();
    const button = within(lineNode(B)).getByRole('button', { name: 'Open GRN 0158', ...hidden });
    expect(flat(button.props.style).minHeight).toBe(touchTarget);

    await userEvent.press(textOn(B, '0158'));
    expect(router.push).toHaveBeenLastCalledWith(GRN_B);
    await userEvent.press(textOn(B, '400'));
    expect(router.push).toHaveBeenLastCalledWith(GRN_B);
    expect(router.push).toHaveBeenCalledTimes(2);
    expect(lineDetails(A, B)).toEqual([false, false]);
  });

  it('draws the GRN number as a link like the dispatch number, the dash and the received bags not', async () => {
    await draw();
    const link = colourOf(screen.getByText('0412', hidden));

    expect(colourOf(textOn(B, '0158'))).toBe(link);
    expect(colourOf(textOn(B, '-'))).not.toBe(link);
    expect(colourOf(textOn(B, '400'))).not.toBe(link);
  });

  it('opens the GRN from under the item at large text, the second item too', async () => {
    mockFontScale = 3;
    await draw();

    expect(textsIn(lineNode(B))).toEqual(['Fictional Potatoes', 'GRN 0158', ' - 400', '100']);
    const button = within(lineNode(B)).getByRole('button', { name: 'Open GRN 0158', ...hidden });
    expect(flat(button.props.style).minHeight).toBe(touchTarget);
    expect(colourOf(textOn(B, 'GRN 0158'))).toBe(colourOf(screen.getByText('0412', hidden)));
    expect(colourOf(textOn(B, /- 400$/))).not.toBe(colourOf(screen.getByText('0412', hidden)));
    await userEvent.press(textOn(B, 'GRN 0158'));
    expect(router.push).toHaveBeenLastCalledWith(GRN_B);
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(lineDetails(A, B)).toEqual([false, false]);
  });

  it.each([
    ['the caller may not open', { can_open_grn: false }, 1, '0158'],
    ['the caller may not open', { can_open_grn: false }, 3, 'GRN 0158'],
    ['the server sends no id for', { grn_id: null }, 1, '0158'],
    ['the server sends no id for', { grn_id: null }, 3, 'GRN 0158'],
  ])('is plain text for a GRN %s (%o, font scale %s): a tap on it opens the item section', async (_why, over, scale, number) => {
    mockFontScale = scale;
    mockRows = twoItems(over);
    await draw();

    expect(grnLink(B)).not.toBeOnTheScreen();
    expect(within(lineNode(B)).queryByRole('button', { name: /^Open GRN/, ...hidden })).not.toBeOnTheScreen();
    expect(actionsOf(B)).toEqual(['Open dispatch 0412', 'Show more']);
    expect(colourOf(textOn(B, number))).not.toBe(colourOf(screen.getByText('0412', hidden)));
    await userEvent.press(textOn(B, number));
    expect(router.push).not.toHaveBeenCalled();
    expect(lineDetails(A, B)).toEqual([false, true]);
  });

  it.each([
    [1, null, ['Fictional Potatoes', '0158', '—', '100'], '0158'],
    [3, null, ['Fictional Potatoes', 'GRN 0158', '100'], 'GRN 0158'],
    [1, undefined, ['Fictional Potatoes', '0158', '—', '100'], '0158'],
  ])('shows the GRN number alone, still a link, with no received quantity (font scale %s, %s)', async (scale, grn_qty, texts, number) => {
    mockFontScale = scale;
    mockRows = twoItems({ grn_qty });
    await draw();

    // Under the item an empty text stands where the dash and number would be; it draws nothing.
    expect(textsIn(lineNode(B)).filter(Boolean)).toEqual(texts);
    expect(spoken(B)).not.toMatch(/received/);
    await userEvent.press(textOn(B, number));
    expect(router.push).toHaveBeenLastCalledWith(GRN_B);
  });

  // WH-679 (design section 26): GRN/Received takes its measured width and the item all that is left.
  /** GRN/Received's width in the heading; the item's heading has no width of its own and takes the rest. */
  const grnColumn = () => {
    expect(flat(heading()[1]!.props.style)).toMatchObject({ flex: 1 });
    expect(flat(heading()[1]!.props.style).width).toBeUndefined();
    return flat(heading()[2]!.props.style).width as number;
  };
  /** The GRN's tap area on a line: the column and the gap on its right only, so the gap before it stays the item's. */
  const grnArea = (rowId: string) => flat(grnLink(rowId)!.props.style);
  const expectLineMatches = (rowId: string, width: number) => {
    expect(grnArea(rowId)).toMatchObject({ width: width + space.sm, marginRight: -space.sm, paddingRight: space.sm });
    for (const key of ['marginLeft', 'marginHorizontal', 'paddingLeft', 'paddingHorizontal']) expect(grnArea(rowId)[key]).toBeUndefined();
  };
  const widthFor = async (grn: Record<string, unknown>) => {
    mockRows = twoItems(grn);
    await draw();
    const width = grnColumn();
    expectLineMatches(B, width);
    await screen.unmount();
    advanceSessionGeneration();
    signIn('customer', [ORCHARD]);
    return width;
  };

  it('gives the item all the width the other columns leave, with all four figures on the line for a four-figure received quantity', async () => {
    mockRows = twoItems({ grn_qty: 4000 });
    await draw();

    const width = grnColumn();
    expectLineMatches(A, width);
    expectLineMatches(B, width);
    expect(headingNames()).toEqual(['Dispatch', 'Item', 'GRN/Received', 'Kg each', 'Bags']);
    expect(textsIn(lineNode(B))).toEqual(['Fictional Potatoes', '0158', '-', '4,000', '—', '100']);
    // The received column is as wide on the line with 100 as on the one with 4,000, so the dashes line up.
    expect(flat(textOn(A, '100').props.style).minWidth).toBe(flat(textOn(B, '4,000').props.style).minWidth);
  });

  it.each([[100], [null]])('gives the item the room that a short received quantity (%s) leaves over', async (grn_qty) => {
    // The first line's own received quantity (100) holds the column for 100; a four-figure one widens it.
    const short = await widthFor({ grn_qty });
    const long = await widthFor({ grn_qty: 4000 });

    expect(short).toBeLessThan(long);
  });

  it('widens GRN/Received for a long GRN number before anything moves under the item', async () => {
    const short = await widthFor({ grn_qty: 9999 });
    mockRows = twoItems({ gr_no: '8884/21', grn_qty: 9999 });
    await draw();

    const long = grnColumn();
    expect(long).toBeGreaterThan(short);
    expectLineMatches(B, long);
    expect(headingNames()).toEqual(['Dispatch', 'Item', 'GRN/Received', 'Kg each', 'Bags']);
  });
});

describe.each(['admin', 'supervisor', 'staff'])('a %s account', (role) => {
  beforeEach(() => signIn(role));

  it('has the lines with no customer in the filter, with names and counts, and the cards at the last step', async () => {
    await draw();

    expect(view()).toEqual(LINES_OF_TWO);
    expectHeadingPinned();
    expect(screen.getByTestId('dispatch-item-lines-customer-d1', hidden)).toHaveTextContent('Fictional Orchard');
    expect(screen.getByTestId('dispatch-item-lines-customer-d2', hidden)).toHaveTextContent('Fictional Mills');
    expect(dayCounts()).toHaveLength(2);
    expect(look()).toEqual({ label: DETAILS, icon: ['chevron-double-down'], expanded: false });
    await tapStep();
    expect(look()).toEqual({ label: CARDS, icon: ['view-agenda-outline'], expanded: true });
    expect(view()).toEqual(LINES_OF_TWO);
    await tapStep();
    expect(look()).toEqual({ label: LINES, icon: ['view-list-outline'], expanded: true });
    expect(view()).toEqual(CARDS_OF_TWO);
    expect(openCards('d1', 'd2')).toEqual([true, true]);
    await tapStep();
    expect(view()).toEqual(LINES_OF_TWO);
  });

  it('shows placeholder lines on the first load', async () => {
    mockRpc.mockImplementation(() => new Promise(() => {}));
    await draw();

    expect(screen.getByTestId('dispatch-item-lines-skeleton')).toHaveProp('accessibilityState', { busy: true });
    expect(view()).toEqual({ lines: 0, cards: 0 });
  });

  it('leaves the count out beside the date while customers are chosen, and brings it back when they are taken off', async () => {
    await draw();
    expect(dayCounts()).toHaveLength(2);

    await filterBy(ORCHARD);
    expect(view()).toEqual({ lines: 1, cards: 0 });
    expect(dayHeadings()).toHaveLength(1);
    expect(dayCounts()).toHaveLength(0);

    await filterBy(ORCHARD, MILLS);
    expect(dayHeadings()).toHaveLength(2);
    expect(dayCounts()).toHaveLength(0);

    await filterBy();
    expect(dayCounts()).toHaveLength(2);
    expect(there(/^dispatch-item-lines-customer-/)).toBe(2);
  });

  it('has the lines with one customer in the filter without the name, and with two shows the names', async () => {
    await draw();
    await filterBy(ORCHARD);

    expect(view()).toEqual({ lines: 1, cards: 0 });
    expect(look().label).toBe(DETAILS);
    expect(there(/^dispatch-item-lines-customer-/)).toBe(0);

    await filterBy(ORCHARD, MILLS);

    expect(view()).toEqual(LINES_OF_TWO);
    expect(screen.getByTestId('dispatch-item-lines-customer-d2', hidden)).toHaveTextContent('Fictional Mills');
  });
});

describe('the Customer filter for a warehouse role', () => {
  beforeEach(() => signIn('staff'));

  it('does not count a name typed in the search and not tapped', async () => {
    await draw();
    const box = screen.getByPlaceholderText('Dispatch no., customer or item');

    await fireEvent(box, 'focus');
    await fireEvent.changeText(box, 'Fictional Orchard');
    await fireEvent(box, 'submitEditing');
    await settle();

    expect(mockRpc).toHaveBeenCalledWith('get_dispatch_list_with_items', expect.objectContaining({ p_filters: { search: 'Fictional Orchard' } }));
    // Still no customer chosen: the names stay above both dispatches and the count beside each date.
    expect(view()).toEqual(LINES_OF_TWO);
    expect(there(/^dispatch-item-lines-customer-/)).toBe(2);
    expect(dayCounts()).toHaveLength(2);
  });

  it("changes the names and counts with the filter's answer, not before it", async () => {
    await draw();
    let answer: () => void = () => {};
    mockRpc.mockImplementation((fn: string, args: unknown) => new Promise((resolve) => { answer = () => resolve(server(fn, args)); }));

    await filterBy(ORCHARD);
    // The old rows, under the cover until the answer, are as they were.
    expect(view()).toEqual(LINES_OF_TWO);
    expect(there(/^dispatch-item-lines-customer-/)).toBe(2);
    expect(screen.queryAllByRole('header', { name: /1 dispatch$/, ...hidden })).toHaveLength(2);

    await act(async () => answer());
    await settle();
    expect(view()).toEqual({ lines: 1, cards: 0 });
    expect(there(/^dispatch-item-lines-customer-/)).toBe(0);
    expect(dayCounts()).toHaveLength(0);
  });

  it.each([
    [0, DETAILS, LINES_OF_TWO, { lines: 1, cards: 0 }],
    [1, CARDS, LINES_OF_TWO, { lines: 1, cards: 0 }],
    [2, LINES, CARDS_OF_TWO, { lines: 0, cards: 1 }],
  ])('keeps step %s when a customer is chosen and taken off', async (taps, label, all, one) => {
    await draw();
    for (let tap = 0; tap < taps; tap++) await tapStep();
    const shownAtStep = () => {
      expect(look().label).toBe(label);
      if (taps === 2) expect(openCards('d1')).toEqual([true]);
      else expect(lineDetails(A, B)).toEqual([taps === 1, taps === 1]);
    };

    await filterBy(ORCHARD);
    expect(view()).toEqual(one);
    shownAtStep();

    await filterBy();
    expect(view()).toEqual(all);
    shownAtStep();
  });

  it.each([[1, CARDS], [2, LINES]])('keeps step %s with no customer chosen when the sort and another filter change', async (taps, label) => {
    await draw();
    for (let tap = 0; tap < taps; tap++) await tapStep();
    const kept = () => {
      expect(look().label).toBe(label);
      expect(view()).toEqual(taps === 2 ? CARDS_OF_TWO : LINES_OF_TWO);
    };

    await apply({}, { field: 'disp_no', order: 'asc' });
    kept();
    await apply({ bags: { min: 5 } });
    kept();
  });

  it('keeps the step when a second customer is added and when the sort changes', async () => {
    await draw();
    await filterBy(ORCHARD);
    await tapStep();

    await filterBy(ORCHARD, MILLS);
    expect(look().label).toBe(CARDS);
    expect(lineDetails(A, C)).toEqual([true, true]);

    await apply(chosen(ORCHARD, MILLS), { field: 'disp_no', order: 'asc' });
    expect(view()).toEqual(LINES_OF_TWO);
    expect(look().label).toBe(CARDS);
    expect(lineDetails(A, C)).toEqual([true, true]);
  });
});

describe('a change of the customers in the filter (design section 9)', () => {
  /** The list reads not yet answered, oldest first. */
  let held: { answer: () => void; refuse: () => void; drop: () => void }[] = [];
  const holdTheList = () => {
    held = [];
    mockRpc.mockImplementation((fn: string, args: unknown) => {
      if (fn !== 'get_dispatch_list_with_items') return server(fn, args);
      return new Promise((resolve, reject) => {
        held.push({
          answer: () => resolve(server(fn, args)),
          refuse: () => resolve({ data: null, error: { message: 'Fictional failure' } }),
          drop: () => reject(new TypeError('Network request failed')),
        });
      });
    });
  };
  const reply = async (index: number, how: 'answer' | 'refuse' | 'drop' = 'answer') => {
    await act(async () => held[index]![how]());
    await settle();
  };
  const pass = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
  const cover = () => screen.queryByTestId('list-rows-cover');
  const spinner = () => screen.queryByTestId('list-rows-spinner');
  /** The dispatch numbers a person can see or reach: rows under the cover are not among them. */
  const seen = () => screen.queryAllByText(/^(0412|0409)$/).map((node) => node.props.children as string).sort();

  beforeEach(async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    signIn('staff');
    await draw();
    await filterBy(ORCHARD);
    holdTheList();
  });
  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('hides the rows of the customer before at once, lines, headings and all', async () => {
    expect(seen()).toEqual(['0412']);
    expect(cover()).not.toBeOnTheScreen();

    await filterBy(MILLS);

    expect(held).toHaveLength(1);
    expect(cover()).toBeOnTheScreen();
    expect(seen()).toEqual([]);
    expect(screen.getByTestId('dispatch-item-lines-heading')).toBeOnTheScreen();
    expect(screen.queryAllByRole('header', { name: /1 dispatch$/ })).toHaveLength(0);
    // No hint, and no spinner yet.
    expect(textsIn(screen.getByTestId('list-rows-cover'))).toEqual([]);
    expect(spinner()).not.toBeOnTheScreen();

    await reply(0);

    expect(cover()).not.toBeOnTheScreen();
    expect(seen()).toEqual(['0409']);
  });

  it('hides them too when a second customer is added and when the last is taken off', async () => {
    await filterBy(ORCHARD, MILLS);
    expect(seen()).toEqual([]);
    await reply(0);
    expect(seen()).toEqual(['0409', '0412']);

    await filterBy();
    expect(cover()).toBeOnTheScreen();
    expect(seen()).toEqual([]);
    await reply(1);
    expect(cover()).not.toBeOnTheScreen();
    expect(view()).toEqual(LINES_OF_TWO);
  });

  it('shows the spinner after 0.3 second, read as loading, and no placeholder rows however long it takes', async () => {
    await filterBy(MILLS);

    await pass(299);
    expect(spinner()).not.toBeOnTheScreen();
    await pass(1);
    expect(spinner()).toBeOnTheScreen();
    expect(spinner()).toHaveProp('accessibilityLabel', t('components.skeleton.loadingList'));
    expect(spinner()).toHaveProp('accessibilityState', { busy: true });

    await pass(5000);
    expect(spinner()).toBeOnTheScreen();
    expect(screen.queryByTestId('dispatch-item-lines-skeleton', hidden)).not.toBeOnTheScreen();

    await reply(0);
    expect(spinner()).not.toBeOnTheScreen();
    expect(cover()).not.toBeOnTheScreen();
  });

  it('shows no spinner for a quick answer, and counts 0.3 second anew at the next change', async () => {
    await filterBy(MILLS);
    await pass(200);
    await reply(0);
    await pass(1000);
    expect(spinner()).not.toBeOnTheScreen();
    expect(seen()).toEqual(['0409']);

    await filterBy(ORCHARD);
    await pass(299);
    expect(spinner()).not.toBeOnTheScreen();
    await pass(1);
    expect(spinner()).toBeOnTheScreen();
    await reply(1);

    // And after a spinner was shown, the next change starts without one.
    await filterBy(MILLS);
    expect(spinner()).not.toBeOnTheScreen();
  });

  it('keeps the cover and spinner through a second change and shows only the last answer', async () => {
    await filterBy(MILLS);
    await pass(300);
    await filterBy(ORCHARD, MILLS);

    expect(spinner()).toBeOnTheScreen();
    expect(seen()).toEqual([]);

    await reply(0);
    expect(cover()).toBeOnTheScreen();
    expect(spinner()).toBeOnTheScreen();
    expect(seen()).toEqual([]);

    await reply(1);
    expect(cover()).not.toBeOnTheScreen();
    expect(seen()).toEqual(['0409', '0412']);
  });

  it('drops an earlier answer that arrives after the last one', async () => {
    await filterBy(MILLS);
    await filterBy(ORCHARD, MILLS);

    await reply(1);
    expect(seen()).toEqual(['0409', '0412']);
    await reply(0);
    expect(cover()).not.toBeOnTheScreen();
    expect(seen()).toEqual(['0409', '0412']);
  });

  it('uncovers the rows when the customer before is chosen again before the answer', async () => {
    await filterBy(MILLS);
    await pass(300);
    await filterBy(ORCHARD);

    expect(cover()).not.toBeOnTheScreen();
    expect(seen()).toEqual(['0412']);
    await reply(0);
    await reply(1);
    expect(cover()).not.toBeOnTheScreen();
    expect(seen()).toEqual(['0412']);
  });

  it('gives way to "no match" for a customer with no dispatch', async () => {
    mockRows = [D1];
    await filterBy(MILLS);
    await pass(300);
    await reply(0);

    expect(cover()).not.toBeOnTheScreen();
    expect(spinner()).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /clear/i })).toBeOnTheScreen();
    expect(seen()).toEqual([]);

    // And from "no match" back to a customer with rows.
    await filterBy(ORCHARD);
    await reply(1);
    expect(cover()).not.toBeOnTheScreen();
    expect(seen()).toEqual(['0412']);
  });

  it.each([['the server refuses', 'refuse'], ['the network is down', 'drop']] as const)('gives way to the error state when %s', async (_why, how) => {
    await filterBy(MILLS);
    await pass(300);
    await reply(0, how);
    await pass(5000);
    await settle();

    expect(screen.getByText(t('lists.dispatch.loadFailedTitle'))).toBeOnTheScreen();
    expect(cover()).not.toBeOnTheScreen();
    expect(spinner()).not.toBeOnTheScreen();
    expect(seen()).toEqual([]);
  });

  it('uncovers the new rows after 0.1 second when the list never reports them placed', async () => {
    mockReportsPlaced = false;
    await filterBy(MILLS);
    await pass(300);
    await reply(0);

    // The rows of the answer are in, and held until placed.
    expect(cover()).toBeOnTheScreen();
    expect(spinner()).toBeOnTheScreen();
    await pass(100);
    expect(cover()).not.toBeOnTheScreen();
    expect(spinner()).not.toBeOnTheScreen();
    expect(seen()).toEqual(['0409']);
  });

  it('uncovers when the other customer is answered with the very same rows', async () => {
    mockReportsPlaced = false;
    mockRpc.mockImplementation(async (fn: string, args: unknown) => server(fn, fn === 'get_dispatch_list_with_items' ? { p_page: 1 } : args));
    mockRows = [D1];

    await filterBy(MILLS);
    await pass(100);

    expect(cover()).not.toBeOnTheScreen();
    expect(seen()).toEqual(['0412']);
  });

  it('keeps the one heading row, outside the list and the cover, through a change and after its answer', async () => {
    expectHeadingPinned();

    await filterBy(MILLS);
    await pass(300);

    expectHeadingPinned();
    expect(within(screen.getByTestId('list-rows-cover')).queryByTestId('dispatch-item-lines-heading', hidden)).not.toBeOnTheScreen();

    await reply(0);
    expect(cover()).not.toBeOnTheScreen();
    expectHeadingPinned();
  });

  it('greys, and does not cover, for a change of sort alone', async () => {
    await apply(chosen(ORCHARD), { field: 'disp_no', order: 'asc' });
    await pass(2000);

    expect(held).toHaveLength(1);
    expect(cover()).not.toBeOnTheScreen();
    expect(spinner()).not.toBeOnTheScreen();
    expect(seen()).toEqual(['0412']);
  });
});

describe('the heading row under the header (design section 13)', () => {
  it('is there once in both lines steps, outside the scrolling list, and not with the cards', async () => {
    await draw();
    expectHeadingPinned();

    await tapStep();
    expect(view()).toEqual({ lines: 1, cards: 0 });
    expectHeadingPinned();

    await tapStep();
    expect(view()).toEqual({ lines: 0, cards: 1 });
    expect(screen.queryByTestId(HEADING, hidden)).not.toBeOnTheScreen();

    await tapStep();
    expectHeadingPinned();
  });

  it('stands in from the sides exactly as the lines do, its columns too', async () => {
    mockRows = [D1];
    await draw();
    const head = screen.getByTestId(HEADING);

    for (const rowId of [A, B]) {
      expect(sideInsets(lineNode(rowId))).toEqual(sideInsets(head));
      expect(sidePadding(screen.getByTestId(`dispatch-item-line-toggle-${rowId}`, hidden))).toEqual(sidePadding(head));
    }
  });

  it('goes from edge to edge with the lines, the customer name and the dividers (design section 15)', async () => {
    signIn('customer', [ORCHARD, MILLS]);
    await draw();
    const edge = { left: 0, right: 0 };

    expect(sideInsets(screen.getByTestId(HEADING))).toEqual(edge);
    for (const id of ['d1', 'd2']) expect(sideInsets(screen.getByTestId(`dispatch-item-lines-${id}`, hidden))).toEqual(edge);
    for (const rowId of [A, B, C]) expect(sideInsets(lineNode(rowId))).toEqual(edge);
    // The text stays off the screen's edge.
    expect(sidePadding(screen.getByTestId(`dispatch-item-line-toggle-${A}`, hidden))).toEqual({ left: space.md, right: space.md });
  });

  it('has its first-load lines from edge to edge too', async () => {
    mockRpc.mockImplementation(() => new Promise(() => {}));
    await draw();

    expect(sideInsets(screen.getByTestId('dispatch-item-lines-skeleton'))).toEqual({ left: 0, right: 0 });
  });

  it('is not there on the first load, over the placeholder lines', async () => {
    mockRpc.mockImplementation(() => new Promise(() => {}));
    await draw();

    expect(screen.getByTestId('dispatch-item-lines-skeleton')).toBeOnTheScreen();
    expect(screen.queryByTestId(HEADING, hidden)).not.toBeOnTheScreen();
  });

  it('is not there with no rows', async () => {
    mockRows = [];
    await draw();

    expect(view()).toEqual({ lines: 0, cards: 0 });
    expect(screen.queryByTestId(HEADING, hidden)).not.toBeOnTheScreen();
  });

  it('is not there when the list could not be loaded', async () => {
    mockRpc.mockImplementation(async () => ({ data: null, error: { message: 'Fictional failure' } }));
    await draw();

    expect(screen.getByText(t('lists.dispatch.loadFailedTitle'))).toBeOnTheScreen();
    expect(screen.queryByTestId(HEADING, hidden)).not.toBeOnTheScreen();
  });
});

describe('the toggle in the one-line view', () => {
  beforeEach(() => {
    signIn('customer', [ORCHARD, MILLS]);
    // Every line has something to open: a rack.
    mockRows = [
      dispatchOf('d1', '0412', [{ ...RICE, rack: 'R1' }, { ...POTATO, rack: 'R2' }]),
      { ...D2, items: [{ ...WHEAT, rack: 'R3' }] },
    ];
  });

  it('goes lines, lines with details, cards open with their items, and lines again, each step naming the next tap', async () => {
    await draw();
    expect(look()).toEqual({ label: DETAILS, icon: ['chevron-double-down'], expanded: false });
    expect(lineDetails(A, B, C)).toEqual([false, false, false]);

    await tapStep();
    expect(look()).toEqual({ label: CARDS, icon: ['view-agenda-outline'], expanded: true });
    expect(view()).toEqual(LINES_OF_TWO);
    expect(lineDetails(A, B, C)).toEqual([true, true, true]);

    await tapStep();
    expect(look()).toEqual({ label: LINES, icon: ['view-list-outline'], expanded: true });
    expect(view()).toEqual(CARDS_OF_TWO);
    expect(screen.queryByTestId('dispatch-item-lines-heading')).not.toBeOnTheScreen();
    expect(openCards('d1', 'd2')).toEqual([true, true]);
    expect(there(/^dispatch-line-sub-/)).toBe(0);

    await tapStep();
    expect(look()).toEqual({ label: DETAILS, icon: ['chevron-double-down'], expanded: false });
    expect(view()).toEqual(LINES_OF_TWO);
    expect(lineDetails(A, B, C)).toEqual([false, false, false]);
  });

  it('clears on the next tap what was opened or closed by hand', async () => {
    await draw();
    await userEvent.press(screen.getByText('Fictional Rice'));
    expect(lineDetails(A, B)).toEqual([true, false]);
    await tapStep();
    expect(lineDetails(A, B, C)).toEqual([true, true, true]);

    await userEvent.press(screen.getByText('Fictional Wheat'));
    expect(lineDetails(A, B, C)).toEqual([true, true, false]);
    await tapStep();
    expect(openCards('d1', 'd2')).toEqual([true, true]);

    await userEvent.press(screen.getByTestId('dispatch-card-toggle-d2'));
    await tapStep();
    expect(lineDetails(A, B, C)).toEqual([false, false, false]);
    await tapStep();
    await tapStep();
    expect(openCards('d1', 'd2')).toEqual([true, true]);
  });

  it('offers Print on the cards of the last step only', async () => {
    signIn('staff');
    await draw();
    await filterBy(ORCHARD);
    const printing = () => screen.queryAllByRole('button', { name: /^Print/, ...hidden }).length;
    const cardActions = () => screen.root!.queryAll((node) => ((node.props.accessibilityActions ?? []) as { name: string }[]).some((a) => a.name === 'print')).length;

    expect([printing(), cardActions()]).toEqual([0, 0]);
    await tapStep();
    expect([printing(), cardActions()]).toEqual([0, 0]);
    await tapStep();
    expect(cardActions()).toBeGreaterThan(0);
  });

  it.each([[0], [1]])('a dispatch sent again on the next page is drawn once, and new ones follow step %s', async (taps) => {
    signIn('staff');
    const later = dispatchOf('d3', '0400', [item('d', 'Fictional Jeera', { rack: 'R9' })]);
    // The first read of the filtered list says there is a second page; the next one sends the first dispatch again.
    let filtered = 0;
    mockRpc.mockImplementation(async (fn: string, args: unknown) => {
      if (fn !== 'get_dispatch_list_with_items' || !(args as ListArgs).p_filters?.customer_ids) return server(fn, args);
      const first = ++filtered === 1;
      return { data: { success: true, message: '', data: { dispatches: first ? [D1] : [D1, later], pagination: { total_count: 2, current_page: first ? 1 : 2, total_pages: 2 } } }, error: null };
    });
    await draw();
    await filterBy(ORCHARD);
    for (let tap = 0; tap < taps; tap++) await tapStep();

    await act(async () => { await list().props.onEndReached(); });
    await settle();

    expect(view()).toEqual({ lines: 2, cards: 0 });
    expect(screen.getAllByText('0412', hidden)).toHaveLength(1);
    expect(lineDetails('d3-item-d-0')).toEqual([taps === 1]);
  });
});

describe('a name cut on its line (design section 15)', () => {
  const LONG = 'Fictional Premium Long Grain Basmati Rice of the Second Harvest';
  const fullName = (rowId: string) => screen.queryByTestId(`dispatch-item-line-name-${rowId}`, hidden);
  /** A long and a short name, with nothing else to open: no rack or mark, and no GRN to go to. */
  beforeEach(() => {
    signIn('customer', [ORCHARD]);
    mockRows = [dispatchOf('d1', '0412', [
      item('a', LONG, { can_open_grn: false }),
      item('b', 'Fictional Rice', { can_open_grn: false }),
    ])];
  });

  it('makes a line with nothing else to show open, with the name in full', async () => {
    await draw();
    expect(actionsOf(A)).toEqual(['Open dispatch 0412']);

    await measureNames(LONG);

    expect(actionsOf(A)).toEqual(['Open dispatch 0412', 'Show more']);
    expect(iconsIn(lineNode(A))).toContain('chevron-down');
    await userEvent.press(screen.getByTestId(`dispatch-item-line-toggle-${A}`));
    expect(lineDetails(A)).toEqual([true]);
    expect(textsIn(screen.getByTestId(`dispatch-item-line-sub-${A}`, hidden))).toEqual([LONG]);
    // A screen reader hears the name once, from the line's own label.
    expect(spoken(A).split(LONG)).toHaveLength(2);
  });

  it('adds no name line and nothing to open for a name that fits', async () => {
    await draw();
    await measureNames(LONG);

    expect(actionsOf(B)).toEqual(['Open dispatch 0412']);
    expect(iconsIn(lineNode(B))).not.toContain('chevron-down');
    await userEvent.press(screen.getByText('Fictional Rice'));
    expect(lineDetails(B)).toEqual([false]);
    expect(fullName(B)).not.toBeOnTheScreen();
  });

  it('adds no name line to the other details of a name that fits', async () => {
    mockRows = [dispatchOf('d1', '0412', [item('a', 'Fictional Rice', { rack: 'R4', can_open_grn: false })])];
    await draw();
    await userEvent.press(screen.getByText('Fictional Rice'));

    expect(textsIn(screen.getByTestId(`dispatch-item-line-sub-${A}`, hidden))).toEqual(['R4']);
    expect(fullName(A)).not.toBeOnTheScreen();
  });

  it('gives the name in full above the other details, for the cut line only when all are open', async () => {
    mockRows = [dispatchOf('d1', '0412', [item('a', LONG, { rack: 'R4' }), item('b', 'Fictional Rice', { rack: 'R5' })])];
    await draw();
    await measureNames(LONG);
    await tapStep();

    expect(textsIn(screen.getByTestId(`dispatch-item-line-sub-${A}`, hidden))).toEqual([LONG, 'R4', 'View']);
    expect(textsIn(screen.getByTestId('dispatch-item-line-sub-d1-item-b-1', hidden))).toEqual(['R5', 'View']);
  });

  it('gives the name in the details while the line has not been measured', async () => {
    mockRows = [dispatchOf('d1', '0412', [item('a', 'Fictional Rice', { rack: 'R4' })])];
    await drawUnmeasured();
    await userEvent.press(screen.getByTestId(`dispatch-item-line-toggle-${A}`));

    expect(fullName(A)).toHaveTextContent('Fictional Rice');
  });

  it('has the name in full on the line at large text, and none in the details', async () => {
    mockFontScale = 2;
    mockRows = [dispatchOf('d1', '0412', [item('a', LONG, { rack: 'R4' })])];
    await drawUnmeasured();

    expect(measures()).toHaveLength(0);
    expect(screen.getByText(LONG).props.numberOfLines).toBeUndefined();
    await userEvent.press(screen.getByText(LONG));
    expect(lineDetails(A)).toEqual([true]);
    expect(fullName(A)).not.toBeOnTheScreen();
  });

  it('lays the measured copy out unseen, with no line limit', async () => {
    await drawUnmeasured();
    const [copy] = measures();
    const box = copy!.parent!;

    expect(copy!.props.numberOfLines).toBeUndefined();
    expect(box).toHaveStyle({ opacity: 0, position: 'absolute' });
    expect(box).toHaveProp('accessibilityElementsHidden', true);
    expect(box).toHaveProp('importantForAccessibility', 'no-hide-descendants');
  });
});

describe('order, size and language', () => {
  beforeEach(() => signIn('customer', [ORCHARD, MILLS]));

  /** The dispatch numbers and day headings, top to bottom. */
  const order = () => screen.getAllByText(/^(0412|0409)$/, hidden).map((node) => node.props.children);

  it('keeps the day headings when sorted by date, and has none sorted by number, under one heading row', async () => {
    await draw();
    expect(screen.getAllByRole('header', { name: /dispatch/i })).not.toHaveLength(0);
    // The customer view's day heading is the date alone, with no count shown or spoken (design section 10).
    expect(screen.getAllByRole('header', { name: /^\d\d\/\d\d\/\d\d$/ })).toHaveLength(2);
    expect(screen.queryAllByRole('header', { name: /1 dispatch$/ })).toHaveLength(0);
    expect(screen.queryAllByText('1', hidden)).toHaveLength(0);
    expect(there('dispatch-item-lines-heading')).toBe(1);

    await apply({}, { field: 'disp_no', order: 'asc' });

    expect(screen.queryAllByRole('header', { name: /^\d\d\/\d\d\/\d\d$/ })).toHaveLength(0);
    expect(order()).toEqual(['0409', '0412']);
    expect(there('dispatch-item-lines-heading')).toBe(1);
  });

  it.each([
    [2, ['Item', 'GRN/Received', 'Bags'], ['0412', 'Fictional Rice', '50 kg each', '0161', '-', '100', '20']],
    [3, ['Item', 'Bags'], ['0412', 'Fictional Rice', '50 kg each', 'GRN 0161', ' - 100', '20']],
  ])('at font scale %s moves the number above and Kg each, then the GRN, under the item, the quantity last', async (scale, names, texts) => {
    mockFontScale = scale;
    mockRows = [D1];
    signIn('customer', [ORCHARD]);
    await draw();

    expect(headingNames()).toEqual(names);
    expect(textsIn(lineNode(A))).toEqual(texts);
  });

  it('cuts a long item name on a closed line and shows it in full when open', async () => {
    const long = 'Fictional Premium Long Grain Basmati Rice of the Second Harvest';
    mockRows = [dispatchOf('d1', '0412', [item('a', long)])];
    await draw();
    await measureNames(long);
    const onLine = () => within(screen.getByTestId(`dispatch-item-line-toggle-${A}`)).getByText(long);

    expect(onLine()).toHaveProp('numberOfLines', 1);
    await userEvent.press(onLine());
    // The line itself stays one line; the whole name is in the opened details (design section 15).
    expect(onLine()).toHaveProp('numberOfLines', 1);
    const full = screen.getByTestId(`dispatch-item-line-name-${A}`);
    expect(full).toHaveTextContent(long);
    expect(full.props.numberOfLines).toBeUndefined();
  });

  it('reads the columns and the steps in Gujarati, identifiers in 0-9', async () => {
    setLanguage('gu');
    mockRows = [D1];
    await draw();

    expect(headingNames()).toEqual([t('common.dispatch'), t('common.item'), t('lists.card.colGrnReceived'), t('lists.card.colKgEach'), 'નંગ']);
    expect(textsIn(lineNode(A))).toEqual(['0412', 'Fictional Rice', '0161', '-', '૧૦૦', '૫૦', '૨૦']);
    await userEvent.press(screen.getByRole('button', { name: 'બધી જાવકની આઇટમની વિગતો ખોલો' }));
    await userEvent.press(screen.getByRole('button', { name: 'જાવક કાર્ડમાં બતાવો' }));
    expect(screen.getByRole('button', { name: 'દરેક આઇટમ એક લીટીમાં બતાવો' })).toBeOnTheScreen();
  });
});

describe('the total of a dispatch (design section 16)', () => {
  const totalNode = (id: string) => screen.queryByTestId(`dispatch-item-lines-total-${id}`, hidden);
  const totalTexts = (id: string) => textsIn(screen.getByTestId(`dispatch-item-lines-total-${id}`, hidden));
  const totalSpoken = (id: string) =>
    (screen.getByTestId(`dispatch-item-lines-total-${id}`, hidden).props.accessibilityLabel as string).replace(/\u00a0/g, ' ');
  /** The lines of a dispatch and what stands with them, top to bottom. */
  const rows = (id: string) =>
    screen
      .getByTestId(`dispatch-item-lines-${id}`, hidden)
      .queryAll((node) => new RegExp(`^dispatch-item-line-${id}-item-[a-z]-\\d$|^dispatch-item-lines-(total|unsent)-${id}$`).test(String(node.props.testID ?? '')))
      .map((node) => node.props.testID as string);
  const LINE_A = `dispatch-item-line-${A}`;
  const LINE_B = `dispatch-item-line-${B}`;

  it('stands under the last line of a dispatch of two lines, with their sum, and not under one of a single line', async () => {
    signIn('customer', [ORCHARD, MILLS]);
    await draw();

    expect(totalTexts('d1')).toEqual(['Total bags','120']);
    expect(rows('d1')).toEqual([LINE_A, LINE_B, 'dispatch-item-lines-total-d1']);
    expect(totalNode('d2')).not.toBeOnTheScreen();
    expect(screen.getAllByText(/^Total/, hidden)).toHaveLength(1);
  });

  it('is not there for a dispatch with no items', async () => {
    mockRows = [dispatchOf('d1', '0412', [])];
    await draw();

    expect(totalNode('d1')).not.toBeOnTheScreen();
    expect(screen.queryByText(/^Total/, hidden)).not.toBeOnTheScreen();
  });

  it.each([
    [[20, 100, 45], '165'],
    [[6000, 4000], '10,000'],
    [[60000, 39999, 1], '1,00,000'],
  ])('adds the quantities %j to %s', async (quantities, sum) => {
    mockRows = [dispatchOf('d1', '0412', quantities.map((disp_qty, i) => item('abc'[i]!, `Fictional Item ${i}`, { disp_qty })))];
    await draw();

    expect(totalTexts('d1')).toEqual(['Total bags',sum]);
  });

  it('is one stop for a screen reader, with the dispatch and the packing word, and no control', async () => {
    await draw();
    const total = screen.getByTestId('dispatch-item-lines-total-d1', hidden);

    expect(total).toHaveProp('accessible', true);
    expect(totalSpoken('d1')).toBe('Dispatch 0412, Total, 120 bags');
    expect(within(total).queryByRole('button', hidden)).not.toBeOnTheScreen();
    expect(total.props.accessibilityActions).toBeUndefined();

    await userEvent.press(within(total).getByText('120'));

    expect(router.push).not.toHaveBeenCalled();
    expect(lineDetails(A, B)).toEqual([false, false]);
  });

  it('speaks lines counted in different things as units', async () => {
    mockRows = [dispatchOf('d1', '0412', [RICE, { ...POTATO, packaging: 'Box' }])];
    await draw();

    expect(totalSpoken('d1')).toBe('Dispatch 0412, Total, 120 units');
    // Mixed packing: the word on the strip is "Total" alone (WH-679).
    expect(textsIn(screen.getByTestId('dispatch-item-lines-total-d1', hidden))).toEqual(['Total', '120']);
  });

  it('stays in the details step, under an opened last line, and leaves with the cards', async () => {
    mockRows = [dispatchOf('d1', '0412', [{ ...RICE, rack: 'R1' }, { ...POTATO, rack: 'R2' }])];
    await draw();

    await tapStep();
    expect(lineDetails(A, B)).toEqual([true, true]);
    expect(rows('d1')).toEqual([LINE_A, LINE_B, 'dispatch-item-lines-total-d1']);
    expect(totalTexts('d1')).toEqual(['Total bags','120']);

    await tapStep();
    expect(view()).toEqual({ lines: 0, cards: 1 });
    expect(totalNode('d1')).not.toBeOnTheScreen();

    await tapStep();
    expect(totalTexts('d1')).toEqual(['Total bags','120']);
  });

  it('comes before the note of a change not sent', async () => {
    mockUnsentChanged = 'd1';
    await draw();

    expect(rows('d1')).toEqual([LINE_A, LINE_B, 'dispatch-item-lines-total-d1', 'dispatch-item-lines-unsent-d1']);
  });

  it('adds only the lines shown when an Items filter leaves some of them out', async () => {
    signIn('staff');
    const three = [RICE, POTATO, item('d', 'Fictional Jeera', { disp_qty: 7 })];
    mockRows = [dispatchOf('d1', '0412', three)];
    await draw();
    await filterBy(ORCHARD);
    expect(totalTexts('d1')).toEqual(['Total bags','127']);

    // The server answers an Items filter with the matching lines: two of the three, then one.
    const items = [{ id: 'item-a', label: 'Fictional Rice' }];
    mockRows = [dispatchOf('d1', '0412', [RICE, three[2]!])];
    await apply({ ...chosen(ORCHARD), items });

    expect(mockRpc).toHaveBeenLastCalledWith('get_dispatch_list_with_items', expect.objectContaining({ p_filters: expect.objectContaining({ item_ids: ['item-a'] }) }));
    expect(totalTexts('d1')).toEqual(['Total bags','27']);

    mockRows = [dispatchOf('d1', '0412', [RICE])];
    await apply({ ...chosen(ORCHARD), items: [...items, { id: 'item-z', label: 'Fictional Salt' }] });

    expect(there(`dispatch-item-line-${A}`)).toBe(1);
    expect(totalNode('d1')).not.toBeOnTheScreen();
  });

  it('gives each dispatch of a later page its own total, and counts one sent again once', async () => {
    signIn('staff');
    const later = dispatchOf('d3', '0400', [item('d', 'Fictional Jeera', { disp_qty: 3 }), item('e', 'Fictional Salt', { disp_qty: 4 })]);
    let filtered = 0;
    mockRpc.mockImplementation(async (fn: string, args: unknown) => {
      if (fn !== 'get_dispatch_list_with_items' || !(args as ListArgs).p_filters?.customer_ids) return server(fn, args);
      const first = ++filtered === 1;
      return { data: { success: true, message: '', data: { dispatches: first ? [D1] : [D1, later], pagination: { total_count: 2, current_page: first ? 1 : 2, total_pages: 2 } } }, error: null };
    });
    await draw();
    await filterBy(ORCHARD);

    await act(async () => { await list().props.onEndReached(); });
    await settle();

    expect(totalTexts('d1')).toEqual(['Total bags','120']);
    expect(totalTexts('d3')).toEqual(['Total bags','7']);
    expect(screen.getAllByText('Total bags', hidden)).toHaveLength(2);
  });

  // Design section 28: the total is a larger number on a full-width grey strip.
  it('puts the number at the end of the row, under the quantities, larger than them, on the grey strip', async () => {
    await draw();
    const total = screen.getByTestId('dispatch-item-lines-total-d1', hidden);
    const line = screen.getByTestId(`dispatch-item-line-toggle-${A}`, hidden);

    expect(sideInsets(total)).toEqual(sideInsets(line));
    expect(sidePadding(total).right).toBe(sidePadding(line).right);
    expect(total).toHaveStyle({ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' });
    const number = within(total).getByText('120');
    const quantity = within(line).getByText('20');
    const look = (node: Host) => StyleSheet.flatten(node.props.style) as Record<string, unknown>;
    const tokens = getTokens('orange', 'light');
    expect(total).toHaveStyle({ backgroundColor: tokens.table.insetFill, paddingVertical: space.sm });
    expect(look(total).borderTopWidth).toBeUndefined();
    expect(look(number)).toMatchObject({ ...typography.headline, color: tokens.text.primary, fontVariant: ['tabular-nums'] });
    expect(look(number).fontSize).toBeGreaterThan(look(quantity).fontSize as number);
    expect(look(quantity).fontWeight).toBe('600');
  });

  it('widens the quantity column for a total longer than every quantity', async () => {
    const big = [item('a', 'Fictional Rice', { disp_qty: 60000 }), item('b', 'Fictional Potatoes', { disp_qty: 60000 })];
    const columnWidth = () => (StyleSheet.flatten(heading().at(-1)!.props.style) as { width: number }).width;
    mockRows = [dispatchOf('d1', '0412', [big[0]!]), dispatchOf('d2', '0409', [big[1]!])];
    await draw();
    const without = columnWidth();
    await screen.unmount();

    advanceSessionGeneration();
    signIn('customer', [ORCHARD]);
    mockRows = [dispatchOf('d1', '0412', big)];
    await draw();

    expect(totalTexts('d1')).toEqual(['Total bags','1,20,000']);
    expect(columnWidth()).toBeGreaterThan(without);
    expect(StyleSheet.flatten(within(lineNode(A)).getByText('60,000').props.style)).toMatchObject({ width: columnWidth() });
  });

  it('keeps the word and the whole number at large text', async () => {
    mockFontScale = 3;
    await draw();

    expect(totalTexts('d1')).toEqual(['Total bags','120']);
    expect(within(screen.getByTestId('dispatch-item-lines-total-d1', hidden)).getByText('120').props.numberOfLines).toBeUndefined();
  });

  it('is written and spoken in Gujarati, with Gujarati digits', async () => {
    setLanguage('gu');
    await draw();

    expect(t('common.total')).not.toBe('Total');
    // "Total" and the packing word, both Gujarati (WH-679).
    const strip = t('lists.dispatch.totalUnit', { unit: packNoun('Bag') });
    expect(strip).toMatch(/^[\u0A80-\u0AFF]+ [\u0A80-\u0AFF]+$/);
    expect(totalTexts('d1')).toEqual([strip, '૧૨૦']);
    expect(totalSpoken('d1')).toContain(`${t('common.total')}, ૧૨૦ `);
    expect(totalSpoken('d1')).toContain('0412');
  });
});

const nameNode = (id: string) => screen.getByTestId(`dispatch-item-lines-customer-${id}`, hidden);
const dateNode = (id: string) => screen.queryByTestId(`dispatch-item-lines-${id}-date`, hidden);
const DATES = /^dispatch-item-lines-d\d-date$/;
const styleOf = (node: Host) => (StyleSheet.flatten(node.props.style) ?? {}) as Record<string, unknown>;
/** What the customer's name stands in: the band. */
const bandOf = (id: string) => nameNode(id).parent!;
const byNumberSort = () => apply({}, { field: 'disp_no', order: 'asc' });

describe("the customer's name on a band (design section 19)", () => {
  beforeEach(() => signIn('staff'));

  it.each([
    ['light', 'orange'],
    ['dark', 'orange'],
    ['light', 'sample-teal'],
  ] as const)('stands the name on the group fill colour, edge to edge, in semibold (%s, %s)', async (preference, brand) => {
    mockTheme = { preference, brand };
    mockStore = makeStore();
    const tokens = getTokens(brand, preference);
    await draw();

    for (const id of ['d1', 'd2']) {
      expect(styleOf(bandOf(id))).toMatchObject({ backgroundColor: tokens.table.groupFill, paddingHorizontal: space.md, paddingVertical: space.xs });
      expect(styleOf(bandOf(id)).borderRadius).toBeUndefined();
      expect(sideInsets(bandOf(id))).toEqual({ left: 0, right: 0 });
      expect(styleOf(nameNode(id))).toMatchObject({ ...typography.subhead, fontWeight: fontWeight.semibold, color: tokens.text.primary });
      expect(nameNode(id).props.numberOfLines).toBeUndefined();
    }
  });

  it('is no control and has no icon: a tap on the name does nothing', async () => {
    await draw();

    expect(iconsIn(bandOf('d1'))).toEqual([]);
    expect(screen.queryByRole('button', { name: /Fictional Orchard/, ...hidden })).not.toBeOnTheScreen();
    await userEvent.press(nameNode('d1'));
    expect(router.push).not.toHaveBeenCalled();
    expect(view()).toEqual(LINES_OF_TWO);
    expect(look().label).toBe(DETAILS);
  });

  it('is there for a customer account with several customers, and not for one with a single customer', async () => {
    signIn('customer', [ORCHARD, MILLS]);
    await draw();
    expect(styleOf(bandOf('d1')).backgroundColor).toBe(getTokens('orange', 'light').table.groupFill);
    await screen.unmount();

    advanceSessionGeneration();
    signIn('customer', [ORCHARD]);
    mockRows = [D1];
    await draw();
    expect(view()).toEqual({ lines: 1, cards: 0 });
    expect(there(/^dispatch-item-lines-customer-/)).toBe(0);
    expect(dateNode('d1')).not.toBeOnTheScreen();
  });

  it('has the name alone, with no date and no stop of its own, when sorted by date', async () => {
    await draw();

    expect(there(DATES)).toBe(0);
    expect(textsIn(bandOf('d1'))).toEqual(['Fictional Orchard']);
    expect(bandOf('d1').props.accessible).toBe(false);
    expect(bandOf('d1').props.accessibilityLabel).toBeUndefined();
  });
});

describe('the date of a dispatch when sorted by number (design section 20)', () => {
  beforeEach(() => signIn('staff'));

  it('stands on the band at the right of the name, spoken with it as one stop', async () => {
    await draw();
    await byNumberSort();
    const tokens = getTokens('orange', 'light');

    for (const [id, name, date, spokenDate] of [
      ['d1', 'Fictional Orchard', '1 Oct 26', '1 Oct 2026'],
      ['d2', 'Fictional Mills', '28 Sep 26', '28 Sep 2026'],
    ] as const) {
      expect(textsIn(bandOf(id))).toEqual([name, date]);
      expect(dateNode(id)!.parent).toBe(bandOf(id));
      expect(styleOf(bandOf(id))).toMatchObject({ flexDirection: 'row', backgroundColor: tokens.table.groupFill });
      // The name takes the width the date leaves; the date is never cut.
      expect(styleOf(nameNode(id))).toMatchObject({ flex: 1, minWidth: 0 });
      expect(dateNode(id)!.props.numberOfLines).toBeUndefined();
      expect(styleOf(dateNode(id)!)).toMatchObject({ ...typography.footnote, color: tokens.text.primary, fontVariant: ['tabular-nums'] });
      expect(bandOf(id)).toHaveProp('accessible', true);
      expect(bandOf(id)).toHaveProp('accessibilityLabel', `${name}, ${spokenDate}`);
    }
  });

  it.each([
    ['one customer chosen in the filter', 'staff', [] as string[], [ORCHARD]],
    ['a customer account with one customer', 'customer', [ORCHARD], [] as string[]],
  ])('stands alone at the left, with no band, for %s', async (_who, role, linked, filtered) => {
    signIn(role, linked);
    mockRows = [D1];
    await draw();
    await apply(chosen(...filtered), { field: 'disp_no', order: 'asc' });
    const tokens = getTokens('orange', 'light');
    const date = dateNode('d1')!;

    expect(there(/^dispatch-item-lines-customer-/)).toBe(0);
    expect(date).toHaveTextContent('1 Oct 26');
    expect(date).toHaveProp('accessibilityLabel', '1 Oct 2026');
    expect(styleOf(date)).toMatchObject({ ...typography.footnote, color: tokens.text.secondary, paddingHorizontal: space.md, paddingTop: space.sm, fontVariant: ['tabular-nums'] });
    expect(styleOf(date).textAlign).toBeUndefined();
    expect(styleOf(date).backgroundColor).toBeUndefined();
    expect(styleOf(date.parent!).backgroundColor).not.toBe(tokens.table.groupFill);
  });

  it('comes before the first line of its dispatch', async () => {
    await draw();
    await byNumberSort();
    const ids = screen
      .getByTestId('dispatch-item-lines-d1', hidden)
      .queryAll((node) => /^dispatch-item-lines-d1-date$|^dispatch-item-line-d1-item-[a-z]-\d$/.test(String(node.props.testID ?? '')))
      .map((node) => node.props.testID as string);

    expect(ids).toEqual(['dispatch-item-lines-d1-date', `dispatch-item-line-${A}`, `dispatch-item-line-${B}`]);
  });

  it('is there in both lines steps, not with the cards, and leaves when sorted by date again', async () => {
    await draw();
    await byNumberSort();
    expect(there(DATES)).toBe(2);
    expect(dayHeadings()).toHaveLength(0);

    await tapStep();
    expect(there(DATES)).toBe(2);

    await tapStep();
    expect(view()).toEqual(CARDS_OF_TWO);
    expect(there(DATES)).toBe(0);

    await tapStep();
    expect(there(DATES)).toBe(2);

    await apply({}, { field: 'disp_date', order: 'desc' });
    expect(there(DATES)).toBe(0);
    expect(dayHeadings()).toHaveLength(2);
  });

  it('goes under the name at large text', async () => {
    mockFontScale = 2;
    await draw();
    await byNumberSort();

    expect(textsIn(bandOf('d1'))).toEqual(['Fictional Orchard', '1 Oct 26']);
    expect(styleOf(bandOf('d1')).flexDirection).toBeUndefined();
    expect(styleOf(nameNode('d1')).flex).toBeUndefined();
    expect(bandOf('d1')).toHaveProp('accessibilityLabel', 'Fictional Orchard, 1 Oct 2026');
  });

  it('is written and spoken in Gujarati, with Gujarati digits', async () => {
    setLanguage('gu');
    await draw();
    await byNumberSort();
    const written = textsIn(bandOf('d1'))[1]!;
    const label = bandOf('d1').props.accessibilityLabel as string;

    expect(written).toBe(formatCardDate('2026-10-01'));
    expect(written).toMatch(/^૧ .+ ૨૬$/);
    expect(written).not.toMatch(/[0-9]/);
    expect(label).toBe(`Fictional Orchard, ${formatSpokenDate('2026-10-01')}`);
    expect(label).toContain('૨૦૨૬');
    expect(label).not.toMatch(/[0-9]/);
  });
});

describe('the placeholder at each step (design section 18, point 7)', () => {
  beforeEach(() => signIn('staff'));
  const isCardSkeleton = () => {
    const loading = screen.getByLabelText(t('components.skeleton.loadingList'));
    expect(screen.queryByTestId('dispatch-item-lines-skeleton', hidden)).not.toBeOnTheScreen();
    expect(loading).toHaveProp('accessibilityState', { busy: true });
    // Five placeholder cards.
    expect(loading.children).toHaveLength(5);
  };
  const isLineSkeleton = () => expect(screen.getByTestId('dispatch-item-lines-skeleton')).toBeOnTheScreen();

  it.each([
    [0, 'lines'],
    [1, 'lines'],
    [2, 'cards'],
  ])('of a new first page with no rows on screen, after %s taps, is that of the %s', async (taps, kind) => {
    await draw();
    for (let tap = 0; tap < taps; tap++) await tapStep();
    // Nothing matches a first filter; the next one is not answered yet.
    mockRows = [];
    await apply({ bags: { min: 500 } });
    mockRpc.mockImplementation(() => new Promise(() => {}));
    await apply({ bags: { min: 1 } });

    if (kind === 'cards') isCardSkeleton();
    else isLineSkeleton();
  });

  it.each([
    [0, 'lines'],
    [1, 'lines'],
    [2, 'cards'],
  ])('of a search that takes long, after %s taps, is that of the %s', async (taps, kind) => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      await draw();
      for (let tap = 0; tap < taps; tap++) await tapStep();
      mockRpc.mockImplementation(() => new Promise(() => {}));
      const box = screen.getByPlaceholderText('Dispatch no., customer or item');
      await fireEvent(box, 'focus');
      await fireEvent.changeText(box, 'Fictional Wheat');
      await fireEvent(box, 'submitEditing');
      await settle();
      await act(async () => { jest.advanceTimersByTime(1500); });

      if (kind === 'cards') isCardSkeleton();
      else isLineSkeleton();
    } finally {
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    }
  });
});

describe('status, thin lines, the gap and the matched vehicle (WH-679, design sections 26 and 27)', () => {
  const tokens = getTokens('orange', 'light');
  const group = (id: string) => screen.getByTestId(`dispatch-item-lines-${id}`, hidden);
  const statusOf = (id: string) => screen.queryByTestId(`dispatch-item-lines-${id}-status`, hidden);
  const dividersOf = (id: string) =>
    group(id).queryAll((node) => {
      const style = (StyleSheet.flatten(node.props.style) ?? {}) as Record<string, unknown>;
      return style.height === 1 && style.backgroundColor === tokens.border.divider;
    });
  const gapOf = (id: string) => screen.queryByTestId(`dispatch-item-lines-${id}-space`, hidden);
  const matched = (id: string) => screen.queryByTestId(`dispatch-item-lines-matched-${id}`, hidden);

  it('shows the status above the lines of a dispatch that is not Complete, and none above a Complete one', async () => {
    signIn('customer', [ORCHARD, MILLS]);
    // Pending is a dispatch with nothing dispatched yet; D2 is Complete.
    mockRows = [dispatchOf('d1', '0412', [{ ...RICE, disp_qty: 0 }]), D2];
    await draw();

    expect(textsIn(statusOf('d1')!)).toEqual([t('common.pending')]);
    expect(statusOf('d2')).not.toBeOnTheScreen();
    expect(screen.queryByText(t('lists.dispatch.statusComplete'), hidden)).not.toBeOnTheScreen();
  });

  it('draws a thin line between the items of one dispatch, from the item column, and none above the first or the total', async () => {
    await draw();

    const lines = dividersOf('d1');
    expect(lines).toHaveLength(1);
    const row = StyleSheet.flatten(screen.getByTestId(`dispatch-item-line-toggle-${A}`, hidden).props.style) as { paddingHorizontal: number };
    expect((StyleSheet.flatten(lines[0]!.props.style) as { marginLeft: number }).marginLeft).toBeGreaterThan(row.paddingHorizontal);

    mockRows = [dispatchOf('d1', '0412', [RICE])];
    await screen.unmount();
    advanceSessionGeneration();
    signIn('customer', [ORCHARD]);
    await draw();
    expect(dividersOf('d1')).toHaveLength(0);
  });

  it("leaves a gap above a customer's band that follows another dispatch, not under a day heading or the first", async () => {
    signIn('customer', [ORCHARD, MILLS]);
    await draw();
    // Sorted by date: each dispatch stands under its own day heading.
    expect(gapOf('d1')).not.toBeOnTheScreen();
    expect(gapOf('d2')).not.toBeOnTheScreen();

    // Sorted by number, no day headings: 0409 comes first, and 0412 follows it.
    await apply({}, { field: 'disp_no', order: 'asc' });
    expect(gapOf('d2')).not.toBeOnTheScreen();
    expect(gapOf('d1')).toHaveStyle({ height: space.sm, backgroundColor: tokens.background.base });
  });

  it('has no gap between dispatches that have no band', async () => {
    mockRows = [D1, dispatchOf('d2', '0409', [WHEAT])];
    await draw();
    await apply({}, { field: 'disp_no', order: 'asc' });

    expect(view()).toEqual(LINES_OF_TWO);
    expect(gapOf('d2')).not.toBeOnTheScreen();
  });

  it('names the vehicle above the lines when a searched word is in its number, the match bold', async () => {
    mockRows = [D1, { ...D2, registration: 'GJ05ZZ9999' }];
    await draw();
    expect(matched('d1')).not.toBeOnTheScreen();

    await apply({ search: 'ab1234' });

    expect(matched('d1')).toHaveTextContent('Matched GJ01AB1234');
    expect(matched('d1')).toHaveStyle({ ...typography.footnote, color: tokens.text.secondary });
    expect(within(matched('d1')!).getByText('AB1234', hidden)).toHaveStyle({ fontWeight: fontWeight.bold });
    expect(matched('d2')).not.toBeOnTheScreen();
  });
});
