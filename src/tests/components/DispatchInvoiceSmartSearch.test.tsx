/**
 * Dispatches and Invoices search as the GRN list does (WH-671, design smart-search-dispatches-invoices.md): the real
 * lists, header, search field, dropdown, filter hook, filter store and search service. Stand-ins only at the edge: the
 * two list reads, the server's name lookup (rpc), the server's software level and the keyboard. All names are fictional.
 * The parts shared with the GRN list (cover, hold, timings) are tried in GRNListSearchOnEnter.test.tsx.
 */
import React from 'react';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { Keyboard, ScrollView, View } from 'react-native';
import { configureStore } from '@reduxjs/toolkit';
import DispatchFlashList from '@/components/lists/DispatchFlashList';
import InvoiceFlashList from '@/components/lists/InvoiceFlashList';
import { forgetRecentSearches } from '@/features/filters/components/ListSearchField';
import { DISPATCH_FILTERS, INVOICE_FILTERS } from '@/features/filters/configs';
import { DISPATCH_ACTIVITY_CUSTOMER } from '@/features/filters/configs/reports/dispatchActivity';
import { INVOICE_HISTORY_CUSTOMER } from '@/features/filters/configs/reports/invoiceHistory';
import { getAssignedCustomerDispatchList, getDispatchListWithItems } from '@/services/dispatch-service';
import { getAssignedCustomerInvoices, getInvoicesList } from '@/services/invoice-service';
import listFilterReducer, { applyListFilters } from '@/store/slices/listFilterSlice';
import { setLanguage, t } from '@/i18n';

const mockProfile = {
  id: 'u1', name: 'Asha Fictional', role: 'admin',
  assignedCustomers: [{ id: 'c-hari', name: 'Fictional Hari Traders' }, { id: 'c-mills', name: 'Fictional Mills' }],
};
const makeStore = () =>
  configureStore({
    reducer: {
      listFilters: listFilterReducer,
      auth: (state: unknown = { userProfile: mockProfile }) => state,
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
jest.mock('@/store/slices/authSlice', () => ({ logout: { fulfilled: { type: 'auth/logout/fulfilled' } } }));
// The phone's connection (a native module): online.
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: jest.fn(async () => ({ isConnected: true, isInternetReachable: true, type: 'wifi' })), addEventListener: jest.fn(() => jest.fn()), configure: jest.fn() },
}));
const mockRpc = jest.fn();
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(async () => ({ rpc: mockRpc })),
  getSupabaseClient: jest.fn(),
}));
/** What the facility's server can do. */
let mockFeatures: string[] = [];
jest.mock('@/config/backendFeatures', () => ({
  ...jest.requireActual('@/config/backendFeatures'),
  backendHasFeature: (feature: string) => mockFeatures.includes(feature),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() }, useFocusEffect: jest.fn() }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
const mockPermissions = { canCreate: true, canUpdate: true, canDelete: true, isCustomer: false };
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => mockPermissions }));
const mockAccess = { canManageOrders: true, assignedCustomerIds: [] as string[], isCustomerAccount: false };
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => mockAccess }));
jest.mock('@/hooks/useCanPrint', () => ({ useCanPrint: () => false }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true, type: 'wifi' }) }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => true }));
jest.mock('@shopify/flash-list', () => {
  const React = require('react');
  return {
    FlashList: React.forwardRef(({ data, renderItem, keyExtractor, ListHeaderComponent, ...props }: any, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({ scrollToOffset: () => {}, scrollToIndex: () => {} }));
      return React.createElement(
        'FlashList',
        props,
        ListHeaderComponent ?? null,
        data.map((item: any, index: number) => React.createElement(React.Fragment, { key: keyExtractor(item, index) }, renderItem({ item, index })))
      );
    }),
  };
});
// The invoice card is a host element; the dispatch card is real.
jest.mock('@/components/list-items', () => ({
  ...jest.requireActual('@/components/list-items'),
  MemoizedInvoiceItem: (props: { invoice: { invoice_id: string } }) => require('react').createElement('InvoiceCard', { testID: `invoice-card-${props.invoice.invoice_id}` }),
}));
jest.mock('@/services/dispatch-service', () => ({
  ...jest.requireActual('@/services/dispatch-service'),
  getDispatchListWithItems: jest.fn(),
  getAssignedCustomerDispatchList: jest.fn(),
}));
jest.mock('@/services/invoice-service', () => ({
  ...jest.requireActual('@/services/invoice-service'),
  getInvoicesList: jest.fn(),
  getAssignedCustomerInvoices: jest.fn(),
}));

