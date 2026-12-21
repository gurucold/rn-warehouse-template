/**
 * The GRN tab after its 2026-10-18 design review (style guide 13.6, 13.7, 14.5, 14.9):
 *
 *  - Swipe actions only for the roles that have them; the same actions offered to screen readers.
 *  - A failed refresh keeps the rows under a strip; a failed first page or new filter is the error state;
 *    a failed next page is the last row with Try again; offline, the top of the list says when it loaded.
 *  - Pages of whole receipts (backend migration 98): the next page starts after the receipts received,
 *    and a facility without 98 pages lines as before.
 *  - Which cards are open is kept by the list: a card that leaves the screen and comes back keeps its
 *    state, and no other card takes it. Expand all also opens the cards loaded later.
 *  - The header's busy line while new results load over the rows on screen.
 */
import React from 'react';
import { AccessibleSwipeable } from '@/components/common/AccessibleSwipeable';
import { act, fireEvent, render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { setLanguage } from '@/i18n';
import { grnListElement } from '../helpers/grnListElement';
import { nb } from '@/components/common/DetailTable';
import { getAllGRNItems, getAssignedCustomerGRNItems } from '@/services/grn-service';
import { resetFlashListWindow, setFlashListWindow } from '@/tests/helpers/windowedFlashListMock';
import { LayoutAnimation, StyleSheet } from 'react-native';
import { BRANDS, getTokens } from '@/theme/tokens';

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: jest.fn() }));
// The shared stand-in hands its props to the host element, ref included; Testing Library then gives the list's ref the host instance, which has no scrollToOffset. Drop the ref, as the old renderer's null did.
jest.mock('@shopify/flash-list', () => {
  const mock = require('@/tests/helpers/windowedFlashListMock');
  return { ...mock, FlashList: ({ ref: _ref, ...props }: { ref?: unknown }) => mock.FlashList(props) };
});
let mockReduceMotion = true;
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => mockReduceMotion }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: 'PrintRangeDialog' }));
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
// The header is the shared one; here it is a host element that keeps its props.
jest.mock('@/features/filters/components/FilteredListHeader', () => ({
  FilteredListHeader: (props: object) => require('react').createElement('FilteredListHeader', props),
  filteredEmptyProps: () => ({ activeFilterCount: 0 }),
}));
let mockFilters = {
  request: { p_sort_by: 'gr_no', p_sort_order: 'desc' } as Record<string, unknown>,
  sort: { field: 'gr_no', order: 'desc' },
  search: '',
  values: {},
  hasAny: false,
  setSearch: jest.fn(),
  apply: jest.fn(),
  clear: jest.fn(),
};
jest.mock('@/features/filters/useListFilters', () => ({ useListFilters: () => mockFilters }));
let mockPermissions = { canCreate: true, canUpdate: true, role: 'staff' };
jest.mock('@/hooks/useCapability', () => ({ useCapability: () => true }));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => mockPermissions }));
let mockOffline = false;
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => mockOffline }));
let mockState = {
  theme: { preference: 'light', brand: 'orange' },
  auth: { userProfile: { id: 'profile-fictional', role: 'staff', assignedCustomerIds: ['customer-fictional-1'] } },
};
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));

/** Lines of receipt `n`: `lines` lots of 10 bags each. */
const receipt = (n: number, lines = 1, date = '2026-10-01') =>
  Array.from({ length: lines }, (_, line) => ({
    id: `g${n}`,
    grn_id: `g${n}`,
    grn_item_id: `g${n}-line-${line}`,
    gr_no: `RV${15000 - n}`,
    date,
    customer_id: 'customer-fictional-1',
    customer_name: 'Fictional Orchard',
    supervisor_name: null,
    registration: null,
    item_name: `Fictional item ${line}`,
    packaging: 'Bag',
    qty: 10,
    stock: 10,
    weight: 50,
    rack: null,
    package_mark: null,
  }));
type Line = ReturnType<typeof receipt>[number];

