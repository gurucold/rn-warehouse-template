/**
 * The GRN page's Items and Dispatches tables: rows, tags, expansion, links, totals,
 * large text and the old loading, failure and empty states.
 */
import React from 'react';
import { FlatList, StyleSheet } from 'react-native';
import { fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { GRNItemsTab, type GRNItem } from '../GRNItemsTab';
import { GRNDispatchesTab } from '../GRNDispatchesTab';
import { GRNInvoicesTab } from '../GRNInvoicesTab';
import type { InvoiceTable } from '@/components/common/invoiceTable';
import type { DispatchRecord } from '@/services/grn-detail-service';
import { setLanguage } from '@/i18n';
import { withGestures } from '@/tests/helpers/gestureRoot';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
let mockNeedsConnection = false;
let mockReduceMotion = false;
let mockRepeats: number[] = [];
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnection: () => mockNeedsConnection,
}));
// The animation itself does not run under Jest: only whether the arrow's nudging starts (withRepeat with its three nudges) and Reduce Motion are faked.
jest.mock('react-native-reanimated', () => {
  const actual = jest.requireActual('react-native-reanimated');
  return new Proxy(actual, {
    get: (target, key) => {
      if (key === 'useReducedMotion') return () => mockReduceMotion;
      if (key === 'withRepeat') return (animation: unknown, count: number, ...rest: unknown[]) => { mockRepeats.push(count); return actual.withRepeat(animation, count, ...rest); };
      return target[key as keyof typeof target];
    },
  });
});
let mockFontScale = 1;
let mockWidth = 360;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 780, scale: 3, fontScale: mockFontScale }),
}));

const lot = (over: Partial<GRNItem> & { id: string }): GRNItem => ({
  item_name: 'Potatoes',
  qty: 100,
  stock: 80,
  weight: 50,
  package_mark: 'PM',
  rack: 'B-14',
  packaging: 'Jute bag',
  ...over,
});
const potatoes = lot({ id: 'p' });
const onions = lot({ id: 'o', item_name: 'Onions', qty: 60, stock: 5, weight: 0, package_mark: null, rack: null, packaging: null });
const garlic = lot({ id: 'g', item_name: 'Garlic', qty: 10, stock: 0, package_mark: 'G1', weight: null });
const potatoesLot2 = lot({ id: 'p2', package_mark: 'PM2', qty: 40, stock: 40 });

const record = (id: string, dispatchId: string, no: string, date: string, qty: number): DispatchRecord => ({
  id, dispatch_id: dispatchId, disp_no: no, disp_date: date, disp_quantity: qty, customer_name: '', registration: '', supervisor_name: '',
});

afterEach(() => {
  mockFontScale = 1;
  mockWidth = 360;
  mockNeedsConnection = false;
  mockReduceMotion = false;
  mockRepeats = [];
  setLanguage('en');
});

type Node = Parameters<typeof within>[0];
/** The texts drawn inside an element (or on the whole screen), joined by "|". */
const textOf = (node?: Node): string =>
  // A no-break space keeps a number with its unit on screen; read it as a space here.
  (node ? within(node) : screen)
    .queryAllByText(/[\s\S]*/, { includeHiddenElements: true })
    .map((n) => [n.props.children].flat().join('').replace(/\u00A0/g, ' '))
    .join('|');
// Rows, tables and totals have no role: they are found by test id.
const byTestId = (id: string) => screen.getByTestId(id);
/** A sideways table row or total row's texts, without the edge cues (◂ ▸) that show when more columns are off screen. */
const cellsOf = (id: string): string => visibleTextOf(byTestId(id)).replace(/\|◂\|▸$/, '');
/** The arrow (a chevron-right) the Total row draws over its right end. */
const arrows = () => screen.getByTestId('grn-items-total').queryAll((n) => n.props.name === 'chevron-right');
/** The texts on screen: what is hidden from the screen (the measuring texts) is left out. */
const visibleTextOf = (node: Node): string =>
  within(node)
    .queryAllByText(/[\s\S]*/)
    .map((n) => [n.props.children].flat().join('').replace(/\u00A0/g, ' '))
    .join('|');
const has = (id: string) => screen.queryByTestId(id) !== null;
const press = (id: string) => userEvent.press(byTestId(id));

/** True when a view with a sideways move (the table's sliding cells) is among the element's ancestors. */
const slides = (node: ReturnType<typeof screen.getByText>): boolean => {
  for (let at = node.parent; at; at = at.parent) {
    const style = StyleSheet.flatten(at.props.style) as { transform?: unknown[] } | undefined;
    if (JSON.stringify(style?.transform ?? []).includes('translateX')) return true;
  }
  return false;
};