interface Asked {
  search?: string;
  customers?: string[];
  items?: string[];
}

const dispatchRow = (id: string) => ({
  id, dispatch_id: id, disp_no: 'DD0001', disp_date: '2026-10-01', customer_id: 'c-hari', customer_name: 'Fictional Hari Traders',
  total_qty: 5, total_items: 1,
  items: [{ grn_item_id: `${id}-line`, item_name: 'Fictional Gur', disp_qty: 5, grn_qty: 10, gr_no: 'RV1', weight: 50, rack: null, package_mark: null }],
});
const invoiceRow = (id: string) => ({ invoice_id: id, invoice_no: 'INV0001', invoice_date: '2026-10-01', customer_name: 'Fictional Hari Traders' });

/** The answer of a list read with these ids, as the server shapes it. */
const dispatchAnswer = (ids: string[], more = false, total = ids.length) =>
  ({ success: true, message: '', data: { dispatches: ids.map(dispatchRow), pagination: { total_count: total, has_more: more } } }) as never;
const invoiceAnswer = (ids: string[], more = false, total = ids.length) =>
  ({ success: true, message: '', data: { invoices: ids.map(invoiceRow), pagination: { total_count: total, has_more: more } } }) as never;

type DispatchParams = { p_filters?: { search?: string; customer_ids?: string[]; item_ids?: string[] } };
type InvoiceParams = { p_search?: string; p_customer_ids?: string[] };
const askedOfDispatch = (params: DispatchParams): Asked => ({ search: params.p_filters?.search, customers: params.p_filters?.customer_ids, items: params.p_filters?.item_ids });
const askedOfInvoice = (params: InvoiceParams): Asked => ({ search: params.p_search, customers: params.p_customer_ids });