const answer = (items: Line[], more = false, unit: 'line' | 'receipt' = 'receipt') => ({
  success: true,
  message: '',
  data: { items, pagination: { total_count: 99, limit: 20, offset: 0, has_more: more, unit } },
});
const failure = { success: false, message: 'Network unavailable', data: null };

/**
 * The list starts at one line per item (WH-673, section 24). The cards these cases are about are two taps away
 * (lines with details, then cards open); closed here by hand, as a person closes them.
 */
async function renderList() {
  await render(grnListElement());
  await showCards();
  for (const node of screen.queryAllByTestId(/^grn-card-toggle-/)) {
    if (node.props.accessibilityState.expanded) await press(node);
  }
}
async function showCards() {
  await act(async () => header().props.expand.onToggle());
  await act(async () => header().props.expand.onToggle());
}

beforeEach(() => {
  jest.clearAllMocks();
  // Answers queued by an earlier test must not reach this one.
  jest.mocked(getAllGRNItems).mockReset();
  jest.mocked(getAssignedCustomerGRNItems).mockReset();
  resetFlashListWindow();
  mockFilters = { ...mockFilters, request: { p_sort_by: 'gr_no', p_sort_order: 'desc' }, sort: { field: 'gr_no', order: 'desc' } };
  mockPermissions = { canCreate: true, canUpdate: true, role: 'staff' };
  mockOffline = false;
  mockReduceMotion = true;
  setLanguage('en');
  mockState = { ...mockState, auth: { userProfile: { ...mockState.auth.userProfile, role: 'staff' } } };
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

type Host = ReturnType<typeof screen.getByTestId>;
// A negative check must also see an element that is mounted but hidden.
const anywhere = { includeHiddenElements: true } as const;
const present = (testID: string) => expect(screen.getByTestId(testID)).toBeOnTheScreen();
const absent = (testID: string) => expect(screen.queryByTestId(testID, anywhere)).not.toBeOnTheScreen();
const host = (testID: string) => screen.getByTestId(testID);
const card = (n: number) => screen.queryByTestId(`grn-card-g${n}`);
const toggle = (n: number) => screen.queryByTestId(`grn-card-toggle-g${n}`);
// Open means expanded on the screen. A toggle that is expanded but hidden is neither: it fails here, as the old walk (which saw hidden nodes) would have.
const isOpen = (n: number) => {
  const open = Boolean(toggle(n)?.props.accessibilityState?.expanded);
  const mounted = Boolean(screen.queryByTestId(`grn-card-toggle-g${n}`, anywhere)?.props.accessibilityState?.expanded);
  if (open !== mounted) throw new Error(`toggle ${n} is expanded but hidden`);
  return open;
};
const user = () => userEvent.setup({ delay: 0 });
const press = (node: Host | null) => user().press(node as Host);
/** Every host element below one, in order (the stand-in hosts "FlashList" and "FilteredListHeader" have no role, label or text). */
const below = (node: Host): Host[] => node.children.flatMap((child) => (!child || typeof child === 'string' ? [] : [child as Host, ...below(child as Host)]));
const allHosts = () => [screen.root as Host, ...below(screen.root as Host)];
const byType = (type: string) => {
  const found = allHosts().filter((node) => (node.type as unknown) === type);
  if (found.length !== 1) throw new Error(`expected one ${type}, found ${found.length}`);
  return found[0];
};
const list = () => byType('FlashList');
const header = () => byType('FilteredListHeader');
const textOf = (node: Host) =>
  [node.props.children].flat(Infinity).filter((child) => typeof child === 'string' || typeof child === 'number').join('');
// What is drawn on screen, and (for a negative or a count) everything mounted, hidden or not.
const texts = () => screen.queryAllByText(/^/).map(textOf);
const allTexts = () => screen.queryAllByText(/^/, anywhere).map(textOf);
// The toggle's words and its count badge (the badge is hidden from a screen reader, so it is read with hidden elements included).
const toggleParts = (n: number) => within(host(`grn-card-toggle-g${n}`)).queryAllByText(/^/, anywhere).map(textOf);
const badges = () => screen.queryAllByTestId(/^grn-card-toggle-/).map((node) => within(node).queryAllByText(/^/, anywhere).map(textOf)[1]);
const endReached = () => fireEvent(list(), 'endReached');
const refresh = () => act(async () => { await list().props.refreshControl.props.onRefresh(); });
/** The Swipeable around a card, or null when the card is not in one (read from the fiber; Testing Library shows host views only). */
const swipeableOf = (n: number) => {
  let fiber = host(`grn-card-g${n}`).unstable_fiber;
  while (fiber && fiber.type !== AccessibleSwipeable) fiber = fiber.return;
  return fiber;
};

/** How many Swipeables are drawn in all (the old test required exactly one per card): every one that has a drawn element below it, read from the fiber (it is no host view). */
const swipeableCount = () => {
  const found = new Set<unknown>();
  for (const node of allHosts()) {
    for (let fiber = node.unstable_fiber; fiber; fiber = fiber.return) {
      if (fiber.type === AccessibleSwipeable && !found.has(fiber.alternate)) found.add(fiber);
    }
  }
  return found.size;
};

describe('actions by role', () => {
  it('a customer account gets a plain card: no swipe, no actions, no "Edit" anywhere', async () => {
    mockPermissions = { canCreate: false, canUpdate: false, role: 'customer' };
    mockState = { ...mockState, auth: { userProfile: { ...mockState.auth.userProfile, role: 'customer' } } };
    jest.mocked(getAssignedCustomerGRNItems).mockResolvedValue(answer(receipt(1)) as never);
    await render(grnListElement());

    // The list starts at one line per item (WH-650, WH-673): nothing to swipe and no Print or Edit there either.
    present('grn-item-lines-g1');
    absent('grn-card-g1');
    expect(swipeableCount()).toBe(0);
    const lineActions = host('grn-item-line-g1-line-0').props.accessibilityActions as { name: string }[];
    expect(lineActions.map((action) => action.name)).toEqual(['openGrn', 'viewDispatches', 'toggleLine']);
    expect(allTexts()).not.toContain('Edit');
    // The cards are the header button's third step.
    await act(async () => header().props.expand.onToggle());
    await act(async () => header().props.expand.onToggle());

    expect(swipeableOf(1)).toBeNull();
    expect(swipeableCount()).toBe(0);
    expect(card(1)?.props.accessibilityActions).toBeUndefined();
    expect(card(1)).toHaveProp('accessibilityHint', 'Opens the GRN.');
    expect(allTexts()).not.toContain('Edit');
  });

  it('staff get Print and Edit in the swipe and as screen-reader actions that do the same', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValue(answer(receipt(1)) as never);
    await renderList();

    expect(swipeableOf(1)).not.toBeNull();
    expect(swipeableCount()).toBe(1);
    expect(card(1)?.props.accessibilityActions).toEqual([
      { name: 'print', label: 'Print GRN RV14999' },
      { name: 'edit', label: 'Edit GRN RV14999' },
    ]);
    expect(card(1)).toHaveProp('accessibilityHint', 'Opens the GRN. Print and Edit are in the actions menu.');

    await fireEvent(card(1) as Host, 'accessibilityAction', { nativeEvent: { actionName: 'edit' } });
    expect(router.push).toHaveBeenCalledWith('/grn-edit/g1/step1');

    expect(byType('PrintRangeDialog').props.visible).toBe(false);
    await fireEvent(card(1) as Host, 'accessibilityAction', { nativeEvent: { actionName: 'print' } });
    expect(byType('PrintRangeDialog').props.visible).toBe(true);
  });
});

describe('load errors (style guide 14.9)', () => {
  it('a failed refresh keeps the rows under a strip, and Try again loads them again', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(1)) as never).mockResolvedValueOnce(failure as never);
    await renderList();
    await refresh();

    present('grn-stale-strip');
    expect(card(1)).toBeOnTheScreen();

    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(1)) as never);
    await press(screen.getByTestId('grn-stale-strip-retry'));
    await waitFor(() => absent('grn-stale-strip'));
  });

  it('shows the skeleton, never the empty state, while a new first page is pending', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([]) as never);
    await renderList();
    expect(texts()).toContain('No GRNs yet');

    let release!: (value: unknown) => void;
    jest.mocked(getAllGRNItems).mockReturnValueOnce(new Promise((resolve) => { release = resolve; }) as never);
    mockFilters = { ...mockFilters, request: { ...mockFilters.request, p_filters: { stock_status: 'low_stock' } } };
    await screen.rerender(grnListElement());

    const busy = allHosts().filter((node) => node.props.accessibilityState?.busy === true && node.props.accessibilityLabel);
    expect(busy.length).toBeGreaterThan(0);
    expect(allTexts()).not.toContain('No GRNs yet');
    await act(async () => { release(answer([]) as never); });
  });

  it('a failed first page is the error state with Try again', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(failure as never);
    await renderList();

    expect(texts()).toContain("Couldn't load GRNs");
    absent('grn-card-g1');
  });

  it('a failed new filter does not pass the old rows off as its answer', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(1)) as never).mockResolvedValueOnce(failure as never);
    await renderList();
    mockFilters = { ...mockFilters, request: { ...mockFilters.request, p_filters: { stock_status: 'low_stock' } } };
    await screen.rerender(grnListElement());

    absent('grn-card-g1');
    absent('grn-stale-strip');
    expect(texts()).toContain("Couldn't load GRNs");
  });

  it('a failed next page is the last row with Try again, which asks for the same page', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(1), true) as never).mockResolvedValueOnce(failure as never);
    await renderList();
    await endReached();

    present('grn-load-more-error');
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(2)) as never);
    await press(screen.getByLabelText('Try loading more GRNs again'));

    const offsets = jest.mocked(getAllGRNItems).mock.calls.map(([params]) => params?.p_offset);
    expect(offsets).toEqual([0, 1, 1]);
    expect(card(2)).toBeOnTheScreen();
  });

  it('offline, the top of the list says when the GRNs were loaded', async () => {
    mockOffline = true;
    jest.mocked(getAllGRNItems).mockResolvedValue(answer(receipt(1)) as never);
    await renderList();

    present('grn-last-updated');
  });
});

