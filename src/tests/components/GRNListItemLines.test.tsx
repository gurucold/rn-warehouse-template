/**
 * WH-650 (product/design/grn-list-for-customers.md): for a customer account, and for warehouse roles while the Customer
 * filter is set, the GRN list shows one line per item; its toggle goes on to every item's details and then to the GRN
 * cards. With no customer in the filter a warehouse role's list is unchanged. The real list and header. Fictional data.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { grnListElement } from '../helpers/grnListElement';
import { AccessibleSwipeable } from '@/components/common/AccessibleSwipeable';
import { numberColumnWidth } from '@/components/common/DetailTable';
import { getAllGRNItems, getAssignedCustomerGRNItems } from '@/services/grn-service';
import { resetFlashListWindow } from '@/tests/helpers/windowedFlashListMock';
import { setLanguage, t } from '@/i18n';
import { fontWeight, getTokens, layout, space, typography } from '@/theme/tokens';
import { sideInsets, sidePadding } from '@/tests/helpers/sideInsets';

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: jest.fn() }));
// The shared stand-in hands its props to the host element, ref included; drop the ref, the list scrolls through it.
jest.mock('@shopify/flash-list', () => {
  const mock = require('@/tests/helpers/windowedFlashListMock');
  return { ...mock, FlashList: ({ ref: _ref, ...props }: { ref?: unknown }) => mock.FlashList(props) };
});
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => true }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/hooks/useCapability', () => ({ useCapability: () => true }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn() }));
jest.mock('@/services/grn-service', () => ({
  getAllGRNItems: jest.fn(),
  getAssignedCustomerGRNItems: jest.fn(),
  getGRNListPage: (params: object, ids: string[] | null) => {
    const service = require('@/services/grn-service');
    return ids ? service.getAssignedCustomerGRNItems(ids, params) : service.getAllGRNItems(params);
  },
  withReceiptPages: (request: { p_filters?: object }) => ({ ...request, p_filters: { ...request.p_filters, page_by: 'receipt' } }),
  countReceipts: (items: { grn_id?: string; id: string }[]) => new Set(items.map((item) => item.grn_id || item.id)).size,
}));
// What the phone holds that it has not sent (the overlay's edge).
let mockUnsentChanged = '';
let mockUnsentNew = '';
jest.mock('@/features/phone-copy/unsentOverlay', () => {
  const real = jest.requireActual('@/features/phone-copy/unsentOverlay');
  return {
    ...real,
    getUnsentOverlay: () => ({
      ...real.getUnsentOverlay(),
      marker: (kind: string, id: string) => (kind === 'grn' && id === mockUnsentChanged ? 'notSent' : null),
      newDocuments: (kind: string) => (kind === 'grn' && mockUnsentNew ? [{ kind: 'grn', localId: mockUnsentNew }] : []),
    }),
  };
});
// No search field and no filter bar: the filter's state is set by the test.
jest.mock('@/features/filters/configs', () => ({
  GRN_FILTERS: { listKey: 'grn-list', fields: [], fastFilters: [] },
  FILTER_CONFIGS: {},
}));
let mockSearch = '';
jest.mock('@/features/filters/filterModel', () => ({ readSearch: () => ({ text: mockSearch }) }));
const byNumber = () => ({
  request: { p_sort_by: 'gr_no', p_sort_order: 'desc' } as Record<string, unknown>,
  sort: { field: 'gr_no', order: 'desc' },
  search: '',
  values: {},
  hasAny: false,
  setSearch: jest.fn(),
  apply: jest.fn(),
  clear: jest.fn(),
});
let mockFilters = byNumber();
jest.mock('@/features/filters/useListFilters', () => ({ useListFilters: () => mockFilters }));
let mockRole = 'admin';
jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ canCreate: mockRole !== 'customer', canUpdate: mockRole !== 'customer', role: mockRole }),
}));
let mockOffline = false;
jest.mock('@/hooks/useNetworkStatus', () => ({
  useIsOffline: () => mockOffline,
  useNetworkStatus: () => ({ isConnected: !mockOffline, type: 'wifi' }),
}));
let mockLinked: string[] = [];
let mockProfile: { id: string; name: string; role: string; assignedCustomerIds: string[] };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: mockProfile }, listFilters: { lists: {} } }),
}));
let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 392, height: 780, scale: 3, fontScale: mockFontScale }),
}));

function signIn(role: string, linked: string[] = []) {
  mockRole = role;
  mockLinked = linked;
  mockProfile = { id: 'profile-fictional', name: 'Asha Fictional', role, assignedCustomerIds: mockLinked };
}

/** A line of receipt `n` (GRN number 0162 - n). */
const line = (n: number, lot: string, item_name: string, over: Record<string, unknown> = {}) => ({
  id: `g${n}`,
  grn_id: `g${n}`,
  grn_item_id: lot,
  gr_no: `0${162 - n}`,
  date: '2026-10-01',
  customer_id: 'customer-fictional-1',
  customer_name: 'Fictional Orchard',
  supervisor_name: null,
  registration: 'GJ01AB1234',
  item_name,
  packaging: 'Bag',
  qty: 100,
  stock: 100,
  weight: 50 as number | null,
  rack: null as string | null,
  package_mark: null as string | null,
  ...over,
});
type Line = ReturnType<typeof line>;
const RICE = line(1, 'a', 'Fictional Rice');
const POTATO = line(1, 'b', 'Fictional Potatoes', { qty: 400, stock: 0, weight: null });
const WHEAT = line(2, 'c', 'Fictional Wheat', { customer_name: 'Fictional Mills' });
const ROWS = [RICE, POTATO, WHEAT];

const answer = (items: Line[], more = false) => ({
  success: true,
  message: '',
  data: { items, pagination: { total_count: 9, limit: 20, offset: 0, has_more: more, unit: 'receipt' } },
});
function serve(items: Line[] = ROWS) {
  jest.mocked(getAllGRNItems).mockResolvedValue(answer(items) as never);
  jest.mocked(getAssignedCustomerGRNItems).mockResolvedValue(answer(items) as never);
}

const hidden = { includeHiddenElements: true };
type Host = ReturnType<typeof screen.getByTestId>;
const textOf = (node: Host) =>
  [node.props.children].flat(Infinity).filter((child) => typeof child === 'string' || typeof child === 'number').join('');
/** The unseen copy of a name that a line lays out to learn whether its one line cuts it (WH-673, design section 17). */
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
/** The name as the line itself shows it: exactly one, apart from the measured copy. */
const onLine = (lot: string, name: string) => {
  const found = within(screen.getByTestId(`grn-item-line-toggle-${lot}`, hidden)).getAllByText(name).filter((node) => !isMeasure(node));
  expect(found).toHaveLength(1);
  return found[0]!;
};
const iconsIn = (node: Host) => node.queryAll((n) => typeof n.props.name === 'string').map((n) => n.props.name as string);
const there = (testID: string | RegExp) => screen.queryAllByTestId(testID, hidden).length;

const DETAILS = 'Show the item details of all GRNs';
const CARDS = 'Show GRNs as cards';
const LINES = 'Show one line for each item';
/** Which view is on screen: one line per item, or cards. */
const view = () => ({ lines: there(/^grn-item-lines-g\d+$/), cards: there(/^grn-card-g\d+$/) });
const stepButton = () =>
  screen.getByRole('button', { name: /^(Show the item details of all GRNs|Show GRNs as cards|Show one line for each item|Expand all GRNs|Collapse all GRNs)$/ });
