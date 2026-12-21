/**
 * Renders the dispatch object cells in all four themes (brand × mode): surfaces
 * come from tokens, the status colours the box and the pill, a Pending card carries a tag with a word, and the
 * only brand fill is the count badge in the toggle (WH-609).
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { BRANDS, getTokens, type Mode } from '@/theme/tokens';
import { setLanguage, t as translate } from '@/i18n';
import { formatCardDate, formatWeight } from '@/utils/formatters';
import { MemoizedDispatchItem } from '@/components/list-items/MemoizedDispatchItem';
import { RecentDispatchedOrderCard } from '@/components/list-items/RecentDispatchedOrderCard';
import { UnsentFootnote } from '@/features/unsent/UnsentMarkers';
import * as unsentOverlay from '@/features/phone-copy/unsentOverlay';
import type { Dispatch } from '@/services/dispatch-service';
import type { RecentDispatchedOrder } from '@/types/dispatch.types';

let mockState = { theme: { preference: 'light', brand: 'orange' } };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
// A 392 dp phone at font scale 1 unless a test sets another (the default mock is a scale 2 window, which stacks the tables).
let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 392, height: 780, scale: 3, fontScale: mockFontScale }),
}));

afterEach(() => {
  setLanguage('en');
  mockFontScale = 1;
});

const MODES: Mode[] = ['light', 'dark'];
const THEMES = BRANDS.flatMap(brand => MODES.map(mode => [brand, mode] as const));

async function renderIn(brand: string, mode: Mode, element: React.ReactElement) {
  mockState = { theme: { preference: mode, brand } };
  return render(element);
}

/** The style of every drawn host element (surfaces have no role or text to query by). */
function hostStyles() {
  return screen.container.queryAll(() => true).map(node => StyleSheet.flatten(node.props.style) ?? {});
}

/** The text a Text node draws, without the invisible mark where the GRN cell may break. */
const ZERO_WIDTH_SPACE = '​';
const shown = (node: { props: Record<string, any> }) => [].concat(node.props.children).join('').split(ZERO_WIDTH_SPACE).join('');

/** Background colours of every drawn element outside the toggle: the count badge in the toggle is the one brand fill the card may have (WH-609). */
function bgsOutsideToggle() {
  const inToggle = new Set<unknown>(screen.getByTestId('dispatch-card-toggle-d1').queryAll(() => true));
  return screen.container
    .queryAll(() => true)
    .filter(node => !inToggle.has(node))
    .map(node => StyleSheet.flatten(node.props.style)?.backgroundColor);
}

/** The toggle's words and its count badge (the badge is hidden from a screen reader, so hidden elements are included). */
const toggleParts = () =>
  within(screen.getByTestId('dispatch-card-toggle-d1')).queryAllByText(/[\s\S]*/, { includeHiddenElements: true }).map(shown);

/** The card's box icon (hidden from screen readers, no text: found by the icon's name). */
const boxIcon = (name: string) => screen.container.queryAll(node => node.props.name === name);
/** The pill around the drawn total. */
const pillOf = (value: string) => screen.getByText(value, { includeHiddenElements: true }).parent!;
/** The 3 dp dots of the date line. */
const dots = () => hostStyles().filter(style => style.width === 3 && style.height === 3);

const textNodes = () => screen.queryAllByText(/[\s\S]*/, { includeHiddenElements: true });
const texts = (): string[] => textNodes().map(shown);

const dispatch = {
  dispatch_id: 'd1',
  disp_no: '42',
  disp_date: '2026-10-09',
  customer_name: 'Patel Traders',
  total_qty: 120,
  // Still sent by the backend; the card no longer shows a total weight.
  total_weight: 6000,
  total_items: 2,
  registration: 'GJ01AB1234',
  items: [
    { grn_item_id: 'g1', item_name: 'Potatoes', rack: 'B-14', package_mark: 'PM', weight: 50, gr_no: '311', grn_qty: 200, disp_qty: 100 },
  ],
} as unknown as Dispatch;

const recent: RecentDispatchedOrder = {
  dispatch_id: 'd2',
  disp_no: '43',
  disp_date: '2026-10-09',
  customer_id: 'c1',
  customer_name: 'Patel Traders',
  order_id: 'o1',
  order_no: '1042',
  item_count: 1,
  total_qty: 1,
  registration: null,
  created_by_name: 'Asha',
  items: [],
} as RecentDispatchedOrder;