describe('pages of whole receipts', () => {
  it('asks for receipts, and starts the next page after the receipts received', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([...receipt(1, 3), ...receipt(2, 2), ...receipt(3, 2)], true) as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(4)) as never);
    await renderList();
    await endReached();

    const calls = jest.mocked(getAllGRNItems).mock.calls.map(([params]) => params);
    expect(calls[0]).toMatchObject({ p_offset: 0, p_limit: 20, p_filters: { page_by: 'receipt' } });
    expect(calls[1]).toMatchObject({ p_offset: 3, p_limit: 20, p_filters: { page_by: 'receipt' } });
  });

  it('pages lines, as before, when the facility has no migration 98', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([...receipt(1, 3), ...receipt(2, 2), ...receipt(3, 2)], true, 'line') as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(4), false, 'line') as never);
    await renderList();
    await endReached();

    expect(jest.mocked(getAllGRNItems).mock.calls[1][0]).toMatchObject({ p_offset: 7, p_limit: 80 });
  });
});

describe('repeated lines on a next page (code review 2026-10-18, R1-01)', () => {
  it('a receipt the next page repeats is not added to its card twice, and the offset counts the raw page', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([...receipt(1), ...receipt(2), ...receipt(3, 2)], true) as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([...receipt(3, 2), ...receipt(4)], true) as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(5)) as never);
    await renderList();
    present('grn-card-stock-g3');
    await endReached();

    const stockOf = (n: number) => [within(host(`grn-card-stock-g${n}`)).queryAllByText(/^/, { includeHiddenElements: true })[0].props.children].flat().join('');
    // The number left in stock, the pill's own text (the card no longer prints "of N bags"): 20 once, not 40 if the repeat were added again.
    expect(stockOf(3)).toBe('20');
    expect(badges().filter((count) => count === '2')).toHaveLength(1);

    await endReached();
    // Page 1 held 3 receipts, page 2 answered 2 (one a repeat): the server has counted 5.
    expect(jest.mocked(getAllGRNItems).mock.calls.map(([params]) => params?.p_offset)).toEqual([0, 3, 5]);
  });

  it('a line mode page that repeats a line does not show it twice', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([...receipt(1), ...receipt(2, 2)], true, 'line') as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([...receipt(2, 2).slice(1), ...receipt(3)], false, 'line') as never);
    await renderList();
    await endReached();

    expect(badges().filter((count) => count === '2')).toHaveLength(1);
    expect(jest.mocked(getAllGRNItems).mock.calls.length).toBe(2);
  });
});

