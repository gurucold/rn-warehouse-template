/**
 * WH-673 (product/design/dispatch-list-one-line.md, sections 11 and 12): the header's thin line while a filter, sort or
 * search loads, the list kept in place when it comes back into view, and the header folding during a pull to refresh.
 * The real list, header, fold hook, filter store and dispatch service: only the server's reply to each rpc, the screen's
 * focus and the list's scroll calls are stood in. All names and numbers are fictional.
 */
import React from 'react';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { configureStore } from '@reduxjs/toolkit';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import DispatchFlashList from '@/components/lists/DispatchFlashList';
import { advanceSessionGeneration } from '@/config/sessionLifecycle';
import { forgetRecentSearches } from '@/features/filters/components/ListSearchField';
import listFilterReducer, { applyListFilters } from '@/store/slices/listFilterSlice';
import { resetFlashListWindow } from '@/tests/helpers/windowedFlashListMock';
import { t } from '@/i18n';
import { resetScreenFocus, setScreenFocused } from './focusHarness';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() }, useFocusEffect: require('./focusHarness').useFocusEffect }));
// The shared stand-in draws the rows; this one also takes the list's scroll calls and reports the rows placed.
const mockScrollTo = jest.fn();
jest.mock('@shopify/flash-list', () => {
  const { useImperativeHandle, useLayoutEffect } = jest.requireActual('react');
  const mock = require('@/tests/helpers/windowedFlashListMock');
  const FlashList = ({ ref, ...props }: { ref?: unknown; onCommitLayoutEffect?: () => void }) => {
    useImperativeHandle(ref, () => ({ scrollToOffset: mockScrollTo }), []);
    useLayoutEffect(() => {
      props.onCommitLayoutEffect?.();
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
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 392, height: 780, scale: 3, fontScale: 1 }),
}));
const makeStore = () =>
  configureStore({
    reducer: {
      listFilters: listFilterReducer,
      auth: (state: unknown = { userProfile: { id: 'profile-fictional', name: 'Asha Fictional', role: mockRole, assignedCustomers: mockLinked.map((id) => ({ id, name: `Fictional ${id}` })) } }) => state,
      theme: (state: unknown = { preference: 'light', brand: 'orange' }) => state,
    },
  });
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

const dispatchOf = (n: number, customer_id = ORCHARD, item_name = 'Fictional Rice') => ({
  id: `d${n}`,
  disp_no: String(n).padStart(4, '0'),
  disp_date: '2026-10-01',
  customer_id,
  customer_name: customer_id === ORCHARD ? 'Fictional Orchard' : 'Fictional Mills',
  registration: 'GJ01AB1234',
  items: [{
    item_id: `item-${n}`, item_name, disp_qty: 20, grn_qty: 100, grn_item_id: `lot-${n}`, grn_id: `grn-${n}`, gr_no: '0161',
    weight: 50, packaging: 'Bag', rack: 'R4', package_mark: null, grn_customer_id: customer_id,
    grn_customer_name: 'Fictional Orchard', can_open_grn: true,
  }],
});
/** `count` dispatches of one customer, newest number first. */
const many = (count: number, item_name?: string) => Array.from({ length: count }, (_, i) => dispatchOf(count - i, ORCHARD, item_name));

let mockRows: ReturnType<typeof dispatchOf>[] = [];
type ListArgs = { p_customer_id: string | null; p_filters?: { customer_ids?: string[] }; p_page: number; p_offset: number; p_limit: number };
/** The list reads, paged as the server pages them; the name lookup finds nothing. */
async function server(fn: string, args: unknown): Promise<{ data: unknown; error: null }> {
  const { p_customer_id, p_filters, p_page, p_offset, p_limit } = args as ListArgs;
  if (fn === 'get_dispatch_list_with_items') {
    const rows = mockRows.filter(row => !p_filters?.customer_ids || p_filters.customer_ids.includes(row.customer_id));
    const dispatches = rows.slice((p_page - 1) * p_limit, p_page * p_limit);
    return { data: { success: true, message: '', data: { dispatches, pagination: { total_count: rows.length, current_page: p_page, total_pages: Math.ceil(rows.length / p_limit) } } }, error: null };
  }
  if (fn === 'get_customer_dispatch_list') {
    const rows = mockRows.filter(row => row.customer_id === p_customer_id);
    const dispatches = rows.slice(p_offset, p_offset + p_limit);
    return { data: { success: true, message: '', data: { dispatches, pagination: { total_count: rows.length, has_more: p_offset + dispatches.length < rows.length } } }, error: null };
  }
  const { p_mode } = args as { p_mode: string };
  return { data: p_mode === 'suggest' ? { names: [] } : { outcome: 'none' }, error: null };
}
const isListRead = (fn: unknown) => fn === 'get_dispatch_list_with_items' || fn === 'get_customer_dispatch_list';
const listReads = () => mockRpc.mock.calls.filter(([fn]) => isListRead(fn)).map(([, args]) => args as ListArgs);
const lastRead = () => listReads().at(-1)!;