describe.each(THEMES)('%s %s', (brand, mode) => {
  const t = getTokens(brand, mode);

  it('renders MemoizedDispatchItem as a token object cell without a Complete pill', async () => {
    await renderIn(brand, mode, <MemoizedDispatchItem dispatch={dispatch} onPress={jest.fn()} />);
    const bgs = hostStyles().map(s => s.backgroundColor);
    expect(bgs).toContain(t.surface.card);
    // The count badge is the only brand fill, and it sits in the toggle.
    expect(bgs.filter(bg => bg === t.brand.fill)).toHaveLength(1);
    expect(bgsOutsideToggle()).not.toContain(t.brand.fill);
    expect(texts()).toEqual(expect.arrayContaining(['Dispatch 42', '120', '5,000 kg']));
    expect(texts()).not.toContain('Complete');
    expect(texts()).not.toContain('120 bags');

    // Box and pill in the Complete colours, the box with a tick.
    const [icon] = boxIcon('check-circle');
    expect(icon.props.color).toBe(t.status.positive.element);
    expect(icon.parent).toHaveStyle({ backgroundColor: t.status.positive.background, borderColor: t.status.positive.border, width: 40, height: 40 });
    expect(icon.parent).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(boxIcon('alert')).toHaveLength(0);
    expect(pillOf('120')).toHaveStyle({ backgroundColor: t.status.positive.background, borderColor: t.status.positive.border });
    expect(screen.getByText('120', { includeHiddenElements: true })).toHaveStyle({ color: t.status.positive.text });
  });

  it('renders MemoizedDispatchItem non-positive status pill (Pending) with token colours', async () => {
    await renderIn(brand, mode, <MemoizedDispatchItem dispatch={{ ...dispatch, total_qty: 0 } as unknown as Dispatch} onPress={jest.fn()} />);
    const bgs = hostStyles().map(s => s.backgroundColor);
    expect(bgs).toContain(t.surface.card);
    expect(bgs).toContain(t.status.critical.background);
    expect(bgs).not.toContain(t.status.positive.background);
    expect(bgs.filter(bg => bg === t.brand.fill)).toHaveLength(1);
    expect(bgsOutsideToggle()).not.toContain(t.brand.fill);
    expect(texts()).toEqual(expect.arrayContaining(['Dispatch 42', 'Pending', '0']));

    // The box's warning sign (the tag has the same sign, smaller, in its own view).
    const icon = boxIcon('alert').find(node => StyleSheet.flatten(node.parent!.props.style)?.width === 40)!;
    expect(icon.props.color).toBe(t.status.critical.element);
    expect(icon.parent).toHaveStyle({ backgroundColor: t.status.critical.background, borderColor: t.status.critical.border });
    expect(boxIcon('check-circle')).toHaveLength(0);
    expect(pillOf('0')).toHaveStyle({ backgroundColor: t.status.critical.background, borderColor: t.status.critical.border });
    expect(screen.getByText('0', { includeHiddenElements: true })).toHaveStyle({ color: t.status.critical.text });
  });

  it('renders RecentDispatchedOrderCard as a token object cell with a status word', async () => {
    await renderIn(brand, mode, <RecentDispatchedOrderCard dispatch={recent} onPress={jest.fn()} />);
    const bgs = hostStyles().map(s => s.backgroundColor);
    expect(bgs).toContain(t.surface.card);
    expect(bgs).not.toContain(t.brand.fill);
    expect(texts()).toEqual(expect.arrayContaining(['Dispatch 43', 'Dispatched', '1 bag', 'Order 1042']));
  });
});

const draw = (element: React.ReactElement) => renderIn('orange', 'light', element);

// M9-9: the memo comparators looked at the totals only, so a card kept its old
// lines after a refetch that changed lines without changing a total.
describe('a refetched dispatch whose lines changed is drawn again', () => {
  const allText = () => texts().join(' | ');

  it('dispatch card: a line swapped for another of the same quantity and weight', async () => {
    const onPress = jest.fn();
    const words = undefined as never;
    const element = (value: Dispatch) => <MemoizedDispatchItem dispatch={value} onPress={onPress} expanded words={words} />;
    await draw(element(dispatch));
    await userEvent.press(screen.getByRole('button', { name: 'Show more' }));
    expect(allText()).toContain('B-14');

    const edited = { ...dispatch, items: [{ ...(dispatch.items as any[])[0], rack: 'C-02' }] } as unknown as Dispatch;
    await screen.rerender(element(edited));
    expect(allText()).toContain('C-02');
    expect(allText()).not.toContain('B-14');
  });

  it('recent order card: the name of who made it', async () => {
    const onPress = jest.fn();
    const element = (value: RecentDispatchedOrder) => <RecentDispatchedOrderCard dispatch={value} onPress={onPress} />;
    await draw(element(recent));
    expect(screen.getByText('Asha')).toBeOnTheScreen();
    expect(allText()).toContain('Asha');
    await screen.rerender(element({ ...recent, created_by_name: 'Meera' }));
    expect(allText()).toContain('Meera');
  });
});

