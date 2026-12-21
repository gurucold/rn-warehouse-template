/**
 * WH-624 (reworks 1 to 9): the lines of an open GRN list card. The name alone on the main row with a chevron when
 * there is something to show; a tap frames the line in a box with its row highlighted, and shows the packing (its word
 * for one piece), the rack, the mark as icon and value pairs, and a View button to GRN details, Dispatches, at that
 * item. The figures are plain text. Fictional data only.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { grnListElement } from '../helpers/grnListElement';
import { TABLE_OUTLINE, BOXED_SIDE } from '@/components/common/DetailTable';
import { getTokens, iconSize, radius, space, touchTarget } from '@/theme/tokens';
import { getAllGRNItems } from '@/services/grn-service';
import { setLanguage } from '@/i18n';
import { formatCardDate } from '@/utils/formatters';
import { showClosedGrnCards } from '@/tests/helpers/grnCards';

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: jest.fn() }));
jest.mock('@shopify/flash-list', () => {
  const mockReact = require('react');
  return {
    FlashList: ({ data, renderItem }: { data: { key: string }[]; renderItem: (info: { item: unknown }) => unknown }) =>
      mockReact.createElement(
        mockReact.Fragment,
        null,
        data.map((item) => mockReact.createElement(mockReact.Fragment, { key: item.key }, renderItem({ item })))
      ),
  };
});
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => true }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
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
// What the phone holds that it has not sent (the overlay's edge): a GRN made here when `mockUnsentNew` is set.
let mockUnsentNew = false;
jest.mock('@/features/phone-copy/unsentOverlay', () => ({
  ...jest.requireActual('@/features/phone-copy/unsentOverlay'),
  getUnsentOverlay: () => ({
    ...jest.requireActual('@/features/phone-copy/unsentOverlay').getUnsentOverlay(),
    newDocuments: (kind: string) => (mockUnsentNew && kind === 'grn' ? [{ kind: 'grn', localId: 'grn-fictional-1' }] : []),
  }),
}));
let mockSearch = '';
jest.mock('@/features/filters/configs', () => ({ GRN_FILTERS: { listKey: 'grn-list' } }));
jest.mock('@/features/filters/filterModel', () => ({ readSearch: () => ({ text: mockSearch }) }));
jest.mock('@/features/filters/components/FilteredListHeader', () => ({
  FilteredListHeader: require('@/tests/helpers/grnCards').HeaderStepButton,
  filteredEmptyProps: () => ({ activeFilterCount: 0 }),
}));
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
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
const mockState = {
  theme: { preference: 'light', brand: 'orange' },
  auth: { userProfile: { id: 'profile-fictional', role: 'admin', assignedCustomerIds: [] } },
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

const GRN = 'grn-fictional-1';
const row = (grn_item_id: string, item_name: string, over: Record<string, unknown> = {}) => ({
  id: GRN,
  grn_id: GRN,
  grn_item_id,
  gr_no: 'RV15001',
  date: '2026-10-01',
  customer_id: 'customer-fictional-1',
  customer_name: 'Fictional Orchard',
  supervisor_name: null,
  registration: null,
  item_name,
  packaging: 'Bag',
  qty: 375,
  stock: 375,
  weight: 30,
  rack: null as string | null,
  package_mark: null as string | null,
  ...over,
});
const PLAIN = row('line-1', 'Ambali');
const FULL = row('line-2', 'Gur Rava', { packaging: 'Boxes', rack: '28BCD/F2/C7', package_mark: 'S.C. Nagar box', qty: 1725, stock: 75 });

type Host = ReturnType<typeof screen.getByTestId>;
const hidden = { includeHiddenElements: true };
const host = (testID: string) => screen.getByTestId(testID, hidden);
const textOf = (node: Host) =>
  [node.props.children].flat(Infinity).filter((child) => typeof child === 'string' || typeof child === 'number').join('');
const textsIn = (node: Host) => within(node).queryAllByText(/^/, hidden).map(textOf);
const iconsIn = (node: Host) => node.queryAll((n) => typeof n.props.name === 'string').map((n) => n.props.name as string);
const line = (id: string) => host(`grn-line-${id}`);
const details = (id: string) => screen.queryByTestId(`grn-detail-sub-${id}`, hidden);
/** The places kept for a chevron on a line: as wide as the icon, with or without one in it. */
const chevronPlaces = (id: string) => line(id).queryAll((n) => n.type === 'View' && StyleSheet.flatten(n.props.style)?.width === iconSize.sm);
const colours = getTokens('orange', 'light');
const styleOf = (node: Host) => StyleSheet.flatten(node.props.style) ?? {};
/** The line's main row: the first thing in the line, above its details. */
const mainRow = (id: string) => line(id).children[0] as Host;
const chevron = (id: string) => line(id).queryAll((n) => /^chevron-/.test(String(n.props.name)))[0]!;
const button = (id: string) => screen.queryByTestId(`grn-line-dispatches-${id}`, hidden);
const toDispatches = (id: string) => `/grn-details/${GRN}?tab=dispatches&lot=${id}`;
const actionsOf = (id: string) => (line(id).props.accessibilityActions as { label: string }[] | undefined)?.map((a) => a.label);
const act = (id: string, actionName: string) => line(id).props.onAccessibilityAction({ nativeEvent: { actionName } });

