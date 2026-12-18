/**
 * The dispatch page's Items, GRNs and Invoices tables: rows, links only with an id,
 * expansion, totals, the invoice fallback, narrow and wide screens and large text.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { configure, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { setLanguage } from '@/i18n';
import { BRANDS, getTokens, iconSize, space, touchTarget, type Mode } from '@/theme/tokens';
import { OPEN_ACCENT, TABLE_OUTLINE, rowWidth } from '@/components/common/DetailTable';
import { GRID_GAP, SORT_ROOM } from '@/components/common/SheetGrid';
import { GRNItemsTab } from '@/components/grn-details/GRNItemsTab';
import { withGestures } from '../../../tests/helpers/gestureRoot';
import { DispatchItemsTab } from '../DispatchItemsTab';
import { DispatchGRNsTab } from '../DispatchGRNsTab';
import { DispatchInvoicesTab } from '../DispatchInvoicesTab';
import type { DispatchItem, InvoiceTable } from '../dispatchDetailsModel';

let mockTheme = { preference: 'light', brand: 'orange' };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: mockTheme }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
let mockNeedsConnection = false;
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnection: () => mockNeedsConnection,
}));
let mockFontScale = 1;
let mockWidth = 360;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 780, scale: 3, fontScale: mockFontScale }),
}));

const item = (over: Partial<DispatchItem> & { id: string }): DispatchItem => ({
  item_name: 'Basmati Rice',
  dispatch_quantity: 25,
  grn_no: '0161',
  grn_date: '2026-10-15',
  grn_id: 'grn-161',
  original_quantity: 100,
  weight: 50,
  package_mark: 'PM',
  ...over,
});

const rice = item({ id: 'r' });
const wheat = item({ id: 'w', item_name: 'Wheat', dispatch_quantity: 40, package_mark: null, weight: null, original_quantity: undefined });
const older = item({ id: 'o', item_name: 'Sugar', dispatch_quantity: 50, grn_id: 'grn-159', grn_no: '0159', grn_date: '2026-10-14' });

afterEach(() => {
  mockFontScale = 1;
  mockNeedsConnection = false;
  mockWidth = 360;
  mockTheme = { preference: 'light', brand: 'orange' };
  setLanguage('en');
});
// The row texts a person reads include text kept out of the screen reader's order (the row carries its own label).
beforeAll(() => configure({ defaultIncludeHiddenElements: true }));
afterAll(() => configure({ defaultIncludeHiddenElements: false }));

type Element = ReturnType<typeof screen.getByTestId>;
const textOf = (node?: Element): string =>
  // The node's own text and every text inside it, in the order drawn.
  // A no-break space keeps a number with its unit on screen; read it as a space here.
  [...(node?.type === 'Text' ? [node] : []), ...(node ? within(node) : screen).queryAllByText(/[\s\S]*/)]
    .map((n) => [n.props.children].flat().join('').replace(/\u00A0/g, ' '))
    .join('|');
const byTestId = (id: string): Element => screen.getByTestId(id);
const has = (id: string) => screen.queryByTestId(id) !== null;
const press = (id: string) => userEvent.press(byTestId(id));

/** The rendered tree as plain objects, for what has no role or text: icon names and the styles of drawn views. */
type Json = { type: string; props: Record<string, unknown>; children: Array<Json | string> | null };
const hostsIn = (node: Json): Json[] => [node, ...(node.children ?? []).flatMap((c) => (typeof c === 'string' ? [] : hostsIn(c)))];
const allHosts = (): Json[] => {
  const json = screen.toJSON() as Json | Json[] | null;
  return ([] as Array<Json | null>).concat(json).flatMap((n) => (n ? hostsIn(n) : []));
};
const hostById = (id: string): Json => allHosts().find((n) => n.props.testID === id)!;
const styleOf = (node: Json) => (StyleSheet.flatten(node.props.style as never) ?? {}) as Record<string, unknown>;
const iconsIn = (node: Json) => hostsIn(node).filter((n) => n.type === 'Icon').map((n) => n.props as { name: string; color: string });
/** The width of the column a cell is in: the column's view (the cell itself, in a totals row). */
const columnWidth = (node: Element): number | undefined => {
  for (let n: Element | null = node; n; n = n.parent) {
    const width = (StyleSheet.flatten(n.props.style) as { width?: unknown } | undefined)?.width;
    if (typeof width === 'number') return width;
  }
  return undefined;
};