describe('GRN Items table', () => {
  // WH-611 (final layout): Item is pinned with Received on its first line and the mark alone on its second; the sideways columns are
  // In stock, Rack, Weight each, Packaging. There is no Dispatched column, no Mark column and no chevron.
  // WH-624: each heading is an icon whose spoken name is the word; a sortable one is a button that says its state.
  const HEADINGS = 'Item|Received|Mark|In stock|Rack|Weight each|Packaging';
  const headingHosts = () => within(byTestId('grn-items-table-heading')).queryAllByTestId(/^grn-items-table-(sort|heading)-/);
  /** The headings' spoken names, in order, a sort button's without "Sort by …, state". */
  const headingOf = () => headingHosts().map((h) => String(h.props.accessibilityLabel).replace(/^Sort by (.*), not sorted$/, '$1')).join('|');
  /** The heading icons, in order, the sort arrows left out. */
  const headingIcons = (node: ReturnType<typeof byTestId>) => node.queryAll((n) => typeof n.props.name === 'string' && !/^(arrow-up|arrow-down|swap-vertical)$/.test(n.props.name)).map((n) => n.props.name as string);
  /** The icon of one column's heading. */
  const headingIcon = (id: string) => {
    const [host] = headingHosts().filter((h) => h.props.testID.endsWith(`-${id}`));
    return host!.queryAll((n) => typeof n.props.name === 'string')[0]!;
  };

  it('heads Item over Received and Mark, then In stock, Rack, Weight each, Packaging, one row per lot, two lots of one item apart', async () => {
    await render(<GRNItemsTab items={[potatoes, potatoesLot2, onions, garlic]} />, withGestures);

    expect(headingOf()).toBe(HEADINGS);
    expect(headingHosts().map((h) => headingIcons(h))).toEqual([
      ['package-variant-closed'], ['package-down'], ['tag-text-outline'], ['warehouse'], ['view-grid-outline'], ['weight-kilogram'], ['package-variant'],
    ]);
    // No heading word is drawn.
    expect(cellsOf('grn-items-table-heading')).toBe('');
    expect(textOf(byTestId('grn-items-table-heading'))).not.toMatch(/Dispatched/);
    expect(has('grn-items-table-sort-received')).toBe(true);
    expect(cellsOf('grn-item-row-p')).toBe('Potatoes|100|PM|80|B-14|50 kg|Jute bag');
    expect(cellsOf('grn-item-row-p2')).toBe('Potatoes|40|PM2|40|B-14|50 kg|Jute bag');
  });

  it('shows a dash for a missing rack, packaging or weight, and for the weight of a per-unit item', async () => {
    const perUnit = lot({ id: 'u', item_name: 'Eggs', track_weight: false, weight: 12 });
    await render(<GRNItemsTab items={[onions, garlic, perUnit]} />, withGestures);

    // Onions: no mark (its second line is empty), no rack, weight or packaging. Garlic: no weight. The per-unit item keeps its mark but not its stored weight.
    expect(cellsOf('grn-item-row-o')).toBe('Onions|60|5|–|–|–');
    expect(cellsOf('grn-item-row-g')).toBe('Garlic|10|G1|0|B-14|–|Jute bag');
    expect(cellsOf('grn-item-row-u')).toBe('Eggs|100|PM|80|B-14|–|Jute bag');
    expect(cellsOf('grn-item-row-u')).not.toMatch(/kg/);
  });

  it('keeps Item, Received and the mark pinned: their texts sit outside the sliding cells, and every other column inside them', async () => {
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);

    expect(slides(screen.getByText('Potatoes'))).toBe(false);
    expect(slides(within(byTestId('grn-item-row-p')).getByText('100'))).toBe(false);
    expect(slides(within(byTestId('grn-item-row-p')).getByText('PM'))).toBe(false);
    expect(slides(headingIcon('item'))).toBe(false);
    expect(slides(headingIcon('received'))).toBe(false);
    expect(slides(headingIcon('mark'))).toBe(false);
    expect(slides(screen.getByText('Total'))).toBe(false);
    for (const cell of ['80', 'B-14', 'Jute bag', '50 kg']) expect(slides(within(byTestId('grn-item-row-p')).getByText(cell.replace(' ', ' ')))).toBe(true);
    for (const id of ['stock', 'rack', 'weight', 'packaging']) expect(slides(headingIcon(id))).toBe(true);
    expect(slides(within(byTestId('grn-items-total')).getByText('80'))).toBe(true);
  });

  it('shows no Low stock tag, only the number in its pill, and says 0 for a lot with nothing left; the spoken label keeps Low stock', async () => {
    await render(<GRNItemsTab items={[potatoes, onions, garlic]} />, withGestures);

    expect(cellsOf('grn-item-row-o')).toBe('Onions|60|5|–|–|–');
    expect(screen.queryByText('Low stock')).toBeNull();
    expect(cellsOf('grn-item-row-g')).toBe('Garlic|10|G1|0|B-14|–|Jute bag');
    expect(byTestId('grn-item-row-o')).toHaveAccessibleName('Onions, 60 received, 5 in stock, Low stock');
    expect(byTestId('grn-item-row-p')).not.toHaveAccessibleName(/Low stock/);
  });

  it('reads each row once with all its facts (the spoken itemRowLabel), a per-unit item without its weight', async () => {
    await render(<GRNItemsTab items={[potatoes, lot({ id: 'u', item_name: 'Eggs', track_weight: false, weight: 12, package_mark: null, rack: null })]} />, withGestures);

    expect(byTestId('grn-item-row-p')).toHaveAccessibleName('Potatoes, Mark PM, Rack B-14, Jute bag, 50 kg each, 100 received, 80 in stock');
    expect(byTestId('grn-item-row-u')).toHaveAccessibleName('Eggs, Jute bag, 100 received, 80 in stock');
  });

  it('is read-only: no Change link, no quick change, no open lot, whatever the row does', async () => {
    const onViewItemDispatches = jest.fn();
    await render(<GRNItemsTab items={[potatoes]} onViewItemDispatches={onViewItemDispatches} />, withGestures);

    await press('grn-item-row-p');
    expect(screen.queryByText('Change')).toBeNull();
    expect(has('grn-lot-quick-change-p')).toBe(false);
    expect(has('grn-item-details-p')).toBe(false);
    expect(has('grn-item-stock-p')).toBe(false);
    expect(screen.queryByText(/^View /)).toBeNull();
  });

  it('opens a lot\'s dispatches from a tap on its row, only when something was dispatched', async () => {
    const onViewItemDispatches = jest.fn();
    const untouched = lot({ id: 'x', stock: 100, dispatch_summary: { total_dispatched: 0 } });
    await render(<GRNItemsTab items={[potatoes, untouched]} onViewItemDispatches={onViewItemDispatches} />, withGestures);

    expect(screen.getByRole('button', { name: /^Potatoes/ })).toBe(byTestId('grn-item-row-p'));
    await press('grn-item-row-p');
    expect(onViewItemDispatches).toHaveBeenCalledTimes(1);
    expect(onViewItemDispatches).toHaveBeenCalledWith(potatoes);
    expect(byTestId('grn-item-row-x')).toBeDisabled();
    await press('grn-item-row-x');
    expect(onViewItemDispatches).toHaveBeenCalledTimes(1);
  });

  it('opens the dispatches also from a tap on the In stock pill, and never from a row with 0 dispatched', async () => {
    const onViewItemDispatches = jest.fn();
    const untouched = lot({ id: 'x', stock: 100, dispatch_summary: { total_dispatched: 0 } });
    await render(<GRNItemsTab items={[potatoes, untouched]} onViewItemDispatches={onViewItemDispatches} />, withGestures);

    await userEvent.press(within(byTestId('grn-item-row-p')).getByText('80'));
    expect(onViewItemDispatches).toHaveBeenCalledTimes(1);
    expect(onViewItemDispatches).toHaveBeenCalledWith(potatoes);
    await userEvent.press(within(byTestId('grn-item-row-x')).getAllByText('100')[1]!);
    expect(onViewItemDispatches).toHaveBeenCalledTimes(1);
  });

  it('is not pressable without a way to open the dispatches', async () => {
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);
    expect(screen.queryByRole('button', { name: /^Potatoes/ })).toBeNull();
  });

  it('uses the dispatch summary, not received less stock, to decide whether a row opens', async () => {
    const onViewItemDispatches = jest.fn();
    // x: stock 100 of 100 but the summary says 0 dispatched; y: stock 70 of 100 and the summary says 25 (not 30).
    const x = lot({ id: 'x', stock: 100, dispatch_summary: { total_dispatched: 0 } });
    const y = lot({ id: 'y', stock: 70, dispatch_summary: { total_dispatched: 25 } });
    // z: stock 100 of 100 by the sums, but the summary says 5 were dispatched.
    const z = lot({ id: 'z', stock: 100, dispatch_summary: { total_dispatched: 5 } });
    await render(<GRNItemsTab items={[x, y, z]} onViewItemDispatches={onViewItemDispatches} />, withGestures);

    expect(byTestId('grn-item-row-x')).toBeDisabled();
    expect(byTestId('grn-item-row-y')).toBeEnabled();
    await press('grn-item-row-z');
    expect(onViewItemDispatches).toHaveBeenCalledWith(z);
  });

  it('offline, no row opens and a row with dispatches says "Needs a connection"', async () => {
    mockNeedsConnection = true;
    const onViewItemDispatches = jest.fn();
    await render(<GRNItemsTab items={[potatoes]} onViewItemDispatches={onViewItemDispatches} />, withGestures);

    expect(byTestId('grn-item-row-p')).toBeDisabled();
    expect(byTestId('grn-item-row-p')).toHaveProp('accessibilityHint', 'Needs a connection');
    await press('grn-item-row-p');
    expect(onViewItemDispatches).not.toHaveBeenCalled();
  });

  it('writes the table in Gujarati, with Gujarati digits', async () => {
    setLanguage('gu');
    await render(<GRNItemsTab items={[potatoes, onions]} />, withGestures);

    // The sort buttons say their column in Gujarati too.
    const names = headingHosts().map((h) => String(h.props.accessibilityLabel));
    ['આઇટમ', 'આવક', 'માર્કો', 'સ્ટોકમાં', 'રેક', 'દરેકનું વજન', 'પેકિંગ'].forEach((name, i) => expect(names[i]).toContain(name));
    expect(names).toHaveLength(7);
    expect(cellsOf('grn-items-table-heading')).toBe('');
    expect(cellsOf('grn-item-row-p')).toBe('Potatoes|૧૦૦|PM|૮૦|B-14|૫૦ કિલો|Jute bag');
    expect(cellsOf('grn-items-total')).toBe('કુલ|૧૬૦|૮૫');
    expect(cellsOf('grn-item-row-o')).toBe('Onions|૬૦|૫|–|–|–');
    expect(textOf(byTestId('grn-items-total'))).not.toMatch(/જથ્થા/);
  });

  it('speaks the row and total labels in Gujarati, word for word from the card, with Gujarati digits', async () => {
    setLanguage('gu');
    const plain = lot({ id: 'q', item_name: 'Rice', package_mark: null, rack: null, packaging: null, weight: null });
    await render(<GRNItemsTab items={[plain, lot({ id: 'r', item_name: 'Wheat', qty: 60, stock: 60, package_mark: null, rack: null, packaging: null, weight: null })]} />, withGestures);

    expect(byTestId('grn-item-row-q')).toHaveAccessibleName('Rice, આવક ૧૦૦, સ્ટોકમાં ૮૦');
    expect(byTestId('grn-items-total')).toHaveAccessibleName('કુલ: ૨ જથ્થા, આવક ૧૬૦, સ્ટોકમાં ૧૪૦');
  });

  it('totals the lots: received beside Total and the In stock total in its column; the line count only in the spoken label', async () => {
    await render(<GRNItemsTab items={[potatoes, onions, garlic]} />, withGestures);

    expect(cellsOf('grn-items-total')).toBe('Total|170|85');
    expect(cellsOf('grn-items-total')).not.toMatch(/item lines/);
    expect(byTestId('grn-items-total')).toHaveAccessibleName('Total: 3 item lines, 170 received, 85 in stock');
  });

  it('keeps every column at large text, with nothing moved under the item', async () => {
    mockFontScale = 2;
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);

    expect(headingOf()).toBe(HEADINGS);
    expect(cellsOf('grn-item-row-p')).toBe('Potatoes|100|PM|80|B-14|50 kg|Jute bag');
    expect(cellsOf('grn-items-total')).toBe('Total|100|80');
  });

  it('shows no swipe hint text, wide or narrow; the animated arrow is only on a table wider than the screen', async () => {
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);
    expect(screen.queryByText('Swipe the table sideways to see more')).toBeNull();
    expect(arrows()).toHaveLength(1);
    await screen.unmount();
    mockWidth = 2400;
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);
    expect(screen.queryByText('Swipe the table sideways to see more')).toBeNull();
    expect(arrows()).toHaveLength(0);
  });

  it('puts the arrow in the Total row, hidden from screen readers, and not in the heading row or a body row', async () => {
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);

    const [arrow] = arrows();
    expect(byTestId('grn-items-table-heading').queryAll((n) => n.props.name === 'chevron-right')).toHaveLength(0);
    expect(byTestId('grn-item-row-p').queryAll((n) => n.props.name === 'chevron-right')).toHaveLength(0);
    let hidden = false;
    for (let at = arrow?.parent; at; at = at.parent) if (at.props.importantForAccessibility === 'no-hide-descendants') hidden = true;
    expect(hidden).toBe(true);
  });

  it('nudges the arrow three times, and under Reduce Motion does not nudge but still shows it', async () => {
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);
    expect(mockRepeats).toEqual([3]);
    expect(arrows()).toHaveLength(1);
    await screen.unmount();
    mockRepeats = [];
    mockReduceMotion = true;
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);
    expect(mockRepeats).toEqual([]);
    expect(arrows()).toHaveLength(1);
  });

  it('gives the sort buttons at least a 44 dp target, and no hit slop', async () => {
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);

    for (const id of ['item', 'received', 'rack', 'stock']) {
      const button = byTestId(`grn-items-table-sort-${id}`);
      expect(Number(StyleSheet.flatten(button.props.style).minHeight)).toBeGreaterThanOrEqual(44);
      expect(button.props.hitSlop).toBeUndefined();
    }
  });

  // WH-624: the heading row has a fixed height; an icon that grew with the phone's font size would overflow it.
  it('keeps the heading icons, the mark tag and the sort arrows their size at a large font, sorted or not', async () => {
    mockFontScale = 2;
    await render(<GRNItemsTab items={[potatoes, onions]} />, withGestures);
    const icons = () => byTestId('grn-items-table-heading').queryAll((n) => typeof n.props.name === 'string');
    const scaling = () => icons().filter((n) => n.props.allowFontScaling !== false).map((n) => n.props.name as string);

    // Seven column icons (Item, Received, its mark tag, In stock, Rack, Weight each, Packaging) and the sort arrows.
    expect(icons().filter((n) => n.props.name !== 'swap-vertical')).toHaveLength(7);
    expect(icons().filter((n) => n.props.name === 'swap-vertical').length).toBeGreaterThan(0);
    expect(scaling()).toEqual([]);

    await press('grn-items-table-sort-item');
    expect(icons().filter((n) => n.props.name === 'arrow-up')).toHaveLength(1);
    expect(scaling()).toEqual([]);
  });

  it('hides the 9,999 pill sizer from screen readers and from the screen', async () => {
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);

    expect(screen.queryByText('9,999')).toBeNull();
    const sizers = screen.getAllByText('9,999', { includeHiddenElements: true });
    expect(sizers.length).toBeGreaterThan(0);
    for (const sizer of sizers) {
      let hidden = false;
      for (let at: typeof sizer | null = sizer; at; at = at.parent) {
        if (at.props.importantForAccessibility === 'no-hide-descendants' || at.props.accessibilityElementsHidden === true) hidden = true;
      }
      expect(hidden).toBe(true);
    }
  });

  it('keeps the empty and loading states', async () => {
    await render(<GRNItemsTab items={[]} />, withGestures);
    expect(textOf()).toMatch(/^No items/);
    await screen.unmount();
    await render(<GRNItemsTab items={[]} loading />, withGestures);
    expect(textOf()).toBe('Loading items…');
  });
});

