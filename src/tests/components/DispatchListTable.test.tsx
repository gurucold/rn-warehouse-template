/**
 * The lines table of an open Dispatch list card (style guide 13.7, WH-609), through the real card.
 * At font scale 1 the columns are GRN/Received, Item, Kg each and the packing word, headed by icons whose spoken names are
 * those words; "Kg each" and the GRN text move under the item when the columns would crowd it, and from font scale 1.5.
 * A line with a packing other than the ordinary bag, a mark or a rack opens to show them. No figure splits or is cut.
 */
import React from 'react';
import { fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { MemoizedDispatchItem } from '@/components/list-items/MemoizedDispatchItem';
import { StyleSheet } from 'react-native';
import { BOXED_SIDE, TABLE_OUTLINE, crowded, lastColumnAlone, nb, nestedRowWidth, numberColumnWidth } from '@/components/common/DetailTable';
import { DISPATCH_LINES_FIRST_COLUMN } from '@/components/list-items/MemoizedDispatchItem';
import { getTokens, iconSize, radius, space, touchTarget, typography } from '@/theme/tokens';
import { setLanguage } from '@/i18n';
import type { Dispatch } from '@/services/dispatch-service';

jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
let mockMode = 'light';
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: mockMode, brand: 'orange' } }),
}));
let mockFontScale = 1;
let mockWidth = 392;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 780, scale: 3, fontScale: mockFontScale }),
}));

const dispatchOf = (qty: number, extra: Record<string, unknown> = {}): Dispatch =>
  ({
    dispatch_id: 'd1',
    disp_no: '42',
    disp_date: '2026-10-09',
    customer_name: 'Fictional Orchard',
    total_qty: qty,
    total_items: 1,
    registration: null,
    items: [{ grn_item_id: 'g1', item_name: 'Potato', rack: null, package_mark: null, weight: 50, gr_no: 'RV15001', grn_qty: qty, disp_qty: qty, ...extra }],
  }) as unknown as Dispatch;

type Host = ReturnType<typeof screen.getByTestId>;
const textOf = (node: Host) =>
  [node.props.children].flat(Infinity).filter((child) => typeof child === 'string' || typeof child === 'number').join('');
/** The Text elements inside a container, in order. A text with a highlighted part holds a nested Text, which no text query returns beside it, so the rendered tree is walked. */
const textsIn = (container: Host) => container.queryAll((node) => (node.type as unknown) === 'Text') as Host[];
/** A Text's whole text, its nested Texts included: under the item " - received" is a Text of its own, in secondary colour. */
const fullTextOf = (node: Host): string => node.children.map((child) => (typeof child === 'string' ? child : fullTextOf(child as Host))).join('');
/** The Texts that are not part of another Text. */
const outerTextsIn = (container: Host) => textsIn(container).filter((node) => (node.parent?.type as unknown) !== 'Text');
const withText = (container: Host, text: string) => outerTextsIn(container).filter((node) => fullTextOf(node) === text);
const boldIn = (container: Host) => textsIn(container).filter((node) => StyleSheet.flatten(node.props.style)?.fontWeight === '700');
const styleOf = (node: Host) => StyleSheet.flatten(node.props.style) ?? {};
/** The column headings in order: icons, found by their test ids. */
const headingNodes = (grid: Host) => grid.queryAll((node) => String(node.props.testID ?? '').startsWith('dispatch-lines-d1-heading-'));
const headingsOf = (grid: Host) => headingNodes(grid).map((node) => node.props.accessibilityLabel as string);
const iconNames = (container: Host) => container.queryAll((node) => (node.type as unknown) === 'Icon').map((node) => node.props.name as string);

const FOUR = ['GRN/Received', 'Item', 'Kg each', 'Bags'];
const TWO = ['Item', 'Bags'];
/** The GRN text under the item: "RV15001 - 5", the number and its dash unbroken. */
const under = (gr: string, received: string) => `${gr}\u00a0- ${received}`;

async function openCard(qty: number, extra: Record<string, unknown> = {}, words?: string[]) {
  await render(<MemoizedDispatchItem dispatch={dispatchOf(qty, extra)} onPress={jest.fn()} expanded words={words} />);
  const grid = screen.getByTestId('dispatch-lines-d1');
  const row = within(grid).getByTestId('d1-item-g1-0');
  return {
    grid,
    header: headingsOf(grid),
    cells: outerTextsIn(row).map(fullTextOf),
    row,
  };
}

afterEach(() => {
  setLanguage('en');
  mockMode = 'light';
  mockFontScale = 1;
  mockWidth = 392;
});

