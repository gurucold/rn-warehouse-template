/**
 * Weights on the GRN list (owner's decision of 2026-10-14). A lot stores one
 * weight, that of one bag, box or crate. The card used to multiply it by the
 * bags and print the result under the stock tag ("5,000 kg"): that total is
 * gone. The open card's table (a nested DataTable since 2026-10-18) keeps the
 * weight of one package under "Kg each", and moves it under the item at large text.
 * WH-680: the headings are words (they were icons under WH-624), each column as wide as its figures or its word.
 */
import React from 'react';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { grnListElement } from '../helpers/grnListElement';
import { StyleSheet } from 'react-native';
import { FIRST_COLUMN_EM, crowded, lastColumnAlone, nb, nestedRowWidth, numberColumnWidth } from '@/components/common/DetailTable';
import { getTokens, iconSize, space, typography } from '@/theme/tokens';
import { getAllGRNItems } from '@/services/grn-service';
import { setLanguage } from '@/i18n';
import { showClosedGrnCards } from '@/tests/helpers/grnCards';

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: jest.fn() }));
// Every row is drawn, as the list draws the rows on screen.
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
// Reduced motion: the loading skeleton's pulse would otherwise go on running after the test is over.
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => true }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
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
// One object for every read: the list loads again whenever the profile it reads is a new one.
const mockState = {
  theme: { preference: 'light', brand: 'orange' },
  auth: { userProfile: { id: 'profile-fictional', role: 'admin', assignedCustomerIds: [] } },
};
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
let mockFontScale = 1;
let mockWidth = 392;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 780, scale: 3, fontScale: mockFontScale }),
}));

const GRN = 'grn-fictional-1';
const row = (id: string, item_name: string, qty: number, weight: number | null, stock = qty) => ({
  id: GRN,
  grn_id: GRN,
  grn_item_id: id,
  gr_no: 'RV15001',
  date: '2026-10-01',
  customer_id: 'customer-fictional-1',
  customer_name: 'Fictional Orchard',
  supervisor_name: null,
  registration: null,
  item_name,
  packaging: 'Bag',
  qty,
  stock,
  weight,
  rack: null,
  package_mark: null,
});

type Host = ReturnType<typeof screen.getByTestId>;
async function renderList(rows: ReturnType<typeof row>[]) {
  jest.mocked(getAllGRNItems).mockResolvedValue({
    success: true,
    message: '',
    data: { items: rows, pagination: { total_count: 1, limit: 20, offset: 0, has_more: false, unit: 'receipt' } },
  } as never);
  await render(grnListElement());
  await showClosedGrnCards();
}

afterEach(() => {
  setLanguage('en');
  mockFontScale = 1;
  mockWidth = 392;
});

const textOf = (node: Host) =>
  [node.props.children].flat(Infinity).filter((child) => typeof child === 'string' || typeof child === 'number').join('');
// Every Text under a scope, in document order (the empty pattern matches any text).
const textNodes = (scope?: Host, hidden = false) => (scope ? within(scope) : screen).queryAllByText(/^/, { includeHiddenElements: hidden });
const texts = () => textNodes().map(textOf);
// A negative check, a count or an exact list of what names kilograms or what a figure does must also see an element that is mounted but hidden.
const allTexts = () => textNodes(undefined, true).map(textOf);
const host = (testID: string) => screen.getByTestId(testID, { includeHiddenElements: true });
/** Opens the card's table with its own button. */
const expand = async () => {
  await userEvent.setup({ delay: 0 }).press(screen.getByTestId(`grn-card-toggle-${GRN}`));
};
/** The stack at the end of the card: the number left in its pill (hidden from screen readers), then the total kg. */
const attributeStack = (hidden = true) => textNodes(host(`grn-card-stock-${GRN}`), hidden).filter((node) => !isSizer(node)).map(textOf);
/** The invisible text that sets every pill as wide as 9,999 needs (WH-608): no height, no opacity. */
const isSizer = (node: Host) => StyleSheet.flatten(node.props.style)?.opacity === 0;
const sizers = () => textNodes(host(`grn-card-stock-${GRN}`), true).filter(isSizer);
/** The line hosts of the table, in order. */
// An open line's View button has its own id ("grn-line-dispatches-..."), which is not a line.
const lineHosts = () => within(host(`grn-lines-${GRN}`)).queryAllByTestId(/^grn-line-(?!dispatches-)/, { includeHiddenElements: true });
const iconCount = (node: Host) => node.queryAll((n) => typeof n.props.name === 'string').length;
/** Icons of the table that are in no row: a heading drawn as an icon would be one. */
const headingIconCount = () => iconCount(host(`grn-lines-${GRN}`)) - lineHosts().reduce((sum, line) => sum + iconCount(line), 0);
/** A heading word as the column width measures it: `footnote` semibold (WH-680). */
const headingWidth = (word: string, scale = 1) =>
  numberColumnWidth({ scale, numberWidth: (b: number) => Math.ceil(b * scale) }, 0, [], [word], typography.footnote.fontSize);