describe('GRN Dispatches table', () => {
  const byItem = {
    p: [record('r1', 'd1', 'DD0041', '2026-10-09', 12), record('r2', 'd2', 'DD0042', '2026-10-11', 8)],
    g: [record('r3', 'd2', 'DD0042', '2026-10-11', 10)],
  };
  // Another customer's dispatch: by name, with a vehicle and a note (fictional).
  const shah = (over: Partial<DispatchRecord> = {}): DispatchRecord => ({
    ...record('r4', 'd4', 'DD0050', '2026-10-12', 5),
    dispatch_customer_name: 'Shah Traders',
    registration: 'GJ01AB1234',
    note: 'sent on request',
    ...over,
  });
  const foldId = (id: string) => `grn-dispatch-fold-${id}`;

  it('writes no table: no column headings, no sort, whatever the width', async () => {
    mockWidth = 700;
    await render(<GRNDispatchesTab items={[onions, potatoes, garlic]} dispatchesByItem={byItem} />);

    expect(textOf(byTestId('grn-dispatches-table'))).not.toMatch(/Dispatches\||Units dispatched|Dispatch\|Date/);
    expect(textOf(byTestId('grn-dispatch-row-p'))).toBe(
      'Potatoes|PM · 50 kg each|11/10/26|DD0042|8|09/10/26|DD0041|12|Received 100 /|20|In stock|80'
    );
  });

  it('shows every item in the server order with its dispatches and its ledger, none folded away', async () => {
    await render(<GRNDispatchesTab items={[onions, potatoes, garlic]} dispatchesByItem={byItem} />);

    expect(textOf(byTestId('grn-dispatch-row-o'))).toBe('Onions|Not dispatched yet|Received 60 /|0|In stock|5');
    expect(textOf(byTestId('grn-dispatch-row-p'))).toContain('PM · 50 kg each|11/10/26|DD0042|8|09/10/26|DD0041|12|Received 100 /|20|In stock|80');
    expect(textOf(byTestId('grn-dispatch-row-g'))).toBe('Garlic|G1|11/10/26|DD0042|10|Received 10 /|10|In stock|0');
    expect(rowIds('grn-dispatch-row-')).toEqual(['o', 'p', 'g']);
  });

  it('puts the newest dispatch first: by date, then by number, both descending', async () => {
    const same = [
      record('a', 'da', 'DD0009', '2026-10-09', 1),
      record('b', 'db', 'DD0010', '2026-10-09', 1),
      record('c', 'dc', 'DD0001', '2026-10-12', 1),
      record('d', 'dd', 'DD0030', '2026-10-05', 1),
    ];
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: same }} />);

    expect(rowIds('grn-dispatch-line-')).toEqual(['c', 'b', 'a', 'd']);
  });

  it('shows the lot line as mark and weight each only, never the rack or the packaging (WH-611 regression guard)', async () => {
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={byItem} />);

    // Potatoes has rack B-14 and packaging Jute bag: the heading is the item and the mark and weight; the ledger follows the dispatches.
    expect(textOf(byTestId('grn-dispatch-row-p'))).toMatch(/^Potatoes\|PM · 50 kg each\|11\/10\/26\|/);
    expect(textOf(byTestId('grn-dispatch-row-p'))).not.toMatch(/B-14/);
    expect(screen.getByRole('header', { name: /^Potatoes, PM · 50 kg each, / })).not.toHaveAccessibleName(/B-14/);
  });

  describe('the ledger under each item (WH-619 rework 6)', () => {
    const ledger = (id: string) => byTestId(`grn-dispatch-footer-${id}`);

    it('has two lines: "Received N /" with the total dispatched in the number column, then In stock', async () => {
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={byItem} />);

      expect(textOf(ledger('p'))).toBe('Received 100 /|20|In stock|80');
      expect(textOf(ledger('p'))).not.toMatch(/Total dispatched/);
      expect(textOf(byTestId('grn-dispatch-row-p')).endsWith('09/10/26|DD0041|12|Received 100 /|20|In stock|80')).toBe(true);
    });

    it('draws no In stock pill beside the item name: the heading is the name and the lot line only', async () => {
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={byItem} />);

      expect(textOf(screen.getByRole('header'))).toBe('Potatoes|PM · 50 kg each');
      expect(screen.getAllByText('80')).toHaveLength(1);
    });

    it('shows "/ 0" for an item with no dispatches, and its stock', async () => {
      await render(<GRNDispatchesTab items={[onions, potatoes]} dispatchesByItem={byItem} />);

      expect(textOf(ledger('o'))).toBe('Received 60 /|0|In stock|5');
      expect(textOf(byTestId('grn-dispatch-row-o'))).toBe('Onions|Not dispatched yet|Received 60 /|0|In stock|5');
    });

    it('is one accessible element: spoken total dispatched, received and in stock (or received and in stock when none)', async () => {
      await render(<GRNDispatchesTab items={[onions, potatoes]} dispatchesByItem={byItem} />);

      expect(ledger('p')).toHaveAccessibleName('Total dispatched 20, received 100, in stock 80');
      expect(ledger('p')).toHaveProp('accessible', true);
      expect(ledger('o')).toHaveAccessibleName('Received 60, in stock 5');
      expect(ledger('o')).toHaveProp('accessible', true);
    });

    it('is not tappable', async () => {
      const onViewDispatch = jest.fn();
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={byItem} onViewDispatch={onViewDispatch} />);

      expect(ledger('p')).not.toHaveProp('accessibilityRole', 'button');
      expect(ledger('p').props.onPress).toBeUndefined();
      expect(ledger('p').props.onClick).toBeUndefined();
      expect(within(ledger('p')).queryByRole('button')).not.toBeOnTheScreen();
      await userEvent.press(ledger('p'));
      await userEvent.press(within(ledger('p')).getByText('In stock'));
      expect(onViewDispatch).not.toHaveBeenCalled();
    });

    it('writes its text and numbers in Gujarati with Gujarati digits', async () => {
      setLanguage('gu');
      await render(<GRNDispatchesTab items={[onions, potatoes]} dispatchesByItem={byItem} />);

      expect(textOf(ledger('p'))).toBe('આવક ૧૦૦ /|૨૦|સ્ટોકમાં|૮૦');
      expect(ledger('p')).toHaveAccessibleName('કુલ જાવક ૨૦, આવક ૧૦૦, સ્ટોકમાં ૮૦');
      expect(textOf(ledger('o'))).toBe('આવક ૬૦ /|૦|સ્ટોકમાં|૫');
      expect(ledger('o')).toHaveAccessibleName('આવક ૬૦, સ્ટોકમાં ૫');
    });

    it('keeps the unit out of the dispatch rows and in their spoken labels', async () => {
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={byItem} />);

      expect(textOf(byTestId('grn-dispatch-lines-p'))).toBe('11/10/26|DD0042|8|09/10/26|DD0041|12');
      expect(byTestId('grn-dispatch-line-r1')).toHaveAccessibleName(/, 12 Jute bag$/);
    });
  });

  it('says in one spoken header what was received, dispatched and left', async () => {
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={byItem} />);

    expect(screen.getByRole('header')).toHaveAccessibleName('Potatoes, PM · 50 kg each, 100 Jute bag received, 20 dispatched, 80 in stock');
  });

  it('has no item-level expand: an item heading is not a button, pressing it changes nothing, every item shows its dispatches', async () => {
    await render(<GRNDispatchesTab items={[onions, potatoes, garlic]} dispatchesByItem={byItem} />);
    const before = textOf(byTestId('grn-dispatches-table'));

    const heading = screen.getByRole('header', { name: /^Potatoes/ });
    expect(heading).not.toBeExpanded();
    expect(heading).not.toBeCollapsed();
    expect(screen.queryByRole('button', { name: /^Potatoes/ })).not.toBeOnTheScreen();
    await userEvent.press(heading);
    await userEvent.press(screen.getByText('Garlic'));

    expect(textOf(byTestId('grn-dispatches-table'))).toBe(before);
    expect(has('grn-dispatch-lines-p')).toBe(true);
    expect(has('grn-dispatch-lines-g')).toBe(true);
    expect(screen.queryAllByTestId(/-sort-/)).toEqual([]);
  });

  describe('openLotId (View dispatches on a lot, WH-489)', () => {
    // The list scrolls when it has its size: tell it so (the layout does not run under Jest).
    const sized = () => fireEvent(byTestId('grn-dispatches-table'), 'contentSizeChange', 360, 1200);

    it('scrolls that item to the top once, and opens nothing', async () => {
      const scroll = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => undefined);
      try {
        await render(<GRNDispatchesTab items={[onions, potatoes, garlic]} dispatchesByItem={byItem} openLotId="g" />);
        expect(scroll).not.toHaveBeenCalled();
        await sized();
        expect(scroll).toHaveBeenCalledTimes(1);
        expect(scroll).toHaveBeenCalledWith({ index: 2, viewPosition: 0, animated: false });
        await sized();
        expect(scroll).toHaveBeenCalledTimes(1);
        expect(has('grn-dispatch-lines-p')).toBe(true);
        expect(has('grn-dispatch-lines-g')).toBe(true);
        expect(screen.queryByTestId(foldId('r3'))).not.toBeOnTheScreen();
      } finally {
        scroll.mockRestore();
      }
    });

    it('scrolls when the dispatches arrive after the tab, not before', async () => {
      const scroll = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => undefined);
      try {
        const lots = [onions, potatoes, garlic];
        await render(<GRNDispatchesTab items={lots} dispatchesByItem={{}} openLotId="g" />);
        // Empty tab: there is no list to scroll yet.
        expect(has('grn-dispatches-table')).toBe(false);
        expect(scroll).not.toHaveBeenCalled();
        await screen.rerender(<GRNDispatchesTab items={lots.map((l) => ({ ...l }))} dispatchesByItem={byItem} openLotId="g" />);
        await sized();
        expect(scroll).toHaveBeenCalledTimes(1);
        expect(scroll).toHaveBeenCalledWith({ index: 2, viewPosition: 0, animated: false });
      } finally {
        scroll.mockRestore();
      }
    });

    it('does not scroll without openLotId, or for a lot that is not in the GRN', async () => {
      const scroll = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => undefined);
      try {
        await render(<GRNDispatchesTab items={[onions, potatoes, garlic]} dispatchesByItem={byItem} />);
        await sized();
        await screen.rerender(<GRNDispatchesTab items={[onions, potatoes, garlic]} dispatchesByItem={byItem} openLotId="zz" />);
        await sized();
        expect(scroll).not.toHaveBeenCalled();
      } finally {
        scroll.mockRestore();
      }
    });
  });

  it('shows "Not dispatched yet" under an item with no dispatches, with nothing to tap', async () => {
    await render(<GRNDispatchesTab items={[onions, potatoes]} dispatchesByItem={byItem} />);

    const block = byTestId('grn-dispatch-row-o');
    expect(within(block).getByText('Not dispatched yet')).toBeOnTheScreen();
    expect(has('grn-dispatch-lines-o')).toBe(false);
    expect(within(block).queryByRole('button')).not.toBeOnTheScreen();
    expect(within(byTestId('grn-dispatch-row-p')).queryByText('Not dispatched yet')).not.toBeOnTheScreen();
  });

  it('draws the date first and the dispatch number after it, on every row (WH-619 rework 2)', async () => {
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [shah(), ...byItem.p] }} />);

    for (const [id, date, no] of [['r4', '12/10/26', 'DD0050'], ['r2', '11/10/26', 'DD0042'], ['r1', '09/10/26', 'DD0041']]) {
      const texts = textOf(byTestId(`grn-dispatch-line-${id}`)).split('|');
      expect(texts.slice(0, 2)).toEqual([date, no]);
    }
  });

  it('speaks the date first, then the dispatch number, in English (WH-619 rework 2)', async () => {
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [shah(), byItem.p[0]] }} />);

    expect(screen.getByRole('button', { name: '9 Oct 2026, dispatch DD0041, 12 Jute bag' })).toBeOnTheScreen();
    expect(
      screen.getByRole('button', {
        name: '12 Oct 2026, dispatch DD0050, 5 Jute bag, dispatched for Shah Traders, vehicle GJ01AB1234, note: sent on request',
      })
    ).toBeOnTheScreen();
  });

  it('speaks the date first, then the dispatch number, in Gujarati (WH-619 rework 2)', async () => {
    setLanguage('gu');
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [shah(), byItem.p[0]] }} />);

    const names = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel as string);
    const plain = names.find((n) => n.includes('DD0041'))!;
    const named = names.find((n) => n.includes('DD0050') && !n.includes('વિગત'))!;
    expect(plain).toMatch(/^[^,]+, જાવક DD0041, [^,]+$/);
    expect(named).toMatch(/^[^,]+, જાવક DD0050, [^,]+, Shah Tradersના નામે જાવક, /);
  });

  it('reads the dispatch date in words for a screen reader', async () => {
    await render(<GRNDispatchesTab items={[potatoes, garlic]} dispatchesByItem={byItem} />);
    const line = byTestId('grn-dispatch-line-r3');
    expect(within(line).getByRole('button')).toHaveAccessibleName(/\d{1,2} [A-Z][a-z]{2} 20\d\d/);
    expect(within(line).getByRole('button')).not.toHaveAccessibleName(/\d\d\/\d\d\/\d\d/);
  });

  describe('no "Other customer" tag (WH-619 rework 1)', () => {
    const closed = { ...record('r5', 'd5', 'DD0051', '2026-10-13', 3), can_open: false };
    const all = () => ({ p: [shah(), closed, record('r1', 'd1', 'DD0041', '2026-10-09', 12)] });

    it('draws no tag on any row, closed or open, for a named, a not-openable or an own dispatch', async () => {
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={all()} />);
      expect(textOf()).not.toMatch(/Other customer/);
      await press(foldId('r4'));
      expect(screen.getByText('Dispatched for Shah Traders')).toBeOnTheScreen();
      expect(textOf()).not.toMatch(/Other customer/);
    });

    it('draws no tag in Gujarati either', async () => {
      setLanguage('gu');
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={all()} />);
      await press(foldId('r4'));
      expect(textOf()).not.toContain('બીજા વેપારી');
    });

    it('a dispatch this account may not open (can_open false) with no name, vehicle or note is plain text with no fold button', async () => {
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [closed] }} />);

      expect(within(byTestId('grn-dispatch-line-r5')).getByText('DD0051')).toBeOnTheScreen();
      expect(has(foldId('r5'))).toBe(false);
      expect(within(byTestId('grn-dispatch-line-r5')).queryByRole('button')).not.toBeOnTheScreen();
    });
  });
  describe('the fold button', () => {
    it('is only on rows with details, and the details are closed by default', async () => {
      const plain = record('r1', 'd1', 'DD0041', '2026-10-09', 12);
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [plain, shah()] }} />);

      expect(has(foldId('r4'))).toBe(true);
      expect(has(foldId('r1'))).toBe(false);
      const button = screen.getByRole('button', { name: 'Details of dispatch DD0050' });
      expect(button).toBeCollapsed();
      expect(screen.queryByText('Dispatched for Shah Traders')).not.toBeOnTheScreen();
      expect(screen.queryByText('Vehicle GJ01AB1234')).not.toBeOnTheScreen();
      expect(screen.queryByText('Note: sent on request')).not.toBeOnTheScreen();
    });

    it('shows the customer, vehicle and note after a tap, and folds them again on the second tap', async () => {
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [shah()] }} />);
      await userEvent.press(screen.getByRole('button', { name: 'Details of dispatch DD0050' }));

      expect(screen.getByRole('button', { name: 'Details of dispatch DD0050' })).toBeExpanded();
      expect(screen.getByText('Dispatched for Shah Traders')).toBeOnTheScreen();
      expect(screen.getByText('Vehicle GJ01AB1234')).toBeOnTheScreen();
      expect(screen.getByText('Note: sent on request')).toBeOnTheScreen();

      await userEvent.press(screen.getByRole('button', { name: 'Details of dispatch DD0050' }));
      expect(screen.queryByText('Dispatched for Shah Traders')).not.toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Details of dispatch DD0050' })).toBeCollapsed();
    });

    it('shows only the details that are there', async () => {
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [shah({ registration: '', note: '' })] }} />);
      await press(foldId('r4'));

      expect(screen.getByText('Dispatched for Shah Traders')).toBeOnTheScreen();
      expect(screen.queryByText(/^Vehicle/)).not.toBeOnTheScreen();
      expect(screen.queryByText(/^Note:/)).not.toBeOnTheScreen();
    });

    it('folds each row on its own', async () => {
      const other = shah({ id: 'r7', dispatch_id: 'd7', disp_no: 'DD0060', dispatch_customer_name: 'Mehta Stores', registration: '', note: '' });
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [shah(), other] }} />);
      await press(foldId('r7'));

      expect(screen.getByText('Dispatched for Mehta Stores')).toBeOnTheScreen();
      expect(screen.queryByText('Dispatched for Shah Traders')).not.toBeOnTheScreen();
    });

    it('does not open the dispatch', async () => {
      const onViewDispatch = jest.fn();
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [shah()] }} onViewDispatch={onViewDispatch} />);
      await press(foldId('r4'));

      expect(onViewDispatch).not.toHaveBeenCalled();
    });
  });

  it('opens a dispatch by its id when its row is tapped', async () => {
    const onViewDispatch = jest.fn();
    await render(<GRNDispatchesTab items={[potatoes, garlic]} dispatchesByItem={byItem} onViewDispatch={onViewDispatch} />);

    await userEvent.press(within(byTestId('grn-dispatch-line-r3')).getByRole('button'));
    expect(onViewDispatch).toHaveBeenCalledTimes(1);
    expect(onViewDispatch).toHaveBeenCalledWith('d2');
  });

  it('opens a dispatch from a row that has a fold button too, when its text is tapped', async () => {
    const onViewDispatch = jest.fn();
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [shah()] }} onViewDispatch={onViewDispatch} />);

    await userEvent.press(screen.getByText('DD0050'));
    expect(onViewDispatch).toHaveBeenCalledWith('d4');
  });

  describe('the date does not open the dispatch (WH-619 rework 3)', () => {
    const chevrons = (id: string) => byTestId(`grn-dispatch-line-${id}`).queryAll((n) => n.props.name === 'chevron-right');

    it('a press on the date opens nothing, a press on the number, the quantity or the chevron row opens it', async () => {
      const onViewDispatch = jest.fn();
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [byItem.p[0]] }} onViewDispatch={onViewDispatch} />);

      await userEvent.press(screen.getByText('09/10/26', { includeHiddenElements: true }));
      expect(onViewDispatch).not.toHaveBeenCalled();

      await userEvent.press(screen.getByText('DD0041'));
      expect(onViewDispatch).toHaveBeenCalledTimes(1);
      expect(onViewDispatch).toHaveBeenLastCalledWith('d1');
      await userEvent.press(within(byTestId('grn-dispatch-line-r1')).getByText('12'));
      expect(onViewDispatch).toHaveBeenCalledTimes(2);
    });

    it('hides the date from a screen reader, while the one button still says the date first', async () => {
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [byItem.p[0]] }} />);

      expect(screen.queryByText('09/10/26')).not.toBeOnTheScreen();
      const date = screen.getByText('09/10/26', { includeHiddenElements: true });
      expect(date).toHaveProp('importantForAccessibility', 'no');
      expect(date).toHaveProp('accessibilityElementsHidden', true);
      const button = screen.getByRole('button', { name: /^9 Oct 2026, dispatch DD0041, 12 Jute bag$/ });
      expect(button).toHaveProp('accessibilityHint', 'Opens the dispatch');
      expect(screen.getAllByRole('button')).toHaveLength(1);
    });

    it('a row this account may not open stays plain: no button, no chevron, nothing opens', async () => {
      const onViewDispatch = jest.fn();
      const closed = { ...record('r5', 'd5', 'DD0051', '2026-10-13', 3), can_open: false };
      await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [closed, byItem.p[0]] }} onViewDispatch={onViewDispatch} />);

      expect(chevrons('r5')).toHaveLength(0);
      expect(chevrons('r1')).toHaveLength(1);
      expect(within(byTestId('grn-dispatch-line-r5')).queryByRole('button')).not.toBeOnTheScreen();
      await userEvent.press(screen.getByText('13/10/26', { includeHiddenElements: true }));
      await userEvent.press(screen.getByText('DD0051'));
      expect(onViewDispatch).not.toHaveBeenCalled();
    });
  });

  it('does not open a dispatch this account may not open', async () => {
    const onViewDispatch = jest.fn();
    const closed = { ...record('r5', 'd5', 'DD0051', '2026-10-13', 3), can_open: false };
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [closed] }} onViewDispatch={onViewDispatch} />);

    await userEvent.press(screen.getByText('DD0051'));
    expect(onViewDispatch).not.toHaveBeenCalled();
  });

  it('totals the bags and counts each dispatch once, even when it took several lots', async () => {
    await render(<GRNDispatchesTab items={[potatoes, garlic]} dispatchesByItem={byItem} />);

    expect(textOf(byTestId('grn-dispatches-total'))).toBe('Total|2 dispatches|30');
    expect(byTestId('grn-dispatches-total')).toHaveAccessibleName('Total: 2 dispatches, 30 Jute bag dispatched');
  });

  it('keeps the dispatch rows and the ledger text at large text', async () => {
    mockFontScale = 2;
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={byItem} />);

    expect(textOf(byTestId('grn-dispatch-row-p'))).toBe(
      'Potatoes|PM · 50 kg each|11/10/26|DD0042|8|09/10/26|DD0041|12|Received 100 /|20|In stock|80'
    );
  });

  it('counts in the packaging of the lot instead of fixed bags', async () => {
    const boxes = lot({ id: 'p', packaging: 'Box' });
    await render(<GRNDispatchesTab items={[boxes]} dispatchesByItem={{ p: byItem.p }} />);

    expect(textOf(byTestId('grn-dispatch-lines-p'))).not.toMatch(/box|bag/i);
    expect(byTestId('grn-dispatches-total')).toHaveAccessibleName('Total: 2 dispatches, 20 boxes dispatched');
    expect(byTestId('grn-dispatch-line-r1')).toHaveAccessibleName(/, 12 boxes$/);
    expect(screen.getByRole('header')).toHaveAccessibleName('Potatoes, PM · 50 kg each, 100 boxes received, 20 dispatched, 80 in stock');
  });

  it('says units when the lots are counted in different things', async () => {
    await render(<GRNDispatchesTab items={[lot({ id: 'p', packaging: 'Box' }), garlic]} dispatchesByItem={byItem} />);

    expect(byTestId('grn-dispatches-total')).toHaveAccessibleName('Total: 2 dispatches, 30 units dispatched');
  });

  it('writes the packaging in Gujarati', async () => {
    setLanguage('gu');
    await render(<GRNDispatchesTab items={[lot({ id: 'p', packaging: 'Crate' })]} dispatchesByItem={{ p: byItem.p }} />);

    expect(textOf(byTestId('grn-dispatch-lines-p'))).not.toContain('ક્રેટ');
    expect(byTestId('grn-dispatch-line-r1')).toHaveAccessibleName(/ક્રેટ$/);
    expect(byTestId('grn-dispatches-total')).toHaveAccessibleName('કુલ: ૨ જાવક, ૨૦ ક્રેટ જાવક થઈ');
  });

  it('writes the new strings in Gujarati, with Gujarati digits and 0-9 identifiers', async () => {
    setLanguage('gu');
    await render(<GRNDispatchesTab items={[potatoes, onions]} dispatchesByItem={{ p: [shah(), record('r1', 'd1', 'DD0041', '2026-10-09', 12)] }} />);

    expect(textOf(byTestId('grn-dispatch-row-p'))).toContain('આવક ૧૦૦ /|૧૭|સ્ટોકમાં|૮૦');
    expect(textOf(byTestId('grn-dispatch-row-o'))).toBe('Onions|હજુ જાવક થઈ નથી|આવક ૬૦ /|૦|સ્ટોકમાં|૫');
    expect(byTestId('grn-dispatch-footer-p')).toHaveAccessibleName('કુલ જાવક ૧૭, આવક ૧૦૦, સ્ટોકમાં ૮૦');
    expect(byTestId('grn-dispatch-footer-o')).toHaveAccessibleName('આવક ૬૦, સ્ટોકમાં ૫');
    expect(screen.getByText('હજુ જાવક થઈ નથી')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'જાવક DD0050ની વિગત' })).toBeOnTheScreen();
    // Identifiers stay 0-9 while the quantities are in Gujarati digits.
    expect(screen.getByText('DD0050')).toBeOnTheScreen();
    await press(foldId('r4'));
    expect(screen.getByText('નોંધ: sent on request')).toBeOnTheScreen();
    expect(screen.getByText('GJ01AB1234', { exact: false })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: /^Potatoes, .*આવક ૧૦૦ .*જાવક ૧૭, સ્ટોકમાં ૮૦$/ })).toBeOnTheScreen();
  });

  it('keeps the loading, failure and empty states', async () => {
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{}} loading />);
    expect(textOf()).toBe('Loading dispatches…');
    await screen.unmount();
    const onRetry = jest.fn();
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{}} error="Customer access denied" onRetry={onRetry} />);
    expect(textOf()).toBe("Couldn't load dispatches|Customer access denied|Try again");
    await screen.unmount();
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [] }} />);
    expect(textOf()).toBe('No dispatches yet|Dispatches of items from this GRN appear here.');
  });
});