describe('Dispatch list table at large text', () => {
  it('has GRN/Received, Item, Kg each and Bags at font scale 1', async () => {
    mockWidth = 411;
    const { header, cells } = await openCard(5);
    expect(header).toEqual(FOUR);
    expect(cells).toEqual(['RV15001', '-', '5', 'Potato', '50', '5']);
  });

  it('moves "Kg each" and the GRN text under the item at font scale 2, leaving Item and Bags', async () => {
    mockFontScale = 2;
    const { header, cells } = await openCard(5);
    expect(header).toEqual(TWO);
    expect(cells).toEqual(['Potato', nb('50 kg each'), under('RV15001', '5'), '5']);
    // Under the item as in the column: the number in the primary colour, " - received" in the secondary.
    const colours = getTokens('orange', 'light').text;
    const [grn] = withText(screen.getByTestId('dispatch-lines-d1'), under('RV15001', '5'));
    const received = textsIn(grn).find((node) => fullTextOf(node) === '\u00a0- 5')!;
    expect(styleOf(grn).color).toBe(colours.primary);
    expect(styleOf(received).color).toBe(colours.secondary);
  });

  it('keeps 9,999 bags whole on one line at font scale 1.3, with "Kg each" and the GRN text under the item', async () => {
    mockFontScale = 1.3;
    mockWidth = 360;
    const { grid, header, cells } = await openCard(9999);
    expect(header).toEqual(TWO);
    expect(cells).toEqual(['Potato', nb('50 kg each'), under('RV15001', '9,999'), '9,999']);
    const qty = withText(grid, '9,999');
    expect(qty).toHaveLength(1);
    expect(qty[0].props.numberOfLines).toBe(1);
    expect(qty[0].props.ellipsizeMode).toBeUndefined();
    // The GRN text under the item is in a column that is not sized for it: it may wrap, never end in "…" (R6-1).
    const grn = withText(grid, under('RV15001', '9,999'));
    expect(grn).toHaveLength(1);
    expect(grn[0].props.numberOfLines).toBeUndefined();
    expect(grn[0].props.adjustsFontSizeToFit).toBeUndefined();
  });

  it('left-aligns the GRN number, as Dispatch -> Items does', async () => {
    const { grid } = await openCard(5);
    const [cell] = withText(grid, 'RV15001');
    expect(styleOf(cell).textAlign).toBeUndefined();
  });

  it('highlights only the searched mark when stacked, not the weight line (search "50")', async () => {
    mockFontScale = 2;
    const { grid } = await openCard(5, { package_mark: 'A50', gr_no: 'RV1' }, ['50']);
    // The searched mark opens its line; only the "50" in the mark is bold.
    const bold = boldIn(grid).map(textOf);
    expect(bold).toEqual(['50']);
    expect(boldIn(grid).filter((node) => textOf(node).includes('kg each'))).toEqual([]);
    expect(textsIn(grid).map(textOf)).toContain('A');
  });

  it('is read as one element per line, with the weight of one bag', async () => {
    const { row } = await openCard(9999);
    expect(row.props.accessible).toBe(true);
    expect(row.props.accessibilityLabel).toBe('Potato, 50 kg each, GRN RV15001, 9,999 dispatched');
  });
});

describe('Dispatch list table: icon headings (WH-609)', () => {
  const ICONS = ['package-down', 'package-variant-closed', 'weight-kilogram', 'truck-fast-outline'];

  it.each(['light', 'dark'] as const)('draws one icon over each column, no heading word, and keeps the words as spoken names (%s)', async (mode) => {
    mockMode = mode;
    mockWidth = 411;
    const { grid } = await openCard(5);
    const headings = headingNodes(grid);
    expect(headings.flatMap(iconNames)).toEqual(ICONS);
    expect(headings.map((node) => node.props.accessible)).toEqual([true, true, true, true]);
    for (const word of FOUR) expect(withText(grid, word)).toHaveLength(0);
    for (const heading of headings) {
      const [icon] = heading.queryAll((node) => (node.type as unknown) === 'Icon');
      expect(icon.props.size).toBe(iconSize.lg);
      expect(icon.props.color).toBe(getTokens('orange', mode).icon.secondary);
      expect(icon.props.allowFontScaling).toBe(false);
      expect(icon.props.accessibilityElementsHidden).toBe(true);
    }
  });

  it('keeps the Item and quantity icons when the other columns move under the item', async () => {
    mockFontScale = 2;
    const { grid } = await openCard(5);
    expect(headingNodes(grid).flatMap(iconNames)).toEqual(['package-variant-closed', 'truck-fast-outline']);
  });

  it('speaks the headings in Gujarati', async () => {
    setLanguage('gu');
    mockWidth = 411;
    const { header } = await openCard(5);
    expect(header).toHaveLength(4);
    expect(header[0]).toBe('આવક પાવતી/આવક');
    expect(header[1]).toBe('આઇટમ');
  });

  it.each([
    ['Box', ['Box', 'Box'], 'Boxes'],
    ['mixed', ['Bag', 'Box'], 'Units'],
  ])('names the quantity heading with the packing word (%s)', async (_case, packaging, heading) => {
    const grid = await openLinesCard(packaging.map((word, i) => lineOf(`p${i}`, { packaging: word })));
    expect(headingsOf(grid)[3]).toBe(heading);
  });
});

/** The widths of the figure columns drawn in the row, and the width left for the item. */
function drawn(row: Host, width: number) {
  // The widths are styles of plain views with no text or role, so only the rendered tree shows them.
  const widths = row
    .queryAll((node) => typeof node.type === 'string' && typeof StyleSheet.flatten(node.props.style)?.width === 'number')
    .map((node) => StyleSheet.flatten(node.props.style).width as number);
  const gaps = widths.length * space.sm;
  return { widths, item: nestedRowWidth({ width }) - widths.reduce((sum, w) => sum + w, 0) - gaps };
}