describe('the unit changes while the list is open (R1-03)', () => {
  it('an answer in receipts after pages counted in lines reloads from the first page', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([...receipt(1, 3), ...receipt(2, 2), ...receipt(3, 2)], true, 'line') as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(4), true, 'receipt') as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([...receipt(1), ...receipt(2)], true, 'receipt') as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(3)) as never);
    await renderList();
    await endReached();

    const calls = jest.mocked(getAllGRNItems).mock.calls.map(([params]) => [params?.p_offset, params?.p_limit]);
    expect(calls).toEqual([[0, 20], [7, 80], [0, 20]]);
    // The rows are those of the reload, not a mixture.
    absent('grn-card-g4');
    expect([1, 2].map((n) => card(n) !== null)).toEqual([true, true]);
    // And the next page continues in receipts.
    await endReached();
    expect(jest.mocked(getAllGRNItems).mock.calls[3][0]).toMatchObject({ p_offset: 2, p_limit: 20 });
  });
});

describe('a next page that is no longer wanted (R1-08)', () => {
  const deferred = () => {
    let finish!: (value: unknown) => void;
    const promise = new Promise((resolve) => { finish = resolve; });
    return { promise, finish };
  };

  it('is dropped when it is answered after a new filter, and the next offset is the new first page\'s', async () => {
    const later = deferred();
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(1), true) as never);
    jest.mocked(getAllGRNItems).mockImplementationOnce(() => later.promise as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([...receipt(7), ...receipt(8)], true) as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(9)) as never);
    await renderList();
    await endReached();
    mockFilters = { ...mockFilters, request: { ...mockFilters.request, p_filters: { stock_status: 'in_stock' } } };
    await screen.rerender(grnListElement());
    await act(async () => { later.finish(answer(receipt(2))); });

    absent('grn-card-g2');
    expect(card(7)).toBeOnTheScreen();
    await endReached();
    expect(jest.mocked(getAllGRNItems).mock.calls.map(([params]) => params?.p_offset)).toEqual([0, 1, 0, 2]);
  });

  it('is dropped when it is answered after a refresh', async () => {
    const later = deferred();
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(1), true) as never);
    jest.mocked(getAllGRNItems).mockImplementationOnce(() => later.promise as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(1), true) as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(3)) as never);
    await renderList();
    await endReached();
    await refresh();
    await act(async () => { later.finish(answer(receipt(2))); });

    absent('grn-card-g2');
    await endReached();
    expect(jest.mocked(getAllGRNItems).mock.calls.map(([params]) => params?.p_offset)).toEqual([0, 1, 0, 1]);
  });
});