/** The ids of the rows with this test id prefix, in the order they are drawn. */
const rowIds = (prefix: string): string[] => [
  ...new Set(
    screen
      .queryAllByTestId(new RegExp(`^${prefix}`))
      .map((n) => n.props.testID.slice(prefix.length) as string)
  ),
];
const sortLabel = (id: string) => byTestId(id);


describe('GRN Items table, sorting', () => {
  // Drawn in this order: p (100 received, 80 in stock, rack B-14), o (60, 5, no rack), g (10, 0, B-14), p2 (40, 40, B-14).
  // Potatoes twice, so a tie keeps the server's order. By In stock: g, o, p2, p. By Item: Garlic, Onions, Potatoes, Potatoes.
  // By Rack: the lot without a rack first, the rest in the server's order.
  const lots = [potatoes, onions, garlic, potatoesLot2];

  it('sorts a column not sorted → ascending → descending → not sorted, one column at a time', async () => {
    await render(<GRNItemsTab items={lots} />, withGestures);
    const table = 'grn-items-table';
    expect(rowIds('grn-item-row-')).toEqual(['p', 'o', 'g', 'p2']);
    expect(sortLabel(`${table}-sort-stock`)).toHaveAccessibleName('Sort by In stock, not sorted');

    await press(`${table}-sort-stock`);
    expect(rowIds('grn-item-row-')).toEqual(['g', 'o', 'p2', 'p']);
    expect(sortLabel(`${table}-sort-stock`)).toHaveAccessibleName('Sort by In stock, sorted ascending');
    await press(`${table}-sort-stock`);
    expect(rowIds('grn-item-row-')).toEqual(['p', 'p2', 'o', 'g']);
    expect(sortLabel(`${table}-sort-stock`)).toHaveAccessibleName('Sort by In stock, sorted descending');
    await press(`${table}-sort-stock`);
    expect(rowIds('grn-item-row-')).toEqual(['p', 'o', 'g', 'p2']);
    expect(sortLabel(`${table}-sort-stock`)).toHaveAccessibleName('Sort by In stock, not sorted');

    // Another column replaces the sort: Rack ascending, In stock back to not sorted.
    await press(`${table}-sort-stock`);
    await press(`${table}-sort-rack`);
    expect(rowIds('grn-item-row-')).toEqual(['o', 'p', 'g', 'p2']);
    expect(sortLabel(`${table}-sort-rack`)).toHaveAccessibleName('Sort by Rack, sorted ascending');
    expect(sortLabel(`${table}-sort-stock`)).toHaveAccessibleName('Sort by In stock, not sorted');
  });

  it('sorts by Received from the heading (rework 5 brought it back), ascending then descending, by number', async () => {
    await render(<GRNItemsTab items={lots} />, withGestures);
    expect(sortLabel('grn-items-table-sort-received')).toHaveAccessibleName('Sort by Received, not sorted');
    // A press on the heading's icon sorts.
    const [icon] = byTestId('grn-items-table-sort-received').queryAll((n) => n.props.name === 'package-down');
    await userEvent.press(icon!);
    expect(rowIds('grn-item-row-')).toEqual(['g', 'p2', 'o', 'p']);
    await press('grn-items-table-sort-received');
    expect(rowIds('grn-item-row-')).toEqual(['p', 'o', 'p2', 'g']);
    expect(sortLabel('grn-items-table-sort-received')).toHaveAccessibleName('Sort by Received, sorted descending');
  });


  it('sorts the Item column by name, equal names in the server order', async () => {
    await render(<GRNItemsTab items={lots} />, withGestures);
    await press('grn-items-table-sort-item');
    expect(rowIds('grn-item-row-')).toEqual(['g', 'o', 'p', 'p2']);
    expect(sortLabel('grn-items-table-sort-item')).toHaveAccessibleName('Sort by Item, sorted ascending');
    await press('grn-items-table-sort-item');
    expect(rowIds('grn-item-row-')).toEqual(['p', 'p2', 'o', 'g']);
    expect(sortLabel('grn-items-table-sort-item')).toHaveAccessibleName('Sort by Item, sorted descending');
  });

  it('keeps the totals the sums of every line while sorted', async () => {
    await render(<GRNItemsTab items={lots} />, withGestures);
    expect(cellsOf('grn-items-total')).toBe('Total|210|125');
    await press('grn-items-table-sort-stock');
    await press('grn-items-table-sort-stock');
    expect(rowIds('grn-item-row-')).toEqual(['p', 'p2', 'o', 'g']);
    expect(cellsOf('grn-items-total')).toBe('Total|210|125');
  });

  it('sorts every sortable column at large text too, and never Packaging or Weight each', async () => {
    mockFontScale = 2;
    await render(<GRNItemsTab items={lots} />, withGestures);
    for (const id of ['item', 'received', 'rack', 'stock']) expect(has(`grn-items-table-sort-${id}`)).toBe(true);
    for (const id of ['mark', 'dispatched', 'packaging', 'weight']) expect(has(`grn-items-table-sort-${id}`)).toBe(false);
    await press('grn-items-table-sort-stock');
    expect(rowIds('grn-item-row-')).toEqual(['g', 'o', 'p2', 'p']);
    await press('grn-items-table-sort-rack');
    expect(rowIds('grn-item-row-')).toEqual(['o', 'p', 'g', 'p2']);
  });

  it('does not sort the Dispatches table', async () => {
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={{ p: [record('r1', 'd1', 'DD0041', '2026-10-09', 12)] }} />);
    expect(screen.queryAllByTestId(/-sort-/)).toEqual([]);
  });
});