const LISTS = [
  {
    name: 'Dispatches', list: 'dispatch' as const, listKey: 'dispatch-list' as const, Component: DispatchFlashList,
    placeholder: 'Dispatch no., customer or item',
    pressSearch: 'Press Search on the keyboard to find dispatches.',
    nameHint: 'Shows the dispatches of this name',
    gujarati: { placeholder: 'જાવક નં., વેપારી કે આઇટમ', hint: 'જાવક શોધવા કીબોર્ડ પર "શોધો" દબાવો.' },
    // The Dispatches list draws a dispatch as lines, not a card, for every role, filtered or not (WH-673, design section 18).
    rowId: (id: string) => `dispatch-item-lines-${id}`,
    linesId: (id: string) => `dispatch-item-lines-${id}`,
    kind: {} as Record<string, string>,
    /** The first page and every next one answer with rows, unless the search is the misspelled one. */
    serve: () => {
      const read = (params: DispatchParams) => dispatchAnswer(params.p_filters?.search === 'potatos' ? [] : ['d1']);
      jest.mocked(getDispatchListWithItems).mockImplementation(async params => read(params as DispatchParams));
      jest.mocked(getAssignedCustomerDispatchList).mockImplementation(async (_ids, params) => read(params as DispatchParams));
    },
    asked: (): Asked[] => jest.mocked(getDispatchListWithItems).mock.calls.map(([params]) => askedOfDispatch(params as DispatchParams)),
    askedOfAccount: (): { ids: string[]; asked: Asked }[] =>
      jest.mocked(getAssignedCustomerDispatchList).mock.calls.map(([ids, params]) => ({ ids, asked: askedOfDispatch(params as DispatchParams) })),
    forget: () => {
      jest.mocked(getDispatchListWithItems).mockClear();
      jest.mocked(getAssignedCustomerDispatchList).mockClear();
    },
    request: (search: string) => DISPATCH_FILTERS.toRequest({ search }, undefined, staff),
  },
  {
    name: 'Invoices', list: 'invoice' as const, listKey: 'invoice-list' as const, Component: InvoiceFlashList,
    placeholder: 'Invoice no., customer or GRN no.',
    pressSearch: 'Press Search on the keyboard to find invoices.',
    nameHint: 'Shows the invoices of this name',
    gujarati: { placeholder: 'ઇન્વૉઇસ નં., વેપારી કે આવક નં.', hint: 'ઇન્વૉઇસ શોધવા કીબોર્ડ પર "શોધો" દબાવો.' },
    rowId: (id: string) => `invoice-card-${id}`,
    linesId: (id: string) => `invoice-card-${id}`,
    kind: { p_kind: 'customer' } as Record<string, string>,
    serve: () => {
      const read = (params: InvoiceParams) => invoiceAnswer(params.p_search === 'potatos' ? [] : ['d1']);
      jest.mocked(getInvoicesList).mockImplementation(async params => read(params as InvoiceParams));
      jest.mocked(getAssignedCustomerInvoices).mockImplementation(async (_ids, params) => read(params as InvoiceParams));
    },
    asked: (): Asked[] => jest.mocked(getInvoicesList).mock.calls.map(([params]) => askedOfInvoice(params as InvoiceParams)),
    askedOfAccount: (): { ids: string[]; asked: Asked }[] =>
      jest.mocked(getAssignedCustomerInvoices).mock.calls.map(([ids, params]) => ({ ids, asked: askedOfInvoice(params as InvoiceParams) })),
    forget: () => {
      jest.mocked(getInvoicesList).mockClear();
      jest.mocked(getAssignedCustomerInvoices).mockClear();
    },
    request: (search: string) => INVOICE_FILTERS.toRequest({ search }, undefined, staff),
  },
];
type ListCase = (typeof LISTS)[number];
const staff = { role: 'staff' as const, isWarehouseRole: true, assignedCustomers: [] };

const name = (kind: 'customer' | 'item', id: string, title: string, word: string) =>
  ({ kind, id, name: title, detail: kind === 'item' ? 'Bag' : null, replaces: [word], tier: 'all_words' });
const HARI = name('customer', 'c-hari', 'Fictional Hari Traders', 'hari');
const MILLS = name('customer', 'c-mills', 'Fictional Mills', 'mills');
const PEAS = name('item', 'item-peas', 'Fictional Peas', 'peas');
const NAMES = [HARI, MILLS, PEAS];
const similar = (of: typeof HARI) => ({ ...of, replaces: ['potatos'] });
const PERMISSION_REFUSED = { data: null, error: { code: '42501', message: 'permission denied' } };

/** The server's lookup: the names whose word the text holds (customers only when asked so), and no close names. */
function serveNames(correction: object = { outcome: 'none' }) {
  mockRpc.mockImplementation(async (_fn: string, args: { p_mode: string; p_search: string; p_kind?: string }) => {
    if (args.p_mode === 'correct') return { data: correction, error: null };
    const names = NAMES.filter(found => args.p_search.includes(found.replaces[0]) && (!args.p_kind || found.kind === args.p_kind));
    return { data: { names }, error: null };
  });
}
const rpcArgs = () => mockRpc.mock.calls.map(([, args]) => args as Record<string, unknown>);