describe('Items table', () => {
  const show = (items: DispatchItem[], onViewGRN?: (id: string) => void) =>
    render(<DispatchItemsTab items={items} onViewGRN={onViewGRN} />, withGestures);
  // The ◂ ▸ are the sideways scroll cues at the row's edges, not the line's facts.
  const row = (id: string) => textOf(byTestId(`dispatch-item-row-${id}`)).replace(/\|◂\|▸$/, '');
  const footer = () => textOf(byTestId('dispatch-items-total'));
  const HEAD = 'dispatch-items-table-heading';
  const heading = (id: string) =>
    byTestId(`dispatch-items-table-${id === 'item' || id === 'dispatched' ? 'sort' : 'heading'}-${id}`);
  /** True when the node sits in the part of a row that slides sideways; false in the pinned part. */
  const slides = (node: Element): boolean => {
    for (let at = node.parent; at; at = at.parent) {
      const style = StyleSheet.flatten(at.props.style) as { transform?: unknown[] } | undefined;
      if (JSON.stringify(style?.transform ?? []).includes('translateX')) return true;
    }
    return false;
  };

  it('shows one row per line: the item, then GRN/Received, Dispatched, Mark and Weight each', async () => {
    await show([rice, wheat, item({ id: 'r2', package_mark: 'B2', dispatch_quantity: 5, original_quantity: 60 })]);

    expect(row('r')).toBe('Basmati Rice|0161/100|25|PM|50');
    // Two lots of one item stay two rows, each with its own received and mark.
    expect(row('r2')).toBe('Basmati Rice|0161/60|5|B2|50');
    // No mark and no weight show a dash; no received quantity: the GRN number alone.
    expect(row('w')).toBe('Wheat|0161|40|–|–');
    // The GRN date is on the GRNs tab, not here, and no line is joined with a "·" that could wrap.
    expect(textOf(byTestId('dispatch-items-table'))).not.toMatch(/15 Oct|·/);
  });

  it('pins the item alone; GRN/Received, Dispatched, Mark and Weight each slide, in the headings, rows and total', async () => {
    await show([rice]);
    const cell = (text: string) => within(byTestId('dispatch-item-row-r')).getByText(text);

    expect(slides(cell('Basmati Rice'))).toBe(false);
    for (const text of ['0161/100', '25', 'PM', '50']) expect(slides(cell(text))).toBe(true);
    expect(slides(heading('item'))).toBe(false);
    for (const id of ['grn', 'dispatched', 'mark', 'weight']) expect(slides(heading(id))).toBe(true);
    expect(slides(within(byTestId('dispatch-items-total')).getByText('Total'))).toBe(false);
    expect(slides(within(byTestId('dispatch-items-total')).getByText('1 GRN'))).toBe(true);
    expect(slides(within(byTestId('dispatch-items-total')).getByText('25'))).toBe(true);
  });

  it('heads each column with its icon and no word, spoken by the column name', async () => {
    await show([rice]);
    const names = (id: string) => iconsIn(hostById(heading(id).props.testID)).map((i) => i.name);

    expect(names('item')).toEqual(['package-variant-closed', 'swap-vertical']);
    expect(names('grn')).toEqual(['package-down']);
    expect(names('dispatched')).toEqual(['truck-fast-outline', 'swap-vertical']);
    expect(names('mark')).toEqual(['tag-text-outline']);
    expect(names('weight')).toEqual(['weight-kilogram']);
    expect(heading('grn')).toHaveProp('accessibilityLabel', 'GRN/Received');
    expect(heading('mark')).toHaveProp('accessibilityLabel', 'Mark');
    expect(heading('weight')).toHaveProp('accessibilityLabel', 'Weight each');
    expect(heading('item')).toHaveProp('accessibilityLabel', 'Sort by Item, not sorted');
    expect(heading('dispatched')).toHaveProp('accessibilityLabel', 'Sort by Dispatched, not sorted');
    expect(screen.queryByText(/^(Item|GRN\/Received|Dispatched|Mark|Weight each)$/)).not.toBeOnTheScreen();
    // Larger icons (Rework 6), hidden from screen readers: the heading says the word.
    for (const id of ['item', 'grn', 'dispatched', 'mark', 'weight']) {
      const icon = iconsIn(hostById(heading(id).props.testID))[0] as unknown as Record<string, unknown>;
      expect(icon).toMatchObject({ size: iconSize.lg, accessibilityElementsHidden: true, importantForAccessibility: 'no' });
    }
  });

  it('keeps the heading row as tall as its touch target, with the icons centred in it', async () => {
    await show([rice]);
    const fill = getTokens('orange', 'light').table.headerFill;
    const bar = hostsIn(hostById(HEAD)).find((n) => styleOf(n).backgroundColor === fill && styleOf(n).flexDirection === 'row')!;

    expect(styleOf(bar)).toMatchObject({ minHeight: touchTarget, paddingVertical: 0, alignItems: 'center' });
    expect(heading('grn').parent).toHaveStyle({ justifyContent: 'center', alignItems: 'flex-start' });
    expect(heading('mark').parent).toHaveStyle({ justifyContent: 'center', alignItems: 'flex-start' });
    expect(heading('dispatched').parent).toHaveStyle({ justifyContent: 'center', alignItems: 'flex-end' });
    expect(heading('weight').parent).toHaveStyle({ justifyContent: 'center', alignItems: 'flex-end' });
    expect(heading('dispatched')).toHaveStyle({ minHeight: touchTarget, alignItems: 'center' });
  });

  it('shows plain numbers in Dispatched and the total, in boxes or mixed, and says the unit', async () => {
    const box = (id: string, qty: number) => item({ id, packaging: 'Box', dispatch_quantity: qty, original_quantity: 188 });
    const first = await show([box('b1', 1), box('b2', 4)]);
    expect(row('b1')).toBe('Basmati Rice|0161/188|1|PM|50');
    expect(footer()).toBe('Total|1 GRN|5');
    expect(byTestId('dispatch-items-total').props.accessibilityLabel).toBe('Total: 2 item lines from 1 GRN, 5 boxes dispatched');
    expect(byTestId('dispatch-item-row-b1').props.accessibilityLabel).toContain('Received 188 boxes');
    expect(byTestId('dispatch-item-row-b1').props.accessibilityLabel).toContain('1 box dispatched');
    // The heading is the same word whatever the unit.
    expect(heading('dispatched')).toHaveProp('accessibilityLabel', 'Sort by Dispatched, not sorted');
    await first.unmount();

    await show([box('b1', 1), item({ id: 'g1', packaging: 'Bag', dispatch_quantity: 4 })]);
    expect(row('b1')).toBe('Basmati Rice|0161/188|1|PM|50');
    expect(row('g1')).toBe('Basmati Rice|0161/100|4|PM|50');
    expect(footer()).toBe('Total|1 GRN|5');
    expect(byTestId('dispatch-item-row-b1').props.accessibilityLabel).toContain('1 box dispatched');
    expect(byTestId('dispatch-item-row-g1').props.accessibilityLabel).toContain('4 bags dispatched');
    expect(byTestId('dispatch-items-total').props.accessibilityLabel).toContain('5 units dispatched');
    expect(textOf(byTestId('dispatch-items-table'))).not.toMatch(/box|bag|unit/i);
  });

  it('counts a GRN row of Box lots in boxes on the GRNs tab', async () => {
    await render(<DispatchGRNsTab items={[item({ id: 'b1', packaging: 'Box', dispatch_quantity: 3 })]} />);
    expect(byTestId('dispatch-grns-total').props.accessibilityLabel).toContain('3 boxes dispatched');
    expect(byTestId('dispatch-grn-row-grn-161').props.accessibilityLabel).toContain('3 boxes dispatched');
    expect(textOf(byTestId('dispatch-grns-table'))).toMatch(/Boxes dispatched/);
  });

  it('totals the bags, item lines and distinct source GRNs in the footer', async () => {
    await show([rice, wheat, older]);

    // The line count is spoken only; the GRN count and the total are on screen.
    expect(footer()).toBe('Total|2 GRNs|115');
    expect(byTestId('dispatch-items-total').props.accessibilityLabel).toBe('Total: 3 item lines from 2 GRNs, 115 bags dispatched');
  });

  it('opens the GRN from its number only when the line has a GRN id', async () => {
    const onViewGRN = jest.fn();
    await show([rice, item({ id: 'x', grn_id: null })], onViewGRN);
    expect(byTestId('dispatch-item-grn-r')).toHaveStyle({ minHeight: touchTarget });

    await press('dispatch-item-grn-r');
    expect(onViewGRN).toHaveBeenCalledWith('grn-161');
    expect(byTestId('dispatch-item-grn-x')).toBeDisabled();
    expect(byTestId('dispatch-item-row-x').props.accessibilityActions).toBeUndefined();
    expect(byTestId('dispatch-item-row-r').props.accessibilityActions).toEqual([{ name: 'openGrn', label: 'Open GRN 0161' }]);
  });

  it('hides GRN link, action, and tap navigation when can_open_grn is false, while keeping true and omitted openable (WH-551)', async () => {
    const onViewGRN = jest.fn();
    const closed = item({ id: 'closed', grn_id: 'grn-closed', grn_no: '0160', can_open_grn: false });
    const openTrue = item({ id: 'open-true', grn_id: 'grn-open', grn_no: '0161', can_open_grn: true });
    const legacy = item({ id: 'legacy', grn_id: 'grn-legacy', grn_no: '0162' });
    await show([closed, openTrue, legacy], onViewGRN);

    // can_open_grn === false: plain text, disabled cell, no Open GRN accessibility action, tap & action do nothing
    expect(byTestId('dispatch-item-grn-closed')).toBeDisabled();
    expect(byTestId('dispatch-item-row-closed').props.accessibilityActions).toBeUndefined();
    const closedLinkText = within(byTestId('dispatch-item-grn-closed')).getByText('0160/100');
    const t = getTokens('orange', 'light');
    expect(StyleSheet.flatten(closedLinkText.props.style)).toMatchObject({ color: t.text.secondary });
    expect((StyleSheet.flatten(closedLinkText.props.style) as Record<string, unknown>).textDecorationLine).toBeUndefined();
    await press('dispatch-item-grn-closed');
    await fireEvent(byTestId('dispatch-item-row-closed'), 'accessibilityAction', { nativeEvent: { actionName: 'openGrn' } });
    expect(onViewGRN).not.toHaveBeenCalled();

    // can_open_grn === true: tappable link and Open GRN action
    expect(byTestId('dispatch-item-grn-open-true')).not.toBeDisabled();
    expect(byTestId('dispatch-item-row-open-true').props.accessibilityActions).toEqual([{ name: 'openGrn', label: 'Open GRN 0161' }]);
    const openLinkText = within(byTestId('dispatch-item-grn-open-true')).getByText('0161/100');
    expect(StyleSheet.flatten(openLinkText.props.style)).toMatchObject({ color: t.brand.tint });
    await press('dispatch-item-grn-open-true');
    expect(onViewGRN).toHaveBeenLastCalledWith('grn-open');

    // can_open_grn omitted (older backend): remains tappable and keeps Open GRN action
    expect(byTestId('dispatch-item-grn-legacy')).not.toBeDisabled();
    expect(byTestId('dispatch-item-row-legacy').props.accessibilityActions).toEqual([{ name: 'openGrn', label: 'Open GRN 0162' }]);
    await fireEvent(byTestId('dispatch-item-row-legacy'), 'accessibilityAction', { nativeEvent: { actionName: 'openGrn' } });
    expect(onViewGRN).toHaveBeenLastCalledWith('grn-legacy');
    expect(onViewGRN).toHaveBeenCalledTimes(2);
  });

  it('says the GRN, the bags received and the mark, and shows "—" for a missing GRN number', async () => {
    await show([rice, item({ id: 'x', grn_id: null, grn_no: null, grn_date: null })]);

    expect(byTestId('dispatch-item-row-r').props.accessibilityLabel).toBe(
      'Basmati Rice, 50 kg each, from GRN 0161, Received 100 bags, Mark PM, 25 bags dispatched'
    );
    expect(row('x')).toBe('Basmati Rice|—/100|25|PM|50');
    expect(byTestId('dispatch-item-row-x').props.accessibilityLabel).toBe(
      'Basmati Rice, 50 kg each, from GRN not available, Received 100 bags, Mark PM, 25 bags dispatched'
    );
  });

  it('has rows that do not open: everything is in the row', async () => {
    await show([rice, wheat]);

    expect(byTestId('dispatch-item-row-r').props.onPress).toBeUndefined();
    expect(byTestId('dispatch-item-row-r').props.accessibilityState).toBeUndefined();
    // The Total row has a sideways arrow; no line has a chevron.
    for (const id of ['r', 'w']) {
      expect(iconsIn(hostById(`dispatch-item-row-${id}`)).filter((i) => /^chevron/.test(i.name))).toEqual([]);
    }
  });

  it('writes a weight with at least two whole-number digits, and speaks it without the leading zero', async () => {
    await show([item({ id: 'a', weight: 5 }), item({ id: 'b', weight: 5.5 }), item({ id: 'c', weight: 50 }), item({ id: 'd', weight: 120 })]);

    expect(row('a')).toBe('Basmati Rice|0161/100|25|PM|05');
    expect(row('b')).toBe('Basmati Rice|0161/100|25|PM|05.5');
    expect(row('c')).toBe('Basmati Rice|0161/100|25|PM|50');
    expect(row('d')).toBe('Basmati Rice|0161/100|25|PM|120');
    expect(byTestId('dispatch-item-row-a').props.accessibilityLabel).toContain(', 5 kg each, ');
    expect(byTestId('dispatch-item-row-b').props.accessibilityLabel).toContain(', 5.5 kg each, ');
  });

  it('writes Gujarati digits, the GRN number staying 0-9, and says the headings in Gujarati', async () => {
    setLanguage('gu');
    await show([item({ id: 'g', grn_no: 'A0212', original_quantity: 375, weight: 5 })]);

    expect(row('g')).toBe('Basmati Rice|A0212/૩૭૫|૨૫|PM|૦૫');
    expect(byTestId('dispatch-item-row-g').props.accessibilityLabel).toContain('૫ કિલો');
    expect(byTestId('dispatch-item-row-g').props.accessibilityLabel).not.toContain('૦૫');
    expect(footer()).toBe('કુલ|૧ આવક પાવતી|૨૫');
    expect(heading('grn')).toHaveProp('accessibilityLabel', 'આવક પાવતી/આવક');
    expect(heading('dispatched').props.accessibilityLabel).toContain('જાવક');
  });

  it('keeps the same columns at large text, the item name and the figures not stacked', async () => {
    mockFontScale = 2;
    await show([rice]);

    expect(row('r')).toBe('Basmati Rice|0161/100|25|PM|50');
    expect(footer()).toBe('Total|1 GRN|25');
    expect(slides(within(byTestId('dispatch-item-row-r')).getByText('0161/100'))).toBe(true);
  });

  it('wraps a long item name in full, the figures staying on one line', async () => {
    const name = 'Extra Long Basmati Rice Premium Aged Sella Golden Export Grade 1121';
    mockFontScale = 1.3;
    await show([item({ id: 'l', item_name: name, dispatch_quantity: 12500 })]);

    const cell = (text: string) => within(byTestId('dispatch-item-row-l')).getByText(text);
    expect(cell(name).props.numberOfLines).toBeUndefined();
    for (const text of ['0161/100', '12,500', 'PM', '50']) expect(cell(text).props.numberOfLines).toBe(1);
  });

  /** Lays out every invisible measuring text of the heading with the width given for its text. */
  const measure = async (widths: Record<string, number>) => {
    for (const [text, width] of Object.entries(widths)) {
      for (const node of within(byTestId(HEAD)).queryAllByText(text)) {
        // The box around a measuring text is what reports its width.
        await fireEvent(node.parent!, 'layout', { nativeEvent: { layout: { width } } });
      }
    }
  };

  it('sizes each column to its measured texts, Dispatched keeping room for its sort arrow', async () => {
    await show([rice]);
    await measure({ '0161/100': 80, '1 GRN': 50, '25': 40, PM: 33, '50': 29 });
    const width = (text: string) => columnWidth(within(byTestId('dispatch-item-row-r')).getByText(text));

    expect(width('0161/100')).toBe(80 + GRID_GAP);
    // Wider than the heading's icon and sort arrow, the figure alone sets the width: the arrow sits on the heading line.
    expect(iconSize.lg + SORT_ROOM).toBeLessThan(60);
    expect(width('25')).toBe(Math.max(40, iconSize.lg + SORT_ROOM) + GRID_GAP);
    expect(width('PM')).toBe(33 + GRID_GAP);
    // The last column keeps space after it, inside the scroll.
    expect(width('50')).toBe(29 + GRID_GAP + space.md);
    expect(columnWidth(heading('dispatched'))).toBe(Math.max(40, iconSize.lg + SORT_ROOM) + GRID_GAP);
  });

  it('never makes a column narrower than its heading icon', async () => {
    await show([rice]);
    await measure({ '0161/100': 5, '1 GRN': 5, '25': 5, PM: 5, '50': 5 });

    expect(columnWidth(heading('grn'))).toBe(iconSize.lg + GRID_GAP);
    expect(columnWidth(heading('dispatched'))).toBe(iconSize.lg + SORT_ROOM + GRID_GAP);
  });

  it('holds the pinned Item column to 30 % of the table, GRN details keeping 40 %', async () => {
    const name = 'Extra Long Basmati Rice Premium Aged Sella Golden Export Grade 1121';
    const table = rowWidth({ width: 360 });
    const first = await show([item({ id: 'l', item_name: name })]);
    expect(columnWidth(within(byTestId('dispatch-item-row-l')).getByText(name))).toBe(Math.floor(0.3 * table));
    await first.unmount();
    const second = await show([item({ id: 's', item_name: 'Tea' })]);
    expect(columnWidth(within(byTestId('dispatch-item-row-s')).getByText('Tea'))!).toBeLessThan(Math.floor(0.3 * table));
    await second.unmount();

    await render(<GRNItemsTab items={[{ id: 'g', item_name: name, qty: 100, stock: 80, weight: 50, package_mark: 'PM', rack: 'B-14', packaging: 'Bag' }]} />, withGestures);
    expect(columnWidth(within(byTestId('grn-item-row-g')).getByText(name))).toBe(Math.floor(0.4 * table));
  });

  it('draws the empty Items state without a minimum height of 400', async () => {
    await render(<DispatchItemsTab items={[]} />);
    const hosts = allHosts().filter((n) => styleOf(n).minHeight === 400);
    expect(hosts).toEqual([]);
  });

  it('keeps every column for an ordinary lot at font scale 1.3 on a 411 dp phone', async () => {
    mockFontScale = 1.3;
    mockWidth = 411;
    await show([item({ id: 'z', grn_no: 'Z0004', original_quantity: 100 })]);
    expect(row('z')).toBe('Basmati Rice|Z0004/100|25|PM|50');
  });

  it('keeps the empty and loading states', async () => {
    const first = await render(<DispatchItemsTab items={[]} />);
    expect(textOf()).toBe('No items in this dispatch|Items added to this dispatch appear here.');
    await first.unmount();
    await render(<DispatchItemsTab items={[]} loading />);
    expect(textOf()).toBe('Loading items…');
  });
});