const label = () => stepButton().props.accessibilityLabel as string;
const look = () => ({ label: label(), icon: iconsIn(stepButton()), expanded: stepButton().props.accessibilityState.expanded as boolean });
const tapStep = () => userEvent.press(stepButton());
/** Which of these items show their details, in the line view. */
const lineDetails = (...lots: string[]) => lots.map((lot) => there(`grn-item-line-sub-${lot}`) === 1);
const openCards = (...ns: number[]) => ns.map((n) => screen.getByTestId(`grn-card-toggle-g${n}`).props.accessibilityState.expanded as boolean);
const lineNode = (lot: string) => screen.getByTestId(`grn-item-line-${lot}`, hidden);
const list = () => screen.root!.queryAll((node) => (node.type as unknown) === 'FlashList')[0];
const endReached = () => act(async () => { await list().props.onEndReached(); });
const draw = () => render(grnListElement());
const redraw = () => screen.rerender(grnListElement());
const setCustomers = async (...ids: string[]) => {
  mockFilters = { ...mockFilters, request: { ...byNumber().request, ...(ids.length ? { p_filters: { customer_ids: ids } } : {}) } };
  await redraw();
};
const filterBy = (...ids: string[]) => {
  mockFilters = { ...mockFilters, request: { ...mockFilters.request, p_filters: { customer_ids: ids } } };
};
const swipeables = () => {
  const found = new Set<unknown>();
  const hosts = screen.root!.queryAll(() => true);
  for (const node of hosts) {
    for (let fiber = node.unstable_fiber; fiber; fiber = fiber.return) {
      if (fiber.type === AccessibleSwipeable && !found.has(fiber.alternate)) found.add(fiber);
    }
  }
  return found.size;
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getAllGRNItems).mockReset();
  jest.mocked(getAssignedCustomerGRNItems).mockReset();
  resetFlashListWindow();
  mockFilters = byNumber();
  signIn('customer', ['customer-fictional-1']);
  serve();
});
afterEach(() => {
  setLanguage('en');
  mockFontScale = 1;
  mockSearch = '';
  mockOffline = false;
  mockUnsentChanged = '';
  mockUnsentNew = '';
});

describe('the lines of a customer account', () => {
  it('heads the columns GRN, Item, Received, Kg each, Stock, with no card, vehicle, customer name or Show items', async () => {
    await draw();

    const heading = screen.getByTestId('grn-item-lines-heading');
    expect(heading.children.map((child) => (child as Host).props.accessibilityLabel)).toEqual(['GRN', 'Item', 'Received', 'Kg each', 'Stock']);
    expect(heading.children.map((child) => iconsIn(child as Host))).toEqual([
      ['receipt-text-outline'], ['package-variant-closed'], ['package-down'], ['weight-kilogram'], ['warehouse'],
    ]);
    expect(view()).toEqual({ lines: 2, cards: 0 });
    expect(screen.queryByText('GJ01AB1234', hidden)).toBeNull();
    expect(screen.queryByText('Fictional Orchard', hidden)).toBeNull();
    expect(screen.queryByText('Show items', hidden)).toBeNull();
    expect(swipeables()).toBe(0);
  });

  it('writes a GRN number once, on its first line, and a dash for no weight and 0 for no stock', async () => {
    await draw();

    expect(textsIn(screen.getByTestId('grn-item-lines-g1')).filter((text) => text === '0161')).toHaveLength(1);
    expect(textsIn(lineNode('a'))).toEqual(['0161', 'Fictional Rice', '100', '50', '100']);
    expect(textsIn(lineNode('b'))).toEqual(['Fictional Potatoes', '400', '—', '0']);
  });

  it('writes a dash for a receipt with no number, and still opens it', async () => {
    serve([line(1, 'a', 'Fictional Rice', { gr_no: '' })]);
    await draw();

    const link = screen.getByTestId('grn-item-lines-open-g1', hidden);
    expect(textsIn(link)).toEqual(['—']);
    await userEvent.press(within(link).getByText('—', hidden));
    expect(router.push).toHaveBeenCalledWith('/grn-details/g1');
  });

  it('speaks a line as one stop, with its GRN number, and offers Open GRN and View dispatches', async () => {
    await draw();

    expect(lineNode('a')).toHaveProp('accessible', true);
    expect(lineNode('a').props.accessibilityLabel).toBe('GRN 0161, Fictional Rice, 100 bags received, 50 kg each, 100 in stock, In stock');
    expect((lineNode('b').props.accessibilityActions as { label: string }[]).map((a) => a.label)).toEqual([
      'Open GRN 0161', 'View dispatches', 'Show more',
    ]);

    await fireEvent(lineNode('b'), 'accessibilityAction', { nativeEvent: { actionName: 'openGrn' } });
    expect(router.push).toHaveBeenLastCalledWith('/grn-details/g1');
    await fireEvent(lineNode('b'), 'accessibilityAction', { nativeEvent: { actionName: 'viewDispatches' } });
    expect(router.push).toHaveBeenLastCalledWith('/grn-details/g1?tab=dispatches&lot=b');
  });

  it('opens GRN details from the number, and the item section from the rest of the line', async () => {
    const LONG = 'Fictional Rice with a very long name that cannot fit';
    serve([line(1, 'a', LONG, { rack: 'R4' })]);
    await draw();
    await measureNames(LONG);
    const name = () => onLine('a', LONG);
    expect(name().props.numberOfLines).toBe(1);

    await userEvent.press(screen.getByText('0161'));
    expect(router.push).toHaveBeenCalledWith('/grn-details/g1');
    expect(lineDetails('a')).toEqual([false]);

    await userEvent.press(name());
    expect(lineDetails('a')).toEqual([true]);
    // The line itself stays one line; the whole name is in the opened details (WH-673, design section 17).
    expect(name().props.numberOfLines).toBe(1);
    expect(textsIn(screen.getByTestId('grn-item-line-sub-a', hidden))).toEqual([LONG, 'R4', 'View']);
    expect(screen.getByTestId('grn-item-line-name-a', hidden).props.numberOfLines).toBeUndefined();
    await userEvent.press(screen.getByTestId('grn-item-line-dispatches-a', hidden));
    expect(router.push).toHaveBeenLastCalledWith('/grn-details/g1?tab=dispatches&lot=a');
    expect(router.push).toHaveBeenCalledTimes(2);

    await userEvent.press(name());
    expect(lineDetails('a')).toEqual([false]);
  });

  it('shows the name above each GRN with two linked customers', async () => {
    signIn('customer', ['customer-fictional-1', 'customer-fictional-2']);
    await draw();

    expect(screen.getByTestId('grn-item-lines-customer-g1', hidden)).toHaveTextContent('Fictional Orchard');
    expect(screen.getByTestId('grn-item-lines-customer-g2', hidden)).toHaveTextContent('Fictional Mills');
  });

  // WH-673, Dispatches design section 22: the Dispatches list's band and date, on the GRN list too.
  it('puts the name on a band, with the date at its right and spoken with it, when sorted by number', async () => {
    signIn('customer', ['customer-fictional-1', 'customer-fictional-2']);
    await draw();
    const tokens = getTokens('orange', 'light');
    const name = screen.getByTestId('grn-item-lines-customer-g1', hidden);
    const band = name.parent!;
    const date = screen.getByTestId('grn-item-lines-g1-date', hidden);

    expect(StyleSheet.flatten(name.props.style)).toMatchObject({ ...typography.subhead, fontWeight: fontWeight.semibold, color: tokens.text.primary, flex: 1, minWidth: 0 });
    expect(StyleSheet.flatten(band.props.style)).toMatchObject({ backgroundColor: tokens.table.groupFill, paddingHorizontal: space.md, paddingVertical: space.xs, flexDirection: 'row' });
    expect(band.parent).toBe(screen.getByTestId('grn-item-lines-g1', hidden));
    expect(date.parent).toBe(band);
    expect(textsIn(band)).toEqual(['Fictional Orchard', '1 Oct 26']);
    expect(StyleSheet.flatten(date.props.style)).toMatchObject({ ...typography.footnote, color: tokens.text.primary });
    expect(band).toHaveProp('accessible', true);
    expect(band).toHaveProp('accessibilityLabel', 'Fictional Orchard, 1 Oct 2026');
  });

  it('puts the date under the name at large text', async () => {
    signIn('customer', ['customer-fictional-1', 'customer-fictional-2']);
    mockFontScale = 2;
    await draw();
    const band = screen.getByTestId('grn-item-lines-customer-g1', hidden).parent!;

    expect(textsIn(band)).toEqual(['Fictional Orchard', '1 Oct 26']);
    expect(StyleSheet.flatten(band.props.style).flexDirection).not.toBe('row');
  });

  it('has the date alone above the lines, with no band, for one customer sorted by number', async () => {
    await draw();
    const tokens = getTokens('orange', 'light');
    const date = screen.getByTestId('grn-item-lines-g1-date', hidden);

    expect(there(/^grn-item-lines-customer-/)).toBe(0);
    expect(date).toHaveTextContent('1 Oct 26');
    expect(date).toHaveProp('accessibilityLabel', '1 Oct 2026');
    expect(date.parent).toBe(screen.getByTestId('grn-item-lines-g1', hidden));
    expect(StyleSheet.flatten(date.props.style)).toMatchObject({ ...typography.footnote, color: tokens.text.secondary });
    expect(StyleSheet.flatten(date.props.style).backgroundColor).toBeUndefined();
  });

  it('has the name alone on its band, with no date and no stop of its own, when sorted by date', async () => {
    signIn('customer', ['customer-fictional-1', 'customer-fictional-2']);
    mockFilters = { ...mockFilters, request: { p_sort_by: 'date', p_sort_order: 'desc' }, sort: { field: 'date', order: 'desc' } };
    await draw();
    const band = screen.getByTestId('grn-item-lines-customer-g1', hidden).parent!;

    expect(StyleSheet.flatten(band.props.style).backgroundColor).toBe(getTokens('orange', 'light').table.groupFill);
    expect(textsIn(band)).toEqual(['Fictional Orchard']);
    expect(band).toHaveProp('accessible', false);
    expect(screen.queryByTestId(/^grn-item-lines-g\d+-date$/, hidden)).not.toBeOnTheScreen();
  });

  it('shows no name when an account with two customers filters to one', async () => {
    signIn('customer', ['customer-fictional-1', 'customer-fictional-2']);
    filterBy('customer-fictional-1');
    await draw();

    expect(view()).toEqual({ lines: 2, cards: 0 });
    expect(there(/^grn-item-lines-customer-/)).toBe(0);
  });

  it('shows placeholder lines on the first load', async () => {
    jest.mocked(getAssignedCustomerGRNItems).mockReturnValue(new Promise(() => {}) as never);
    await draw();

    expect(screen.getByTestId('grn-item-lines-skeleton').props.accessibilityState).toEqual({ busy: true });
  });
});