describe('the end of the list after a failed next page (R1-04)', () => {
  it('does not ask again by itself; only Try again does', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(1), true) as never).mockResolvedValueOnce(failure as never);
    await renderList();
    await endReached();
    present('grn-load-more-error');

    await endReached();
    expect(jest.mocked(getAllGRNItems)).toHaveBeenCalledTimes(2);
    present('grn-load-more-error');
  });
});

describe('a reload that fails on a list with no rows (R1-05)', () => {
  it('shows the error state, not the old empty state', async () => {
    const requestA = mockFilters.request;
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([]) as never);
    jest.mocked(getAllGRNItems).mockImplementationOnce(() => new Promise(() => {}) as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(failure as never);
    await renderList();
    expect(texts()).toContain('No GRNs yet');

    // The filter is changed and changed back before the answer: the same request is asked again, and fails.
    mockFilters = { ...mockFilters, request: { ...requestA, p_filters: { stock_status: 'in_stock' } } };
    await screen.rerender(grnListElement());
    mockFilters = { ...mockFilters, request: { ...requestA } };
    await screen.rerender(grnListElement());

    expect(texts()).toContain("Couldn't load GRNs");
    expect(allTexts()).not.toContain('No GRNs yet');
  });
});

describe('swipe state belongs to the GRN (R1-06)', () => {
  it('each swipeable is keyed by its GRN, so a recycled cell cannot keep another GRN\'s open swipe', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValue(answer([...receipt(1), ...receipt(2)]) as never);
    await renderList();

    // Fiber read: the key of the Swipeable above each card (it is no host view, so no query reaches it).
    expect([swipeableOf(1)?.key, swipeableOf(2)?.key]).toEqual(['g1', 'g2']);
    expect(swipeableCount()).toBe(2);
  });
});