const wait = (ms = 1000) => act(async () => {
  await jest.advanceTimersByTimeAsync(ms);
});
let current: ListCase;
const box = () => screen.getByPlaceholderText(current.placeholder);
const open = async (list: ListCase) => {
  current = list;
  await render(<list.Component />);
  await wait();
  list.forget();
};
const type = async (text: string) => {
  await fireEvent(box(), 'focus');
  await fireEvent.changeText(box(), text);
  await wait();
};
const submit = async () => {
  await fireEvent(box(), 'submitEditing');
  await wait();
};
const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
const press = async (label: string | RegExp) => {
  await user().press(screen.getByRole('button', { name: label }));
  await wait();
};
const dropdown = () => screen.queryByTestId('search-suggestions');
/** Types a word and taps the name the dropdown offers for it. */
const add = async (word: string, title: string) => {
  await type(word);
  await user().press(within(screen.getByTestId('search-suggestions')).getByRole('button', { name: new RegExp(`^${title}`) }));
  await wait();
};
const removers = () => screen
  .queryAllByRole('button', { name: /^Remove filter/ })
  .map(node => node.props.accessibilityLabel as string);
const row = (list: ListCase, id = 'd1') => screen.queryByTestId(list.rowId(id));
/** The row of a list that is filtered to a customer, or read by a customer account. */
const filteredRow = (list: ListCase, id = 'd1') => screen.queryByTestId(list.linesId(id));
const filterBy = (list: ListCase, values: Record<string, unknown>) => act(async () => {
  mockStore.dispatch(applyListFilters({ key: list.listKey, values: values as never }));
});

