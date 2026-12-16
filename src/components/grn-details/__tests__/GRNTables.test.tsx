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
const cellsOf = (id: string): string => textOf(byTestId(id)).replace(/\|◂\|▸$/, '');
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
  // WH-611 rework 3: Received is not a column; it is the second line of the pinned heading and of each pinned cell.
  const HEADINGS = 'Item|Received|Mark|Rack|Packaging|Weight each';

  it('heads Item over Received, Mark, Rack, Packaging, Weight each, Dispatched, In stock, one row per lot, two lots of one item apart', async () => {
    await render(<GRNItemsTab items={[potatoes, potatoesLot2, onions, garlic]} />, withGestures);

    expect(textOf(byTestId('grn-items-table'))).toMatch(new RegExp(`^${HEADINGS}\\|`));
    expect(textOf(byTestId('grn-items-table'))).toMatch(/Dispatched\|In stock/);
    expect(has('grn-items-table-sort-received')).toBe(false);
    expect(cellsOf('grn-item-row-p')).toBe('Potatoes|100 received|PM|B-14|Jute bag|50 kg|20|80');
    expect(cellsOf('grn-item-row-p2')).toBe('Potatoes|40 received|PM2|B-14|Jute bag|50 kg|0|40');
  });

  it('shows a dash for a missing mark, rack, packaging or weight, and for the weight of a per-unit item', async () => {
    const perUnit = lot({ id: 'u', item_name: 'Eggs', track_weight: false, weight: 12 });
    await render(<GRNItemsTab items={[onions, garlic, perUnit]} />, withGestures);

    // Onions: nothing but the three numbers. Garlic: no weight. The per-unit item keeps its mark but not its stored weight.
    expect(cellsOf('grn-item-row-o')).toMatch(/^Onions\|60 received.*\|–\|–\|–\|–\|55\|5$/);
    expect(cellsOf('grn-item-row-g')).toMatch(/^Garlic\|10 received\|G1\|B-14\|Jute bag\|–\|10\|0$/);
    expect(cellsOf('grn-item-row-u')).toMatch(/^Eggs\|100 received\|PM\|B-14\|Jute bag\|–\|20\|80$/);
    expect(cellsOf('grn-item-row-u')).not.toMatch(/kg/);
  });

  it('keeps Item pinned: its heading and every name sit outside the sliding cells, and every other column inside them', async () => {
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);

    expect(slides(screen.getByText('Potatoes'))).toBe(false);
    expect(slides(within(byTestId('grn-items-table-heading')).getByText('Item'))).toBe(false);
    expect(slides(screen.getByText('Total'))).toBe(false);
    for (const cell of ['PM', 'B-14', 'Jute bag', '50 kg']) expect(slides(screen.getByText(cell.replace(' ', ' ')))).toBe(true);
    expect(slides(within(byTestId('grn-items-table-heading')).getByText('Dispatched'))).toBe(true);
    expect(slides(within(byTestId('grn-items-total')).getByText('20'))).toBe(true);
  });

  it('tags only Low stock, and the In stock column says 0 for a lot with nothing left', async () => {
    await render(<GRNItemsTab items={[potatoes, onions, garlic]} />, withGestures);

    expect(cellsOf('grn-item-row-o')).toMatch(/^Onions\|60 received\|Low stock\|/);
    expect(screen.getAllByText('Low stock')).toHaveLength(1);
    expect(cellsOf('grn-item-row-g')).toMatch(/\|10\|0$/);
    expect(cellsOf('grn-item-row-p')).not.toMatch(/Low stock/);
    expect(byTestId('grn-item-row-o')).toHaveAccessibleName('Onions, 60 received, 55 dispatched, 5 in stock, Low stock');
  });

  it('reads each row once with all its facts, a per-unit item without its weight', async () => {
    await render(<GRNItemsTab items={[potatoes, lot({ id: 'u', item_name: 'Eggs', track_weight: false, weight: 12, package_mark: null, rack: null })]} />, withGestures);

    expect(byTestId('grn-item-row-p')).toHaveAccessibleName('Potatoes, Mark PM, Rack B-14, Jute bag, 50 kg each, 100 received, 20 dispatched, 80 in stock');
    expect(byTestId('grn-item-row-u')).toHaveAccessibleName('Eggs, Jute bag, 100 received, 20 dispatched, 80 in stock');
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

  it('is not pressable without a way to open the dispatches', async () => {
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);
    expect(screen.queryByRole('button', { name: /^Potatoes/ })).toBeNull();
  });

  it('uses the dispatch summary for Dispatched when it is there', async () => {
    await render(<GRNItemsTab items={[lot({ id: 'x', stock: 100, dispatch_summary: { total_dispatched: 0 } }), lot({ id: 'y', stock: 70, dispatch_summary: { total_dispatched: 25 } })]} />, withGestures);

    expect(cellsOf('grn-item-row-x')).toMatch(/\|50 kg\|0\|100$/);
    expect(cellsOf('grn-item-row-y')).toMatch(/\|50 kg\|25\|70$/);
  });

  it('writes the table in Gujarati, with Gujarati digits', async () => {
    setLanguage('gu');
    await render(<GRNItemsTab items={[potatoes, onions]} />, withGestures);

    expect(textOf(byTestId('grn-items-table'))).toMatch(/^આઇટમ\|આવક\|માર્કો\|રેક\|પેકિંગ\|દરેકનું વજન\|જાવક\|સ્ટોકમાં\|/);
    expect(cellsOf('grn-item-row-p')).toMatch(/^Potatoes\|આવક ૧૦૦\|PM\|B-14\|Jute bag\|૫૦ કિલો\|૨૦\|૮૦$/);
    expect(cellsOf('grn-items-total')).toMatch(/^કુલ\|આવક ૧૬૦\|૭૫\|૮૫$/);
    expect(cellsOf('grn-items-total')).not.toMatch(/જથ્થા/);
    expect(cellsOf('grn-item-row-o')).toMatch(/^Onions\|આવક ૬૦.*\|–\|–\|–\|–\|૫૫\|૫$/);
  });

  it('totals the lots: received under Total, dispatched and in stock; the line count only in the spoken label', async () => {
    await render(<GRNItemsTab items={[potatoes, onions, garlic]} />, withGestures);

    expect(cellsOf('grn-items-total')).toBe('Total|170 received|85|85');
    expect(cellsOf('grn-items-total')).not.toMatch(/item lines/);
    expect(byTestId('grn-items-total')).toHaveAccessibleName('Total: 3 item lines, 170 received, 85 dispatched, 85 in stock');
  });

  it('keeps every column at large text, with nothing moved under the item', async () => {
    mockFontScale = 2;
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);

    expect(textOf(byTestId('grn-items-table'))).toMatch(new RegExp(`^${HEADINGS}\\|`));
    expect(cellsOf('grn-item-row-p')).toBe('Potatoes|100 received|PM|B-14|Jute bag|50 kg|20|80');
    expect(cellsOf('grn-items-total')).toBe('Total|100 received|20|80');
  });

  it('says to swipe the table sideways when the columns are wider than the screen, and not on a screen that fits them', async () => {
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);
    expect(screen.getByText('Swipe the table sideways to see more')).toBeOnTheScreen();
    await screen.unmount();
    mockWidth = 2400;
    await render(<GRNItemsTab items={[potatoes]} />, withGestures);
    expect(screen.queryByText('Swipe the table sideways to see more')).toBeNull();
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
  // Drawn in this order: p (100 received, 80 in stock), o (60, 5), g (10, 0), p2 (40, 40). Potatoes twice, so a
  // tie keeps the server's order. Dispatched is 20, 55, 10, 0. By Dispatched: p2, g, p, o. By In stock: g, o, p2, p.
  // By Item: Garlic, Onions, Potatoes, Potatoes. Received (rework 3) is not sortable.
  const lots = [potatoes, onions, garlic, potatoesLot2];

  it('sorts a column not sorted → ascending → descending → not sorted, one column at a time', async () => {
    await render(<GRNItemsTab items={lots} />, withGestures);
    const table = 'grn-items-table';
    expect(rowIds('grn-item-row-')).toEqual(['p', 'o', 'g', 'p2']);
    expect(sortLabel(`${table}-sort-dispatched`)).toHaveAccessibleName('Sort by Dispatched, not sorted');

    await press(`${table}-sort-dispatched`);
    expect(rowIds('grn-item-row-')).toEqual(['p2', 'g', 'p', 'o']);
    expect(sortLabel(`${table}-sort-dispatched`)).toHaveAccessibleName('Sort by Dispatched, sorted ascending');
    await press(`${table}-sort-dispatched`);
    expect(rowIds('grn-item-row-')).toEqual(['o', 'p', 'g', 'p2']);
    expect(sortLabel(`${table}-sort-dispatched`)).toHaveAccessibleName('Sort by Dispatched, sorted descending');
    await press(`${table}-sort-dispatched`);
    expect(rowIds('grn-item-row-')).toEqual(['p', 'o', 'g', 'p2']);
    expect(sortLabel(`${table}-sort-dispatched`)).toHaveAccessibleName('Sort by Dispatched, not sorted');

    // Another column replaces the sort: In stock ascending, Dispatched back to not sorted.
    await press(`${table}-sort-dispatched`);
    await press(`${table}-sort-stock`);
    expect(rowIds('grn-item-row-')).toEqual(['g', 'o', 'p2', 'p']);
    expect(sortLabel(`${table}-sort-stock`)).toHaveAccessibleName('Sort by In stock, sorted ascending');
    expect(sortLabel(`${table}-sort-dispatched`)).toHaveAccessibleName('Sort by Dispatched, not sorted');
  });

  it('has no sort on the Received line of the pinned heading: pressing it changes nothing', async () => {
    await render(<GRNItemsTab items={lots} />, withGestures);
    expect(has('grn-items-table-sort-received')).toBe(false);
    expect(screen.queryByRole('button', { name: /Sort by Received/ })).toBeNull();
    await userEvent.press(within(byTestId('grn-items-table-heading')).getByText('Received'));
    expect(rowIds('grn-item-row-')).toEqual(['p', 'o', 'g', 'p2']);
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
    expect(cellsOf('grn-items-total')).toBe('Total|210 received|85|125');
    await press('grn-items-table-sort-dispatched');
    await press('grn-items-table-sort-dispatched');
    expect(rowIds('grn-item-row-')).toEqual(['o', 'p', 'g', 'p2']);
    expect(cellsOf('grn-items-total')).toBe('Total|210 received|85|125');
  });

  it('sorts every sortable column at large text too, and never Packaging or Weight each', async () => {
    mockFontScale = 2;
    await render(<GRNItemsTab items={lots} />, withGestures);
    for (const id of ['item', 'mark', 'rack', 'dispatched', 'stock']) expect(has(`grn-items-table-sort-${id}`)).toBe(true);
    for (const id of ['received', 'packaging', 'weight']) expect(has(`grn-items-table-sort-${id}`)).toBe(false);
    await press('grn-items-table-sort-dispatched');
    expect(rowIds('grn-item-row-')).toEqual(['p2', 'g', 'p', 'o']);
    await press('grn-items-table-sort-mark');
    expect(rowIds('grn-item-row-')).toEqual(['o', 'g', 'p', 'p2']);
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