async function open(rows: ReturnType<typeof row>[]) {
  jest.mocked(getAllGRNItems).mockResolvedValue({
    success: true,
    message: '',
    data: { items: rows, pagination: { total_count: 1, limit: 20, offset: 0, has_more: false, unit: 'receipt' } },
  } as never);
  await render(grnListElement());
  await showClosedGrnCards();
  await userEvent.press(screen.getByTestId(`grn-card-toggle-${GRN}`));
}
const tapName = (name: string) => userEvent.press(screen.getByText(name));

beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  setLanguage('en');
  mockFontScale = 1;
  mockSearch = '';
  mockUnsentNew = false;
});

describe('the lines of an open card', () => {
  it('shows a closed line as its name and figures alone, a chevron on every line that opens, a plain one too', async () => {
    await open([PLAIN, FULL]);

    // 75 of 1,725 is low, so the status word stays under the name.
    expect(textsIn(line('line-2'))).toEqual(['Gur Rava', 'Low stock', '1,725', '30', '75']);
    expect(within(line('line-2')).queryByText(/28BCD|Nagar|^Box$/, hidden)).not.toBeOnTheScreen();
    expect(details('line-2')).not.toBeOnTheScreen();
    expect(within(line('line-2')).getByText('Gur Rava').props.numberOfLines).toBe(1);
    expect(iconsIn(line('line-2'))).toEqual(['chevron-down', 'alert']);
    expect(iconsIn(line('line-1'))).toEqual(['chevron-down']);
    expect(screen.getByTestId('grn-detail-toggle-line-1', hidden)).toBeOnTheScreen();
    expect(button('line-1')).not.toBeOnTheScreen();
    expect(button('line-2')).not.toBeOnTheScreen();
    expect(chevronPlaces('line-1')).toHaveLength(1);
    expect(chevronPlaces('line-2')).toHaveLength(1);
  });

  it('shows the packing for one piece and the rack side by side, and the mark on a line of its own, on a tap, and hides them on the next', async () => {
    await open([PLAIN, FULL]);

    await tapName('Gur Rava');

    const pair = (part: string) => host(`grn-detail-${part}-line-2`);
    // "Boxes" is written "Box", and shows even though the mark says box too.
    expect([textsIn(pair('packing')), iconsIn(pair('packing'))]).toEqual([['Box'], ['package-variant']]);
    expect([textsIn(pair('rack')), iconsIn(pair('rack'))]).toEqual([['28BCD/F2/C7'], ['view-grid-outline']]);
    expect([textsIn(pair('mark')), iconsIn(pair('mark'))]).toEqual([['S.C. Nagar box'], ['tag-text-outline']]);
    // The mark and the button share the last line; the packing and the rack are not on it.
    const lastLine = pair('mark').parent!.parent!;
    expect(styleOf(lastLine)).toMatchObject({ width: '100%', flexDirection: 'row', flexWrap: 'wrap' });
    expect(within(lastLine).getByTestId('grn-line-dispatches-line-2', hidden)).toBeOnTheScreen();
    expect(within(lastLine).queryByTestId('grn-detail-rack-line-2', hidden)).not.toBeOnTheScreen();
    expect(within(lastLine).queryByTestId('grn-detail-packing-line-2', hidden)).not.toBeOnTheScreen();
    expect(iconsIn(line('line-2'))).toContain('chevron-up');
    expect(details('line-1')).not.toBeOnTheScreen();

    await tapName('Gur Rava');
    expect(details('line-2')).not.toBeOnTheScreen();
  });

  it('gives no packing word for a blank packing or a bag, and no gap for what is missing', async () => {
    await open([row('line-1', 'Ambali', { packaging: '' }), row('line-3', 'Jeera', { rack: 'R4' })]);

    await tapName('Jeera');
    expect(textsIn(details('line-3')!)).toEqual(['R4', 'View']);
    // A plain line has the button alone.
    await tapName('Ambali');
    expect(textsIn(details('line-1')!)).toEqual(['View']);
  });

  it('keeps a line open while its card is closed and opened again', async () => {
    await open([FULL]);
    await tapName('Gur Rava');

    await userEvent.press(screen.getByTestId(`grn-card-toggle-${GRN}`));
    await userEvent.press(screen.getByTestId(`grn-card-toggle-${GRN}`));

    expect(details('line-2')).toBeOnTheScreen();
  });

  it('keeps the status tag of a low line under its name, closed and open', async () => {
    await open([row('line-4', 'Haldi', { stock: 2, rack: 'R9' })]);
    expect(within(line('line-4')).getByText('Low stock', hidden)).toBeOnTheScreen();

    await tapName('Haldi');
    expect(within(line('line-4')).getByText('Low stock', hidden)).toBeOnTheScreen();
  });

  it('opens the line a searched rack is on, and only that one', async () => {
    mockSearch = '28bcd';
    await open([FULL, row('line-3', 'Jeera', { rack: 'R4' })]);

    expect(details('line-2')).toBeOnTheScreen();
    expect(details('line-3')).not.toBeOnTheScreen();
  });

  it('says the rack after the mark, and offers View dispatches before Show more, then Show less', async () => {
    await open([FULL, PLAIN]);
    expect(line('line-2').props.accessibilityLabel).toMatch(/^Gur Rava, S\.C\. Nagar box, Rack 28BCD\/F2\/C7, /);
    expect(actionsOf('line-2')).toEqual(['View dispatches', 'Show more']);
    expect(actionsOf('line-1')).toEqual(['View dispatches', 'Show more']);

    await tapName('Gur Rava');
    expect(actionsOf('line-2')).toEqual(['View dispatches', 'Show less']);
  });

  it('opens and closes a plain line by its row action', async () => {
    await open([PLAIN]);

    await act('line-1', 'toggleLine');
    expect(await screen.findByTestId('grn-detail-sub-line-1', hidden)).toBeOnTheScreen();
    expect(actionsOf('line-1')).toEqual(['View dispatches', 'Show less']);
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('the box round an open line', () => {
  const three = [PLAIN, FULL, row('line-3', 'Jeera', { rack: 'R4' }), row('line-4', 'Haldi')];

  it('frames the open line with its details, the row highlighted as its heading', async () => {
    await open(three);
    expect(styleOf(line('line-2')).borderWidth).toBeUndefined();
    expect(styleOf(mainRow('line-2')).backgroundColor).toBeUndefined();

    await tapName('Gur Rava');

    expect(styleOf(line('line-2'))).toMatchObject({
      margin: space.xs,
      borderWidth: TABLE_OUTLINE,
      borderColor: colours.table.separator,
      borderRadius: radius.field,
      backgroundColor: colours.background.base,
    });
    expect(styleOf(line('line-2')).overflow).toBeUndefined();
    expect(within(line('line-2')).getByTestId('grn-detail-sub-line-2', hidden)).toBeOnTheScreen();
    expect(styleOf(mainRow('line-2'))).toMatchObject({ backgroundColor: colours.brand.subtle, minHeight: 36, paddingHorizontal: BOXED_SIDE });
    expect(styleOf(line('line-1')).borderWidth).toBeUndefined();

    await tapName('Gur Rava');
    expect(styleOf(line('line-2')).borderWidth).toBeUndefined();
    expect(styleOf(mainRow('line-2')).backgroundColor).toBeUndefined();
  });

  it('colours the chevron of an open line with the accent', async () => {
    await open(three);
    expect(chevron('line-2').props.color).toBe(colours.icon.secondary);

    await tapName('Gur Rava');

    expect(chevron('line-2').props).toMatchObject({ name: 'chevron-up', color: colours.table.accent });
    expect(chevron('line-1').props.color).toBe(colours.icon.secondary);
  });

  it('lets no divider touch the box, and keeps them between closed lines', async () => {
    await open(three);
    const divided = (id: string) => (styleOf(mainRow(id)).borderTopWidth ?? 0) > 0;
    expect(['line-1', 'line-2', 'line-3', 'line-4'].map(divided)).toEqual([false, true, true, true]);

    await tapName('Gur Rava');

    expect(['line-1', 'line-2', 'line-3', 'line-4'].map(divided)).toEqual([false, false, false, true]);
  });
});

describe('the spacing of the open card', () => {
  it('stands the table evenly inside the card, with wider row sides, and the box keeps them in line', async () => {
    await open([FULL, PLAIN]);
    let card = host(`grn-lines-${GRN}`).parent!;
    while (styleOf(card).padding === undefined && styleOf(card).paddingHorizontal === undefined) card = card.parent!;
    expect(styleOf(card).padding).toBe(space.sm);
    // The heading is a word (WH-680); what holds it is the heading row.
    expect(styleOf(within(host(`grn-lines-${GRN}`)).getByText('Stock').parent!).paddingHorizontal).toBe(space.md);
    expect(styleOf(mainRow('line-1')).paddingHorizontal).toBe(space.md);

    await tapName('Gur Rava');

    expect(space.xs + TABLE_OUTLINE + BOXED_SIDE).toBe(space.md);
    expect(styleOf(details('line-2')!)).toMatchObject({
      paddingLeft: BOXED_SIDE,
      paddingRight: BOXED_SIDE,
      paddingTop: space.sm,
      paddingBottom: space.sm,
      rowGap: space.xs,
    });
  });

  it('centres a closed one-line row in a touch target, and top-aligns an open one', async () => {
    await open([PLAIN, FULL]);
    expect(styleOf(mainRow('line-1')).alignItems).toBe('center');
    expect(styleOf(host('grn-detail-toggle-line-1'))).toMatchObject({ minHeight: touchTarget, marginVertical: -space.md });
    // A line with a status tag under its name is not centred.
    expect(styleOf(mainRow('line-2')).alignItems).not.toBe('center');

    await tapName('Ambali');

    expect(styleOf(mainRow('line-1')).alignItems).not.toBe('center');
    expect(styleOf(host('grn-detail-toggle-line-1')).marginVertical).toBeUndefined();
  });

  it('centres no row at large text, where figures stand under the name', async () => {
    mockFontScale = 2;
    await open([PLAIN]);

    expect(styleOf(mainRow('line-1')).alignItems).not.toBe('center');
  });
});

describe('the View button of an open line', () => {
  it("shows the truck and View, and opens GRN details, Dispatches, at that line's item, also with nothing dispatched", async () => {
    await open([PLAIN, FULL]);
    await tapName('Gur Rava');
    await tapName('Ambali');

    expect([iconsIn(button('line-2')!), textsIn(button('line-2')!)]).toEqual([['truck-fast-outline'], ['View']]);
    await userEvent.press(button('line-2')!);
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenLastCalledWith(toDispatches('line-2'));

    // Nothing dispatched from line 1: stock is all it received.
    await userEvent.press(button('line-1')!);
    expect(router.push).toHaveBeenLastCalledWith(toDispatches('line-1'));
  });

  it('is hidden from a screen reader, which has the row action, and is a full touch target', async () => {
    await open([PLAIN]);
    await tapName('Ambali');

    const view = button('line-1')!;
    expect(view.props).toMatchObject({ importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true });
    expect(styleOf(view).minHeight + view.props.hitSlop.top + view.props.hitSlop.bottom).toBe(touchTarget);
  });

  it('says જુઓ in Gujarati, with the full words still spoken for the row', async () => {
    setLanguage('gu');
    await open([PLAIN]);
    await tapName('Ambali');

    expect(textsIn(button('line-1')!)).toEqual(['જુઓ']);
    expect(actionsOf('line-1')![0]).toBe('જાવકની યાદી જુઓ');
  });

  it('is also what the row action follows, with the line closed', async () => {
    await open([FULL]);

    await act('line-2', 'viewDispatches');

    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith(toDispatches('line-2'));
  });

  it('is the only way from the card: the name and the figures open nothing', async () => {
    await open([FULL]);

    await tapName('Gur Rava');
    await userEvent.press(within(line('line-2')).getByText('1,725'));
    await userEvent.press(within(line('line-2')).getByText('75'));
    await userEvent.press(within(line('line-2')).getByText('30'));

    expect(router.push).not.toHaveBeenCalled();
  });

  it('stays at large text, where the quantity under the item is plain text', async () => {
    mockFontScale = 2;
    await open([PLAIN]);

    await userEvent.press(within(line('line-1')).getByText('375\u00A0bags'));
    expect(router.push).not.toHaveBeenCalled();
    expect(details('line-1')).not.toBeOnTheScreen();

    await tapName('Ambali');
    await userEvent.press(button('line-1')!);
    expect(router.push).toHaveBeenCalledWith(toDispatches('line-1'));
  });

  it('is not on a GRN not sent yet, where only a line with details opens', async () => {
    mockUnsentNew = true;
    await open([PLAIN, FULL]);

    expect(screen.queryByTestId('grn-detail-toggle-line-1', hidden)).not.toBeOnTheScreen();
    expect(actionsOf('line-1')).toBeUndefined();
    expect(actionsOf('line-2')).toEqual(['Show more']);

    await tapName('Gur Rava');

    expect(details('line-2')).toBeOnTheScreen();
    expect(button('line-2')).not.toBeOnTheScreen();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('is not on a line with no lot id', async () => {
    await open([row('', 'Ambali'), row('', 'Jeera', { rack: 'R4' })]);

    expect(screen.queryByTestId(`grn-detail-toggle-${GRN}-0`, hidden)).not.toBeOnTheScreen();
    expect(actionsOf(`${GRN}-0`)).toBeUndefined();
    await tapName('Jeera');
    expect(textsIn(details(`${GRN}-1`)!)).toEqual(['R4']);
    expect(screen.queryAllByTestId(/^grn-line-dispatches-/, hidden)).toEqual([]);
  });
});

// WH-648: the date and vehicle row under the title and the pill.
describe('the date and vehicle row of a closed card', () => {
  const DATE = formatCardDate('2026-10-01');
  const draw = async (over: Record<string, unknown> = {}) => {
    jest.mocked(getAllGRNItems).mockResolvedValue({
      success: true,
      message: '',
      data: { items: [row('line-1', 'Ambali', over)], pagination: { total_count: 1, limit: 20, offset: 0, has_more: false, unit: 'receipt' } },
    } as never);
    await render(grnListElement());
    await showClosedGrnCards();
  };
  const headRow = () => screen.getByText('GRN RV15001').parent!.parent!;

  it.each([[1, false], [1.3, false], [1.5, true], [2, true]])('at font scale %s runs under the pill and may wrap: %s', async (scale, wraps) => {
    mockFontScale = scale;
    const registration = 'GJ 08 AB 1234';
    await draw({ registration });
    const vehicle = screen.getByText(registration);
    const date = screen.getByText(DATE);
    const dateRow = vehicle.parent!.parent!;

    // Outside the block that shares its width with the pill, and a sibling of it, so it has the card's width.
    expect(date.parent!.parent).toBe(dateRow);
    expect(within(headRow()).queryByText(registration)).toBeNull();
    expect(within(headRow()).queryByText(DATE)).toBeNull();
    expect(dateRow.parent).toBe(headRow().parent);
    expect(styleOf(headRow().parent!).marginRight).toBeUndefined();
    expect(within(headRow()).queryByTestId(`grn-card-stock-${GRN}`, hidden) !== null).toBe(!wraps);

    expect(styleOf(dateRow).flexDirection).toBe('row');
    expect(styleOf(dateRow).flexWrap).toBe(wraps ? 'wrap' : undefined);
    expect(vehicle.props.numberOfLines).toBe(wraps ? undefined : 1);
    // The date never shrinks; the vehicle shrinks only on the one line.
    expect(styleOf(date.parent!).flexShrink).toBe(0);
    expect(styleOf(date).flexShrink).toBeUndefined();
    expect(styleOf(vehicle.parent!).flexShrink).toBe(wraps ? 0 : 1);
    expect(styleOf(vehicle).flexShrink).toBe(wraps ? undefined : 1);
  });

  it.each([['GJ08AB1234'], ['GJ 08 AB 1234 and a very long note about the second trailer']])('draws "%s" as saved, on one line', async (registration) => {
    await draw({ registration });
    expect(screen.getByText(registration).props.numberOfLines).toBe(1);
    expect(iconsIn(screen.getByText(registration).parent!)).toEqual(['truck-outline']);
  });

  it('has the date alone when there is no vehicle', async () => {
    await draw({ registration: null });
    const dateRow = screen.getByText(DATE).parent!.parent!;
    expect(textsIn(dateRow)).toEqual([DATE]);
    expect(iconsIn(dateRow)).toEqual(['calendar-outline']);
  });

  it('keeps the search match line under the row, the number still marked', async () => {
    mockSearch = '1234 ambali';
    await draw({ registration: 'GJ 08 AB 1234' });
    const texts = textsIn(host(`grn-card-${GRN}`));
    const at = (pattern: RegExp) => texts.findIndex((text) => pattern.test(text));

    expect(screen.getByText('1234')).toBeOnTheScreen();
    expect(at(/1234/)).toBeGreaterThan(at(new RegExp(DATE)));
    // The match line names the item found inside the closed card.
    expect(at(/^Ambali$/)).toBeGreaterThan(at(/1234/));
  });
});