beforeEach(() => {
  jest.useFakeTimers();
  forgetRecentSearches();
  mockStore = makeStore();
  mockFeatures = ['smartSearch', 'searchNamesByKind'];
  mockAccess.canManageOrders = true;
  mockAccess.isCustomerAccount = false;
  mockAccess.assignedCustomerIds = [];
  mockPermissions.isCustomer = false;
  for (const read of [getDispatchListWithItems, getAssignedCustomerDispatchList, getInvoicesList, getAssignedCustomerInvoices]) {
    jest.mocked(read).mockReset();
  }
  for (const list of LISTS) list.serve();
  mockRpc.mockReset();
  serveNames();
  // The test renderer measures nothing: give the field and the list's area a place, so the dropdown is drawn.
  jest.spyOn(View.prototype as unknown as { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void }, 'measureInWindow')
    .mockImplementation(callback => callback(0, 100, 360, 500));
  // As on a phone, putting the keyboard away takes the focus from the field, a moment later.
  jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {
    setTimeout(() => {
      const field = screen.queryByPlaceholderText(current.placeholder);
      if (field) void fireEvent(field, 'blur');
    }, 0);
  });
});
afterEach(() => {
  setLanguage('en');
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe.each(LISTS)('$name', list => {
  it('keeps the list unsearched and cleared while typing, and searches once with the Search key', async () => {
    await open(list);

    await type('gur');

    expect(list.asked()).toEqual([]);
    expect(row(list)).not.toBeOnTheScreen();
    expect(screen.getByText(list.pressSearch)).toBeOnTheScreen();

    await submit();

    expect(list.asked()).toEqual([expect.objectContaining({ search: 'gur' })]);
    expect(row(list)).toBeOnTheScreen();
    expect(screen.queryByText(list.pressSearch)).not.toBeOnTheScreen();
  });

  it('reads its field and hint in Gujarati', async () => {
    setLanguage('gu');
    current = { ...list, placeholder: list.gujarati.placeholder };
    await render(<list.Component />);
    await wait();

    await type('gur');

    expect(screen.getByText(list.gujarati.hint)).toBeOnTheScreen();
  });

  it('adds a pill for each tapped name, one load for each tap, and × takes out that one only', async () => {
    await open(list);

    await add('hari', HARI.name);
    await add('mills', MILLS.name);

    expect(list.asked()).toEqual([
      expect.objectContaining({ search: undefined, customers: ['c-hari'] }),
      expect.objectContaining({ search: undefined, customers: ['c-hari', 'c-mills'] }),
    ]);
    expect(removers()).toEqual(['Remove filter Customer Fictional Hari Traders', 'Remove filter Customer Fictional Mills']);
    expect(box()).toHaveDisplayValue('');
    list.forget();

    await press('Remove filter Customer Fictional Hari Traders');

    expect(removers()).toEqual(['Remove filter Customer Fictional Mills']);
    expect(list.asked()).toEqual([expect.objectContaining({ customers: ['c-mills'] })]);
  });

  it('gives each offered name the hint of this list, and asks the lookup with the kind this list may show', async () => {
    await open(list);

    await type('hari');

    expect(within(screen.getByTestId('search-suggestions')).getByRole('button', { name: /^Fictional Hari Traders/ }))
      .toHaveProp('accessibilityHint', list.nameHint);
    expect(rpcArgs()).toEqual([expect.objectContaining({ p_mode: 'suggest', p_search: 'hari', ...list.kind })]);
    expect('p_kind' in rpcArgs()[0]).toBe(list.list === 'invoice');
  });

  it('brings the pill of an added name into view', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: (to: { x: number }) => void }, 'scrollTo');
    await open(list);
    await add('hari', HARI.name);
    let frame = screen.getByRole('button', { name: 'Customer: Fictional Hari Traders. Change' }).parent!;
    while (!frame.props.onLayout) frame = frame.parent!;
    let strip = frame.parent!;
    while ((strip.type as unknown) !== 'RCTScrollView') strip = strip.parent!;
    scrollTo.mockClear();

    await fireEvent(frame, 'layout', { nativeEvent: { layout: { x: 700, y: 0, width: 100, height: 44 } } });
    await fireEvent(strip, 'layout', { nativeEvent: { layout: { width: 300 } } });

    expect(scrollTo).toHaveBeenCalled();
    expect(scrollTo.mock.calls.at(-1)![0].x).toBeGreaterThan(400);
  });

  it.each(['7 oct 2026', 'today', 'FY 2026'])('searches the typed "%s" as text: no pill, no date or year filter', async text => {
    await open(list);

    await type(text);
    await submit();

    expect(list.asked()).toEqual([expect.objectContaining({ search: text })]);
    expect(removers()).toEqual([]);
    const sent = (list.list === 'invoice' ? jest.mocked(getInvoicesList) : jest.mocked(getDispatchListWithItems)).mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(Object.keys((list.list === 'invoice' ? sent : sent.p_filters) as object).filter(key => /date|year/.test(key))).toEqual([]);
    expect(screen.queryByRole('button', { name: /read from your search/ })).not.toBeOnTheScreen();
  });

  it('shows the rows of one clear match with its line, and asks more of them with the corrected search', async () => {
    serveNames({ outcome: 'one', typed: 'mils', corrected_search: 'Fictional Mills', names: [MILLS] });
    const read = (search: string | undefined) => (search === 'mils' ? [] : ['d1']);
    jest.mocked(getDispatchListWithItems).mockImplementation(async params => dispatchAnswer(read((params as DispatchParams).p_filters?.search), true));
    jest.mocked(getInvoicesList).mockImplementation(async params => invoiceAnswer(read((params as InvoiceParams).p_search), true));
    await open(list);

    await type('mils');
    await submit();

    expect(screen.getByText(t('filters.search.smart.showing', { search: 'mils', name: MILLS.name }))).toBeOnTheScreen();
    expect(row(list)).toBeOnTheScreen();
    expect(list.asked().map(asked => asked.search)).toEqual(['mils', 'Fictional Mills']);
    expect(rpcArgs().filter(args => args.p_mode === 'correct')).toEqual([expect.objectContaining({ p_search: 'mils', ...list.kind })]);
    list.forget();

    await act(async () => {
      screen.root!.queryAll(node => (node.type as unknown) === 'FlashList')[0].props.onEndReached();
    });

    expect(list.asked().map(asked => asked.search)).toEqual(['Fictional Mills']);
  });

  it('offers several close names in place of "no match", and loads the tapped one', async () => {
    serveNames({ outcome: 'several', typed: 'potatos', names: [similar(HARI), similar(MILLS)] });
    await open(list);
    await type('potatos');
    await submit();

    expect(within(screen.getByTestId(`${list.list}-similar-names`)).getByText(t(`filters.empty.noMatchSearch.${list.list}`, { search: 'potatos' }))).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Fictional Hari Traders/ })).toHaveProp('accessibilityHint', list.nameHint);
    expect(row(list)).not.toBeOnTheScreen();
    list.forget();

    await press(/^Fictional Mills/);

    expect(list.asked()).toEqual([expect.objectContaining({ search: undefined, customers: ['c-mills'] })]);
    expect(filteredRow(list)).toBeOnTheScreen();
  });

  it('searches as typed, with no names and no error, for a role that may not call the lookup', async () => {
    mockRpc.mockResolvedValue(PERMISSION_REFUSED);
    await open(list);

    await type('potatos');
    expect(dropdown()).not.toBeOnTheScreen();
    await submit();

    expect(list.asked()).toEqual([expect.objectContaining({ search: 'potatos' })]);
    expect(screen.getByText(t(`filters.empty.noMatchSearch.${list.list}`, { search: 'potatos' }))).toBeOnTheScreen();
    expect(screen.queryByTestId(`${list.list}-similar-names`)).not.toBeOnTheScreen();
    expect(screen.queryByTestId(`${list.list}-stale-strip`)).not.toBeOnTheScreen();
    expect(screen.queryByText(t('customers.search.similar'))).not.toBeOnTheScreen();
  });

  it('counts the rows of the one clear match on the filter page, as the list shows them', async () => {
    serveNames({ outcome: 'one', typed: 'mils', corrected_search: 'Fictional Mills', names: [MILLS] });
    const total = (search: string | undefined) => (search === 'Fictional Mills' ? 3 : 0);
    jest.mocked(getDispatchListWithItems).mockImplementation(async params => dispatchAnswer([], false, total((params as DispatchParams).p_filters?.search)));
    jest.mocked(getInvoicesList).mockImplementation(async params => invoiceAnswer([], false, total((params as InvoiceParams).p_search)));
    const config = (list.list === 'invoice' ? INVOICE_FILTERS : DISPATCH_FILTERS) as typeof DISPATCH_FILTERS;

    await expect(config.fetchCount!(list.request('mils') as never, staff)).resolves.toBe(3);

    expect(rpcArgs()).toEqual([expect.objectContaining({ p_mode: 'correct', ...list.kind })]);
  });

  describe('a customer account', () => {
    beforeEach(() => {
      mockAccess.canManageOrders = false;
      mockAccess.isCustomerAccount = true;
      mockPermissions.isCustomer = true;
    });

    it('with several customers, adds the tapped ones and reads its own list with them', async () => {
      mockAccess.assignedCustomerIds = ['c-hari', 'c-mills'];
      await open(list);

      await add('hari', HARI.name);
      await add('mills', MILLS.name);

      expect(list.askedOfAccount()).toEqual([
        { ids: ['c-hari', 'c-mills'], asked: expect.objectContaining({ customers: ['c-hari'] }) },
        { ids: ['c-hari', 'c-mills'], asked: expect.objectContaining({ customers: ['c-hari', 'c-mills'] }) },
      ]);
      expect(list.asked()).toEqual([]);
    });

    it('with one customer and no name to offer, shows no dropdown and searches its own list', async () => {
      mockAccess.assignedCustomerIds = ['c-hari'];
      mockRpc.mockImplementation(async (_fn: string, args: { p_mode: string }) =>
        ({ data: args.p_mode === 'suggest' ? { names: [] } : { outcome: 'none' }, error: null }));
      await open(list);

      await type('gur');
      expect(dropdown()).not.toBeOnTheScreen();
      await submit();

      expect(list.askedOfAccount()).toEqual([{ ids: ['c-hari'], asked: expect.objectContaining({ search: 'gur' }) }]);
      expect(filteredRow(list)).toBeOnTheScreen();
    });
  });

  it('shows "no match" for a chosen customer with no rows, with its pill', async () => {
    jest.mocked(getDispatchListWithItems).mockImplementation(async params => dispatchAnswer((params as DispatchParams).p_filters?.customer_ids ? [] : ['d1']));
    jest.mocked(getInvoicesList).mockImplementation(async params => invoiceAnswer((params as InvoiceParams).p_customer_ids ? [] : ['d1']));
    await open(list);

    await add('mills', MILLS.name);

    expect(row(list)).not.toBeOnTheScreen();
    expect(filteredRow(list)).not.toBeOnTheScreen();
    expect(removers()).toEqual(['Remove filter Customer Fictional Mills']);
    expect(screen.getByText(t(`filters.empty.noMatchFilters.${list.list}`))).toBeOnTheScreen();
    expect(screen.queryByTestId('list-rows-cover')).not.toBeOnTheScreen();
  });

  it('keeps the chosen name when a second is tapped before the first has answered', async () => {
    await open(list);
    const never = () => new Promise<never>(() => {});
    jest.mocked(getDispatchListWithItems).mockImplementationOnce(never);
    jest.mocked(getInvoicesList).mockImplementationOnce(never);

    await add('hari', HARI.name);
    await add('mills', MILLS.name);

    expect(list.asked().at(-1)).toEqual(expect.objectContaining({ customers: ['c-hari', 'c-mills'] }));
    expect(filteredRow(list)).toBeOnTheScreen();
  });
});