/** The list reads not yet answered, oldest first. */
let held: { answer: () => void; refuse: () => void; drop: () => void }[] = [];
const holdTheList = () => {
  held = [];
  mockRpc.mockClear();
  mockRpc.mockImplementation((fn: string, args: unknown) => {
    if (!isListRead(fn)) return server(fn, args);
    return new Promise((resolve, reject) => {
      held.push({
        answer: () => resolve(server(fn, args)),
        refuse: () => resolve({ data: null, error: { message: 'Fictional failure' } }),
        drop: () => reject(new TypeError('Network request failed')),
      });
    });
  });
};

const settle = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const reply = async (index: number, how: 'answer' | 'refuse' | 'drop' = 'answer') => {
  await act(async () => held[index]![how]());
  await settle();
};

const list = () => screen.root!.queryAll((node) => (node.type as unknown) === 'FlashList')[0]!;
/** The phone's text layout of every item name drawn as a line: each fits on its one line (design section 15). */
const namesFit = async () => {
  const measures = screen.queryAllByText(/^/, { includeHiddenElements: true }).filter((node) => node.props.onTextLayout);
  for (const node of measures) await fireEvent(node, 'textLayout', { nativeEvent: { lines: [{}] } });
};
const draw = async () => {
  await render(<GestureHandlerRootView><DispatchFlashList /></GestureHandlerRootView>);
  await settle();
};
const apply = async (values: Record<string, unknown>, sort?: { field: string; order: 'asc' | 'desc' }) => {
  await act(async () => {
    mockStore.dispatch(applyListFilters({ key: 'dispatch-list', values: values as never, sort }));
  });
  await settle();
};
const chosen = (...ids: string[]) =>
  ids.length ? { customers: ids.map((id) => ({ id, label: id === ORCHARD ? 'Fictional Orchard' : 'Fictional Mills' })) } : {};
const BY_NUMBER = { field: 'disp_no', order: 'asc' } as const;
const nextPage = async () => {
  await act(async () => { list().props.onEndReached(); });
  await settle();
};
const pull = async () => {
  await act(async () => { list().props.refreshControl.props.onRefresh(); });
  await settle();
};
const leave = () => act(async () => setScreenFocused(false));
const comeBack = async () => {
  await act(async () => setScreenFocused(true));
  await settle();
};
const signIn = (role: string, linked: string[] = []) => {
  mockRole = role;
  mockLinked = linked;
  mockStore = makeStore();
};

/** Dispatches drawn as lines, and as cards. */
const lines = () => screen.queryAllByTestId(/^dispatch-item-lines-d\d+$/, { includeHiddenElements: true }).length;
const cards = () => screen.queryAllByTestId(/^dispatch-card-d\d+$/, { includeHiddenElements: true }).length;
const busyLine = () => screen.queryByTestId('list-header-busy', { includeHiddenElements: true });
const cover = () => screen.queryByTestId('list-rows-cover');
const spinner = () => screen.queryByTestId('list-rows-spinner');
const SEARCH = () => t('filters.list.dispatch.search');
/** The search field can be reached: the header's rows are not folded away. */
const headerShown = () => screen.queryByPlaceholderText(SEARCH()) !== null;

type Host = ReturnType<typeof list>;
/** Gives the header its heights, as the phone does when it lays it out. */
const measureHeader = async () => {
  let title: Host | null = screen.getByText(t('lists.dispatch.title'));
  while (title && !title.props.onLayout) title = title.parent;
  const rows = screen.root!.queryAll((n) => Boolean(n.props.onLayout && n.props.importantForAccessibility))[0]!;
  const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 392, height } } });
  await fireEvent(title!, 'layout', layout(56));
  await fireEvent(rows, 'layout', layout(100));
};
const scrollTo = (y: number) =>
  fireEvent(list(), 'scroll', {
    nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 392, height: 5000 }, layoutMeasurement: { width: 392, height: 600 } },
  });