/** Every spoken label on the screen (the labels the cards give their rows). */
const labels = () => screen.queryAllByLabelText(/[\s\S]*/, { includeHiddenElements: true }).map(node => node.props.accessibilityLabel as string);
const line = { grn_item_id: 'g1', item_name: 'Potatoes', rack: 'B-14', package_mark: 'PM', weight: 50, gr_no: '311', grn_qty: 200, disp_qty: 5 };
/** 5 bags of 50 kg: the total the card used to print was 250 kg. */
const fiveBags = (over: Partial<Omit<typeof line, 'weight' | 'rack'>> & { weight?: number | null; rack?: string | null } = {}) =>
  ({ ...dispatch, total_qty: 5, total_weight: 250, total_items: 1, items: [{ ...line, ...over }] }) as unknown as Dispatch;
const recentFiveBags = (over: { item_name?: string; weight?: number | null; rack?: string | null } = {}) =>
  ({ ...recent, total_qty: 5, items: [{ item_name: 'Potatoes', disp_qty: 5, rack: 'B-14', package_mark: 'PM', gr_no: '311', weight: 50, ...over }] }) as RecentDispatchedOrder;
const open = (value: Dispatch) => draw(<MemoizedDispatchItem dispatch={value} onPress={jest.fn()} expanded />);
/** Press the card's toggle (the one control that is closed) to open its lines. */
const openToggle = () => userEvent.press(screen.getByRole('button', { expanded: false }));
const openRecent = async (value: RecentDispatchedOrder) => {
  await draw(<RecentDispatchedOrderCard dispatch={value} onPress={jest.fn()} />);
  await openToggle();
};
/** The spoken names of the lines table's icon headings, in column order. */
const headings = () =>
  screen.container
    .queryAll(node => /-heading-/.test(String(node.props.testID ?? '')))
    .map(node => node.props.accessibilityLabel as string);
/** The one Text that draws exactly this value. */
const textNode = (value: string) => {
  const found = textNodes().filter(node => shown(node) === value);
  expect(found).toHaveLength(1);
  return found[0];
};

