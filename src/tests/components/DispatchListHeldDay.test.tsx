/**
 * The day heading held under the column headings of the Dispatches list's one-line view sorted by date (WH-673,
 * design section 21). The real list, held heading, header-fold hook, filter hook, store and dispatch service; only the
 * server's answers are stand-ins. The list stand-in places its rows as the real one does: it says where each row is
 * (getLayout, getFirstItemOffset), reports each commit, and scrolls. The header stand-in reports its two heights and
 * has the view's step button. Fictional data.
 */
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { configureStore } from '@reduxjs/toolkit';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import DispatchFlashList from '@/components/lists/DispatchFlashList';
import { advanceSessionGeneration } from '@/config/sessionLifecycle';
import listFilterReducer, { applyListFilters } from '@/store/slices/listFilterSlice';
import { space } from '@/theme/tokens';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() }, useFocusEffect: jest.fn() }));

/** The heights the list stand-in gives its rows. */
const mockDayHeight = 40;
const mockRowHeight = 100;
jest.mock('@shopify/flash-list', () => {
  const React = require('react');
  const { StyleSheet } = require('react-native');
  return {
    FlashList: React.forwardRef((props: Record<string, any>, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => {
        const height = (row: { type: string }) => (row.type === 'header' ? mockDayHeight : mockRowHeight);
        return {
          getFirstItemOffset: () => StyleSheet.flatten(props.contentContainerStyle)?.paddingTop ?? 0,
          getLayout: (index: number) =>
            index < props.data.length
              ? { x: 0, y: props.data.slice(0, index).reduce((sum: number, row: { type: string }) => sum + height(row), 0), width: 392, height: height(props.data[index]) }
              : undefined,
          scrollToOffset: ({ offset }: { offset: number }) =>
            props.onScroll({ nativeEvent: { contentOffset: { x: 0, y: offset }, contentSize: { width: 392, height: 5000 }, layoutMeasurement: { width: 392, height: 600 } } }),
        };
      });
      React.useLayoutEffect(() => {
        props.onCommitLayoutEffect?.();
      });
      return React.createElement(
        'FlashList',
        props,
        props.data.map((item: unknown, index: number) =>
          React.createElement(React.Fragment, { key: props.keyExtractor(item, index) }, props.renderItem({ item, index }))
        )
      );
    }),
  };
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
jest.mock('@/features/filters/components/FilteredListHeader', () => ({
  FilteredListHeader: ({ scrollAway, expand }: { scrollAway: any; expand: { onToggle: () => void } }) => {
    const { Text, View } = require('react-native');
    return (
      <>
        <View testID="title-row" onLayout={scrollAway.onTitleLayout} />
        <View testID="folding-rows" onLayout={scrollAway.onRowsLayout} />
        <Text onPress={expand.onToggle}>next step</Text>
      </>
    );
  },
  filteredEmptyProps: () => ({}),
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
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canCreate: true, canUpdate: true, isCustomer: false }) }));
// The same object each time, as the hook's memo gives: a new list of customers would read the dispatches again.
const mockAccess = { canManageOrders: true, isCustomerAccount: false, assignedCustomerIds: [] as string[] };
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => mockAccess }));
const makeStore = () =>
  configureStore({
    reducer: {
      listFilters: listFilterReducer,
      auth: (state: unknown = { userProfile: { id: 'profile-fictional', name: 'Asha Fictional', role: 'staff', assignedCustomers: [] } }) => state,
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
const NOBODY = 'customer-fictional-9';

const dispatchOf = (id: string, disp_no: string, disp_date: string, customer_id = ORCHARD) => ({
  id,
  disp_no,
  disp_date,
  customer_id,
  customer_name: customer_id === ORCHARD ? 'Fictional Orchard' : 'Fictional Mills',
  registration: 'GJ01AB1234',
  items: [
    { item_id: `item-${id}`, item_name: 'Fictional Rice', disp_qty: 20, grn_qty: 100, grn_item_id: `lot-${id}`, grn_id: `grn-${id}`, gr_no: '0161', weight: 50, packaging: 'Bag', rack: null, package_mark: null, grn_customer_id: customer_id, grn_customer_name: 'Fictional Orchard', can_open_grn: true },
  ],
});
/** Three days, one dispatch each. In the list's content (under its top padding): headings at 0, 140 and 280. */
const ROWS = [dispatchOf('d1', '0412', '2026-10-01'), dispatchOf('d2', '0409', '2026-09-28', MILLS), dispatchOf('d3', '0405', '2026-09-27')];
const FIRST = '01/10/26';
const SECOND = '28/09/26';
const THIRD = '27/09/26';
const TOP = space.sm;

let mockRows = ROWS;
/** Set to hold the next answer back until it is called. */
let release: (() => void) | null = null;
let holdNext = false;
async function server(fn: string, args: unknown) {
  if (fn !== 'get_dispatch_list_with_items') {
    return { data: (args as { p_mode: string }).p_mode === 'suggest' ? { names: [] } : { outcome: 'none' }, error: null };
  }
  if (holdNext) {
    holdNext = false;
    await new Promise<void>(resolve => { release = resolve; });
  }
  const { p_filters, p_page } = args as { p_filters?: { customer_ids?: string[] }; p_page: number };
  const rows = mockRows.filter(row => !p_filters?.customer_ids || p_filters.customer_ids.includes(row.customer_id));
  return { data: { success: true, message: '', data: { dispatches: rows, pagination: { total_count: rows.length, current_page: p_page, total_pages: 1 } } }, error: null };
}

const hidden = { includeHiddenElements: true };
/** Lets the answers, the shared values and the animated styles settle. */
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });

const list = () => screen.root!.queryAll(node => (node.type as unknown) === 'FlashList')[0];
const held = () => screen.queryByTestId('held-day-heading', hidden);
type HeldStyle = { opacity: number; transform: { translateY: number }[] };
const heldStyle = () => (held()!.props.jestAnimatedStyle as { value: HeldStyle }).value;
/** The phone's layout of the held heading's own view. */
const layoutHeld = async () => {
  const node = held();
  if (!node) return;
  const inner = node.queryAll(found => found.props.onLayout !== undefined && found !== node)[0];
  await fireEvent(inner, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 392, height: mockDayHeight } } });
  await settle();
};
const scrollTo = async (y: number) => {
  await fireEvent(list(), 'scroll', {
    nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 392, height: 5000 }, layoutMeasurement: { width: 392, height: 600 } },
  });
  await settle();
  await layoutHeld();
};
/** What the list holds: the date seen and how far it is from the top of the list's area, or null for none. */
const heldSeen = () => {
  if (!held() || heldStyle().opacity === 0) return null;
  const dates = within(held()!).queryAllByText(/^\d\d\/\d\d\/\d\d$/, hidden);
  expect(dates).toHaveLength(1);
  return { date: String(dates[0].props.children), at: heldStyle().transform[0].translateY };
};