describe('a filter on lines (code review 2026-10-18, R1-02)', () => {
  it('without one, the card counts its items and says nothing more', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValue(answer(receipt(1, 3)) as never);
    await renderList();

    expect(toggleParts(1)).toEqual(['Show items', '3']);
    expect(allTexts()).not.toContain('3 items');
    absent('grn-card-filtered-note-g1');
    expect(card(1)?.props.accessibilityLabel).not.toContain('Only the items that match');
  });

  it('with one, the card says "matching items" and that only those are shown, also to a screen reader', async () => {
    mockFilters = { ...mockFilters, request: { ...mockFilters.request, p_filters: { item_ids: ['item-fictional-1'] } } };
    jest.mocked(getAllGRNItems).mockResolvedValue(answer([...receipt(1, 3), ...receipt(2)]) as never);
    await renderList();

    // The count of matching lines is in each toggle; no pill with it in the header.
    expect(toggleParts(1)).toEqual(['Show items', '3']);
    expect(toggleParts(2)).toEqual(['Show items', '1']);
    expect(allTexts()).not.toEqual(expect.arrayContaining(['3 matching items']));
    expect(allTexts()).not.toContain('3 items');
    expect(allTexts().filter((text) => text === 'Only the items that match the filters are shown.')).toHaveLength(2);
    expect(card(1)?.props.accessibilityLabel).toContain('3 matching items');
    expect(card(1)?.props.accessibilityLabel).toContain('Only the items that match the filters are shown.');
  });

  it('a customer, date or GRN number filter keeps whole GRNs and adds no note', async () => {
    mockFilters = { ...mockFilters, request: { ...mockFilters.request, p_filters: { customer_ids: ['customer-fictional-1'], gr_no_from: 'RV1' } } };
    jest.mocked(getAllGRNItems).mockResolvedValue(answer(receipt(1, 3)) as never);
    await render(grnListElement());

    // The list starts at one line per item (WH-650, WH-673): every line, and no note.
    expect([0, 1, 2].map((n) => screen.queryByTestId(`grn-item-line-g1-line-${n}`) !== null)).toEqual([true, true, true]);
    absent('grn-item-lines-filtered-note');
    // Its third step is the cards, open; closed by hand they read as before.
    await act(async () => header().props.expand.onToggle());
    await act(async () => header().props.expand.onToggle());
    await press(toggle(1));

    expect(toggleParts(1)).toEqual(['Show items', '3']);
    expect(allTexts()).not.toContain('3 items');
    absent('grn-card-filtered-note-g1');
  });
});

describe('open cards', () => {
  it('a card keeps its state when it leaves the screen and comes back, and no other card takes it', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValue(answer([...receipt(1), ...receipt(2)]) as never);
    await renderList();
    await press(toggle(1));
    expect([isOpen(1), isOpen(2)]).toEqual([true, false]);

    // GRN 1 scrolls off the screen, then back.
    await act(async () => setFlashListWindow(1));
    absent('grn-card-g1');
    expect(isOpen(2)).toBe(false);
    await act(async () => setFlashListWindow());

    expect([isOpen(1), isOpen(2)]).toEqual([true, false]);
  });

  it('Expand all opens every card, also those loaded later; one can then be closed on its own', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([...receipt(1), ...receipt(2)], true) as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(3)) as never);
    await render(grnListElement());

    // Step 3 (two taps) is what "Expand all" was: every card open.
    await showCards();
    expect(header().props.expand.expanded).toBe(true);
    await endReached();
    expect([1, 2, 3].map((n) => isOpen(n))).toEqual([true, true, true]);

    await press(toggle(2));
    expect([1, 2, 3].map((n) => isOpen(n))).toEqual([true, false, true]);
  });
});