const foldHeader = async () => {
  await measureHeader();
  await scrollTo(1000);
  expect(headerShown()).toBe(false);
};

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
  jest.clearAllMocks();
  advanceSessionGeneration();
  forgetRecentSearches();
  resetFlashListWindow();
  resetScreenFocus();
  mockRows = [dispatchOf(412, ORCHARD), dispatchOf(409, MILLS, 'Fictional Wheat')];
  mockRpc.mockReset();
  mockRpc.mockImplementation(server);
  signIn('staff');
});
afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('coming back to the list (design section 12)', () => {
  it('keeps the rows, the place, the folded search and an open line, and asks for every loaded row', async () => {
    mockRows = many(45);
    await draw();
    await apply(chosen(ORCHARD));
    await nextPage();
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(screen.getAllByText('Fictional Rice')[0]!);
    const openLine = () => screen.queryByTestId('dispatch-item-line-sub-d45-item-lot-45-0', { includeHiddenElements: true });
    expect(openLine()).toBeOnTheScreen();
    expect(lines()).toBe(40);
    await foldHeader();
    holdTheList();
    mockScrollTo.mockClear();

    await leave();
    await comeBack();

    expect(listReads()).toHaveLength(1);
    expect(lastRead()).toMatchObject({ p_limit: 40, p_page: 1 });
    // While the answer is on its way: nothing moves and no loading sign.
    await pass(1000);
    expect(lines()).toBe(40);
    expect(cover()).not.toBeOnTheScreen();
    expect(spinner()).not.toBeOnTheScreen();
    expect(busyLine()).not.toBeOnTheScreen();
    expect(headerShown()).toBe(false);

    // A dispatch was changed while away: the answer replaces the rows in place.
    mockRows = many(45, 'Fictional Jeera');
    await reply(0);
    await namesFit();

    expect(screen.getAllByText('Fictional Jeera')).toHaveLength(40);
    expect(screen.queryByText('Fictional Rice')).not.toBeOnTheScreen();
    expect(lines()).toBe(40);
    expect(openLine()).toBeOnTheScreen();
    expect(headerShown()).toBe(false);
    expect(mockScrollTo).not.toHaveBeenCalled();

    // The next page follows on from the rows kept.
    mockRpc.mockImplementation(server);
    await nextPage();
    expect(lastRead()).toMatchObject({ p_limit: 20, p_page: 3 });
    expect(lines()).toBe(45);
  });

  it('stays in the cards, the step chosen, and draws a dispatch added while away as a card (design section 18)', async () => {
    mockRows = many(7);
    await draw();
    const press = (name: string) => userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(screen.getByRole('button', { name }));
    await press('Show the item details of all dispatches');
    await press('Show dispatches as cards');
    expect([lines(), cards()]).toEqual([0, 7]);
    mockRows = many(8);

    await leave();
    await comeBack();

    expect([lines(), cards()]).toEqual([0, 8]);
    expect(screen.getByRole('button', { name: 'Show one line for each item' })).toBeOnTheScreen();
  });

  it('asks for at least a first page, so a dispatch added while away appears', async () => {
    mockRows = many(7);
    await draw();
    expect(lines()).toBe(7);
    mockRows = many(8);
    mockRpc.mockClear();

    await leave();
    await comeBack();

    expect(lastRead()).toMatchObject({ p_limit: 20, p_page: 1 });
    expect(lines()).toBe(8);
  });

  it('keeps up to 100 rows for a customer account, the most one read gives', async () => {
    signIn('customer', [ORCHARD]);
    mockRows = many(130);
    await draw();
    for (let page = 1; page < 6; page++) await nextPage();
    expect(lines()).toBe(120);
    mockRpc.mockClear();
    mockScrollTo.mockClear();

    await leave();
    await comeBack();

    expect(lastRead()).toMatchObject({ p_limit: 100, p_offset: 0 });
    expect(lines()).toBe(100);
    expect(mockScrollTo).not.toHaveBeenCalled();
    await nextPage();
    expect(lastRead()).toMatchObject({ p_limit: 20, p_offset: 100 });
    expect(lines()).toBe(120);
  });

  it('keeps the rows and the place when the read on return fails, and says they are old', async () => {
    mockRows = many(45);
    await draw();
    await nextPage();
    holdTheList();
    mockScrollTo.mockClear();

    await leave();
    await comeBack();
    await reply(0, 'drop');

    expect(lines()).toBe(40);
    expect(screen.getByText(t('lists.dispatch.staleTitle'))).toBeOnTheScreen();
    expect(mockScrollTo).not.toHaveBeenCalled();
  });

  it('applies a filter or sort changed while away: a new first page from the top, with the header shown', async () => {
    mockRows = many(45);
    await draw();
    await nextPage();
    await foldHeader();
    holdTheList();
    mockScrollTo.mockClear();

    await leave();
    await apply({}, BY_NUMBER);
    expect(listReads()).toHaveLength(0);
    await comeBack();

    expect(listReads()).toHaveLength(1);
    expect(lastRead()).toMatchObject({ p_limit: 20, p_page: 1 });
    expect(busyLine()).toBeOnTheScreen();
    expect(headerShown()).toBe(true);

    await reply(0);

    expect(busyLine()).not.toBeOnTheScreen();
    expect(lines()).toBe(20);
    expect(mockScrollTo).toHaveBeenCalledWith({ offset: 0, animated: false });
  });
});