describe('Dispatches', () => {
  const [dispatches] = LISTS;

  it('offers items too, each with its own pill beside the customers', async () => {
    await open(dispatches);

    await add('peas', PEAS.name);
    await add('mills', MILLS.name);

    expect(dispatches.asked().at(-1)).toEqual({ search: undefined, customers: ['c-mills'], items: ['item-peas'] });
    expect(removers()).toEqual(['Remove filter Customer Fictional Mills', 'Remove filter Item Fictional Peas · Bag']);
  });
});

describe('Invoices', () => {
  const [, invoices] = LISTS;

  it('offers no item for a word that only an item holds', async () => {
    await open(invoices);

    await type('peas');

    expect(dropdown()).not.toBeOnTheScreen();
    expect(rpcArgs()).toEqual([expect.objectContaining({ p_mode: 'suggest', p_search: 'peas', p_kind: 'customer' })]);
  });

  it('with a server that cannot give customers only, searches while typing as before: no names, no lookup, no error', async () => {
    mockFeatures = ['smartSearch'];
    serveNames({ outcome: 'several', typed: 'potatos', names: [similar(HARI)] });
    await open(invoices);

    await type('potatos');

    expect(invoices.asked()).toEqual([expect.objectContaining({ search: 'potatos' })]);
    expect(dropdown()).not.toBeOnTheScreen();
    expect(screen.queryByText(invoices.pressSearch)).not.toBeOnTheScreen();
    expect(screen.getByText(t('filters.empty.noMatchSearch.invoice', { search: 'potatos' }))).toBeOnTheScreen();
    expect(screen.queryByTestId('invoice-similar-names')).not.toBeOnTheScreen();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('with such a server, does not clear or grey the rows while a new filter loads', async () => {
    mockFeatures = ['smartSearch'];
    await open(invoices);
    jest.mocked(getInvoicesList).mockImplementationOnce(() => new Promise<never>(() => {}));

    await filterBy(invoices, { customers: [{ id: 'c-mills', label: MILLS.name }] });

    expect(screen.queryByTestId('list-rows-cover')).not.toBeOnTheScreen();
    expect(row(invoices)).toBeOnTheScreen();
  });
});

describe('the two reports keep their own search hints', () => {
  it.each([
    ['dispatch activity', DISPATCH_ACTIVITY_CUSTOMER, 'Search dispatches'],
    ['invoice history', INVOICE_HISTORY_CUSTOMER, 'Search invoices'],
  ])('%s', (_name, config, text) => {
    expect(config.search?.placeholder).toBe(text);
  });
});