describe('GRNs table', () => {
  it('summarises each source GRN in the order its lines came, collapsed when there are several', async () => {
    await render(<DispatchGRNsTab items={[rice, older, wheat]} />);
    const rows = screen.queryAllByTestId(/^dispatch-grn-row-/);
    expect([...new Set(rows.map((n) => n.props.testID))]).toEqual(['dispatch-grn-row-grn-161', 'dispatch-grn-row-grn-159']);

    expect(textOf(byTestId('dispatch-grn-row-grn-161'))).toBe('0161|15/10/26|2|65');
    expect(textOf(byTestId('dispatch-grn-row-grn-159'))).toBe('0159|14/10/26|1|50');
    expect(has('dispatch-grn-lines-grn-161')).toBe(false);
    expect(has('dispatch-grn-lines-grn-159')).toBe(false);
    expect(textOf(byTestId('dispatch-grns-total'))).toBe('Total|2 GRNs|3|115');
  });

  it('starts expanded when there is one source GRN, with Item / Mark / Bags dispatched lines', async () => {
    await render(<DispatchGRNsTab items={[rice, wheat]} />);

    const lines = byTestId('dispatch-grn-lines-grn-161');
    expect(textOf(lines)).toBe('Item|Mark|Bags dispatched|Basmati Rice|50 kg each|PM|25|Wheat|—|40');
    expect(byTestId('dispatch-grn-row-grn-161')).toBeExpanded();
  });

  describe.each(BRANDS.flatMap((brand) => (['light', 'dark'] as Mode[]).map((mode) => [brand, mode] as const)))('%s %s', (brand, mode) => {
    it('draws the card outlined and an open row with its lines as one panel with an accent bar', async () => {
      mockTheme = { preference: mode, brand };
      const t = getTokens(brand, mode);
      await render(<DispatchGRNsTab items={[older, rice]} />);
      // The nearest drawn view around a row: the panel when the row is open.
      const panelOf = (id: string) => (StyleSheet.flatten(byTestId(id).parent?.props.style) ?? {}) as Record<string, unknown>;
      const chevronOf = (id: string) => iconsIn(hostById(id))[0];
      const flat = styleOf;

      // The card is drawn in parts, so its end scrolls into view: the list content has padding only
      // (Android leaves a content container's margins out of the scroll range).
      const list = allHosts().find((n) => n.props.contentContainerStyle !== undefined)!;
      const content = StyleSheet.flatten(list.props.contentContainerStyle as never) as Record<string, unknown>;
      expect(content).toMatchObject({ paddingTop: expect.any(Number), paddingBottom: expect.any(Number) });
      expect(content.marginTop ?? content.marginBottom ?? content.borderWidth).toBeUndefined();
      const outlined = (n: Json) => flat(n).borderColor === t.table.outline;
      const top = allHosts().find((n) => outlined(n) && flat(n).borderTopLeftRadius !== undefined)!;
      expect(flat(top)).toMatchObject({ borderWidth: TABLE_OUTLINE, borderBottomWidth: 0 });
      const bottom = allHosts().find((n) => outlined(n) && flat(n).borderBottomLeftRadius !== undefined)!;
      expect(flat(bottom)).toMatchObject({ borderWidth: TABLE_OUTLINE, borderTopWidth: 0 });
      // A closed row carries the card's sides and no panel.
      expect(panelOf('dispatch-grn-row-grn-159')).toMatchObject({ borderLeftWidth: TABLE_OUTLINE, borderRightWidth: TABLE_OUTLINE, borderColor: t.table.outline });
      expect(panelOf('dispatch-grn-row-grn-159').backgroundColor).toBeUndefined();
      expect(chevronOf('dispatch-grn-row-grn-159')).toMatchObject({ name: 'chevron-right', color: t.icon.secondary });

      await press('dispatch-grn-row-grn-159');
      expect(panelOf('dispatch-grn-row-grn-159')).toMatchObject({
        backgroundColor: t.table.insetFill,
        borderLeftWidth: TABLE_OUTLINE,
        borderBottomColor: t.table.separator,
      });
      // The bar is its own view laid over the panel's start (as a 3 dp border it drew as two lines).
      const bar = allHosts().filter((n) => n.props.testID === 'table-open-bar');
      expect(bar).toHaveLength(1);
      expect(flat(bar[0])).toMatchObject({ position: 'absolute', left: 0, top: 0, bottom: 0, width: OPEN_ACCENT, backgroundColor: t.table.accent });
      expect(chevronOf('dispatch-grn-row-grn-159')).toMatchObject({ name: 'chevron-down', color: t.table.accent });
      // The lines are a small table of their own: rows on the card colour, a heading on the heading fill.
      const lines = hostById('dispatch-grn-lines-grn-159');
      const nested = hostsIn(lines).find((n) => flat(n).borderColor === t.table.outline)!;
      expect(flat(nested)).toMatchObject({ backgroundColor: t.surface.card, borderWidth: TABLE_OUTLINE });
      expect(hostsIn(nested).filter((n) => flat(n).backgroundColor === t.table.headerFill).length).toBeGreaterThan(0);
      expect(panelOf('dispatch-grn-row-grn-161').backgroundColor).toBeUndefined();
    });
  });

  it('expands and collapses a row on tap and opens the GRN only from View GRN', async () => {
    const onViewGRN = jest.fn();
    await render(<DispatchGRNsTab items={[older, rice]} onViewGRN={onViewGRN} />);

    await press('dispatch-grn-row-grn-159');
    expect(onViewGRN).not.toHaveBeenCalled();
    expect(has('dispatch-grn-lines-grn-159')).toBe(true);
    await press('dispatch-grn-view-grn-159');
    expect(onViewGRN).toHaveBeenCalledWith('grn-159');
    await press('dispatch-grn-row-grn-159');
    expect(has('dispatch-grn-lines-grn-159')).toBe(false);
  });

  it('names the GRN on its View button: "View GRN 0159", and in Gujarati', async () => {
    await render(<DispatchGRNsTab items={[older, rice]} onViewGRN={jest.fn()} />);
    await press('dispatch-grn-row-grn-159');
    expect(within(byTestId('dispatch-grn-view-grn-159')).getByText('View GRN 0159')).toBeOnTheScreen();
    await screen.unmount();

    setLanguage('gu');
    await render(<DispatchGRNsTab items={[older, rice]} onViewGRN={jest.fn()} />);
    await press('dispatch-grn-row-grn-159');
    expect(within(byTestId('dispatch-grn-view-grn-159')).getByText('આવક પાવતી 0159 જુઓ')).toBeOnTheScreen();
  });

  it('keeps lines without a GRN id apart and offers no View GRN for them', async () => {
    const a = item({ id: 'a', grn_id: null, grn_no: '0161', grn_date: null });
    const b = item({ id: 'b', grn_id: null, grn_no: '0161', grn_date: null });
    await render(<DispatchGRNsTab items={[a, b]} onViewGRN={jest.fn()} />);

    expect(has('dispatch-grn-row-line:a')).toBe(true);
    expect(has('dispatch-grn-row-line:b')).toBe(true);
    await press('dispatch-grn-row-line:a');
    expect(has('dispatch-grn-view-line:a')).toBe(false);
    expect(textOf(byTestId('dispatch-grn-row-line:a'))).toBe('0161|—|1|25');
  });

  it('omits View GRN when can_open_grn is false, while keeping it for true and omitted (WH-551)', async () => {
    const onViewGRN = jest.fn();
    const closed = item({ id: 'c1', grn_id: 'grn-closed', grn_no: '0160', can_open_grn: false });
    const openTrue = item({ id: 'o1', grn_id: 'grn-open', grn_no: '0161', can_open_grn: true });
    const legacy = item({ id: 'l1', grn_id: 'grn-legacy', grn_no: '0162' });
    await render(<DispatchGRNsTab items={[closed, openTrue, legacy]} onViewGRN={onViewGRN} />);

    await press('dispatch-grn-row-grn-closed');
    expect(has('dispatch-grn-lines-grn-closed')).toBe(true);
    expect(has('dispatch-grn-view-grn-closed')).toBe(false);
    expect(screen.queryByRole('button', { name: 'View GRN 0160' })).not.toBeOnTheScreen();

    await press('dispatch-grn-row-grn-open');
    expect(has('dispatch-grn-view-grn-open')).toBe(true);
    await press('dispatch-grn-view-grn-open');
    expect(onViewGRN).toHaveBeenLastCalledWith('grn-open');

    await press('dispatch-grn-row-grn-legacy');
    expect(has('dispatch-grn-view-grn-legacy')).toBe(true);
    await press('dispatch-grn-view-grn-legacy');
    expect(onViewGRN).toHaveBeenLastCalledWith('grn-legacy');
  });

  it('counts two lots of one item as two item lines', async () => {
    await render(<DispatchGRNsTab items={[rice, item({ id: 'r2', package_mark: 'B2', dispatch_quantity: 5 })]} />);
    expect(textOf(byTestId('dispatch-grn-row-grn-161'))).toBe('0161|15/10/26|2|30');
    expect(byTestId('dispatch-grn-row-grn-161').props.accessibilityLabel).toBe('GRN 0161, 15 Oct 2026, 2 item lines, 30 bags dispatched');
  });

  it('puts the line count and the mark under the first column at large text', async () => {
    mockFontScale = 2;
    await render(<DispatchGRNsTab items={[rice]} />);

    expect(textOf(byTestId('dispatch-grn-row-grn-161'))).toBe('0161|15/10/26|1 item line|25');
    expect(textOf(byTestId('dispatch-grn-lines-grn-161'))).toBe('Item|Bags dispatched|Basmati Rice|PM · 50 kg each|25');
  });

  it('keeps the empty state', async () => {
    await render(<DispatchGRNsTab items={[]} />);
    expect(textOf()).toBe('No GRNs for this dispatch|GRNs whose items are in this dispatch appear here.');
  });
});