describe('Dispatch list table: the item column keeps its room', () => {
  const emOf = (scale: number) => DISPATCH_LINES_FIRST_COLUMN.em * (typography.subhead.fontSize ?? 15) * scale;

  for (const language of ['en', 'gu'] as const) {
    for (const width of [360, 392, 411]) {
      for (const scale of [1, 1.3, 1.5, 2]) {
        for (const qty of [5, 9999]) {
          it(`${language}, ${width} dp, font scale ${scale}, ${qty} bags: at least 3 em and 20 % for the item, or no column beside it`, async () => {
            setLanguage(language);
            mockWidth = width;
            mockFontScale = scale;
            const { row, header } = await openCard(qty);
            const { widths, item } = drawn(row, width);
            // The item column as drawn.
            if (widths.length > 0) {
              expect(item).toBeGreaterThanOrEqual(emOf(scale));
              expect(item).toBeGreaterThanOrEqual(nestedRowWidth({ width }) * DISPATCH_LINES_FIRST_COLUMN.share);
            }
            // The same layout, worked out here from the sizing functions: each column as wide as its own text.
            const figure = language === 'gu' ? (qty === 9999 ? '૯,૯૯૯' : '૫') : qty === 9999 ? '9,999' : '5';
            const size = { scale, numberWidth: (b: number) => Math.ceil(b * scale) };
            const kgW = Math.max(numberColumnWidth(size, 0, [language === 'gu' ? '૫૦' : '50']), iconSize.lg);
            // GRN/Received: the number (plain text, so sized in the regular weight), the dash with a gap on each side, the received figure; a floor of 56.
            const parts = numberColumnWidth(size, 0, ['RV15001']) + space.xs + numberColumnWidth(size, 0, ['-']) + space.xs + numberColumnWidth(size, 0, [figure]);
            const grnW = Math.max(numberColumnWidth(size, 56, []), parts);
            const qtyW = numberColumnWidth(size, 36, [figure]) + space.xs;
            const nested = nestedRowWidth({ width });
            const full = scale < 1.5 && !crowded(nested, [kgW, grnW, qtyW], 0, scale, DISPATCH_LINES_FIRST_COLUMN);
            const qtyUnder = !full && lastColumnAlone(nested, qtyW, scale, DISPATCH_LINES_FIRST_COLUMN);
            expect(header[full ? 1 : 0]).toBe(language === 'gu' ? 'આઇટમ' : 'Item');
            expect(header).toHaveLength(full ? 4 : 2);
            expect(widths).toEqual(full ? [grnW, kgW, qtyW] : qtyUnder ? [] : [qtyW]);
          });
        }
      }
    }
  }

  it('shows the whole layout for ordinary data at font scale 1 on 411 dp and stacks 9,999 bags at 2.0 on 360 dp', async () => {
    mockWidth = 411;
    expect((await openCard(5)).header).toEqual(FOUR);
    await screen.unmount();
    mockFontScale = 2;
    mockWidth = 360;
    expect((await openCard(9999)).header).toEqual(TWO);
  });

  it('puts Bags on its own line under the item when it would still crowd it (99,99,999 bags at 2.0 on 360 dp)', async () => {
    mockFontScale = 2;
    mockWidth = 360;
    const { row, header, cells } = await openCard(9999999);
    // A one-column row: the heading stays over the end of the row, the figure is under the item.
    expect(header).toEqual(TWO);
    expect(drawn(row, 360).widths).toEqual([]);
    expect(drawn(row, 360).item).toBeGreaterThanOrEqual(DISPATCH_LINES_FIRST_COLUMN.em * 15 * 2);
    expect(cells).toEqual(['Potato', nb('50 kg each'), under('RV15001', '99,99,999'), '99,99,999']);
  });

  it('makes "Kg each" only as wide as its figures or its icon, growing with the text', async () => {
    mockWidth = 411;
    const { row } = await openCard(5);
    expect(drawn(row, 411).widths[1]).toBeLessThan(40);
    expect(drawn(row, 411).widths[1]).toBeGreaterThanOrEqual(iconSize.lg);
    await screen.unmount();
    mockWidth = 600;
    mockFontScale = 1.3;
    const larger = await openCard(5, { weight: 5000 });
    expect(drawn(larger.row, 600).widths[1]).toBeGreaterThan(40);
  });
});

describe('Dispatch list table: four columns on an ordinary phone (390 dp)', () => {
  for (const scale of [1, 1.15, 1.3]) {
    it(`keeps GRN/Received, Item, Kg each and Bags at font scale ${scale}`, async () => {
      mockWidth = 390;
      mockFontScale = scale;
      expect((await openCard(5)).header).toEqual(FOUR);
    });
  }

  it('keeps four columns at font scale 1.3 on 411 dp too, for 9,999 bags as well, and stacks them at 360 dp', async () => {
    mockWidth = 411;
    mockFontScale = 1.3;
    expect((await openCard(5)).header).toEqual(FOUR);
    await screen.unmount();
    // The plain GRN number (WH-626) is narrower than the old link, so 9,999 bags fit beside it here.
    expect((await openCard(9999)).header).toEqual(FOUR);
    await screen.unmount();
    mockWidth = 360;
    expect((await openCard(9999)).header).toEqual(TWO);
  });

  it('stacks Kg each and the GRN text under the item from font scale 1.5', async () => {
    mockWidth = 390;
    mockFontScale = 1.5;
    expect((await openCard(5)).header).toEqual(TWO);
  });
});

/** Several lines on one card, at 411 dp. */
const lineOf = (id: string, extra: Record<string, unknown> = {}) => ({
  grn_item_id: id, item_name: `Item ${id}`, rack: null, package_mark: null, weight: 50, gr_no: '0161', grn_qty: 100, disp_qty: 5, ...extra,
});
const openLinesCard = async (items: ReturnType<typeof lineOf>[], props: { words?: string[]; onViewGRN?: (id: string) => void } = {}) => {
  mockWidth = 411;
  const dispatch = { ...dispatchOf(5), total_items: items.length, items } as unknown as Dispatch;
  await render(<MemoizedDispatchItem dispatch={dispatch} onPress={jest.fn()} expanded {...props} />);
  return screen.getByTestId('dispatch-lines-d1');
};
const rowOf = (id: string, index: number) => screen.getByTestId(`d1-item-${id}-${index}`);
const toggleOf = (id: string, index: number) => screen.queryByTestId(`dispatch-line-toggle-d1-item-${id}-${index}`);
const subOf = (id: string, index: number) => screen.queryByTestId(`dispatch-line-sub-d1-item-${id}-${index}`);
const chevrons = (grid: Host) => iconNames(grid).filter((name) => name.startsWith('chevron-'));
/** The detail pairs of an open line, in order: each icon and its value. */
const pairs = (id: string, index: number) => {
  const sub = subOf(id, index)!;
  return iconNames(sub).map((icon, i) => [icon, textsIn(sub).map(textOf)[i]]);
};