describe('the header', () => {
  it('shows its busy line while new results load over the rows on screen', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(1)) as never);
    await renderList();
    expect(header().props.busy).toBe(false);

    let finish!: (value: unknown) => void;
    jest.mocked(getAllGRNItems).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }) as never);
    mockFilters = { ...mockFilters, request: { ...mockFilters.request, p_filters: { stock_status: 'in_stock' } } };
    await screen.rerender(grnListElement());
    expect(header().props.busy).toBe(true);

    await act(async () => { finish(answer(receipt(1))); });
    expect(header().props.busy).toBe(false);
  });

  it('date headings count GRNs, as a lower bound while more pages remain', async () => {
    mockFilters = { ...mockFilters, request: { p_sort_by: 'date', p_sort_order: 'desc' }, sort: { field: 'date', order: 'desc' } };
    jest.mocked(getAllGRNItems).mockResolvedValue(answer([...receipt(1), ...receipt(2)], true) as never);
    await renderList();

    // The figure is hidden from screen readers (the heading's label says it), so it is mounted but not on the accessibility tree.
    expect(allTexts()).toContain('2+');
    expect(screen.getAllByLabelText(/, more than 2 GRNs$/, anywhere)).toHaveLength(1);
  });
});

describe.each(BRANDS.flatMap((brand) => (['light', 'dark'] as const).map((mode) => [brand, mode] as const)))('in %s %s', (brand, mode) => {
  it('draws the cards, the open table and the stale strip from that theme', async () => {
    mockState = { ...mockState, theme: { preference: mode, brand } };
    const t = getTokens(brand, mode);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(receipt(1, 2)) as never).mockResolvedValueOnce(failure as never);
    await renderList();
    await press(toggle(1));
    await refresh();

    const backgrounds = allHosts()
      .map((node) => StyleSheet.flatten(node.props.style)?.backgroundColor)
      .filter(Boolean);
    expect(backgrounds).toEqual(expect.arrayContaining([t.background.base, t.surface.card, t.table.headerFill, t.status.critical.background]));
  });
});

describe('a page served from the phone\'s saved copy while the phone is online (WH-124)', () => {
  const OLD = new Date('2026-09-20T18:26:00').getTime();
  const saved = (items: Line[]) => ({ ...answer(items), fromCache: true, cachedAt: OLD }) as never;
  const updated = () => texts().filter((text) => /Last updated/.test(text)).join('|');

  it('says when the page was loaded, with its date, though the phone has a connection', async () => {
    mockOffline = false;
    jest.mocked(getAllGRNItems).mockResolvedValue(saved(receipt(1)));
    await renderList();

    expect(card(1)).toBeOnTheScreen();
    present('grn-last-updated');
    expect(updated()).toMatch(/20\/09\/26/);
    expect(updated()).toMatch(/6:26/);
  });

  it('the line goes when a later load succeeds', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(saved(receipt(1))).mockResolvedValueOnce(answer(receipt(2)) as never);
    await renderList();
    present('grn-last-updated');
    mockFilters = { ...mockFilters, request: { p_sort_by: 'date', p_sort_order: 'asc' }, sort: { field: 'date', order: 'asc' } };
    await screen.rerender(grnListElement());

    expect(card(2)).toBeOnTheScreen();
    absent('grn-last-updated');
  });

  it('a page loaded from the server, online, shows no line', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValue(answer(receipt(1)) as never);
    await renderList();
    absent('grn-last-updated');
  });
});