describe('Invoices table', () => {
  const detailed: InvoiceTable = {
    detailed: true,
    count: 2,
    total: 15700,
    rows: [
      { key: 'inv-241', invoice_id: 'inv-241', invoice_no: 241, invoice_date: '2026-10-15', total: 12450 },
      { key: 'inv-242', invoice_id: 'inv-242', invoice_no: 242, invoice_date: null, total: 3250 },
    ],
  };

  it('shows the count, each invoice with its date under the number and two-decimal totals, and the total', async () => {
    await render(<DispatchInvoicesTab invoices={detailed} />);

    expect(textOf(byTestId('dispatch-invoices-count'))).toBe('2 invoices');
    expect(textOf(byTestId('dispatch-invoice-row-inv-241'))).toBe('241|15/10/26|₹12,450.00');
    // A missing date is shown as unavailable, not as today.
    expect(textOf(byTestId('dispatch-invoice-row-inv-242'))).toBe('242|—|₹3,250.00');
    expect(byTestId('dispatch-invoice-row-inv-242').props.accessibilityLabel).toBe('Invoice 242, date not available, invoice total ₹3,250.00');
    expect(textOf(byTestId('dispatch-invoices-total'))).toBe('Total|2 invoices|₹15,700.00');
    expect(textOf(byTestId('dispatch-invoices-note'))).toBe(
      'Each amount is the whole invoice. An invoice bills one GRN and can include lines of other dispatches.'
    );
  });

  it('gives the date its own column on a wide screen', async () => {
    mockWidth = 800;
    await render(<DispatchInvoicesTab invoices={detailed} />);

    expect(textOf(byTestId('dispatch-invoices-table'))).toMatch(/^Invoice\|Date\|Invoice total\|241\|15\/10\/26\|₹12,450.00\|/);
  });

  it('opens the invoice page by its id', async () => {
    const onViewInvoice = jest.fn();
    await render(<DispatchInvoicesTab invoices={detailed} onViewInvoice={onViewInvoice} />);

    await press('dispatch-invoice-row-inv-242');
    expect(onViewInvoice).toHaveBeenCalledWith('inv-242');
    expect(byTestId('dispatch-invoice-row-inv-242').props.accessibilityHint).toBe('Opens the invoice');
  });

  it('falls back to invoice numbers with no date, amount or link, and the summary total', async () => {
    const onViewInvoice = jest.fn();
    const fallback: InvoiceTable = {
      detailed: false,
      count: 2,
      total: 15700,
      rows: [
        { key: 'number:241:0', invoice_id: null, invoice_no: 241, invoice_date: null, total: null },
        { key: 'number:242:1', invoice_id: null, invoice_no: 242, invoice_date: null, total: null },
      ],
    };
    await render(<DispatchInvoicesTab invoices={fallback} onViewInvoice={onViewInvoice} />);

    expect(textOf(byTestId('dispatch-invoice-row-number:241:0'))).toBe('241|—');
    expect(byTestId('dispatch-invoice-row-number:241:0')).toBeDisabled();
    expect(byTestId('dispatch-invoice-row-number:241:0').props.accessibilityLabel).toBe('Invoice 241');
    expect(textOf(byTestId('dispatch-invoices-total'))).toBe('Total|2 invoices|₹15,700.00');
    expect(textOf(byTestId('dispatch-invoices-note'))).toBe(
      'Dates and amounts of each invoice are not available here. The total adds the whole linked invoices.'
    );
  });

  it('says "No invoices linked to this dispatch." when there are none', async () => {
    await render(<DispatchInvoicesTab invoices={{ detailed: false, count: 0, total: 0, rows: [] }} />);
    expect(textOf()).toBe('No invoices linked to this dispatch.');
  });

  it('says "This needs a connection." offline, as GRN details does, and never "none" or the table', async () => {
    mockNeedsConnection = true;
    await render(<DispatchInvoicesTab invoices={{ detailed: false, count: 0, total: 0, rows: [] }} />);
    expect(screen.getByText('This needs a connection. It will load when you reconnect.')).toBeOnTheScreen();
    expect(has('dispatch-details-section-needs-connection-invoice-amounts')).toBe(true);
    expect(screen.queryByText('No invoices linked to this dispatch.')).not.toBeOnTheScreen();
  });

  it('writes the table in Gujarati', async () => {
    setLanguage('gu');
    await render(<DispatchInvoicesTab invoices={detailed} />);
    expect(textOf(byTestId('dispatch-invoices-total'))).toBe('કુલ|૨ ઇન્વૉઇસ|₹૧૫,૭૦૦.૦૦');
  });
});