describe.each(['admin', 'supervisor', 'staff'])('a %s account', (role) => {
  beforeEach(() => signIn(role));

  // WH-673, section 24: one line per item is the list's own view for every role.
  it('has the lines, with every customer named, with no customer in the filter, also with a name in the search', async () => {
    mockSearch = 'Fictional Orchard';
    await draw();

    expect(view()).toEqual({ lines: 2, cards: 0 });
    expect(screen.getByTestId('grn-item-lines-heading')).toBeOnTheScreen();
    expect(screen.getByTestId('grn-item-lines-customer-g1', hidden)).toHaveTextContent('Fictional Orchard');
    expect(screen.getByTestId('grn-item-lines-customer-g2', hidden)).toHaveTextContent('Fictional Mills');
    expect(swipeables()).toBe(0);
    expect(look()).toEqual({ label: DETAILS, icon: ['chevron-double-down'], expanded: false });
    await tapStep();
    expect(look()).toEqual({ label: CARDS, icon: ['view-agenda-outline'], expanded: true });
    expect(view()).toEqual({ lines: 2, cards: 0 });
    await tapStep();
    expect(look()).toEqual({ label: LINES, icon: ['view-list-outline'], expanded: true });
    expect(view()).toEqual({ lines: 0, cards: 2 });
    expect(openCards(1, 2)).toEqual([true, true]);
    expect(screen.queryByTestId('grn-item-lines-heading')).toBeNull();
    expect(swipeables()).toBe(2);
  });

  it('has the lines with a customer in the filter, without the name for one and with it for two', async () => {
    filterBy('customer-fictional-1');
    await draw();

    expect(view()).toEqual({ lines: 2, cards: 0 });
    expect(label()).toBe(DETAILS);
    expect(there(/^grn-item-lines-customer-/)).toBe(0);
    expect(swipeables()).toBe(0);

    await setCustomers('customer-fictional-1', 'customer-fictional-2');
    expect(screen.getByTestId('grn-item-lines-customer-g2', hidden)).toHaveTextContent('Fictional Mills');
  });
});

