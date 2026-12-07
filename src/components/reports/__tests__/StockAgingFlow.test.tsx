/**
 * The stock aging report with a real store: the sort, search, bucket choice
 * and "Clear all" are worked through the filter bar and the search field as a
 * person would, and what the report remembers is read back from the store,
 * also by a new screen after a restart. Only the services and the router are
 * stand-ins. The rows are made so that every change gives an order of its own.
 *
 * The report is of today's stock: it has no period, and each level asks the
 * server once, with the same arguments whatever is chosen.
 */
import React from 'react';
import { LayoutAnimation, StyleSheet } from 'react-native';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { configureStore } from '@reduxjs/toolkit';
import { setLanguage } from '@/i18n';
import { EXPAND_ANIMATION } from '@/components/reports/StockItemCard';
import { getAllStockAging, getCustomerStockAging } from '@/services/reporting/stock-aging-service';
import listFilterReducer from '@/store/slices/listFilterSlice';
import reportPrefsReducer, { sanitizeReportPrefs, type ReportPrefsState } from '@/store/slices/reportPrefsSlice';
import { BRANDS, fontWeight, getTokens, type Brand, type Mode } from '@/theme/tokens';
import { forgetQueries, makeQueryUpdatesImmediate } from '@/tests/helpers/reportQueries';
import { resetReportExportAvailability } from '@/features/reports/useReportExport';
import { generateReportPDF, type ReportPdfResult } from '@/services/pdf-service';
import { showAlert } from '@/utils/alert';
import { alertTexts, pressAlertButton } from '@/tests/helpers/alertMock';
import { downloadAndSharePDF } from '@/utils/shareDocument';
import StockAgingScreen from '../../../../app/reports/stock-aging';