/** The ids of the rows with this test id prefix, in the order they are drawn. */
const rowIds = (prefix: string): string[] => [
  ...new Set(screen.queryAllByTestId(new RegExp('^' + prefix)).map((n) => String(n.props.testID).slice(prefix.length))),
];
const sortLabel = (id: string): string => byTestId(id).props.accessibilityLabel;

describe('Items table, sorting', () => {
  // Drawn in this order: wheat (40 bags), rice (25), sugar (50): ascending is rice, wheat, sugar.
  const lines = [wheat, rice, older];

  it('sorts Dispatched not sorted → ascending → descending → not sorted, the footer staying the sum of every line', async () => {
    await render(<DispatchItemsTab items={lines} />, withGestures);
    const sort = 'dispatch-items-table-sort-dispatched';
    expect(rowIds('dispatch-item-row-')).toEqual(['w', 'r', 'o']);
    expect(sortLabel(sort)).toBe('Sort by Dispatched, not sorted');

    await press(sort);
    expect(rowIds('dispatch-item-row-')).toEqual(['r', 'w', 'o']);
    expect(sortLabel(sort)).toBe('Sort by Dispatched, sorted ascending');
    expect(textOf(byTestId('dispatch-items-total'))).toBe('Total|2 GRNs|115');
    await press(sort);
    expect(rowIds('dispatch-item-row-')).toEqual(['o', 'w', 'r']);
    expect(sortLabel(sort)).toBe('Sort by Dispatched, sorted descending');
    expect(textOf(byTestId('dispatch-items-total'))).toBe('Total|2 GRNs|115');
    await press(sort);
    expect(rowIds('dispatch-item-row-')).toEqual(['w', 'r', 'o']);
    expect(sortLabel(sort)).toBe('Sort by Dispatched, not sorted');
  });

  it('sorts by Item too; GRN/Received, Mark and Weight each have no sort heading', async () => {
    await render(<DispatchItemsTab items={lines} />, withGestures);
    const sort = 'dispatch-items-table-sort-item';
    expect(sortLabel(sort)).toBe('Sort by Item, not sorted');
    await press(sort);
    // Basmati Rice, Sugar, Wheat.
    expect(rowIds('dispatch-item-row-')).toEqual(['r', 'o', 'w']);
    expect(sortLabel(sort)).toBe('Sort by Item, sorted ascending');
    await press(sort);
    expect(rowIds('dispatch-item-row-')).toEqual(['w', 'o', 'r']);
    expect(sortLabel(sort)).toBe('Sort by Item, sorted descending');
    expect(has('dispatch-items-table-sort-grn')).toBe(false);
    expect(has('dispatch-items-table-sort-mark')).toBe(false);
    expect(has('dispatch-items-table-sort-weight')).toBe(false);
  });

  it('still opens the GRN of a line after sorting', async () => {
    const onViewGRN = jest.fn();
    await render(<DispatchItemsTab items={lines} onViewGRN={onViewGRN} />, withGestures);
    await press('dispatch-items-table-sort-dispatched');
    await press('dispatch-item-grn-o');
    expect(onViewGRN).toHaveBeenCalledWith('grn-159');
  });
});