describe('Dispatch list lines: one row per line, the name and its chevron (WH-609)', () => {
  const long = 'Fictional long-grain basmati rice of the second harvest';

  it('cuts the item name to one line, closed and open alike', async () => {
    const grid = await openLinesCard([lineOf('a', { item_name: long, rack: 'B-7' })]);
    expect(withText(grid, long)[0].props.numberOfLines).toBe(1);
    await userEvent.press(toggleOf('a', 0)!);
    expect(subOf('a', 0)).toBeOnTheScreen();
    expect(withText(grid, long)[0].props.numberOfLines).toBe(1);
    expect(rowOf('a', 0).props.accessibilityLabel).toContain(long);
  });

  it('wraps the name in full under large text', async () => {
    mockFontScale = 2;
    const grid = await openLinesCard([lineOf('a', { item_name: long })]);
    expect(withText(grid, long)[0].props.numberOfLines).toBeUndefined();
  });

  it('gives no chevron to a long cut name with nothing to open, nor to an ordinary bag', async () => {
    const grid = await openLinesCard([lineOf('a', { item_name: long }), lineOf('b', { packaging: 'Bag' }), lineOf('c', { packaging: '' })]);
    expect(chevrons(grid)).toEqual([]);
    expect(screen.queryAllByTestId(/^dispatch-line-toggle-/)).toHaveLength(0);
  });

  it.each([['packing', { packaging: 'Box' }], ['mark', { package_mark: 'PM' }], ['rack', { rack: 'B-7' }]])(
    'gives a chevron and the "Show more" row action to a line with only a %s',
    async (_what, extra) => {
      const grid = await openLinesCard([lineOf('a', extra), lineOf('b')]);
      expect(chevrons(grid)).toEqual(['chevron-down']);
      expect(toggleOf('a', 0)).toBeOnTheScreen();
      expect(toggleOf('b', 1)).not.toBeOnTheScreen();
      expect(rowOf('a', 0).props.accessibilityActions).toEqual([{ name: 'toggleLine', label: 'Show more' }]);
      expect(rowOf('b', 1).props.accessibilityActions).toBeUndefined();
    }
  );

  it('keeps the chevron\'s place on every line of a card where one line has a chevron, and on none otherwise', async () => {
    const places = (row: Host) => row.queryAll((node) => styleOf(node).width === iconSize.sm);
    await openLinesCard([lineOf('a', { rack: 'B-7' }), lineOf('b')]);
    expect(places(rowOf('a', 0))).toHaveLength(1);
    expect(places(rowOf('b', 1))).toHaveLength(1);
    await screen.unmount();
    await openLinesCard([lineOf('b')]);
    expect(places(rowOf('b', 0))).toHaveLength(0);
  });

  it('draws the bags as a plain figure, in the regular weight', async () => {
    const grid = await openLinesCard([lineOf('a', { disp_qty: 25 })]);
    const [qty] = withText(grid, '25');
    const [kg] = withText(grid, '50');
    expect(styleOf(qty).fontWeight).toBe(styleOf(kg).fontWeight);
  });
});

