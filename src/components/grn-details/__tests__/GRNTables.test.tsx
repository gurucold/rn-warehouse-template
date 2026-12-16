/**
 * The GRN page's Items and Dispatches tables: rows, tags, expansion, links, totals,
 * large text and the old loading, failure and empty states.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen, userEvent, within } from '@testing-library/react-native';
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
  const HEADINGS = 'Item|Received|Mark|In stock|Rack|Weight each|Packaging';
  /** The heading row's visible texts (the hidden measuring texts are not on screen). */
  const headingOf = () => cellsOf('grn-items-table-heading');

  it('heads Item over Received and Mark, then In stock, Rack, Weight each, Packaging, one row per lot, two lots of one item apart', async () => {
    await render(<GRNItemsTab items={[potatoes, potatoesLot2, onions, garlic]} />, withGestures);

    expect(headingOf()).toBe(HEADINGS);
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

    const heading = within(byTestId('grn-items-table-heading'));
    expect(slides(screen.getByText('Potatoes'))).toBe(false);
    expect(slides(within(byTestId('grn-item-row-p')).getByText('100'))).toBe(false);
    expect(slides(within(byTestId('grn-item-row-p')).getByText('PM'))).toBe(false);
    expect(slides(heading.getByText('Item'))).toBe(false);
    expect(slides(heading.getByText('Received'))).toBe(false);
    expect(slides(heading.getByText('Mark'))).toBe(false);
    expect(slides(screen.getByText('Total'))).toBe(false);
    for (const cell of ['80', 'B-14', 'Jute bag', '50 kg']) expect(slides(within(byTestId('grn-item-row-p')).getByText(cell.replace(' ', ' ')))).toBe(true);
    for (const name of ['In stock', 'Rack', 'Weight each', 'Packaging']) expect(slides(heading.getByText(name))).toBe(true);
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

    expect(headingOf()).toBe('આઇટમ|આવક|માર્કો|સ્ટોકમાં|રેક|દરેકનું વજન|પેકિંગ');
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

  it('shows the Dispatches column on a wide screen', async () => {
    mockWidth = 700;
    await render(<GRNDispatchesTab items={[onions, potatoes, garlic]} dispatchesByItem={byItem} />);

    expect(textOf(byTestId('grn-dispatches-table'))).toMatch(/^Item\|Dispatches\|Units dispatched\|/);
    expect(textOf(byTestId('grn-dispatch-row-p'))).toBe('Potatoes|PM · 50 kg each|100 received|2|20');
  });

  it('summarises each lot in the server order; the first with dispatches starts open', async () => {
    await render(<GRNDispatchesTab items={[onions, potatoes, garlic]} dispatchesByItem={byItem} />);

    // On a phone the count goes under the item: the "Dispatches" heading is wider than its counts.
    expect(textOf(byTestId('grn-dispatches-table'))).toMatch(/^Item\|Units dispatched\|/);
    expect(textOf(byTestId('grn-dispatch-row-o'))).toBe('Onions|60 received · 0 dispatches|0');
    expect(textOf(byTestId('grn-dispatch-row-p'))).toBe('Potatoes|PM · 50 kg each|100 received · 2 dispatches|20');
    expect(textOf(byTestId('grn-dispatch-row-g'))).toBe('Garlic|G1|10 received · 1 dispatch|10');
    expect(textOf(byTestId('grn-dispatch-lines-p'))).toBe('Dispatch|Date|Jute bag|DD0041|09/10/26|12|DD0042|11/10/26|8');
    expect(has('grn-dispatch-lines-g')).toBe(false);
  });

  it('shows the lot line as mark and weight each only, never the rack or the packaging (WH-611 regression guard)', async () => {
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={byItem} />);

    // Potatoes has rack B-14 and packaging Jute bag: neither is in the row, which is the item, the mark and weight, the counts.
    expect(textOf(byTestId('grn-dispatch-row-p'))).toBe('Potatoes|PM · 50 kg each|100 received · 2 dispatches|20');
    expect(textOf(byTestId('grn-dispatch-row-p'))).not.toMatch(/B-14|Jute bag/);
    expect(byTestId('grn-dispatch-row-p')).toHaveAccessibleName(/^Potatoes, PM · 50 kg each, /);
    expect(byTestId('grn-dispatch-row-p')).not.toHaveAccessibleName(/B-14/);
  });

  it('opens the lot it was asked for (View dispatches on a lot), not the first with dispatches (WH-489)', async () => {
    await render(<GRNDispatchesTab items={[onions, potatoes, garlic]} dispatchesByItem={byItem} openLotId="g" />);
    expect(has('grn-dispatch-lines-g')).toBe(true);
    expect(byTestId('grn-dispatch-row-g')).toBeExpanded();
    expect(has('grn-dispatch-lines-p')).toBe(false);
  });

  it('opens the lot it was asked for also when its dispatches arrive after the tab, and again after a re-read (WH-489)', async () => {
    const lots = [onions, potatoes, garlic];
    await render(<GRNDispatchesTab items={lots} dispatchesByItem={{}} openLotId="g" />);
    await screen.rerender(<GRNDispatchesTab items={lots.map((l) => ({ ...l }))} dispatchesByItem={byItem} openLotId="g" />);
    expect(has('grn-dispatch-lines-g')).toBe(true);
    expect(has('grn-dispatch-lines-p')).toBe(false);
    await screen.rerender(<GRNDispatchesTab items={lots.map((l) => ({ ...l }))} dispatchesByItem={{ ...byItem }} openLotId="g" />);
    expect(has('grn-dispatch-lines-g')).toBe(true);
    expect(has('grn-dispatch-lines-p')).toBe(false);
  });

  it('does not open a lot that has no dispatches', async () => {
    await render(<GRNDispatchesTab items={[onions, potatoes]} dispatchesByItem={byItem} />);
    expect(byTestId('grn-dispatch-row-o')).toBeDisabled();
    expect(byTestId('grn-dispatch-row-o')).not.toBeExpanded();
    expect(byTestId('grn-dispatch-row-o')).not.toBeCollapsed();
  });

  it('reads the dispatch date in words for a screen reader', async () => {
    await render(<GRNDispatchesTab items={[potatoes, garlic]} dispatchesByItem={byItem} />);
    await press('grn-dispatch-row-g');
    const line = byTestId('grn-dispatch-line-r3');
    expect(line).toHaveAccessibleName(/\d{1,2} [A-Z][a-z]{2} 20\d\d/);
    expect(line).not.toHaveAccessibleName(/\d\d\/\d\d\/\d\d/);
  });

  it('opens and closes rows on tap and opens a dispatch by its id', async () => {
    const onViewDispatch = jest.fn();
    await render(<GRNDispatchesTab items={[potatoes, garlic]} dispatchesByItem={byItem} onViewDispatch={onViewDispatch} />);

    await press('grn-dispatch-row-g');
    expect(has('grn-dispatch-lines-g')).toBe(true);
    await press('grn-dispatch-line-r3');
    expect(onViewDispatch).toHaveBeenCalledWith('d2');
    await press('grn-dispatch-row-p');
    expect(has('grn-dispatch-lines-p')).toBe(false);
  });

  it('totals the bags and counts each dispatch once, even when it took several lots', async () => {
    await render(<GRNDispatchesTab items={[potatoes, garlic]} dispatchesByItem={byItem} />);

    expect(textOf(byTestId('grn-dispatches-total'))).toBe('Total|2 dispatches|30');
    expect(byTestId('grn-dispatches-total')).toHaveAccessibleName('Total: 2 dispatches, 30 Jute bag dispatched');
  });

  it('moves the count under the item and the date under the number at large text', async () => {
    mockFontScale = 2;
    await render(<GRNDispatchesTab items={[potatoes]} dispatchesByItem={byItem} />);

    expect(textOf(byTestId('grn-dispatches-table'))).toMatch(/^Item\|Jute bag dispatched\|/);
    expect(textOf(byTestId('grn-dispatch-row-p'))).toBe('Potatoes|PM · 50 kg each|100 received · 2 dispatches|20');
    expect(textOf(byTestId('grn-dispatch-lines-p'))).toBe('Dispatch|Jute bag|DD0041|09/10/26|12|DD0042|11/10/26|8');
  });

  it('counts in the packaging of the lot instead of fixed bags', async () => {
    const boxes = lot({ id: 'p', packaging: 'Box' });
    await render(<GRNDispatchesTab items={[boxes]} dispatchesByItem={{ p: byItem.p }} />);

    expect(textOf(byTestId('grn-dispatches-table'))).toMatch(/^Item\|Boxes dispatched\|/);
    expect(textOf(byTestId('grn-dispatch-lines-p'))).toMatch(/^Dispatch\|Date\|Boxes\|/);
    expect(byTestId('grn-dispatches-total')).toHaveAccessibleName('Total: 2 dispatches, 20 boxes dispatched');
    expect(byTestId('grn-dispatch-line-r1')).toHaveAccessibleName(/, 12 boxes$/);
    expect(byTestId('grn-dispatch-row-p')).toHaveAccessibleName(
      'Potatoes, PM · 50 kg each, 2 dispatches, 20 of 100 boxes dispatched'
    );
  });

  it('says units when the lots are counted in different things', async () => {
    await render(<GRNDispatchesTab items={[lot({ id: 'p', packaging: 'Box' }), garlic]} dispatchesByItem={byItem} />);

    expect(textOf(byTestId('grn-dispatches-table'))).toMatch(/^Item\|Units dispatched\|/);
    expect(byTestId('grn-dispatches-total')).toHaveAccessibleName('Total: 2 dispatches, 30 units dispatched');
  });

  it('writes the packaging in Gujarati', async () => {
    setLanguage('gu');
    await render(<GRNDispatchesTab items={[lot({ id: 'p', packaging: 'Crate' })]} dispatchesByItem={{ p: byItem.p }} />);

    expect(textOf(byTestId('grn-dispatches-table'))).toContain('જાવકના ક્રેટ');
    expect(textOf(byTestId('grn-dispatch-lines-p'))).toContain('ક્રેટ');
    expect(byTestId('grn-dispatches-total')).toHaveAccessibleName('કુલ: ૨ જાવક, ૨૦ ક્રેટ જાવક થઈ');
    expect(byTestId('grn-dispatch-row-p')).toHaveAccessibleName(new RegExp('૧૦૦ માંથી ૨૦ ક્રેટની જાવક થઈ'));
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
    await userEvent.press(within(byTestId('grn-items-table-heading')).getByText('Received'));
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

// WH-485: an open lot stays open when the page's rows are read again (the page builds new arrays on each load).
describe('GRN tables keep open lots open when their rows are read again (WH-485)', () => {
  const copy = (items: GRNItem[]) => items.map((item) => ({ ...item }));

  const byItem = {
    p: [record('r1', 'd1', 'DD0041', '2026-10-09', 12)],
    g: [record('r3', 'd2', 'DD0042', '2026-10-11', 10)],
  };

  it('Dispatches: the first lot with dispatches stays open when the dispatches are read again', async () => {
    const lots = [onions, potatoes, garlic];
    await render(<GRNDispatchesTab items={lots} dispatchesByItem={byItem} />);
    expect(has('grn-dispatch-lines-p')).toBe(true);
    await screen.rerender(<GRNDispatchesTab items={copy(lots)} dispatchesByItem={{ ...byItem }} />);
    expect(has('grn-dispatch-lines-p')).toBe(true);
    expect(byTestId('grn-dispatch-row-p')).toBeExpanded();
    expect(has('grn-dispatch-lines-g')).toBe(false);
  });

  it('Dispatches: a lot the person opened stays open when the dispatches are read again', async () => {
    const lots = [onions, potatoes, garlic];
    await render(<GRNDispatchesTab items={lots} dispatchesByItem={byItem} />);
    await press('grn-dispatch-row-g');
    await screen.rerender(<GRNDispatchesTab items={copy(lots)} dispatchesByItem={{ ...byItem }} />);
    expect(has('grn-dispatch-lines-g')).toBe(true);
    expect(has('grn-dispatch-lines-p')).toBe(true);
  });

  it('Dispatches: an earlier lot that gains dispatches stays shut', async () => {
    const lots = [onions, potatoes, garlic];
    await render(<GRNDispatchesTab items={lots} dispatchesByItem={byItem} />);
    expect(has('grn-dispatch-lines-p')).toBe(true);
    await screen.rerender(
      <GRNDispatchesTab items={copy(lots)} dispatchesByItem={{ ...byItem, o: [record('r9', 'd9', 'DD0049', '2026-10-12', 4)] }} />
    );
    expect(has('grn-dispatch-lines-o')).toBe(false);
    expect(byTestId('grn-dispatch-row-o')).not.toBeExpanded();
    expect(has('grn-dispatch-lines-p')).toBe(true);
  });

  it('Dispatches: the first lot with dispatches opens when the dispatches arrive after the lots', async () => {
    const lots = [onions, potatoes, garlic];
    await render(<GRNDispatchesTab items={lots} dispatchesByItem={{}} />);
    await screen.rerender(<GRNDispatchesTab items={copy(lots)} dispatchesByItem={byItem} />);
    expect(has('grn-dispatch-lines-p')).toBe(true);
  });
});