describe('Invoices table, sorting', () => {
  // Drawn in this order: A (no. 9, 10/10/26, ₹900), B (no. 10, 05/10/26, ₹100), C (no. 2, 20/10/26, ₹500).
  const invoices: InvoiceTable = {
    detailed: true,
    count: 3,
    total: 1500,
    rows: [
      { key: 'a', invoice_id: 'a', invoice_no: 9, invoice_date: '2026-10-10', total: 900 },
      { key: 'b', invoice_id: 'b', invoice_no: 10, invoice_date: '2026-10-05', total: 100 },
      { key: 'c', invoice_id: 'c', invoice_no: 2, invoice_date: null, total: 500 },
    ],
  };

  it('sorts the date with an unknown date last in either direction, and the total row stays the summary', async () => {
    mockWidth = 800;
    await render(<DispatchInvoicesTab invoices={invoices} />);
    const table = 'dispatch-invoices-table';
    await press(`${table}-sort-date`);
    expect(rowIds('dispatch-invoice-row-')).toEqual(['b', 'a', 'c']);
    expect(sortLabel(`${table}-sort-date`)).toBe('Sort by Date, sorted ascending');
    await press(`${table}-sort-date`);
    expect(rowIds('dispatch-invoice-row-')).toEqual(['a', 'b', 'c']);
    expect(sortLabel(`${table}-sort-date`)).toBe('Sort by Date, sorted descending');
    expect(textOf(byTestId('dispatch-invoices-total'))).toBe('Total|3 invoices|₹1,500.00');
  });

  it('sorts the invoice total, and a sorted row still opens its invoice', async () => {
    const onViewInvoice = jest.fn();
    await render(<DispatchInvoicesTab invoices={invoices} onViewInvoice={onViewInvoice} />);
    await press('dispatch-invoices-table-sort-total');
    expect(rowIds('dispatch-invoice-row-')).toEqual(['b', 'c', 'a']);
    expect(sortLabel('dispatch-invoices-table-sort-total')).toBe('Sort by Invoice total, sorted ascending');
    await press('dispatch-invoice-row-b');
    expect(onViewInvoice).toHaveBeenCalledWith('b');
  });

  it('sorts a table of invoice numbers only by Invoice: it has no dates or amounts to order', async () => {
    mockWidth = 800;
    const fallback: InvoiceTable = {
      detailed: false,
      count: 2,
      total: 15700,
      rows: [
        { key: 'number:241:0', invoice_id: null, invoice_no: 241, invoice_date: null, total: null },
        { key: 'number:97:1', invoice_id: null, invoice_no: 97, invoice_date: null, total: null },
      ],
    };
    await render(<DispatchInvoicesTab invoices={fallback} />);
    expect(has('dispatch-invoices-table-sort-date')).toBe(false);
    expect(has('dispatch-invoices-table-sort-total')).toBe(false);
    await press('dispatch-invoices-table-sort-invoice');
    expect(rowIds('dispatch-invoice-row-')).toEqual(['number:97:1', 'number:241:0']);
  });
});