describe('WH-499: GRN status pill, unified Show/Hide items footer, and Reduce Motion expand', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    setLanguage('en');
  });

  it('draws the stock badge as a screen-reader-hidden StatusTag with an icon and speaks it in the card label', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValue(answer(receipt(1)) as never);
    await renderList();

    // WH-608: the badge word and STOCK are gone from the card; one pill holds the number and is hidden from screen readers.
    expect(screen.queryByText('Full', { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByText('STOCK', { includeHiddenElements: true })).toBeNull();
    const pillText = within(host('grn-card-stock-g1')).getByText('10', { includeHiddenElements: true });
    expect(pillText).toBeOnTheScreen();
    expect(screen.queryByText('10')).toBeNull();
    const pill = pillText.parent as ReturnType<typeof host>;
    expect(pill).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(pill).toHaveProp('accessibilityElementsHidden', true);
    expect(pill.children.some((child) => typeof child !== 'string' && child.type === 'Icon')).toBe(false);
    expect(host('grn-card-g1').props.accessibilityLabel).toContain('Full');
  });

  it('colours the stock pill by the level of what is left, grey when nothing was received (WH-608)', async () => {
    mockState = { ...mockState, theme: { preference: 'light', brand: 'orange' } };
    const t = getTokens('orange', 'light');
    const withStock = (n: number, stock: number, qty = 10) => receipt(n).map((line) => ({ ...line, stock, qty }));
    jest.mocked(getAllGRNItems).mockResolvedValue(
      answer([...withStock(1, 10), ...withStock(2, 5), ...withStock(3, 1), ...withStock(4, 0, 0)]) as never
    );
    await renderList();

    const pillOf = (n: number) => {
      const text = within(host(`grn-card-stock-g${n}`)).getAllByText(/^[0-9]+$/, { includeHiddenElements: true })[0];
      return { text: StyleSheet.flatten(text.props.style).color, fill: StyleSheet.flatten((text.parent as ReturnType<typeof host>).props.style).backgroundColor };
    };
    expect(pillOf(1)).toEqual({ text: t.status.positive.text, fill: t.status.positive.background });
    expect(pillOf(2)).toEqual({ text: t.status.critical.text, fill: t.status.critical.background });
    expect(pillOf(3)).toEqual({ text: t.status.negative.text, fill: t.status.negative.background });
    expect(pillOf(4)).toEqual({ text: t.status.neutral.text, fill: t.status.neutral.background });
  });

  it('shows the number in the stock pill in Gujarati digits (WH-608)', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValue(answer(receipt(1).map((line) => ({ ...line, stock: 7 }))) as never);
    setLanguage('gu');
    await renderList();

    expect(within(host('grn-card-stock-g1')).getByText('૭', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('uses "Show items" / "Hide items" in English and Gujarati', async () => {
    jest.mocked(getAllGRNItems).mockResolvedValue(answer(receipt(1)) as never);
    await renderList();

    expect(toggleParts(1)).toEqual(['Show items', '1']);
    await press(toggle(1));
    expect(toggleParts(1)).toEqual(['Hide items', '1']);
    expect(screen.queryByText('Show details', { includeHiddenElements: true })).toBeNull();

    setLanguage('gu');
    await screen.rerender(grnListElement());
    expect(toggleParts(1)).toEqual(['આઇટમ છુપાવો', '૧']);
    await press(toggle(1));
    expect(toggleParts(1)).toEqual(['આઇટમ બતાવો', '૧']);
  });

  it('respects Reduce Motion when expanding a GRN card without FadeIn', async () => {
    const configureSpy = jest.spyOn(LayoutAnimation, 'configureNext').mockImplementation(() => {});
    mockReduceMotion = true;
    jest.mocked(getAllGRNItems).mockResolvedValue(answer(receipt(1)) as never);
    await renderList();

    await press(toggle(1));
    expect(host('grn-lines-g1')).toBeOnTheScreen();
    expect(host('grn-lines-g1').parent?.props.entering).toBeUndefined();
    expect(configureSpy).not.toHaveBeenCalled();

    mockReduceMotion = false;
    await screen.unmount();
    await renderList();
    configureSpy.mockClear(); // closing the card to get there animates too
    await press(toggle(1));
    expect(configureSpy).toHaveBeenCalledTimes(1);
  });
});