const draw = async () => {
  await render(<GestureHandlerRootView><DispatchFlashList /></GestureHandlerRootView>);
  await settle();
};
const apply = async (customers: string[], sort?: { field: string; order: 'asc' | 'desc' }) => {
  const values = customers.length ? { customers: customers.map(id => ({ id, label: 'Fictional Mills' })) } : {};
  await act(async () => {
    mockStore.dispatch(applyListFilters({ key: 'dispatch-list', values: values as never, sort }));
  });
  await settle();
};
const nextStep = async () => {
  await fireEvent.press(screen.getByText('next step'));
  await settle();
};

beforeEach(() => {
  advanceSessionGeneration();
  mockStore = makeStore();
  mockRows = ROWS;
  release = null;
  holdNext = false;
  mockRpc.mockReset().mockImplementation(server);
});

describe('the day heading held under the column headings (design section 21)', () => {
  it('holds nothing at the top of the list, then the day whose lines are at the top, both ways', async () => {
    await draw();
    expect(heldSeen()).toBeNull();
    await scrollTo(TOP - 1);
    expect(heldSeen()).toBeNull();

    await scrollTo(TOP);
    expect(heldSeen()).toEqual({ date: FIRST, at: 0 });
    await scrollTo(60);
    expect(heldSeen()).toEqual({ date: FIRST, at: 0 });
    await scrollTo(TOP + 160);
    expect(heldSeen()).toEqual({ date: SECOND, at: 0 });
    await scrollTo(TOP + 300);
    expect(heldSeen()).toEqual({ date: THIRD, at: 0 });
    await scrollTo(TOP + 160);
    expect(heldSeen()).toEqual({ date: SECOND, at: 0 });
    await scrollTo(0);
    expect(heldSeen()).toBeNull();
  });

  it("is pushed up and out by the next day's heading, which then takes its place", async () => {
    await draw();
    // The next heading's top is 140 under the first's: it reaches the held heading's foot at 100.
    await scrollTo(TOP + 100);
    expect(heldSeen()).toEqual({ date: FIRST, at: 0 });
    await scrollTo(TOP + 120);
    expect(heldSeen()).toEqual({ date: FIRST, at: -20 });
    await scrollTo(TOP + 139);
    expect(heldSeen()).toEqual({ date: FIRST, at: -39 });
    await scrollTo(TOP + 140);
    expect(heldSeen()).toEqual({ date: SECOND, at: 0 });
  });

  it('is not seen before the new day has been laid out: never the old date in the new one’s place', async () => {
    await draw();
    await scrollTo(60);
    expect(heldSeen()).toEqual({ date: FIRST, at: 0 });
    await fireEvent(list(), 'scroll', {
      nativeEvent: { contentOffset: { x: 0, y: TOP + 160 }, contentSize: { width: 392, height: 5000 }, layoutMeasurement: { width: 392, height: 600 } },
    });
    await settle();
    expect(heldSeen()).toBeNull();
    await layoutHeld();
    expect(heldSeen()).toEqual({ date: SECOND, at: 0 });
  });

  it('stands under the header and moves with it as it folds and comes back', async () => {
    await draw();
    await fireEvent(screen.getByTestId('title-row'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 392, height: 56 } } });
    await fireEvent(screen.getByTestId('folding-rows'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 392, height: 100 } } });
    await settle();

    // Folded away: the date is under the title row alone.
    await scrollTo(400);
    expect(heldSeen()).toEqual({ date: THIRD, at: 56 });
    // A scroll up brings the rows back: the date goes down with them.
    await scrollTo(340);
    expect(heldSeen()).toEqual({ date: THIRD, at: 156 });
  });

  it('is no control, and each date is read once, in its place', async () => {
    await draw();
    await scrollTo(TOP + 160);

    expect(heldSeen()).toEqual({ date: SECOND, at: 0 });
    // It takes the touch, so none reaches the line under it, and does nothing with it.
    expect(held()!.props.pointerEvents).toBe('auto');
    expect(held()!.props.onPress).toBeUndefined();
    expect(within(held()!).queryByRole('button', hidden)).not.toBeOnTheScreen();
    expect(screen.queryByTestId('held-day-heading')).not.toBeOnTheScreen();
    expect(screen.getAllByRole('header', { name: new RegExp(`^${SECOND}`) })).toHaveLength(1);
    expect(screen.getAllByRole('header', { name: new RegExp(`^${SECOND}`), ...hidden })).toHaveLength(2);
  });

  it('is held in both lines steps and not with the cards', async () => {
    await draw();
    await scrollTo(60);
    expect(heldSeen()).toEqual({ date: FIRST, at: 0 });

    await nextStep();
    await layoutHeld();
    expect(heldSeen()).toEqual({ date: FIRST, at: 0 });

    await nextStep();
    expect(screen.getByTestId('dispatch-card-d1', hidden)).toBeOnTheScreen();
    expect(held()).not.toBeOnTheScreen();
    await scrollTo(TOP + 160);
    expect(held()).not.toBeOnTheScreen();

    await nextStep();
    await layoutHeld();
    expect(heldSeen()).toEqual({ date: SECOND, at: 0 });
  });

  it('holds nothing sorted by number, and holds again sorted by date', async () => {
    await draw();
    await scrollTo(60);

    await apply([], { field: 'disp_no', order: 'asc' });
    expect(held()).not.toBeOnTheScreen();
    await scrollTo(TOP + 160);
    expect(held()).not.toBeOnTheScreen();

    await apply([], { field: 'disp_date', order: 'desc' });
    expect(heldSeen()).toBeNull();
    await scrollTo(60);
    expect(heldSeen()).toEqual({ date: FIRST, at: 0 });
  });

  it('is hidden with the rows while a change of customer covers them, and never shows the old day after', async () => {
    await draw();
    await scrollTo(60);
    expect(heldSeen()).toEqual({ date: FIRST, at: 0 });

    holdNext = true;
    await apply([MILLS]);
    expect(screen.getByTestId('list-rows-cover')).toBeOnTheScreen();
    expect(held()).not.toBeOnTheScreen();

    await act(async () => release!());
    await settle();
    await layoutHeld();
    expect(screen.queryByTestId('list-rows-cover')).not.toBeOnTheScreen();
    expect(heldSeen()).toBeNull();
    await scrollTo(60);
    expect(heldSeen()).toEqual({ date: SECOND, at: 0 });
  });

  it('shows the new date, never the old one, after a pull to refresh brings other rows', async () => {
    await draw();
    await scrollTo(60);
    expect(heldSeen()).toEqual({ date: FIRST, at: 0 });

    mockRows = [dispatchOf('d0', '0413', '2026-10-02'), ...ROWS];
    await act(async () => { await list().props.refreshControl.props.onRefresh(); });
    await settle();
    await layoutHeld();
    expect(heldSeen()?.date).not.toBe(FIRST);
    // A scroll is many events: the held heading takes its place on them.
    await scrollTo(59);
    await scrollTo(60);
    expect(heldSeen()).toEqual({ date: '02/10/26', at: 0 });
  });

  it('holds nothing when the rows come back at the top after a filter that matched nothing', async () => {
    await draw();
    await scrollTo(TOP + 160);
    expect(heldSeen()).toEqual({ date: SECOND, at: 0 });

    await apply([NOBODY]);
    expect(screen.root!.queryAll(node => (node.type as unknown) === 'FlashList')).toHaveLength(0);
    await apply([]);
    await layoutHeld();

    // A new list, at its top: no day heading lies over its first one.
    expect(screen.getByText('0412')).toBeOnTheScreen();
    expect(heldSeen()).toBeNull();
  });

  // No scroll to the top is asked for on this way back: the list was taken down by the failed load.
  it('holds nothing when the rows come back at the top after a load that failed', async () => {
    await draw();
    await scrollTo(TOP + 160);
    expect(heldSeen()).toEqual({ date: SECOND, at: 0 });

    mockRpc.mockImplementation(async () => ({ data: null, error: { message: 'Fictional failure' } }));
    await apply([ORCHARD]);
    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 8000 });
    expect(screen.root!.queryAll(node => (node.type as unknown) === 'FlashList')).toHaveLength(0);
    mockRpc.mockImplementation(server);
    await fireEvent.press(retry);
    await settle();
    await layoutHeld();

    expect(screen.getByText('0412')).toBeOnTheScreen();
    expect(heldSeen()).toBeNull();
  });
});