describe('the toggle in the one-line view', () => {
  beforeEach(() => {
    signIn('admin');
    filterBy('customer-fictional-1');
  });

  it('goes lines, lines with details, cards open, and lines again, each step naming the next tap', async () => {
    await draw();
    expect(look()).toEqual({ label: DETAILS, icon: ['chevron-double-down'], expanded: false });
    expect(lineDetails('a', 'b', 'c')).toEqual([false, false, false]);

    await tapStep();
    expect(look()).toEqual({ label: CARDS, icon: ['view-agenda-outline'], expanded: true });
    expect(view()).toEqual({ lines: 2, cards: 0 });
    expect(lineDetails('a', 'b', 'c')).toEqual([true, true, true]);

    await tapStep();
    expect(look()).toEqual({ label: LINES, icon: ['view-list-outline'], expanded: true });
    expect(view()).toEqual({ lines: 0, cards: 2 });
    expect(openCards(1, 2)).toEqual([true, true]);
    expect(there(/^grn-detail-sub-/)).toBe(0);
    // Step 3 has the cards' own Print and Edit.
    expect(swipeables()).toBe(2);
    expect((screen.getByTestId('grn-card-g1').props.accessibilityActions as { name: string }[]).map((a) => a.name)).toEqual(['print', 'edit']);

    await tapStep();
    expect(look()).toEqual({ label: DETAILS, icon: ['chevron-double-down'], expanded: false });
    expect(view()).toEqual({ lines: 2, cards: 0 });
    expect(lineDetails('a', 'b', 'c')).toEqual([false, false, false]);
  });

  it('clears on the next tap what was opened or closed by hand in each step', async () => {
    await draw();
    await userEvent.press(onLine('a', 'Fictional Rice'));
    expect(lineDetails('a', 'b')).toEqual([true, false]);
    await tapStep();
    // Opened by hand in step 1, it is open in step 2, not turned round.
    expect(lineDetails('a', 'b', 'c')).toEqual([true, true, true]);

    await userEvent.press(onLine('c', 'Fictional Wheat'));
    expect(lineDetails('a', 'b', 'c')).toEqual([true, true, false]);
    await tapStep();
    expect(openCards(1, 2)).toEqual([true, true]);

    await userEvent.press(screen.getByTestId('grn-card-toggle-g2'));
    expect(openCards(1, 2)).toEqual([true, false]);
    await userEvent.press(screen.getByText('Fictional Rice'));
    await tapStep();
    expect(lineDetails('a', 'b', 'c')).toEqual([false, false, false]);
    await tapStep();
    await tapStep();
    expect(openCards(1, 2)).toEqual([true, true]);
    expect(there(/^grn-detail-sub-/)).toBe(0);
  });

  it.each([
    ['lines', 0, { lines: 3, cards: 0 }],
    ['lines with details', 1, { lines: 3, cards: 0 }],
    ['cards', 2, { lines: 0, cards: 3 }],
  ])('a page loaded later follows the %s step', async (_name, taps, expected) => {
    jest.mocked(getAllGRNItems).mockReset();
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer(ROWS, true) as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([line(3, 'd', 'Fictional Jeera')]) as never);
    await draw();
    for (let tap = 0; tap < taps; tap++) await tapStep();
    await endReached();

    expect(view()).toEqual(expected);
    if (taps === 2) expect(openCards(3)).toEqual([true]);
    else expect(lineDetails('d')).toEqual([taps === 1]);
  });

  it('keeps a GRN split over two pages together, with its number once', async () => {
    jest.mocked(getAllGRNItems).mockReset();
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([RICE], true) as never);
    jest.mocked(getAllGRNItems).mockResolvedValueOnce(answer([POTATO]) as never);
    await draw();
    await endReached();

    expect(view()).toEqual({ lines: 1, cards: 0 });
    const grn = screen.getByTestId('grn-item-lines-g1');
    expect(textsIn(grn).filter((text) => text === '0161')).toHaveLength(1);
    expect(within(grn).getByTestId('grn-item-line-b', hidden)).toBeOnTheScreen();
  });
});

describe('the Customer filter set, changed and taken off', () => {
  beforeEach(() => signIn('staff'));

  // WH-673, section 24.2: the step stays when a customer is chosen, changed or taken out.
  /** What is drawn at each step: lines, lines with their details, or open cards. */
  const expectStep = (taps: number) => {
    if (taps === 2) {
      expect(view()).toEqual({ lines: 0, cards: 2 });
      expect(openCards(1, 2)).toEqual([true, true]);
    } else {
      expect(view()).toEqual({ lines: 2, cards: 0 });
      expect(lineDetails('a', 'b', 'c')).toEqual([taps === 1, taps === 1, taps === 1]);
    }
  };

  it.each([
    [0, DETAILS],
    [1, CARDS],
    [2, LINES],
  ])('stays at step %s when a customer is chosen and taken out', async (taps, name) => {
    await draw();
    for (let tap = 0; tap < taps; tap++) await tapStep();

    await setCustomers('customer-fictional-1');
    expect(label()).toBe(name);
    expectStep(taps);

    await setCustomers();
    expect(label()).toBe(name);
    expectStep(taps);
  });

  it.each([
    [0, DETAILS],
    [1, CARDS],
    [2, LINES],
  ])('keeps step %s when the customer or the sort changes, also after it is taken off', async (taps, name) => {
    filterBy('customer-fictional-1');
    await draw();
    for (let tap = 0; tap < taps; tap++) await tapStep();

    await setCustomers('customer-fictional-2');
    expect(label()).toBe(name);
    mockFilters = { ...mockFilters, request: { ...mockFilters.request, p_sort_order: 'asc' }, sort: { field: 'gr_no', order: 'asc' } };
    await redraw();
    expect(label()).toBe(name);

    await setCustomers();
    expect(label()).toBe(name);
    expectStep(taps);
    await setCustomers('customer-fictional-1');
    expect(label()).toBe(name);
    expectStep(taps);
  });

  it('changes the rows with the filter\'s answer, not before it', async () => {
    await draw();
    let finish!: (value: unknown) => void;
    jest.mocked(getAllGRNItems).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }) as never);
    await setCustomers('customer-fictional-1');
    // The rows on screen still answer no customer: both names stay.
    expect(view()).toEqual({ lines: 2, cards: 0 });
    expect(there(/^grn-item-lines-customer-/)).toBe(2);

    await act(async () => { finish(answer([RICE, POTATO])); });
    expect(view()).toEqual({ lines: 1, cards: 0 });
    expect(there(/^grn-item-lines-customer-/)).toBe(0);
  });
});

describe('the heading row under the header (WH-673, Dispatches design section 14)', () => {
  const HEADING = 'grn-item-lines-heading';
  /** One heading row, under the header and so no part of the list that scrolls. */
  const expectHeadingPinned = () => {
    expect(screen.getAllByTestId(HEADING)).toHaveLength(1);
    expect(list()!.queryAll((node) => node.props.testID === HEADING)).toHaveLength(0);
  };

  it('is there once in both lines steps, outside the scrolling list, and not with the cards', async () => {
    await draw();
    expectHeadingPinned();

    await tapStep();
    expect(view()).toEqual({ lines: 2, cards: 0 });
    expectHeadingPinned();

    await tapStep();
    expect(view()).toEqual({ lines: 0, cards: 2 });
    expect(screen.queryByTestId(HEADING, hidden)).not.toBeOnTheScreen();

    await tapStep();
    expectHeadingPinned();
  });

  it('leaves the filtered note in the list, scrolling under it', async () => {
    mockFilters = { ...mockFilters, request: { ...mockFilters.request, p_filters: { item_ids: ['item-fictional-1'] } } };
    await draw();

    expectHeadingPinned();
    expect(list()!.queryAll((node) => node.props.testID === 'grn-item-lines-filtered-note')).toHaveLength(1);
  });

  it('stands in from the sides exactly as the lines do, its columns too', async () => {
    await draw();
    const head = screen.getByTestId(HEADING);
    // From edge to edge of the screen (WH-673, design section 17).
    expect(sideInsets(head)).toEqual({ left: 0, right: 0 });

    for (const lot of ['a', 'b', 'c']) {
      expect(sideInsets(lineNode(lot))).toEqual(sideInsets(head));
      expect(sidePadding(screen.getByTestId(`grn-item-line-toggle-${lot}`, hidden))).toEqual(sidePadding(head));
    }
  });

  it('is not there on the first load, over the placeholder lines', async () => {
    jest.mocked(getAssignedCustomerGRNItems).mockImplementation(() => new Promise(() => {}) as never);
    await draw();

    expect(screen.getByTestId('grn-item-lines-skeleton')).toBeOnTheScreen();
    expect(screen.queryByTestId(HEADING, hidden)).not.toBeOnTheScreen();
  });

  it('is not there with no rows', async () => {
    serve([]);
    await draw();

    expect(view()).toEqual({ lines: 0, cards: 0 });
    expect(screen.queryByTestId(HEADING, hidden)).not.toBeOnTheScreen();
  });

  it('is not there when the list could not be loaded', async () => {
    jest.mocked(getAssignedCustomerGRNItems).mockRejectedValue(new Error('Fictional failure'));
    await draw();

    expect(screen.getByText(t('lists.grn.loadFailedTitle'))).toBeOnTheScreen();
    expect(screen.queryByTestId(HEADING, hidden)).not.toBeOnTheScreen();
  });
});