const mockPush = jest.fn();
const mockRouterPush = jest.fn();
let mockParams: Record<string, string> = {};
let mockStore: Store;
// The app's hooks, reading the test's store and drawing again when it changes, as react-redux
// does (react-redux itself is not set up to load under Jest here).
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
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  router: { push: (...args: unknown[]) => mockRouterPush(...args), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/hooks/useHaptics', () => ({ triggerLightTap: jest.fn(), triggerSelection: jest.fn(), triggerMediumTap: jest.fn() }));
jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => ({ origin: 'https://warehouse.example.test', instanceId: 'instance-a' }),
  onOperatorServerChange: () => () => {},
}));
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn(), getSupabaseClient: jest.fn() }));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ logout: { fulfilled: { type: 'auth/logout/fulfilled' } } }));
jest.mock('@/services/pdf-service', () => ({ ...jest.requireActual('@/services/pdf-service'), generateReportPDF: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
// askAlert draws through the stand-in showAlert: a dialog the export waits on is answered by pressing its button.
jest.mock('@/utils/alert', () => require('@/tests/helpers/alertMock').alertModuleMock(jest.fn()));
jest.mock('@/utils/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  return { createLogger: () => log };
});
jest.mock('@/services/reporting/stock-aging-service', () => ({ getAllStockAging: jest.fn(), getCustomerStockAging: jest.fn() }));

const allAging = jest.mocked(getAllStockAging);
const customerAging = jest.mocked(getCustomerStockAging);
const makePdf = jest.mocked(generateReportPDF);
const sharePdf = jest.mocked(downloadAndSharePDF);
const alert = jest.mocked(showAlert);
const SCOPE = JSON.stringify(['https://warehouse.example.test', 'instance-a', 'user-a']);
const STAFF = { userProfile: { id: 'user-a', name: 'Asha Example', role: 'staff' } };

// ---------------------------------------------------------------------------
// Rows. No two share a value in a sorted column.
// ---------------------------------------------------------------------------

const customer = (id: string, name: string, averageAge: number, stock: number, over: number) => ({
  customer_id: id,
  customer_name: name,
  total_stock: stock,
  average_age_days: averageAge,
  oldest_stock_days: averageAge + 50,
  items_over_365_days: over,
  aging_distribution: {},
});
const CUSTOMERS = [
  customer('c1', 'Riverbank Produce', 400, 80, 2),
  customer('c2', 'Green Valley Traders', 50, 300, 0),
  customer('c3', 'Sunrise Agro Foods', 200, 120, 1),
  customer('c4', 'Hillside Produce Co', 130, 50, 0),
];
// The bar's "Over 364 days" bucket has 4 items; the RPC's count over 365 days says 9.
// The KPI must agree with the bar.
const BY_BUCKET = {
  '0-120': { item_count: 5, total_quantity: 300, percentage: 54.5 },
  '121-240': { item_count: 3, total_quantity: 120, percentage: 21.8 },
  '241-364': { item_count: 2, total_quantity: 50, percentage: 9.1 },
  '364+': { item_count: 4, total_quantity: 80, percentage: 14.6 },
};
const answerCustomers = {
  success: true,
  message: '',
  data: {
    summary: { total_customers: 4, total_items: 14, total_quantity: 550, oldest_stock_days: 450, average_age_days: 160, items_over_365_days: 9, qty_over_365_days: 70 },
    by_bucket: BY_BUCKET,
    by_customer: CUSTOMERS,
  },
};

const line = (grnId: string, number: string, item: string, stock: number, age: number, bucket: string, over: Record<string, unknown> = {}) => ({
  grn_id: grnId,
  gr_no: number,
  item_name: item,
  packaging: 'Bag',
  current_stock: stock,
  original_qty: stock + 10,
  weight: 0,
  rack: '',
  package_mark: '',
  grn_date: '2025-09-07',
  aging_days: age,
  aging_bucket: bucket,
  dispatch_info: { total_dispatched: 10, dispatch_count: 2, last_dispatch_date: '2026-09-01', days_since_last_dispatch: 41, avg_days_between_dispatches: 12.4 },
  ...over,
});
// Turmeric is stored as two lines of the same GRN (a bag and a crate), which open separately.
const LINES = [
  line('g1', 'A0010', 'Garlic', 30, 400, '364+'),
  line('g2', 'A0020', 'Cumin', 200, 150, '121-240'),
  line('g3', 'A0030', 'Turmeric', 10, 300, '241-364', { rack: 'R1' }),
  line('g4', 'A0011', 'Garlic', 20, 90, '0-120'),
  line('g3', 'A0030', 'Turmeric', 15, 300, '241-364', { rack: 'R2', packaging: 'Crate' }),
  line('g5', 'A0040', 'Red chilli', 120, 30, '0-120'),
];
const answerLines = {
  success: true,
  message: '',
  data: {
    summary: {
      total_items: 6, total_quantity: 395, total_weight_kg: 0, oldest_stock_days: 400, average_age_days: 210,
      items_over_365_days: 7, qty_over_365_days: 30, avg_dispatch_velocity_days: null, items_no_recent_dispatch: 0,
    },
    by_bucket: {
      '0-120': { item_count: 2, total_quantity: 140, total_weight: 0, percentage: 35.4 },
      '121-240': { item_count: 1, total_quantity: 200, total_weight: 0, percentage: 50.6 },
      '241-364': { item_count: 2, total_quantity: 25, total_weight: 0, percentage: 6.3 },
      '364+': { item_count: 1, total_quantity: 30, total_weight: 0, percentage: 7.6 },
    },
    items: LINES,
  },
};

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function makeStore(auth: unknown = STAFF, reportPrefs?: ReportPrefsState, theme: { preference: Mode; brand: Brand } = { preference: 'light', brand: 'orange' }) {
  return configureStore({
    reducer: {
      auth: (state: unknown = auth) => state,
      theme: (state = theme) => state,
      listFilters: listFilterReducer,
      reportPrefs: reportPrefsReducer,
    },
    preloadedState: reportPrefs ? { reportPrefs } : undefined,
  });
}
type Store = ReturnType<typeof makeStore>;


// Each test is a run of several taps, sheets and answers: under a full parallel run the first
// one, which draws the screen for the first time, can take longer than Jest's 5 seconds.
jest.setTimeout(30_000);

let restoreQueries: () => void;
beforeAll(() => {
  restoreQueries = makeQueryUpdatesImmediate();
});
afterAll(() => restoreQueries());
beforeEach(() => {
  // Only the calendar is fixed (Monday 12 October 2026, 10:00); timers run as usual.
  jest.useFakeTimers({
    now: new Date(2026, 9, 12, 10, 0),
    doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
  forgetQueries();
  jest.clearAllMocks();
  resetReportExportAvailability();
  sharePdf.mockResolvedValue({ success: true });
  mockParams = {};
  allAging.mockResolvedValue(answerCustomers as never);
  customerAging.mockResolvedValue(answerLines as never);
});
afterEach(() => {
  jest.useRealTimers();
  setLanguage('en');
});

type Host = ReturnType<typeof screen.getByTestId>;
const ALL = { includeHiddenElements: true } as const;
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text a host element shows, nested text included. */
const contentOf = (node: Host | string): string => (typeof node === 'string' ? node : node.children.map(contentOf).join(''));

/** The element and every host element below it: styles and the stand-in list have no query. */
function hostTree(root: Host | null): Host[] {
  const found: Host[] = [];
  const walk = (node: Host | string) => {
    if (typeof node === 'string') return;
    found.push(node);
    node.children.forEach(walk);
  };
  if (root) walk(root);
  return found;
}

/**
 * Draws the screen once its first answer is on it (`ready` is a text it shows by then) and returns what the
 * tests read and press. Controls are found by role and name; the few that have no role by their label.
 */
async function open(store: Store, ready: string | RegExp = /Last updated/) {
  mockStore = store;
  const user = userEvent.setup({ delay: 0 });
  await render(<StockAgingScreen />);
  await screen.findByText(ready, ALL);

  const buttons = (match: string | RegExp) => {
    const byRole = screen.queryAllByRole('button', { name: match, ...ALL });
    return byRole.length > 0 ? byRole : screen.queryAllByLabelText(match, ALL);
  };
  const control = (label: string) => {
    const found = buttons(label);
    if (found.length === 0) throw new Error(`No control labelled "${label}"`);
    return found[0];
  };
  const startingWith = (start: string) => new RegExp(`^${escapeRegExp(start)}`);
  const texts = () => screen.queryAllByText(/./, ALL).map(contentOf);
  const labels = () => screen.queryAllByLabelText(/./, ALL).map(node => node.props.accessibilityLabel as string);
  /** The item rows (buttons that open and close), with their state. */
  const toggles = () => screen.queryAllByRole('button', ALL).filter(node => typeof node.props.accessibilityState?.expanded === 'boolean');
  return {
    texts,
    labels,
    control,
    press: (label: string) => user.press(control(label)),
    pressStarting: (start: string, index = 0) => user.press(buttons(startingWith(start))[index]),
    has: (label: string) => buttons(label).length > 0,
    /** Customer names in the order the rows show them. */
    customers: () =>
      screen
        .queryAllByRole('button', { name: /, Average age /, ...ALL })
        .map(card => String(card.props.accessibilityLabel).split(', Average age ')[0]),
    /** Item names in the order the rows show them. */
    // The card is read as "Name · Word, ..." (WH-41); the lists in the tests are the item names.
    items: () => toggles().map(node => String(node.props.accessibilityLabel)).filter(label => !label.startsWith('GRN ')).map(label => label.split(',')[0].replace(/ · [^·]+$/, '')),
    /** GRN lines of the open items: their label's title and whether each is open. */
    lines: () => toggles().map(node => [String(node.props.accessibilityLabel), node.props.accessibilityState.expanded] as const).filter(([label]) => label.startsWith('GRN ')).map(([label, expanded]) => `${label.split(',')[0]}${expanded ? ' (open)' : ''}`),
    status: () => texts().find(text => text.includes('Last updated')),
    search: async (text: string) => {
      const field = screen.getByPlaceholderText(/^Search /);
      await user.clear(field);
      await user.type(field, text);
      // Submitting commits at once, without waiting for the field's 300 ms pause.
      await user.type(field, '', { submitEditing: true });
    },
    searchValue: () => screen.getByPlaceholderText(/^Search /).props.value as string,
    // The stand-in list is no scroll view that can be pulled, so its pull to refresh is called as the list would.
    refresh: () =>
      act(async () => {
        hostTree(screen.root).find(node => node.type === 'FlashList')!.props.refreshControl.props.onRefresh();
      }),
    bold: () => hostTree(screen.root).filter(node => node.type === 'Text' && StyleSheet.flatten(node.props.style)?.fontWeight === fontWeight.bold).map(contentOf),
  };
}

const DEFAULT_ORDER = ['Riverbank Produce', 'Sunrise Agro Foods', 'Hillside Produce Co', 'Green Valley Traders'];
const ITEMS_BY_AGE = ['Garlic', 'Turmeric', 'Cumin', 'Red chilli'];
const openGreenValley = () => {
  mockParams = { customerId: 'c2', customerName: 'Green Valley Traders' };
};

// ---------------------------------------------------------------------------

describe('stock aging, every customer', () => {
  it('asks once with no period, oldest average first, and its oldest-stock figure is the bar\'s over-364 bucket', async () => {
    const view = await open(makeStore());
    // Today's stock: no dates, and no arguments at all.
    expect(allAging.mock.calls).toEqual([[]]);
    expect(customerAging).not.toHaveBeenCalled();
    expect(view.customers()).toEqual(DEFAULT_ORDER);
    // No range in the status line.
    expect(view.status()).toBe('Last updated 10:00 am');
    expect(view.has('Sorted by Average age, highest first. Change sort')).toBe(true);
    expect(view.labels().filter(label => label.startsWith('Period'))).toEqual([]);

    // The server counts stock lines (lots): total_items (14) and by_bucket['364+'].item_count (4), named
    // as lots in the bucket's own words; not the RPC's items_over_365_days (9), which counts from 365.
    // An item on two old lots counts twice here, so the tiles do not say "Items" (a customer's screen does).
    expect(view.labels()).toEqual(expect.arrayContaining(['Stock lots: 14', 'Average age: 160 days', 'Lots over 364 days: 4']));
    expect(view.labels()).not.toContain('Lots over 364 days: 9');
    expect(view.labels()).not.toContain('Items: 14');
    expect(view.labels()).not.toContain('Items over 364 days: 4');
    // The note about counting by item name belongs to a customer's item cards, not to lots.
    expect(view.texts()).not.toContain('Items are counted by item name.');
    expect(view.labels()).not.toContain('Over 364 days: 4');
    expect(view.labels().filter(label => label.startsWith('Over 1 year'))).toEqual([]);
    expect(view.texts()).toEqual(expect.arrayContaining(['Stock age', '0–120 days', '121–240 days', '241–364 days', 'Over 364 days']));
  });

  it('orders the rows by the field chosen in the sort sheet, and the other direction reverses them', async () => {
    const view = await open(makeStore());
    await view.press('Sorted by Average age, highest first. Change sort');
    await view.press('Stock');
    expect(view.customers()).toEqual(['Green Valley Traders', 'Sunrise Agro Foods', 'Riverbank Produce', 'Hillside Produce Co']);
    await view.press('Lowest first');
    expect(view.customers()).toEqual(['Hillside Produce Co', 'Riverbank Produce', 'Sunrise Agro Foods', 'Green Valley Traders']);
    // The field changed and the direction was kept: A to Z.
    await view.press('Customer');
    expect(view.customers()).toEqual(['Green Valley Traders', 'Hillside Produce Co', 'Riverbank Produce', 'Sunrise Agro Foods']);
    await view.press('Close');
    expect(view.has('Sorted by Customer, A to Z. Change sort')).toBe(true);
    // Sorting is done on the rows already read: nothing more is asked.
    expect(allAging).toHaveBeenCalledTimes(1);
  });

  it('narrows to the customers a search finds, in bold, and Clear all brings the rest back with the sort kept', async () => {
    const view = await open(makeStore());
    await view.press('Sorted by Average age, highest first. Change sort');
    await view.press('Stock');
    await view.press('Close');

    await view.search('produce');
    expect(view.customers()).toEqual(['Riverbank Produce', 'Hillside Produce Co']);
    expect(view.bold()).toEqual(['Produce', 'Produce']);
    expect(view.status()).toBe('Showing 2 of 4 · Last updated 10:00 am');
    // The figures are the whole stock's, not what the search leaves.
    expect(view.labels()).toContain('Lots over 364 days: 4');

    await view.press('Clear all filters and the search');
    expect(view.customers()).toEqual(['Green Valley Traders', 'Sunrise Agro Foods', 'Riverbank Produce', 'Hillside Produce Co']);
    expect(view.searchValue()).toBe('');
    expect(view.bold()).toEqual([]);
    expect(view.has('Sorted by Stock, highest first. Change sort')).toBe(true);
    expect(allAging).toHaveBeenCalledTimes(1);
  });

  it('gives each customer its average age alone, on up to two lines: no "over 1 year" count', async () => {
    const view = await open(makeStore());
    // Average ages 400, 200, 130 and 50 days; Riverbank has 2 lines over 365 days and Sunrise 1.
    const subtitles = screen.getAllByText(/^Average age /);
    expect(subtitles.map(contentOf)).toEqual(['Average age 400 days', 'Average age 200 days', 'Average age 130 days', 'Average age 50 days']);
    // The drawn subtitle may wrap to a second line rather than be cut.
    subtitles.forEach(subtitle => expect(subtitle).toHaveProp('numberOfLines', 2));
    expect(view.texts().filter(text => /over 1 year/i.test(text))).toEqual([]);
    expect(view.labels().filter(label => /over 1 year/i.test(label))).toEqual([]);
    expect(view.has('Riverbank Produce, Average age 400 days, 80 units, Average: Over 364 days')).toBe(true);
  });

  it('tags each customer with the bucket of its average age, saying it is the average', async () => {
    await open(makeStore());
    const tokens = getTokens('orange', 'light');
    // Average ages 400, 200, 130 and 50 days.
    expect(screen.queryAllByLabelText(/^Average: /)).toEqual([]);
    const tags = screen.getAllByLabelText(/^Average: /, { includeHiddenElements: true });
    expect(tags.map(contentOf)).toEqual(['Average: Over 364 days', 'Average: 121–240 days', 'Average: 121–240 days', 'Average: 0–120 days']);
    expect(tags.map(tag => StyleSheet.flatten(tag.props.style)?.backgroundColor)).toEqual([
      tokens.status.negative.background,
      tokens.status.informative.background,
      tokens.status.informative.background,
      tokens.status.positive.background,
    ]);
  });

  it('opens a customer as a route and remembers it; after a restart the sort and that customer are back', async () => {
    const store = makeStore();
    const view = await open(store);
    await view.press('Sorted by Average age, highest first. Change sort');
    await view.press('Customer');
    await view.press('A to Z');
    await view.press('Close');
    const byName = ['Green Valley Traders', 'Hillside Produce Co', 'Riverbank Produce', 'Sunrise Agro Foods'];
    expect(view.customers()).toEqual(byName);
    expect(view.texts()).not.toContain('Last opened');

    await view.pressStarting('Riverbank Produce, ');
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/reports/stock-aging', params: { customerId: 'c1', customerName: 'Riverbank Produce' } });
    expect(store.getState().reportPrefs.byScope[SCOPE].lastCustomer).toEqual({ 'stock-aging': { id: 'c1', name: 'Riverbank Produce' } });

    // A restart: the screen is gone, the answers in memory are gone, and only the
    // persisted choices come back, read as the app reads them from the phone.
    await screen.unmount();
    forgetQueries();
    allAging.mockClear();
    const stored = sanitizeReportPrefs(JSON.parse(JSON.stringify(store.getState().reportPrefs)));
    const again = await open(makeStore(STAFF, stored));
    expect(allAging.mock.calls).toEqual([[]]);
    expect(again.customers()).toEqual(byName);
    expect(again.has('Sorted by Customer, A to Z. Change sort')).toBe(true);
    expect(again.texts()).toEqual(expect.arrayContaining(['Last opened', 'Riverbank Produce']));

    await again.press('Last opened: Riverbank Produce');
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/reports/stock-aging', params: { customerId: 'c1', customerName: 'Riverbank Produce' } });
  });

  it('keeps the rows when a refresh fails, and says they are not current', async () => {
    const view = await open(makeStore());
    allAging.mockResolvedValueOnce({ success: false, message: 'Could not reach the facility' } as never);
    await view.refresh();
    expect(allAging).toHaveBeenCalledTimes(2);
    expect(view.customers()).toEqual(DEFAULT_ORDER);
    // The service's own words for a failure are not shown; the screen's are (useReportQuery).
    expect(view.texts()).toEqual(expect.arrayContaining(["Couldn't update. These figures were loaded earlier.", "Couldn't load stock aging. Check your connection and try again."]));
  });

  it('says what failed and why when the report could not be read', async () => {
    allAging.mockResolvedValue({ success: false, message: 'The facility refused this report.' } as never);
    const view = await open(makeStore(), 'Try again');
    // Not an access refusal: the screen's own words, not the service's.
    expect(view.texts()).toEqual(expect.arrayContaining(["Couldn't load stock aging", "Couldn't load stock aging. Check your connection and try again.", 'Try again']));
    expect(view.texts()).not.toContain('The facility refused this report.');
  });
});

describe('stock aging, one customer', () => {
  it('asks for the customer alone, oldest item first, with the figures of the whole stock', async () => {
    openGreenValley();
    const view = await open(makeStore());
    expect(customerAging.mock.calls).toEqual([[{ customerId: 'c2' }]]);
    expect(allAging).not.toHaveBeenCalled();
    expect(view.items()).toEqual(ITEMS_BY_AGE);
    expect(view.status()).toBe('Last updated 10:00 am');
    // The server's total_items says 6, which counts stock lines (Garlic and Turmeric are on two
    // lines each). The tile counts what the cards below show: 4 items.
    // "Items over 364 days" counts the items with a lot in that bucket: Garlic alone (its 400-day
    // line). The server's by_bucket['364+'].item_count (1) counts lines and happens to agree here;
    // items_over_365_days says 7. The test below has an item with two such lots.
    expect(view.items()).toHaveLength(4);
    expect(view.labels()).toEqual(expect.arrayContaining(['Items: 4', 'Items over 364 days: 1']));
    expect(view.labels()).not.toContain('Items: 6');
    // A customer's items are grouped by name (there is no stable item id): the screen says so, once.
    expect(view.texts().filter(text => text === 'Items are counted by item name.')).toHaveLength(1);
    expect(view.labels().filter(label => label.startsWith('Stock lots') || label.startsWith('Lots over'))).toEqual([]);
    // The tag on an item gives its oldest line's age, and says so.
    expect(view.texts()).toEqual(expect.arrayContaining(['Oldest 400 days', 'Oldest 300 days', 'Oldest 150 days', 'Oldest 30 days']));
  });

  it('orders the items by age, stock or name, and the other direction reverses them', async () => {
    openGreenValley();
    const view = await open(makeStore());
    await view.press('Sorted by Age, highest first. Change sort');
    await view.press('Stock');
    expect(view.items()).toEqual(['Cumin', 'Red chilli', 'Garlic', 'Turmeric']);
    await view.press('Item');
    // The direction was kept: Z to A.
    expect(view.items()).toEqual(['Turmeric', 'Red chilli', 'Garlic', 'Cumin']);
    await view.press('A to Z');
    expect(view.items()).toEqual(['Cumin', 'Garlic', 'Red chilli', 'Turmeric']);
    await view.press('Age');
    expect(view.items()).toEqual(['Red chilli', 'Cumin', 'Turmeric', 'Garlic']);
    await view.press('Close');
    expect(customerAging).toHaveBeenCalledTimes(1);
  });

  it('narrows to the lines of one age bucket, and Clear all brings the rest back with the sort kept', async () => {
    openGreenValley();
    const view = await open(makeStore());
    await view.press('Sorted by Age, highest first. Change sort');
    await view.press('Stock');
    await view.press('Close');

    await view.press('Filter by stock age');
    await view.press('0–120 days');
    // Garlic keeps only its 90-day line (20 units), Red chilli its one line.
    expect(view.items()).toEqual(['Red chilli', 'Garlic']);
    expect(view.labels()).toEqual(expect.arrayContaining(['Garlic · Bag, 1 GRN, 20 units, oldest 90 days']));
    expect(view.status()).toBe('Showing 2 of 4 · Last updated 10:00 am');
    expect(view.has('Stock age: 0–120 days. Change')).toBe(true);

    await view.press('Clear all filters and the search');
    expect(view.items()).toEqual(['Cumin', 'Red chilli', 'Garlic', 'Turmeric']);
    expect(view.has('Sorted by Stock, highest first. Change sort')).toBe(true);
    expect(customerAging).toHaveBeenCalledTimes(1);
  });

  it('searches the item names and the GRN numbers, and names a GRN found inside a closed item', async () => {
    openGreenValley();
    const view = await open(makeStore());
    await view.search('garlic');
    expect(view.items()).toEqual(['Garlic']);
    expect(view.labels()).toContain('Garlic · Bag, 2 GRNs, 50 units, oldest 400 days');

    await view.search('a0011');
    expect(view.items()).toEqual(['Garlic']);
    expect(view.labels()).toContain('Garlic · Bag, 1 GRN, 20 units, oldest 90 days, GRN A0011');
    expect(view.bold()).toEqual(['A0011']);

    await view.search('a0030');
    expect(view.items()).toEqual(['Turmeric']);
    expect(view.status()).toBe('Showing 1 of 4 · Last updated 10:00 am');
  });

  it('opens an item and each of its lines on its own, two lines of one GRN included, and a line opens its GRN', async () => {
    const animate = jest.spyOn(LayoutAnimation, 'configureNext');
    openGreenValley();
    const view = await open(makeStore());
    expect(view.lines()).toEqual([]);

    await view.pressStarting('Turmeric, ');
    expect(view.lines()).toEqual(['GRN A0030 · Rack R1', 'GRN A0030 · Rack R2']);
    expect(animate).toHaveBeenLastCalledWith(EXPAND_ANIMATION);

    // Only the line pressed opens, though both are on GRN A0030.
    await view.pressStarting('GRN A0030 · Rack R2, ');
    expect(view.lines()).toEqual(['GRN A0030 · Rack R1', 'GRN A0030 · Rack R2 (open)']);
    expect(view.texts().filter(text => text === 'View GRN A0030')).toHaveLength(1);
    // The details are key-value cells, which stack at large text.
    const detailKeys = ['Received quantity', 'Package mark', 'Dispatched', 'Last dispatch', 'Average time between dispatches'];
    const detailValues = ['25', '—', '10 in 2 dispatches', '01/09/26', '12 days'];
    const shown = view.texts();
    expect(shown.slice(shown.indexOf('Received quantity')).filter(text => [...detailKeys, ...detailValues].includes(text))).toEqual([
      'Received quantity', '25', 'Package mark', '—', 'Dispatched', '10 in 2 dispatches', 'Last dispatch', '01/09/26', 'Average time between dispatches', '12 days',
    ]);
    // A screen reader is given the date in words.
    expect(view.labels().filter(label => detailKeys.some(key => label.startsWith(`${key}, `)))).toEqual([
      'Received quantity, 25',
      'Package mark, —',
      'Dispatched, 10 in 2 dispatches',
      'Last dispatch, 1 Sep 2026',
      'Average time between dispatches, 12 days',
    ]);

    await view.pressStarting('GRN A0030 · Rack R1, ');
    expect(view.lines()).toEqual(['GRN A0030 · Rack R1 (open)', 'GRN A0030 · Rack R2 (open)']);
    await view.pressStarting('GRN A0030 · Rack R2, ');
    expect(view.lines()).toEqual(['GRN A0030 · Rack R1 (open)', 'GRN A0030 · Rack R2']);

    await view.pressStarting('View GRN A0030');
    expect(mockRouterPush).toHaveBeenCalledWith('/grn-details/g3');

    // Another item opens without touching this one's lines.
    await view.pressStarting('Garlic · Bag, ');
    expect(view.lines()).toEqual(['GRN A0010', 'GRN A0011', 'GRN A0030 · Rack R1 (open)', 'GRN A0030 · Rack R2']);
    animate.mockRestore();
  });

  it('asks nothing for a customer account whose route names a customer it is not assigned', async () => {
    mockParams = { customerId: 'c9', customerName: 'Riverbank Produce' };
    const account = { userProfile: { id: 'user-a', role: 'customer', assignedCustomerIds: ['c1'], assignedCustomers: [{ id: 'c1', name: 'Green Valley Traders', active: true }] } };
    const view = await open(makeStore(account), 'No customer linked');
    expect(allAging).not.toHaveBeenCalled();
    expect(customerAging).not.toHaveBeenCalled();
    expect(view.texts()).toContain('No customer linked');
    expect(view.texts()).not.toContain('Riverbank Produce');
    expect(view.has('Try again')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// A stock of one reads "1 unit"; the Items tile counts the item cards
// ---------------------------------------------------------------------------

describe('stock aging, units and the Items tile', () => {
  // Seed Item 01 has a stock of one, Seed Item 02 a stock of two: the wording must differ.
  const SEED = {
    success: true,
    message: '',
    data: {
      ...answerLines.data,
      summary: { ...answerLines.data.summary, total_items: 2 },
      items: [line('g1', 'A0001', 'Seed Item 01', 1, 11, '0-120'), line('g2', 'A0002', 'Seed Item 02', 2, 40, '0-120')],
    },
  };

  it('every customer: a customer with a stock of one says "1 unit", one with more says "units"', async () => {
    allAging.mockResolvedValue({ ...answerCustomers, data: { ...answerCustomers.data, by_customer: [customer('c5', 'Single Bag Traders', 50, 1, 0), CUSTOMERS[1]] } } as never);
    const view = await open(makeStore());
    expect(view.customers()).toEqual(['Green Valley Traders', 'Single Bag Traders']);
    // The word under each figure, in the order of the cards.
    expect(view.texts().filter(text => text === 'unit' || text === 'units')).toEqual(['units', 'unit']);
    expect(view.labels()).toEqual(
      expect.arrayContaining(['Single Bag Traders, Average age 50 days, 1 unit, Average: 0–120 days', 'Green Valley Traders, Average age 50 days, 300 units, Average: 0–120 days'])
    );
    expect(view.labels().filter(label => label.includes(' 1 units'))).toEqual([]);
  });

  it('one customer: the card, the stock label under the figure and the lot line say "1 unit"', async () => {
    openGreenValley();
    customerAging.mockResolvedValue(SEED as never);
    const view = await open(makeStore());
    expect(view.items()).toEqual(['Seed Item 02', 'Seed Item 01']);
    expect(view.labels()).toEqual(
      expect.arrayContaining(['Seed Item 01 · Bag, 1 GRN, 1 unit, oldest 11 days', 'Seed Item 02 · Bag, 1 GRN, 2 units, oldest 40 days'])
    );
    // The word under each figure, in the order of the cards.
    expect(view.texts().filter(text => text === 'unit' || text === 'units')).toEqual(['units', 'unit']);

    await view.pressStarting('Seed Item 01 · Bag, ');
    await view.pressStarting('Seed Item 02 · Bag, ');
    // (A pressable repeats its label on the wrappers React draws around it: each is listed once.)
    const lots = [...new Set(view.labels().filter(label => label.startsWith('GRN A000')))];
    expect(lots.sort()).toEqual(['GRN A0001, received 7 Sep 2025, 11 days in storage, 1 unit', 'GRN A0002, received 7 Sep 2025, 40 days in storage, 2 units']);
    expect(view.labels().filter(label => label.endsWith(', 1 units'))).toEqual([]);
  });

  it('one customer in Gujarati: the noun does not change, and is written once', async () => {
    setLanguage('gu');
    openGreenValley();
    customerAging.mockResolvedValue(SEED as never);
    const view = await open(makeStore(), /Seed Item 01/);
    expect(view.labels()).toEqual(
      expect.arrayContaining([
        'Seed Item 01 · Bag, ૧ આવક પાવતી, ૧ નંગ, સૌથી જૂનો માલ ૧૧ દિવસથી',
        'Seed Item 02 · Bag, ૧ આવક પાવતી, ૨ નંગ, સૌથી જૂનો માલ ૪૦ દિવસથી',
      ])
    );
    expect(view.texts().filter(text => text === 'નંગ')).toEqual(['નંગ', 'નંગ']);
    await view.pressStarting('Seed Item 01 · Bag, ');
    expect([...new Set(view.labels().filter(label => label.startsWith('આવક પાવતી A0001')))]).toEqual(['આવક પાવતી A0001, આવક તા. ૭ સપ્ટે ૨૦૨૫, ૧૧ દિવસથી પડ્યો છે, ૧ નંગ']);
  });

  it('one customer: the Items tile counts the item cards, whatever the search or the filter leaves', async () => {
    openGreenValley();
    const view = await open(makeStore());
    // 6 stock lines on 4 items: Garlic and Turmeric are each on two lines.
    expect(answerLines.data.items).toHaveLength(6);
    expect(view.items()).toHaveLength(4);
    expect(view.labels()).toContain('Items: 4');

    await view.search('garlic');
    expect(view.items()).toEqual(['Garlic']);
    expect(view.status()).toBe('Showing 1 of 4 · Last updated 10:00 am');
    expect(view.labels()).toContain('Items: 4');

    await view.press('Clear all filters and the search');
    await view.press('Filter by stock age');
    await view.press('0–120 days');
    expect(view.items()).toEqual(['Garlic', 'Red chilli']);
    expect(view.labels()).toContain('Items: 4');
  });

  it('one customer: "Items over 364 days" counts items, so an item with two lots over 364 days counts once, whatever the search or the filter leaves', async () => {
    openGreenValley();
    // Garlic is on two lots over 364 days (400 and 420 days) and one of 90 days; Turmeric, Cumin and
    // Red chilli have none. The server counts lines: 2 in the 364+ bucket.
    const lots = [
      line('g1', 'A0010', 'Garlic', 30, 400, '364+'),
      line('g6', 'A0012', 'Garlic', 25, 420, '364+'),
      line('g4', 'A0011', 'Garlic', 20, 90, '0-120'),
      line('g3', 'A0030', 'Turmeric', 10, 300, '241-364'),
      line('g2', 'A0020', 'Cumin', 200, 150, '121-240'),
      line('g5', 'A0040', 'Red chilli', 120, 30, '0-120'),
    ];
    customerAging.mockResolvedValue({
      ...answerLines,
      data: { ...answerLines.data, by_bucket: { ...answerLines.data.by_bucket, '364+': { item_count: 2, total_quantity: 55, total_weight: 0, percentage: 12 } }, items: lots },
    } as never);
    const view = await open(makeStore());
    expect(view.items()).toEqual(['Garlic', 'Turmeric', 'Cumin', 'Red chilli']);
    // A broken screen shows the server's 2 (lines).
    expect(view.labels()).toEqual(expect.arrayContaining(['Items: 4', 'Items over 364 days: 1']));
    expect(view.labels()).not.toContain('Items over 364 days: 2');

    // A search that hides Garlic: the tile is the whole stock's, not what is left (a broken one would say 0).
    await view.search('cumin');
    expect(view.items()).toEqual(['Cumin']);
    expect(view.status()).toBe('Showing 1 of 4 · Last updated 10:00 am');
    expect(view.labels()).toContain('Items over 364 days: 1');

    // So is the stock age filter: 121–240 days leaves Cumin only.
    await view.press('Clear all filters and the search');
    await view.press('Filter by stock age');
    await view.press('121–240 days');
    expect(view.items()).toEqual(['Cumin']);
    expect(view.labels()).toContain('Items over 364 days: 1');
  });

  it('every customer: the lots tile is still the server\'s figure, as the list has customers and no items to count', async () => {
    const view = await open(makeStore());
    expect(view.customers()).toHaveLength(4);
    expect(view.labels()).toContain('Stock lots: 14');
  });
});

const MODES: Mode[] = ['light', 'dark'];
describe.each(BRANDS.flatMap(brand => MODES.map(mode => [brand, mode] as const)))('stock aging in %s %s', (brand, mode) => {
  const t = getTokens(brand, mode);
  const backgrounds = () =>
    hostTree(screen.root).map(node => {
      const style = typeof node.props.style === 'function' ? node.props.style({ pressed: false }) : node.props.style;
      return StyleSheet.flatten(style)?.backgroundColor;
    });

  it('every customer: rows, bar and figures on theme tokens', async () => {
    const view = await open(makeStore(STAFF, undefined, { preference: mode, brand }));
    expect(backgrounds()).toEqual(expect.arrayContaining([t.background.base, t.surface.card, t.status.positive.element, t.status.negative.element]));
    expect(view.customers()).toEqual(DEFAULT_ORDER);
  });

  it('one customer: an open item and an open line on theme tokens', async () => {
    openGreenValley();
    const view = await open(makeStore(STAFF, undefined, { preference: mode, brand }));
    await view.pressStarting('Garlic · Bag, ');
    await view.pressStarting('GRN A0010, ');
    expect(backgrounds()).toEqual(expect.arrayContaining([t.background.base, t.surface.card, t.brand.subtle, t.status.negative.background]));
    expect(view.lines()).toEqual(['GRN A0010 (open)', 'GRN A0011']);
  });
});

// ---------------------------------------------------------------------------
// The report PDF
// ---------------------------------------------------------------------------

const PDF_URL = 'https://warehouse.example.test/storage/v1/object/sign/documents/report/r.pdf?token=fictional';
const NOT_AVAILABLE = 'This report is not available to your account as a PDF.';
const NEEDS_UPDATE = "This facility's server needs an update before reports can be shared as PDF.";

/**
 * The header's export action sends exactly `request` (a field it leaves out is
 * not sent at all) and is busy until the file is shared under `filename`; a
 * 403 is said in an alert and the action stays; a server without report PDFs
 * is said once and the action goes.
 */
async function sharesThePdf(view: Awaited<ReturnType<typeof open>>, request: Record<string, unknown>, filename: string, label = 'Share PDF') {
  let answer!: (result: ReportPdfResult) => void;
  makePdf.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  await view.press(label);
  await waitFor(() => expect(makePdf.mock.calls).toEqual([[request]]));
  for (const field of ['customer_id', 'from', 'to', 'sort']) {
    if (!(field in request)) expect(makePdf.mock.calls[0][0]).not.toHaveProperty(field);
  }
  await waitFor(() => expect(view.control(label)).toBeBusy());
  expect(sharePdf).not.toHaveBeenCalled();
  answer({ success: true, pdfUrl: PDF_URL });
  await waitFor(() => expect(sharePdf.mock.calls).toEqual([[PDF_URL, filename]]));
  await waitFor(() => expect(view.control(label)).not.toBeBusy());
  expect(alert).not.toHaveBeenCalled();

  makePdf.mockResolvedValueOnce({ success: false, reason: 'forbidden', error: NOT_AVAILABLE });
  await view.press(label);
  await waitFor(() => expect(alert.mock.calls).toEqual([["Couldn't create the PDF", NOT_AVAILABLE]]));
  expect(sharePdf).toHaveBeenCalledTimes(1);
  expect(view.has(label)).toBe(true);

  makePdf.mockResolvedValueOnce({ success: false, reason: 'server-outdated', error: NEEDS_UPDATE });
  await view.press(label);
  await waitFor(() => expect(alert.mock.calls[1]).toEqual(["Couldn't create the PDF", NEEDS_UPDATE]));
  await waitFor(() => expect(view.has(label)).toBe(false));
}

describe('stock aging, the report PDF', () => {
  it('every customer: shares the sort on screen as the PDF names it, with no customer and no dates', async () => {
    const view = await open(makeStore());
    await view.press('Sorted by Average age, highest first. Change sort');
    await view.press('Customer');
    await view.press('Close');
    expect(view.has('Sorted by Customer, Z to A. Change sort')).toBe(true);
    await sharesThePdf(view, { report: 'stock-aging', sort: { field: 'customer', order: 'desc' } }, 'Stock_aging_All_customers.pdf');
  });

  it('one customer: shares that customer and the sort on screen, with no dates', async () => {
    openGreenValley();
    const view = await open(makeStore());
    // The screen's "Age" is the PDF's age column.
    expect(view.has('Sorted by Age, highest first. Change sort')).toBe(true);
    await sharesThePdf(
      view,
      { report: 'stock-aging', customer_id: 'c2', sort: { field: 'age', order: 'desc' } },
      'Stock_aging_Green_Valley_Traders.pdf'
    );
  });
});

describe('stock aging, the report PDF of what the screen shows', () => {
  const BASE = { report: 'stock-aging', customer_id: 'c2', sort: { field: 'age', order: 'desc' } };
  const answerDialog = (text: string) =>
    act(async () => {
      pressAlertButton(alert, text);
    });

  it('one customer: sends the Stock age choice as the bucket, and none for All', async () => {
    openGreenValley();
    makePdf.mockResolvedValue({ success: true, pdfUrl: PDF_URL });
    const view = await open(makeStore());
    await view.press('Share PDF');
    expect(makePdf.mock.calls).toEqual([[BASE]]);

    await view.press('Filter by stock age');
    await view.press('Over 364 days');
    makePdf.mockClear();
    await view.press('Share PDF');
    // A broken screen sends no bucket, and the PDF lists the stock of every age.
    expect(makePdf.mock.calls).toEqual([[{ ...BASE, bucket: 'over-364' }]]);

    await view.press('Stock age: Over 364 days. Change');
    await view.press('0–120 days');
    makePdf.mockClear();
    await view.press('Share PDF');
    expect(makePdf.mock.calls).toEqual([[{ ...BASE, bucket: '0-120' }]]);
    await waitFor(() => expect(sharePdf).toHaveBeenLastCalledWith(PDF_URL, 'Stock_aging_Green_Valley_Traders.pdf'));
    expect(alert).not.toHaveBeenCalled();
  });

  it('one customer with a search and a stock age: asks first to share without the search, then sends the bucket only', async () => {
    openGreenValley();
    makePdf.mockResolvedValue({ success: true, pdfUrl: PDF_URL });
    const view = await open(makeStore());
    await view.press('Filter by stock age');
    await view.press('0–120 days');
    await view.search('garlic');
    expect(view.items()).toEqual(['Garlic']);
    await view.press('Share PDF');
    // The PDF keeps the stock age, so it is not called all the stock (review Step 3 M1).
    expect(alertTexts(alert)).toEqual([
      ['Share without the search?', 'The PDF will list every row your other choices keep, not only the 1 matching "garlic".'],
    ]);
    expect(makePdf).not.toHaveBeenCalled();
    await answerDialog('Share without the search');
    await waitFor(() => expect(makePdf.mock.calls).toEqual([[{ ...BASE, bucket: '0-120' }]]));
  });
});