// WH-485: an open source GRN stays open when the dispatch's lines are read again.
describe('GRNs table keeps its open rows when the lines are read again (WH-485)', () => {
  const again = (items: DispatchItem[]) => screen.rerender(<DispatchGRNsTab items={items.map((i) => ({ ...i }))} />);

  it('the one source GRN stays open', async () => {
    await render(<DispatchGRNsTab items={[rice, wheat]} />);
    await again([rice, wheat]);
    expect(has('dispatch-grn-lines-grn-161')).toBe(true);
  });

  it('a GRN the person opened among several stays open, and the others stay shut', async () => {
    await render(<DispatchGRNsTab items={[rice, older]} />);
    await press('dispatch-grn-row-grn-159');
    await again([rice, older, wheat]);
    expect(has('dispatch-grn-lines-grn-159')).toBe(true);
    expect(has('dispatch-grn-lines-grn-161')).toBe(false);
  });

  it('a GRN the person shut stays shut, also when a second GRN comes and goes', async () => {
    await render(<DispatchGRNsTab items={[rice]} />);
    await press('dispatch-grn-row-grn-161');
    await again([rice]);
    expect(has('dispatch-grn-lines-grn-161')).toBe(false);
    await again([rice, older]);
    await again([rice]);
    expect(has('dispatch-grn-lines-grn-161')).toBe(false);
  });

  it('when one GRN becomes two, the first stays open and the new one is shut', async () => {
    await render(<DispatchGRNsTab items={[rice]} />);
    await again([rice, older]);
    expect(has('dispatch-grn-lines-grn-161')).toBe(true);
    expect(has('dispatch-grn-lines-grn-159')).toBe(false);
  });
});