describe('states of the one-line view', () => {
  it('says once, above the lines, that only the matching items show', async () => {
    mockFilters = { ...mockFilters, request: { ...mockFilters.request, p_filters: { item_ids: ['item-fictional-1'] } } };
    await draw();

    expect(screen.getAllByText('Only the items that match the filters are shown.')).toHaveLength(1);
    expect(screen.getByTestId('grn-item-lines-filtered-note')).toHaveTextContent('Only the items that match the filters are shown.');
  });

  it.each([['rack', { rack: 'R4' }, 'r4'], ['mark', { package_mark: 'Blue tie' }, 'blue']])(
    'opens the item a search matched by its %s, and no other',
    async (_what, over, search) => {
      mockSearch = search;
      serve([line(1, 'a', 'Fictional Rice', over), POTATO]);
      await draw();

      expect(lineDetails('a', 'b')).toEqual([true, false]);
      await tapStep();
      expect(lineDetails('a', 'b')).toEqual([true, true]);
    }
  );

  it('keeps the unsent note under the last line of its GRN, and says it on that line', async () => {
    mockUnsentChanged = 'g1';
    await draw();

    const note = screen.getByTestId('grn-item-lines-unsent-g1', hidden);
    const grn = screen.getByTestId('grn-item-lines-g1');
    const ids = grn.queryAll((n) => /^grn-item-line-[ab]$|^grn-item-lines-unsent-g1$/.test(String(n.props.testID ?? ''))).map((n) => n.props.testID);
    expect(ids).toEqual(['grn-item-line-a', 'grn-item-line-b', 'grn-item-lines-unsent-g1']);
    expect(textsIn(note)).toEqual(['Not sent yet']);
    expect(lineNode('a').props.accessibilityLabel).not.toContain('Not sent yet');
    expect(lineNode('b').props.accessibilityLabel).toMatch(/, Not sent yet$/);
    expect(there('grn-item-lines-unsent-g2')).toBe(0);
  });

  it('has no dispatches button on a GRN not sent yet', async () => {
    mockUnsentNew = 'g1';
    serve([line(1, 'a', 'Fictional Rice', { rack: 'R4' }), line(1, 'b', 'Fictional Potatoes')]);
    await draw();
    await tapStep();

    expect(lineDetails('a', 'b')).toEqual([true, false]);
    expect(there(/^grn-item-line-dispatches-/)).toBe(0);
    expect((lineNode('a').props.accessibilityActions as { name: string }[]).map((a) => a.name)).toEqual(['openGrn', 'toggleLine']);
  });

  it('says offline when the lines were loaded', async () => {
    mockOffline = true;
    await draw();

    expect(screen.getByTestId('grn-last-updated')).toBeOnTheScreen();
    expect(view()).toEqual({ lines: 2, cards: 0 });
  });

  it('keeps the day headings when sorted by date', async () => {
    mockFilters = { ...mockFilters, request: { p_sort_by: 'date', p_sort_order: 'desc' }, sort: { field: 'date', order: 'desc' } };
    await draw();

    expect(screen.getAllByLabelText(/, 2 GRNs$/, hidden)).toHaveLength(1);
    expect(view()).toEqual({ lines: 2, cards: 0 });
  });

  // WH-678: with the narrower stock column, Received stays in its column for ordinary figures, and still moves under for wide ones.
  it.each([
    ['in its column', 100, true, '100'],
    ['under the item too, for a wide figure', 9999999, false, '99,99,999\u00A0bags'],
  ])('puts the number on its own line and Kg each under the item at large text, Received %s, cutting no figure', async (_name, qty, column, received) => {
    mockFontScale = 2;
    serve([line(1, 'a', 'Fictional Rice', { qty })]);
    await draw();

    expect(screen.queryByTestId('grn-item-lines-heading-grn')).toBeNull();
    expect(screen.queryByTestId('grn-item-lines-heading-kgEach')).toBeNull();
    expect(screen.queryAllByTestId('grn-item-lines-heading-received')).toHaveLength(column ? 1 : 0);
    const toggle = screen.getByTestId('grn-item-line-toggle-a', hidden);
    expect(within(toggle).queryByText('0161', hidden)).toBeNull();
    expect(within(lineNode('a')).getByText('0161')).toBeOnTheScreen();
    expect(textsIn(toggle)).toEqual(['Fictional Rice', '50\u00A0kg\u00A0each', received, '100']);
  });

  it('writes the labels and figures in Gujarati, the GRN number in 0-9', async () => {
    setLanguage('gu');
    signIn('admin');
    filterBy('customer-fictional-1');
    await draw();
    const press = (name: string) => userEvent.press(screen.getByRole('button', { name }));

    expect(textsIn(lineNode('a')).slice(0, 5)).toEqual(['0161', 'Fictional Rice', '૧૦૦', '૫૦', '૧૦૦']);
    await press('બધી આવક પાવતીની આઇટમની વિગતો ખોલો');
    await press('આવક પાવતી કાર્ડમાં બતાવો');
    expect(view()).toEqual({ lines: 0, cards: 2 });
    await press('દરેક આઇટમ એક લીટીમાં બતાવો');
    expect(view()).toEqual({ lines: 2, cards: 0 });
  });
});