describe('Dispatch list lines: the details of an open line (WH-609)', () => {
  const full = lineOf('a', { packaging: 'katta', package_mark: 'Fictional katta lot', rack: 'R-03' });
  const marked = [full, lineOf('b', { rack: 'B-7' }), lineOf('c')];

  it('keeps the packing, mark and rack out of the closed row, and the packing out of the label\'s main row only', async () => {
    const grid = await openLinesCard(marked);
    expect(textsIn(grid).map(textOf).filter((text) => /katta|R-03|B-7/.test(text))).toEqual([]);
    expect(subOf('a', 0)).not.toBeOnTheScreen();
    expect(rowOf('a', 0).props.accessibilityLabel).toBe('Item a, katta, Fictional katta lot, rack R-03, 50 kg each, GRN 0161, 5 dispatched');
  });

  it('shows icon and value pairs without words: packing, rack, then the mark on a line of its own', async () => {
    const grid = await openLinesCard(marked);
    await userEvent.press(toggleOf('a', 0)!);
    expect(pairs('a', 0)).toEqual([
      ['package-variant', 'katta'],
      ['view-grid-outline', 'R-03'],
      ['tag-text-outline', 'Fictional katta lot'],
    ]);
    expect(textsIn(grid).map(textOf).filter((text) => /Mark|Rack|Goods of| · /.test(text))).toEqual([]);
    // The mark's wrapper takes the whole width; the packing and the rack share the line above it.
    const wrapperWidth = (part: string) => styleOf(screen.getByTestId(`dispatch-line-${part}-d1-item-a-0`).parent!).width;
    expect(wrapperWidth('mark')).toBe('100%');
    expect(wrapperWidth('rack')).toBeUndefined();
    expect(wrapperWidth('packing')).toBeUndefined();
    for (const part of ['packing', 'rack', 'mark']) {
      const pair = screen.getByTestId(`dispatch-line-${part}-d1-item-a-0`);
      const [value] = textsIn(pair);
      expect(value.props.numberOfLines).toBeUndefined();
    }
  });

  it('leaves no gap for a missing part: an ordinary bag line starts with its rack', async () => {
    await openLinesCard(marked);
    await userEvent.press(toggleOf('b', 1)!);
    expect(pairs('b', 1)).toEqual([['view-grid-outline', 'B-7']]);
  });

  it('starts the details at the left edge of the box, in line with the GRN number', async () => {
    for (const scale of [1, 2]) {
      mockFontScale = scale;
      await openLinesCard(marked);
      await userEvent.press(toggleOf('a', 0)!);
      // The open row and its details have the same side padding, so both start at the same edge.
      const row = rowOf('a', 0).children[0] as Host;
      expect(styleOf(row).paddingHorizontal).toBe(BOXED_SIDE);
      expect(styleOf(subOf('a', 0)!).paddingLeft).toBe(BOXED_SIDE);
      expect(styleOf(subOf('a', 0)!).paddingRight).toBe(BOXED_SIDE);
      await screen.unmount();
    }
  });

  it('opens and closes each line on its own, with "Show more" / "Show less" and the expanded state', async () => {
    const grid = await openLinesCard(marked);
    const a = () => toggleOf('a', 0)!;
    expect(a().props.accessibilityLabel).toBe('Show more');
    expect(a().props.accessibilityState).toEqual({ expanded: false });
    await userEvent.press(a());
    expect(subOf('b', 1)).not.toBeOnTheScreen();
    expect(a().props.accessibilityLabel).toBe('Show less');
    expect(a().props.accessibilityState).toEqual({ expanded: true });
    expect(chevrons(grid)).toEqual(['chevron-up', 'chevron-down']);
    await userEvent.press(toggleOf('b', 1)!);
    expect(subOf('a', 0)).toBeOnTheScreen();
    await userEvent.press(a());
    expect(subOf('a', 0)).not.toBeOnTheScreen();
    expect(subOf('b', 1)).toBeOnTheScreen();
  });

  it('opens from the row action of a screen reader', async () => {
    await openLinesCard(marked);
    await fireEvent(rowOf('a', 0), 'accessibilityAction', { nativeEvent: { actionName: 'toggleLine' } });
    expect(subOf('a', 0)).toBeOnTheScreen();
    expect(rowOf('a', 0).props.accessibilityActions).toEqual([{ name: 'toggleLine', label: 'Show less' }]);
  });

  it.each([['mark', 'XQ', 'package_mark'], ['rack', 'R-03', 'rack']])('a search for a %s opens that line by itself and bolds the value; a tap closes it', async (_what, word, field) => {
    await openLinesCard([lineOf('a', { [field]: word }), lineOf('b', { rack: 'B-7' })], { words: [word.toLowerCase()] });
    expect(subOf('a', 0)).toBeOnTheScreen();
    expect(subOf('b', 1)).not.toBeOnTheScreen();
    expect(boldIn(subOf('a', 0)!).map(textOf)).toEqual([word]);
    await userEvent.press(toggleOf('a', 0)!);
    expect(subOf('a', 0)).not.toBeOnTheScreen();
  });

  it('writes the packing and the row label in Gujarati', async () => {
    setLanguage('gu');
    await openLinesCard([lineOf('a', { packaging: 'Box', rack: 'R-03' })]);
    await userEvent.press(toggleOf('a', 0)!);
    const [packing, rack] = pairs('a', 0);
    expect(packing[1]).not.toBe('Box');
    expect(packing[1]).toMatch(/[\u0A80-\u0AFF]/);
    expect(rack[1]).toBe('R-03');
    expect(rowOf('a', 0).props.accessibilityLabel).toContain(`Item a, ${packing[1]}, રેક R-03`);
  });
});

describe('Dispatch list card: a searched word in the cut part of an item name (WH-609)', () => {
  const long = 'Fictional long-grain basmati rice of the second harvest Zanzibar';
  const matchedLine = () => screen.queryAllByText(long, { includeHiddenElements: true });

  it('names the line on the open card, without opening it', async () => {
    const grid = await openLinesCard([lineOf('a', { item_name: long, rack: 'B-7' })], { words: ['zanzibar'] });
    expect(subOf('a', 0)).not.toBeOnTheScreen();
    // Once in the line, once more in the card's "matched" text above the table.
    expect(matchedLine()).toHaveLength(2);
    expect(within(grid).queryAllByText(long, { includeHiddenElements: true })).toHaveLength(1);
  });

  it('does not repeat a name whose matched word is shown on its line', async () => {
    await openLinesCard([lineOf('a', { item_name: long })], { words: ['fictional'] });
    // Only the line itself draws the name: no "matched" text on the open card.
    expect(matchedLine()).toHaveLength(1);
  });
});