// Phone review 2026-10-14 (UX-06). A lot stores one weight, the weight of one bag.
// The card printed "250 kg" under "5 bags" (a total) and headed the table column
// "Kg" over 50 (one bag). The owner's decision: no total weight anywhere, and a
// weight of one bag says "each".
describe('weights on the dispatch cards', () => {
  it('dispatch card, closed: "5" in the pill over "250 kg", spoken "5 bags" and "250 kg"', async () => {
    await draw(<MemoizedDispatchItem dispatch={fiveBags()} onPress={jest.fn()} />);

    expect(screen.queryByText('5 bags', { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(texts()).toContain('5');
    expect(texts()).toContain('250 kg');
    // Pill and weight are silent: the card's own label says both, with the unit.
    expect(screen.queryByText('250 kg')).not.toBeOnTheScreen();
    expect(screen.queryByText('5')).not.toBeOnTheScreen();
    const spoken = labels().find(label => label.startsWith('Dispatch 42'))!;
    expect(spoken).toContain(', 5 bags, 250 kg, ');
  });

  it('dispatch card, open: the column is headed "Kg each" over 50, and the line is read "50 kg each"', async () => {
    await open(fiveBags());

    // The headings are icons; the words are their spoken names (Rework 11).
    expect(headings()).toContain('Kg each');
    expect(headings()).not.toContain('Kg');
    expect(texts()).toEqual(expect.arrayContaining(['50', '311', '-', '200', '5']));
    // "250 kg" is the card's total, above the table; the table itself shows one bag's weight.
    expect(within(screen.getByTestId('dispatch-lines-d1')).queryByText('250 kg', { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(labels()).toContain('Potatoes, PM, rack B-14, 50 kg each, GRN 311, 5 dispatched');
  });

  it('recent dispatch card, open: the same heading, number and reading', async () => {
    await openRecent(recentFiveBags());

    expect(headings()).toContain('Kg each');
    expect(headings()).not.toContain('Kg');
    expect(texts()).toEqual(expect.arrayContaining(['50', '311', '5']));
    expect(labels()).toContain('Potatoes, PM, rack B-14, 50 kg each, GRN 311, 5 dispatched');
  });

  it.each([[0], [null]])('a line whose lot has no weight (%s) shows a dash, not 0, and is read without a weight', async (weight) => {
    await open(fiveBags({ weight }));
    expect(headings()).toContain('Kg each');
    expect(texts()).toContain('—');
    expect(texts()).not.toContain('0');
    expect(labels()).toContain('Potatoes, PM, rack B-14, GRN 311, 5 dispatched');
    // Apart from the "Kg each" column heading, nothing said has a weight.
    expect(labels().filter(label => label !== 'Kg each').some(label => /kg/i.test(label))).toBe(false);
    await screen.unmount();

    await open(fiveBags({ weight, rack: null }));
    expect(labels()).toContain('Potatoes, PM, GRN 311, 5 dispatched');
    await screen.unmount();

    await openRecent(recentFiveBags({ weight }));
    expect(headings()).toContain('Kg each');
    expect(texts()).toContain('—');
    expect(texts()).not.toContain('0');
    expect(labels()).toContain('Potatoes, PM, rack B-14, GRN 311, 5 dispatched');
    await screen.unmount();

    await openRecent(recentFiveBags({ weight, rack: null }));
    expect(labels()).toContain('Potatoes, PM, GRN 311, 5 dispatched');
  });

  it('in Gujarati: "દરેકના kg" over ૫૦, read as દરેક ૫૦ કિલો, and without a weight read without one', async () => {
    setLanguage('gu');
    await open(fiveBags());
    expect(headings()).toContain('દરેકના kg');
    expect(texts()).toContain('૫૦');
    expect(labels()).toContain('Potatoes, PM, રેક B-14, દરેક ૫૦ કિલો, આવક પાવતી 311, ૫ નંગ જાવક');
    await screen.unmount();

    await open(fiveBags({ weight: null }));
    expect(labels()).toContain('Potatoes, PM, રેક B-14, આવક પાવતી 311, ૫ નંગ જાવક');
    await screen.unmount();

    await open(fiveBags({ weight: null, rack: null }));
    expect(labels()).toContain('Potatoes, PM, આવક પાવતી 311, ૫ નંગ જાવક');
  });

  it('the recent card opens the GRN of a line that has a GRN id, and shows plain text for one that has none', async () => {
    // WH-626: by the View button of the open line, with the GRN, the line's id (the recent orders send none) and the dispatch.
    const onViewGRN = jest.fn();
    const withId = { ...recentFiveBags(), items: [{ ...recentFiveBags().items[0], grn_id: 'grn-9', grn_qty: 200 }] } as RecentDispatchedOrder;
    await draw(<RecentDispatchedOrderCard dispatch={withId} onPress={jest.fn()} onViewGRN={onViewGRN} />);
    await openToggle();
    expect(texts()).toEqual(expect.arrayContaining(['311', '-', '200']));
    await userEvent.press(screen.getByTestId(/^dispatch-line-toggle-/));
    // The button is hidden from a screen reader on purpose (the row offers the action): it is found by test id.
    await userEvent.press(screen.getByTestId(/^dispatch-line-view-d2-/, { includeHiddenElements: true }));
    expect(onViewGRN).toHaveBeenCalledTimes(1);
    expect(onViewGRN.mock.calls[0]).toEqual(['grn-9', undefined, 'd2']);
    await screen.unmount();

    await draw(<RecentDispatchedOrderCard dispatch={recentFiveBags()} onPress={jest.fn()} onViewGRN={onViewGRN} />);
    await openToggle();
    await userEvent.press(screen.getByTestId(/^dispatch-line-toggle-/));
    expect(screen.getByTestId(/^dispatch-line-sub-/)).toBeOnTheScreen();
    expect(screen.queryAllByTestId(/^dispatch-line-view-/, { includeHiddenElements: true })).toHaveLength(0);
  });

  it('the recent card draws the same lines table as the dispatch card', async () => {
    await openRecent(recentFiveBags());
    expect(screen.getByTestId('recent-dispatch-lines-d2')).toBeOnTheScreen();
    // Without a received quantity the recent card's column is still headed the same (Rework 11).
    expect(headings()).toEqual(['GRN/Received', 'Item', 'Kg each', 'Bags']);
  });

  // WH-609 Rework 9: every line is one row, so a long name is cut; the row still says it in full.
  it('dispatch card, open: the item name takes one line, and the line is one element that says it in full', async () => {
    const name = 'Fictional long-grain basmati rice';
    await open(fiveBags({ item_name: name }));

    expect(textNode(name)).toHaveProp('numberOfLines', 1);

    const row = screen.getByLabelText(new RegExp(`^${name}`));
    expect(row).toHaveProp('accessible', true);
    expect(row).toHaveProp('testID', expect.stringMatching(/^d1-item-g1-0$/));
    // The weight and the quantity stay on one line each. Looked for in the row: the card's pill also draws "5".
    for (const value of ['50', '5']) {
      expect(within(row).getByText(value)).toHaveProp('numberOfLines', 1);
    }
  });
});

// Phone review 2026-10-14, plan C step 13: the rack beside the name squeezed it. Since WH-609 the item cell
// holds the name alone, and the rack and mark are icon and value pairs under the line, opened from the name.
describe('the item cell of the dispatch cards', () => {
  const name = 'Fictional long-grain basmati rice';
  const cards = [
    ['dispatch card', (over: { rack?: string | null } = {}) => open(fiveBags({ item_name: name, ...over }))],
    ['recent dispatch card', (over: { rack?: string | null } = {}) => openRecent(recentFiveBags({ item_name: name, ...over }))],
  ] as const;

  const toggle = () => screen.getByTestId(/^dispatch-line-toggle-/);
  const sub = () => screen.queryByTestId(/^dispatch-line-sub-/);
  const textsOf = (node: ReturnType<typeof screen.getByTestId>) => within(node).queryAllByText(/[\s\S]*/, { includeHiddenElements: true }).map(shown);

  it.each(cards)('%s: the item cell holds the name alone, and the rack and mark open under the line', async (_card, openCard) => {
    await openCard();

    expect(textsOf(toggle())).toEqual([name]);
    expect(sub()).not.toBeOnTheScreen();
    expect(texts()).not.toContain('PM');
    expect(texts()).not.toContain('B-14');
    await userEvent.press(toggle());
    expect(textsOf(sub()!)).toEqual(['B-14', 'PM']);
    // Nothing in the details is cut, and they are the shared secondary text (footnote, 13).
    for (const value of ['B-14', 'PM']) {
      expect(textNode(value).props.numberOfLines).toBeUndefined();
      expect(textNode(value)).toHaveStyle({ fontSize: 13 });
    }
    // What the row says is unchanged.
    expect(labels()).toContain(`${name}, PM, rack B-14, 50 kg each, GRN 311, 5 dispatched`);
  });

  it.each(cards)('%s: a lot with no rack has no rack line', async (_card, openCard) => {
    for (const rack of [null, '']) {
      await openCard({ rack });
      await userEvent.press(toggle());
      expect(textsOf(sub()!)).toEqual(['PM']);
      expect(screen.queryByTestId(/^dispatch-line-rack-/)).not.toBeOnTheScreen();
      expect(labels()).toContain(`${name}, PM, 50 kg each, GRN 311, 5 dispatched`);
      if (rack === null) await screen.unmount();
    }
  });

  it('dispatch card: the table is the shared nested DataTable, one row per line, each read as one element', async () => {
    await open(fiveBags({ item_name: name }));
    expect(screen.getByTestId('dispatch-lines-d1')).toBeOnTheScreen();
    const row = screen.getByTestId('d1-item-g1-0');
    expect(row).toHaveProp('accessible', true);
  });

  it('dispatch card: the GRN number and the received number are each one figure on one line', async () => {
    await open(fiveBags());
    expect(textNode('311')).toHaveProp('numberOfLines', 1);
    expect(textNode('200')).toHaveProp('numberOfLines', 1);
  });
});

describe('WH-518: dispatch and recent dispatch tags and unsent footnote are hidden from screen readers and spoken in the card label', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  it('MemoizedDispatchItem hides Imported tag and unsent footnote from screen readers, with no Complete tag', async () => {
    const baseOverlay = unsentOverlay.getUnsentOverlay();
    jest.spyOn(unsentOverlay, 'getUnsentOverlay').mockReturnValue({
      ...baseOverlay,
      marker: (kind, id) => (kind === 'dispatch' && id === 'd1' ? 'notSent' : null),
    });

    await draw(<MemoizedDispatchItem dispatch={{ ...dispatch, imported: true } as Dispatch} onPress={jest.fn()} />);

    expect(screen.queryByText('Complete', { includeHiddenElements: true })).toBeNull();
    for (const tagText of ['Imported', 'Not sent yet']) {
      expect(screen.queryByText(tagText)).not.toBeOnTheScreen();
      expect(screen.getByText(tagText, { includeHiddenElements: true })).toBeOnTheScreen();
    }

    const importedText = screen.getByText('Imported', { includeHiddenElements: true });
    const tagsWrapper = importedText.parent?.parent;
    expect(tagsWrapper).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(tagsWrapper).toHaveProp('accessibilityElementsHidden', true);

    const footnote = screen.getByTestId('dispatch-row-unsent-d1', { includeHiddenElements: true });
    expect(footnote).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(footnote).toHaveProp('accessibilityElementsHidden', true);
    expect(screen.queryByTestId('dispatch-row-unsent-d1')).not.toBeOnTheScreen();

    const cardLabel = screen.getByRole('button', { name: /Dispatch 42/ }).props.accessibilityLabel as string;
    expect(cardLabel).toContain('Imported');
    // The status is spoken (the colour that shows it is not read), once (WH-609).
    expect(cardLabel.split('Complete')).toHaveLength(2);
    expect(cardLabel.endsWith('Not sent yet')).toBe(true);
  });

  it('MemoizedDispatchItem hides Pending status tag from screen readers and speaks it in the card label', async () => {
    await draw(<MemoizedDispatchItem dispatch={{ ...dispatch, total_qty: 0, imported: false } as Dispatch} onPress={jest.fn()} />);
    expect(screen.queryByText('Pending')).toBeNull();
    const pendingText = screen.getByText('Pending', { includeHiddenElements: true });
    expect(pendingText).toBeOnTheScreen();
    const tagsWrapper = pendingText.parent?.parent;
    expect(tagsWrapper).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(tagsWrapper).toHaveProp('accessibilityElementsHidden', true);
    const cardLabel = screen.getByRole('button', { name: /Dispatch 42/ }).props.accessibilityLabel as string;
    expect(cardLabel.split('Pending')).toHaveLength(2);
  });

  it('MemoizedDispatchItem shows Imported then Pending on an imported Pending card', async () => {
    await draw(<MemoizedDispatchItem dispatch={{ ...dispatch, total_qty: 0, imported: true } as Dispatch} onPress={jest.fn()} />);
    expect(texts().filter(text => text === 'Imported' || text === 'Pending')).toEqual(['Imported', 'Pending']);
  });

  it('UnsentFootnote remains accessible when saidByRow is not set', async () => {
    await draw(<UnsentFootnote marker="notSent" testID="plain-unsent" />);
    const footnote = screen.getByTestId('plain-unsent');
    expect(footnote).toHaveProp('importantForAccessibility', 'auto');
    expect(footnote).toHaveProp('accessibilityElementsHidden', false);
    expect(screen.getByText('Not sent yet')).toBeOnTheScreen();
  });

  it('RecentDispatchedOrderCard hides Dispatched tag from screen readers and speaks it in the card label', async () => {
    await draw(<RecentDispatchedOrderCard dispatch={recent} onPress={jest.fn()} />);
    expect(screen.queryByText('Dispatched')).not.toBeOnTheScreen();
    const tagText = screen.getByText('Dispatched', { includeHiddenElements: true });
    expect(tagText.parent?.parent).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(tagText.parent?.parent).toHaveProp('accessibilityElementsHidden', true);
    expect(screen.getByRole('button', { name: /Dispatch 43/ }).props.accessibilityLabel).toContain('Dispatched');
  });
});

describe('WH-499: unified expand footers, lighter dispatch cards, showDate', () => {
  it('MemoizedDispatchItem uses "Show items" / "Hide items" in English and Gujarati', async () => {
    await draw(<MemoizedDispatchItem dispatch={dispatch} onPress={jest.fn()} expanded={false} onToggle={jest.fn()} />);
    expect(screen.getByText('Show items')).toBeOnTheScreen();
    expect(screen.queryByText('Show details', { includeHiddenElements: true })).toBeNull();

    await screen.rerender(<MemoizedDispatchItem dispatch={dispatch} onPress={jest.fn()} expanded onToggle={jest.fn()} />);
    expect(screen.getByText('Hide items')).toBeOnTheScreen();

    setLanguage('gu');
    await screen.rerender(<MemoizedDispatchItem dispatch={dispatch} onPress={jest.fn()} expanded={false} onToggle={jest.fn()} />);
    expect(screen.getByText('આઇટમ બતાવો')).toBeOnTheScreen();
    await screen.rerender(<MemoizedDispatchItem dispatch={dispatch} onPress={jest.fn()} expanded onToggle={jest.fn()} />);
    expect(screen.getByText('આઇટમ છુપાવો')).toBeOnTheScreen();
  });

  it('RecentDispatchedOrderCard uses "Show items" / "Hide items" in English and Gujarati', async () => {
    const withLine = recentFiveBags();
    await draw(<RecentDispatchedOrderCard dispatch={withLine} onPress={jest.fn()} />);
    expect(screen.getByText('Show items')).toBeOnTheScreen();
    await openToggle();
    expect(screen.getByText('Hide items')).toBeOnTheScreen();

    setLanguage('gu');
    await openRecent(withLine);
    expect(screen.getByText('આઇટમ છુપાવો')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { expanded: true }));
    expect(screen.getByText('આઇટમ બતાવો')).toBeOnTheScreen();
  });

  it('MemoizedDispatchItem keeps the item count off the date line (dot separator, toggle + badge), allows 2 lines for customer, and hides visible date when showDate={false}', async () => {
    await draw(<MemoizedDispatchItem dispatch={dispatch} onPress={jest.fn()} showDate={false} />);
    expect(screen.getByText('Patel Traders')).toHaveProp('numberOfLines', 2);
    expect(screen.getByText('GJ01AB1234')).toBeOnTheScreen();
    expect(dots()).toHaveLength(0);
    expect(screen.queryByText(' · ', { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByText('2 items', { includeHiddenElements: true })).toBeNull();
    expect(toggleParts()).toEqual(['Show items', '2']);
    expect(screen.queryByText('9 Oct 26', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByRole('button', { name: /Dispatch 42/ }).props.accessibilityLabel).toContain('9 Oct 2026');

    await screen.rerender(<MemoizedDispatchItem dispatch={dispatch} onPress={jest.fn()} showDate />);
    expect(screen.getByText('9 Oct 26')).toBeOnTheScreen();
    expect(dots()).toHaveLength(1);
    expect(screen.queryByText(' · ', { includeHiddenElements: true })).toBeNull();

    await screen.rerender(<MemoizedDispatchItem dispatch={{ ...dispatch, registration: null } as unknown as Dispatch} onPress={jest.fn()} showDate />);
    expect(screen.getByText('9 Oct 26')).toBeOnTheScreen();
    expect(dots()).toHaveLength(0);
    expect(screen.queryByText('2 items', { includeHiddenElements: true })).toBeNull();
  });
});

describe('WH-609: the item count is a badge beside the toggle chevron', () => {
  const toggle = () => screen.getByTestId('dispatch-card-toggle-d1');
  const badge = () => within(toggle()).getByText('2', { includeHiddenElements: true }).parent!;
  const withItems = (over: Partial<Dispatch> = {}) => ({ ...dispatch, ...over }) as unknown as Dispatch;
  const card = (value: Dispatch, expanded = false) => <MemoizedDispatchItem dispatch={value} onPress={jest.fn()} expanded={expanded} onToggle={jest.fn()} />;

  it('toggle shows "Show items" / "Hide items" with the count badge in both states', async () => {
    await draw(card(dispatch));
    expect(toggleParts()).toEqual(['Show items', '2']);
    await screen.rerender(card(dispatch, true));
    expect(toggleParts()).toEqual(['Hide items', '2']);
  });

  it('the badge shows the dispatch total_items, not the number of lines drawn', async () => {
    await draw(card(withItems({ total_items: 7 } as Partial<Dispatch>)));
    expect(toggleParts()).toEqual(['Show items', '7']);
  });

  it('the badge uses Gujarati digits in Gujarati', async () => {
    setLanguage('gu');
    await draw(card(dispatch));
    expect(toggleParts()).toEqual(['આઇટમ બતાવો', '૨']);
    await screen.rerender(card(dispatch, true));
    expect(toggleParts()).toEqual(['આઇટમ છુપાવો', '૨']);
  });

  it('the badge is hidden from screen readers while the toggle and the card still say the count', async () => {
    await draw(card(dispatch));
    expect(badge()).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(badge()).toHaveProp('accessibilityElementsHidden', true);
    expect(screen.queryByText('2')).not.toBeOnTheScreen();
    expect(toggle().props.accessibilityLabel).toContain('2 items');
    expect(screen.getByRole('button', { name: /Dispatch 42/ }).props.accessibilityLabel).toContain('2 items');
  });

  it('the date line has no row when there is no date and no vehicle', async () => {
    const rows = () => hostStyles().filter(style => style.flexDirection === 'row' && style.columnGap !== undefined);
    await draw(card(dispatch));
    expect(rows()).toHaveLength(1);
    // Below large text the date and vehicle stay on one line (WH-648).
    expect(rows()[0].flexWrap).toBeUndefined();
    await screen.rerender(<MemoizedDispatchItem dispatch={withItems({ registration: null } as Partial<Dispatch>)} onPress={jest.fn()} showDate={false} />);
    expect(screen.queryByText('GJ01AB1234')).toBeNull();
    expect(screen.queryByText('2 items', { includeHiddenElements: true })).toBeNull();
    expect(rows()).toHaveLength(0);
    expect(toggleParts()).toEqual(['Show items', '2']);
  });
});

describe('WH-609: total weight, pill and large text of the dispatch card', () => {
  const card = (over: Record<string, unknown> = {}) => <MemoizedDispatchItem dispatch={{ ...dispatch, ...over } as unknown as Dispatch} onPress={jest.fn()} />;
  const linesOf = (...lines: Record<string, unknown>[]) => lines.map(over => ({ ...line, ...over }));
  const spoken = () => screen.getByRole('button', { name: /Dispatch 42/ }).props.accessibilityLabel as string;

  it('sums bags times the unrounded weight: 100 bags of 12.5 kg are "1,250 kg"', async () => {
    await draw(card({ total_qty: 100, items: linesOf({ weight: 12.5, disp_qty: 100 }) }));
    expect(texts()).toContain('1,250 kg');
    expect(spoken()).toContain('1,250 kg');
  });

  it('adds every line, leaving out a line without a tracked weight', async () => {
    await draw(card({ items: linesOf({ weight: 50, disp_qty: 2 }, { weight: 30, disp_qty: 3 }, { weight: 40, disp_qty: 1, track_weight: false }) }));
    expect(texts()).toContain('190 kg');
  });

  it.each([[0], [null]])('shows and says no weight when no line has one (%s)', async (weight) => {
    await draw(card({ items: linesOf({ weight }) }));
    expect(texts().some(text => /kg/i.test(text))).toBe(false);
    expect(spoken()).not.toMatch(/kg/i);
  });

  it.each([[1, '1'], [9999, '9,999']])('sizes the pill of %s for 9,999, so every pill is the same width', async (qty, drawn) => {
    await draw(card({ total_qty: qty }));
    const pill = screen.getAllByText(drawn, { includeHiddenElements: true })[0].parent!;
    const sizer = within(pill).getAllByText('9,999', { includeHiddenElements: true }).filter(node => StyleSheet.flatten(node.props.style)?.opacity === 0);
    expect(sizer).toHaveLength(1);
    expect(sizer[0]).toHaveStyle({ height: 0 });
  });

  it.each([[1, false], [1.3, false], [1.5, true], [2, true]])('at font scale %s the pill is under the main text: %s', async (scale, under) => {
    mockFontScale = scale;
    await draw(card());
    // The title and customer, the row they share with the pill, and the main block around both.
    const headText = screen.getByText('Dispatch 42').parent!;
    const headRow = headText.parent!;
    const main = headRow.parent!;
    const pillIn = (node: typeof main) => within(node).queryByText('120', { includeHiddenElements: true }) !== null;
    expect(pillIn(headText)).toBe(false);
    expect(pillIn(headRow)).toBe(!under);
    expect(pillIn(main)).toBe(true);
    // Stacked, the pill comes after the date and vehicle; beside the title, before them.
    expect(texts().indexOf('120') > texts().indexOf('GJ01AB1234')).toBe(under);
    expect(screen.getByText('120', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByText('5,000 kg', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it.each([[1, false], [1.3, false], [1.5, true], [2, true]])('at font scale %s the date and vehicle row runs under the pill and may wrap: %s', async (scale, wraps) => {
    mockFontScale = scale;
    const registration = 'GJ 08 AB 1234';
    await draw(card({ registration }));
    const headRow = screen.getByText('Dispatch 42').parent!.parent!;
    const vehicle = screen.getByText(registration);
    const date = screen.getByText('9 Oct 26');
    const row = vehicle.parent!.parent!;

    // The row is outside the block that shares its width with the pill, and nothing narrows it on the right.
    expect(date.parent!.parent).toBe(row);
    expect(within(headRow).queryByText(registration)).toBeNull();
    expect(row.parent).toBe(headRow.parent);
    expect(StyleSheet.flatten(headRow.parent!.props.style).marginRight === undefined).toBe(!wraps);

    expect(row).toHaveStyle({ flexDirection: 'row' });
    expect(StyleSheet.flatten(row.props.style).flexWrap).toBe(wraps ? 'wrap' : undefined);
    expect(vehicle.props.numberOfLines).toBe(wraps ? undefined : 1);
    // The date never shrinks; the vehicle shrinks only on the one line.
    expect(date.parent).toHaveStyle({ flexShrink: 0 });
    expect(StyleSheet.flatten(date.props.style).flexShrink).toBeUndefined();
    expect(vehicle.parent).toHaveStyle({ flexShrink: wraps ? 0 : 1 });
    expect(StyleSheet.flatten(vehicle.props.style).flexShrink).toBe(wraps ? undefined : 1);
  });

  it('writes pill, weight, date and status in Gujarati', async () => {
    setLanguage('gu');
    await draw(card());
    expect(texts()).toEqual(expect.arrayContaining(['૧૨૦', formatWeight(5000, 0), formatCardDate('2026-10-09')]));
    expect(formatCardDate('2026-10-09')).toMatch(/^૯ /);
    const label = screen.getByRole('button', { name: /જાવક 42/ }).props.accessibilityLabel as string;
    expect(label).toContain(formatWeight(5000, 0));
    expect(translate('lists.dispatch.statusComplete')).not.toBe('Complete');
    expect(label).toContain(translate('lists.dispatch.statusComplete'));
  });
});