describe('the smaller stock pill and the open item\'s details (WH-651)', () => {
  beforeEach(() => {
    signIn('admin');
    filterBy('customer-fictional-1');
  });

  const styleOf = (node: Host) => StyleSheet.flatten(node.props.style) as Record<string, unknown>;
  const pillTexts = (pill: Host) => pill.children as Host[];
  const SMALL_TEXT = { fontSize: 15, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'], textAlign: 'right' };
  const stocks = (...values: number[]) => values.map((stock, i) => line(i + 1, `s${i}`, `Fictional Item ${i}`, { qty: 20000, stock }));
  /** The stock column (WH-678): the widest figure in 15 pt bold, and at least the heading icon (24). */
  const stockColumn = (shown: string[], scale = 1) =>
    Math.max(numberColumnWidth({ scale, numberWidth: (base: number) => Math.ceil(base * scale) }, 0, [], shown, 15), 24);
  /** A line's stock: the last text of that figure on the line (the received figure may read the same). */
  const lineStock = (lot: string, shown: string) => within(lineNode(lot)).getAllByText(shown, hidden).at(-1)!;
  /** What a pill would draw round the number. */
  const PILL_BOX = ['backgroundColor', 'borderWidth', 'borderColor', 'borderRadius', 'padding', 'paddingHorizontal', 'paddingVertical'] as const;

  // WH-678: the pill of the lines went; the number alone is left, in the colour of its level.
  it.each([
    ['0 in stock', 0, 'negative'],
    ['low', 10, 'negative'],
    ['part', 50, 'critical'],
    ['full', 100, 'positive'],
  ] as const)('draws the stock as a plain number in 15/20 semibold in its level\'s colour, no pill: %s', async (_name, stock, level) => {
    serve([line(1, 'a', 'Fictional Rice', { stock })]);
    await draw();

    const figure = lineStock('a', String(stock));
    expect(styleOf(figure)).toMatchObject({ ...SMALL_TEXT, color: getTokens('orange', 'light').status[level].text });
    const column = figure.parent as Host;
    expect(column.children).toHaveLength(1);
    for (const key of PILL_BOX) {
      expect(styleOf(figure)[key]).toBeUndefined();
      expect(styleOf(column)[key]).toBeUndefined();
    }
    expect(textsIn(column)).toEqual([String(stock)]);
  });

  it.each([
    ['one to three figures', [0, 35, 400], ['0', '35', '400']],
    ['four figures', [0, 9999], ['0', '9,999']],
    ['five figures', [0, 35, 12345], ['0', '35', '12,345']],
  ])('gives every stock one column, as wide as the widest in view, under its heading: %s', async (_name, values, shown) => {
    serve(stocks(...values));
    await draw();

    const width = stockColumn(shown);
    shown.forEach((text, i) => {
      expect(styleOf(lineStock(`s${i}`, text).parent as Host).width).toBe(width);
    });
    expect(styleOf(screen.getByTestId('grn-item-lines-heading-stock')).width).toBe(width);
  });

  it('grows the column with larger text', async () => {
    mockFontScale = 1.3;
    serve(stocks(12345));
    await draw();

    expect(styleOf(lineStock('s0', '12,345').parent as Host).width).toBe(stockColumn(['12,345'], 1.3));
  });

  it('sizes the column for Gujarati digits, the number plain', async () => {
    setLanguage('gu');
    serve(stocks(400));
    await draw();

    const figure = lineStock('s0', '૪૦૦');
    // Gujarati takes a taller line (21) at the same size.
    expect(styleOf(figure)).toMatchObject({ ...SMALL_TEXT, lineHeight: 21 });
    expect(styleOf(figure.parent as Host).width).toBe(stockColumn(['૪૦૦']));
  });

  it.each([
    ['the ordinary list', false],
    ['step 3 of the one-line view', true],
  ])('leaves the GRN card\'s pill at 17/22 with 8 at the sides: %s', async (_name, steps) => {
    if (!steps) mockFilters = byNumber();
    await draw();
    await tapStep();
    await tapStep();

    const pill = within(screen.getByTestId('grn-card-stock-g1', hidden)).getByText('9,999', hidden).parent as Host;
    expect(styleOf(pill)).toMatchObject({ paddingHorizontal: 8, paddingVertical: 2 });
    expect(pillTexts(pill)).toHaveLength(2);
    for (const text of pillTexts(pill)) expect(styleOf(text)).toMatchObject({ fontSize: 17, lineHeight: 22, fontWeight: '600' });
  });

  /** Where the item's name starts inside an open line, taken from the row as drawn: padding, GRN column, gap. */
  const nameStart = (lot: string) => {
    const row = screen.getByTestId(`grn-item-line-toggle-${lot}`, hidden);
    const rowStyle = styleOf(row);
    const column = styleOf(row.children[0] as Host);
    return (rowStyle.paddingHorizontal as number) + (column.width as number) + (rowStyle.gap as number);
  };
  const detailsStart = (lot: string) => styleOf(screen.getByTestId(`grn-item-line-sub-${lot}`, hidden)).paddingLeft as number;
  const detailed = (gr_no: string) => [
    line(1, 'a', 'Fictional Rice', { gr_no, packaging: 'Katta', rack: 'A-12', package_mark: 'SRT' }),
    line(1, 'b', 'Fictional Potatoes', { gr_no, rack: 'B-3' }),
    line(2, 'c', 'Fictional Wheat', { package_mark: 'Blue tie' }),
  ];
  /** Opens every item and returns where the details start, checked against where each line's name starts. */
  const openedUnderNames = async () => {
    await draw();
    await tapStep();
    const starts = ['a', 'b', 'c'].map(detailsStart);
    // The second item of a GRN has an empty GRN column, as wide as the first's.
    expect(starts).toEqual(['a', 'b', 'c'].map(nameStart));
    expect(new Set(starts).size).toBe(1);
    return starts[0];
  };

  it('starts the details of every item under the item name, following a longer GRN number and larger text', async () => {
    serve(detailed('0161'));
    const short = await openedUnderNames();
    await screen.unmount();

    serve(detailed('16100000'));
    expect(await openedUnderNames()).toBeGreaterThan(short);
    await screen.unmount();

    mockFontScale = 1.3;
    serve(detailed('0161'));
    expect(await openedUnderNames()).toBeGreaterThan(short);
  });

  it.each([[1.5], [2]])('has no indent at font scale %s, where the GRN number has its own line', async (scale) => {
    mockFontScale = scale;
    serve(detailed('0161'));
    await draw();
    await tapStep();

    // 7: the open box's own side padding, the same as the row's.
    expect(['a', 'b', 'c'].map(detailsStart)).toEqual([7, 7, 7]);
    expect(styleOf(screen.getByTestId('grn-item-line-toggle-a', hidden)).paddingHorizontal).toBe(7);
  });

  it('leaves the open card\'s details at the box\'s own side padding', async () => {
    serve(detailed('0161'));
    await draw();
    await tapStep();
    await tapStep();
    await userEvent.press(screen.getByTestId('grn-detail-toggle-a'));

    expect(styleOf(screen.getByTestId('grn-detail-sub-a', hidden)).paddingLeft).toBe(7);
  });
});

describe('the GRN lines from edge to edge (WH-673, Dispatches design section 17)', () => {
  const EDGE = { left: 0, right: 0 };
  const MARGIN = { left: layout.marginCompact, right: layout.marginCompact };
  /** Where a box's content starts and ends, from the screen's edges. */
  const contentEdges = (node: Host) => {
    const out = sideInsets(node);
    const inside = sidePadding(node);
    return { left: out.left + inside.left, right: out.right + inside.right };
  };

  it('takes each GRN, its lines and the customer name to the edges, their text 12 inside', async () => {
    signIn('customer', ['customer-fictional-1', 'customer-fictional-2']);
    await draw();

    for (const id of ['g1', 'g2']) expect(sideInsets(screen.getByTestId(`grn-item-lines-${id}`, hidden))).toEqual(EDGE);
    for (const lot of ['a', 'b', 'c']) expect(sideInsets(lineNode(lot))).toEqual(EDGE);
    expect(sidePadding(screen.getByTestId('grn-item-line-toggle-a', hidden))).toEqual({ left: space.md, right: space.md });
  });

  it('takes the first-load lines to the edges too', async () => {
    jest.mocked(getAssignedCustomerGRNItems).mockReturnValue(new Promise(() => {}) as never);
    await draw();

    expect(sideInsets(screen.getByTestId('grn-item-lines-skeleton'))).toEqual(EDGE);
  });

  it('keeps the margin on the cards of step 3', async () => {
    await draw();
    await tapStep();
    await tapStep();

    for (const id of ['g1', 'g2']) expect(sideInsets(screen.getByTestId(`grn-card-${id}`))).toEqual(MARGIN);
  });

  it('keeps the margin on the day headings and the filtered note', async () => {
    mockFilters = {
      ...mockFilters,
      request: { p_sort_by: 'date', p_sort_order: 'desc', p_filters: { item_ids: ['item-fictional-1'] } },
      sort: { field: 'date', order: 'desc' },
    };
    await draw();

    expect(sideInsets(screen.getByTestId('grn-item-lines-filtered-note'))).toEqual(MARGIN);
    expect(contentEdges(screen.getByLabelText(/, 2 GRNs$/, hidden))).toEqual({ left: layout.marginCompact + space.xs, right: layout.marginCompact + space.xs });
  });

  it('stands "Last updated" one margin from the edges', async () => {
    mockOffline = true;
    await draw();

    expect(contentEdges(screen.getByTestId('grn-last-updated'))).toEqual(MARGIN);
  });

  it.each([
    ['the loading footer', () => new Promise(() => {}), () => screen.getByText(t('lists.grn.loadingMore')).parent!],
    ['the failed-page footer', () => Promise.reject(new Error('Fictional failure')), () => screen.getByTestId('grn-load-more-error')],
  ])('keeps the margin on %s', async (_name, secondPage, footer) => {
    jest.mocked(getAssignedCustomerGRNItems).mockReset();
    jest.mocked(getAssignedCustomerGRNItems).mockResolvedValueOnce(answer(ROWS, true) as never);
    jest.mocked(getAssignedCustomerGRNItems).mockImplementationOnce(secondPage as never);
    await draw();
    await endReached();

    expect(contentEdges(footer())).toEqual(MARGIN);
  });

  // WH-695 replaces "no total under a GRN of two lines": two or more lines have one.
  it('has a total under a GRN of two lines, of what was received and what is in stock, and none under a GRN of one', async () => {
    await draw();

    expect(textsIn(screen.getByTestId('grn-item-lines-g1'))).toEqual([
      // Sorted by number: the GRN's date stands above its lines (WH-673, design section 22).
      '1 Oct 26', '0161', 'Fictional Rice', '100', '50', '100', 'Fictional Potatoes', '400', '—', '0', 'Total bags', '500', '100',
    ]);
    expect(textsIn(screen.getByTestId('grn-item-lines-total-g1', hidden))).toEqual(['Total bags', '500', '100']);
    expect(screen.queryByTestId('grn-item-lines-total-g2', hidden)).not.toBeOnTheScreen();
  });
});

describe('a name cut on a GRN line (WH-673, design section 17)', () => {
  const LONG = 'Fictional Premium Long Grain Basmati Rice of the Second Harvest';
  const fullName = (lot: string) => screen.queryByTestId(`grn-item-line-name-${lot}`, hidden);
  const actions = (lot: string) => (lineNode(lot).props.accessibilityActions as { name: string }[]).map((a) => a.name);
  /** A GRN not sent yet has no dispatches to view: with no rack or mark there is nothing else to open. */
  beforeEach(() => {
    mockUnsentNew = 'g1';
    serve([line(1, 'a', LONG), line(1, 'b', 'Fictional Rice')]);
  });

  it('makes a line with nothing else to show open, with the name in full', async () => {
    await draw();
    await measureNames();
    expect(actions('a')).toEqual(['openGrn']);
    expect(iconsIn(lineNode('a'))).not.toContain('chevron-down');

    await measureNames(LONG);

    expect(actions('a')).toEqual(['openGrn', 'toggleLine']);
    expect(iconsIn(lineNode('a'))).toContain('chevron-down');
    await userEvent.press(onLine('a', LONG));
    expect(lineDetails('a')).toEqual([true]);
    expect(onLine('a', LONG).props.numberOfLines).toBe(1);
    expect(textsIn(screen.getByTestId('grn-item-line-sub-a', hidden))).toEqual([LONG]);
    expect(fullName('a')!.props.numberOfLines).toBeUndefined();
    // A screen reader hears the name once, from the line's own label.
    expect((lineNode('a').props.accessibilityLabel as string).split(LONG)).toHaveLength(2);
  });

  it('gives a name that fits nothing to open', async () => {
    await draw();
    await measureNames(LONG);

    expect(actions('b')).toEqual(['openGrn']);
    expect(iconsIn(lineNode('b'))).not.toContain('chevron-down');
    await userEvent.press(onLine('b', 'Fictional Rice'));
    expect(lineDetails('b')).toEqual([false]);
  });

  it('gives the name first in the details, for the cut line only when all are open', async () => {
    mockUnsentNew = '';
    serve([line(1, 'a', LONG, { rack: 'R4' }), line(1, 'b', 'Fictional Rice', { rack: 'R5' })]);
    await draw();
    await measureNames(LONG);
    await tapStep();

    expect(textsIn(screen.getByTestId('grn-item-line-sub-a', hidden))).toEqual([LONG, 'R4', 'View']);
    expect(textsIn(screen.getByTestId('grn-item-line-sub-b', hidden))).toEqual(['R5', 'View']);
  });

  it('has the name in full on the line at large text, and none in the details', async () => {
    mockFontScale = 2;
    mockUnsentNew = '';
    serve([line(1, 'a', LONG, { rack: 'R4' })]);
    await draw();

    expect(measures()).toHaveLength(0);
    expect(onLine('a', LONG).props.numberOfLines).toBeUndefined();
    await userEvent.press(onLine('a', LONG));
    expect(lineDetails('a')).toEqual([true]);
    expect(fullName('a')).not.toBeOnTheScreen();
  });
});

describe('the total under a GRN (WH-695)', () => {
  const tokens = getTokens('orange', 'light');
  const totalOf = (grn: string) => screen.queryByTestId(`grn-item-lines-total-${grn}`, hidden);
  const figure = (text: string) => within(totalOf('g1')!).getByText(text, hidden);
  const two = (stockA: number, stockB: number, over: Record<string, unknown> = {}) => [
    line(1, 'a', 'Fictional Rice', { stock: stockA }),
    line(1, 'b', 'Fictional Potatoes', { stock: stockB, ...over }),
  ];

  // 200 received; positive from 80 % left, critical from 20 %, negative under that and below zero.
  it.each([
    ['all left', 100, 100, '200', 'positive'],
    ['80 % left', 100, 60, '160', 'positive'],
    ['under 80 % left', 100, 59, '159', 'critical'],
    ['20 % left', 40, 0, '40', 'critical'],
    ['under 20 % left', 39, 0, '39', 'negative'],
    ['none left', 0, 0, '0', 'negative'],
    ['less than none', 10, -30, '-20', 'negative'],
  ] as const)('has the stock in the colour of its level and Received in the text colour, with %s', async (_name, a, b, total, level) => {
    serve(two(a, b));
    await draw();

    expect(textsIn(totalOf('g1')!)).toEqual(['Total bags', '200', total]);
    // Received comes first and the stock last (with all left, both read 200).
    const receivedFigure = within(totalOf('g1')!).getAllByText('200', hidden)[0]!;
    const stockFigure = within(totalOf('g1')!).getAllByText(total, hidden).at(-1)!;
    expect(receivedFigure).toHaveStyle({ ...typography.headline, color: tokens.text.primary });
    expect(stockFigure).toHaveStyle({ ...typography.headline, color: tokens.status[level].text });
    for (const node of [receivedFigure, stockFigure]) {
      expect(node.props.numberOfLines).toBe(1);
      expect(node.props.adjustsFontSizeToFit).toBeUndefined();
    }
  });

  it('stands on the grey strip, one stop for a screen reader in the words the lines use, with no control', async () => {
    serve(two(100, 20));
    await draw();

    const total = totalOf('g1')!;
    expect(total).toHaveStyle({ backgroundColor: tokens.table.insetFill, paddingVertical: space.sm });
    expect(total.props.accessible).toBe(true);
    expect(total.props.accessibilityLabel).toMatch(/^GRN 0161, Total, 200 bags received, 120 in stock, [A-Z][a-z ]+$/);
    expect(total.props.accessibilityRole).toBeUndefined();
    expect(total.props.onPress).toBeUndefined();
    expect(total.props.onClick).toBeUndefined();
    expect(total.props.accessibilityActions).toBeUndefined();
  });

  it('is headed "Total" alone when the items are packed differently', async () => {
    serve(two(100, 100, { packaging: 'Box' }));
    await draw();

    expect(textsIn(totalOf('g1')!)).toEqual(['Total', '200', '200']);
  });

  it('names the packing its items share', async () => {
    serve(two(100, 100).map((item) => ({ ...item, packaging: 'Box' })));
    await draw();

    expect(textsIn(totalOf('g1')!)).toEqual(['Total boxes', '200', '200']);
    expect(totalOf('g1')!.props.accessibilityLabel).toContain('200 boxes received');
  });

  it('is not there when a filter hides some of the items: it would read as the whole GRN\'s', async () => {
    mockFilters = { ...mockFilters, request: { p_sort_by: 'gr_no', p_sort_order: 'desc', p_filters: { stock_status: 'in_stock' } } };
    serve(two(100, 100));
    await draw();

    expect(view()).toEqual({ lines: 1, cards: 0 });
    expect(totalOf('g1')).not.toBeOnTheScreen();
  });

  it('keeps totals wider than any line whole, in the same columns as the lines and the other GRNs', async () => {
    serve([
      line(1, 'a', 'Fictional Rice', { qty: 6000, stock: 6000 }),
      line(1, 'b', 'Fictional Potatoes', { qty: 6000, stock: 6000 }),
      line(2, 'c', 'Fictional Wheat'),
    ]);
    await draw();

    const widthOf = (node: Host) => (StyleSheet.flatten(node.props.style) as { width?: number }).width!;
    const received = widthOf(within(totalOf('g1')!).getAllByText('12,000', hidden)[0]!);
    const cellsOfC = within(lineNode('c')).getAllByText('100', hidden);
    // Received: measured with the total, at its size, for every line of the list.
    expect(received).toBeGreaterThanOrEqual(numberColumnWidth({ scale: 1, numberWidth: (b) => b }, 0, [], ['12,000'], typography.headline.fontSize));
    expect(widthOf(cellsOfC[0]!)).toBe(received);
  });

  it('takes its figures under the label at large text, where the lines take theirs under the item', async () => {
    mockFontScale = 2;
    serve([line(1, 'a', 'Fictional Rice', { qty: 9999999, stock: 9999999 }), line(1, 'b', 'Fictional Potatoes')]);
    await draw();

    expect(textsIn(totalOf('g1')!)).toEqual(['Total bags', '1,00,00,099\u00A0bags', '1,00,00,099']);
    const label = figure('Total bags');
    expect(within(label.parent!).getByText('1,00,00,099\u00A0bags', hidden)).toBeOnTheScreen();
  });

  it('is in Gujarati with Gujarati digits, the GRN number in 0-9', async () => {
    setLanguage('gu');
    serve(two(100, 20));
    await draw();

    const total = totalOf('g1')!;
    expect(textsIn(total)).toEqual([expect.stringMatching(/^કુલ [\u0A80-\u0AFF]+$/), '૨૦૦', '૧૨૦']);
    expect(total.props.accessibilityLabel).toContain(' 0161, ');
    expect(total.props.accessibilityLabel).toContain('૨૦૦');
    expect(total.props.accessibilityLabel).not.toMatch(/Total|received|in stock/);
  });
});

describe('thin lines, the gap, the matched vehicle and the day heading (WH-696)', () => {
  const tokens = getTokens('orange', 'light');
  const dividersOf = (grn: string) =>
    screen.getByTestId(`grn-item-lines-${grn}`, hidden).queryAll((node) => {
      const style = (StyleSheet.flatten(node.props.style) ?? {}) as Record<string, unknown>;
      return style.height === 1 && style.backgroundColor === tokens.border.divider;
    });
  const gapOf = (grn: string) => screen.queryByTestId(`grn-item-lines-${grn}-space`, hidden);
  const matched = (grn: string) => screen.queryByTestId(`grn-item-lines-matched-${grn}`, hidden);

  it('draws one thin line between two items, starting at the item column, and none in a GRN of one', async () => {
    await draw();

    const lines = dividersOf('g1');
    expect(lines).toHaveLength(1);
    const inset = (StyleSheet.flatten(lines[0]!.props.style) as { marginLeft: number }).marginLeft;
    // Past the edge and the GRN column.
    expect(inset).toBeGreaterThan(space.md + space.sm);
    expect(dividersOf('g2')).toHaveLength(0);
  });

  it("leaves a gap above a customer's band that follows another GRN, and none above the first", async () => {
    signIn('admin');
    await draw();

    expect(gapOf('g1')).not.toBeOnTheScreen();
    expect(gapOf('g2')).toHaveStyle({ height: space.sm, backgroundColor: tokens.background.base });
  });

  it('has no gap between GRNs with no band', async () => {
    await draw();

    expect(view()).toEqual({ lines: 2, cards: 0 });
    expect(gapOf('g2')).not.toBeOnTheScreen();
  });

  it('names the vehicle above the lines of the GRN whose number holds a searched word, the match bold', async () => {
    mockSearch = 'ab1234';
    serve([RICE, POTATO, line(2, 'c', 'Fictional Wheat', { registration: 'GJ05ZZ9999' })]);
    await draw();

    expect(matched('g1')).toHaveTextContent('Matched GJ01AB1234');
    expect(matched('g1')).toHaveStyle({ ...typography.footnote, color: tokens.text.secondary });
    expect(within(matched('g1')!).getByText('AB1234', hidden)).toHaveStyle({ fontWeight: fontWeight.bold });
    expect(matched('g2')).not.toBeOnTheScreen();
  });

  it('names no vehicle without a search', async () => {
    await draw();

    expect(matched('g1')).not.toBeOnTheScreen();
  });

  it('has the day heading in the day heading colours', async () => {
    mockFilters = { ...mockFilters, request: { p_sort_by: 'date', p_sort_order: 'desc' }, sort: { field: 'date', order: 'desc' } };
    await draw();

    // The day's date in the text colour and its count on the neutral fill, not the brand's as other section headings.
    const heading = screen.getByLabelText(/, 2 GRNs$/, hidden);
    const date = (heading.props.accessibilityLabel as string).replace(/, 2 GRNs$/, '').toUpperCase();
    expect(within(heading).getByText(date, hidden)).toHaveStyle({ color: tokens.text.primary });
    const count = within(heading).getByText('2', hidden);
    expect(count).toHaveStyle({ color: tokens.status.neutral.text });
    expect(count.parent!).toHaveStyle({ backgroundColor: tokens.status.neutral.background });
  });
});