describe('Dispatch list lines: GRN, dash and received number (WH-609)', () => {
  const lines = [lineOf('a', { grn_qty: 5, grn_id: 'grn-a' }), lineOf('b', { grn_qty: 100, gr_no: '158' }), lineOf('c', { grn_qty: 1725, gr_no: '0149' })];

  it.each([
    ['en', 'light', ['5', '100', '1,725']],
    ['gu', 'dark', ['૫', '૧૦૦', '૧,૭૨૫']],
  ] as const)('%s %s: dashes in one place, received numbers right-aligned in secondary text, no slash, nothing cut', async (language, mode, received) => {
    setLanguage(language);
    mockMode = mode;
    const grid = await openLinesCard(lines);
    const secondary = getTokens('orange', mode).text.secondary;
    const prefixes = ['0161', '158', '0149'].map((value) => styleOf(withText(grid, value)[0]));
    const dashes = withText(grid, '-');
    const figures = received.map((value) => withText(grid, value)[0]);
    expect(dashes).toHaveLength(3);
    // The GRN number column is as wide on every line, so each dash starts at the same place.
    expect(new Set(prefixes.map((style) => style.minWidth)).size).toBe(1);
    expect(prefixes[0].minWidth).toBeGreaterThan(0);
    expect(new Set(figures.map((node) => styleOf(node).minWidth)).size).toBe(1);
    expect(figures.map((node) => styleOf(node).textAlign)).toEqual(['right', 'right', 'right']);
    expect(figures.map((node) => styleOf(node).color)).toEqual([secondary, secondary, secondary]);
    expect(styleOf(dashes[0]).color).toBe(secondary);
    expect(prefixes[0].color).not.toBe(secondary);
    expect(styleOf(figures[0]).fontVariant).toEqual(['tabular-nums']);
    for (const node of figures) expect(node.props.ellipsizeMode).toBeUndefined();
    expect(textsIn(grid).map(textOf).filter((text) => text.includes('/'))).toEqual([]);
    expect(styleOf(dashes[0].parent!).columnGap).toBe(space.xs);
  });

  it('does nothing on a tap of the number, the dash or the received number, and does not speak the dash', async () => {
    const onViewGRN = jest.fn();
    const grid = await openLinesCard([lines[0]], { onViewGRN });
    // The number, the dash and the received number; "5" is also the bags, drawn after it.
    for (const part of [withText(grid, '0161')[0], withText(grid, '-')[0], withText(grid, '5')[0]]) {
      await userEvent.press(part);
    }
    expect(onViewGRN).not.toHaveBeenCalled();
    expect(subOf('a', 0)).not.toBeOnTheScreen();
    expect(rowOf('a', 0).props.accessibilityLabel).not.toContain('-');
  });

  it('shows the GRN number alone, without a dash, when no received quantity is sent', async () => {
    const grid = await openLinesCard([lineOf('a', { grn_qty: null })]);
    expect(withText(grid, '0161')).toHaveLength(1);
    expect(withText(grid, '-')).toHaveLength(0);
  });
});

describe('Dispatch list lines: the View button of an open line (WH-626)', () => {
  const HIDDEN = { includeHiddenElements: true };
  const view = () => screen.queryByTestId('dispatch-line-view-d1-item-g1-0', HIDDEN);
  const toggle = () => screen.queryByTestId('dispatch-line-toggle-d1-item-g1-0');
  const row = () => screen.getByTestId('d1-item-g1-0');
  const sub = () => screen.getByTestId('dispatch-line-sub-d1-item-g1-0');
  const open = async (extra: Record<string, unknown>, onViewGRN?: (id: string) => void) => {
    mockWidth = 411;
    await render(<MemoizedDispatchItem dispatch={dispatchOf(5, extra)} onPress={jest.fn()} expanded onViewGRN={onViewGRN} />);
  };
  // Where View goes, its other arguments and the highlight there (WH-626 Rework 3) are not accepted yet. When they are,
  // replace `grnOf` with a check of all the arguments: (grnId, lotId, dispatchId).
  const grnOf = (mock: jest.Mock) => mock.mock.calls[mock.mock.calls.length - 1]?.[0];

  it('gives a plain bag line a chevron, and opens it to a View button that opens its GRN', async () => {
    const onViewGRN = jest.fn();
    await open({ grn_id: 'grn-77' }, onViewGRN);
    expect(iconNames(row())).toEqual(['chevron-down']);
    expect(view()).not.toBeOnTheScreen();

    await userEvent.press(toggle()!);

    expect(textsIn(sub()).map(textOf)).toEqual(['View']);
    expect(iconNames(sub())).toEqual(['package-down']);
    expect(onViewGRN).not.toHaveBeenCalled();
    await userEvent.press(view()!);
    expect(onViewGRN).toHaveBeenCalledTimes(1);
    expect(grnOf(onViewGRN)).toBe('grn-77');
  });

  it('offers "Open GRN" and then "Show more" to a screen reader, closed or open, and hides the drawn button from it', async () => {
    const onViewGRN = jest.fn();
    await open({ grn_id: 'grn-77' }, onViewGRN);
    const actions = () => row().props.accessibilityActions;
    expect(actions()).toEqual([{ name: 'openGrn', label: 'Open GRN RV15001' }, { name: 'toggleLine', label: 'Show more' }]);
    await fireEvent(row(), 'accessibilityAction', { nativeEvent: { actionName: 'openGrn' } });
    expect(onViewGRN).toHaveBeenCalledTimes(1);
    expect(grnOf(onViewGRN)).toBe('grn-77');

    await userEvent.press(toggle()!);

    expect(actions()).toEqual([{ name: 'openGrn', label: 'Open GRN RV15001' }, { name: 'toggleLine', label: 'Show less' }]);
    expect(view()!.props).toMatchObject({ importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true });
    expect((styleOf(view()!).minHeight as number) + view()!.props.hitSlop.top + view()!.props.hitSlop.bottom).toBe(touchTarget);
  });

  it.each([
    ['without a GRN id (an older backend)', { grn_id: undefined }, true],
    ['without a way to open it', { grn_id: 'grn-77' }, false],
    ['that may not be opened (WH-551)', { grn_id: 'grn-77', can_open_grn: false }, true],
  ])('has no button, chevron or "Open GRN" for a plain line %s', async (_case, extra, canOpen) => {
    await open(extra, canOpen ? jest.fn() : undefined);
    expect(toggle()).not.toBeOnTheScreen();
    expect(iconNames(row())).toEqual([]);
    expect(view()).not.toBeOnTheScreen();
    expect(row().props.accessibilityActions).toBeUndefined();
  });

  it('opens a marked line that may not be opened to its details alone, with no button', async () => {
    await open({ grn_id: 'grn-77', can_open_grn: false, package_mark: 'PM' }, jest.fn());
    await userEvent.press(toggle()!);
    expect(textsIn(sub()).map(textOf)).toEqual(['PM']);
    expect(view()).not.toBeOnTheScreen();
    expect(row().props.accessibilityActions).toEqual([{ name: 'toggleLine', label: 'Show less' }]);
  });

  it('has the button for a line the caller may open', async () => {
    const onViewGRN = jest.fn();
    await open({ grn_id: 'grn-78', can_open_grn: true }, onViewGRN);
    await userEvent.press(toggle()!);
    await userEvent.press(view()!);
    expect(grnOf(onViewGRN)).toBe('grn-78');
  });

  it("puts the button at the right on the mark's line, the packing and rack above", async () => {
    await open({ grn_id: 'grn-77', packaging: 'katta', rack: 'R-03', package_mark: 'PM' }, jest.fn());
    await userEvent.press(toggle()!);
    const part = (id: string) => screen.getByTestId(`dispatch-line-${id}-d1-item-g1-0`);
    const lastLine = part('mark').parent!.parent!;
    expect(styleOf(lastLine)).toMatchObject({ width: '100%', flexDirection: 'row', flexWrap: 'wrap' });
    expect(within(lastLine).getByTestId('dispatch-line-view-d1-item-g1-0', HIDDEN)).toBeOnTheScreen();
    expect(within(lastLine).queryByTestId('dispatch-line-rack-d1-item-g1-0')).not.toBeOnTheScreen();
    expect(within(lastLine).queryByTestId('dispatch-line-packing-d1-item-g1-0')).not.toBeOnTheScreen();
    // Pushed to the right, also when a long mark sends it to the next line; only the mark may shrink.
    expect(styleOf(view()!.parent!).marginLeft).toBe('auto');
    expect(styleOf(view()!.parent!).flexShrink).toBeUndefined();
    expect(styleOf(part('mark').parent!).flexShrink).toBe(1);
  });

  it('says "જુઓ" on the button in Gujarati', async () => {
    setLanguage('gu');
    await open({ grn_id: 'grn-77' }, jest.fn());
    await userEvent.press(toggle()!);
    expect(textsIn(view()!).map(textOf)).toEqual(['જુઓ']);
  });
});