describe('GRN Invoices table, sorting', () => {
  // Drawn in this order: A (no. 9, 10/10/26, ₹900), B (no. 10, 05/10/26, ₹100), C (no. 2, 20/10/26, ₹500).
  const invoices: InvoiceTable = {
    detailed: true,
    count: 3,
    total: 1500,
    rows: [
      { key: 'a', invoice_id: 'a', invoice_no: 9, invoice_date: '2026-10-10', total: 900 },
      { key: 'b', invoice_id: 'b', invoice_no: 10, invoice_date: '2026-10-05', total: 100 },
      { key: 'c', invoice_id: 'c', invoice_no: 2, invoice_date: '2026-10-20', total: 500 },
    ],
  };

  it('sorts Invoice, Date and Invoice total from their headings, and keeps the summary total', async () => {
    mockWidth = 800;
    await render(<GRNInvoicesTab invoices={invoices} />);
    const table = 'grn-invoices-table';
    expect(rowIds('grn-invoice-row-')).toEqual(['a', 'b', 'c']);
    expect(sortLabel(`${table}-sort-invoice`)).toHaveAccessibleName('Sort by Invoice, not sorted');
    expect(sortLabel(`${table}-sort-date`)).toHaveAccessibleName('Sort by Date, not sorted');
    expect(sortLabel(`${table}-sort-total`)).toHaveAccessibleName('Sort by Invoice total, not sorted');

    // 2, 9, 10: by number, not by text.
    await press(`${table}-sort-invoice`);
    expect(rowIds('grn-invoice-row-')).toEqual(['c', 'a', 'b']);
    expect(sortLabel(`${table}-sort-invoice`)).toHaveAccessibleName('Sort by Invoice, sorted ascending');
    await press(`${table}-sort-invoice`);
    expect(rowIds('grn-invoice-row-')).toEqual(['b', 'a', 'c']);

    await press(`${table}-sort-date`);
    expect(rowIds('grn-invoice-row-')).toEqual(['b', 'a', 'c']);
    expect(sortLabel(`${table}-sort-date`)).toHaveAccessibleName('Sort by Date, sorted ascending');
    expect(sortLabel(`${table}-sort-invoice`)).toHaveAccessibleName('Sort by Invoice, not sorted');
    await press(`${table}-sort-date`);
    expect(rowIds('grn-invoice-row-')).toEqual(['c', 'a', 'b']);
    expect(sortLabel(`${table}-sort-date`)).toHaveAccessibleName('Sort by Date, sorted descending');

    await press(`${table}-sort-total`);
    expect(rowIds('grn-invoice-row-')).toEqual(['b', 'c', 'a']);
    expect(sortLabel(`${table}-sort-total`)).toHaveAccessibleName('Sort by Invoice total, sorted ascending');
    await press(`${table}-sort-total`);
    expect(rowIds('grn-invoice-row-')).toEqual(['a', 'c', 'b']);
    await press(`${table}-sort-total`);
    expect(rowIds('grn-invoice-row-')).toEqual(['a', 'b', 'c']);

    // The total row is the summary's, whatever the order.
    expect(textOf(byTestId('grn-invoices-total'))).toBe('Total|3 invoices|₹1,500.00');
  });

  it('has no Date heading to sort on a phone, where the date is under the number', async () => {
    await render(<GRNInvoicesTab invoices={invoices} />);
    expect(has('grn-invoices-table-sort-date')).toBe(false);
    await press('grn-invoices-table-sort-invoice');
    expect(rowIds('grn-invoice-row-')).toEqual(['c', 'a', 'b']);
  });
});