describe('pull to refresh (design section 12)', () => {
  it('lets the header fold while it runs, with no thin line', async () => {
    mockRows = many(7);
    await draw();
    await measureHeader();
    holdTheList();

    await pull();
    expect(held).toHaveLength(1);
    expect(busyLine()).not.toBeOnTheScreen();
    await scrollTo(1000);

    expect(headerShown()).toBe(false);
    expect(lines()).toBe(7);

    await reply(0);
    expect(headerShown()).toBe(false);
  });
});

describe("the header's thin loading line (design section 11)", () => {
  beforeEach(async () => {
    await draw();
  });

  it.each([
    ['a sort', () => apply({}, BY_NUMBER)],
    ['a filter', () => apply({ bags: { min: 5 } })],
  ])('shows over the rows while %s loads, holds the header, and goes with the answer', async (_what, change) => {
    await foldHeader();
    holdTheList();
    expect(busyLine()).not.toBeOnTheScreen();

    await change();

    expect(busyLine()).toBeOnTheScreen();
    expect(screen.getByLabelText(t('filters.header.busy'), { includeHiddenElements: true })).toBeOnTheScreen();
    expect(headerShown()).toBe(true);
    expect(spinner()).not.toBeOnTheScreen();
    expect(lines()).toBe(2);

    await reply(0);
    expect(busyLine()).not.toBeOnTheScreen();
  });

  it('shows while a search is typed and loads, and goes with the answer', async () => {
    holdTheList();

    await fireEvent(screen.getByPlaceholderText(SEARCH()), 'focus');
    await fireEvent.changeText(screen.getByPlaceholderText(SEARCH()), 'rice');
    // Nothing is loading while the words are only typed.
    expect(busyLine()).not.toBeOnTheScreen();

    // Dispatches are searched when the keyboard's Search key is pressed.
    await fireEvent(screen.getByPlaceholderText(SEARCH()), 'submitEditing');
    await pass(1000);
    expect(held).toHaveLength(1);
    expect(busyLine()).toBeOnTheScreen();
    expect(spinner()).not.toBeOnTheScreen();

    await reply(0);
    expect(busyLine()).not.toBeOnTheScreen();
  });

  it.each(['refuse', 'drop'] as const)('goes when the load fails (%s), leaving the error state', async (how) => {
    holdTheList();
    await apply({}, BY_NUMBER);
    expect(busyLine()).toBeOnTheScreen();

    await reply(0, how);

    expect(screen.getByText(t('lists.dispatch.loadFailedTitle'))).toBeOnTheScreen();
    expect(busyLine()).not.toBeOnTheScreen();
  });

  it.each([
    ['a customer is chosen', () => apply(chosen(MILLS))],
    ['a customer is chosen along with a sort', () => apply(chosen(MILLS), BY_NUMBER)],
    ['an item is chosen', () => apply({ items: [{ id: 'item-412', label: 'Fictional Rice' }] })],
  ])('is not shown beside the spinner when %s: one loading sign at a time', async (_what, change) => {
    holdTheList();

    await change();
    expect(cover()).toBeOnTheScreen();
    expect(busyLine()).not.toBeOnTheScreen();

    await pass(300);
    expect(spinner()).toBeOnTheScreen();
    expect(busyLine()).not.toBeOnTheScreen();

    await reply(0);
    expect(spinner()).not.toBeOnTheScreen();
    expect(busyLine()).not.toBeOnTheScreen();
  });
});

describe('a first load', () => {
  it('has no thin line: the placeholder rows say it', async () => {
    holdTheList();
    await draw();

    expect(held).toHaveLength(1);
    expect(busyLine()).not.toBeOnTheScreen();
    await reply(0);
    expect(busyLine()).not.toBeOnTheScreen();
  });
});