describe('Dispatch list lines: the box round an open line (WH-626)', () => {
  const lines = [lineOf('a'), lineOf('b', { rack: 'B-7' }), lineOf('c', { rack: 'C-1' }), lineOf('e')];
  const rowNames = ['a', 'b', 'c', 'e'];
  const main = (id: string) => rowOf(id, rowNames.indexOf(id)).children[0] as Host;
  const chevron = (id: string) => rowOf(id, rowNames.indexOf(id)).queryAll((node) => String(node.props.name).startsWith('chevron-'))[0]!;

  it.each(['light', 'dark'] as const)('frames the open line with its details, the row highlighted and the chevron in the accent colour (%s)', async (mode) => {
    mockMode = mode;
    const colours = getTokens('orange', mode);
    await openLinesCard(lines);
    expect(styleOf(rowOf('b', 1)).borderWidth).toBeUndefined();

    await userEvent.press(toggleOf('b', 1)!);

    expect(styleOf(rowOf('b', 1))).toMatchObject({
      margin: space.xs,
      borderWidth: TABLE_OUTLINE,
      borderColor: colours.table.separator,
      borderRadius: radius.field,
      backgroundColor: colours.background.base,
    });
    expect(within(rowOf('b', 1)).getByTestId('dispatch-line-sub-d1-item-b-1')).toBeOnTheScreen();
    expect(styleOf(main('b'))).toMatchObject({ backgroundColor: colours.brand.subtle, minHeight: 36, paddingVertical: space.sm });
    expect(chevron('b').props.color).toBe(colours.table.accent);
    expect(chevron('c').props.color).toBe(colours.icon.secondary);
    expect(styleOf(rowOf('c', 2)).borderWidth).toBeUndefined();
    expect(styleOf(main('c')).backgroundColor).toBeUndefined();
  });

  it('lets no divider touch a box, also between two open neighbours', async () => {
    await openLinesCard(lines);
    const divided = () => rowNames.map((id) => ((styleOf(main(id)).borderTopWidth as number | undefined) ?? 0) > 0);
    expect(divided()).toEqual([false, true, true, true]);
    await userEvent.press(toggleOf('b', 1)!);
    expect(divided()).toEqual([false, false, false, true]);
    await userEvent.press(toggleOf('c', 2)!);
    expect(divided()).toEqual([false, false, false, false]);
  });

  it('keeps the table evenly inside the card, the same row sides open and closed, and centres only closed rows', async () => {
    const grid = await openLinesCard(lines);
    let panel = grid.parent!;
    while (styleOf(panel).padding === undefined && styleOf(panel).paddingHorizontal === undefined) panel = panel.parent!;
    expect(styleOf(panel).padding).toBe(space.sm);
    expect(styleOf(headingNodes(grid)[0].parent!).paddingHorizontal).toBe(space.md);
    expect(styleOf(main('b')).paddingHorizontal).toBe(space.md);
    expect(styleOf(main('b')).alignItems).toBe('center');

    await userEvent.press(toggleOf('b', 1)!);

    // The box's margin and border make up the difference, so nothing shifts sideways.
    expect(space.xs + TABLE_OUTLINE + (styleOf(main('b')).paddingHorizontal as number)).toBe(space.md);
    expect(styleOf(main('b')).alignItems).not.toBe('center');
    expect(styleOf(main('c')).alignItems).toBe('center');
  });
});