/** The table's heading words and its rows, cell by cell, with what each row says aloud. */
const table = () => {
  const gridTexts = textNodes(host(`grn-lines-${GRN}`), true).map(textOf);
  const lines = lineHosts();
  const rows = lines.map((line) => textNodes(line, true).map(textOf));
  // Whatever the grid writes before its rows would be a heading word.
  const rowTextCount = rows.reduce((sum, cells) => sum + cells.length, 0);
  return {
    header: gridTexts.slice(0, gridTexts.length - rowTextCount),
    rows,
    spoken: lines.map((line) => line.props.accessibilityLabel as string),
  };
};
/** Every host element below one, in order (nothing else in Testing Library lists style widths). */
const below = (node: Host): Host[] => node.children.flatMap((child) => (typeof child === 'string' ? [] : [child as Host, ...below(child as Host)]));

describe('GRN list card', () => {
  it('shows the total weight of 100 bags at 50 kg on the card, and says it aloud after the tag (WH-58)', async () => {
    await renderList([row('line-1', 'Potato', 100, 50, 80)]);

    const all = texts();
    expect(all).toContain('GRN RV15001');
    // The number left in its pill (no badge word, no STOCK), then the weight received (bags x kg each).
    expect(attributeStack()).toEqual(['80', '5,000 kg']);
    expect(attributeStack(false)).toEqual(['5,000 kg']);
    expect(all).toContain('5,000 kg');
    expect(allTexts().filter((text) => /kg|kilo/i.test(text))).toEqual(['5,000 kg']);
    expect(host(`grn-card-${GRN}`).props.accessibilityLabel).toBe(
      `GRN RV15001, Fictional Orchard, 1 Oct 2026, 1 item, 80 of ${nb('100 bags')}, Partial, 5,000 kg`
    );
  });

  it.each([[5, '5'], [80, '80'], [12345, '12,345']])('sizes the stock pill with an invisible 9,999 that screen readers skip, whatever the stock (%d)', async (stock, shown) => {
    await renderList([row('line-1', 'Potato', 100000, 50, stock)]);

    const [sizer, ...others] = sizers();
    expect(others).toEqual([]);
    expect(textOf(sizer)).toBe('9,999');
    expect(StyleSheet.flatten(sizer.props.style)).toMatchObject({ opacity: 0, height: 0 });
    expect(sizer.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(sizer.props.accessibilityElementsHidden).toBe(true);
    // The number the pill shows is the stock; neither the visible texts nor the card's spoken label carry the sizing number.
    expect(attributeStack()[0]).toBe(shown);
    expect(texts()).not.toContain('9,999');
    expect(host(`grn-card-${GRN}`).props.accessibilityLabel).not.toContain('9,999');
  });

  it('heads the columns with words, no icons, over the weight of one package (WH-680)', async () => {
    await renderList([row('line-1', 'Potato', 100, 50)]);
    expect(screen.queryByText('Kg each', { includeHiddenElements: true })).not.toBeOnTheScreen();

    await expand();

    const { header, rows, spoken } = table();
    expect(header).toEqual(['Item', 'Received', 'Kg each', 'Stock']);
    // No icon stands for a heading: the only icons left are the rows' own.
    expect(headingIconCount()).toBe(0);
    for (const word of header) {
      const heading = within(host(`grn-lines-${GRN}`)).getByText(word);
      expect(heading).toHaveStyle({ ...typography.footnote, fontWeight: '600', color: getTokens('orange', 'light').table.headerText });
      expect(heading.props.numberOfLines).toBe(1);
      if (word !== 'Item') expect(heading).toHaveStyle({ textAlign: 'right' });
    }
    expect(rows).toEqual([['Potato', '100', '50', '100']]);
    expect(spoken).toEqual(['Potato, 100 bags, 50 kg each, 100 in stock, In stock']);
    // With the table open the card keeps its total; the only other text that names kilograms is the heading.
    expect(attributeStack()).toEqual(['100', '5,000 kg']);
    expect(allTexts().filter((text) => /kg|kilo/i.test(text))).toEqual(['5,000 kg', 'Kg each']);
  });

  it('shows a dash, and says no weight, for a lot saved without one', async () => {
    await renderList([
      row('line-1', 'Potato', 100, 50),
      row('line-2', 'Onion', 40, 0),
      row('line-3', 'Garlic', 10, null),
    ]);

    await expand();

    const { rows, spoken } = table();
    expect(rows).toEqual([
      ['Potato', '100', '50', '100'],
      ['Onion', '40', '—', '40'],
      ['Garlic', '10', '—', '10'],
    ]);
    expect(spoken).toEqual([
      'Potato, 100 bags, 50 kg each, 100 in stock, In stock',
      'Onion, 40 bags, 40 in stock, In stock',
      'Garlic, 10 bags, 10 in stock, In stock',
    ]);
  });

  it('says "દરેકના kg" and "દરેક ૫૦ કિલો" in Gujarati', async () => {
    setLanguage('gu');
    await renderList([row('line-1', 'Potato', 100, 50)]);

    await expand();

    const { header, rows, spoken } = table();
    expect(header).toEqual(['આઇટમ', 'આવક', 'દરેકના kg', 'સ્ટોક']);
    expect(rows[0][2]).toBe('૫૦');
    expect(spoken[0]).toContain('દરેક ૫૦ કિલો');
  });
});

describe('GRN list table at large text', () => {
  // At 2.0 on 392 dp, Bags (96) and Stock (104) would leave the item 100 dp, under the 150 dp (5 em) it keeps:
  // Bags moves under the item as well (style guide 13.7), leaving Item | Stock.
  it('moves "Kg each" and the bags under the item at font scale 2, leaving Item and Stock', async () => {
    mockFontScale = 2;
    await renderList([row('line-1', 'Potato', 100, 50)]);

    await expand();

    const { header, rows } = table();
    expect(header).toEqual(['Item', 'Stock']);
    expect(rows).toEqual([['Potato', nb('50 kg each'), nb('100 bags'), '100']]);
  });

  it('keeps 9,999 bags whole on one line at font scale 1.3, and names a line that is not in stock', async () => {
    // Columns are as wide as their words (WH-680): at 1.3 on 392 dp "Kg each" moves under the item.
    mockFontScale = 1.3;
    await renderList([row('line-1', 'Potato', 9999, 50, 0)]);

    await expand();

    const grid = host(`grn-lines-${GRN}`);
    const figures = textNodes(grid, true).filter((node) => textOf(node) === '9,999');
    expect(figures).toHaveLength(1);
    expect(figures[0].props.numberOfLines).toBe(1);
    // The status is a word under the item, never a figure cut with "…".
    expect(table().header).toEqual(['Item', 'Received', 'Stock']);
    expect(table().rows[0]).toEqual(['Potato', nb('50 kg each'), 'Fully dispatched', '9,999', '0']);
    // WH-518: the line's status tag is hidden from screen readers and spoken in the line row's label.
    expect(within(grid).queryByText('Fully dispatched')).not.toBeOnTheScreen();
    const statusText = within(grid).getByText('Fully dispatched', { includeHiddenElements: true });
    expect(statusText.parent?.parent).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(statusText.parent?.parent).toHaveProp('accessibilityElementsHidden', true);
    expect(table().spoken[0]).toContain('Fully dispatched');
  });
});

/** The widths of the figure columns drawn in the first row, and the width left for the item. */
const drawn = (width: number) => {
  const widths = below(lineHosts()[0])
    .filter((node) => typeof StyleSheet.flatten(node.props.style)?.width === 'number')
    // The chevron's place is inside the item column (WH-624: every line of a sent GRN has a chevron).
    .filter((node) => StyleSheet.flatten(node.props.style).width !== iconSize.sm)
    .map((node) => StyleSheet.flatten(node.props.style).width as number);
  return { widths, item: nestedRowWidth({ width }) - widths.reduce((sum, w) => sum + w, 0) - widths.length * space.sm };
};

describe('GRN list table: the item column keeps its room', () => {
  for (const width of [360, 392]) {
    for (const scale of [1, 1.3, 1.5, 2]) {
      for (const qty of [100, 9999]) {
        it(`${width} dp, font scale ${scale}, ${qty} bags: at least 5 em for the item, or no column beside it`, async () => {
          mockWidth = width;
          mockFontScale = scale;
          await renderList([row('line-1', 'Potato', qty, 50)]);
          await expand();
          const { header } = table();
          const { widths, item } = drawn(width);
          if (widths.length > 0) expect(item).toBeGreaterThanOrEqual(FIRST_COLUMN_EM * (typography.subhead.fontSize ?? 15) * scale);

          // The same layout, worked out here from the sizing functions.
          const layout = { scale, numberWidth: (b: number) => Math.ceil(b * scale) };
          const figure = qty === 9999 ? '9,999' : String(qty);
          // No floors (WH-680): each number column is its figures or its heading word, whichever is wider.
          const bagsW = Math.max(numberColumnWidth(layout, 0, [figure]), headingWidth('Received', scale)) + space.xs;
          const kgW = Math.max(numberColumnWidth(layout, 0, ['50']), headingWidth('Kg each', scale)) + space.xs;
          const stockW = Math.max(numberColumnWidth(layout, 0, [figure]), headingWidth('Stock', scale)) + space.xs;
          const nested = nestedRowWidth({ width });
          const kgUnder = scale >= 1.5 || crowded(nested, [bagsW, kgW, stockW], 0, scale);
          const bagsUnder = kgUnder && crowded(nested, [bagsW, stockW], 0, scale);
          const stockUnder = bagsUnder && lastColumnAlone(nested, stockW, scale);
          expect(header).toEqual(['Item', ...(bagsUnder ? [] : ['Received']),...(kgUnder ? [] : ['Kg each']), 'Stock']);
          // Drawn `space.xs` wider than the estimate (included in bagsW etc.), so a figure is never cut.
          expect(widths).toEqual([...(bagsUnder ? [] : [bagsW]), ...(kgUnder ? [] : [kgW]), ...(stockUnder ? [] : [stockW])]);
        });
      }
    }
  }

  it('keeps all four columns for ordinary data at font scale 1 on 392 dp', async () => {
    await renderList([row('line-1', 'Potato', 100, 50)]);
    await expand();
    expect(table().header).toEqual(['Item', 'Received', 'Kg each', 'Stock']);
  });

  it('puts the stock on its own line under the item when it would still crowd it (99,99,999 bags at 2.0 on 360 dp)', async () => {
    mockWidth = 360;
    mockFontScale = 2;
    await renderList([row('line-1', 'Potato', 9999999, 50)]);
    await expand();
    const { header, rows } = table();
    expect(header).toEqual(['Item', 'Stock']);
    expect(drawn(360).widths).toEqual([]);
    expect(rows).toEqual([['Potato', nb('50 kg each'), nb('99,99,999 bags'), '99,99,999']]);
  });

  it.each([
    ['en', ['Received', 'Kg each', 'Stock'], ['100', '50', '100']],
    ['gu', ['આવક', 'દરેકના kg', 'સ્ટોક'], ['૧૦૦', '૫૦', '૧૦૦']],
  ] as const)('gives each number column the wider of its figures and its heading word, with no floor, in %s (WH-680)', async (language, words, figures) => {
    setLanguage(language);
    await renderList([row('line-1', 'Potato', 100, 50)]);
    await expand();
    expect(table().header.slice(1)).toEqual([...words]);
    const layout = { scale: 1, numberWidth: (b: number) => Math.ceil(b) };
    const expected = words.map((word, i) => Math.max(numberColumnWidth(layout, 0, [figures[i]!]), headingWidth(word)) + space.xs);
    // Exactly figures or word: no floor under it, and the Gujarati "Kg each" word may be wider than the old 72 dp.
    expect(drawn(392).widths).toEqual(expected);
    expect(drawn(392).widths[1]).toBe(headingWidth(words[1]) + space.xs);
  });
});

describe('GRN card figures, marks and stock text (phone run GL, 2026-10-18)', () => {
  const MARK = 'BL/STRETCH-LOT-0004/LONG-PACKAGE-MARK-FOR-WRAP-TEST/ABCDEFG1234';
  const withMark = () => ({ ...row('line-1', 'Saffron', 21, 1, 21), package_mark: MARK }) as unknown as ReturnType<typeof row>;

  it('draws the figures without adjustsFontSizeToFit (Android auto-size drew them tiny)', async () => {
    await renderList([withMark(), row('line-2', 'Potato', 9999, 50, 9999)]);
    await expand();
    const grid = host(`grn-lines-${GRN}`);
    const figures = textNodes(grid, true).filter((node) => ['21', '1', '9,999', '50'].includes(textOf(node)));
    expect(figures.length).toBeGreaterThanOrEqual(6);
    for (const figure of figures) {
      expect(figure.props.numberOfLines).toBe(1);
      expect(figure.props.adjustsFontSizeToFit).toBeUndefined();
    }
  });

  it('draws every figure Text of the stacked line, under the item as well, without adjustsFontSizeToFit (R6-8)', async () => {
    mockWidth = 360;
    mockFontScale = 2;
    await renderList([row('line-1', 'Potato', 9999999, 50, 9999999)]);
    await expand();
    const grid = host(`grn-lines-${GRN}`);
    const figures = textNodes(grid, true).filter((node) => textOf(node).startsWith('99,99,999'));
    // The bags under the item ("99,99,999 bags") and the stock ("99,99,999").
    expect(figures.map(textOf)).toEqual([nb('99,99,999 bags'), '99,99,999']);
    for (const figure of figures) {
      expect(figure.props.numberOfLines).toBe(1);
      expect(figure.props.adjustsFontSizeToFit).toBeUndefined();
    }
  });

  // WH-624 rework 2: the mark is in the line's details, where nothing is cut.
  it('keeps a 60-character mark off the closed line, shows it uncut when the line opens, and says it aloud', async () => {
    expect(MARK.length).toBeGreaterThanOrEqual(60);
    await renderList([withMark()]);
    await expand();
    expect(within(host(`grn-lines-${GRN}`)).queryByText(MARK, { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(table().spoken[0]).toContain(MARK);

    await userEvent.press(screen.getByText('Saffron'));

    const mark = within(host(`grn-lines-${GRN}`)).getByText(MARK, { includeHiddenElements: true });
    expect(mark.props.numberOfLines).toBeUndefined();
    expect(mark.props.ellipsizeMode).toBeUndefined();
  });

  it('keeps "9,999 bags" together in the spoken stock text: a wrap falls after "of", and the card shows the number left', async () => {
    await renderList([row('line-1', 'Potato', 9999, 50, 2621)]);
    const stock = host(`grn-card-${GRN}`).props.accessibilityLabel as string;
    expect(attributeStack().slice(0, 1)).toEqual(['2,621']);
    expect(attributeStack()).not.toContain('STOCK');
    expect(stock).toContain(`2,621 of 9,999\u00a0bags`);
    expect(stock).toContain('9,999\u00a0bags');
  });
});

// WH-680 (Design, 2026-12-21): a heading may be up to 1 dp wider than its column (the heading is then shrunk by about 2%,
// which is not seen and cuts nothing); more than that is a fault in the width.
// The widths are of the fonts themselves, not of the app's estimate: each word's width in em, measured with HarfBuzz from
// Android's Roboto at weight 600 (Latin) and Noto Sans Gujarati Bold (Gujarati), the heading being `footnote` semibold.
const HEADING_EM: Record<string, number> = {
  Received: 4.172,
  'Kg each': 3.717,
  Stock: 2.601,
  'આવક': 2.394,
  'દરેકના kg': 3.84,
  'સ્ટોક': 1.815,
};

describe('the number columns of an open card hold their heading words (WH-680)', () => {
  for (const language of ['en', 'gu'] as const) {
    for (const width of [360, 392]) {
      // 2 is the largest text size: the columns that still stand beside the item there are checked too.
      for (const scale of [1, 1.3, 2]) {
        it(`in ${language} on ${width} dp at text size ${scale}`, async () => {
          setLanguage(language);
          mockWidth = width;
          mockFontScale = scale;
          // One-figure numbers, so the word and not the figure decides the width.
          await renderList([row('line-1', 'Potato', 5, 9)]);
          await expand();

          const words = table().header.slice(1);
          const { widths } = drawn(width);
          expect(widths.length).toBeGreaterThan(0);
          widths.forEach((drawnWidth, column) => {
            const word = words[column]!;
            const needs = Math.ceil(HEADING_EM[word]! * typography.footnote.fontSize! * scale * 10) / 10;
            // A failure names the word and how many dp it is past the allowed 1 dp.
            expect({ word, past: Math.max(0, needs - drawnWidth - 1) }).toEqual({ word, past: 0 });
          });
        });
      }
    }
  }
});