// WH-485: what the person folded open stays open when the page's rows are read again (the page builds new arrays on each load).
describe('GRN Dispatches keep their state when the rows are read again (WH-485)', () => {
  const copy = (items: GRNItem[]) => items.map((item) => ({ ...item }));
  const other = (): DispatchRecord => ({
    ...record('r4', 'd4', 'DD0050', '2026-10-12', 5),
    dispatch_customer_name: 'Shah Traders',
    note: 'sent on request',
  });
  const byItem = {
    p: [record('r1', 'd1', 'DD0041', '2026-10-09', 12), other()],
    g: [record('r3', 'd2', 'DD0042', '2026-10-11', 10)],
  };

  it('a dispatch the person folded open stays open when the dispatches are read again', async () => {
    const lots = [onions, potatoes, garlic];
    await render(<GRNDispatchesTab items={lots} dispatchesByItem={byItem} />);
    await press('grn-dispatch-fold-r4');
    expect(screen.getByText('Note: sent on request')).toBeOnTheScreen();
    await screen.rerender(<GRNDispatchesTab items={copy(lots)} dispatchesByItem={{ ...byItem, p: [...byItem.p] }} />);
    expect(screen.getByText('Note: sent on request')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Details of dispatch DD0050' })).toBeExpanded();
  });

  it('a dispatch nobody opened stays folded when the dispatches are read again', async () => {
    const lots = [onions, potatoes, garlic];
    await render(<GRNDispatchesTab items={lots} dispatchesByItem={byItem} />);
    await screen.rerender(<GRNDispatchesTab items={copy(lots)} dispatchesByItem={{ ...byItem }} />);
    expect(screen.queryByText('Note: sent on request')).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Details of dispatch DD0050' })).toBeCollapsed();
  });

  it('an earlier item that gains dispatches shows them at once, and the others are unchanged', async () => {
    const lots = [onions, potatoes, garlic];
    await render(<GRNDispatchesTab items={lots} dispatchesByItem={byItem} />);
    expect(has('grn-dispatch-lines-o')).toBe(false);
    await screen.rerender(
      <GRNDispatchesTab items={copy(lots)} dispatchesByItem={{ ...byItem, o: [record('r9', 'd9', 'DD0049', '2026-10-12', 4)] }} />
    );
    expect(has('grn-dispatch-lines-o')).toBe(true);
    expect(has('grn-dispatch-lines-p')).toBe(true);
    expect(has('grn-dispatch-lines-g')).toBe(true);
  });

  it('every item shows its dispatches when they arrive after the lots', async () => {
    const lots = [onions, potatoes, garlic];
    await render(<GRNDispatchesTab items={lots} dispatchesByItem={{}} />);
    await screen.rerender(<GRNDispatchesTab items={copy(lots)} dispatchesByItem={byItem} />);
    expect(has('grn-dispatch-lines-p')).toBe(true);
    expect(has('grn-dispatch-lines-g')).toBe(true);
  });
});