describe('Dispatch card lines: figures and long marks (phone run GL, 2026-10-18)', () => {
  const MARK = 'BL/STRETCH-LOT-0004/LONG-PACKAGE-MARK-FOR-WRAP-TEST/ABCDEFG1234';

  it('draws the figures without adjustsFontSizeToFit', async () => {
    const { grid } = await openCard(9999);
    const figures = outerTextsIn(grid).filter((node) => ['50', under('RV15001', '9,999'), '9,999'].includes(fullTextOf(node)));
    expect(figures.length).toBeGreaterThanOrEqual(2);
    for (const figure of figures) {
      // The GRN text under the item may wrap (R6-1); every other figure is on one line.
      if (!fullTextOf(figure).startsWith('RV')) expect(figure.props.numberOfLines).toBe(1);
      expect(figure.props.adjustsFontSizeToFit).toBeUndefined();
    }
  });

  it('does not cut the GRN text of a wide identifier under the item (R6-1): "WMWM8881 - 9,999" at 392 dp, font scale 2', async () => {
    mockFontScale = 2;
    const { grid } = await openCard(9999, { gr_no: 'WMWM8881' });
    const grn = withText(grid, under('WMWM8881', '9,999'));
    expect(grn).toHaveLength(1);
    expect(grn[0].props.numberOfLines).toBeUndefined();
    expect(grn[0].props.ellipsizeMode).toBeUndefined();
  });

  it('draws no figure or identifier Text of either layout with adjustsFontSizeToFit (R6-8)', async () => {
    // Four columns (411 dp, font scale 1): GRN, Kg each and Bags are cells.
    mockWidth = 411;
    const four = await openCard(5);
    expect(four.header).toEqual(FOUR);
    // "5" is drawn twice: the received number and the bags.
    for (const [value, times] of [['50', 1], ['RV15001', 1], ['5', 2]] as const) {
      const found = withText(four.grid, value);
      expect(found).toHaveLength(times);
      for (const node of found) {
        expect(node.props.numberOfLines).toBe(1);
        expect(node.props.adjustsFontSizeToFit).toBeUndefined();
      }
    }
    await screen.unmount();
    // Stacked (360 dp, font scale 2, 99,99,999 bags): the GRN text and the quantity are under the item.
    mockWidth = 360;
    mockFontScale = 2;
    const stacked = await openCard(9999999);
    const values = [under('RV15001', '99,99,999'), '99,99,999'];
    const texts = outerTextsIn(stacked.grid).filter((node) => values.includes(fullTextOf(node)));
    expect(texts.map(fullTextOf)).toEqual(values);
    for (const text of texts) expect(text.props.adjustsFontSizeToFit).toBeUndefined();
    expect(texts[1].props.numberOfLines).toBe(1);
  });

  it('bolds only the searched GR number, in the column and under the item (R6-5)', async () => {
    for (const [width, scale] of [[411, 1], [392, 2]]) {
      mockWidth = width;
      mockFontScale = scale;
      const { grid } = await openCard(5, { gr_no: 'RV15001' }, ['15001']);
      const bold = boldIn(grid).map(textOf);
      expect(bold).toEqual(['15001']);
      // The quantity after the dash is not part of the searched text.
      expect(textsIn(grid).map(textOf)).toContain('RV');
      await screen.unmount();
      const quantityOnly = await openCard(5, { gr_no: 'RV15001', grn_qty: 77 }, ['77']);
      expect(boldIn(quantityOnly.grid)).toEqual([]);
      await screen.unmount();
    }
  });

  for (const scale of [1, 2]) {
    it(`wraps a 60-character mark whole under the line at font scale ${scale}, the weight on its own line, and says the mark in full aloud`, async () => {
      mockFontScale = scale;
      expect(MARK.length).toBeGreaterThanOrEqual(60);
      const { grid, row } = await openCard(5, { package_mark: MARK });
      expect(withText(grid, MARK)).toHaveLength(0);
      await userEvent.press(screen.getByRole('button', { name: 'Show more' }));
      const mark = withText(grid, MARK);
      expect(mark).toHaveLength(1);
      expect(mark[0].props.numberOfLines).toBeUndefined();
      expect(mark[0].props.ellipsizeMode).toBeUndefined();
      if (scale === 2) {
        const weight = withText(grid, nb('50 kg each'));
        expect(weight).toHaveLength(1);
        expect(weight[0].props.ellipsizeMode).toBeUndefined();
      }
      // The row's spoken label has the whole mark (R6-4), as the GRN card's does.
      expect(row.props.accessibilityLabel).toBe(`Potato, ${MARK}, 50 kg each, GRN RV15001, 5 dispatched`);
    });
  }
});

describe('Dispatch list card total', () => {
  const totalOf = async (extra: Record<string, unknown>) => {
    await render(<MemoizedDispatchItem dispatch={dispatchOf(5, extra)} onPress={jest.fn()} />);
    return textsIn(screen.root as Host).map(textOf);
  };
  // The pill draws the number alone; the unit is spoken in the card's label (WH-609).
  const spoken = () => screen.getByRole('button', { name: /Dispatch 42/ }).props.accessibilityLabel as string;

  it('counts in boxes when every line is a Box lot, in bags otherwise', async () => {
    const boxes = await totalOf({ packaging: 'Box' });
    expect(boxes).toContain('5');
    expect(boxes).not.toContain('5 boxes');
    expect(spoken()).toContain(', 5 boxes, ');
    await screen.unmount();
    expect(await totalOf({})).not.toContain('5 bags');
    expect(spoken()).toContain(', 5 bags, ');
  });
});
